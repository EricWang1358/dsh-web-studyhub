import Schema from 'schemastery';
import {
  ACTIONS, ATTEMPT_END_REASONS, CALL_BOUNDARIES, CALL_STATUSES, COMPLETENESS_MODES, EXECUTION_MODES,
  JOB_END_REASONS, JOB_EXECUTION_MODES, KEEPS_MODES, PAUSE_MODES, PHYSICAL_STATUSES, RECOVERY_MODES,
  RUNTIME_CONTRACT_VERSION, STATUSES, STEP_STATUSES,
} from './constants.js';
import { rejectActiveJsonValues } from './validate.js';

// Canonical runtime contract shapes. Cross-field invariants live in validate.js / contract.js.
export { ACTIONS, PAUSE_MODES, RUNTIME_CONTRACT_VERSION, STATUSES, rejectActiveJsonValues };

const word = () => Schema.string().min(1);
/** @param {number} value */
const finite = value => {
  if (!Number.isFinite(value)) throw new TypeError('number must be finite');
  return value;
};
/** @param {Schema<number>} inner */
const finiteNumber = inner => Schema.transform(inner, finite, true);
const integer = (minimum = 0) => finiteNumber(Schema.number().min(minimum).step(1));
/** @template {string} T @param {readonly T[]} values */
const oneOf = values => Schema.union(values.map(value => Schema.const(value)));
const status = () => oneOf(STATUSES);
const physicalStatus = () => oneOf(PHYSICAL_STATUSES);
const timestamp = () => Schema.transform(Schema.string(), value => {
  if (!Number.isFinite(Date.parse(value))) throw new TypeError('invalid observed timestamp');
  return value;
}, true);
/** @type {Schema<import('./validate-primitives.js').JsonValue>} */
const jsonData = Schema.lazy(() => Schema.union([
  Schema.string(), finiteNumber(Schema.number()), Schema.boolean(), Schema.const(null), Schema.array(jsonData), Schema.dict(jsonData),
]));
const plainData = () => Schema.transform(/** @type {Schema<import('./validate-primitives.js').JsonMap>} */ (Schema.any()), value => {
  // Check raw data before projection or stringify can rewrite it. Reject carried
  // functions first: stringify invokes toJSON before it invokes its replacer.
  rejectActiveJsonValues(value);
  JSON.stringify(value, function (key, entry) {
    const raw = this[key];
    if (raw === undefined || ['symbol', 'bigint'].includes(typeof raw)) throw new TypeError(`plainData field ${key || '(root)'} must contain JSON values`);
    if (typeof raw === 'number') finite(raw);
    return entry;
  });
  return Schema.dict(jsonData)(value);
}, true);

// Validate the declared shape, then inspect original keys so projection cannot
// hide unknown metadata or missing fields. Public read extensions are preserved.
/**
 * @template {Record<string, Schema<never, unknown>>} F
 * @param {F} fields
 * @param {{ closed?: boolean, requiredKeys?: readonly (keyof F & string)[] }} [options]
 */
function record(fields, { closed = false, requiredKeys = [] } = {}) {
  const shape = Schema.object(fields).required();
  /** @type {Schema<NonNullable<Parameters<typeof shape>[0]>>} */
  const raw = Schema.any().required();
  return Schema.transform(raw, value => {
    const parsed = shape(value);
    if (closed) for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key)) throw new TypeError(`unknown metadata field: ${key}`);
    }
    for (const key of requiredKeys) if (!Object.hasOwn(value, key) || value[key] === undefined) throw new TypeError(`missing required field: ${key}`);
    return parsed;
  }, true).required();
}

const dshExecutor = record({ service: Schema.const('dsh-jobs').required(), handleId: word().required(), ownerAgentId: word().required() }, { closed: true });
const hostExecutor = record({ service: Schema.const('study-host').required(), handleId: word().required() }, { closed: true });
const executor = Schema.union([dshExecutor, hostExecutor]);
export const AttemptSchema = record({
  jobId: word().required(), attemptId: word().required(), definitionVersion: integer(1).required(),
  status: physicalStatus().required(), executor: Schema.union([Schema.const(null), executor]), policySnapshot: plainData().required(),
  startedAt: timestamp(), finishedAt: timestamp(),
  endReason: oneOf(ATTEMPT_END_REASONS), checkpointRef: word(),
}, { closed: true, requiredKeys: ['executor'] });

export const StepSchema = record({
  jobId: word().required(), attemptId: word().required(), stepKey: word().required(), stepRunId: word().required(),
  status: oneOf(STEP_STATUSES).required(), checkpointRef: word(),
}, { closed: true });

const observation = record({
  boundary: oneOf(CALL_BOUNDARIES).required(), requestCount: integer(),
}, { closed: true, requiredKeys: ['requestCount'] });
export const CallSchema = record({
  callId: word().required(), jobId: word().required(), attemptId: word().required(), stepKey: word().required(), stepRunId: word(),
  kind: word().required(), stage: word(), slot: integer(1), queuedAt: timestamp(), startedAt: timestamp(), firstOutputAt: timestamp(), endedAt: timestamp(),
  status: oneOf(CALL_STATUSES).required(), runner: word(), childId: word(), parentId: word(),
  part: integer(1), parts: integer(1), reasoning: word(), tokens: integer(), file: word(), reason: word(), observation,
});

const capabilities = record({
  cancel: Schema.boolean().required(), pauseMode: oneOf(PAUSE_MODES).required(),
  recoveryMode: oneOf(RECOVERY_MODES).required(), retry: Schema.boolean().required(), set: Schema.boolean().required(),
  executionModes: Schema.array(oneOf(EXECUTION_MODES).required()).required(),
  retryKeeps: oneOf(KEEPS_MODES), stopKeeps: oneOf(KEEPS_MODES),
}, { closed: true });
const runtime = record({
  schemaVersion: Schema.const(1).required(), definitionVersion: integer(1).required(), scopeId: word().required(), legacyId: word(),
  activeAttemptId: word(), attempts: Schema.array(AttemptSchema).required(), steps: Schema.array(StepSchema).required(),
}, { closed: true, requiredKeys: ['activeAttemptId'] });
/** The read schema uses null as the default for absent controls.
 * @template S, T @param {Schema<S, T | null>} schema */
const defaultNull = schema => schema.default(null);
const actionFields = { available: Schema.boolean().required(), reason: defaultNull(Schema.object({ code: word().required() })) };
const action = record(actionFields);
const actions = record({
  cancel: action, pause: record({ ...actionFields, mode: oneOf(PAUSE_MODES).required(),
    waiting: defaultNull(Schema.object({ reason: word().required(), count: integer().required() })) }), resume: action, retry: action,
  set: record({ ...actionFields, settings: defaultNull(Schema.array(plainData().required())) }),
});

export const JobSchema = record({
  contractVersion: Schema.const(RUNTIME_CONTRACT_VERSION).required(), jobId: word().required(), attemptId: word(), kind: word().required(), title: Schema.string(),
  status: status().required(), endReason: oneOf(JOB_END_REASONS), stage: record({ code: word().required(), args: plainData(), text: Schema.string() }),
  progress: record({ done: integer().required(), total: integer(), unit: word(), percent: finiteNumber(Schema.number().min(0).max(100)),
    segments: Schema.array(record({ stage: word().required(), done: integer().required(), total: integer() }, { requiredKeys: ['total'] })).required(),
  }, { requiredKeys: ['total', 'unit', 'percent'] }),
  actions,
  result: record({ refs: Schema.array(record({ kind: word().required(), id: word().required() })).required(), completeness: oneOf(COMPLETENESS_MODES) },
    { requiredKeys: ['completeness'] }),
  error: Schema.union([Schema.const(null), record({ message: Schema.string().required(), code: word() })]),
  usage: record({ tokens: integer(), tokenUsage: plainData(), calls: integer() }, { requiredKeys: ['tokens', 'tokenUsage', 'calls'] }),
  execution: record({ mode: oneOf(JOB_EXECUTION_MODES) }, { requiredKeys: ['mode'] }), detail: plainData().required(),
  startedAt: timestamp(), finishedAt: timestamp(), calls: Schema.array(CallSchema).required(), events: Schema.array(plainData().required()).required(), capabilities, runtime,
}, { requiredKeys: ['title', 'error', 'startedAt'] });
