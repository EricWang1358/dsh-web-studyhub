/* node scripts/qa/trace-store-perf.mjs [sampleCount]
   Measures local trace overhead on a temporary library. JSON includes each timed sample. */
import assert from 'node:assert/strict';
import { appendFile, mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generationTraceFactory } from '../../lib/contexts/generation/jobs/pipeline-trace.js';
import { createPipelineTraceStore, readPipelineTraces } from '../../lib/runtime/pipeline-tracer-store.js';
import { withStoreLock } from '../../lib/store-lock.js';

const sampleCount = Number(process.argv[2] ?? 200);
if (!Number.isSafeInteger(sampleCount) || sampleCount < 1) throw new Error('Expected a positive sample count');
const root = await mkdtemp(join(tmpdir(), 'trace-store-perf-'));
const endMs = Date.now();
const span = {
  traceId: 'perf-job', jobId: 'perf-job', attemptId: 'perf-attempt',
  stage: 'plan', status: 'executed', startMs: endMs - 20, endMs, durationMs: 20,
};
const lockRoot = join(root, 'lock-only');
const traceLockRoot = join(root, 'trace-lock-only');
const appendPath = join(root, 'append-only.jsonl');
const appendLine = JSON.stringify(span) + '\n';
const store = createPipelineTraceStore({ root, now: () => endMs });

async function sample() {
  const started = performance.now();
  const pending = store.recordSpan(span);
  const enqueueMs = performance.now() - started;
  const result = await pending;
  const callerMs = performance.now() - started;
  if (!result.ok) throw new Error('Could not write benchmark span: ' + result.reason);
  return { enqueueMs, writeMs: result.durationMs, callerMs };
}

// Use an independent library, including the first course-key creation and retention pass.
// Wait for each real generation sink to finish before the next record can be submitted.
async function sampleManaged() {
  const library = join(root, 'managed');
  const create = generationTraceFactory(library, {});
  const recorder = create({ jobId: span.jobId, attemptId: span.attemptId, course: 'Example course' });
  const usage = { uncachedInputTokens: 117, cacheReadTokens: 40, cacheWriteTokens: 0, outputTokens: 23 };
  try {
    const timings = [];
    for (let index = 0; index <= sampleCount; index++) {
      const id = 'managed-' + index;
      const event = { id, stage: 'repair', status: 'executed', startMs: span.startMs, endMs, usage, model: 'fixture/local' };
      const started = performance.now();
      recorder.record(event);
      const enqueueMs = performance.now() - started;
      await recorder.flush();
      timings.push({ id, enqueueMs, completionMs: performance.now() - started });
    }

    // Trace failures are intentionally non-fatal to generation. A missing span must invalidate a run.
    const { spans, damagedLines } = await readPipelineTraces(library);
    assert.equal(damagedLines, 0);
    assert.deepEqual(spans.map(item => item.spanId), timings.map(item => item.id));
    assert.match(spans[0].courseKey, /^[a-f0-9]{32}$/);
    for (const item of spans) {
      assert.equal(item.courseKey, spans[0].courseKey);
      assert.equal(item.stage, 'patch');
      assert.equal(item.attemptId, span.attemptId);
      assert.deepEqual(item.usage, usage);
    }
    const [warmup, ...samples] = timings;
    return { warmup, samples, verifiedSpans: spans.length };
  } finally {
    // Never remove the scratch library while an interrupted measurement still has work in flight.
    await recorder.flush();
  }
}

async function sampleAppend() {
  const started = performance.now();
  await appendFile(appendPath, appendLine);
  return performance.now() - started;
}

// Isolate the local write and sync costs from opening, archive validation and the shared lease.
async function sampleOpenDescriptor(name, sync) {
  const file = await open(join(root, name), 'a');
  try {
    const samples = [];
    for (let index = 0; index <= sampleCount; index++) {
      const started = performance.now();
      await file.appendFile(appendLine);
      if (sync) await file.datasync();
      if (index > 0) samples.push({ durationMs: performance.now() - started });
    }
    return samples;
  } finally {
    await file.close();
  }
}

async function sampleLock(path = lockRoot, options) {
  const started = performance.now();
  await withStoreLock(path, async () => {}, options);
  return performance.now() - started;
}

async function sampleBurst(offset, count) {
  const started = performance.now();
  const writes = Array.from({ length: count }, (_, index) => store.recordSpan({
    ...span,
    spanId: 'burst-' + offset + '-' + index,
  }));
  const results = await Promise.all(writes);
  const completionMs = performance.now() - started;
  if (!results.every(result => result.ok)) throw new Error('Could not write benchmark burst');
  return {
    spans: count,
    completionMs,
    amortizedMsPerSpan: completionMs / count,
    spanLatencyP50Ms: percentiles(results, 'durationMs').p50,
    spanLatencyP95Ms: percentiles(results, 'durationMs').p95,
  };
}

function percentiles(samples, key) {
  const sorted = samples.map(sample => sample[key]).sort((a, b) => a - b);
  return { p50: sorted[Math.ceil(sorted.length * 0.5) - 1], p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}

try {
  const warmup = await sample();
  const samples = [];
  for (let index = 0; index < sampleCount; index++) samples.push(await sample());
  const batchSize = Math.min(20, sampleCount);
  const bursts = [];
  for (let offset = 0; offset < sampleCount; offset += batchSize) {
    bursts.push(await sampleBurst(offset, Math.min(batchSize, sampleCount - offset)));
  }
  await sampleLock();
  const lockSamples = [];
  for (let index = 0; index < sampleCount; index++) lockSamples.push({ lockMs: await sampleLock() });
  const traceLockSamples = [];
  const traceLockOptions = { createDirectoryOnMissing: true, preferNativeRealpath: true };
  await sampleLock(traceLockRoot, traceLockOptions);
  for (let index = 0; index < sampleCount; index++) {
    traceLockSamples.push({ traceLockMs: await sampleLock(traceLockRoot, traceLockOptions) });
  }
  await sampleAppend();
  const appendSamples = [];
  for (let index = 0; index < sampleCount; index++) appendSamples.push({ appendFileMs: await sampleAppend() });
  const openDescriptorSamples = await sampleOpenDescriptor('open-append.jsonl', false);
  const syncedDescriptorSamples = await sampleOpenDescriptor('open-sync.jsonl', true);
  const managed = await sampleManaged();
  const summary = Object.fromEntries(Object.keys(warmup).map(key => [key, percentiles(samples, key)]));
  summary.managedEnqueueMs = percentiles(managed.samples, 'enqueueMs');
  summary.managedCompletionMs = percentiles(managed.samples, 'completionMs');
  summary.appendFileMs = percentiles(appendSamples, 'appendFileMs');
  summary.openDescriptorAppendMs = percentiles(openDescriptorSamples, 'durationMs');
  summary.openDescriptorAppendAndSyncMs = percentiles(syncedDescriptorSamples, 'durationMs');
  summary.lockMs = percentiles(lockSamples, 'lockMs');
  summary.traceLockMs = percentiles(traceLockSamples, 'traceLockMs');
  summary.burstAmortizedMsPerSpan = percentiles(bursts, 'amortizedMsPerSpan');
  summary.burstSpanLatencyP50Ms = percentiles(bursts, 'spanLatencyP50Ms');
  summary.burstSpanLatencyP95Ms = percentiles(bursts, 'spanLatencyP95Ms');
  console.log(JSON.stringify({ date: new Date(endMs).toISOString(), node: process.version, platform: process.platform,
    warmup, summary, samples, managed, bursts, lockSamples, traceLockSamples, appendSamples,
    openDescriptorSamples, syncedDescriptorSamples }, null, 2));
} finally {
  await rm(root, { recursive: true, force: true });
}
