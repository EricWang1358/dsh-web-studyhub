import { useEffect, useMemo, useRef } from 'react';
import { backoffDelay, failureBackoffDelay } from './poll-schedule.js';

/* One polling loop for the panel (see poll-schedule.js for the rhythm). It asks, waits for the answer, then waits the
   interval, so calls never overlap; it is silent while the page is hidden (or offline against a remote origin), backs off
   exponentially on consecutive failures, and asks at once when the page or network returns.
   `fn` may answer { unchanged, running, failed } so `backoff(intervalMs, { unchanged, running, failed, failures, result })`
   can slow down while nothing moves or while failing (pass backoffDelay from poll-schedule.js for the standard table). */

const LOCAL_PROTOCOLS = new Set(['file:', 'tauri:', 'app:', 'capacitor:', 'chrome-extension:']);
const IPV4_LOOPBACK_RE = /^127\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
// WHATWG URL normalizes IPv4-mapped IPv6 loopback (127.0.0.0/8) into `[::ffff:7f00:0]`..`[::ffff:7fff:ffff]`.
const IPV6_MAPPED_LOOPBACK_RE = /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/;

/** True when a hostname points at the local machine (loopback / RFC 6761 `.localhost`). */
export function isLoopbackHostname(hostname) {
  if (typeof hostname !== 'string') return false;
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!normalized) return false;
  return normalized === 'localhost'
    || normalized.endsWith('.localhost')
    || normalized === '::1'
    || normalized === '0:0:0:0:0:0:0:1'
    || normalized === '0.0.0.0'
    || IPV4_LOOPBACK_RE.test(normalized)
    || IPV6_MAPPED_LOOPBACK_RE.test(normalized)
    || (normalized.startsWith('::ffff:') && IPV4_LOOPBACK_RE.test(normalized.slice(7)));
}

/**
 * True when running inside a local desktop bridge or loopback origin where turning off Wi-Fi
 * (`navigator.onLine === false`) must not pause communication with the local host/sidecar.
 */
export function isLocalOrigin(win) {
  try {
    const useGlobalFallback = win === undefined;
    const target = useGlobalFallback ? (typeof window !== 'undefined' ? window : globalThis) : win;
    if (typeof target?.__TAURI_INTERNALS__?.invoke === 'function') return true;
    if (useGlobalFallback && typeof globalThis.__TAURI_INTERNALS__?.invoke === 'function') return true;
    const loc = target?.location ?? (useGlobalFallback && typeof location !== 'undefined' ? location : null);
    if (!loc || typeof loc !== 'object') return false;
    const protocol = typeof loc.protocol === 'string' ? loc.protocol.toLowerCase() : '';
    if (LOCAL_PROTOCOLS.has(protocol)) return true;
    return isLoopbackHostname(loc.hostname);
  } catch {
    return false;
  }
}

const browserEnv = () => ({
  hidden: () => typeof document !== 'undefined' && document?.hidden === true,
  onVisibility(callback) {
    const doc = typeof document !== 'undefined' ? document : null;
    if (typeof doc?.addEventListener !== 'function') return () => {};
    doc.addEventListener('visibilitychange', callback);
    return () => doc.removeEventListener('visibilitychange', callback);
  },
  offline: () => {
    const win = typeof window !== 'undefined' ? window : null;
    const nav = win?.navigator ?? (typeof navigator !== 'undefined' ? navigator : null);
    if (nav?.onLine !== false) return false;
    return !isLocalOrigin();
  },
  onNetwork(callback) {
    const win = typeof window !== 'undefined' ? window : null;
    if (typeof win?.addEventListener !== 'function') return () => {};
    const onOnline = () => callback('online');
    const onOffline = () => callback('offline');
    win.addEventListener('online', onOnline);
    win.addEventListener('offline', onOffline);
    return () => {
      win.removeEventListener('online', onOnline);
      win.removeEventListener('offline', onOffline);
    };
  },
  // unref: in Node (tests, build scripts) a poll must never be what keeps the process alive; browsers have no unref.
  setTimer: (callback, ms) => { const id = globalThis.setTimeout(callback, ms); id?.unref?.(); return id; },
  clearTimer: id => globalThis.clearTimeout(id),
});

/** The loop itself, without React: `start()`, `stop()`, `refresh()` (ask now), `restart()` (drop backoff). `env` swaps timers, visibility, and network sources. */
export function createPoller({
  run,
  intervalMs,
  backoff,
  pauseWhenHidden = true,
  pauseWhenOffline = true,
  immediate = false,
  onError,
  env = browserEnv(),
}) {
  let started = false, busy = false, timer = null;
  let unsubscribeVisibility = null, unsubscribeNetwork = null;
  let unchanged = 0, failures = 0, wakeAgain = false, pausedForOffline = false, generation = 0;

  const hidden = () => pauseWhenHidden && env.hidden?.() === true;
  const offline = () => pauseWhenOffline && env.offline?.() === true;
  const paused = () => hidden() || offline();
  const clear = () => { if (timer !== null) { env.clearTimer(timer); timer = null; } };

  const schedule = (result) => {
    clear();
    if (!started || paused()) {
      if (started && offline()) pausedForOffline = true;
      return;
    }
    const state = { unchanged, running: !!result?.running, failed: failures > 0, failures, result };
    const delay = backoff
      ? backoff(intervalMs, state)
      : (failures > 0 ? failureBackoffDelay(intervalMs, failures) : intervalMs);
    timer = env.setTimer(tick, Number.isFinite(delay) && delay > 0 ? delay : intervalMs);
  };

  async function tick() {
    timer = null;
    if (!started || busy || paused()) {
      if (started && !busy && offline()) pausedForOffline = true;
      return;
    }
    const gen = generation;
    busy = true;
    let result;
    let threw = false;
    try { result = await run(); } catch (error) {
      threw = true;
      if (gen === generation) onError?.(error);
    }
    if (gen !== generation) return;
    busy = false;
    const failed = threw || result?.failed === true;
    failures = failed ? failures + 1 : 0;
    unchanged = !failed && result?.unchanged === true ? unchanged + 1 : 0;
    // The page came back, network returned, or refresh arrived while this call was in flight: ask once more at once instead of waiting out the interval.
    if (wakeAgain && started && !paused()) { wakeAgain = false; clear(); timer = env.setTimer(tick, 0); return; }
    wakeAgain = false;
    schedule(result);
  }

  const wakeNow = () => {
    if (paused()) {
      if (offline()) pausedForOffline = true;
      clear();
      return;
    }
    if (!busy) { clear(); void tick(); }
    else wakeAgain = true;
  };

  return {
    start() {
      if (started) return;
      started = true;
      pausedForOffline = offline();
      if (pauseWhenHidden && typeof env.onVisibility === 'function') {
        unsubscribeVisibility = env.onVisibility(() => {
          if (!started) return;
          wakeNow();
        });
      }
      if (pauseWhenOffline && typeof env.onNetwork === 'function') {
        unsubscribeNetwork = env.onNetwork((kind) => {
          if (!started) return;
          if (offline()) {
            pausedForOffline = true;
            clear();
            return;
          }
          const wasPausedOffline = pausedForOffline;
          pausedForOffline = false;
          if (kind === 'offline') return;
          if (!wasPausedOffline && failures === 0 && (timer !== null || busy)) return;
          failures = 0;
          wakeNow();
        });
      }
      if (paused()) return;
      if (immediate) void tick(); else schedule();
    },
    stop() {
      generation += 1;
      started = false;
      busy = false;
      pausedForOffline = false;
      unchanged = 0;
      failures = 0;
      wakeAgain = false;
      clear();
      unsubscribeVisibility?.();
      unsubscribeVisibility = null;
      unsubscribeNetwork?.();
      unsubscribeNetwork = null;
    },
    /** Ask now and restart the wait; a call already in flight queues one immediate follow-up instead of dropping the request. */
    refresh() {
      if (!started || paused()) return;
      if (busy) { wakeAgain = true; return; }
      clear();
      return tick();
    },
    /** Forget the unchanged/failure streak and wait the base interval again, without asking now (something new is on screen: the practice page's next question). */
    restart() {
      unchanged = 0;
      failures = 0;
      if (!busy) schedule();
    },
  };
}

/**
 * Call `fn` every `intervalMs` while `enabled`. Returns `{ refresh }` to ask outside the rhythm and `{ restart }` to drop a backoff.
 * `immediate` also asks once when polling starts. `backoff: true` is the standard table. `fn` and `backoff` may change between renders without restarting the loop.
 */
export function usePolling(fn, { intervalMs, enabled = true, pauseWhenHidden = true, pauseWhenOffline = true, immediate = false, backoff, onError } = {}) {
  const latest = useRef({ fn, backoff, onError });
  const poller = useRef(null);
  useEffect(() => { latest.current = { fn, backoff, onError }; });
  useEffect(() => {
    if (!enabled || !(intervalMs > 0)) return undefined;
    const loop = createPoller({
      run: () => latest.current.fn(),
      intervalMs,
      pauseWhenHidden,
      pauseWhenOffline,
      immediate,
      backoff: (base, state) => {
        const rule = latest.current.backoff;
        if (!rule) return state.failures > 0 ? failureBackoffDelay(base, state.failures) : base;
        return (rule === true ? backoffDelay : rule)(base, state);
      },
      onError: error => latest.current.onError?.(error),
    });
    poller.current = loop;
    loop.start();
    return () => { loop.stop(); if (poller.current === loop) poller.current = null; };
  }, [enabled, intervalMs, pauseWhenHidden, pauseWhenOffline, immediate]);
  return useMemo(() => ({
    refresh: () => poller.current?.refresh(),
    restart: () => poller.current?.restart(),
  }), []);
}
