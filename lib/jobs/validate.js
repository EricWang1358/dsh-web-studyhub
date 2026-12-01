import {
  ACTIONS, ATTEMPT_END_REASONS, CALL_BOUNDARIES, CALL_STATUSES, COMPLETENESS_MODES, EXECUTION_MODES,
  JOB_END_REASONS, JOB_EXECUTION_MODES, KEEPS_MODES, PAUSE_MODES, PHYSICAL_STATUSES, RECOVERY_MODES,
  RUNTIME_CONTRACT_VERSION, STATUSES, STEP_STATUSES,
} from './constants.js';

export function rejectActiveJsonValues(value, key = '(root)') {
  if (typeof value === 'function') throw new TypeError(`plainData field ${key} cannot contain a function`);
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError('plainData must contain plain JSON objects');
  for (const [field, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (descriptor.get || descriptor.set) throw new TypeError(`plainData field ${field} cannot contain an accessor`);
    rejectActiveJsonValues(descriptor.value, field);
  }
}

const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMissing = (value) => value === undefined || value === null;
const failShape = (message) => { throw new TypeError(message); };

const checkWord = (value, path) => {
  if (typeof value !== 'string' || value.length < 1) failShape(`${path} expected string length >= 1`);
};
const checkString = (value, path) => {
  if (typeof value !== 'string') failShape(`${path} expected string`);
};
const checkBoolean = (value, path) => {
  if (typeof value !== 'boolean') failShape(`${path} expected boolean`);
};
const checkInteger = (minimum = 0) => (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < minimum) {
    failShape(`${path} expected integer >= ${minimum}`);
  }
};
const checkFiniteRange = (minimum, maximum) => (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    failShape(`${path} expected finite number in [${minimum}, ${maximum}]`);
  }
};
const checkOneOf = (values) => (value, path) => {
  if (!values.includes(value)) failShape(`${path} expected one of ${values.join(' | ')}`);
};
const checkConst = (expected) => (value, path) => {
  if (value !== expected) failShape(`${path} expected ${String(expected)}`);
};
const checkTimestamp = (value, path) => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) failShape(`${path}: invalid observed timestamp`);
};

function checkJsonValue(value, path) {
  if (value === null) return;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return;
  if (kind === 'number') {
    if (!Number.isFinite(value)) failShape(`${path}: number must be finite`);
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) checkJsonValue(value[index], `${path}[${index}]`);
    return;
  }
  if (kind === 'object') {
    for (const key of Object.keys(value)) {
      const entry = value[key];
      if (entry === undefined || typeof entry === 'symbol' || typeof entry === 'bigint') {
        failShape(`plainData field ${key || '(root)'} must contain JSON values`);
      }
      checkJsonValue(entry, `${path}.${key}`);
    }
    return;
  }
  failShape(`plainData field ${path} must contain JSON values`);
}

function checkPlainData(value, path) {
  if (!isPlainObject(value)) failShape(`${path} expected object`);
  checkJsonValue(value, path);
}

const checkArray = (itemValidator, { requiredItem = true } = {}) => (value, path) => {
  if (!Array.isArray(value)) failShape(`${path} expected array`);
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (isMissing(item)) {
      if (requiredItem) failShape(`${path}[${index}] missing required value`);
      continue;
    }
    itemValidator(item, `${path}[${index}]`);
  }
};

function checkRecord(value, path, fields, { closed = false, requiredKeys = [] } = {}) {
  if (!isPlainObject(value)) failShape(`${path} expected object`);
  if (closed) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key)) failShape(`unknown metadata field: ${key}`);
    }
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(value, key) || value[key] === undefined) failShape(`missing required field: ${key}`);
  }
  for (const [key, spec] of Object.entries(fields)) {
    const entry = value[key];
    if (isMissing(entry)) {
      if (spec.required) failShape(`${path}.${key} missing required value`);
      continue;
    }
    spec.validate(entry, `${path}.${key}`);
  }
}

const req = (validate) => ({ required: true, validate });
const opt = (validate) => ({ required: false, validate });

const EXECUTOR_FIELDS = {
  'dsh-jobs': { service: req(checkConst('dsh-jobs')), handleId: req(checkWord), ownerAgentId: req(checkWord) },
  'study-host': { service: req(checkConst('study-host')), handleId: req(checkWord) },
};

function checkExecutor(value, path) {
  if (!isPlainObject(value) || !Object.hasOwn(EXECUTOR_FIELDS, value.service)) {
    failShape(`${path} invalid executor`);
  }
  try { checkRecord(value, path, EXECUTOR_FIELDS[value.service], { closed: true }); }
  catch (error) { failShape(`${path}: ${error.message}`); }
}

const ATTEMPT_FIELDS = {
  jobId: req(checkWord),
  attemptId: req(checkWord),
  definitionVersion: req(checkInteger(1)),
  status: req(checkOneOf(PHYSICAL_STATUSES)),
  executor: opt(checkExecutor),
  policySnapshot: req(checkPlainData),
  startedAt: opt(checkTimestamp),
  finishedAt: opt(checkTimestamp),
  endReason: opt(checkOneOf(ATTEMPT_END_REASONS)),
  checkpointRef: opt(checkWord),
};
const checkAttempt = (value, path) => checkRecord(value, path, ATTEMPT_FIELDS, { closed: true, requiredKeys: ['executor'] });

const STEP_FIELDS = {
  jobId: req(checkWord),
  attemptId: req(checkWord),
  stepKey: req(checkWord),
  stepRunId: req(checkWord),
  status: req(checkOneOf(STEP_STATUSES)),
  checkpointRef: opt(checkWord),
};
const checkStep = (value, path) => checkRecord(value, path, STEP_FIELDS, { closed: true });

const OBSERVATION_FIELDS = {
  boundary: req(checkOneOf(CALL_BOUNDARIES)),
  requestCount: opt(checkInteger(0)),
};
const checkObservation = (value, path) => checkRecord(value, path, OBSERVATION_FIELDS, { closed: true, requiredKeys: ['requestCount'] });

const CALL_FIELDS = {
  callId: req(checkWord),
  jobId: req(checkWord),
  attemptId: req(checkWord),
  stepKey: req(checkWord),
  stepRunId: opt(checkWord),
  kind: req(checkWord),
  stage: opt(checkWord),
  slot: opt(checkInteger(1)),
  queuedAt: opt(checkTimestamp),
  startedAt: opt(checkTimestamp),
  firstOutputAt: opt(checkTimestamp),
  endedAt: opt(checkTimestamp),
  status: req(checkOneOf(CALL_STATUSES)),
  runner: opt(checkWord),
  childId: opt(checkWord),
  parentId: opt(checkWord),
  part: opt(checkInteger(1)),
  parts: opt(checkInteger(1)),
  reasoning: opt(checkWord),
  tokens: opt(checkInteger(0)),
  file: opt(checkWord),
  reason: opt(checkWord),
  observation: req(checkObservation),
};
const checkCall = (value, path) => checkRecord(value, path, CALL_FIELDS);

const CAPABILITY_FIELDS = {
  cancel: req(checkBoolean),
  pauseMode: req(checkOneOf(PAUSE_MODES)),
  recoveryMode: req(checkOneOf(RECOVERY_MODES)),
  retry: req(checkBoolean),
  set: req(checkBoolean),
  executionModes: req(checkArray(checkOneOf(EXECUTION_MODES))),
  retryKeeps: opt(checkOneOf(KEEPS_MODES)),
  stopKeeps: opt(checkOneOf(KEEPS_MODES)),
};
const checkCapabilities = (value, path) => checkRecord(value, path, CAPABILITY_FIELDS, { closed: true });

const RUNTIME_FIELDS = {
  schemaVersion: req(checkConst(1)),
  definitionVersion: req(checkInteger(1)),
  scopeId: req(checkWord),
  legacyId: opt(checkWord),
  activeAttemptId: opt(checkWord),
  attempts: req(checkArray(checkAttempt)),
  steps: req(checkArray(checkStep)),
};
const checkRuntime = (value, path) => checkRecord(value, path, RUNTIME_FIELDS, { closed: true, requiredKeys: ['activeAttemptId'] });

const ACTION_REASON_FIELDS = { code: req(checkWord) };
const checkReason = (value, path) => checkRecord(value, path, ACTION_REASON_FIELDS);
const ACTION_FIELDS = { available: req(checkBoolean), reason: opt(checkReason) };
const checkAction = (value, path) => checkRecord(value, path, ACTION_FIELDS);
const WAITING_FIELDS = { reason: req(checkWord), count: req(checkInteger(0)) };
const checkWaiting = (value, path) => checkRecord(value, path, WAITING_FIELDS);
const PAUSE_ACTION_FIELDS = { ...ACTION_FIELDS, mode: req(checkOneOf(PAUSE_MODES)), waiting: opt(checkWaiting) };
const SET_ACTION_FIELDS = { ...ACTION_FIELDS, settings: opt(checkArray(checkPlainData)) };
const ACTIONS_FIELDS = {
  cancel: req(checkAction),
  pause: req((value, path) => checkRecord(value, path, PAUSE_ACTION_FIELDS)),
  resume: req(checkAction),
  retry: req(checkAction),
  set: req((value, path) => checkRecord(value, path, SET_ACTION_FIELDS)),
};
const checkActions = (value, path) => checkRecord(value, path, ACTIONS_FIELDS);

const STAGE_FIELDS = { code: req(checkWord), args: opt(checkPlainData), text: opt(checkString) };
const SEGMENT_FIELDS = { stage: req(checkWord), done: req(checkInteger(0)), total: opt(checkInteger(0)) };
const PROGRESS_FIELDS = {
  done: req(checkInteger(0)),
  total: opt(checkInteger(0)),
  unit: opt(checkWord),
  percent: opt(checkFiniteRange(0, 100)),
  segments: req(checkArray((value, path) => checkRecord(value, path, SEGMENT_FIELDS, { requiredKeys: ['total'] }))),
};
const REF_FIELDS = { kind: req(checkWord), id: req(checkWord) };
const RESULT_FIELDS = {
  refs: req(checkArray((value, path) => checkRecord(value, path, REF_FIELDS))),
  completeness: opt(checkOneOf(COMPLETENESS_MODES)),
};
const ERROR_FIELDS = { message: req(checkString), code: opt(checkWord) };
const USAGE_FIELDS = { tokens: opt(checkInteger(0)), tokenUsage: opt(checkPlainData), calls: opt(checkInteger(0)) };
const EXECUTION_FIELDS = { mode: opt(checkOneOf(JOB_EXECUTION_MODES)) };

const JOB_FIELDS = {
  contractVersion: req(checkConst(RUNTIME_CONTRACT_VERSION)),
  jobId: req(checkWord),
  attemptId: opt(checkWord),
  kind: req(checkWord),
  title: opt(checkString),
  status: req(checkOneOf(STATUSES)),
  endReason: opt(checkOneOf(JOB_END_REASONS)),
  stage: req((value, path) => checkRecord(value, path, STAGE_FIELDS)),
  progress: req((value, path) => checkRecord(value, path, PROGRESS_FIELDS, { requiredKeys: ['total', 'unit', 'percent'] })),
  actions: req(checkActions),
  result: req((value, path) => checkRecord(value, path, RESULT_FIELDS, { requiredKeys: ['completeness'] })),
  error: opt((value, path) => checkRecord(value, path, ERROR_FIELDS)),
  usage: req((value, path) => checkRecord(value, path, USAGE_FIELDS, { requiredKeys: ['tokens', 'tokenUsage', 'calls'] })),
  execution: req((value, path) => checkRecord(value, path, EXECUTION_FIELDS, { requiredKeys: ['mode'] })),
  detail: req(checkPlainData),
  startedAt: opt(checkTimestamp),
  finishedAt: opt(checkTimestamp),
  calls: req(checkArray(checkCall)),
  events: req(checkArray(checkPlainData)),
  capabilities: req(checkCapabilities),
  runtime: req(checkRuntime),
};

function validateJobShape(value) {
  rejectActiveJsonValues(value);
  const job = structuredClone(value);
  checkRecord(job, '$', JOB_FIELDS, { requiredKeys: ['title', 'error', 'startedAt'] });
  return job;
}

export function validateRuntimeContract(value) {
  const check = (condition, code, message) => {
    if (!condition) throw Object.assign(new TypeError(message), { code });
  };
  check(value?.contractVersion === RUNTIME_CONTRACT_VERSION, 'unsupported-contract-version', 'contractVersion must explicitly be 2; v1 records are not promoted');
  if (value?.runtime && typeof value.runtime === 'object') {
    check(value.runtime.schemaVersion === 1, 'unsupported-runtime-schema-version', 'runtime.schemaVersion must explicitly be 1');
  }
  let job;
  try { job = validateJobShape(value); }
  catch (error) { throw Object.assign(new TypeError(error.message), { code: 'invalid-contract-shape' }); }
  const reference = (condition, message) => check(condition, 'invalid-contract-reference', message);
  const { attempts, steps, activeAttemptId } = job.runtime;
  const unique = (records, key) => {
    const seen = new Set();
    for (const entry of records) {
      reference(!seen.has(entry[key]), `duplicate ${key}: ${entry[key]}`);
      seen.add(entry[key]);
    }
  };
  unique(attempts, 'attemptId'); unique(steps, 'stepRunId'); unique(job.calls, 'callId');
  for (const entry of attempts) {
    reference(entry.jobId === job.jobId, `Attempt ${entry.attemptId} belongs to another Job`);
    if (entry.endReason === 'checkpoint-pause') {
      reference(entry.status === 'complete' && !!entry.checkpointRef, 'checkpoint-pause requires a completed physical Attempt with a checkpoint reference');
    }
    if (entry.endReason === 'executor-lost') reference(entry.status === 'interrupted', 'executor-lost requires an interrupted physical Attempt');
  }
  const latest = attempts.at(-1);
  reference(latest ? job.attemptId === latest.attemptId : job.attemptId == null, 'root attemptId must select the latest physical Attempt, or be absent before admission');
  if (latest) reference(latest.definitionVersion === job.runtime.definitionVersion, 'latest physical Attempt must match the current admitted definitionVersion');
  const active = attempts.filter(entry => ['queued', 'running', 'pausing', 'cancelling'].includes(entry.status));
  reference(active.length <= 1, 'multiple active physical Attempts belong to one Job');
  reference(active.length ? active[0].attemptId === activeAttemptId : activeAttemptId === null, 'activeAttemptId must select the sole active physical Attempt or be null');
  reference(!active.length || activeAttemptId === job.attemptId, 'active physical Attempt must be the latest physical Attempt');
  if (job.status === 'running') reference(activeAttemptId !== null, 'a running logical Job requires an active physical Attempt');
  if (job.status === 'queued' && active.length) reference(active[0].status === 'queued', 'a queued logical Job cannot have a physical Attempt already executing');
  if (job.status === 'paused') reference(activeAttemptId === null, 'a paused logical Job has no active physical Attempt');
  if (['complete', 'failed', 'cancelled', 'interrupted'].includes(job.status)) {
    reference(activeAttemptId === null, 'a terminal logical Job has no active physical Attempt');
    reference(job.status !== 'complete' || latest?.endReason !== 'checkpoint-pause', 'checkpoint pause cannot complete the logical Job');
    const cancelledAfterPause = job.status === 'cancelled' && latest?.status === 'complete' && latest.endReason === 'checkpoint-pause';
    reference(!latest || latest.status === job.status || cancelledAfterPause,
      'a terminal logical Job must agree with its latest physical Attempt, except cancellation after checkpoint pause');
  }
  if (job.status === 'paused' && job.capabilities.pauseMode === 'checkpoint') {
    reference(!!latest && latest.status === 'complete' && latest.endReason === 'checkpoint-pause' && !!latest.checkpointRef,
      'checkpoint-paused logical Job requires its latest physical Attempt to complete at a referenced checkpoint');
  }
  for (const entry of steps) {
    reference(entry.jobId === job.jobId, `Step ${entry.stepRunId} belongs to another Job`);
    reference(attempts.some(attempt => attempt.attemptId === entry.attemptId), `Step ${entry.stepRunId} refers to an unknown Attempt`);
  }
  for (const call of job.calls) {
    reference(call.jobId === job.jobId, `Call ${call.callId} belongs to another Job`);
    reference(attempts.some(attempt => attempt.attemptId === call.attemptId), `Call ${call.callId} refers to an unknown Attempt`);
    if (call.stepRunId != null) reference(steps.some(step => step.stepRunId === call.stepRunId && step.attemptId === call.attemptId && step.stepKey === call.stepKey),
      `Call ${call.callId} refers to an inconsistent physical Step run`);
    const { boundary, requestCount } = call.observation;
    const expected = boundary === 'external-request' ? 1 : boundary === 'local-wait' ? 0 : null;
    check(requestCount === expected && (boundary !== 'local-wait' || call.kind === 'wait') && (boundary !== 'external-request' || call.kind !== 'wait'),
      'invalid-call-observation', `Call ${call.callId}: ${boundary} requires observed requestCount ${expected}`);
  }
  const capability = (condition, message) => check(condition, 'inconsistent-capability', message);
  for (const name of ACTIONS) {
    capability(job.actions[name].available || !!job.actions[name].reason?.code, `${name}: an unavailable action requires a reason code`);
    if (['cancel', 'retry', 'set'].includes(name)) capability(!job.actions[name].available || job.capabilities[name], `${name}: capability is unsupported`);
  }
  capability(job.actions.pause.mode === job.capabilities.pauseMode, 'actions.pause.mode disagrees with capabilities.pauseMode');
  if (job.capabilities.pauseMode === 'unsupported') capability(!job.actions.pause.available && !job.actions.resume.available && !['pausing', 'paused'].includes(job.status),
    'pause/resume or paused state cannot be advertised when pause is unsupported');
  if (job.capabilities.pauseMode === 'queued-only') {
    capability(!job.actions.pause.available || (job.status === 'queued' && (!latest || latest.status === 'queued')),
      'queued-only pause cannot be offered after execution started');
  }
  return job;
}

/** Read an explicitly versioned public contract without promoting legacy data. */
export function readJobContract(value) {
  if (value?.contractVersion === 1) return structuredClone(value);
  if (value?.contractVersion === RUNTIME_CONTRACT_VERSION) return validateRuntimeContract(value);
  throw Object.assign(new TypeError('contractVersion must explicitly be 1 or 2'), { code: 'unsupported-contract-version' });
}
