import test from 'node:test';
import assert from 'node:assert/strict';
import { createPipelineTracer, SPAN_STAGES, SPAN_STATUSES } from '../lib/runtime/pipeline-tracer.js';

test('pipeline tracer records all five span states with fake model work', async () => {
  const spans = [];
  const tracer = createPipelineTracer({
    traceId: 'trace-1',
    jobId: 'job-1',
    attemptId: 'attempt-1',
    parentId: 'parent-1',
    model: 'fake-model',
    price: { inputPerMillion: 1, outputPerMillion: 2 },
    now: () => 100,
    sink: span => spans.push(span),
  });

  await tracer.withSpan('plan', {}, async () => ({ usage: { uncachedInputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 5 } }));
  await assert.rejects(() => tracer.withSpan('blueprint', {}, async () => { throw Object.assign(new Error('skip'), { code: 'SKIP' }); }), /skip/);
  await assert.rejects(() => tracer.withSpan('author', {}, async () => { throw Object.assign(new Error('boom'), { code: 'FAIL' }); }), /boom/);
  await assert.rejects(() => tracer.withSpan('review', {}, async () => { throw Object.assign(new Error('stop'), { code: 'CANCELLED' }); }), /stop/);
  await assert.rejects(() => tracer.withSpan('patch', {}, async () => { throw Object.assign(new Error('again'), { code: 'RETRY' }); }), /again/);
  await tracer.withSpan('publish_gate', { status: 'executed', jsonRepairTier: 0, blockerCount: 0 }, async () => ({}));

  assert.deepEqual(spans.map(span => span.status), ['executed', 'skipped', 'failed', 'canceled', 'retried', 'executed']);
  assert.deepEqual(spans.map(span => span.stage), ['plan', 'blueprint', 'author', 'review', 'patch', 'publish_gate']);
  assert.equal(spans[0].estimatedCostUsd, 0.00002);
  assert.equal(spans[0].usage.outputTokens, 5);
  assert.equal(tracer.state.usage.outputTokens, 5);
  assert.equal(spans[5].jsonRepairTier, 0);
  assert.equal(spans[5].blockerCount, 0);
});

test('span stages and statuses are closed enums', () => {
  assert.deepEqual([...SPAN_STAGES], ['plan', 'blueprint', 'author', 'review', 'patch', 'publish_gate']);
  assert.deepEqual([...SPAN_STATUSES], ['executed', 'skipped', 'failed', 'canceled', 'retried']);
});
