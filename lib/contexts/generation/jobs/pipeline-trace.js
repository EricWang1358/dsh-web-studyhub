import { createPipelineTracer, SPAN_STAGES } from '../../../runtime/pipeline-tracer.js';
import { createPipelineTraceStore } from '../../../runtime/pipeline-tracer-store.js';
import { canonicalPathKey } from '../../../store-lock.js';

const stores = new WeakMap();

export function generationTraceFactory(root, runtimeQueues) {
  let libraries = stores.get(runtimeQueues);
  if (!libraries) { libraries = new Map(); stores.set(runtimeQueues, libraries); }
  const rootKey = canonicalPathKey(root);
  let store = libraries.get(rootKey);
  if (!store) { store = createPipelineTraceStore({ root }); libraries.set(rootKey, store); }

  return ({ jobId, attemptId, course }) => {
    let courseKey;
    const sink = async span => store.recordSpan({ ...span, courseKey: await (courseKey ??= store.courseKey(course)) });
    const tracer = createPipelineTracer({ traceId: jobId, jobId, attemptId, parentId: attemptId, sink, capture: false });
    return {
      // Observers can wait for this attempt's submitted spans without blocking generation.
      flush: tracer.flush,
      record({
        id, stage: kind, status, startMs, endMs, parentId, model, usage, retry, jsonRepairTier, jsonReplyObserved,
        blockerCount, approvedCards, recovered, costCoverageIncomplete,
      }) {
        const stage = kind === 'repair' ? 'patch' : kind;
        if (!SPAN_STAGES.includes(stage)) return;
        tracer.record(stage, { spanId: id, status, startMs, endMs: Math.max(startMs, endMs), parentId, model, usage,
          retry, jsonRepairTier, jsonReplyObserved, blockerCount, approvedCards, recovered, costCoverageIncomplete });
      },
    };
  };
}
