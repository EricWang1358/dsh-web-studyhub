import { validateRuntimeContract } from '../contract.js';
import { LIMITS } from '../limits.js';
import { ACTIONS, denied, errorOf, terminal } from './shared.js';

/** @typedef {ReturnType<typeof validateRuntimeContract>} JobView */
/** A fresh contract gets actions when its first snapshot is taken.
 * @typedef {Omit<JobView, 'actions'> & {actions?: JobView['actions']}} PendingView
 */
/** @typedef {JobView['capabilities']} Capabilities */
/** @typedef {import('../validate-primitives.js').JsonMap} JsonMap */
/** @typedef {Pick<JobView, 'status' | 'result' | 'error' | 'calls' | 'startedAt'> & {
 *   legacyId: JobView['runtime']['legacyId'], attemptId: JobView['attemptId'], finishedAt: JobView['finishedAt']
 * }} PresentationInput */
/** @typedef {Partial<Pick<JobView, 'title' | 'stage' | 'progress' | 'detail'>> & {
 *   legacy?: JsonMap, events?: Array<JsonMap & {id: string}>
 * }} Presentation */
/** @typedef {{
 *   job: {contract: PendingView}, definition: {legacyFields?: readonly string[]},
 *   presentation?: ((input: PresentationInput) => Presentation) | null, presenting?: boolean,
 *   controls?: {settings: () => JsonMap[]} | null, settling?: boolean, recoveryBlocked?: string | null
 * }} ViewEntry */

const PRESENTATION_KEYS = ['title', 'stage', 'progress', 'detail', 'legacy', 'events'];
const PATCHED_KEYS = /** @type {const} */ (['title', 'stage', 'progress']);

/** Public view of a record: domain presentation, available actions, snapshot.
 * @template {ViewEntry} Entry
 * @param {{live: (entry: Entry) => boolean}} k
 */
export function viewOps(k) {
  /** @param {PendingView} contract @param {Entry | undefined} entry */
  const present = (contract, entry) => {
    if (!entry?.presentation || entry.presenting) return;
    entry.presenting = true;
    try {
      const value = entry.presentation({ status: contract.status, legacyId: contract.runtime.legacyId, attemptId: contract.attemptId,
        result: structuredClone(contract.result), error: structuredClone(contract.error), calls: structuredClone(contract.calls),
        startedAt: contract.startedAt, finishedAt: contract.finishedAt });
      if (!value || typeof value !== 'object' || Object.keys(value).some(key => !PRESENTATION_KEYS.includes(key))) throw errorOf('invalid-presentation');
      if (value.legacy && Object.keys(value.legacy).some(key => !entry.definition.legacyFields?.includes(key))) throw errorOf('invalid-presentation');
      /** @type {Partial<Pick<JobView, typeof PATCHED_KEYS[number] | 'detail' | 'events'>>} */
      const patch = {};
      for (const key of PATCHED_KEYS) if (value[key] !== undefined) copyField(patch, value, key);
      patch.detail = { ...contract.detail, ...value.detail, ...(value.legacy ? { legacy: value.legacy } : {}) };
      const events = [...contract.events];
      for (const event of value.events || []) {
        if (!event.id || event.type === 'settled') throw errorOf('invalid-presentation');
        const eventId = `${contract.attemptId}:domain:${event.id}`;
        if (!events.some(item => item.eventId === eventId)) events.push({ ...event, eventId, type: 'log' });
      }
      const settled = events.filter(event => event.type === 'settled');
      patch.events = [...settled, ...events.filter(event => event.type !== 'settled').slice(-LIMITS.domainEventsKept)];
      const checked = validateRuntimeContract({ ...contract, ...patch });
      for (const key of PATCHED_KEYS) if (Object.hasOwn(patch, key)) copyField(contract, checked, key);
      contract.detail = checked.detail;
      contract.events = checked.events;
    } finally { entry.presenting = false; }
  };

  /** @param {JobView['actions']} actions @param {Capabilities} caps @param {string} code */
  const denyAll = (actions, caps, code) => {
    for (const action of ACTIONS) {
      if (action === 'pause') actions.pause = { ...denied(code), mode: caps.pauseMode };
      else actions[action] = denied(code);
    }
  };
  /** @param {JobView['status']} status @param {Capabilities} caps */
  const pauseVerdict = (status, caps) => {
    if (!['queued', 'running'].includes(status)) return denied(terminal(status) ? 'job-ended' : 'not-running');
    if (caps.pauseMode === 'unsupported' || (caps.pauseMode === 'queued-only' && status !== 'queued')) return denied('capability-unsupported');
    return { available: true };
  };
  /** @param {PendingView} contract @param {Entry | undefined} entry */
  const refresh = (contract, entry) => {
    const { status, capabilities: caps } = contract;
    const ended = terminal(status), stopping = status === 'cancelling';
    contract.actions = {
      cancel: !caps.cancel ? denied('capability-unsupported') : ended ? denied('job-ended') : stopping ? denied('already-cancelling') : { available: true },
      pause: { ...pauseVerdict(status, caps), mode: caps.pauseMode },
      resume: status === 'paused' ? { available: true } : denied('not-paused'),
      retry: !caps.retry ? denied('capability-unsupported')
        : ['failed', 'cancelled', 'interrupted'].includes(status) ? { available: true } : denied(ended ? 'not-retryable' : 'not-ended'),
      set: !caps.set ? denied('capability-unsupported') : !entry?.controls ? denied('control-not-ready')
        : ended ? denied('job-ended') : stopping ? denied('already-cancelling') : { available: true, settings: entry.controls.settings() },
    };
    if (entry?.settling) denyAll(contract.actions, caps, 'job-settling');
    if (entry?.recoveryBlocked) denyAll(contract.actions, caps, entry.recoveryBlocked);
    if (entry && !k.live(entry)) denyAll(contract.actions, caps, 'scope-unloaded');
    // What a retry and a stop keep of the work done (retryKeeps / stopKeeps of the definition): the console words 接着做 and 停止 by it.
    // Absent says nothing, which reads as 'completed'.
    for (const [action, keeps] of /** @type {const} */ ([['retry', caps.retryKeeps], ['cancel', caps.stopKeeps]])) {
      if (keeps === 'completed' || keeps === 'nothing') Object.assign(contract.actions[action], { keeps });
    }
  };

  /** @param {Entry} entry */
  const snapshot = entry => { refresh(entry.job.contract, entry); return validateRuntimeContract(entry.job.contract); };
  return { present, refresh, snapshot };
}

/** @template {typeof PATCHED_KEYS[number]} Key
 * @param {Partial<Pick<JobView, Key>>} contract @param {Partial<Pick<JobView, Key>>} checked @param {Key} key
 */
function copyField(contract, checked, key) {
  contract[key] = checked[key];
}
