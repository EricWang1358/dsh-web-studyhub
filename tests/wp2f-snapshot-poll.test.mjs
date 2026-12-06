import test from 'node:test';
import assert from 'node:assert/strict';
import { createPoller } from '../ui/use-polling.js';
import { backoffDelay, FAILURE_BACKOFF_MAX_MS, POLL_FAST_MS } from '../ui/poll-schedule.js';
import { sameExceptFingerprint } from '../ui/snapshot-share.js';
import { createSnapshotPoll, attachWake } from '../ui/app/snapshot-poll.js';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

// UI wave 2 · WP-F (#125): the library snapshot poll runs on the shared polling loop. These are the scenarios that
// tests/poll-schedule.test.mjs used to run against App's hand-written effect: browser events and a deterministic clock.

class PollEvents {
  listeners = new Map();
  hidden = false;
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
  }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback); }
  send(type) { for (const callback of [...(this.listeners.get(type) || [])]) callback(); }
  count() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function panelPoll() {
  let now = 0, sequence = 0, token = { library: 1 }, resolve, reject;
  const timers = new Map(), calls = [], issues = [], window = new PollEvents(), document = new PollEvents();
  const snapshot = { fingerprint: 'same', jobs: [{ id: 'job', status: 'running' }] };
  const setTimer = (work, delay) => { const id = ++sequence; timers.set(id, { at: now + delay, work }); return id; };
  const advance = async (target) => {
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.at <= target).sort((a, b) => a[1].at - b[1].at);
      if (!due.length) break;
      const [id, timer] = due[0]; timers.delete(id); now = timer.at; void timer.work(); await settle();
    }
    now = target; await settle();
  };
  const refresh = () => {
    calls.push(now);
    return calls.length === 1 ? new Promise((yes, no) => { resolve = yes; reject = no; }) : Promise.resolve(snapshot);
  };
  const poll = createSnapshotPoll({ refresh, readData: () => snapshot, readToken: () => token, setSyncIssue: (issue) => issues.push(issue),
    same: sameExceptFingerprint, isWorking: () => true });
  const poller = createPoller({ run: poll.run, intervalMs: POLL_FAST_MS, backoff: backoffDelay,
    env: { hidden: () => document.hidden, onVisibility: (callback) => { document.addEventListener('visibilitychange', callback); return () => document.removeEventListener('visibilitychange', callback); },
      setTimer, clearTimer: (id) => timers.delete(id) } });
  const detach = attachWake(poll, { win: window, doc: document });
  poller.start();
  return { timers, calls, issues, window, document, advance, poll,
    stop() { token = { library: 2 }; poller.stop(); detach(); },
    complete: async () => { resolve(snapshot); await settle(); },
    fail: async () => { reject(new Error('temporarily offline')); await settle(); } };
}

test('returning during an in-flight snapshot keeps one poll chain and refreshes immediately afterwards', async () => {
  const panel = panelPoll();
  await panel.advance(2500);
  panel.document.send('visibilitychange'); await panel.advance(2500);
  assert.equal(panel.calls.length, 1, 'the wake must not overlap the pending snapshot');
  await panel.advance(3000); await panel.complete();
  assert.equal(panel.timers.size, 1, 'a wake during the request must leave exactly one timer');
  await panel.advance(3000);
  assert.deepEqual(panel.calls, [2500, 3000], 'coalesced wake intent runs after the pending request');
  await panel.advance(20000);
  assert.equal(panel.timers.size, 1);
  assert.equal(panel.calls.length, 8, 'one wake adds one refresh, not a permanent second cadence');
  panel.stop(); await panel.advance(30000); assert.equal(panel.timers.size, 0);
});

test('multiple wake events coalesce, and a failed pending request still schedules recovery', async () => {
  const panel = panelPoll(); await panel.advance(2500);
  for (let i = 0; i < 4; i++) { panel.document.send('visibilitychange'); await panel.advance(2500); }
  assert.equal(panel.calls.length, 1);
  await panel.advance(3000); await panel.fail(); await panel.advance(3000);
  assert.deepEqual(panel.calls, [2500, 3000]);
  assert.deepEqual(panel.issues, ['temporarily offline', '']);
  assert.equal(panel.timers.size, 1); panel.stop();
});

test('a queued wake does no work while hidden, and returning refreshes at once', async () => {
  const panel = panelPoll(); await panel.advance(2500);
  panel.document.send('visibilitychange');
  panel.document.hidden = true;
  await panel.complete(); await panel.advance(10000);
  assert.deepEqual(panel.calls, [2500], 'the completed request cannot trigger work in a hidden panel');
  assert.equal(panel.timers.size, 0, 'a hidden panel keeps no timer at all');
  panel.document.hidden = false; panel.document.send('visibilitychange'); await panel.advance(10000);
  assert.deepEqual(panel.calls, [2500, 10000], 'returning refreshes at once');
  assert.equal(panel.timers.size, 1); panel.stop();
});

test('hidden panels skip work, and teardown prevents old request completion from updating or rescheduling', async () => {
  const panel = panelPoll(); panel.document.hidden = true;
  await panel.advance(7500); assert.equal(panel.calls.length, 0);
  panel.document.hidden = false; panel.document.send('visibilitychange'); await panel.advance(7500);
  assert.equal(panel.calls.length, 1);
  panel.document.send('visibilitychange'); panel.stop();
  await panel.complete(); await panel.advance(30000);
  assert.deepEqual(panel.issues, [], 'a disposed library/panel cannot receive late sync state');
  assert.equal(panel.timers.size, 0);
  assert.equal(panel.document.count(), 0);
  assert.equal(panel.window.count(), 0);
});

test('a failed request from the previous library cannot set the new panel sync issue', async () => {
  const previous = panelPoll(); await previous.advance(2500);
  previous.document.send('visibilitychange'); previous.stop();
  const current = panelPoll(); await current.advance(2500); await current.complete();
  await previous.fail(); await previous.advance(30000);
  assert.deepEqual(previous.issues, []);
  assert.deepEqual(current.issues, ['']);
  assert.equal(previous.timers.size, 0);
  assert.equal(current.timers.size, 1); current.stop();
});

test('activity in the panel brings the quick rhythm back after a long quiet spell', async () => {
  const panel = panelPoll(); await panel.advance(2500); await panel.complete();
  // Shrink "working" so the table applies: unchanged answers slow the poll down.
  const held = { fingerprint: 'same', jobs: [] };
  const quiet = createSnapshotPoll({ refresh: async () => ({ ...held, fingerprint: 'rolled over' }), readData: () => held,
    readToken: () => 1, setSyncIssue() {}, same: sameExceptFingerprint, isWorking: () => false });
  for (let i = 0; i < 14; i++) assert.deepEqual(await quiet.run(), { unchanged: true, running: false });
  quiet.wake();
  assert.deepEqual(await quiet.run(), { unchanged: false, running: false }, 'a pointer press or key resets the streak');
  assert.deepEqual(await quiet.run(), { unchanged: true, running: false }, 'and counting starts over');
  panel.stop();
});

test('wake listeners are the pointer, the keyboard and the tab coming back, and they come off together', () => {
  const window = new PollEvents(), document = new PollEvents();
  let wakes = 0;
  const detach = attachWake({ wake: () => { wakes++; } }, { win: window, doc: document });
  window.send('pointerdown'); window.send('keydown'); document.send('visibilitychange');
  assert.equal(wakes, 3);
  detach();
  assert.equal(window.count() + document.count(), 0);
});

test('useLibraryConnection polls on schedule, backs off when unchanged, pauses when hidden, wakes on visibilitychange, and cleans up on unmount', async () => {
  const ui = await loadInteractiveUi(`
    export { useLibraryConnection } from './ui/app/use-library-connection.js';
    export { createQuickActions } from './ui/quick-actions.js';
  `);
  const { useLibraryConnection, createQuickActions } = ui.exports;

  const docEvents = new PollEvents();
  const winEvents = new PollEvents();
  const timers = new Map();
  let timerSeq = 0;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = ++timerSeq;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };

  try {
    await withBrowserGlobals(async () => {
      const snapshot = {
        fingerprint: 'fp-1',
        root: '/tmp/lib-poll',
        decks: [],
        sources: [],
        drafts: [],
        jobs: [],
        runs: [],
        settings: {},
      };
      const snapshotCalls = [];
      let failNextSnapshot = false;
      const call = async (action, args) => {
        if (action === 'binding.get') return { root: '/tmp/lib-poll', provider: 'test', model: 'm1' };
        if (action === 'snapshot') {
          snapshotCalls.push(args);
          if (failNextSnapshot) {
            failNextSnapshot = false;
            throw new Error('temporarily offline');
          }
          return args?.since ? { unchanged: true } : snapshot;
        }
        return {};
      };
      const quick = createQuickActions({ call, timers: false });
      const refs = {
        epoch: { current: 0 },
        requestSequence: { current: 0 },
        dataRef: { current: null },
        snapshotKey: { current: {} },
        bindingRoot: { current: '' },
        refreshRef: { current: null },
      };
      const core = {
        call,
        quick,
        quickStamp: 0,
        setError: () => {},
        setBusy: () => {},
        notify: () => {},
        refs,
      };
      const libApi = { setGen: () => {}, setSettings: () => {} };
      const resetLibraryState = () => {};
      const session = { patchRun: () => {} };
      const host = { defaultContentLanguage: 'zh', warmKey: 'wp2f-conn-test' };

      let latest = null;
      function Harness() {
        latest = useLibraryConnection({
          core,
          libApi,
          resetLibraryState,
          session,
          host,
          language: 'zh',
        });
        return null;
      }

      const mounted = ui.mount(() => ui.React.createElement(Harness));
      try {
        await mounted.flush(8);
        assert.equal(snapshotCalls.length, 1, 'initial handshake fetches snapshot once');
        assert.equal(latest.binding.root, '/tmp/lib-poll');
        assert.equal(timers.size, 1, 'polling loop schedules initial timer');
        const firstTimer = [...timers.values()][0];
        assert.equal(firstTimer.ms, POLL_FAST_MS, 'initial poll waits POLL_FAST_MS');

        const fireNextTimer = async () => {
          const nextEntry = [...timers.entries()][0];
          assert.ok(nextEntry, 'expected an active poll timer');
          const [id, timer] = nextEntry;
          timers.delete(id);
          await timer.fn();
          await mounted.flush(6);
          return timer.ms;
        };

        // 12 consecutive unchanged polls trigger backoffDelay (2500ms -> 5000ms).
        for (let i = 0; i < 12; i += 1) {
          const waited = await fireNextTimer();
          assert.equal(waited, POLL_FAST_MS, `poll ${i + 1} runs on fast cadence before threshold`);
        }
        assert.equal(snapshotCalls.length, 13, '12 scheduled polls ran after handshake');
        assert.equal(timers.size, 1, 'exactly one timer remains scheduled');
        assert.equal([...timers.values()][0].ms, 5000, 'backoff: true doubles delay to 5000ms after 12 unchanged polls');

        // A failed poll sets syncIssue and returns to POLL_FAST_MS recovery cadence; next success clears it.
        failNextSnapshot = true;
        await fireNextTimer();
        assert.equal(latest.syncIssue, 'temporarily offline');
        assert.equal([...timers.values()][0].ms, POLL_FAST_MS, 'failed poll recovers on fast cadence');
        await fireNextTimer();
        assert.equal(latest.syncIssue, '');

        // Pausing when hidden clears the timer and skips polling until visible again.
        globalThis.document.hidden = true;
        docEvents.send('visibilitychange');
        await mounted.flush(4);
        assert.equal(timers.size, 0, 'hiding the page clears the scheduled poll timer');

        const beforeWakeCount = snapshotCalls.length;
        globalThis.document.hidden = false;
        docEvents.send('visibilitychange');
        await mounted.flush(8);
        assert.equal(snapshotCalls.length, beforeWakeCount + 1, 'becoming visible wakes polling immediately');
        assert.equal(timers.size, 1, 'visibility wake schedules next poll timer');
      } finally {
        mounted.unmount();
      }
      assert.equal(timers.size, 0, 'unmount clears all poll timers');
      assert.equal(docEvents.count(), 0, 'unmount removes all document listeners');
      assert.equal(winEvents.count(), 0, 'unmount removes all window listeners');
    }, {
      document: {
        hidden: false,
        addEventListener: docEvents.addEventListener.bind(docEvents),
        removeEventListener: docEvents.removeEventListener.bind(docEvents),
      },
      window: {
        addEventListener: winEvents.addEventListener.bind(winEvents),
        removeEventListener: winEvents.removeEventListener.bind(winEvents),
      },
    });
  } finally {
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test('createSnapshotPoll reports failed: true so consecutive failures back off even while isWorking() is true, then recover on success', async () => {
  const timers = new Map();
  let nextId = 1;
  let shouldFail = true;
  const issues = [];
  const snapshot = { fingerprint: 'fp-work', jobs: [{ id: 'j1', status: 'running' }] };
  const poll = createSnapshotPoll({
    refresh: async () => {
      if (shouldFail) throw new Error('ECONNREFUSED');
      return snapshot;
    },
    readData: () => snapshot,
    readToken: () => 1,
    setSyncIssue: (text) => issues.push(text),
    same: sameExceptFingerprint,
    isWorking: () => true,
  });

  const failedResult = await poll.run();
  assert.deepEqual(failedResult, { unchanged: false, running: true, failed: true });

  const poller = createPoller({
    run: poll.run,
    intervalMs: POLL_FAST_MS,
    backoff: backoffDelay,
    env: {
      hidden: () => false,
      onVisibility: () => () => {},
      setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; },
      clearTimer: (id) => timers.delete(id),
    },
  });
  poller.start();
  const delays = [];
  for (let i = 0; i < 6; i += 1) {
    const [[id, timer]] = [...timers.entries()];
    timers.delete(id);
    await timer.fn();
    await settle();
    delays.push([...timers.values()][0].ms);
  }
  assert.deepEqual(delays, [2500, 5000, 10000, 20000, FAILURE_BACKOFF_MAX_MS, FAILURE_BACKOFF_MAX_MS]);

  shouldFail = false;
  const [[id, timer]] = [...timers.entries()];
  timers.delete(id);
  await timer.fn();
  await settle();
  assert.equal([...timers.values()][0].ms, POLL_FAST_MS, 'first successful refresh restores fast cadence while working');
  assert.equal(issues.at(-1), '', 'successful refresh clears syncIssue');
  poller.stop();
  assert.equal(timers.size, 0);
});

test('useLibraryConnection backs off on consecutive failures, pauses remote offline and catches up on online, while desktop host stays active offline', async () => {
  const ui = await loadInteractiveUi(`
    export { useLibraryConnection } from './ui/app/use-library-connection.js';
    export { createQuickActions } from './ui/quick-actions.js';
  `);
  const { useLibraryConnection, createQuickActions } = ui.exports;

  const timers = new Map();
  let timerSeq = 0;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = ++timerSeq;
    timers.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    timers.delete(id);
  };

  const runScenario = async ({ host, location }) => {
    timers.clear();
    const docEvents = new PollEvents();
    const winEvents = new PollEvents();
    const navigatorStub = { onLine: true };
    const snapshot = {
      fingerprint: 'fp-net',
      root: '/tmp/lib-net',
      decks: [],
      sources: [],
      drafts: [],
      jobs: [{ id: 'job-1', status: 'running' }],
      runs: [],
      settings: {},
    };
    const snapshotCalls = [];
    let failSnapshots = false;

    const call = async (action, args) => {
      if (action === 'binding.get') return { root: '/tmp/lib-net', provider: 'test', model: 'm1' };
      if (action === 'snapshot') {
        snapshotCalls.push(args);
        if (failSnapshots) throw new Error('Failed to fetch');
        return args?.since ? { unchanged: true } : snapshot;
      }
      return {};
    };
    const quick = createQuickActions({ call, timers: false });
    const refs = {
      epoch: { current: 0 },
      requestSequence: { current: 0 },
      dataRef: { current: null },
      snapshotKey: { current: {} },
      bindingRoot: { current: '' },
      refreshRef: { current: null },
    };
    const core = { call, quick, quickStamp: 0, setError: () => {}, setBusy: () => {}, notify: () => {}, refs };
    const libApi = { setGen: () => {}, setSettings: () => {} };
    const resetLibraryState = () => {};
    const session = { patchRun: () => {} };
    let latest = null;
    function Harness() {
      latest = useLibraryConnection({
        core,
        libApi,
        resetLibraryState,
        session,
        host,
        language: 'zh',
      });
      return null;
    }

    const fireNext = async () => {
      const nextEntry = [...timers.entries()][0];
      assert.ok(nextEntry, 'expected active poll timer');
      const [id, timer] = nextEntry;
      timers.delete(id);
      await timer.fn();
      await mounted.flush(6);
      return timer.ms;
    };

    let mounted;
    await withBrowserGlobals(async () => {
      mounted = ui.mount(() => ui.React.createElement(Harness));
      try {
        await mounted.flush(8);
        assert.equal(snapshotCalls.length, 1);
        assert.equal(timers.size, 1);

        if (host.capabilities?.edition === 'desktop') {
          // Desktop host must NOT pause polling when Wi-Fi is off.
          navigatorStub.onLine = false;
          winEvents.send('offline');
          await mounted.flush(4);
          assert.equal(timers.size, 1, 'desktop host keeps its poll timer while offline');
          await fireNext();
          assert.equal(snapshotCalls.length, 2, 'desktop host continues polling local sidecar while offline');
          assert.equal(timers.size, 1);
        } else {
          // Remote host backs off on consecutive failures even with an active job, pauses offline, and catches up on online.
          failSnapshots = true;
          const delays = [];
          for (let i = 0; i < 3; i += 1) {
            await fireNext();
            delays.push([...timers.values()][0].ms);
          }
          assert.deepEqual(delays, [2500, 5000, 10000], 'consecutive snapshot failures back off exponentially');
          assert.ok(latest.syncIssue, 'syncIssue is populated after snapshot failures');

          navigatorStub.onLine = false;
          winEvents.send('offline');
          await mounted.flush(4);
          assert.equal(timers.size, 0, 'remote host pauses polling when offline');

          failSnapshots = false;
          const beforeOnline = snapshotCalls.length;
          navigatorStub.onLine = true;
          winEvents.send('online');
          await mounted.flush(8);
          assert.equal(snapshotCalls.length, beforeOnline + 1, 'remote host catches up immediately on online');
          assert.equal(latest.syncIssue, '', 'syncIssue clears after online recovery');
          assert.equal([...timers.values()][0].ms, POLL_FAST_MS, 'cadence resets to POLL_FAST_MS after recovery');
        }
      } finally {
        mounted.unmount();
      }
      assert.equal(timers.size, 0, 'unmount clears all timers');
      assert.equal(docEvents.count(), 0, 'unmount removes all document listeners');
      assert.equal(winEvents.count(), 0, 'unmount removes all window listeners');
    }, {
      document: {
        hidden: false,
        addEventListener: docEvents.addEventListener.bind(docEvents),
        removeEventListener: docEvents.removeEventListener.bind(docEvents),
      },
      window: {
        location,
        navigator: navigatorStub,
        addEventListener: winEvents.addEventListener.bind(winEvents),
        removeEventListener: winEvents.removeEventListener.bind(winEvents),
      },
    });
  };

  try {
    await runScenario({
      host: { defaultContentLanguage: 'zh', warmKey: 'wp2f-remote-test' },
      location: { protocol: 'https:', hostname: 'study.example.com' },
    });
    await runScenario({
      host: { defaultContentLanguage: 'zh', warmKey: 'wp2f-desktop-test', capabilities: { edition: 'desktop' } },
      location: { protocol: 'https:', hostname: 'study.example.com' },
    });
  } finally {
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});
