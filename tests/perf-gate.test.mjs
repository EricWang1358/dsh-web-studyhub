import test from 'node:test';
import assert from 'node:assert/strict';
import { assertAsyncCpuBudget } from './helpers/perf-gate.mjs';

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
