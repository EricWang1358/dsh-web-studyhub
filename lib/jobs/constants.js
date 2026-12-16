export const RUNTIME_CONTRACT_VERSION = 2;
export const STATUSES = Object.freeze(/** @type {const} */ (['queued', 'running', 'pausing', 'paused', 'cancelling', 'cancelled', 'complete', 'failed', 'interrupted']));
export const STATUS = Object.freeze(Object.fromEntries(STATUSES.map((name) => [name.toUpperCase(), name])));
/** @type {Set<unknown>} */
const LIVE = new Set([STATUS.QUEUED, STATUS.RUNNING, STATUS.PAUSING, STATUS.PAUSED, STATUS.CANCELLING]);
/** Still a live job: waiting, working, pausing or paused, or stopping. @param {unknown} status */
export const isLiveStatus = (status) => LIVE.has(status);
export const PHYSICAL_STATUSES = Object.freeze(STATUSES.filter(value => value !== 'paused'));
export const ACTIONS = Object.freeze(/** @type {const} */ (['cancel', 'pause', 'resume', 'retry', 'set']));
export const PAUSE_MODES = Object.freeze(/** @type {const} */ (['unsupported', 'queued-only', 'checkpoint']));
export const RECOVERY_MODES = Object.freeze(/** @type {const} */ (['none', 'retry-from-start', 'resume-checkpoint']));
export const EXECUTION_MODES = Object.freeze(/** @type {const} */ (['direct', 'subagent']));
export const KEEPS_MODES = Object.freeze(/** @type {const} */ (['completed', 'nothing']));
export const ATTEMPT_END_REASONS = Object.freeze(/** @type {const} */ (['checkpoint-pause', 'user-cancel', 'superseded', 'executor-lost']));
export const JOB_END_REASONS = Object.freeze(/** @type {const} */ (['user-cancel', 'superseded']));
export const STEP_STATUSES = Object.freeze(/** @type {const} */ (['queued', 'running', 'complete', 'failed', 'cancelled', 'interrupted', 'skipped']));
export const CALL_STATUSES = Object.freeze(/** @type {const} */ (['running', 'ok', 'failed', 'cancelled', 'skipped', 'waiting']));
export const CALL_BOUNDARIES = Object.freeze(/** @type {const} */ (['external-request', 'host-attempt', 'legacy', 'local-wait', 'local-process']));
export const JOB_EXECUTION_MODES = Object.freeze(/** @type {const} */ (['direct', 'subagent', 'mixed']));
export const COMPLETENESS_MODES = Object.freeze(/** @type {const} */ (['complete', 'partial']));
