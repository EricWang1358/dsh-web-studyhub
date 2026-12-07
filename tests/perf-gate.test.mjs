import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAsyncCpuBudget, assertCpuBudget, measureWallSamples } from './helpers/perf-gate.mjs';

test('the async CPU gate awaits each operation, excludes waiting, and uses the median', async () => {
  let cpu = 0;
  let wall = 0;
  let calls = 0;
  let running = false;
  const work = async () => {
    assert.equal(running, false);
    running = true;
    const call = ++calls;
    await Promise.resolve();
    wall += 500;
    cpu += call === 3 ? 100_000 : 2_000;
    running = false;
    return call;
  };
  const cpuUsage = (before = { user: 0 }) => ({ user: cpu - before.user, system: 0 });

  const stats = await assertAsyncCpuBudget(work, { maxMedianMs: 3, cpuUsage });
  assert.ok(wall > 3, 'a single wall-clock check would fail');
  assert.deepEqual(stats.samples, [2, 2, 100]);
  assert.equal(stats.p90, 100);
  assert.equal(stats.value, 4);
});

test('the async CPU gate rejects a sustained regression at the original strict edge', async () => {
  let cpu = 0;
  const cpuUsage = (before = { user: 0 }) => ({ user: cpu - before.user, system: 0 });
  await assert.rejects(assertAsyncCpuBudget(async () => {
    await Promise.resolve();
    cpu += 6_000;
  }, { maxMedianMs: 3, batch: 2, cpuUsage }), /median CPU 6\.000 ms/);
  await assert.rejects(assertAsyncCpuBudget(async () => {
    await Promise.resolve();
    cpu += 3_000;
  }, { maxMedianMs: 3, cpuUsage }), /exceeded budget < 3 ms/);
});

test('a fresh fixture per sample only charges the awaited operation to its CPU budget', async () => {
  let cpu = 0, prepared = 0, disposed = 0;
  const cpuUsage = (before = { user: 0 }) => ({ user: cpu - before.user, system: 0 });
  const withFixture = async run => {
    const id = ++prepared;
    cpu += 50_000;
    try { return { id: await run(id) }; }
    finally { cpu += 60_000; disposed++; }
  };
  const work = async id => {
    await Promise.resolve();
    cpu += 2_000;
    return id;
  };
  const stats = await assertAsyncCpuBudget(work, { withFixture, cpuUsage, maxMedianMs: 3 });
  assert.deepEqual(stats.samples, [2, 2, 2]);
  assert.deepEqual(stats.value, { id: 4 });
  assert.equal(disposed, 4);
  await assert.rejects(assertAsyncCpuBudget(work, { withFixture, cpuUsage, maxMedianMs: 2 }), /median CPU 2\.000 ms/);
  assert.equal(disposed, 8);
});

function makeLookupWorkload(n) {
  const items = Array.from({ length: n }, (_, i) => ({ id: `k-${i}`, val: i }));
  const index = new Map(items.map((item) => [item.id, item]));
  const queries = Array.from({ length: n }, (_, i) => `k-${(i * 37) % n}`);
  return { items, index, queries };
}

function linearLookup({ index, queries }) {
  let sum = 0;
  for (let i = 0; i < queries.length; i += 1) sum += index.get(queries[i])?.val ?? 0;
  return sum;
}

function quadraticLookup({ items, queries }) {
  let sum = 0;
  for (let i = 0; i < queries.length; i += 1) {
    const id = queries[i];
    const hit = items.find((item) => item.id === id);
    if (hit) sum += hit.val;
  }
  return sum;
}

test('relative CPU scaling gate stays green under wall-clock preemption and 15.625ms ticks where wall-clock scaling flakes >9x', () => {
  const w1 = makeLookupWorkload(200);
  const w4 = makeLookupWorkload(800);

  // (a) Legacy wall-clock scaling fails >9x when a +15ms OS preemption stalls 4x calls against a ~1.7ms 1x baseline.
  let wallClock = 0;
  let inCall = false;
  let stallMs = 0;
  const makeWallNow = (baseMs, extraStallMs) => () => {
    if (!inCall) {
      inCall = true;
      return wallClock;
    }
    inCall = false;
    wallClock += baseMs + extraStallMs;
    stallMs += extraStallMs;
    return wallClock;
  };
  const wall1 = measureWallSamples(() => linearLookup(w1), { warmup: 2, samples: 7, now: makeWallNow(1.7, 0) });
  const wall4 = measureWallSamples(() => linearLookup(w4), { warmup: 2, samples: 7, now: makeWallNow(3.5, 15) });
  const wallRatio = wall4.median / Math.max(wall1.median, 0.5);
  assert.ok(stallMs > 0);
  assert.ok(wallRatio > 9, `wall-clock scaling must flake >9x under +15ms preemption (got ${wallRatio.toFixed(2)}x)`);

  // (b) Shared CPU-batched ratio gate stays well below 9x on real O(N) work (1x vs 4x) with real process.cpuUsage().
  const realStats = assertCpuBudget(() => linearLookup(w4), {
    referenceFn: () => linearLookup(w1),
    maxRatio: 9,
    warmup: 2,
    samples: 7,
    batch: 1,
    minBatchCpuMs: process.platform === 'win32' ? 64 : 16,
    minReferenceMs: 0.001,
    label: 'linear 4x CPU scaling',
  });
  assert.ok(realStats.reference.batch > 1, `fast 1x baseline must adaptively batch (got batch=${realStats.reference.batch})`);
  assert.ok(realStats.ratio < 9, `linear 4x CPU ratio must stay < 9x (got ${realStats.ratio.toFixed(2)}x)`);

  // (c) Under simulated Windows 15.625ms GetProcessTimes ticks, adaptive calibration prevents 0ms baselines and keeps ratio < 9x.
  const WIN32_TICK_US = 15_625;
  const makeQuantizedWin32Cpu = (phaseOffsetUs = 0) => (prev) => {
    const raw = process.cpuUsage();
    const snappedUs = Math.floor((raw.user + raw.system + phaseOffsetUs) / WIN32_TICK_US) * WIN32_TICK_US;
    if (!prev) return { user: snappedUs, system: 0 };
    return { user: Math.max(0, snappedUs - (prev.user + prev.system)), system: 0 };
  };
  // A 15.625ms GetProcessTimes tick is 25% of a 62.5ms window, so a window that small lets one extra
  // tick read as 9x scaling on a loaded runner. Measure a window worth ~26 ticks (and allow the batch to
  // grow past the default cap) so the quantisation error stays under ~4% and the ratio reports the real 4x.
  const win32Stats = assertCpuBudget(() => linearLookup(w4), {
    referenceFn: () => linearLookup(w1),
    maxRatio: 9,
    warmup: 2,
    samples: 3,
    batch: 1,
    cpuUsage: makeQuantizedWin32Cpu(0),
    minBatchCpuMs: 400,
    maxBatch: 1_000_000,
    minReferenceMs: 0.001,
    label: 'win32 quantized linear 4x CPU scaling',
  });
  assert.ok(win32Stats.reference.median > 0, `quantized 1x reference must resolve > 0ms (got ${win32Stats.reference.median})`);
  assert.ok(win32Stats.reference.batch > 1, `quantized 1x reference must scale batch > 1 (got ${win32Stats.reference.batch})`);
  assert.ok(win32Stats.ratio < 9, `quantized linear 4x CPU ratio must stay < 9x (got ${win32Stats.ratio.toFixed(2)}x)`);

  // (d) An injected +260ms wall-clock preemption on Attempt 0 of calibrateCpuBatch under 15.625ms
  // quantized CPU ticks must not abort calibration at batch=1 or produce a 0.000ms reference.
  let nowCalls = 0;
  let injectedPreemptMs = 0;
  const preemptedCalibrateNow = () => {
    nowCalls += 1;
    // Call 1 = wallStart, call 2 = attemptStart (Attempt 0), call 3 = attempt end -> inject +260ms stall once.
    if (nowCalls === 3) injectedPreemptMs = 260;
    return performance.now() + injectedPreemptMs;
  };
  const preemptedStats = assertCpuBudget(() => linearLookup(w4), {
    referenceFn: () => linearLookup(w1),
    maxRatio: 9,
    warmup: 2,
    samples: 5,
    batch: 1,
    cpuUsage: makeQuantizedWin32Cpu(0),
    now: preemptedCalibrateNow,
    minBatchCpuMs: 64,
    minReferenceMs: 0.001,
    label: 'win32 quantized linear 4x with calibration preemption',
  });
  assert.equal(injectedPreemptMs, 260);
  assert.ok(preemptedStats.reference.batch > 1, `preempted calibration must still grow reference batch > 1 (got ${preemptedStats.reference.batch})`);
  assert.ok(preemptedStats.reference.median > 0, `preempted calibration must resolve reference.median > 0ms (got ${preemptedStats.reference.median})`);
  assert.ok(preemptedStats.ratio < 9, `preempted linear 4x CPU ratio must stay < 9x (got ${preemptedStats.ratio.toFixed(2)}x)`);
});

test('relative CPU scaling gate deterministically rejects a real O(N^2) workload, tick-boundary quantization, and unresolved 0ms timings', () => {
  // Real unindexed O(N^2) lookup workload (4x input => ~16x CPU work) must fail maxRatio: 9 on real process.cpuUsage().
  const q1 = makeLookupWorkload(120);
  const q4 = makeLookupWorkload(480);
  assert.throws(
    () => assertCpuBudget(() => quadraticLookup(q4), {
      referenceFn: () => quadraticLookup(q1),
      maxRatio: 9,
      warmup: 2,
      samples: 5,
      batch: 1,
      minBatchCpuMs: process.platform === 'win32' ? 64 : 16,
      minReferenceMs: 0.001,
      label: 'quadratic 4x workload',
    }),
    /relative CPU ratio .* exceeded budget <= 9x/,
    'genuine O(N^2) 16x workload must fail the 9x scaling gate',
  );

  // Under a 15.625ms quantized CPU clock where Attempt 0 of target calibration straddles a 15_625us tick
  // boundary even with minBatchCpuMs < 15.625ms, calibrateCpuBatch stops at fnBatch=1; measureCpuPair's
  // zero-median batch retries must scale fnBatch and still catch the real O(N^2) > 9x regression.
  const WIN32_TICK_US = 15_625;
  let refCalls = 0;
  let boundaryPhaseUs = 0;
  let straddledAttempt0 = false;
  const boundaryWin32Cpu = (prev) => {
    const raw = process.cpuUsage();
    const snappedUs = Math.floor((raw.user + raw.system + boundaryPhaseUs) / WIN32_TICK_US) * WIN32_TICK_US;
    if (!prev) return { user: snappedUs, system: 0 };
    return { user: Math.max(0, snappedUs - (prev.user + prev.system)), system: 0 };
  };
  assert.throws(
    () => assertCpuBudget(() => {
      if (!straddledAttempt0 && refCalls > 2) {
        // Nudge phase just past the next 15.625ms quantum once during target Attempt 0 so elapsedMs reads 15.625ms.
        straddledAttempt0 = true;
        boundaryPhaseUs += WIN32_TICK_US;
      }
      return quadraticLookup(q4);
    }, {
      referenceFn: () => {
        refCalls += 1;
        return quadraticLookup(q1);
      },
      maxRatio: 9,
      warmup: 2,
      samples: 5,
      batch: 1,
      cpuUsage: boundaryWin32Cpu,
      minBatchCpuMs: 12,
      minReferenceMs: 0.001,
      label: 'quadratic 4x workload at win32 tick boundary',
    }),
    /relative CPU ratio .* exceeded budget <= 9x/,
    'tick-boundary straddle on Attempt 0 must not silently pass O(N^2) as 0.00x',
  );
  assert.equal(straddledAttempt0, true);

  // Fast sub-0.05ms 1x baseline (0.035ms vs 0.36ms = 10.29x) must still fail maxRatio: 9 when minReferenceMs: 0.001 is set.
  let cpuUs = 0;
  const cpuUsage = (before = { user: 0 }) => ({ user: cpuUs - before.user, system: 0 });
  assert.throws(
    () => assertCpuBudget(() => { cpuUs += 360; }, {
      referenceFn: () => { cpuUs += 35; },
      maxRatio: 9,
      warmup: 1,
      samples: 5,
      batch: 1,
      cpuUsage,
      minBatchCpuMs: 4,
      minReferenceMs: 0.001,
      label: 'sub-0.05ms baseline regression',
    }),
    /relative CPU ratio 10\.29x .* exceeded budget <= 9x/,
    'minReferenceMs: 0.001 must not mask a >9x regression on a fast 0.035ms baseline',
  );

  // If both target and reference remain 0.000ms after bounded retries, assertCpuBudget must fail closed (never pass 0.00x).
  assert.throws(
    () => assertCpuBudget(() => 1, {
      referenceFn: () => 1,
      maxRatio: 9,
      warmup: 1,
      samples: 3,
      batch: 1,
      cpuUsage: () => ({ user: 0, system: 0 }),
      minBatchCpuMs: 4,
      maxBatch: 4,
      minReferenceMs: 0.001,
      label: 'unresolved zero-CPU stub',
    }),
    /CPU timing remained unresolved/,
    'unresolved 0ms target and reference must fail closed instead of silently passing ratio=0',
  );
});
