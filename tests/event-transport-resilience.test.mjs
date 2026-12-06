import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibraryEventWaitSubscription } from '../ui/transport.js';
import { createDesktopEventSubscription } from '../ui/desktop/events.js';

function createFakeClock(start = 10_000) {
  let current = start;
  let nextId = 1;
  const timers = new Map();
  const delays = [];

  const setTimer = (fn, ms) => {
    const id = nextId++;
    const delay = Math.max(0, Number(ms) || 0);
    delays.push(delay);
    timers.set(id, { id, at: current + delay, delay, fn, active: true });
    return { id, unref() {} };
  };

  const clearTimer = (handle) => {
    const id = typeof handle === 'object' && handle !== null ? handle.id : handle;
    const entry = timers.get(id);
    if (entry?.active) { entry.active = false; timers.delete(id); }
  };

  const advance = async (ms) => {
    const target = current + ms;
    while (true) {
      let earliest = null;
      for (const entry of timers.values()) {
        if (entry.active && entry.at <= target && (!earliest || entry.at < earliest.at)) earliest = entry;
      }
      if (!earliest) break;
      current = earliest.at;
      earliest.active = false;
      timers.delete(earliest.id);
      earliest.fn();
      await flushMicrotasks();
    }
    if (current < target) current = target;
  };

  return {
    now: () => current,
    bump: (ms) => { current += ms; },
    setTimer,
    clearTimer,
    advance,
    delays,
    pendingCount: () => timers.size,
  };
}

function createEventTarget(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    emit(type) { for (const fn of [...(listeners.get(type) || [])]) fn(); },
    listenerCount(type) {
      if (type) return listeners.get(type)?.size || 0;
      return [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
    },
  };
}

async function flushMicrotasks(turns = 10) {
  for (let i = 0; i < turns; i += 1) await Promise.resolve();
}

const makeAbortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
const reconnectDelays = (clock, connectTimeoutMs = 15000) => clock.delays.filter((d) => d !== connectTimeoutMs);

test('transport wait subscription applies bounded exponential backoff and resets after healthy response', async () => {
  const clock = createFakeClock();
  const doc = createEventTarget({ hidden: false });
  const win = createEventTarget();
  const events = [];
  let calls = 0;

  const subscribe = createLibraryEventWaitSubscription(async () => {
    calls += 1;
    if (calls <= 5) throw new Error('NetworkError: connection dropped');
    if (calls === 6) return { changed: true, root: '/lib', revision: 7, stamp: 's7', reason: 'disk' };
    throw new Error('NetworkError: transient drop after recovery');
  }, {
    retryMs: 2000, retryMaxMs: 10000, doc, win, nav: { onLine: true },
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  });

  const unsub = subscribe((ev) => events.push(ev));
  await flushMicrotasks();
  assert.equal(calls, 1);
  assert.deepEqual(clock.delays, [2000]);

  for (const [step, expected] of [
    [2000, [2000, 4000]],
    [4000, [2000, 4000, 8000]],
    [8000, [2000, 4000, 8000, 10000]],
    [10000, [2000, 4000, 8000, 10000, 10000]],
  ]) {
    await clock.advance(step);
    assert.deepEqual(clock.delays, expected);
  }

  // Call 6 succeeds and immediately issues call 7, whose failure resets backoff to 2000ms.
  await clock.advance(10000);
  assert.equal(calls, 7);
  assert.equal(events.length, 1);
  assert.equal(events[0].revision, 7);
  assert.deepEqual(clock.delays, [2000, 4000, 8000, 10000, 10000, 2000]);

  unsub();
  assert.equal(clock.pendingCount(), 0);
});

test('transport wait subscription gates on navigator.onLine, clears retry on offline, resumes on online, and cleans up listeners', async () => {
  const clock = createFakeClock();
  const doc = createEventTarget({ hidden: false });
  const win = createEventTarget();
  const nav = { onLine: false };
  let calls = 0;

  const subscribe = createLibraryEventWaitSubscription(async () => {
    calls += 1;
    throw new Error('NetworkError');
  }, {
    retryMs: 2000, retryMaxMs: 30000, doc, win, nav,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
  });

  const unsub = subscribe(() => {});
  await flushMicrotasks();
  assert.equal(calls, 0, 'must not start RPCs while offline');
  assert.equal(clock.pendingCount(), 0);

  nav.onLine = true;
  win.emit('online');
  await flushMicrotasks();
  assert.equal(calls, 1);
  assert.deepEqual(clock.delays, [2000]);

  await clock.advance(2000);
  assert.equal(calls, 2);
  assert.deepEqual(clock.delays, [2000, 4000]);
  assert.equal(clock.pendingCount(), 1);

  nav.onLine = false;
  win.emit('offline');
  assert.equal(clock.pendingCount(), 0, 'offline must clear pending retry timer');
  await clock.advance(60_000);
  assert.equal(calls, 2, 'must stay silent while offline');

  // Online while hidden remains paused until tab becomes visible.
  doc.hidden = true;
  nav.onLine = true;
  win.emit('online');
  await flushMicrotasks();
  assert.equal(calls, 2, 'must not start RPCs while document is hidden');

  doc.hidden = false;
  doc.emit('visibilitychange');
  await flushMicrotasks();
  assert.equal(calls, 3);
  assert.deepEqual(clock.delays, [2000, 4000, 2000], 'online event must reset backoff');

  unsub();
  assert.equal(clock.pendingCount(), 0);
  assert.equal(doc.listenerCount(), 0, 'must remove visibilitychange listener on unsubscribe');
  assert.equal(win.listenerCount(), 0, 'must remove online/offline listeners on unsubscribe');
});

test('transport wait subscription permanently stops on STUDY_OWNER_ONLY, HTTP 403, and unsupported wait action', async () => {
  const cases = [
    ['STUDY_OWNER_ONLY', Object.assign(new Error('StudyHub is owner only'), { code: 'STUDY_OWNER_ONLY' })],
    ['HTTP 403', new Error('RPC failed: HTTP 403 Forbidden')],
    ['Unknown study action', new Error('Unknown study action: library.events.wait')],
  ];

  for (const [label, error] of cases) {
    const clock = createFakeClock();
    const doc = createEventTarget({ hidden: false });
    const win = createEventTarget();
    let calls = 0;

    const subscribe = createLibraryEventWaitSubscription(async () => {
      calls += 1;
      throw error;
    }, {
      retryMs: 2000, doc, win, nav: { onLine: true },
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    });

    const unsub = subscribe(() => {});
    await flushMicrotasks();
    assert.equal(calls, 1, `${label}: should only call once`);
    assert.deepEqual(clock.delays, [], `${label}: must schedule zero retries`);
    assert.equal(clock.pendingCount(), 0, `${label}: must have no pending retry timer`);
    win.emit('online');
    doc.emit('visibilitychange');
    await flushMicrotasks();
    assert.equal(calls, 1, `${label}: must remain permanently stopped after online/visibility events`);
    unsub();
  }
});

test('transport wait subscription backs off on rapid empty/malformed/non-advancing responses while changed:true runs immediately', async () => {
  // 1. Rapid empty `{}` backs off instead of 0ms microtask spin.
  {
    const clock = createFakeClock();
    let calls = 0;
    const sub = createLibraryEventWaitSubscription(async () => {
      calls += 1;
      if (calls >= 5) return new Promise(() => {});
      return {};
    }, {
      retryMs: 2000, retryMaxMs: 30000, minEmptyWaitMs: 250, doc: null, win: null, nav: { onLine: true },
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    });
    const unsub = sub(() => {});
    await flushMicrotasks();
    assert.equal(calls, 1, 'empty {} must not spin in microtask loop');
    assert.deepEqual(clock.delays, [2000]);
    await clock.advance(2000);
    assert.equal(calls, 2);
    assert.deepEqual(clock.delays, [2000, 4000]);
    unsub();
  }

  // 2. Malformed `null` backs off even when elapsed >= minEmptyWaitMs.
  {
    const clock = createFakeClock();
    let calls = 0;
    const sub = createLibraryEventWaitSubscription(async () => {
      calls += 1;
      if (calls >= 5) return new Promise(() => {});
      clock.bump(5000);
      return null;
    }, {
      retryMs: 2000, doc: null, win: null, nav: { onLine: true },
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    });
    const unsub = sub(() => {});
    await flushMicrotasks();
    assert.equal(calls, 1, 'null response must back off');
    assert.deepEqual(clock.delays, [2000]);
    unsub();
  }

  // 3. Rapid non-advancing same stamp/revision backs off after cursor is established.
  {
    const clock = createFakeClock();
    let calls = 0;
    const sub = createLibraryEventWaitSubscription(async () => {
      calls += 1;
      if (calls >= 5) return new Promise(() => {});
      return { changed: false, stamp: 's1', revision: 1 };
    }, {
      retryMs: 2000, minEmptyWaitMs: 250, doc: null, win: null, nav: { onLine: true },
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    });
    const unsub = sub(() => {});
    await flushMicrotasks();
    assert.equal(calls, 2, 'first call advances cursor; immediate identical response must back off');
    assert.deepEqual(clock.delays, [2000]);
    unsub();
  }

  // 4. Genuine `changed: true` responses continue immediately with zero artificial timer delay.
  {
    const clock = createFakeClock();
    const events = [];
    let calls = 0;
    let releaseThird;
    const sub = createLibraryEventWaitSubscription(async () => {
      calls += 1;
      if (calls === 1) return { changed: true, root: '/lib', revision: 1, stamp: 's1' };
      if (calls === 2) return { changed: true, root: '/lib', revision: 2, stamp: 's2' };
      return new Promise((resolve) => { releaseThird = resolve; });
    }, {
      retryMs: 2000, minEmptyWaitMs: 250, doc: null, win: null, nav: { onLine: true },
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    });
    const unsub = sub((ev) => events.push(ev));
    await flushMicrotasks();
    assert.equal(calls, 3);
    assert.deepEqual(events.map((e) => e.revision), [1, 2]);
    assert.deepEqual(clock.delays, [], 'changed: true must continue immediately without timer delay');
    unsub();
    releaseThird?.({ changed: false });
  }
});

test('desktop SSE subscription cancels response.body on non-OK responses (403, 404, 503)', async () => {
  for (const status of [403, 404, 503]) {
    const clock = createFakeClock();
    let cancelCalls = 0;
    let fetchCalls = 0;

    const sub = createDesktopEventSubscription({
      baseUrl: 'http://127.0.0.1:4100', token: 'tok',
      reconnectBaseMs: 500, reconnectMaxMs: 5000,
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: false, status, body: { cancel: async () => { cancelCalls += 1; } } };
      },
    });

    const unsub = sub(() => {});
    await flushMicrotasks();
    assert.equal(fetchCalls, 1);
    assert.equal(cancelCalls, 1, `HTTP ${status} must cancel response.body`);
    if (status === 503) {
      assert.deepEqual(reconnectDelays(clock), [500]);
      await clock.advance(500);
      assert.equal(fetchCalls, 2);
      assert.equal(cancelCalls, 2);
    } else {
      assert.deepEqual(reconnectDelays(clock), [], `HTTP ${status} must permanently stop`);
      assert.equal(clock.pendingCount(), 0, `HTTP ${status} must leave no active timer`);
    }
    unsub();
  }
});

test('desktop SSE readSseStream cleans up reader on abort/error/EOF and bounds unterminated buffer', async () => {
  const enc = new TextEncoder();

  // 1. Stop/abort cancels reader and releases lock.
  {
    const clock = createFakeClock();
    let cancelCalls = 0;
    let releaseCalls = 0;
    const sub = createDesktopEventSubscription({
      baseUrl: 'http://127.0.0.1:4100', token: 'tok',
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
      fetchImpl: async (_url, init) => ({
        ok: true, status: 200,
        body: {
          getReader: () => ({
            read: () => new Promise((_r, reject) => {
              init.signal.addEventListener('abort', () => reject(makeAbortError()), { once: true });
            }),
            cancel: async () => { cancelCalls += 1; },
            releaseLock: () => { releaseCalls += 1; },
          }),
        },
      }),
    });
    const unsub = sub(() => {});
    await flushMicrotasks();
    unsub();
    await flushMicrotasks();
    assert.equal(cancelCalls, 1, 'abort must call reader.cancel()');
    assert.equal(releaseCalls, 1, 'abort must call reader.releaseLock()');
  }

  // 2. Mid-stream read error cancels reader and releases lock in finally.
  {
    const clock = createFakeClock();
    let cancelCalls = 0;
    let releaseCalls = 0;
    const sub = createDesktopEventSubscription({
      baseUrl: 'http://127.0.0.1:4100', token: 'tok',
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
      fetchImpl: async () => ({
        ok: true, status: 200,
        body: {
          getReader: () => ({
            read: async () => { throw new Error('stream reset'); },
            cancel: async () => { cancelCalls += 1; },
            releaseLock: () => { releaseCalls += 1; },
          }),
        },
      }),
    });
    const unsub = sub(() => {});
    await flushMicrotasks();
    assert.equal(cancelCalls, 1, 'read error must call reader.cancel()');
    assert.equal(releaseCalls, 1, 'read error must call reader.releaseLock()');
    assert.deepEqual(reconnectDelays(clock), [500]);
    unsub();
  }

  // 3. Normal EOF releases lock; oversized unterminated chunk buffer is bounded while subsequent valid frame parses.
  {
    const clock = createFakeClock();
    let cancelCalls = 0;
    let releaseCalls = 0;
    const events = [];
    const chunks = [
      enc.encode('event: study:library-changed\ndata: {"root":"/lib","pad":"'),
      enc.encode('a'.repeat(180)),
      enc.encode('b'.repeat(180)),
      enc.encode('","revision":1}\n\n'),
      enc.encode('event: study:library-changed\ndata: {"root":"/lib","revision":9}\n\n'),
    ];
    let idx = 0;
    let fetches = 0;

    const sub = createDesktopEventSubscription({
      baseUrl: 'http://127.0.0.1:4100', token: 'tok', maxBufferChars: 200,
      setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
      fetchImpl: async () => {
        fetches += 1;
        if (fetches > 1) return new Promise(() => {});
        return {
          ok: true, status: 200,
          body: {
            getReader: () => ({
              read: async () => (idx < chunks.length ? { value: chunks[idx++], done: false } : { value: undefined, done: true }),
              cancel: async () => { cancelCalls += 1; },
              releaseLock: () => { releaseCalls += 1; },
            }),
          },
        };
      },
    });
    const unsub = sub((ev) => events.push(ev));
    await flushMicrotasks();
    assert.equal(cancelCalls, 0, 'normal EOF should not call reader.cancel()');
    assert.equal(releaseCalls, 1, 'normal EOF must call reader.releaseLock()');
    assert.deepEqual(events, [{ root: '/lib', revision: 9 }], 'oversized unterminated frame must be bounded/discarded');
    unsub();
  }
});

test('desktop SSE preserves exponential backoff on HTTP 200 immediate EOF and resets on valid frame or minHealthyMs', async () => {
  const clock = createFakeClock();
  const enc = new TextEncoder();
  const events = [];
  let attemptCount = 0;

  const sub = createDesktopEventSubscription({
    baseUrl: 'http://127.0.0.1:4100', token: 'tok',
    reconnectBaseMs: 500, reconnectMaxMs: 5000, minHealthyMs: 2000,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    fetchImpl: async () => {
      const current = ++attemptCount;
      let readCalls = 0;
      return {
        ok: true, status: 200,
        body: {
          getReader: () => ({
            read: async () => {
              readCalls += 1;
              if (current <= 3 || current === 5 || current === 6) {
                clock.bump(10);
                return { value: undefined, done: true };
              }
              if (current === 4) {
                if (readCalls === 1) {
                  clock.bump(20);
                  return { value: enc.encode('event: study:library-changed\ndata: {"root":"/lib","revision":4}\n\n'), done: false };
                }
                return { value: undefined, done: true };
              }
              clock.bump(2500);
              return { value: undefined, done: true };
            },
            releaseLock() {},
          }),
        },
      };
    },
  });

  const unsub = sub((ev) => events.push(ev));
  await flushMicrotasks();
  assert.deepEqual(reconnectDelays(clock), [500]);

  await clock.advance(500);
  assert.deepEqual(reconnectDelays(clock), [500, 1000]);
  await clock.advance(1000);
  assert.deepEqual(reconnectDelays(clock), [500, 1000, 2000]);

  // Attempt 4 emits valid frame -> resets attempt to 0 -> next delay 500ms.
  await clock.advance(2000);
  assert.deepEqual(events, [{ root: '/lib', revision: 4 }]);
  assert.deepEqual(reconnectDelays(clock), [500, 1000, 2000, 500]);

  // Attempts 5-6 rapid EOF -> delays 1000ms, 2000ms.
  await clock.advance(500);
  assert.deepEqual(reconnectDelays(clock), [500, 1000, 2000, 500, 1000]);
  await clock.advance(1000);
  assert.deepEqual(reconnectDelays(clock), [500, 1000, 2000, 500, 1000, 2000]);

  // Attempt 7 stays healthy >= minHealthyMs (2500ms) -> resets attempt to 0 -> delay 500ms.
  await clock.advance(2000);
  assert.deepEqual(reconnectDelays(clock), [500, 1000, 2000, 500, 1000, 2000, 500]);
  unsub();
});

test('desktop SSE connectTimeoutMs aborts hung fetchImpl, recovers with backoff, and clears timer once headers arrive', async () => {
  const clock = createFakeClock();
  const enc = new TextEncoder();
  const signals = [];
  const events = [];
  let pushSecondFrame;
  let releaseSecondEof;

  const sub = createDesktopEventSubscription({
    baseUrl: 'http://127.0.0.1:4100', token: 'tok',
    connectTimeoutMs: 1500, reconnectBaseMs: 500,
    setTimer: clock.setTimer, clearTimer: clock.clearTimer, now: clock.now,
    fetchImpl: async (_url, init) => {
      signals.push(init.signal);
      if (signals.length === 1) {
        return new Promise((_r, reject) => {
          init.signal.addEventListener('abort', () => reject(makeAbortError()), { once: true });
        });
      }
      let readCount = 0;
      return {
        ok: true, status: 200,
        body: {
          getReader: () => ({
            read: () => {
              readCount += 1;
              if (readCount === 1) return new Promise((resolve) => { pushSecondFrame = resolve; });
              return new Promise((resolve, reject) => {
                releaseSecondEof = resolve;
                init.signal.addEventListener('abort', () => reject(makeAbortError()), { once: true });
              });
            },
            cancel: async () => {},
            releaseLock() {},
          }),
        },
      };
    },
  });

  const unsub = sub((ev) => events.push(ev));
  await flushMicrotasks();
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);

  await clock.advance(1499);
  assert.equal(signals[0].aborted, false, 'must not abort before connectTimeoutMs');
  await clock.advance(1);
  assert.equal(signals[0].aborted, true, 'must abort hung fetchImpl at connectTimeoutMs');
  assert.equal(clock.delays.includes(500), true, 'must schedule backoff reconnect after handshake timeout');

  await clock.advance(500);
  assert.equal(signals.length, 2);
  assert.equal(signals[1].aborted, false);
  assert.equal(clock.pendingCount(), 0, 'connect timer must be cleared once headers arrive');

  await clock.advance(60_000);
  assert.equal(signals[1].aborted, false, 'healthy long-lived SSE stream must never be aborted by connectTimeoutMs');

  pushSecondFrame({
    value: enc.encode('event: study:library-changed\ndata: {"root":"/lib","revision":12}\n\n'),
    done: false,
  });
  await flushMicrotasks();
  assert.deepEqual(events, [{ root: '/lib', revision: 12 }]);

  unsub();
  await flushMicrotasks();
  assert.equal(signals[1].aborted, true);
  assert.equal(clock.pendingCount(), 0);
  releaseSecondEof?.({ value: undefined, done: true });
});
