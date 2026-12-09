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

const WIN32_TICK_US = 15_625;

function makeCpuClock({ tickUs = 1, preemptMs = 0 } = {}) {
  let cpuUs = 0;
  let wallStallMs = 0;
  let firstMeasurement = true;
  return {
    charge(us) { cpuUs += us; },
    cpuUsage(before) {
      const user = Math.floor(cpuUs / tickUs) * tickUs;
      if (!before) return { user, system: 0 };
      const elapsedUs = user - before.user;
      if (firstMeasurement && elapsedUs === 0) wallStallMs = preemptMs;
      firstMeasurement = false;
      return { user: elapsedUs, system: 0 };
    },
    now: () => cpuUs / 1000 + wallStallMs,
    wallStallMs: () => wallStallMs,
  };
}

function observeBatches(clock, calls) {
  const measured = [];
  return {
    measured,
    cpuUsage(before) {
      const usage = clock.cpuUsage(before);
      if (!before) return { ...usage, calls: calls() };
      const batch = calls() - before.calls;
      if (batch > 0) measured.push([batch, usage.user]);
      return usage;
    },
  };
}

test('15ms of wall-clock preemption exceeds the 9x wall-clock ratio for linear work', () => {
  const w1 = makeLookupWorkload(200);
  const w4 = makeLookupWorkload(800);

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
});

test('real CPU timing keeps indexed 4x work below the 9x ratio', t => {
  const w1 = makeLookupWorkload(200);
  const w4 = makeLookupWorkload(800);
  const realStats = assertCpuBudget(() => linearLookup(w4), {
    referenceFn: () => linearLookup(w1),
    maxRatio: 9,
    // Warm the shared lookup loop before either workload can influence calibration.
    warmup: 4_096,
    samples: 7,
    batch: 1,
    minBatchCpuMs: process.platform === 'win32' ? 64 : 16,
    minReferenceMs: 0.001,
    label: 'linear 4x CPU scaling',
  });
  t.diagnostic(`real indexed CPU ratio: ${realStats.ratio.toFixed(2)}x`);
  assert.ok(realStats.reference.batch > 1, `fast 1x baseline must adaptively batch (got batch=${realStats.reference.batch})`);
  assert.ok(realStats.ratio < 9, `linear 4x CPU ratio must stay < 9x (got ${realStats.ratio.toFixed(2)}x)`);
});

for (const preemptMs of [0, 260]) {
  test(`15.625ms CPU ticks resolve linear scaling with a ${preemptMs}ms initial calibration stall`, t => {
    const clock = makeCpuClock({ tickUs: WIN32_TICK_US, preemptMs });
    let referenceCalls = 0;
    const { cpuUsage, measured } = observeBatches(clock, () => referenceCalls);
    const result = assertCpuBudget(() => clock.charge(1_600), {
      referenceFn: () => {
        referenceCalls += 1;
        clock.charge(400);
      },
      maxRatio: 9,
      warmup: 2,
      samples: 5,
      batch: 1,
      cpuUsage,
      now: clock.now,
      minBatchCpuMs: 64,
      minReferenceMs: 0.001,
    });
    assert.equal(clock.wallStallMs(), preemptMs);
    assert.deepEqual(measured.slice(0, 2), [[1, 0], [2, 0]],
      'the first zero tick must lead to a larger calibration attempt even after the wall-clock stall');
    assert.ok(result.reference.median > 0 && result.median > 0, 'both timings must resolve');
    assert.ok(result.ratio > 3 && result.ratio < 5, `expected a ratio near 4x after calibration (got ${result.ratio.toFixed(2)}x)`);
    t.diagnostic(`quantized CPU ratio: ${result.ratio.toFixed(2)}x, reference batch: ${result.reference.batch}`);
  });
}

function unindexedLookup({ items, queries }, clock) {
  let comparisons = 0;
  for (const id of queries) {
    items.find(item => {
      comparisons += 1;
      return item.id === id;
    });
  }
  clock.charge(2 * comparisons);
}

test('the 9x ratio rejects a quadratic scan using actual comparison counts as synthetic CPU time', () => {
  const q1 = makeLookupWorkload(16);
  const q4 = makeLookupWorkload(64);
  const clock = makeCpuClock();
  assert.throws(
    () => assertCpuBudget(() => unindexedLookup(q4, clock), {
      referenceFn: () => unindexedLookup(q1, clock),
      maxRatio: 9,
      batch: 1,
      cpuUsage: clock.cpuUsage,
      now: clock.now,
      minBatchCpuMs: 4,
      minReferenceMs: 0.001,
    }),
    /relative CPU ratio 15\.29x .* exceeded budget <= 9x/,
  );
});

test('a one-tick calibration at batch=1 still retries zero median samples and rejects quadratic scaling', t => {
  const q1 = makeLookupWorkload(16);
  const q4 = makeLookupWorkload(64);
  const clock = makeCpuClock({ tickUs: WIN32_TICK_US });
  let targetCalls = 0;
  const { measured, cpuUsage } = observeBatches(clock, () => targetCalls);
  assert.throws(
    () => assertCpuBudget(() => {
      targetCalls += 1;
      unindexedLookup(q4, clock);
    }, {
      referenceFn: () => unindexedLookup(q1, clock),
      maxRatio: 9,
      warmup: 0,
      samples: 5,
      batch: 1,
      cpuUsage,
      now: clock.now,
      minBatchCpuMs: 12,
      minReferenceMs: 0.001,
    }),
    ({ message }) => {
      t.diagnostic(message);
      return /relative CPU ratio .* exceeded budget <= 9x/.test(message);
    },
  );
  assert.deepEqual(measured[0], [1, WIN32_TICK_US], 'calibration stops after one tick at batch=1');
  assert.ok(measured.slice(1, 6).filter(([batch, us]) => batch === 1 && us === 0).length >= 3,
    'the first five target samples must have a zero median');
  assert.ok(measured[6][0] > 1, 'the next sample must retry with a larger target batch');
});

test('the 9x ratio rejects a fast sustained regression and unresolved timings', () => {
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

test('the relative CPU threshold accepts 9.00x and rejects 9.01x', () => {
  const clock = makeCpuClock();
  const options = { referenceFn: () => clock.charge(100), maxRatio: 9, minReferenceMs: 0.001,
    cpuUsage: clock.cpuUsage, now: clock.now, minBatchCpuMs: 0 };
  assert.equal(assertCpuBudget(() => clock.charge(900), options).ratio, 9);
  assert.throws(() => assertCpuBudget(() => clock.charge(901), options), /relative CPU ratio 9\.01x .* exceeded budget <= 9x/);
});
