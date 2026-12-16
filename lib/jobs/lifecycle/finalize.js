import { iso, terminal } from './shared.js';

/** @typedef {import('./settlement.js').LiveJob} LiveJob */
/** @typedef {LiveJob['runtime']['attempts'][number]} Attempt */
/** @typedef {Partial<Pick<LiveJob, 'error' | 'endReason' | 'result'>> & {
 *   attemptEndReason?: Attempt['endReason'], checkpointRef?: Attempt['checkpointRef']} & (
 *   {status: 'paused', attemptStatus: 'cancelled' | 'complete'} |
 *   {status: 'failed', error: NonNullable<LiveJob['error']>, attemptStatus?: never} |
 *   {status: 'complete', result: LiveJob['result'], attemptStatus?: never} |
 *   {status: 'cancelled', endReason: 'user-cancel', attemptStatus?: never}
 * )} FinalState */
/** @typedef {{outcome: {status: 'failed' | 'completed' | 'killed'}, finalState: FinalState}} Completion */
/** @typedef {() => void | PromiseLike<unknown>} Release */
/** @typedef {{gateway?: {drain: Release}, resourceLease?: {finish: Release}, admissionLease?: {finish?: Release}}} Leases */
/** @typedef {import('./settlement.js').SettlementEntry & {
 *   controls: {close?: Release} | null, presentation?: import('./view.js').ViewEntry['presentation'],
 *   commitsPending: Set<Promise<unknown>>, commitErrors: readonly unknown[], recoveryBlocked?: string | null,
 *   cancelRequestedMs: number | null, cancelSettleMs: number | null, settledIso: string | null
 * }} FinishingEntry */
/** @typedef {{addSettledEvent: (record: LiveJob) => void}} Events */

/** @param {string} code @param {string} message @returns {Completion} */
const failed = (code, message) => ({ outcome: { status: 'failed' }, finalState: { status: 'failed', error: { code, message } } });

/** @param {LiveJob} target @param {LiveJob} source */
function replaceRecord(target, source) {
  // Only own enumerable data lives on a runtime record. A stale optional field must not survive.
  /** @type {Partial<Record<string, unknown>>} */
  const fields = target;
  for (const key of Object.keys(fields)) delete fields[key];
  Object.assign(target, source);
}

/** @param {unknown} value */
const hasFields = value => value !== null && (typeof value === 'object' || typeof value === 'function');
/** @param {unknown} error */
const messageOf = error => String((hasFields(error) && 'message' in error && error.message) || error);

/** @param {LiveJob} record @param {NonNullable<LiveJob['error']>} error */
function forceFailed(record, error) {
  record.status = 'failed';
  record.stage = { code: 'failed' };
  record.error = error;
  record.finishedAt ||= iso();
  delete record.endReason;
  const attempt = record.runtime.attempts.at(-1);
  if (attempt) {
    attempt.status = 'failed';
    attempt.finishedAt ||= record.finishedAt;
    delete attempt.endReason;
  }
}

/** @param {Events} k @param {LiveJob} record */
function syncSettledEvent(k, record) {
  const settledId = `${record.jobId}:${record.attemptId || 'unstarted'}:settled`;
  const existing = record.events.find(event => event.eventId === settledId);
  if (existing) {
    existing.status = record.status;
    existing.at = record.finishedAt ?? iso();
  } else {
    k.addSettledEvent(record);
  }
}

/** Settle one Attempt exactly once: drain commits, release every lease, decide the
 * final status, persist it, then hand the logical outcome to observers.
 * @template {FinishingEntry} Entry
 * @param {Events & {
 *   work: {settled: import('./settlement.js').Waiters}, clearTimers: (entry: Entry) => void,
 *   live: (entry: Entry) => boolean, present: (record: LiveJob, entry: Entry) => void,
 *   refresh: (record: LiveJob, entry: Entry) => void, settleObserver: (entry: Entry) => void
 * }} k
 * @param {Entry} entry @param {Leases} leases @param {Completion} state @param {() => void} resolvePhysical
 */
export async function finalizeAttempt(k, entry, leases, state, resolvePhysical) {
  while (entry.commitsPending.size) await Promise.allSettled([...entry.commitsPending]);
  state = await releaseLeases(entry, leases, state);
  entry.controls = null;
  k.clearTimers(entry); entry.settling = true;
  if (entry.controller.signal.aborted || !k.live(entry)) {
    state = { finalState: { status: 'cancelled', endReason: 'user-cancel', attemptEndReason: 'user-cancel' }, outcome: { status: 'killed' } };
  } else if (entry.commitErrors.length && state.finalState.status === 'complete') {
    state = failed('artifact-commit-failed', 'An admitted artifact commit failed');
  }
  const next = nextRecord(entry, state.finalState);
  try { k.present(next, entry); }
  catch (error) {
    entry.presentation = null;
    forceFailed(next, { code: 'invalid-presentation', message: messageOf(error) });
    state = { ...state, outcome: { status: 'failed' } };
  }
  if (terminal(next.status)) k.addSettledEvent(next);
  k.refresh(next, { ...entry, settling: false });
  const c = entry.job.contract;
  try {
    if (entry.durable) await entry.durable.persist(next);
    replaceRecord(c, next);
    if (terminal(c.status)) { entry.notified = true; k.settleObserver(entry); }
  } catch (error) {
    replaceRecord(c, next);
    forceFailed(c, { code: 'store-write-failed', message: 'Job outcome could not be saved' });
    c.detail.durabilityError = hasFields(error) && 'code' in error && typeof error.code === 'string' && error.code ? error.code : 'store-write-failed';
    entry.recoveryBlocked = 'store-write-failed';
    state = { ...state, outcome: { status: 'failed' } };
    syncSettledEvent(k, c);
    k.work.settled.delete(entry.job.id); entry.resolveLogical();
  } finally {
    if (entry.cancelRequestedMs !== null && entry.cancelSettleMs === null) {
      entry.cancelSettleMs = Math.max(0, Math.round((performance.now() - entry.cancelRequestedMs) * 1000) / 1000);
    }
    if (terminal(c.status)) entry.settledIso = c.finishedAt || iso();
    entry.settling = false; k.refresh(c, entry); resolvePhysical();
  }
  return state;
}

// Every admitted lease must get its cleanup attempt even when another
// trusted adapter fails. A failed hook cannot strand logical/physical wait.
/** @param {FinishingEntry} entry @param {Leases} leases @param {Completion} state */
async function releaseLeases(entry, leases, state) {
  const steps = [() => leases.gateway?.drain(), () => leases.resourceLease?.finish(), () => leases.admissionLease?.finish?.(), () => entry.controls?.close?.()];
  for (const finish of steps) {
    try { const pending = finish(); if (pending?.then) await pending; }
    catch (error) { state = failed('adapter-cleanup-failed', messageOf(error)); }
  }
  return state;
}

/** @param {FinishingEntry} entry @param {FinalState} finalState */
function nextRecord(entry, finalState) {
  const next = structuredClone(entry.job.contract), attempts = next.runtime.attempts, attempt = attempts[attempts.length - 1];
  next.status = finalState.status; next.stage = { code: next.status }; next.runtime.activeAttemptId = null;
  attempt.status = finalState.attemptStatus || finalState.status; attempt.finishedAt = iso();
  if (finalState.attemptEndReason) attempt.endReason = finalState.attemptEndReason;
  if (finalState.checkpointRef) attempt.checkpointRef = finalState.checkpointRef;
  if (finalState.result !== undefined) next.result = finalState.result;
  if (finalState.error !== undefined) next.error = finalState.error;
  if (finalState.endReason !== undefined) next.endReason = finalState.endReason;
  if (entry.stopReason && entry.stopReason !== 'user-cancel') next.detail.stopReason = entry.stopReason;
  if (terminal(next.status)) next.finishedAt = iso();
  return next;
}
