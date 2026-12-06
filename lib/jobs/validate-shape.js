import {
  ATTEMPT_END_REASONS, CALL_BOUNDARIES, CALL_STATUSES, COMPLETENESS_MODES, EXECUTION_MODES,
  JOB_END_REASONS, JOB_EXECUTION_MODES, KEEPS_MODES, PAUSE_MODES, PHYSICAL_STATUSES, RECOVERY_MODES,
  RUNTIME_CONTRACT_VERSION, STATUSES, STEP_STATUSES,
} from './constants.js';
import {
  checkArray, checkBoolean, checkConst, checkFiniteRange, checkInteger, checkOneOf,
  checkPlainData, checkRecord, checkString, checkTimestamp, checkWord,
  failShape, isPlainObject, opt, rejectActiveJsonValues, req,
} from './validate-primitives.js';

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

export function validateJobShape(value) {
  rejectActiveJsonValues(value);
  const job = structuredClone(value);
  checkRecord(job, '$', JOB_FIELDS, { requiredKeys: ['title', 'error', 'startedAt'] });
  return job;
}
