import { legacyIdOf } from './job-record.js';
import { errorOf } from './shared.js';

/** @typedef {import('./settlement.js').LogicalEntry} LogicalEntry */
/** @typedef {import('../durability.js').DurabilityPort} DurabilityPort */
/** @typedef {import('./job-record.js').IdProvider & {
 *   version: number, checkRetry?: (input: unknown, bindings: unknown,
 *     context: {jobId: string, persistence?: DurabilityPort, choice?: unknown}) => unknown
 * }} RetryDefinition */
/** @typedef {LogicalEntry & {
 *   definition: RetryDefinition, input: unknown, bindings?: unknown, retryChoice?: unknown,
 *   restored?: boolean, recoveryBlocked?: string | null, admissionBusy?: boolean
 * }} RetryEntry */

const ADJUSTABLE_POLICY = /** @type {const} */ (['queueTimeoutMs', 'executionTimeoutMs']);

/** Validated submission policy: only bounded timeouts may be adjusted per Job.
 * @param {Partial<Record<typeof ADJUSTABLE_POLICY[number], number>>} policy
 */
export function policyOf(policy) {
  const options = structuredClone(policy);
  for (const [key, ms] of Object.entries(options)) {
    if (!ADJUSTABLE_POLICY.some(name => name === key) || !Number.isFinite(ms) || ms < 0) throw errorOf('invalid-policy');
  }
  return options;
}

/** job.control actions. Legality comes from the contract's actions, never the kind.
 * @template {RetryEntry} Entry
 * @param {{work: {jobs: Map<Entry['job']['id'], Entry['job']>, settled: import('./settlement.js').Waiters},
 *   persist: (entry: Entry) => Promise<void> | undefined, begin: (entry: Entry) => Promise<void>}} k
 */
export function controlOps(k) {
  /** @param {Entry & {pauseRequested: boolean, pauseController: AbortController}} entry */
  const pause = async entry => {
    const c = entry.job.contract;
    entry.pauseRequested = true; entry.pauseController.abort();
    c.status = 'pausing'; c.stage = { code: 'pausing' }; c.runtime.attempts[c.runtime.attempts.length - 1].status = 'pausing';
    if (entry.durable) await k.persist(entry);
  };

  /** @param {Entry & {controls: {patch: (value: object) => unknown}}} entry @param {unknown} patch */
  const set = async (entry, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.hasOwn(patch, 'paused')) throw errorOf('unknown-setting');
    await entry.controls.patch(structuredClone(patch)); if (entry.durable) await k.persist(entry);
  };

  // Retry keeps the logical jobId but issues a new legacy id; both roll back if admission fails.
  // `choice`: what the caller decided for this one retry. The new Attempt reads it (context.retryChoice); it is not part of the saved input.
  /** @param {Entry} entry @param {'retry' | 'resume'} action @param {unknown} [choice] */
  const restart = async (entry, action, choice) => {
    const c = entry.job.contract;
    if (entry.admissionBusy) throw errorOf('attempt-active');
    entry.admissionBusy = true;
    try {
      if (entry.restored && c.runtime.activeAttemptId) throw errorOf('executor-unknown');
      if (entry.durable) await entry.durable.preflight(entry.definition.version);
      // A definition may refuse a retry here, while the record is still as it was: the caller can answer and ask again.
      if (action === 'retry') await entry.definition.checkRetry?.(structuredClone(entry.input), entry.bindings, { jobId: c.jobId, persistence: entry.durable?.port, choice });
      entry.retryChoice = action === 'retry' ? structuredClone(choice) : undefined;
      const oldId = entry.job.id, previous = { logical: entry.logical, resolve: entry.resolveLogical, notified: entry.notified };
      const resetWait = action === 'retry' || entry.restored;
      if (action === 'retry') { k.work.jobs.delete(oldId); c.runtime.legacyId = legacyIdOf(entry.definition, entry.input); k.work.jobs.set(entry.job.id, entry.job); }
      if (resetWait) {
        entry.notified = false; entry.logical = new Promise(resolve => { entry.resolveLogical = resolve; });
        k.work.settled.set(entry.job.id, entry.logical);
      }
      try { await k.begin(entry); }
      catch (error) {
        if (resetWait) {
          k.work.settled.delete(entry.job.id); entry.resolveLogical();
          entry.notified = previous.notified; entry.logical = previous.logical; entry.resolveLogical = previous.resolve;
        }
        if (action === 'retry') {
          k.work.jobs.delete(entry.job.id); c.runtime.legacyId = oldId; k.work.jobs.set(oldId, entry.job);
          if (entry.durable) try { await k.persist(entry); } catch { entry.recoveryBlocked = 'store-write-failed'; }
        }
        throw error;
      }
    } finally { entry.admissionBusy = false; }
  };

  return { pause, set, restart };
}
