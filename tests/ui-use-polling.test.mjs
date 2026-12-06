import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

// #125: one polling loop that stays quiet in a hidden tab, comes back at once when the tab does, and backs off when
// nothing changes. The loop is a plain object driven by fake timers; the hook only wires it to a component.
const m = await loadUi(`export * from './ui/use-polling.js'; export { POLL_FAST_MS, FAILURE_BACKOFF_MAX_MS, pollDelay, backoffDelay } from './ui/poll-schedule.js';`);

function fakeEnv({ hidden = false, offline = false, withNetwork = false } = {}) {
  const timers = new Map();
  let next = 1, visListener = null, netListener = null;
  const env = {
    hidden: () => env.isHidden,
    isHidden: hidden,
    isOffline: offline,
    onVisibility: callback => { visListener = callback; return () => { visListener = null; }; },
    ...(withNetwork ? {
      offline: () => env.isOffline,
      onNetwork: callback => { netListener = callback; return () => { netListener = null; }; },
    } : {}),
    setTimer: (callback, ms) => { const id = next++; timers.set(id, { callback, ms }); return id; },
    clearTimer: id => timers.delete(id),
    timers,
    pending: () => [...timers.values()],
    async fire() { const [id, timer] = [...timers.entries()][0]; timers.delete(id); await timer.callback(); await Promise.resolve(); },
    async setHidden(value) { env.isHidden = value; visListener?.(); await Promise.resolve(); },
    async setOffline(value) { env.isOffline = value; netListener?.(value ? 'offline' : 'online'); await Promise.resolve(); },
    async emitNetwork(kind) { netListener?.(kind); await Promise.resolve(); },
    listening: () => !!visListener,
    listeningNetwork: () => !!netListener,
  };
  return env;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

test('a visible poller calls on every interval and one call at a time', async () => {
  const env = fakeEnv(), calls = [];
  const poller = m.createPoller({ run: () => { calls.push(1); return Promise.resolve(); }, intervalMs: 1500, env });
  poller.start();
  assert.equal(calls.length, 0, 'no immediate call unless asked for');
  assert.equal(env.pending()[0].ms, 1500);
  await env.fire(); await settle();
  assert.equal(calls.length, 1);
  assert.equal(env.pending().length, 1, 'the next call is scheduled after the last one finished');
  await env.fire(); await settle();
  assert.equal(calls.length, 2);
  poller.stop();
  assert.equal(env.pending().length, 0);
  assert.equal(env.listening(), false);
});

test('immediate: true asks once on start, schedules the next interval, and cleans up on stop', async () => {
  const env = fakeEnv(), calls = [];
  const poller = m.createPoller({
    run: (...args) => { calls.push(args); return Promise.resolve({ unchanged: false }); },
    intervalMs: 1000,
    immediate: true,
    env,
  });
  poller.start();
  assert.equal(env.listening(), true, 'visibility listener is attached on start');
  assert.equal(env.pending().length, 0, 'immediate call runs before scheduling the interval timer');
  await settle();
  assert.deepEqual(calls, [[]], 'immediate call runs once with no arguments');
  assert.equal(env.pending().length, 1, 'next interval timer is scheduled after the immediate call settles');
  assert.equal(env.pending()[0].ms, 1000);
  poller.stop();
  assert.equal(env.pending().length, 0, 'stop clears pending timers');
  assert.equal(env.listening(), false, 'stop detaches the visibility listener');
});

test('no call is made while the page is hidden', async () => {
  const env = fakeEnv({ hidden: true }), calls = [];
  const poller = m.createPoller({ run: () => calls.push(1), intervalMs: 1000, immediate: true, env });
  poller.start();
  await settle();
  assert.equal(calls.length, 0, 'not even the immediate one');
  assert.equal(env.pending().length, 0, 'and no timer is left running');
});

test('hiding stops the timer; becoming visible catches up at once and resumes the rhythm', async () => {
  const env = fakeEnv(), calls = [];
  const poller = m.createPoller({ run: () => calls.push(1), intervalMs: 3000, env });
  poller.start();
  await env.setHidden(true);
  assert.equal(env.pending().length, 0);
  await env.setHidden(false); await settle();
  assert.equal(calls.length, 1, 'catch-up call');
  assert.equal(env.pending()[0].ms, 3000, 'the rhythm resumes');
});

test('a timer that fires after the page was hidden does not call', async () => {
  const env = fakeEnv(), calls = [];
  m.createPoller({ run: () => calls.push(1), intervalMs: 1000, env }).start();
  const [stale] = env.pending();
  env.isHidden = true;
  await stale.callback(); await settle();
  assert.equal(calls.length, 0);
  assert.equal(env.pending().filter(timer => timer !== stale).length, 0, 'and nothing new is scheduled');
});

test('pauseWhenHidden: false keeps polling in a hidden tab', async () => {
  const env = fakeEnv({ hidden: true }), calls = [];
  m.createPoller({ run: () => calls.push(1), intervalMs: 1000, pauseWhenHidden: false, env }).start();
  await env.fire(); await settle();
  assert.equal(calls.length, 1);
  assert.equal(env.listening(), false, 'no visibility listener is needed');
});

test('a failing call does not stop the loop and is reported', async () => {
  const env = fakeEnv(), failures = [];
  const poller = m.createPoller({ run: () => { throw new Error('host busy'); }, onError: error => failures.push(error.message), intervalMs: 500, env });
  poller.start();
  await env.fire(); await settle();
  assert.deepEqual(failures, ['host busy']);
  assert.equal(env.pending().length, 1);
});

test('backoff stretches the delay while answers stay unchanged and snaps back on a change', async () => {
  const env = fakeEnv();
  let answer = { unchanged: true };
  const poller = m.createPoller({ run: () => answer, intervalMs: m.POLL_FAST_MS, backoff: m.backoffDelay, env });
  poller.start();
  for (let i = 0; i < 12; i += 1) { await env.fire(); await settle(); }
  assert.equal(env.pending()[0].ms, 5000, '12 unchanged answers: 2x');
  for (let i = 0; i < 36; i += 1) { await env.fire(); await settle(); }
  assert.equal(env.pending()[0].ms, 10000, '48 unchanged answers: 4x');
  answer = { unchanged: false };
  await env.fire(); await settle();
  assert.equal(env.pending()[0].ms, m.POLL_FAST_MS);
  answer = { unchanged: true, running: true };
  await env.fire(); await settle();
  assert.equal(env.pending()[0].ms, m.POLL_FAST_MS, 'a running job keeps the quick rhythm');
});

test('backoffDelay scales the poll-schedule table to any base interval', () => {
  assert.equal(m.backoffDelay(m.POLL_FAST_MS, { unchanged: 0 }), m.POLL_FAST_MS);
  for (const unchanged of [0, 11, 12, 47, 48, 200]) assert.equal(m.backoffDelay(m.POLL_FAST_MS, { unchanged }), m.pollDelay({ unchanged }));
  assert.equal(m.backoffDelay(1000, { unchanged: 48 }), 4000);
  assert.equal(m.backoffDelay(1000, { unchanged: 48, running: true }), 1000);
});

test('refresh asks now without waiting for the timer and restarts the wait', async () => {
  const env = fakeEnv(), calls = [];
  const poller = m.createPoller({ run: () => calls.push(1), intervalMs: 2000, env });
  poller.start();
  await poller.refresh(); await settle();
  assert.equal(calls.length, 1);
  assert.equal(env.pending().length, 1);
});

test('the hook renders without starting anything on the server', () => {
  const Probe = () => { m.usePolling(() => { throw new Error('must not run'); }, { intervalMs: 1000, immediate: true }); return React.createElement('i', null, 'ok'); };
  assert.match(renderToStaticMarkup(React.createElement(Probe)), /ok/);
});

test('restart() forgets the unchanged streak and waits the base interval again, without asking now', async () => {
  const env = fakeEnv(), calls = [];
  const poller = m.createPoller({ run: () => { calls.push(1); return { unchanged: true }; }, intervalMs: 4000, env,
    backoff: (base, { unchanged }) => base * (unchanged + 1) });
  poller.start();
  for (let n = 0; n < 3; n++) { await env.fire(); await settle(); }
  assert.equal(env.pending()[0].ms, 16000, 'three unchanged answers: slowed down');
  poller.restart();
  assert.equal(calls.length, 3, 'no extra request');
  assert.equal(env.pending().length, 1);
  assert.equal(env.pending()[0].ms, 4000, 'back to the base interval (the practice page: a new question)');
  poller.stop();
});

test('consecutive thrown failures back off exponentially up to FAILURE_BACKOFF_MAX_MS and reset on first success', async () => {
  const env = fakeEnv(), errors = [];
  let shouldFail = true;
  const poller = m.createPoller({
    run: () => { if (shouldFail) throw new Error('network down'); return { unchanged: false }; },
    onError: error => errors.push(error.message),
    intervalMs: m.POLL_FAST_MS,
    env,
  });
  poller.start();
  const delays = [];
  for (let i = 0; i < 6; i += 1) {
    await env.fire(); await settle();
    delays.push(env.pending()[0].ms);
  }
  assert.deepEqual(delays, [2500, 5000, 10000, 20000, m.FAILURE_BACKOFF_MAX_MS, m.FAILURE_BACKOFF_MAX_MS]);
  assert.equal(errors.length, 6);

  shouldFail = false;
  await env.fire(); await settle();
  assert.equal(env.pending()[0].ms, m.POLL_FAST_MS, 'first success resets failure backoff immediately');
  poller.stop();
});

test('reported { failed: true, running: true } backs off with backoffDelay and restart() clears failure streak', async () => {
  const env = fakeEnv();
  const poller = m.createPoller({
    run: () => ({ unchanged: false, running: true, failed: true }),
    intervalMs: m.POLL_FAST_MS,
    backoff: m.backoffDelay,
    env,
  });
  poller.start();
  const delays = [];
  for (let i = 0; i < 4; i += 1) {
    await env.fire(); await settle();
    delays.push(env.pending()[0].ms);
  }
  assert.deepEqual(delays, [2500, 5000, 10000, 20000], 'running: true does not pin a failing poll to the fastest interval');
  poller.restart();
  assert.equal(env.pending()[0].ms, m.POLL_FAST_MS, 'restart() resets failure backoff back to the base interval');
  poller.stop();
});

test('offline pauses polling and coming online catches up immediately and clears failure backoff', async () => {
  const env = fakeEnv({ offline: true, withNetwork: true });
  let calls = 0;
  let shouldFail = false;
  const poller = m.createPoller({
    run: () => { calls += 1; if (shouldFail) throw new Error('boom'); return { unchanged: false }; },
    intervalMs: m.POLL_FAST_MS,
    immediate: true,
    env,
  });
  poller.start();
  await settle();
  assert.equal(calls, 0, 'starting offline skips even immediate calls');
  assert.equal(env.pending().length, 0, 'no timer scheduled while offline');
  assert.equal(env.listeningNetwork(), true, 'network listener attached on start');

  await env.setOffline(false); await settle();
  assert.equal(calls, 1, 'coming online triggers an immediate catch-up tick');
  assert.equal(env.pending()[0].ms, m.POLL_FAST_MS);

  // Back off after 3 failures, then recover immediately on online event without waiting out 10s timer.
  shouldFail = true;
  for (let i = 0; i < 3; i += 1) { await env.fire(); await settle(); }
  assert.equal(env.pending()[0].ms, 10000, '3 consecutive failures backed off to 10s');

  shouldFail = false;
  const beforeOnline = calls;
  await env.emitNetwork('online'); await settle();
  assert.equal(calls, beforeOnline + 1, 'online event cancels backoff timer and catches up immediately');
  assert.equal(env.pending()[0].ms, m.POLL_FAST_MS, 'cadence resets after recovery');

  // Going offline mid-loop clears pending timer and stops further ticks.
  await env.setOffline(true); await settle();
  assert.equal(env.pending().length, 0, 'going offline clears the scheduled timer');
  poller.refresh(); await settle();
  assert.equal(calls, beforeOnline + 1, 'refresh() stays silent while offline');

  poller.stop();
  assert.equal(env.listening(), false, 'stop removes visibility listener');
  assert.equal(env.listeningNetwork(), false, 'stop removes network listener');
});

test('online interacts safely with hidden tabs and in-flight calls without overlapping or leaking', async () => {
  const env = fakeEnv({ hidden: true, offline: true, withNetwork: true });
  let calls = 0;
  let resolveInFlight = null;
  const errors = [];
  const poller = m.createPoller({
    run: () => {
      calls += 1;
      if (calls === 1) return new Promise((resolve) => { resolveInFlight = resolve; });
      return Promise.resolve({ unchanged: false });
    },
    onError: error => errors.push(error),
    intervalMs: 2000,
    env,
  });
  poller.start();
  await settle();
  assert.equal(calls, 0);

  // Becoming visible while still offline must NOT fire.
  await env.setHidden(false); await settle();
  assert.equal(calls, 0, 'visible + offline stays paused');
  assert.equal(env.pending().length, 0);

  // Hide again, then come online while hidden: still must NOT fire.
  await env.setHidden(true); await settle();
  await env.setOffline(false); await settle();
  assert.equal(calls, 0, 'online while hidden stays silent');
  assert.equal(env.pending().length, 0);

  // Becoming visible now catches up once (in flight).
  await env.setHidden(false); await settle();
  assert.equal(calls, 1, 'visible after online starts one catch-up call');

  // Going offline then back online while call #1 is in flight queues one 0ms follow-up without overlapping.
  await env.setOffline(true); await settle();
  await env.setOffline(false); await settle();
  assert.equal(calls, 1, 'online does not overlap an in-flight call');
  resolveInFlight({ unchanged: false }); await settle();
  assert.equal(env.pending().length, 1);
  assert.equal(env.pending()[0].ms, 0, 'coalesced online wake schedules immediate follow-up');
  await env.fire(); await settle();
  assert.equal(calls, 2);

  // Late rejection after stop() must not report error or schedule a new timer.
  let rejectStale = null;
  const env2 = fakeEnv({ withNetwork: true });
  const staleErrors = [];
  const p2 = m.createPoller({
    run: () => new Promise((_, reject) => { rejectStale = reject; }),
    onError: error => staleErrors.push(error),
    intervalMs: 1000,
    immediate: true,
    env: env2,
  });
  p2.start();
  p2.stop();
  rejectStale(new Error('late'));
  await settle();
  assert.deepEqual(staleErrors, [], 'stopped poller suppresses late in-flight errors');
  assert.equal(env2.pending().length, 0, 'stopped poller schedules nothing after late rejection');
  assert.equal(env2.listening(), false);
  assert.equal(env2.listeningNetwork(), false);

  poller.stop();
});

test('pauseWhenOffline: false attaches no network listener and keeps polling while offline', async () => {
  const env = fakeEnv({ offline: true, withNetwork: true });
  let calls = 0;
  const poller = m.createPoller({
    run: () => { calls += 1; },
    intervalMs: 1000,
    pauseWhenOffline: false,
    env,
  });
  poller.start();
  assert.equal(env.listeningNetwork(), false, 'no network listener when pauseWhenOffline is false');
  await env.fire(); await settle();
  assert.equal(calls, 1);
  poller.stop();
});

test('isLocalOrigin and browserEnv never pause local desktop/loopback pollers when navigator.onLine is false, while remote origins pause and recover on online', async () => {
  // Pure helper assertions across local vs remote origins.
  assert.equal(m.isLocalOrigin({ __TAURI_INTERNALS__: { invoke() {} }, location: { protocol: 'https:', hostname: 'study.example.com' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'tauri:', hostname: 'localhost' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: 'tauri.localhost' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'file:', hostname: '' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: '127.0.0.1' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: '127.0.1.5' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: 'localhost' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: '[::1]' } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: new URL('http://[::ffff:127.0.0.1]:3000').hostname } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: new URL('http://[::ffff:127.255.255.254]:3000').hostname } }), true);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: new URL('http://[::ffff:126.255.255.255]:3000').hostname } }), false);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: new URL('http://[::ffff:128.0.0.1]:3000').hostname } }), false);
  assert.equal(m.isLocalOrigin({ get location() { throw new Error('SecurityError'); } }), false);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'https:', hostname: 'study.example.com' } }), false);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: '192.168.1.50' } }), false);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: 'mylocalhost.com' } }), false);
  assert.equal(m.isLocalOrigin({ location: { protocol: 'http:', hostname: '127.999.0.1' } }), false);

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const timers = new Map();
  let nextId = 1;
  globalThis.setTimeout = (cb, ms) => { const id = nextId++; timers.set(id, { cb, ms }); return id; };
  globalThis.clearTimeout = (id) => timers.delete(id);

  const makeEvents = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); },
      removeEventListener(type, fn) { map.get(type)?.delete(fn); },
      emit(type) { for (const fn of [...(map.get(type) || [])]) fn(); },
      count() { return [...map.values()].reduce((sum, s) => sum + s.size, 0); },
    };
  };

  try {
    // 1. Local loopback (127.0.0.1) with Wi-Fi off (navigator.onLine === false) must keep polling!
    const localDoc = Object.assign(makeEvents(), { hidden: false });
    const localWin = Object.assign(makeEvents(), {
      location: { protocol: 'http:', hostname: '127.0.0.1' },
      navigator: { onLine: false },
    });
    globalThis.document = localDoc;
    globalThis.window = localWin;
    let localCalls = 0;
    const localPoller = m.createPoller({ run: () => { localCalls += 1; }, intervalMs: 1200 });
    localPoller.start();
    assert.equal(timers.size, 1, 'loopback origin still schedules poll when navigator.onLine is false');
    localWin.emit('offline');
    assert.equal(timers.size, 1, 'offline event does not freeze loopback origin');
    const [[localTimerId, localTimer]] = [...timers.entries()];
    timers.delete(localTimerId);
    await localTimer.cb(); await settle();
    assert.equal(localCalls, 1, 'loopback poll runs normally with Wi-Fi off');
    localPoller.stop();
    assert.equal(timers.size, 0);
    assert.equal(localWin.count() + localDoc.count(), 0, 'stop removes all browser listeners on loopback');

    // 2. Remote origin (https://study.example.com) pauses offline and catches up on online.
    const remoteDoc = Object.assign(makeEvents(), { hidden: false });
    const remoteWin = Object.assign(makeEvents(), {
      location: { protocol: 'https:', hostname: 'study.example.com' },
      navigator: { onLine: false },
    });
    globalThis.document = remoteDoc;
    globalThis.window = remoteWin;
    let remoteCalls = 0;
    const remotePoller = m.createPoller({ run: () => { remoteCalls += 1; }, intervalMs: 1200 });
    remotePoller.start();
    assert.equal(timers.size, 0, 'remote origin pauses when starting offline');
    remoteWin.navigator.onLine = true;
    remoteWin.emit('online');
    await settle();
    assert.equal(remoteCalls, 1, 'remote origin catches up immediately on online');
    assert.equal(timers.size, 1);
    remotePoller.stop();
    assert.equal(timers.size, 0);
    assert.equal(remoteWin.count() + remoteDoc.count(), 0, 'stop removes all browser listeners on remote');
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test('usePolling hook backs off failures without explicit backoff, survives rerenders with new closures, recovers on online, and honors pauseWhenOffline: false', async () => {
  const ui = await loadInteractiveUi(`export { usePolling } from './ui/use-polling.js';`);
  const { usePolling } = ui.exports;

  const makeEvents = () => {
    const map = new Map();
    return {
      addEventListener(type, fn) { if (!map.has(type)) map.set(type, new Set()); map.get(type).add(fn); },
      removeEventListener(type, fn) { map.get(type)?.delete(fn); },
      emit(type) { for (const fn of [...(map.get(type) || [])]) fn(); },
      count() { return [...map.values()].reduce((sum, s) => sum + s.size, 0); },
    };
  };

  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const timers = new Map();
  let nextId = 1;
  globalThis.setTimeout = (cb, ms) => { const id = nextId++; timers.set(id, { cb, ms }); return id; };
  globalThis.clearTimeout = (id) => timers.delete(id);

  try {
    const docEvents = makeEvents();
    const winEvents = makeEvents();
    const navigatorStub = { onLine: true };

    await withBrowserGlobals(async () => {
      const fireNext = async (mounted) => {
        const entry = [...timers.entries()][0];
        assert.ok(entry, 'expected active poll timer');
        const [id, timer] = entry;
        timers.delete(id);
        await timer.cb();
        await mounted.flush(6);
        return timer.ms;
      };

      // 1. Default usePolling (no `backoff` option): throws & `{ failed: true }` back off, rerenders preserve streak, `online` catches up.
      let mode = 'throw';
      let calls = 0;
      const errors = [];
      let renderVersion = 0;
      function NetworkPollProbe({ version }) {
        usePolling(
          async () => {
            calls += 1;
            if (mode === 'throw') throw new Error(`err-v${version}`);
            if (mode === 'failed-flag') return { failed: true };
            return { unchanged: false };
          },
          {
            intervalMs: 1000,
            onError: (err) => errors.push(err.message),
          },
        );
        return null;
      }

      const mounted = ui.mount(() => ui.React.createElement(NetworkPollProbe, { version: renderVersion }));
      try {
        await mounted.flush(4);
        assert.equal(timers.size, 1);
        assert.equal([...timers.values()][0].ms, 1000);

        const throwDelays = [];
        for (let i = 0; i < 3; i += 1) {
          await fireNext(mounted);
          throwDelays.push([...timers.values()][0].ms);
        }
        assert.deepEqual(throwDelays, [1000, 2000, 4000], 'default usePolling backs off consecutive throws without backoff option');

        // Rerendering with fresh inline fn/onError closures must NOT restart the loop or lose the failure streak.
        renderVersion = 2;
        mounted.rerender();
        await mounted.flush(4);
        assert.equal(timers.size, 1, 'rerender keeps single active timer');
        assert.equal([...timers.values()][0].ms, 4000, 'rerender preserves backed-off timer without restarting');
        await fireNext(mounted);
        assert.equal([...timers.values()][0].ms, 8000, 'next failure continues streak to 8000ms using latest closure');
        assert.equal(errors.at(-1), 'err-v2', 'latest onError/fn closure runs without restarting loop');

        // Online event cancels the 8000ms backoff timer and catches up immediately.
        mode = 'ok';
        const beforeOnline = calls;
        winEvents.emit('online');
        await mounted.flush(6);
        assert.equal(calls, beforeOnline + 1, 'online immediately catches up from failure backoff');
        assert.equal([...timers.values()][0].ms, 1000, 'cadence resets to base interval after recovery');

        // `{ failed: true }` (from internal catch pollers like LiveClass/useBilingual/AnswerCard) also backs off without backoff option.
        mode = 'failed-flag';
        const flagDelays = [];
        for (let i = 0; i < 3; i += 1) {
          await fireNext(mounted);
          flagDelays.push([...timers.values()][0].ms);
        }
        assert.deepEqual(flagDelays, [1000, 2000, 4000], 'default usePolling backs off `{ failed: true }` results');

        mode = 'ok';
        await fireNext(mounted);
        assert.equal([...timers.values()][0].ms, 1000, 'first ok answer resets `{ failed: true }` backoff');
      } finally {
        mounted.unmount();
      }
      assert.equal(timers.size, 0, 'unmount clears timers');
      assert.equal(docEvents.count() + winEvents.count(), 0, 'unmount removes all listeners');

      // 2. Pure UI timer (`pauseWhenOffline: false`) on remote origin keeps running offline and does not jump-tick on online.
      let uiTicks = 0;
      function LocalUiTimerProbe() {
        usePolling(() => { uiTicks += 1; }, { intervalMs: 1000, pauseWhenOffline: false });
        return null;
      }
      const uiMounted = ui.mount(() => ui.React.createElement(LocalUiTimerProbe));
      try {
        await uiMounted.flush(4);
        assert.equal(timers.size, 1);
        navigatorStub.onLine = false;
        winEvents.emit('offline');
        await uiMounted.flush(4);
        assert.equal(timers.size, 1, 'pauseWhenOffline: false keeps timer active when remote origin goes offline');
        await fireNext(uiMounted);
        assert.equal(uiTicks, 1, 'pauseWhenOffline: false continues ticking while offline');

        navigatorStub.onLine = true;
        winEvents.emit('online');
        await uiMounted.flush(4);
        assert.equal(uiTicks, 1, 'online does not jump-tick a pauseWhenOffline: false timer');
        assert.equal(timers.size, 1);
      } finally {
        uiMounted.unmount();
      }
      assert.equal(timers.size, 0);
      assert.equal(docEvents.count() + winEvents.count(), 0);
    }, {
      document: {
        hidden: false,
        addEventListener: docEvents.addEventListener.bind(docEvents),
        removeEventListener: docEvents.removeEventListener.bind(docEvents),
      },
      window: {
        location: { protocol: 'https:', hostname: 'study.example.com' },
        navigator: navigatorStub,
        addEventListener: winEvents.addEventListener.bind(winEvents),
        removeEventListener: winEvents.removeEventListener.bind(winEvents),
      },
    });
  } finally {
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});
