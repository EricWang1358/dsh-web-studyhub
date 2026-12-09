import { addUsage, emptyUsage } from '../token-usage.js';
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
  'costCoverageIncomplete',
  'jsonReplyObserved',
  'jsonRepairTier',
  'blockerCount',
  'approvedCards',
  'retry',
  'recovered',
]);

export const TRACE_USAGE_FIELDS = Object.freeze(Object.keys(emptyUsage()));

/** Price each reported token bucket at its USD-per-million rate. */
export function traceCostOf(usage, rates) {
  if (!rates || !TRACE_USAGE_FIELDS.every(field => Number.isSafeInteger(usage?.[field]) && usage[field] >= 0
      && (usage[field] === 0 || (Number.isFinite(rates[field]) && rates[field] >= 0)))) return null;
  const cost = TRACE_USAGE_FIELDS.reduce((sum, field) => sum + (
    usage[field] > 0 ? usage[field] * rates[field] : 0
  ), 0) / 1_000_000;
  return Number.isFinite(cost) ? cost : null;
}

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

  const rates = price && {
    uncachedInputTokens: price.inputPerMillion,
    cacheReadTokens: price.cacheReadPerMillion,
    cacheWriteTokens: price.cacheWritePerMillion,
    outputTokens: price.outputPerMillion,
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
      estimatedCostUsd: traceCostOf(usage, rates),
      costCoverageIncomplete: attrs.costCoverageIncomplete,
      jsonReplyObserved: attrs.jsonReplyObserved,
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
      try {
        result = await work();
      } catch (caught) {
        if (caught?.code === 'SKIP') status = 'skipped';
        else if (caught?.code === 'CANCELLED') status = 'canceled';
        else if (caught?.code === 'RETRY') status = 'retried';
        else status = 'failed';
        record(stage, { ...attrs, startMs, status, usage: attrs.usage ?? null });
        throw caught;
      }
      record(stage, { ...attrs, startMs, status, usage: result?.usage ?? attrs.usage ?? null });
      return result;
    },
  };
}
