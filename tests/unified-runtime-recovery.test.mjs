import test from 'node:test';
import assert from 'node:assert/strict';
import { hostname } from 'node:os';
import { dshJobExecutor } from '../lib/jobs/executor.js';

test('executor inspection requires matching live owner and never treats lookup failure as death', () => {
  let value = { id: 'native-1', owner: 'original', status: 'running' }, thrown;
  const executor = dshJobExecutor({ get: key => key === 'jobs' ? { get: (id, caller) => {
    assert.equal(id, 'native-1'); assert.equal(caller, 'original'); if (thrown) throw thrown; return value;
  } } : undefined }, { id: 'new-owner' });
  const ref = { service: 'dsh-jobs', handleId: 'native-1', ownerAgentId: 'original' }, witness = executor.witness();
  assert.equal(executor.inspect(ref, witness).state, 'alive');
  value = { ...value, status: 'completed' }; assert.equal(executor.inspect(ref, witness).state, 'lost');
  value = { ...value, owner: 'another' }; assert.equal(executor.inspect(ref, witness).state, 'unknown');
  thrown = new Error('unknown job native-1'); assert.equal(executor.inspect(ref, witness).state, 'unknown');
  assert.equal(executor.inspect(ref, { ...witness, host: hostname() + '-foreign' }).state, 'unknown');
  assert.equal(executor.inspect(ref, { ...witness, instance: 'other-process-instance' }).state, 'unknown');
});

import { Context } from '@deepseek-ai/cordis';
import { createJobLifecycle } from '../lib/jobs/lifecycle.js';
import { createRuntimeWork } from '../lib/runtime/work.js';
import { durableFixture } from './fixtures/unified-runtime-durable.mjs';

test('durable lifecycle saves native binding before producer dispatch and terminal event before wait completes', async t => {
  let store, ran = 0;
  const f = await durableFixture(t, async context => {
    ran++; const disk = await store.load();
    assert.equal(disk.contract.runtime.activeAttemptId, context.attemptId);
    assert.equal(disk.contract.runtime.attempts.at(-1).executor.handleId, 'native-1');
    return { refs: [] };
  }); store = f.store;
  const submitted = await f.port.submit('persist', {});
  const ended = await f.port.wait(submitted.jobId);
  assert.equal(ended.status, 'complete'); assert.equal(ran, 1);
  const disk = await store.load(); assert.equal(disk.contract.status, 'complete'); assert.equal(disk.contract.events.length, 1);
  const next = createJobLifecycle(f.root, createRuntimeWork()), ctx = new Context();
  next.register(ctx, 'persist.v1', f.definition);
  const port = next.scoped({ owner: Symbol('new-owner'), domain: 'persist.v1', executor: f.executor });
  t.after(async () => { await next.dispose(); await ctx.fiber.dispose(); });
  const restored = await port.restore('persist', {});
  assert.equal(restored.jobId, ended.jobId); assert.equal(restored.events.length, 1); assert.equal(f.starts(), 1);
  assert.equal((await port.restore('persist', {})).events.length, 1);
});
test('explicit retry validates durable input before starting another physical Attempt', async t => {
  const f = await durableFixture(t, async () => { throw new Error('fixture failure'); });
  const submitted = await f.port.submit('persist', {}); await f.port.wait(submitted.jobId);
  f.invalidate('input-changed');
  await assert.rejects(f.port.control(submitted.jobId, 'retry'), { code: 'input-changed' });
  assert.equal(f.starts(), 1);
});
test('durable gateway writes intent before I/O and completed Call before the existing ledger sink', async t => {
  let store, calls = 0, ledgers = 0;
  const f = await durableFixture(t, async context => {
    const step = context.gateway.step('transcribe:1', { purpose: 'transcribe', feature: 'audio', requestedEffort: 'default', executionMode: 'direct', budget: null });
    await step.run(() => step.observe({ boundary: 'external-request', kind: 'transcribe',
      recordUsage: async event => { const disk = await store.load(); assert.equal(disk.contract.calls[0].callId, event.callId); assert.equal(disk.requestIntents[0].status, 'completed'); ledgers++; } }, async () => {
      const disk = await store.load(); assert.equal(disk.requestIntents.length, 1); assert.equal(disk.requestIntents[0].status, 'pending'); assert.equal(disk.contract.calls.length, 0); calls++;
      return { value: 'transcript', status: 200, ledgerEvent: { type: 'request', status: 200 } };
    }));
    return { refs: [] };
  }); store = f.store;
  const job = await f.port.submit('persist', {}), end = await f.port.wait(job.jobId);
  assert.equal(end.status, 'complete', end.error?.message); assert.equal(calls, 1); assert.equal(ledgers, 1);
});
test('artifact publication drains on cancellation before the durable terminal event', async t => {
  let entered, release; const started = new Promise(resolve => { entered = resolve; }), held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  let published = 0;
  const f = await durableFixture(t, async context => {
    await context.commitArtifact('artifact:1', async () => ({ id: 'source-1' }), {
      publish: async (prepared, { assertCurrent }) => { assertCurrent(); entered(); await held; published++; return { refs: [{ kind: 'source', id: prepared.id }] }; },
    });
    return { refs: [{ kind: 'source', id: 'source-1' }] };
  });
  const job = await f.port.submit('persist', {}); await Promise.race([started, f.port.wait(job.jobId).then(end => { throw new Error(end.error?.message || 'producer ended before commit admission'); })]);
  await f.port.control(job.jobId, 'cancel');
  assert.equal(f.port.status(job.jobId).status, 'cancelling'); release();
  const end = await f.port.wait(job.jobId); assert.equal(end.status, 'cancelled'); assert.equal(published, 1);
  const disk = await f.store.load(); assert.equal(disk.commits[0].status, 'complete'); assert.equal(disk.contract.events.length, 1);
});
test('concurrent retry cannot admit overlapping Attempts or corrupt the legacy facade', async t => {
  const f = await durableFixture(t, async () => { throw new Error('fixture failure'); });
  const job = await f.port.submit('persist', {}); await f.port.wait(job.jobId);
  const results = await Promise.allSettled([f.port.control(job.jobId, 'retry'), f.port.control(job.jobId, 'retry')]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(f.starts(), 2);
  const end = await f.port.wait(job.jobId);
  assert.equal(end.runtime.attempts.length, 2);
  assert.equal((await f.store.load()).contract.runtime.legacyId, end.runtime.legacyId);
});
test('a pending terminal write is not exposed as durable completion', async t => {
  const f = await durableFixture(t, async () => ({ refs: [] }));
  const held = Promise.withResolvers(), saving = Promise.withResolvers(), open = f.definition.persistence.open;
  f.definition.persistence.open = async input => { const port = await open(input); return { ...port, store: { ...port.store,
    save: async (value, options) => { if (value.contract.status === 'complete') { saving.resolve(); await held.promise; } return port.store.save(value, options); },
  } }; };
  const job = await f.port.submit('persist', {}); await saving.promise;
  try { assert.notEqual(f.port.status(job.jobId).status, 'complete'); }
  finally { held.resolve(); await f.port.wait(job.jobId); }
  assert.equal((await f.store.load()).contract.status, 'complete');
});
test('failed at-most-once notification preserves terminal outcome and is not resent on restore', async t => {
  let deliveries = 0;
  const f = await durableFixture(t, async () => ({ refs: [] })), open = f.definition.persistence.open;
  f.definition.persistence.open = async input => ({ ...await open(input), notifications: [{ channel: 'chat', idempotent: false, deliver: async () => { deliveries++; throw new Error('sink failed'); } }] });
  const job = await f.port.submit('persist', {}); assert.equal((await f.port.wait(job.jobId)).status, 'complete');
  const { until } = await import('./helpers/wait.mjs');
  await until(async () => (await f.store.load()).deliveries[0]?.status === 'failed', 'failed delivery recorded');
  const next = createJobLifecycle(f.root, createRuntimeWork()), ctx = new Context(); next.register(ctx, 'persist.v1', f.definition);
  t.after(async () => { await next.dispose(); await ctx.fiber.dispose(); });
  const port = next.scoped({ owner: Symbol('next'), domain: 'persist.v1', executor: f.executor });
  const restored = await port.restore('persist', {});
  assert.equal(restored.status, 'complete'); assert.equal(restored.events.length, 1); assert.equal(deliveries, 1);
});
for (const reason of ['executor-alive', 'executor-unknown', 'input-unavailable', 'checkpoint-invalid', 'definition-version-mismatch']) test(`restore refuses ${reason} without new native admission`, async t => {
  const f = await durableFixture(t, async () => { throw new Error('fixture ended'); });
  const initial = await f.port.submit('persist', {}); await f.port.wait(initial.jobId);
  let saved = await f.store.load();
  if (reason.startsWith('executor-')) {
    saved.contract.status = 'running'; saved.contract.error = null; delete saved.contract.finishedAt;
    saved.contract.events = []; saved.contract.runtime.activeAttemptId = saved.contract.attemptId;
    const attempt = saved.contract.runtime.attempts.at(-1); attempt.status = 'running'; delete attempt.finishedAt;
    saved = await f.store.save(saved, { expectedRevision: saved.revision }); f.setState(reason === 'executor-alive' ? 'alive' : 'unknown');
  }
  if (reason === 'input-unavailable') f.invalidate(reason);
  if (reason === 'checkpoint-invalid') {
    saved.checkpoint = { version: 1, ref: 'checkpoint', digest: 'digest', stepKey: 'step' };
    await f.store.save(saved, { expectedRevision: saved.revision });
    const open = f.definition.persistence.open; f.definition.persistence.open = async input => ({ ...await open(input), validateCheckpoint: async () => { throw Object.assign(new Error(reason), { code: reason }); } });
  }
  const next = createJobLifecycle(f.root, createRuntimeWork()), ctx = new Context();
  next.register(ctx, 'persist.v1', { ...f.definition, version: reason === 'definition-version-mismatch' ? 2 : 1 });
  t.after(async () => { await next.dispose(); await ctx.fiber.dispose(); });
  const port = next.scoped({ owner: Symbol('restored'), domain: 'persist.v1', executor: f.executor });
  const job = await port.restore('persist', {});
  assert.equal(job.actions.retry.available, false); assert.equal(job.actions.retry.reason.code, reason);
  await assert.rejects(port.recover(job.jobId), { code: reason }); assert.equal(f.starts(), 1);
  if (reason.startsWith('executor-')) assert.equal(job.status, 'running', 'unconfirmed loss cannot become interrupted');
});
test('failed durable retry admission restores the same facade in memory and on disk', async t => {
  const f = await durableFixture(t, async () => { throw new Error('first failure'); });
  const job = await f.port.submit('persist', {}), before = await f.port.wait(job.jobId);
  f.executor.start = () => { throw new Error('native admission rejected'); };
  await assert.rejects(f.port.control(job.jobId, 'retry'), /native admission rejected/);
  assert.equal(f.port.status(job.jobId).runtime.legacyId, before.runtime.legacyId);
  assert.equal((await f.store.load()).contract.runtime.legacyId, before.runtime.legacyId);
});
test('failed initial durable admission leaves an explicitly retryable logical failure without a phantom executor', async t => {
  const f = await durableFixture(t, async () => ({ refs: [] }));
  f.executor.start = () => { throw new Error('native admission rejected'); };
  await assert.rejects(f.port.submit('persist', {}), /native admission rejected/);
  const disk = await f.store.load();
  assert.equal(disk.contract.status, 'failed'); assert.equal(disk.contract.runtime.activeAttemptId, null);
  assert.equal(disk.contract.runtime.attempts.length, 0);
});
test('failed native binding persistence drains the admitted handle without producer work and retains observed identity', async t => {
  let produced = 0, refused = false;
  const f = await durableFixture(t, async () => { produced++; return { refs: [] }; }), open = f.definition.persistence.open;
  f.definition.persistence.open = async input => { const port = await open(input); return { ...port, store: { ...port.store,
    save: async (value, options) => { if (!refused && value.contract.runtime.attempts.at(-1)?.executor) { refused = true; throw Object.assign(new Error('injected binding write failure'), { code: 'EIO' }); } return port.store.save(value, options); },
  } }; };
  await assert.rejects(f.port.submit('persist', {}), /binding write failure/);
  const disk = await f.store.load(); assert.equal(produced, 0); assert.equal(f.starts(), 1);
  assert.equal(disk.contract.status, 'failed'); assert.equal(disk.contract.runtime.activeAttemptId, null);
  assert.equal(disk.contract.runtime.attempts[0].executor.handleId, 'native-1'); assert.equal(disk.contract.events.length, 1);
});

test('persisted retry capability cannot bypass recoveryMode none after restore', async t => {
  const f = await durableFixture(t, async () => { throw new Error('fixture failed'); }, { recoveryMode: 'none' });
  const initial = await f.port.submit('persist', {}); await f.port.wait(initial.jobId);
  const next = createJobLifecycle(f.root, createRuntimeWork()), ctx = new Context(); next.register(ctx, 'persist.v1', f.definition);
  t.after(async () => { await next.dispose(); await ctx.fiber.dispose(); });
  const port = next.scoped({ owner: Symbol('next'), domain: 'persist.v1', executor: f.executor });
  const job = await port.restore('persist', {});
  assert.equal(job.actions.retry.reason.code, 'recovery-unsupported');
  await assert.rejects(port.control(job.jobId, 'retry'), { code: 'recovery-unsupported' }); assert.equal(f.starts(), 1);
});


for (const failAdmission of [false, true]) test(`restored checkpoint resume opens a fresh wait after admission failure=${failAdmission}`, async t => {
  const { until } = await import('./helpers/wait.mjs');
  let releaseFirst, releaseSecond, seen = 0;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  const second = new Promise(resolve => { releaseSecond = resolve; });
  const f = await durableFixture(t, async context => {
    seen++;
    if (!context.checkpointRef) { await first; await context.saveCheckpoint({ version: 1, ref: 'saved:one', digest: 'observed-by-fixture', stepKey: 'safe' }); }
    else await second;
    return { refs: [] };
  }, { recoveryMode: 'resume-checkpoint', pauseMode: 'checkpoint' });
  let next, ctx;
  try {
    const submitted = await f.port.submit('persist', {});
    await until(() => seen === 1, 'initial durable producer');
    await f.port.control(submitted.jobId, 'pause'); releaseFirst();
    await until(() => f.port.status(submitted.jobId).status === 'paused', 'durable checkpoint pause');
    next = createJobLifecycle(f.root, createRuntimeWork()); ctx = new Context();
    next.register(ctx, 'persist.v1', f.definition);
    const port = next.scoped({ owner: Symbol('restored'), domain: 'persist.v1', executor: f.executor });
    const restored = await port.restore('persist', {});
    assert.equal(restored.status, 'paused');
    if (failAdmission) {
      const start = f.executor.start; f.executor.start = () => { throw new Error('fixture admission failure'); };
      await assert.rejects(port.control(restored.jobId, 'resume'), /fixture admission failure/);
      f.executor.start = start;
      assert.equal(port.status(restored.jobId).status, 'paused');
    }
    await port.control(restored.jobId, 'resume');
    await until(() => seen === 2, 'resumed durable producer');
    let observed = false;
    const waiting = port.wait(restored.jobId).then(value => { observed = true; return value; });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(observed, false, 'resume wait must not reuse the resolved restore observation');
    releaseSecond();
    const ended = await waiting;
    assert.equal(ended.status, 'complete');
    assert.equal(ended.runtime.legacyId, submitted.runtime.legacyId);
    assert.equal(ended.runtime.attempts.length, 2);
    assert.equal(ended.events.length, 1);
  } finally { releaseFirst(); releaseSecond(); await next?.dispose(); await ctx?.fiber.dispose(); }
});


test('public-domain observer waits for terminal bookkeeping after physical execution has drained', async t => {
  let entered, release; const noticed = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { release = resolve; });
  const f = await durableFixture(t, async () => ({ refs: [] }), { waitForDelivery: true,
    notifications: [{ channel: 'inbox', idempotent: true, deliver: async () => { entered(); await held; } }] });
  try {
    const job = await f.port.submit('persist', {}); await noticed;
    let observed = false;
    const pending = f.port.wait(job.jobId).then(value => { observed = true; return value; });
    await Promise.resolve(); await Promise.resolve();
    assert.equal(f.port.status(job.jobId).status, 'complete', 'physical outcome already durable');
    assert.equal(observed, false, 'public-domain bookkeeping is still pending');
    await f.lifecycle.cancelOwner(Symbol('unrelated owner'));
    release(); assert.equal((await pending).status, 'complete');
  } finally { release(); }
});

for (const [method, stage, end] of [
  ['restore', 'open', 'owner'], ['restore', 'load', 'owner'],
  ['restore', 'load', 'dispose'], ['restore', 'load', 'replace'], ['restore', 'load', 'request'],
  ['restore', 'validate', 'dispose'], ['restore', 'validate', 'request'],
  ['submit', 'open', 'request'], ['submit', 'load', 'request'],
]) {
  test(`${method} drops a late persistence ${stage} result after ${end} invalidates its scope`, async t => {
    const f = await durableFixture(t, async () => ({ refs: [] }));
    if (method === 'restore') {
      const job = await f.port.submit('persist', {});
      await f.port.wait(job.jobId);
    }
    const before = await f.store.load(), starts = f.starts();
    const work = createRuntimeWork(), next = createJobLifecycle(f.root, work), ctx = new Context();
    const owner = Symbol('next'), domain = 'persist.v1';
    const waiting = Promise.withResolvers(), release = Promise.withResolvers();
    const hold = async () => { waiting.resolve(); await release.promise; };
    let active = true, reads = 0;
    next.register(ctx, domain, { ...f.definition, persistence: { async open(...args) {
      const adapter = await f.definition.persistence.open(...args);
      if (stage === 'open') await hold();
      const validateInput = async input => {
        if (stage === 'validate') await hold();
        return adapter.validateInput(input);
      };
      return { ...adapter, validateInput, store: { ...adapter.store, async load() {
        reads++;
        const saved = await adapter.store.load();
        if (stage === 'load') await hold();
        return saved;
      } } };
    } } });
    const port = next.scoped({ owner, domain, executor: f.executor, assertActive() {
      if (!active) throw Object.assign(new Error('request ended'), { code: 'scope-unloaded' });
    } });
    const pending = port[method]('persist', {});
    try {
      await Promise.race([waiting.promise, pending.then(() => assert.fail('no persistence barrier'))]);
      if (end === 'owner') await next.cancelOwner(owner);
      if (end === 'dispose') await next.dispose();
      if (end === 'replace') {
        await next.cancelDomain(domain);
        next.register(ctx, domain, f.definition);
      }
      if (end === 'request') active = false;
      release.resolve();
      await assert.rejects(pending, { code: 'scope-unloaded' });
      assert.equal(reads, { open: 0, load: 1, validate: 2 }[stage]);
      assert.equal(work.jobs.size, 0);
      assert.equal(work.settled.size, 0);
      assert.equal(f.starts(), starts);
      assert.deepEqual(await f.store.load(), before);
    } finally {
      release.resolve();
      await Promise.allSettled([pending]);
      await next.dispose();
      await ctx.fiber.dispose();
    }
  });
}

test('cold restored jobs use the current authorized executor on explicit recovery', async t => {
  let runs = 0;
  const f = await durableFixture(t, async () => { if (++runs === 1) throw new Error('first attempt'); return { refs: [] }; });
  const initial = await f.port.submit('persist', {}); await f.port.wait(initial.jobId);
  const next = createJobLifecycle(f.root, createRuntimeWork()), ctx = new Context(), owner = Symbol('restored owner');
  next.register(ctx, 'persist.v1', f.definition);
  t.after(async () => { await next.dispose(); await ctx.fiber.dispose(); });
  const cold = next.scoped({ owner, domain: 'persist.v1' });
  const restored = await cold.restore('persist', {});
  const live = next.scoped({ owner, domain: 'persist.v1', executor: f.executor });
  const foreign = next.scoped({ owner: Symbol('foreign'), domain: 'persist.v1', executor: f.executor });
  await assert.rejects(foreign.recover(restored.jobId), { code: 'job-not-found' });
  await live.recover(restored.jobId);
  assert.equal((await live.wait(restored.jobId)).status, 'complete');
  assert.equal(f.starts(), 2);
});

test('restoring through another request never replaces an active producer binding', async t => {
  let entered, release, observed;
  const started = new Promise(resolve => { entered = resolve; }), held = new Promise(resolve => { release = resolve; });
  const f = await durableFixture(t, async (_context, _input, binding) => { entered(); await held; observed = binding; return { refs: [] }; });
  const original = { identity: 'admitted' };
  try {
    const job = await f.port.submit('persist', {}, {}, original); await started;
    await f.port.restore('persist', {}, { identity: 'later request' });
    release(); await f.port.wait(job.jobId);
    assert.equal(observed, original); assert.equal(f.starts(), 1);
  } finally { release(); }
});
