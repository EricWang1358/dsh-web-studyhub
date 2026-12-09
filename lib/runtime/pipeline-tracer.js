import { addUsage, emptyUsage, promptTokens } from '../token-usage.js';
import { logError } from './diagnostic-log.js';

export const SPAN_STAGES = Object.freeze([
  'plan',
  'blueprint',
  'author',
  'review',
  'patch',
  'publish_gate',
]);

export const SPAN_STATUSES = Object.freeze([
  'executed',
  'skipped',
  'failed',
  'canceled',
  'retried',
]);

export const SPAN_FIELDS = Object.freeze([
  'traceId',
  'spanId',
  'courseKey',
  'jobId',
  'attemptId',
  'parentId',
  'stage',
  'status',
  'startMs',
  'endMs',
  'durationMs',
  'model',
  'usage',
  'estimatedCostUsd',
  'jsonRepairTier',
  'blockerCount',
  'approvedCards',
  'retry',
  'recovered',
]);

export function createPipelineTracer({
  traceId,
  jobId,
  attemptId,
  parentId = null,
  model = null,
  price = null,
  now = Date.now,
  sink = () => {},
  capture = true,
} = {}) {
  if (!traceId || !jobId || !attemptId) {
    throw new Error('Pipeline tracer requires traceId, jobId, and attemptId');
  }
  const state = { usage: emptyUsage(), spans: [] };
  const pendingWrites = new Set();
  const reportSinkFailure = (error) => logError({ module: 'pipeline-trace', action: 'sink', error });

  function emitSpan(span) {
    try {
      const write = sink(span);
      if (typeof write?.then !== 'function') return;
      const pending = Promise.resolve(write).catch(reportSinkFailure).finally(() => pendingWrites.delete(pending));
      pendingWrites.add(pending);
    } catch (error) {
      reportSinkFailure(error);
    }
  }

  const estimateCost = (usage) => {
    if (!price || !usage) return null;
    const inputTokens = promptTokens(usage);
    const outputTokens = usage.outputTokens || 0;
    return (
      (inputTokens * (price.inputPerMillion ?? 0) + outputTokens * (price.outputPerMillion ?? 0)) / 1_000_000
    );
  };

  function record(stage, attrs = {}) {
    if (!SPAN_STAGES.includes(stage)) throw new Error(`Unknown pipeline stage: ${stage}`);
    const { startMs = now(), endMs = now(), usage = null } = attrs;
    const span = {
      traceId, jobId, attemptId, stage, startMs, endMs,
      spanId: attrs.spanId, courseKey: attrs.courseKey, approvedCards: attrs.approvedCards, retry: attrs.retry, recovered: attrs.recovered,
      parentId: attrs.parentId ?? parentId,
      model: attrs.model ?? model,
      status: attrs.status ?? 'executed',
      durationMs: endMs - startMs,
      usage,
      estimatedCostUsd: estimateCost(usage),
      jsonRepairTier: attrs.jsonRepairTier ?? null,
      blockerCount: attrs.blockerCount ?? null,
    };
    if (capture) {
      if (usage) state.usage = addUsage(state.usage, usage);
      state.spans.push(span);
    }
    emitSpan(span);
  }

  return {
    record,
    traceId,
    jobId,
    attemptId,
    parentId,
    model,
    now,
    sink,
    state,
    async flush() { await Promise.all(pendingWrites); },
    async withSpan(stage, attrs = {}, work) {
      if (!SPAN_STAGES.includes(stage)) throw new Error(`Unknown pipeline stage: ${stage}`);
      if (typeof work !== 'function') throw new Error('Pipeline span requires a work function');
      const startMs = now();
      let result = null;
      let status = attrs.status || 'executed';
      let error = null;
      try {
        result = await work();
      } catch (caught) {
        error = caught;
        if (caught?.code === 'SKIP') status = 'skipped';
        else if (caught?.code === 'CANCELLED') status = 'canceled';
        else if (caught?.code === 'RETRY') status = 'retried';
        else status = 'failed';
      }
      record(stage, { ...attrs, startMs, status, usage: result?.usage ?? attrs.usage ?? null });
      if (error) throw error;
      return result;
    },
  };
}
