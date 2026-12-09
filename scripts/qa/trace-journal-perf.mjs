/* node scripts/qa/trace-journal-perf.mjs [samples] [pairs]
   Scratch-only comparison. The application and its report never open these journals. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFile, mkdir, mkdtemp, open, readdir, readFile, realpath, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sidecarDirectory } from '../../lib/atomic-json.js';
import { createPipelineTraceStore, readPipelineTraces, sanitizeTraceSpan } from '../../lib/runtime/pipeline-tracer-store.js';

const dayMs = 86_400_000;
const anchor = Date.UTC(2026, 11, 10, 12);
const endDay = value => new Date(value).toISOString().slice(0, 10);
const namePattern = /^trace-day-(\d{4}-\d{2}-\d{2})-[0-9a-f-]{36}\.jsonl$/;
const scratchPrefix = 'studyhub-trace-journal-';
const source = fileURLToPath(import.meta.url);

const sampleSpan = (writer, index, endMs = anchor) => ({
  traceId: 'experiment-' + writer, jobId: 'experiment-' + writer, attemptId: 'attempt-1',
  spanId: writer + '-' + index, stage: 'plan', status: 'executed', startMs: endMs - 20, endMs, durationMs: 20,
});

/** Each process owns its exclusive files and never appends to a predecessor's or failed file. */
function journalWriter(root) {
  let queue = Promise.resolve();
  let path, day, file;
  async function append(span) {
    const clean = sanitizeTraceSpan(span);
    if (!clean || !Number.isFinite(clean.endMs)) throw new Error('Invalid experiment span');
    const targetDay = endDay(clean.endMs);
    if (!file || targetDay !== day) {
      await file?.close();
      file = undefined;
      const directory = await sidecarDirectory(root, ['telemetry']);
      await mkdir(directory, { recursive: true });
      path = join(directory, 'trace-day-' + targetDay + '-' + randomUUID() + '.jsonl');
      file = await open(path, 'wx', 0o600);
      day = targetDay;
    }

    const line = Buffer.from(JSON.stringify(clean) + '\n');
    try {
      const { bytesWritten } = await file.write(line);
      if (bytesWritten !== line.length) throw new Error('Experiment journal wrote a partial line');
      await file.datasync();
      return path;
    } catch (error) {
      // A failed segment may contain an incomplete last frame. Do not continue it.
      await file.close().catch(() => {});
      file = undefined;
      throw error;
    }
  }
  return {
    write(span) {
      const result = queue.then(() => append(span));
      queue = result.catch(() => {});
      return result;
    },
    async close() {
      await queue;
      await file?.close();
    },
  };
}

async function journalEntries(root) {
  const directory = await sidecarDirectory(root, ['telemetry']);
  return (await readdir(directory, { withFileTypes: true })).flatMap(entry => {
    const day = namePattern.exec(entry.name)?.[1];
    return entry.isFile() && day ? [{ day, path: join(directory, entry.name) }] : [];
  });
}

/** Preserve the existing monthly reader and read only complete frames from each writer's file. */
async function combinedRead(root, cutoff) {
  const monthly = await readPipelineTraces(root);
  const spans = monthly.spans.filter(span => span.endMs >= cutoff);
  let damaged = monthly.damagedLines;
  for (const entry of await journalEntries(root)) {
    if (entry.day < endDay(cutoff)) continue;
    const lines = (await readFile(entry.path, 'utf8')).split('\n');
    if (lines.pop()) damaged += 1;
    for (const line of lines) {
      let span;
      try { span = sanitizeTraceSpan(JSON.parse(line)); } catch { /* damaged frame */ }
      if (!span || !Number.isFinite(span.endMs) || endDay(span.endMs) !== entry.day) damaged += 1;
      else if (span.endMs >= cutoff) spans.push(span);
    }
  }
  return { spans, damaged, monthlyCount: monthly.spans.length };
}

async function verifyScratch(root) {
  const actual = await realpath(root);
  const temp = await realpath(tmpdir());
  assert.equal(dirname(actual), temp);
  assert.ok(basename(actual).startsWith(scratchPrefix), 'Expected an experiment scratch directory');
}

async function writerChild(root, identity) {
  await verifyScratch(dirname(root));
  assert.equal(await realpath(root), join(await realpath(dirname(root)), 'recovery'));
  const writer = journalWriter(root);
  for (let index = 0; index < 10; index++) await writer.write(sampleSpan(identity, index));
  const continueWriting = once(process, 'message');
  process.send({ written: 10 });
  await continueWriting;
  let lastPath;
  for (let index = 10; index < 20; index++) lastPath = await writer.write(sampleSpan(identity, index));
  if (identity === 'crashed') {
    // Inject a tail after acknowledged writes and terminate only this scratch writer.
    await appendFile(lastPath, '{"traceId":"unfinished');
    process.exit(73);
  }
  await writer.close();
  process.disconnect();
}

function launchWriter(root, identity) {
  const child = fork(source, ['--writer', root, identity], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const ready = once(child, 'message').then(([message]) => message);
  const exited = once(child, 'exit').then(([code]) => code);
  return { child, ready, exited };
}

async function verifyMixedRead(root) {
  await mkdir(root);
  const legacy = createPipelineTraceStore({ root, now: () => anchor });
  assert.ok((await legacy.recordSpan(sampleSpan('legacy', 0))).ok);
  const cutoff = anchor - 30 * dayMs;
  const writers = ['finished', 'crashed'].map(identity => launchWriter(root, identity));
  const timeout = setTimeout(() => writers.forEach(({ child }) => child.kill()), 15_000);
  try {
    const phase = await Promise.race([
      Promise.all(writers.map(writer => writer.ready)),
      ...writers.map(writer => writer.exited.then(code => { throw new Error('Writer stopped before the live read: ' + code); })),
    ]);
    assert.deepEqual(phase, [{ written: 10 }, { written: 10 }]);
    const live = await combinedRead(root, cutoff);
    assert.equal(live.spans.length, 21);
    assert.equal(live.damaged, 0);
    writers.forEach(({ child }) => child.send({ continue: true }));
    assert.deepEqual(await Promise.all(writers.map(writer => writer.exited)), [0, 73]);
    const restarted = journalWriter(root);
    try {
      await restarted.write(sampleSpan('restarted', 0));
      await restarted.write(sampleSpan('expired-whole-day', 0, cutoff - dayMs));
      await restarted.write(sampleSpan('expired-boundary', 0, cutoff - 1));
      await restarted.write(sampleSpan('retained-boundary', 0, cutoff));
    } finally { await restarted.close(); }

    const snapshot = await combinedRead(root, cutoff);
    assert.equal(snapshot.spans.length, 43);
    assert.equal(snapshot.monthlyCount, 1);
    assert.equal(snapshot.damaged, 1);
    for (const identity of ['finished', 'crashed']) {
      assert.deepEqual(snapshot.spans.filter(span => span.jobId === 'experiment-' + identity).map(span => span.spanId),
        Array.from({ length: 20 }, (_, index) => identity + '-' + index));
    }
    const sentinel = join(root, 'telemetry', 'other.jsonl');
    await appendFile(sentinel, 'keep\n');
    // A live current-day writer can never use a day this far outside the retention window.
    const expired = (await journalEntries(root)).filter(entry => entry.day < endDay(cutoff));
    for (const entry of expired) await unlink(entry.path);
    assert.equal(expired.length, 1);
    assert.deepEqual(await combinedRead(root, cutoff), snapshot);
    assert.equal(await readFile(sentinel, 'utf8'), 'keep\n');
    return { liveSpans: live.spans.length, retainedSpans: snapshot.spans.length, damagedTail: snapshot.damaged,
      legacySpans: snapshot.monthlyCount, oldDaySegmentsRemoved: expired.length, writerExitCodes: [0, 73] };
  } finally {
    clearTimeout(timeout);
    for (const { child } of writers) if (child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.allSettled(writers.map(writer => writer.exited));
  }
}

function percentile(samples, fraction) {
  return [...samples].sort((a, b) => a - b)[Math.ceil(samples.length * fraction) - 1];
}

async function measure(root, mode, count) {
  await mkdir(root);
  const legacy = mode === 'monthly' ? createPipelineTraceStore({ root, now: () => anchor }) : null;
  const journal = legacy ? null : journalWriter(root);
  const durations = [];
  try {
    for (let index = 0; index <= count; index++) {
      const span = sampleSpan(mode, index);
      const started = performance.now();
      if (legacy) assert.ok((await legacy.recordSpan(span)).ok);
      else await journal.write(span);
      durations.push(performance.now() - started);
    }
    const written = await combinedRead(root, anchor - 30 * dayMs);
    assert.equal(written.spans.length, count + 1);
    assert.equal(written.damaged, 0);
  } finally { await journal?.close(); }
  const [firstMs, ...samples] = durations;
  return { mode, firstMs, p50Ms: percentile(samples, 0.5), p95Ms: percentile(samples, 0.95), samples };
}

if (process.argv[2] === '--writer') {
  await writerChild(process.argv[3], process.argv[4]);
} else {
  const count = Number(process.argv[2] ?? 320);
  const pairs = Number(process.argv[3] ?? 6);
  assert.ok(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(pairs) && pairs > 0);
  const root = await mkdtemp(join(tmpdir(), scratchPrefix));
  await verifyScratch(root);
  try {
    const runs = [];
    for (let index = 0; index < pairs; index++) {
      const order = index % 2 === 0 ? ['monthly', 'journal'] : ['journal', 'monthly'];
      for (const mode of order) runs.push(await measure(join(root, mode + '-' + index), mode, count));
    }
    console.log(JSON.stringify({ date: new Date().toISOString(), node: process.version, platform: process.platform, count, pairs,
      recovery: await verifyMixedRead(join(root, 'recovery')), runs }, null, 2));
  } finally {
    await verifyScratch(root);
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}
