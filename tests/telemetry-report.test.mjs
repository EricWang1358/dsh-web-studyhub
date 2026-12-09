import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPipelineTraceStore, readPipelineTraces } from '../lib/runtime/pipeline-tracer-store.js';
import { telemetryReport } from '../scripts/telemetry-report.mjs';

const usage = (uncachedInputTokens, cacheReadTokens, cacheWriteTokens, outputTokens) => ({ uncachedInputTokens, cacheReadTokens, cacheWriteTokens, outputTokens });
const courseKey = 'ceaf0b3c0111822944a1fa34f9fb458c';
const span = (spanId, patch = {}) => ({
  traceId: 'job-' + spanId, spanId, jobId: 'job-' + spanId, attemptId: 'attempt-1', parentId: null, courseKey,
  stage: 'author', status: 'executed', startMs: Date.now() - 10, endMs: Date.now(), durationMs: 10,
  model: 'provider/model', usage: usage(100, 50, 0, 20), retry: 0, jsonRepairTier: 0, ...patch,
});

test('report uses hand-calculated cache, JSON, cost and stage percentiles', () => {
  const result = telemetryReport({ spans: [
    span('a', { jobId: 'job-1', traceId: 'job-1', durationMs: 10 }),
    span('b', { jobId: 'job-2', traceId: 'job-2', durationMs: 20, usage: usage(100, 0, 0, 20), jsonRepairTier: 2 }),
    span('c', { jobId: 'job-3', traceId: 'job-3', durationMs: 100, stage: 'review', usage: usage(20, 80, 10, 10), jsonRepairTier: 3, retry: 1, status: 'retried' }),
    span('pub', { jobId: 'job-4', traceId: 'job-4', stage: 'publish_gate', usage: null, approvedCards: 3 }),
    span('pub-zero', { jobId: 'job-5', traceId: 'job-5', stage: 'publish_gate', usage: null, approvedCards: 0 }),
    span('unknown', { jobId: 'job-6', traceId: 'job-6', usage: null, model: 'unpriced/model', jsonRepairTier: null }),
  ], damagedLines: 1 }, { 'provider/model': { uncachedInputTokens: 1, cacheReadTokens: 0.5, cacheWriteTokens: 2, outputTokens: 3 } });
  assert.equal(result.damagedLines, 1);
  assert.equal(result.cache.cacheRead, 130);
  assert.equal(result.cache.uncachedInput, 220);
  assert.equal(result.cache.hitRate, 130 / 350);
  assert.equal(result.json.firstPass, 1);
  assert.equal(result.json.firstAttemptsWithReply, 2);
  assert.equal(result.json.unknown, 1);
  assert.equal(result.json.firstPassRate, 0.5);
  assert.equal(result.retries, 1);
  assert.equal(result.stages.author.p50Ms, 10);
  assert.equal(result.stages.author.p95Ms, 20);
  assert.equal(result.stages.review.p95Ms, 100);
  assert.equal(result.cost.approvedCards, 3);
  assert.equal(result.cost.publications, 2);
  assert.ok(Math.abs(result.cost.knownCostUsd - 0.000455) < 1e-12);
  assert.equal(result.cost.unknownCostCalls, 1);
  assert.equal(result.cost.usdPerApprovedCard, null);
  assert.equal(result.groups.find(group => group.kind === 'course').key, courseKey);
});

test('an earlier failed publication does not hide the successful receipt of its retry', () => {
  const publish = { jobId: 'job-a', traceId: 'job-a', stage: 'publish_gate', usage: null };
  const result = telemetryReport({ spans: [
    span('pub', { ...publish, status: 'failed' }),
    span('pub', { ...publish, attemptId: 'attempt-2', status: 'executed', approvedCards: 3 }),
    span('pub', { ...publish, attemptId: 'attempt-3', recovered: true, status: 'executed', approvedCards: 3 }),
  ] });
  assert.equal(result.stages.publish_gate.spans, 2);
  assert.equal(result.cost.approvedCards, 3);
  assert.equal(result.cost.publications, 1);
});

test('deduplicating a recovered receipt retains a missing-cost-coverage marker', () => {
  const publish = { jobId: 'job-a', traceId: 'job-a', stage: 'publish_gate', usage: null, approvedCards: 2 };
  const records = [
    span('pub', { ...publish, attemptId: 'attempt-2', recovered: true, costCoverageIncomplete: true }),
    span('pub', publish),
    span('call', { jobId: 'job-a' }),
  ];
  const prices = { 'provider/model': { uncachedInputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1 } };
  const result = telemetryReport({ spans: records }, prices);
  assert.equal(result.stages.publish_gate.timedSpans, 1);
  assert.equal(result.cost.approvedCards, 2);
  assert.equal(result.cost.jobsWithIncompleteCostCoverage, 1);
  assert.equal(result.cost.usdPerApprovedCard, null);
});

test('report reads month archives, counts damaged lines and deduplicates a recovered receipt', async t => {
  const root = await mkdtemp(join(tmpdir(), 'trace-report-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createPipelineTraceStore({ root });
  await store.recordSpan(span('call'));
  await store.recordSpan(span('publish', { stage: 'publish_gate', approvedCards: 2 }));
  await store.flush();
  const archive = join(root, 'telemetry', 'traces-' + new Date().toISOString().slice(0, 7) + '.jsonl');
  await appendFile(archive, '{"broken":\n');
  const report = telemetryReport(await readPipelineTraces(root));
  assert.equal(report.damagedLines, 1);
  assert.equal(report.spans, 2);
  assert.equal(report.cost.publications, 1);
  const receipts = telemetryReport({ spans: [
    span('publish', { stage: 'publish_gate', approvedCards: 2 }),
    span('publish', { stage: 'publish_gate', approvedCards: 2, recovered: true }),
  ] });
  assert.equal(receipts.spans, 1);
  assert.equal(receipts.duplicates, 1);
});

test('missing prices and zero approved cards stay explicitly unknown', () => {
  const result = telemetryReport({ spans: [span('unpriced', { model: 'missing/model' }), span('publish-zero', { stage: 'publish_gate', approvedCards: 0 })] },
    { 'provider/model': { uncachedInputTokens: 0 } });
  assert.equal(result.cost.unknownCostCalls, 1);
  assert.equal(result.cost.usdPerApprovedCard, null);
  assert.equal(result.cache.hitRate, 1 / 3);
});

test('explicit prices override estimates without filling missing buckets, and a publication needs observed calls', () => {
  const call = span('call', { jobId: 'same-job', estimatedCostUsd: 0 });
  const publish = span('pub', { jobId: 'same-job', stage: 'publish_gate', approvedCards: 2, usage: null });
  const prices = { 'provider/model': { uncachedInputTokens: 1, cacheReadTokens: 1, outputTokens: 1 } };
  const report = telemetryReport({ spans: [call, publish] }, prices);
  assert.equal(report.cost.scope, 'observed-window');
  assert.equal(report.cost.knownCostUsd, 0.00017);
  assert.equal(report.cost.usdPerApprovedCard, 0.000085);
  assert.deepEqual(report.usage.outputTokens, { total: 20, samples: 1 });
  assert.equal(telemetryReport({ spans: [call, publish], damagedLines: 1 }, prices).cost.usdPerApprovedCard, null);
  const unpaired = telemetryReport({ spans: [call, { ...publish, jobId: 'different-job' }] }, prices);
  assert.equal(unpaired.cost.publicationsWithoutCalls, 1);
  assert.equal(unpaired.cost.usdPerApprovedCard, null);
  assert.equal(telemetryReport({ spans: [call, publish] }, { 'provider/model': { uncachedInputTokens: 1 } })
    .cost.unknownCostCalls, 1);
});
