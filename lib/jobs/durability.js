import { logError } from '../runtime/diagnostic-log.js';
import { compactRuntimeHistory } from './compaction.js';
import { validateStoredJob } from './store.js';

export { compactRuntimeHistory, foldRecordUsage } from './compaction.js';
/** @typedef {import('./store.js').StoredJob} StoredJob */
/** @typedef {import('./store.js').JobMetadata} JobMetadata */
/** @typedef {import('./store.js').RequestIntent} RequestIntent */
/** @typedef {import('./compaction.js').LiveJob} LiveJob */
/** @typedef {import('./compaction.js').RuntimeCall} RuntimeCall */
/** @typedef {NonNullable<JobMetadata['checkpoint']>} Checkpoint */
/** @typedef {Record<string, unknown> & {notPublished?: boolean, checkpoint?: Checkpoint | null}} Receipt */
/** @typedef {Pick<RequestIntent, 'callId'>} CallIdentity */
/** @typedef {{
 *   inputRef: JobMetadata['inputRef'],
 *   store: ReturnType<typeof import('./store.js').createManifestJobStore>,
 *   validateInput: (input: JobMetadata['inputRef']) => unknown,
 *   validateCheckpoint: (checkpoint: Checkpoint) => unknown,
 *   reconcileCommit: (commit: JobMetadata['commits'][number]) => Receipt | null | Promise<Receipt | null>,
 *   waitForDelivery?: boolean,
 *   validateAccounting?: () => unknown,
 *   replayCall?: (call: RuntimeCall) => unknown,
 *   notifications?: readonly {channel: string, idempotent: boolean, deliver: (event: LiveJob['events'][number], view: LiveJob) => unknown}[]
 * }} DurabilityPort */

/** @param {string} code */
const fail = code => Object.assign(new Error(code), { code });

/** Private lifecycle bookkeeping over the one manifest. No task state machine.
 * @param {DurabilityPort} port
 * @param {LiveJob} contract
 * @param {StoredJob | null} [restored]
 */
export function createDurability(port, contract, restored = null) {
  const hooks = /** @type {const} */ (['validateInput', 'validateCheckpoint', 'reconcileCommit']);
  for (const hook of hooks) if (typeof port?.[hook] !== 'function') throw fail('recovery-unsupported');
  if (!port.store?.load || !port.store?.save) throw fail('recovery-unsupported');
  for (const sink of port.notifications || []) {
    if (!sink.channel || typeof sink.deliver !== 'function' || typeof sink.idempotent !== 'boolean') throw fail('invalid-notification-adapter');
  }
  /** @type {JobMetadata & {contract?: StoredJob['contract']}} */
  const metadata = restored ? structuredClone(restored) : { schemaVersion: 1, revision: 0, inputRef: structuredClone(port.inputRef), checkpoint: null,
    executorWitness: null, requestIntents: [], commits: [], deliveries: [] };
  delete metadata.contract;
  let revision = restored?.revision ?? null, queue = Promise.resolve(), delivering = Promise.resolve();
  let inFlightWrites = 0;
  /** @type {{promise: Promise<void>} | null} */
  let coalescedLive = null;
  /** @param {StoredJob} value */
  const enqueueValidated = value => {
    inFlightWrites++;
    const pending = queue.then(async () => {
      const saved = await port.store.save(value, { expectedRevision: revision });
      revision = saved.revision; metadata.revision = revision;
    }).finally(() => { inFlightWrites--; });
    queue = pending.catch(() => {});
    return pending;
  };
  /** @param {StoredJob['contract']} [snapshot] */
  const persist = (snapshot = contract) => {
    if (snapshot === contract) compactRuntimeHistory(contract, metadata);
    if (snapshot !== contract || inFlightWrites === 0) {
      const value = validateStoredJob({ ...structuredClone(metadata), contract: structuredClone(snapshot) });
      return enqueueValidated(value);
    }
    // Coalesce concurrent live persists queued behind an in-flight disk write into one validated save;
    // any validation or save error rejects every caller awaiting this batch.
    if (!coalescedLive) {
      /** @type {PromiseWithResolvers<void>} */
      const { promise, resolve: resolveBatch, reject: rejectBatch } = Promise.withResolvers();
      coalescedLive = { promise };
      inFlightWrites++;
      const pending = queue.then(async () => {
        coalescedLive = null;
        compactRuntimeHistory(contract, metadata);
        const latest = validateStoredJob({ ...structuredClone(metadata), contract: structuredClone(contract) });
        const saved = await port.store.save(latest, { expectedRevision: revision });
        revision = saved.revision; metadata.revision = revision;
        resolveBatch();
      }, error => { coalescedLive = null; rejectBatch(error); throw error; }).catch(error => { rejectBatch(error); throw error; })
        .finally(() => { inFlightWrites--; });
      queue = pending.catch(() => {});
    }
    return coalescedLive.promise;
  };
  return Object.freeze({ metadata, port, persist, compact: () => compactRuntimeHistory(contract, metadata),
    /** @param {number} definitionVersion */
    async preflight(definitionVersion) {
      const latest = await port.store.load();
      if ((latest?.revision ?? null) !== revision) {
        // What the next person to meet this needs: which side moved (the manifest, or this instance's memory of it), and from where.
        const commits = metadata.commits.map(item => `${item.stepKey}:${item.status}`).join(',') || 'none';
        logError({
          module: 'jobs/durability',
          jobId: contract?.jobId,
          code: 'revision-conflict',
          message: `[study] revision-conflict in preflight: manifest at ${latest?.revision ?? 'none'}, this instance at ${revision ?? 'none'}, commits ${commits}`,
        });
        throw fail('revision-conflict');
      }
      if (contract.runtime.definitionVersion !== definitionVersion) throw fail('definition-version-mismatch');
      await port.validateInput(metadata.inputRef);
      // The ledger is only checked when there is usage to put into it: a damaged usage file must not keep a job that owes it nothing from starting.
      const owed = contract.calls.filter(item => item.accounting !== 'recorded' && (item.ledgerEvent || (item.modelRequest && item.tokenUsage)));
      if (owed.length) await port.validateAccounting?.();
      for (const call of owed) {
        if (typeof port.replayCall !== 'function') throw fail('ledger-invalid');
        try { await port.replayCall(structuredClone(call)); } catch { throw fail('ledger-invalid'); }
        call.accounting = 'recorded'; await persist();
      }
      if (metadata.checkpoint) await port.validateCheckpoint(metadata.checkpoint);
      // Only a request with a side effect leaves an intent; one still pending when the process died has an unknown outcome.
      if (metadata.requestIntents.some(intent => intent.status === 'pending')) throw fail('remote-result-unknown');
      for (const commit of [...metadata.commits]) {
        const receipt = await port.reconcileCommit(structuredClone(commit));
        if (!receipt) throw fail('artifact-conflict');
        if (receipt.notPublished === true) {
          if (commit.status === 'complete') throw fail('artifact-conflict');
          metadata.commits.splice(metadata.commits.indexOf(commit), 1);
        }
        else {
          commit.receipt = structuredClone(receipt); commit.status = 'complete';
          if (receipt.checkpoint) { await port.validateCheckpoint(receipt.checkpoint); metadata.checkpoint = structuredClone(receipt.checkpoint); }
        }
        await persist();
      }
    },
    // An intent exists to stop a blind resend of a request whose remote outcome is unknown. A request that changes nothing remote needs none:
    // if the process dies inside it, there is nothing to reconcile and it is simply asked again.
    /** @param {Pick<RequestIntent, 'callId' | 'attemptId' | 'stepKey' | 'stepRunId'>} call */
    async intent(call, { sideEffect = true } = {}) {
      if (!sideEffect) return;
      metadata.requestIntents.push({ callId: call.callId, attemptId: call.attemptId, stepKey: call.stepKey, stepRunId: call.stepRunId, status: 'pending' });
      await persist();
    },
    /** @param {CallIdentity} call */
    undispatched: call => settleIntent(call, 'not-dispatched'),
    /** @param {CallIdentity} call */
    completed: call => settleIntent(call, 'completed'),
    deliver() { const run = deliverSettled(); delivering = run.catch(() => {}); return run; },
    // Settles this instance's writes: in-flight settlement deliveries, then the persist queue. A rebinding waits for it,
    // so a second instance never starts from a revision the first one is still advancing.
    async drain() { await delivering; await queue; },
  });

  /** @param {CallIdentity} call @param {Exclude<RequestIntent['status'], 'pending'>} status */
  async function settleIntent(call, status) {
    const intent = metadata.requestIntents.find(item => item.callId === call.callId);
    if (!intent) return false;
    intent.status = status; await persist();
    return true;
  }

  async function deliverSettled() {
    const view = structuredClone(contract), eventId = `${view.jobId}:${view.attemptId || 'unstarted'}:settled`;
    const event = view.events.find(item => item.eventId === eventId);
    if (!event) return;
    for (const sink of port.notifications || []) {
      let delivery = metadata.deliveries.find(item => item.eventId === eventId && item.channel === sink.channel);
      if (delivery && (delivery.status === 'delivered' || !sink.idempotent)) continue;
      if (!delivery) { delivery = { eventId, channel: sink.channel, status: 'claimed' }; metadata.deliveries.push(delivery); }
      else delivery.status = 'claimed';
      try {
        await persist();
        try { await sink.deliver(structuredClone(event), view); delivery.status = 'delivered'; }
        catch { delivery.status = 'failed'; }
        await persist();
      } catch { contract.detail.notificationError = 'delivery-record-unavailable'; }
    }
  }
}
