import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { SPAN_STAGES } from '../lib/runtime/pipeline-tracer.js';
import { readPipelineTraces } from '../lib/runtime/pipeline-tracer-store.js';

const BUCKETS = ['uncachedInputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'];
const known = value => Number.isFinite(value) && value >= 0;
const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;
const select = (sorted, percentile) => sorted[Math.ceil(sorted.length * percentile) - 1] ?? null;
const modelCall = span => span.stage !== 'publish_gate' && span.status !== 'skipped';

function priceOf(span, prices) {
  if (known(span.estimatedCostUsd)) return span.estimatedCostUsd;
  const rate = span.model && Object.hasOwn(prices, span.model) ? prices[span.model] : null;
  if (!rate || !BUCKETS.every(key => known(span.usage?.[key]) && (span.usage[key] === 0 || known(rate[key])))) return null;
  return BUCKETS.reduce((total, key) => total + span.usage[key] * (rate[key] ?? 0), 0) / 1_000_000;
}

function deduplicate(spans) {
  const records = new Map();
  for (const span of spans) {
    const key = span.spanId ? JSON.stringify([span.jobId, span.spanId]) : span;
    const previous = records.get(key);
    if (!previous || (previous.recovered && !span.recovered)) records.set(key, span);
  }
  return [...records.values()];
}

function summarize(spans, prices) {
  const calls = spans.filter(modelCall);
  const stages = Object.fromEntries(SPAN_STAGES.map(stage => {
    const matches = spans.filter(span => span.stage === stage);
    const durations = matches.filter(span => !span.recovered && known(span.durationMs)).map(span => span.durationMs).sort((a, b) => a - b);
    return [stage, { spans: matches.length, timedSpans: durations.length, p50Ms: select(durations, 0.50), p95Ms: select(durations, 0.95) }];
  }));

  let cacheRead = 0, uncachedInput = 0, cacheSamples = 0, knownCostUsd = 0, unknownCostCalls = 0;
  let firstAttemptJson = 0, firstPassJson = 0, unknownJsonCalls = 0, retries = 0;
  for (const span of calls) {
    if (known(span.usage?.cacheReadTokens) && known(span.usage?.uncachedInputTokens)) {
      cacheRead += span.usage.cacheReadTokens;
      uncachedInput += span.usage.uncachedInputTokens;
      cacheSamples++;
    }
    if (span.retry > 0 || span.status === 'retried') retries++;
    else if ([0, 1, 2, 3].includes(span.jsonRepairTier)) {
      firstAttemptJson++;
      if (span.jsonRepairTier === 0) firstPassJson++;
    } else unknownJsonCalls++;

    const cost = priceOf(span, prices);
    if (cost === null) unknownCostCalls++;
    else knownCostUsd += cost;
  }
  const receipts = spans.filter(span => span.stage === 'publish_gate' && span.status === 'executed' && known(span.approvedCards));
  const approvedCards = receipts.reduce((total, span) => total + span.approvedCards, 0);
  return { spans: spans.length, modelCalls: calls.length, retries, stages,
    cache: { cacheRead, uncachedInput, samples: cacheSamples, hitRate: ratio(cacheRead, cacheRead + uncachedInput) },
    json: { firstPass: firstPassJson, firstAttemptsWithReply: firstAttemptJson, unknown: unknownJsonCalls, firstPassRate: ratio(firstPassJson, firstAttemptJson) },
    cost: { approvedCards, publications: receipts.length, knownCostUsd, unknownCostCalls,
      usdPerApprovedCard: unknownCostCalls || !calls.length ? null : ratio(knownCostUsd, approvedCards) } };
}

export function telemetryReport({ spans: input, damagedLines = 0, archives = [] }, prices = {}) {
  const spans = deduplicate(input);
  const jobs = Map.groupBy(spans, span => span.jobId);
  const groups = new Map();
  const add = (kind, key, records) => {
    const id = JSON.stringify([kind, key]);
    if (!groups.has(id)) groups.set(id, { kind, key, records: [] });
    for (const record of records) groups.get(id).records.push(record);
  };
  for (const records of jobs.values()) {
    const models = new Set(records.filter(modelCall).map(span => span.model ?? null));
    const courses = new Set(records.map(span => span.courseKey).filter(Boolean));
    const model = models.size > 1 ? 'mixed' : [...models][0] ?? 'unknown';
    const course = courses.size > 1 ? 'mixed' : [...courses][0] ?? 'unknown';
    add('model', model, records);
    add('course', course, records);
  }
  return { archives, damagedLines, duplicates: input.length - spans.length, ...summarize(spans, prices),
    groups: [...groups.values()].map(({ kind, key, records }) => ({ kind, key, ...summarize(records, prices) })) };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { prices: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) {
    console.log('Usage: node scripts/telemetry-report.mjs <library> [--prices <rates.json>]');
    return;
  }
  if (positionals.length !== 1) throw new Error('Expected one library path. Run with --help for usage.');
  const prices = values.prices ? JSON.parse(await readFile(values.prices, 'utf8')) : {};
  if (!prices || typeof prices !== 'object' || Array.isArray(prices)) throw new Error('Price file must be an object keyed by provider/model.');
  const traces = await readPipelineTraces(positionals[0]);
  console.log(JSON.stringify(telemetryReport(traces, prices), null, 2));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
