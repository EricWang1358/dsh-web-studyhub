import { errorOf, iso, terminal } from './shared.js';

/** @typedef {import('../compaction.js').LiveJob} LiveJob */
/** @typedef {import('./job-record.js').JobRecord & {readonly contract: LiveJob}} LiveRecord */
/** @typedef {ReturnType<typeof import('../durability.js').createDurability>} Durability */
/** @typedef {Map<LiveRecord['id'], Promise<void>>} Waiters */
/** @typedef {{
 *   job: LiveRecord, durable?: Durability, notified: boolean, logical: Promise<void>, resolveLogical: () => void
 * }} LogicalEntry */
/** @typedef {{deliver: (event: LiveJob['events'][number], view: LiveJob, bindings: unknown) => unknown}} TransientSink */
/** @typedef {LogicalEntry & {
 *   definition: {notifications?: readonly TransientSink[]}, bindings?: unknown,
 *   settling?: boolean, restored?: boolean, stopReason?: string | null, physical: Promise<void>,
 *   cancelRequestedMs?: number | null, cancelRequestedIso?: string | null, cancelSettleMs?: number | null,
 *   controller: AbortController, runDispatched?: boolean, cancelQueued?: (() => unknown) | null,
 *   handle?: {stop: (reason: string) => unknown, service: string, isEntered?: () => boolean} | null
 * }} SettlementEntry */

/** Logical settlement: persistence, the one settled event, observer release, stop.
 * @template {SettlementEntry} Entry
 * @param {{work: {settled: Waiters}, all: () => Entry[], snapshot: (entry: Entry) => LiveJob,
 *   refresh: (contract: LiveJob, entry: Entry) => void}} k
 */
export function settlementOps(k) {
  /** @param {Entry} entry */
  const persist = entry => { k.refresh(entry.job.contract, entry); return entry.durable?.persist(); };

  /** @param {Entry} entry */
  const settleObserver = entry => {
    // Delivery belongs to this Attempt's observer, even if a retry starts while
    // a notification is still draining. It never holds the physical executor.
    const id = entry.job.id, logical = entry.logical, resolve = entry.resolveLogical;
    const finish = () => { if (k.work.settled.get(id) === logical) k.work.settled.delete(id); resolve(); };
    const delivered = entry.durable ? entry.durable.deliver() : entry.definition.notifications ? deliverTransient(entry, entry.definition.notifications) : undefined;
    if (delivered && (!entry.durable || entry.durable.port.waitForDelivery)) {
      k.work.settled.set(id, logical);
      void delivered.catch(() => {}).finally(finish);
    } else { void delivered?.catch(() => {}); finish(); }
  };

  // A definition without persistence still announces its settlement once, in process, before observers resume.
  // A sink gets the bindings the job was submitted with (its submitter's own services). A failed sink is recorded on the detail and never changes the outcome.
  /** @param {Entry} entry @param {readonly TransientSink[]} sinks */
  const deliverTransient = async (entry, sinks) => {
    const c = entry.job.contract, view = structuredClone(c);
    const event = view.events.find(item => item.eventId === `${view.jobId}:${view.attemptId || 'unstarted'}:settled`);
    if (!event) return;
    for (const sink of sinks) {
      try { await sink.deliver(structuredClone(event), structuredClone(view), entry.bindings); } catch { c.detail.notificationError = 'delivery-failed'; }
    }
  };

  /** @param {LiveJob} contract */
  const addSettledEvent = contract => {
    contract.finishedAt ||= iso();
    const eventId = `${contract.jobId}:${contract.attemptId || 'unstarted'}:settled`;
    if (!contract.events.some(event => event.eventId === eventId)) contract.events.push({ eventId, type: 'settled', at: contract.finishedAt, status: contract.status });
  };

  /** @param {Entry} entry */
  const finishLogical = async entry => {
    const c = entry.job.contract;
    if (!terminal(c.status) || entry.notified) return;
    addSettledEvent(c);
    const saved = persist(entry);
    entry.settling = true;
    try { await saved; entry.notified = true; }
    finally { entry.settling = false; k.refresh(c, entry); }
    settleObserver(entry);
  };

  /** @param {Entry} entry @param {string} [reason] @param {boolean} [fromHost] */
  const stop = (entry, reason = 'user-cancel', fromHost = false) => {
    const c = entry.job.contract;
    if (entry.settling) return k.snapshot(entry);
    if (entry.restored && c.runtime.activeAttemptId) return k.snapshot(entry);
    if (terminal(c.status) || c.status === 'cancelling') return k.snapshot(entry);
    entry.stopReason = reason;
    entry.cancelRequestedMs ??= performance.now();
    entry.cancelRequestedIso ??= iso();
    if (!c.runtime.activeAttemptId) {
      c.status = 'cancelled'; c.endReason = 'user-cancel';
      if (entry.cancelSettleMs === null) entry.cancelSettleMs = Math.max(0, Math.round((performance.now() - entry.cancelRequestedMs) * 1000) / 1000);
      void finishLogical(entry).catch(error => {
        c.detail.durabilityError = typeof error?.code === 'string' && error.code ? error.code : 'store-write-failed';
        k.work.settled.delete(entry.job.id); entry.resolveLogical(); k.refresh(c, entry);
      });
      return k.snapshot(entry);
    }
    c.status = 'cancelling'; c.stage = { code: 'cancelling' }; c.runtime.attempts[c.runtime.attempts.length - 1].status = 'cancelling';
    entry.controller.abort(errorOf(reason));
    if (!fromHost) try { entry.handle?.stop(reason); } catch { c.detail.stopConfirmation = 'unknown'; }
    if (!fromHost && entry.handle?.service === 'dsh-jobs' && entry.handle.isEntered?.() === false && c.detail.stopConfirmation !== 'unknown' && !entry.runDispatched) {
      void entry.cancelQueued?.();
    }
    return k.snapshot(entry);
  };

  /** @param {(entry: Entry) => boolean} predicate */
  const stopWhere = async predicate => {
    const selected = k.all().filter(predicate);
    for (const entry of selected) stop(entry, 'scope-unloaded');
    await Promise.all(selected.map(entry => entry.physical));
    // A closed scope leaves nothing on its way to a manifest (a delivery being recorded): the next process must read the revision this one last wrote.
    await Promise.all(selected.map(entry => entry.durable?.drain()));
  };

  return { persist, settleObserver, addSettledEvent, finishLogical, stop, stopWhere };
}
