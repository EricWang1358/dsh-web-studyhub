import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { validateRuntimeContract } from '../lib/jobs/contract.js';
import { createJobLifecycle } from '../lib/jobs/lifecycle.js';
import { createRuntimeWork } from '../lib/runtime/work.js';
import { createManifestJobStore } from '../lib/jobs/store.js';
import { until } from './helpers/wait.mjs';

async function raceTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise.then(() => 'resolved'),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function createQueuedDurableHarness(t, { failCode = 'EIO' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'rt-cancel-pause-race-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 }));
  const manifestPath = join(root, 'manifest.json');
  await writeFile(manifestPath, '{}', 'utf8');
  const diskStore = createManifestJobStore(manifestPath);
  const store = {
    load: () => diskStore.load(),
    save: async (value, options) => {
      if (value?.contract?.status === 'cancelled') {
        throw Object.assign(new Error('simulated terminal cancel persist failure'), { code: failCode });
      }
      return diskStore.save(value, options);
    },
  };
  let starts = 0;
  // Native dsh-jobs executor that keeps the job queued (never calls run(), isEntered() === false).
  const executor = {
    assertAvailable() {},
    witness: () => ({ pid: process.pid, host: 'test', instance: 'queued-race' }),
    inspect: () => ({ state: 'lost', reason: 'test' }),
    start() {
      const id = `queued-native-${++starts}`;
      return {
        id,
        service: 'dsh-jobs',
        ownerAgentId: 'test-owner',
        isEntered: () => false,
        stop() {},
        append() {},
      };
    },
  };
  const ctx = new Context();
  const work = createRuntimeWork();
  const lifecycle = createJobLifecycle(root, work);
  const definition = {
    kind: 'queued-durable',
    version: 1,
    capabilities: { retry: true, recoveryMode: 'retry-from-start', pauseMode: 'unsupported' },
    persistence: {
      open: async input => ({
        store,
        inputRef: { id: 'item-1', hash: 'sha-1', size: 16 },
        input,
        notifications: [],
        waitForDelivery: false,
        validateInput: async () => {},
        validateCheckpoint: async () => {},
        reconcileCommit: async () => null,
      }),
    },
    run: async () => ({ refs: [], completeness: null }),
  };
  lifecycle.register(ctx, 'race.v1', definition);
  const owner = Symbol('owner');
  const port = lifecycle.scoped({ owner, domain: 'race.v1', executor });
  t.after(async () => {
    await raceTimeout(lifecycle.dispose(), 1500, 'cleanup dispose');
    await ctx.fiber.dispose();
  });
  return { lifecycle, port, owner };
}

function createPauseHarness(t, { pauseMode = 'checkpoint', admit, run }) {
  const ctx = new Context();
  const work = createRuntimeWork();
  const lifecycle = createJobLifecycle(tmpdir(), work);
  let starts = 0;
  const executor = {
    assertAvailable() {},
    witness: () => ({ pid: process.pid, host: 'test', instance: 'pause-race' }),
    inspect: () => ({ state: 'lost', reason: 'test' }),
    start({ run: runNative, cancel }) {
      const id = `pause-native-${++starts}`;
      void runNative();
      return { id, service: 'dsh-jobs', ownerAgentId: 'test-owner', stop: cancel, append() {} };
    },
  };
  lifecycle.register(ctx, 'pause.v1', {
    kind: 'pause-job',
    version: 1,
    capabilities: { retry: true, pauseMode },
    admit,
    run,
  });
  const owner = Symbol('owner');
  const port = lifecycle.scoped({ owner, domain: 'pause.v1', executor });
  t.after(async () => {
    await lifecycle.dispose();
    await ctx.fiber.dispose();
  });
  return { lifecycle, port, owner };
}

test('cancelBeforeStart resolves cleanly without deadlock when durable terminal save rejects (cancelOwner, dispose, control)', async t => {
  for (const mode of ['cancelOwner', 'dispose', 'control']) {
    const { lifecycle, port, owner } = await createQueuedDurableHarness(t, { failCode: 'EIO' });
    const submitted = await port.submit('queued-durable', { item: mode });
    assert.equal(submitted.status, 'queued');

    if (mode === 'control') {
      const controlled = await port.control(submitted.jobId, 'cancel');
      assert.equal(controlled.status, 'cancelled');
      const waited = await raceTimeout(port.wait(submitted.jobId), 1500, 'control wait');
      assert.equal(waited, 'resolved');
    } else {
      const action = mode === 'cancelOwner' ? lifecycle.cancelOwner(owner) : lifecycle.dispose();
      const outcome = await raceTimeout(action, 1500, mode);
      assert.equal(outcome, 'resolved');
    }

    const finalView = port.status(submitted.jobId);
    validateRuntimeContract(finalView);
    assert.equal(finalView.status, 'cancelled');
    assert.equal(finalView.runtime.activeAttemptId, null);
    assert.equal(finalView.detail.durabilityError, 'EIO');

    const listed = port.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].status, 'cancelled');
    assert.equal(listed[0].detail.durabilityError, 'EIO');

    const diag = lifecycle.diagnostics();
    assert.equal(diag.activeJobs, 0);
    assert.equal(diag.activeTimers, 0);
    assert.equal(diag.settledWaiters, 0);
  }
});

test('runAttempt preserves pausing state when checkpoint pause is requested before admit resolves', async t => {
  const admitEntered = Promise.withResolvers();
  const releaseAdmit = Promise.withResolvers();
  t.after(() => releaseAdmit.resolve());

  let observedInRun = null;
  let portRef = null;
  let jobId = null;

  const { port } = createPauseHarness(t, {
    pauseMode: 'checkpoint',
    admit: async () => {
      admitEntered.resolve();
      await releaseAdmit.promise;
    },
    run: async context => {
      const snap = portRef.status(jobId);
      observedInRun = {
        status: snap.status,
        stage: snap.stage.code,
        attemptStatus: snap.runtime.attempts.at(-1)?.status,
        pauseAvailable: snap.actions.pause.available,
      };
      context.checkpoint('cp-1');
      return { refs: [], completeness: null };
    },
  });
  portRef = port;

  const submitted = await port.submit('pause-job', { step: 1 });
  jobId = submitted.jobId;
  await admitEntered.promise;

  const pausedControl = await port.control(jobId, 'pause');
  assert.equal(pausedControl.status, 'pausing');
  releaseAdmit.resolve();

  const settled = await until(() => {
    const snap = port.status(jobId);
    return snap.status === 'paused' ? snap : null;
  }, 'checkpoint job to pause', { timeoutMs: 2000 });

  assert.deepEqual(observedInRun, {
    status: 'pausing',
    stage: 'pausing',
    attemptStatus: 'pausing',
    pauseAvailable: false,
  });
  assert.equal(settled.status, 'paused');
  assert.equal(settled.runtime.attempts.at(-1)?.endReason, 'checkpoint-pause');
  assert.equal(settled.runtime.attempts.at(-1)?.checkpointRef, 'cp-1');
});

test('runAttempt honors queued-only pause requested during admit without invoking run and releases admission lease', async t => {
  const admitEntered = Promise.withResolvers();
  const releaseAdmit = Promise.withResolvers();
  t.after(() => releaseAdmit.resolve());

  let runInvoked = false;
  let leaseFinished = 0;

  const { port } = createPauseHarness(t, {
    pauseMode: 'queued-only',
    admit: async () => {
      admitEntered.resolve();
      await releaseAdmit.promise;
      return { finish: () => { leaseFinished++; } };
    },
    run: async () => {
      runInvoked = true;
      return { refs: [], completeness: null };
    },
  });

  const submitted = await port.submit('pause-job', { step: 1 });
  await admitEntered.promise;

  const pausedControl = await port.control(submitted.jobId, 'pause');
  assert.equal(pausedControl.status, 'pausing');
  releaseAdmit.resolve();

  const settled = await until(() => {
    const snap = port.status(submitted.jobId);
    return snap.status === 'paused' ? snap : null;
  }, 'queued-only job to pause', { timeoutMs: 2000 });

  assert.equal(settled.status, 'paused');
  assert.equal(runInvoked, false);
  assert.equal(leaseFinished, 1);
});

test('runAttempt transitions normally to running with pause available when pause was not requested', async t => {
  let observedInRun = null;
  let portRef = null;
  let jobId = null;

  const { port } = createPauseHarness(t, {
    pauseMode: 'checkpoint',
    admit: async () => {},
    run: async context => {
      const snap = portRef.status(jobId);
      observedInRun = {
        status: snap.status,
        stage: snap.stage.code,
        attemptStatus: snap.runtime.attempts.at(-1)?.status,
        pauseAvailable: snap.actions.pause.available,
      };
      assert.equal(context.checkpoint('cp-1'), false);
      return { refs: [], completeness: null };
    },
  });
  portRef = port;

  const submitted = await port.submit('pause-job', { step: 1 });
  jobId = submitted.jobId;

  const settled = await port.wait(jobId);
  assert.deepEqual(observedInRun, {
    status: 'running',
    stage: 'running',
    attemptStatus: 'running',
    pauseAvailable: true,
  });
  assert.equal(settled.status, 'complete');
});
