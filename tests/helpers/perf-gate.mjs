import assert from "node:assert/strict";

/**
 * Shared performance-gate helpers for root tests (see docs/performance.md).
 *
 * Uses warmed, batched `process.cpuUsage()` sampling + median aggregation so OS
 * scheduling preemptions on shared/parallel CI runners do not inflate timings,
 * while genuine CPU regressions still fail decisively.
 */

const cpuDeltaMs = (used) => (used.user + used.system) / 1000;
const DEFAULT_MIN_BATCH_CPU_MS = process.platform === "win32" ? 64 : 4;

/**
 * Adaptively scale `batch` so a single `cpuUsage()` bracket spans enough CPU time to clear
 * OS timer quantization (notably Windows `GetProcessTimes` 15.625ms ticks), while staying
 * bounded in both iteration count and wall time.
 */
function calibrateCpuBatch(
  fn,
  {
    batch = 1,
    cpuUsage = process.cpuUsage,
    now = () => performance.now(),
    minBatchCpuMs = DEFAULT_MIN_BATCH_CPU_MS,
    maxBatch = 100_000,
    maxCalibrateWallMs = 250,
  } = {},
) {
  let effectiveBatch = Math.max(1, Math.floor(batch));
  let last;
  if (!(minBatchCpuMs > 0)) {
    return { batch: effectiveBatch, last };
  }

  let targetMs = minBatchCpuMs;
  const upperBatch = Math.max(effectiveBatch, Math.floor(maxBatch));
  const wallStart = now();
  let sawZeroTick = false;
  let stalledZeroAttempts = 0;

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const attemptStart = now();
    const before = cpuUsage();
    for (let b = 0; b < effectiveBatch; b += 1) last = fn();
    const elapsedMs = cpuDeltaMs(cpuUsage(before));
    const attemptWallMs = now() - attemptStart;

    if (elapsedMs === 0) {
      sawZeroTick = true;
      stalledZeroAttempts = attemptWallMs >= 50 ? stalledZeroAttempts + 1 : 0;
    } else {
      stalledZeroAttempts = 0;
      if (sawZeroTick && elapsedMs >= 10) {
        // Dynamic coarse-tick detection (real or simulated 15.625ms Windows GetProcessTimes):
        // require >= 4 clock quanta per batch so ratio gates never see 0.000ms or 1-tick spikes.
        targetMs = Math.max(targetMs, elapsedMs * 4);
        sawZeroTick = false;
      }
    }

    if (elapsedMs >= targetMs || effectiveBatch >= upperBatch) {
      break;
    }

    const factor = elapsedMs > 0 ? Math.max(2, Math.ceil(targetMs / elapsedMs)) : 2;
    if (elapsedMs > 0) {
      effectiveBatch = Math.min(upperBatch, effectiveBatch * factor);
      if (now() - wallStart >= maxCalibrateWallMs) {
        break;
      }
    } else {
      if (stalledZeroAttempts >= 3 && now() - wallStart >= maxCalibrateWallMs) {
        break;
      }
      effectiveBatch = Math.min(upperBatch, effectiveBatch * factor);
    }
  }

  return { batch: effectiveBatch, last };
}

function summarize(readings, value, batch) {
  const sorted = [...readings].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  return {
    value,
    batch,
    median,
    p90,
    min: sorted[0],
    max: sorted[sorted.length - 1],
    samples: sorted,
  };
}

/**
 * Measure per-call CPU time (ms) using warmed, adaptively-batched `process.cpuUsage()` samples.
 * Accepts an injectable `cpuUsage` hook so flake-reproduction tests can verify
 * behavior deterministically alongside real CPU measurements.
 */
export function measureCpuBatched(
  fn,
  {
    warmup = 5,
    samples = 7,
    batch = 10,
    cpuUsage = process.cpuUsage,
    now = () => performance.now(),
    minBatchCpuMs = DEFAULT_MIN_BATCH_CPU_MS,
    maxBatch = 100_000,
  } = {},
) {
  let last;
  for (let i = 0; i < warmup; i += 1) last = fn();

  const calibrated = calibrateCpuBatch(fn, { batch, cpuUsage, now, minBatchCpuMs, maxBatch });
  const effectiveBatch = calibrated.batch;
  if (calibrated.last !== undefined) last = calibrated.last;

  const readings = [];
  for (let s = 0; s < samples; s += 1) {
    const before = cpuUsage();
    for (let b = 0; b < effectiveBatch; b += 1) last = fn();
    const used = cpuUsage(before);
    readings.push(cpuDeltaMs(used) / effectiveBatch);
  }

  return summarize(readings, last, effectiveBatch);
}

/**
 * Measure per-call wall-clock time (ms) using an injectable `now` clock.
 * Intended for diagnostics and flake-reproduction tests demonstrating why
 * single-shot wall-clock gates flake under OS preemption jitter.
 */
export function measureWallSamples(
  fn,
  { warmup = 5, samples = 21, now = () => performance.now() } = {},
) {
  let last;
  for (let i = 0; i < warmup; i += 1) last = fn();

  const readings = [];
  for (let i = 0; i < samples; i += 1) {
    const started = now();
    last = fn();
    readings.push(now() - started);
  }

  return summarize(readings, last);
}

function sampleCpuOnce(fn, effectiveBatch, cpuUsage) {
  const before = cpuUsage();
  let last;
  for (let b = 0; b < effectiveBatch; b += 1) last = fn();
  return { ms: cpuDeltaMs(cpuUsage(before)) / effectiveBatch, last };
}

/**
 * Measure a target and reference workload in alternating interleaved CPU-batched pairs.
 * Warming and calibrating both workloads before sampling avoids V8 TurboFan tier-up bias
 * when both callbacks exercise the same hot function at different input scales.
 */
function measureCpuPair(
  fn,
  referenceFn,
  {
    warmup = 5,
    samples = 7,
    batch = 10,
    cpuUsage = process.cpuUsage,
    now = () => performance.now(),
    minBatchCpuMs = DEFAULT_MIN_BATCH_CPU_MS,
    maxBatch = 100_000,
  } = {},
) {
  let last;
  let refLast;
  for (let i = 0; i < warmup; i += 1) {
    refLast = referenceFn();
    last = fn();
  }

  const calRef = calibrateCpuBatch(referenceFn, { batch, cpuUsage, now, minBatchCpuMs, maxBatch });
  const calFn = calibrateCpuBatch(fn, { batch, cpuUsage, now, minBatchCpuMs, maxBatch });
  if (calRef.last !== undefined) refLast = calRef.last;
  if (calFn.last !== undefined) last = calFn.last;

  let fnBatch = calFn.batch;
  let refBatch = calRef.batch;
  const upperBatch = Math.max(fnBatch, refBatch, Math.floor(maxBatch));
  const sampleAll = () => {
    const readings = [];
    const refReadings = [];
    for (let s = 0; s < samples; s += 1) {
      if (s % 2 === 0) {
        const a = sampleCpuOnce(fn, fnBatch, cpuUsage);
        const b = sampleCpuOnce(referenceFn, refBatch, cpuUsage);
        readings.push(a.ms);
        refReadings.push(b.ms);
        last = a.last;
        refLast = b.last;
      } else {
        const b = sampleCpuOnce(referenceFn, refBatch, cpuUsage);
        const a = sampleCpuOnce(fn, fnBatch, cpuUsage);
        refReadings.push(b.ms);
        readings.push(a.ms);
        refLast = b.last;
        last = a.last;
      }
    }
    return {
      stats: summarize(readings, last, fnBatch),
      reference: summarize(refReadings, refLast, refBatch),
    };
  };

  let pair = sampleAll();
  for (
    let retry = 0;
    retry < 3 && minBatchCpuMs > 0 && (pair.stats.median === 0 || pair.reference.median === 0);
    retry += 1
  ) {
    const nextFn = pair.stats.median === 0 ? Math.min(upperBatch, fnBatch * 4) : fnBatch;
    const nextRef = pair.reference.median === 0 ? Math.min(upperBatch, refBatch * 4) : refBatch;
    if (nextFn === fnBatch && nextRef === refBatch) break;
    fnBatch = nextFn;
    refBatch = nextRef;
    pair = sampleAll();
  }

  return pair;
}

/**
 * Enforce a strict CPU-time median budget (and optional relative ratio against a
 * reference workload) via batched `process.cpuUsage()` sampling.
 */
export function assertCpuBudget(
  fn,
  {
    maxMedianMs,
    warmup = 5,
    samples = 7,
    batch = 10,
    cpuUsage = process.cpuUsage,
    now = () => performance.now(),
    minBatchCpuMs = DEFAULT_MIN_BATCH_CPU_MS,
    maxBatch = 100_000,
    label = "operation",
    referenceFn = null,
    maxRatio = null,
    minReferenceMs = 0.05,
  } = {},
) {
  const hasRatioGate = typeof referenceFn === "function" && Number.isFinite(maxRatio);
  const opts = { warmup, samples, batch, cpuUsage, now, minBatchCpuMs, maxBatch };
  const { stats, reference } = hasRatioGate
    ? measureCpuPair(fn, referenceFn, opts)
    : { stats: measureCpuBatched(fn, opts), reference: null };
  if (Number.isFinite(maxMedianMs)) assertMedianCpuBudget(stats, maxMedianMs, label);
  if (hasRatioGate) {
    if (minBatchCpuMs > 0) {
      assert.ok(
        stats.median > 0 || reference.median > 0,
        `${label}: CPU timing remained unresolved (0.000 ms for both target and reference after batch retries)`,
      );
    }
    const denom = Math.max(minReferenceMs, reference.median);
    const ratio = stats.median / denom;
    assert.ok(
      ratio <= maxRatio,
      `${label}: relative CPU ratio ${ratio.toFixed(2)}x (${stats.median.toFixed(3)} ms vs ref ${reference.median.toFixed(3)} ms) exceeded budget <= ${maxRatio}x`,
    );
    return { ...stats, reference, ratio };
  }
  return stats;
}

function assertMedianCpuBudget(stats, maxMedianMs, label) {
  assert.ok(
    stats.median < maxMedianMs,
    `${label}: median CPU ${stats.median.toFixed(3)} ms (p90 ${stats.p90.toFixed(3)} ms, max ${stats.max.toFixed(3)} ms) exceeded budget < ${maxMedianMs} ms`,
  );
}

/** Measure awaited operations serially, excluding child-process CPU and time spent waiting on I/O.
 * Each fixture prepares its inputs, calls run(...inputs) once, and awaits the batch before cleanup.
 * The CPU bracket covers the operation, and stats.value carries the fixture's return value. */
export async function assertAsyncCpuBudget(
  fn,
  {
    maxMedianMs, warmup = 1, samples = 3, batch = 1,
    cpuUsage = process.cpuUsage, label = "operation", withFixture = run => run(),
  },
) {
  let value;
  for (let i = 0; i < warmup; i += 1) await withFixture(fn);
  const readings = [];
  for (let s = 0; s < samples; s += 1) {
    value = await withFixture(async (...args) => {
      const before = cpuUsage();
      let result;
      for (let b = 0; b < batch; b += 1) result = await fn(...args);
      readings.push(cpuDeltaMs(cpuUsage(before)) / batch);
      return result;
    });
    assert.equal(readings.length, s + 1, "each fixture must await one measured batch");
  }
  const stats = summarize(readings, value, batch);
  assertMedianCpuBudget(stats, maxMedianMs, label);
  return stats;
}
