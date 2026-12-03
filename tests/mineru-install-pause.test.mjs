import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MINERU_INSTALL, MINERU_SPEC, createMineruInstaller, mineruLayout } from '../lib/mineru-install.js';
import { installHarness } from './helpers/mineru-install-harness.mjs';

const stageOf = id => MINERU_SPEC.stages.find(stage => stage.id === id);

function spySignal(controller = new AbortController(), { onAdd } = {}) {
  const { signal } = controller;
  const origAdd = signal.addEventListener.bind(signal);
  const origRemove = signal.removeEventListener.bind(signal);
  const stats = { addCalls: 0, removeCalls: 0, active: new Set() };
  signal.addEventListener = (type, listener, options) => {
    if (type === 'abort') {
      stats.addCalls += 1;
      stats.active.add(listener);
    }
    const res = origAdd(type, listener, options);
    if (type === 'abort') onAdd?.(stats.addCalls, listener);
    return res;
  };
  signal.removeEventListener = (type, listener, options) => {
    if (type === 'abort') {
      stats.removeCalls += 1;
      stats.active.delete(listener);
    }
    return origRemove(type, listener, options);
  };
  return { controller, signal, stats };
}

function trackTimers(targetMs) {
  const origSet = globalThis.setTimeout;
  const origClear = globalThis.clearTimeout;
  const ids = new Set();
  const counts = { scheduled: 0, cleared: 0 };
  let restored = false;
  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = origSet(fn, ms, ...args);
    if (ms === targetMs) {
      counts.scheduled += 1;
      ids.add(id);
    }
    return id;
  };
  globalThis.clearTimeout = id => {
    if (ids.delete(id)) counts.cleared += 1;
    return origClear(id);
  };
  return {
    ...counts,
    get scheduled() { return counts.scheduled; },
    get cleared() { return counts.cleared; },
    restore() {
      if (restored) return;
      restored = true;
      globalThis.setTimeout = origSet;
      globalThis.clearTimeout = origClear;
    },
  };
}

async function makeStageCtx(t, { signal, seams = {}, observe, go, prepared = {}, state = {} } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'mineru-pause-'));
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const logs = [];
  return {
    logs,
    ctx: {
      folder,
      platform: process.platform,
      signal,
      prepared,
      state: { tier: 'basic', source: { id: 'mainland' }, ...state },
      seams: {
        secureHome: async () => ({ ok: true }),
        mineruCli: () => ({ file: 'fake-mineru', prefix: [], env: {} }),
        checkPauseMs: 5,
        ...seams,
      },
      data: {},
      push: line => logs.push(line),
      observe: observe ?? (async () => ({ state: 'server-stopped' })),
      go: go ?? (async () => ({ code: 0, stdout: '', stderr: '' })),
    },
  };
}

test('check: normal poll retries clean up all AbortSignal listeners on completion', async t => {
  const { signal, stats } = spySignal();
  let attempts = 0;
  const { ctx } = await makeStageCtx(t, {
    signal,
    observe: async () => {
      attempts += 1;
      return attempts < 3 ? { state: 'server-stopped' } : { state: 'ready', tier: 'basic', version: '4.0.12' };
    },
  });
  await stageOf('check').run(ctx);
  assert.equal(attempts, 3);
  assert.equal(ctx.state.mineruVersion, '4.0.12');
  assert.equal(stats.addCalls, 2);
  assert.equal(stats.removeCalls, stats.addCalls, 'no leaked abort listeners across poll retries');
  assert.equal(stats.active.size, 0);
});

test('check: pre-aborted AbortController (custom reason and default abort) rejects immediately with 0 attempts and 0 timers', async t => {
  const customReason = new Error('user-cancelled-check');
  for (const [label, setup] of [
    ['custom reason', controller => controller.abort(customReason)],
    ['default abort()', controller => controller.abort()],
  ]) {
    const { controller, signal, stats } = spySignal();
    setup(controller);
    const timers = trackTimers(20);
    try {
      let attempts = 0;
      const { ctx } = await makeStageCtx(t, {
        signal,
        seams: { checkPauseMs: 20 },
        observe: async () => {
          attempts += 1;
          return { state: 'server-stopped' };
        },
      });
      let caught = null;
      await assert.rejects(stageOf('check').run(ctx), err => { caught = err; return true; });
      assert.equal(caught, signal.reason, `${label}: rejects with signal.reason, not check-failed`);
      assert.equal(attempts, 0, `${label}: zero poll attempts when pre-aborted`);
      assert.equal(timers.scheduled, 0, `${label}: no sleep timer scheduled`);
      assert.equal(stats.addCalls, 0, `${label}: no abort listener attached`);
      assert.equal(stats.removeCalls, 0);
    } finally {
      timers.restore();
    }
  }
});

test('check: mid-flight abort during an attempt before pause stops immediately without sleeping or misreporting check-failed', async t => {
  const reason = new Error('aborted-during-detect');
  const { controller, signal, stats } = spySignal();
  const timers = trackTimers(20);
  try {
    let attempts = 0;
    const { ctx } = await makeStageCtx(t, {
      signal,
      seams: { checkPauseMs: 20 },
      observe: async () => {
        attempts += 1;
        controller.abort(reason);
        return { state: 'server-stopped' };
      },
    });
    let caught = null;
    await assert.rejects(stageOf('check').run(ctx), err => { caught = err; return true; });
    assert.equal(caught, reason);
    assert.equal(attempts, 1);
    assert.equal(timers.scheduled, 0, 'no pause timer scheduled after attempt aborted');
    assert.equal(stats.addCalls, 0);
    assert.equal(stats.removeCalls, 0);
  } finally {
    timers.restore();
  }
});

test('check: mid-pause abort clears timer, removes listener, and rejects immediately without extra poll attempts', async t => {
  const reason = new Error('aborted-mid-pause');
  let controller;
  const timers = trackTimers(60_000);
  try {
    const spied = spySignal(undefined, {
      onAdd() {
        queueMicrotask(() => controller.abort(reason));
      },
    });
    controller = spied.controller;
    let attempts = 0;
    const { ctx } = await makeStageCtx(t, {
      signal: spied.signal,
      seams: { checkPauseMs: 60_000 },
      observe: async () => {
        attempts += 1;
        return { state: 'server-stopped' };
      },
    });
    let caught = null;
    await assert.rejects(stageOf('check').run(ctx), err => { caught = err; return true; });
    assert.equal(caught, reason);
    assert.equal(attempts, 1, 'no second poll attempt after mid-pause abort');
    assert.equal(timers.scheduled, 1);
    assert.equal(timers.cleared, 1, 'pending pause timer cleared on abort');
    assert.equal(spied.stats.addCalls, 1);
    assert.equal(spied.stats.removeCalls, 1, 'zero leaked listeners after mid-pause abort');
    assert.equal(spied.stats.active.size, 0);
  } finally {
    timers.restore();
  }
});

test('check: non-abort failures across all attempts preserve exact check-failed behavior and clean listeners', async t => {
  const { signal, stats } = spySignal();
  let attempts = 0;
  const { ctx } = await makeStageCtx(t, {
    signal,
    observe: async () => {
      attempts += 1;
      if (attempts === 2) throw new Error('transient probe error');
      return { state: 'server-stopped' };
    },
  });
  await assert.rejects(
    stageOf('check').run(ctx),
    err => err?.code === 'check-failed',
  );
  assert.equal(attempts, MINERU_INSTALL.checkTries);
  assert.equal(stats.addCalls, MINERU_INSTALL.checkTries - 1);
  assert.equal(stats.removeCalls, stats.addCalls);
  assert.equal(stats.active.size, 0);
});

test('enable (waitUntilStarted & LOCK_BUSY retry): normal poll cleans listeners, mid-pause abort clears timer and rejects', async t => {
  {
    const { signal, stats } = spySignal();
    let statusPolls = 0;
    let sinceStart = 0;
    const { ctx } = await makeStageCtx(t, {
      signal,
      seams: { checkPauseMs: 5, startPollTries: 5 },
      go: async (_stage, _cli, argv) => {
        if (argv.join(' ') === 'server start') { sinceStart = 0; return { code: 0, stdout: 'Server is still starting (PID 1234)', stderr: '' }; }
        if (argv.join(' ') === 'server status') {
          statusPolls += 1;
          sinceStart += 1;
          return sinceStart < 3
            ? { code: 0, stdout: 'Server is still starting (PID 1234)', stderr: '' }
            : { code: 0, stdout: 'Server running (PID 1234)', stderr: '' };
        }
        return { code: 0, stdout: '', stderr: '' };
      },
    });
    await stageOf('enable').run(ctx);
    assert.equal(statusPolls, 6, 'two startEnableServer calls each wait until ready');
    assert.equal(stats.addCalls, 6);
    assert.equal(stats.removeCalls, stats.addCalls);
    assert.equal(stats.active.size, 0);
  }

  {
    const reason = new Error('aborted-wait-until-started');
    let controller;
    const timers = trackTimers(60_000);
    try {
      const spied = spySignal(undefined, {
        onAdd() { queueMicrotask(() => controller.abort(reason)); },
      });
      controller = spied.controller;
      let statusPolls = 0;
      const { ctx } = await makeStageCtx(t, {
        signal: spied.signal,
        seams: { checkPauseMs: 60_000, startPollTries: 5 },
        go: async (_stage, _cli, argv) => {
          if (argv.join(' ') === 'server start') return { code: 0, stdout: 'Server is still starting (PID 1234)', stderr: '' };
          if (argv.join(' ') === 'server status') { statusPolls += 1; }
          return { code: 0, stdout: '', stderr: '' };
        },
      });
      let caught = null;
      await assert.rejects(stageOf('enable').run(ctx), err => { caught = err; return true; });
      assert.equal(caught, reason);
      assert.equal(statusPolls, 0, 'aborted before server status poll ran');
      assert.equal(timers.scheduled, 1);
      assert.equal(timers.cleared, 1);
      assert.equal(spied.stats.addCalls, 1);
      assert.equal(spied.stats.removeCalls, 1);
      assert.equal(spied.stats.active.size, 0);
    } finally {
      timers.restore();
    }
  }

  {
    const reason = new Error('aborted-lock-busy');
    let controller;
    const timers = trackTimers(60_000);
    try {
      const spied = spySignal(undefined, {
        onAdd() { queueMicrotask(() => controller.abort(reason)); },
      });
      controller = spied.controller;
      let starts = 0;
      const { ctx } = await makeStageCtx(t, {
        signal: spied.signal,
        seams: { checkPauseMs: 60_000 },
        go: async (_stage, _cli, argv) => {
          if (argv.join(' ') === 'server start') {
            starts += 1;
            return { code: 1, stdout: '', stderr: 'doclib.home.lock being used by another process' };
          }
          return { code: 0, stdout: '', stderr: '' };
        },
      });
      let caught = null;
      await assert.rejects(stageOf('enable').run(ctx), err => { caught = err; return true; });
      assert.equal(caught, reason);
      assert.equal(starts, 1, 'no second start attempt after mid-pause abort');
      assert.equal(timers.scheduled, 1);
      assert.equal(timers.cleared, 1);
      assert.equal(spied.stats.addCalls, 1);
      assert.equal(spied.stats.removeCalls, 1);
      assert.equal(spied.stats.active.size, 0);
    } finally {
      timers.restore();
    }
  }
});

test('stopOthers, isDone, and models.run previous-verify do not swallow AbortSignal rejections', async t => {
  const stopReason = new Error('aborted-stop-others');
  const { controller: c1, signal: s1 } = spySignal();
  const { ctx: stopCtx } = await makeStageCtx(t, {
    signal: s1,
    prepared: { previous: '/tmp/prev-mineru', stopExternal: true },
    go: async () => {
      c1.abort(stopReason);
      throw stopReason;
    },
  });
  let stopCaught = null;
  await assert.rejects(stageOf('enable').run(stopCtx), err => { stopCaught = err; return true; });
  assert.equal(stopCaught, stopReason);

  for (const stageId of ['tools', 'python', 'models']) {
    const isDoneReason = new Error(`aborted-isDone-${stageId}`);
    const { controller, signal } = spySignal();
    const { ctx } = await makeStageCtx(t, {
      signal,
      go: async () => {
        controller.abort(isDoneReason);
        throw isDoneReason;
      },
    });
    const layout = mineruLayout(ctx.folder, ctx.platform);
    await mkdir(layout.tools, { recursive: true });
    await mkdir(layout.bin, { recursive: true });
    await writeFile(layout.uv, 'uv');
    await writeFile(layout.venvPython, 'py');
    await writeFile(layout.kit, 'kit');

    let caught = null;
    await assert.rejects(stageOf(stageId).isDone(ctx), err => { caught = err; return true; });
    assert.equal(caught, isDoneReason, `${stageId}.isDone propagates abort instead of returning false`);
  }

  const prevFolder = await mkdtemp(join(tmpdir(), 'mineru-prev-models-'));
  t.after(() => rm(prevFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  await mkdir(mineruLayout(prevFolder, process.platform).models, { recursive: true });
  const modelsReason = new Error('aborted-models-prev-verify');
  const { controller: cm, signal: sm } = spySignal();
  const calls = [];
  const { ctx: modelsCtx } = await makeStageCtx(t, {
    signal: sm,
    prepared: { previous: prevFolder },
    seams: { kitCli: () => ({ file: 'fake-kit', prefix: [], env: {} }) },
    go: async (_stage, _cli, argv) => {
      calls.push(argv.join(' '));
      cm.abort(modelsReason);
      throw modelsReason;
    },
  });
  let modelsCaught = null;
  await assert.rejects(stageOf('models').run(modelsCtx), err => { modelsCaught = err; return true; });
  assert.equal(modelsCaught, modelsReason);
  assert.deepEqual(calls, ['models verify --tier basic'], 'does not fall through to download after abort');
});

test('check and enable handle undefined ctx.signal cleanly', async t => {
  let checkAttempts = 0;
  const { ctx: checkOk } = await makeStageCtx(t, {
    signal: undefined,
    observe: async () => (++checkAttempts < 2 ? { state: 'server-stopped' } : { state: 'ready', tier: 'basic', version: '4.0.12' }),
  });
  await stageOf('check').run(checkOk);
  assert.equal(checkAttempts, 2);

  const { ctx: checkFail } = await makeStageCtx(t, {
    signal: undefined,
    observe: async () => { throw new Error('probe error without signal'); },
  });
  await assert.rejects(stageOf('check').run(checkFail), err => err?.code === 'check-failed');

  let sinceStart = 0;
  const { ctx: enableOk } = await makeStageCtx(t, {
    signal: undefined,
    seams: { checkPauseMs: 5, startPollTries: 3 },
    go: async (_stage, _cli, argv) => {
      if (argv.join(' ') === 'server start') { sinceStart = 0; return { code: 0, stdout: 'Server is still starting (PID 1234)', stderr: '' }; }
      if (argv.join(' ') === 'server status') {
        sinceStart += 1;
        return sinceStart < 2
          ? { code: 0, stdout: 'Server is still starting (PID 1234)', stderr: '' }
          : { code: 0, stdout: 'Server running (PID 1234)', stderr: '' };
      }
      return { code: 0, stdout: '', stderr: '' };
    },
  });
  await stageOf('enable').run(enableOk);
  assert.equal(sinceStart, 2);
});

test('createMineruInstaller: cancelling while check stage pauses settles immediately as cancelled', async t => {
  const h = await installHarness(t, {
    mineru: { unhealthy: true, persistUnhealthy: true },
    extra: { checkPauseMs: 60_000 },
  });
  const installer = createMineruInstaller(h.seams);
  await installer.start({ confirm: true, location: h.location });
  for (let i = 0; i < 4000; i++) {
    const view = await installer.status();
    if (view.stage === 'check' && view.log.some(line => line.includes('mineru server status:'))) break;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.equal((await installer.status()).stage, 'check');
  await installer.cancel();
  await installer.idle();
  const ended = await installer.status();
  assert.equal(ended.status, 'cancelled');
  assert.equal(ended.error.code, 'cancelled');
  assert.equal(ended.log.filter(line => line.includes('mineru server status:')).length, 1);
});
