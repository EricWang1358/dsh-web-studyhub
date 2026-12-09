import { GENERATION_FIELDS, presentGeneration } from './generation-view.js';
import { gatewayModels } from './gateway-model.js';
import { controlAdapter, linkedController, outcomeOf } from './attempt.js';
import { checkpointOf } from './checkpoint-ref.js';
import { JOB_TITLES } from './messages.js';
import { NO_CONTROL } from './submit-generation.js';
import { calibrationModel } from '../../../estimate-calibration.js';
import { generationNotices } from './notices.js';
import { REFERENCE_MISSING_CODE } from '../../../question-references.js';

/* A question run, and a top-up that publishes into its deck, as jobs of the unified runtime. The runtime owns the identity, the queue turn, the
   lifecycle, every model call and the usage; the executor the entry point hands over (../generate/execute.js) still decides what a run does. Attempt-local
   state lives on the admission lease; the bindings are only read.
   A run can be tried again (`retry`): the new Attempt does not repeat the old closure, it prepares the request again from its saved arguments
   (binding.prepare), which continues the draft the earlier Attempt left (the draft is the checkpoint). When the family's restart switch is on
   (binding.runs), the arguments and the runtime's record are kept on disk, so the same applies after the process was restarted. */

const CAPABILITIES = Object.freeze({ cancel: true, set: true, retry: true, pauseMode: 'unsupported', recoveryMode: 'retry-from-start', executionModes: ['direct', 'subagent'] });
// The prepared run an entry point handed over is for the first Attempt only: later Attempts prepare their own.
const handedOver = new WeakSet();

/** The run this Attempt executes: the one the entry point prepared, or - for a retry or after a restart - one prepared again from the saved arguments. */
async function preparedFor(context, input, { task, prepare }) {
  if (task && !handedOver.has(task)) { handedOver.add(task); return task; }
  const attemptModel = calibrationModel(context.modelRoute) ?? null;
  return prepare({ kind: input.kind, args: input.args, runId: context.jobId, persistence: context.persistence, model: attemptModel, choice: context.retryChoice });
}

/** Before a retry changes anything: a sample paper that is gone refuses it where the caller can answer (go on without it), as a retry in the job table does.
 * Whatever else the preparation would refuse, the new Attempt says itself. */
async function checkRetry(input, { checkSamples }, { jobId, persistence, choice }) {
  try { await checkSamples?.({ kind: input.kind, args: input.args, runId: jobId, persistence, choice }); }
  catch (error) { if (error?.code === REFERENCE_MISSING_CODE) throw error; }
}

/** Wait for this library's turn. The card is presentable (and its live settings adjustable) from the moment the job is queued. */
async function admit(context, input, binding) {
  const task = await preparedFor(context, input, binding);
  const defaultModel = calibrationModel(context.modelRoute) ?? null;
  const dispatchedModels = new Map();
  const view = structuredClone(task.seed), reader = presentGeneration(view, dispatchedModels);
  context.present(reader);
  const control = task.makeControl?.(view) ?? NO_CONTROL;
  if (task.makeControl) context.controls(controlAdapter(control));
  const turn = binding.queue.enter(binding.root, context.signal);
  await turn.admitted;
  return { finish: turn.leave, state: { task, view, control, reader, defaultModel, dispatchedModels } };
}

async function run(context, _input, binding) {
  const { task, view, control, reader, defaultModel, dispatchedModels } = context.admission.state;
  const record = binding.work.jobs.get(view.id);
  const controller = linkedController(context.signal, view, record);
  // `job.message` pushes onto the record it finds in the job table; the executor reads the same list.
  if (record) record.messages = view.messages;
  // Something outside the runtime stopped the run through the job table (deleting its draft marks the record and aborts its controller): the runtime ends the job as stopped.
  controller.signal.addEventListener('abort', () => {
    const outside = !context.signal.aborted && record?.cancelRequestedAt && controller.signal.reason?.code !== 'GENERATION_BUDGET';
    if (outside) void binding.jobs?.control(view.id, 'cancel').catch(() => {});
  }, { once: true });
  binding.work.generationControllers.set(view.id, controller);
  const refresh = () => { try { context.present(reader); } catch { /* the Attempt is over: nothing is left to show */ } };
  const trace = binding.traceFor?.({ jobId: context.jobId, attemptId: context.attemptId, course: task.traceCourse ?? view.course });
  const models = gatewayModels({ ...task.models, trace, outputs: binding.work.jobOutputs, gateway: context.gateway, control, defaultModel, dispatchedModels,
    currentModel: () => context.modelRoute, jobId: () => view.id, refresh });
  // Durable runs keep the draft they just saved as their checkpoint (what a later Attempt must find unchanged).
  const checkpoint = binding.runs ? async draft => { refresh(); await context.saveCheckpoint((task.checkpointOf ?? checkpointOf)(draft)); } : undefined;
  // A publication is one write: durable runs commit it through the runtime (and keep the plan it follows), others just do it.
  const commit = context.persistence ? (key, prepared, adapter) => context.commitArtifact(key, prepared, adapter) : undefined;
  await task.execute({ job: view, control, controller, models, runId: context.jobId, checkpoint, commit, plans: context.persistence?.plan });
  return outcomeOf(view);
}

/** The card as the entry point prepared it, shown from the moment the job is accepted (a second start, the list and the status find it whole); admit then presents its live view. */
const initialPresentation = (_input, { task }) => presentGeneration(structuredClone(task.seed));

/** The same sinks twice (lib/jobs/notices.js): `notifications` for a run that is not durable, those of the opened port for one that is. */
const define = kind => ({ kind, version: 1, title: JOB_TITLES[kind], legacyFields: GENERATION_FIELDS, capabilities: CAPABILITIES, initialPresentation, admit, run, checkRetry,
  notifications: generationNotices(),
  // A submission that is not durable (the restart switch is off) is declined: an ordinary in-process job.
  persistence: { async open(input, binding) {
    if (!binding.runs) return null;
    // `waitForDelivery`: whoever waits for the run sees its notice already delivered, as it was when the executor announced before it settled.
    return { ...await binding.runs.open(input), notifications: generationNotices(binding), waitForDelivery: true };
  } } });
export const generationDefinition = define('generation');
export const supplementDefinition = define('supplement');
export const repairDefinition = define('draft-repair');
export const publishDefinition = define('draft-publish');
/** "<kind>@<version>" of a definition: the part of a frozen input (input-ref.js) that says which code made the checkpoint. */
const DEFINITIONS = { generation: generationDefinition, supplement: supplementDefinition, 'draft-repair': repairDefinition, 'draft-publish': publishDefinition };
export const definitionRef = kind => `${kind}@${DEFINITIONS[kind].version}`;
