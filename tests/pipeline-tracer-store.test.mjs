import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, link, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPipelineTraceStore, readPipelineTraces, readTraceFile, sanitizeTraceSpan } from '../lib/runtime/pipeline-tracer-store.js';

import { createPipelineTracer } from '../lib/runtime/pipeline-tracer.js';

const endMs = Date.UTC(2026, 11, 1);
const span = {
  traceId: 'trace-1',
  jobId: 'job-1',
  attemptId: 'attempt-1',
  parentId: null,
  stage: 'plan',
  status: 'executed',
  startMs: endMs - 50,
  endMs,
  durationMs: 50,
  model: 'fake-model',
  usage: { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
  estimatedCostUsd: 0.000003,
  jsonRepairTier: 0,
  blockerCount: 0,
};

test('sanitizeTraceSpan keeps only approved identifiers and token fields', () => {
  const clean = sanitizeTraceSpan({
    ...span, model: 'Bearer synthetic-fixture-secret', prompt: 'secret', localPath: 'C:/private',
    usage: { ...span.usage, token: 'secret', calls: 1 },
  });
  assert.equal(Object.hasOwn(clean, 'prompt'), false);
  assert.equal(Object.hasOwn(clean, 'localPath'), false);
  assert.equal(clean.model, undefined);
  assert.deepEqual(clean.usage, span.usage);
  assert.equal(sanitizeTraceSpan({ ...span, stage: 'prompt text' }), null);
  assert.equal(sanitizeTraceSpan({ ...span, traceId: { secret: 'value' } }), null);
  assert.equal(sanitizeTraceSpan({ ...span, traceId: 'C:/private/course' }), null);
  assert.equal(sanitizeTraceSpan({ ...span, attemptId: 'file:private' }), null);
  const opaqueCourse = 'ceaf0b3c0111822944a1fa34f9fb458c';
  const allowed = sanitizeTraceSpan({ ...span, model: 'provider/model', courseKey: opaqueCourse, spanId: 'r1:p2:author' });
  assert.equal(allowed.model, 'provider/model');
  assert.equal(allowed.courseKey, opaqueCourse);
  assert.equal(allowed.spanId, 'r1:p2:author');
  const unsafe = sanitizeTraceSpan({ ...span, model: './private', courseKey: 'Private Course', parentId: '/Users/private' });
  assert.equal(unsafe.model, undefined);
  assert.equal(unsafe.courseKey, undefined);
  assert.equal(unsafe.parentId, undefined);
});

test('a non-directory at the archive root refuses processing and keeps its bytes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-boundary-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'telemetry');
  await writeFile(directory, 'not telemetry data');
  const store = createPipelineTraceStore({ root, now: () => endMs, logger: () => {} });
  assert.equal((await store.recordSpan(span)).ok, false);
  await store.flush();
  await assert.rejects(store.prune(), /not a library directory/);
  await assert.rejects(readPipelineTraces(root), /not a library directory/);
  assert.equal(await readFile(directory, 'utf8'), 'not telemetry data');
});

test('a linked telemetry directory cannot redirect trace reads or writes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-directory-link-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const target = join(root, 'other');
  const archive = join(target, 'traces-2026-12.jsonl');
  const original = JSON.stringify(span) + '\n';
  await mkdir(target);
  await writeFile(archive, original);
  await symlink(target, join(root, 'telemetry'), 'junction');
  const store = createPipelineTraceStore({ root, now: () => endMs, logger: () => {} });
  assert.equal((await store.recordSpan({ ...span, spanId: 'rejected' })).reason, 'write-failed');
  await assert.rejects(store.prune(), /not a library directory/);
  await assert.rejects(readPipelineTraces(root), /not a library directory/);
  assert.equal(await readFile(archive, 'utf8'), original);
});

test('a nonregular archive is never opened for reading or passed to the append sink', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-archive-kind-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const archive = join(root, 'telemetry', 'traces-2026-12.jsonl');
  await mkdir(archive, { recursive: true });
  let writes = 0;
  const store = createPipelineTraceStore({ root, now: () => endMs, logger: () => {}, append: () => { writes += 1; } });
  assert.equal((await store.recordSpan(span)).ok, false);
  await assert.rejects(readTraceFile(archive), /regular file without aliases/);
  assert.equal(writes, 0);
});

test('the default appender refuses a linked trace archive and preserves the linked bytes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-hardlink-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const telemetry = join(root, 'telemetry');
  const original = join(root, 'other.jsonl');
  const archive = join(telemetry, 'traces-2026-12.jsonl');
  const originalLine = JSON.stringify(span) + '\n';
  await mkdir(telemetry);
  await writeFile(original, originalLine);
  await link(original, archive);
  const store = createPipelineTraceStore({ root, now: () => endMs, logger: () => {} });
  assert.equal((await store.recordSpan({ ...span, spanId: 'rejected' })).reason, 'write-failed');
  await assert.rejects(readTraceFile(archive), /regular file without aliases/);
  assert.equal(await readFile(original, 'utf8'), originalLine);
});

test('trace store appends JSONL by month and serializes concurrent writes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createPipelineTraceStore({ root, now: () => Date.UTC(2026, 11, 9) });
  const results = await Promise.all([
    store.recordSpan({ ...span, stage: 'plan' }),
    store.recordSpan({ ...span, stage: 'blueprint' }),
    store.recordSpan({ ...span, stage: 'author' }),
    store.recordSpan({ ...span, endMs: endMs - 1 }),
  ]);
  assert.ok(results.every(result => result.ok));
  const file = join(root, 'telemetry', 'traces-2026-12.jsonl');
  assert.equal(results[3].path, join(root, 'telemetry', 'traces-2026-11.jsonl'));
  assert.equal((await readTraceFile(results[3].path)).spans[0].endMs, endMs - 1);
  const read = await readTraceFile(file);
  assert.equal(read.spans.length, 3);
  assert.equal(read.damagedLines, 0);
  assert.deepEqual(read.spans.map(item => item.stage), ['plan', 'blueprint', 'author']);
});

test('same-turn spans in one month share a single append', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-batch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let appends = 0;
  const store = createPipelineTraceStore({
    root,
    now: () => Date.UTC(2026, 11, 9),
    append: async (...args) => { appends += 1; return appendFile(...args); },
  });
  const results = await Promise.all(Array.from({ length: 20 }, (_, index) =>
    store.recordSpan({ ...span, spanId: 'span-' + index, stage: 'plan' })));
  assert.ok(results.every(result => result.ok));
  assert.equal(appends, 1);
  assert.equal((await readTraceFile(results[0].path)).spans.length, 20);
});

test('large same-turn queues are split into bounded append batches', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-batch-limit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let appends = 0;
  const store = createPipelineTraceStore({
    root,
    now: () => Date.UTC(2026, 11, 9),
    append: async (...args) => { appends += 1; return appendFile(...args); },
  });
  const writes = Array.from({ length: 201 }, (_, index) => store.recordSpan({ ...span, spanId: 'bounded-' + index }));
  const results = await Promise.all(writes);
  assert.ok(results.every(result => result.ok));
  assert.equal(appends, 3);
  assert.equal((await readTraceFile(results[0].path)).spans.length, 201);
});

test('a complete batch write followed by an error does not duplicate stored spans', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-batch-ack-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const failures = [];
  let appends = 0;
  const store = createPipelineTraceStore({
    root,
    now: () => Date.UTC(2026, 11, 9),
    logger: message => failures.push(message),
    append: async (...args) => {
      await appendFile(...args);
      appends += 1;
      if (appends === 1) throw new Error('write completed before acknowledgement failed');
    },
  });
  const results = await Promise.all(Array.from({ length: 4 }, (_, index) =>
    store.recordSpan({ ...span, spanId: 'ack-' + index })));
  assert.ok(results.every(result => result.ok));
  assert.equal(failures.length, 1);
  assert.equal(appends, 1);
  assert.equal((await readTraceFile(results[0].path)).spans.length, 4);
});

test('a previous identical span does not mask a partial append from the current batch', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-repeat-partial-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const now = () => Date.UTC(2026, 11, 9);
  const first = createPipelineTraceStore({ root, now });
  const written = await first.recordSpan(span);
  assert.equal(written.ok, true);

  let calls = 0;
  const retry = createPipelineTraceStore({
    root,
    now,
    logger: () => {},
    append: async (path, line, options) => {
      calls += 1;
      if (calls === 1) {
        await appendFile(path, line.slice(0, 10), options);
        throw new Error('partial append');
      }
      return appendFile(path, line, options);
    },
  });
  const recovered = await retry.recordSpan(span);
  assert.equal(recovered.ok, true);
  const read = await readTraceFile(written.path);
  assert.equal(read.spans.length, 2);
  assert.equal(read.damagedLines, 1);
});

test('a partial batch append is reported, separated and recovered per span', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-fail-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const failures = [];
  const store = createPipelineTraceStore({
    root,
    now: () => Date.UTC(2026, 11, 9),
    logger: message => failures.push(message),
    append: async (path, line, options) => {
      if (failures.length) return appendFile(path, line, options);
      await appendFile(path, line.slice(0, 10), options);
      throw new Error('disk full');
    },
  });
  const [result, next] = await Promise.all([store.recordSpan(span), store.recordSpan({ ...span, stage: 'review' })]);
  assert.equal(result.ok, true);
  assert.equal(failures.length, 1);
  assert.equal(next.ok, true);
  const read = await readTraceFile(next.path);
  assert.equal(read.damagedLines, 1);
  assert.deepEqual(read.spans.map(item => item.stage), ['plan', 'review']);
});

test('retention uses each span timestamp and preserves current and unrelated records', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-prune-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const telemetry = join(root, 'telemetry');
  await mkdir(telemetry);
  const oldPath = join(telemetry, 'traces-2026-10.jsonl');
  const cutoffPath = join(telemetry, 'traces-2026-11.jsonl');
  const otherPath = join(telemetry, 'not-a-trace.jsonl');
  const now = () => Date.UTC(2026, 11, 9);
  const cutoff = Date.UTC(2026, 10, 9);
  const expired = { ...span, endMs: cutoff - 1 };
  const boundary = { ...span, endMs: cutoff };
  const jsonl = records => records.map(record => JSON.stringify(record)).join('\n') + '\n';
  await writeFile(oldPath, jsonl([{ ...span, endMs: Date.UTC(2026, 9, 31) }]));
  await writeFile(cutoffPath, jsonl([expired, boundary]) + '{"partial":');
  await writeFile(otherPath, jsonl([expired]));
  // An old mtime must not remove the boundary record, and the fresh old archive must expire.
  const oldMtime = new Date('2026-10-01T00:00:00Z');
  await utimes(cutoffPath, oldMtime, oldMtime);
  const store = createPipelineTraceStore({ root, now });
  const secondStore = createPipelineTraceStore({ root, now });
  const concurrent = { ...span, endMs: cutoff + 1 };
  const [written, appended] = await Promise.all([store.recordSpan(span), secondStore.recordSpan(concurrent)]);
  assert.equal(written.ok, true);
  assert.equal(appended.ok, true);
  await assert.rejects(readFile(oldPath), { code: 'ENOENT' });
  const archive = await readTraceFile(cutoffPath);
  assert.deepEqual(archive.spans.map(record => record.endMs), [cutoff, cutoff + 1]);
  assert.equal(archive.damagedLines, 1);
  assert.equal(await readFile(otherPath, 'utf8'), jsonl([expired]));
  assert.equal((await store.recordSpan(expired)).reason, 'expired-span');
  assert.deepEqual(await store.prune(), { removed: [], failed: [] });
});

test('a restarted tracer writes past a damaged tail and preserves cancellation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-trace-restart-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = createPipelineTraceStore({ root, now: () => endMs });
  const written = await first.recordSpan({ ...span, prompt: 'private prompt' });
  assert.equal(written.ok, true);
  await appendFile(written.path, '{"traceId":');

  const reopened = createPipelineTraceStore({ root, now: () => endMs });
  const tracer = createPipelineTracer({ ...span, now: () => endMs, sink: reopened.recordSpan });
  const canceled = Object.assign(new Error('stop'), { code: 'CANCELLED' });
  await assert.rejects(tracer.withSpan('review', {}, () => { throw canceled; }), error => error === canceled);
  await tracer.flush();
  const read = await readTraceFile(written.path);
  assert.equal(read.damagedLines, 1);
  assert.deepEqual(read.spans.map(item => [item.stage, item.status]), [['plan', 'executed'], ['review', 'canceled']]);
  assert.doesNotMatch(await readFile(written.path, 'utf8'), /private prompt/);
});

test('a failing async or synchronous sink preserves generation results and errors', async t => {
  const logs = t.mock.method(console, 'error', () => {});
  const failure = new Error('unavailable');
  const tracer = createPipelineTracer({ ...span, sink: () => Promise.reject(failure) });
  const result = { draftId: 'draft-1' };
  assert.equal(await tracer.withSpan('author', {}, () => result), result);
  await tracer.flush();
  const failed = createPipelineTracer({ ...span, sink: () => { throw failure; } });
  const modelError = new Error('model failed');
  await assert.rejects(failed.withSpan('author', {}, () => { throw modelError; }), error => error === modelError);
  assert.equal(logs.mock.callCount(), 2);
});
