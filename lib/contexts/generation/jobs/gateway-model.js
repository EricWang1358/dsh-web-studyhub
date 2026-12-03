import { unifyCall } from '../../../job-calls.js';
import { EFFORT_PREFERENCES, FOLLOW_EFFORT } from '../../../model-effort.js';
import { effortKey, effortStageOf } from '../../../stage-effort.js';
import { GENERATION_TIMEOUT_MS, SECTION_WEIGHT_TIMEOUT_MS } from '../../../generation-limits.js';
import { LIMITS } from '../../../jobs/limits.js';
import { stepKeyOf } from './step-identity.js';
import { replyCounts } from '../../../call-counts.js';
import { calibrationModel } from '../../../estimate-calibration.js';
import { lightModelOf, modelOfKey } from '../../../job-model.js';
import { stageRequest } from '../../../prompt-order.js';

const count = value => (Number.isInteger(value) && value >= 1 ? value : undefined);
const labelsOf = ({ stage, part, slot, round, retry, waitedMs }) => Object.fromEntries(Object.entries({
  stage: typeof stage === 'string' ? stage.slice(0, LIMITS.stepLabelLength) : undefined, part: count(part), slot: count(slot),
  round: count(round), retry: count(retry), queuedMs: Number.isFinite(waitedMs) ? Math.round(waitedMs) : undefined,
}).filter(([, value]) => value !== undefined));

/** How a generation run asks its model when the runtime runs it: every call is a step of the runtime's gateway, which owns the reasoning
 * level, the execution mode and the usage of the call. The section weights use the host's light lane. The executor sees the same two functions as with legacy-model.js.
 * `refresh()` re-reads the record into the card after each call (the executor reads the tally and the steps from it). */
export function gatewayModels({
  gateway, control, performance = {}, lightModel, offersModel, feature, outputs, defaultModel, dispatchedModels, currentModel, jobId, refresh, executionMode,
}) {
  const configuredLight = lightModelOf(lightModel);
  const activeLight = () => configuredLight && offersModel?.(configuredLight) !== false ? configuredLight : null;
  // The level the learner set for the stage this call belongs to; anything else follows the session's level, as the legacy path did.
  const effortOf = stage => {
    const wanted = stage && (control.values[effortKey(stage)] ?? performance[effortKey(stage)]);
    return EFFORT_PREFERENCES.includes(wanted) ? wanted : FOLLOW_EFFORT;
  };
  const capLow = wanted => (wanted === 'lowest' ? 'lowest' : 'low');
  const sink = {
    open: callId => outputs.open(jobId(), callId), append: (callId, text) => outputs.append(jobId(), callId, text),
    reasoning: (callId, size) => outputs.reasoning(jobId(), callId, size), close: callId => outputs.close(jobId(), callId),
  };
  const policyOf = (purpose, call) => call.light
    ? { purpose, feature: call.feature ?? feature, requestedEffort: 'default', executionMode: 'direct', budget: { timeoutMs: SECTION_WEIGHT_TIMEOUT_MS } }
    : { purpose, feature: call.feature ?? feature,
      requestedEffort: purpose === 'translate' ? capLow(effortOf(effortStageOf(call.stage))) : effortOf(effortStageOf(call.stage)),
      executionMode: Array.isArray(call.images) && call.images.length ? 'direct' : (call.executionMode ?? executionMode ?? 'direct'),
      budget: performance.jobTimeoutMinutes === 0 ? null : { timeoutMs: GENERATION_TIMEOUT_MS } };

  // One gateway step per call; the host model the gateway uses is already prepared like every other model call (language, local content).
  // Sources-first prompts are ordered before sending (`stageRequest`), and prefix-disjoint mechanical steps may opt into `lightRoute`.
  const ask = async (rawSystem, rawPrompt, call) => {
    const hasImages = Array.isArray(call.images) && call.images.length > 0;
    const { system, prompt } = (call.light || hasImages) ? { system: rawSystem, prompt: rawPrompt } : stageRequest(rawSystem, rawPrompt);
    const purpose = unifyCall({ stage: call.stage, kind: call.kind }).kind, chosen = call.light ? null : modelOfKey(control.values.model);
    const lightRoute = call.light || call.mechanical || purpose === 'translate' ? activeLight() : null;
    const dispatched = call.light ? undefined : (calibrationModel(lightRoute ?? chosen) ?? defaultModel ?? calibrationModel(currentModel?.()) ?? null);
    const output = {
      ...sink,
      open: callId => {
        if (dispatched !== undefined) dispatchedModels?.set(callId, dispatched);
        sink.open(callId);
        outputs.recordTrace?.(jobId(), callId, {
          stage: call.stage,
          purpose,
          part: call.part,
          round: call.round,
          retry: call.retry,
          light: !!call.light,
          mechanical: !!call.mechanical,
          reordered: !call.light && (system !== rawSystem || prompt !== rawPrompt),
          supplementaryNotes: call.supplementaryNotes || [],
          system,
          prompt,
        });
      },
    };
    const options = { labels: labelsOf(call), output, signal: call.signal, counted: reply => replyCounts(purpose, reply),
      ...(call.light ? { model: 'light', hedge: false } : {}), ...(chosen ? { route: chosen } : {}), ...(lightRoute ? { lightRoute } : {}) };
    const step = gateway.step(stepKeyOf({ ...call, purpose }), policyOf(purpose, call), options);
    try { return await step.complete(system, prompt, hasImages ? { images: call.images } : undefined); } finally { refresh(); }
  };

  return {
    call: (system, prompt, context) => ask(system, prompt, context),
    weigh: (system, prompt, context) => ask(system, prompt, { ...context, kind: 'plan', unit: 'weights', light: true }),
  };
}
