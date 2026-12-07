// @ts-check
import { createPayloadTooLargeError } from "./transport-error.js";
/** Match DSH's Fetch RPC carrier, with only 404/405 allowing legacy fallback. */
const ROUTES = {
  native: ["/api", "study-workspace/call"],
  legacy: ["/study-workspace", "call"],
};
const missingRoute = (e) => /HTTP (404|405)\b/.test(e?.message || "");
// DSH 0.2.1 answers 403 on plugin routes to every browser that is not the owner's (remote access; @deepseek-ai/dsh-client-connection lib/index.js:829-831).
const ownerOnly = (e) => /HTTP 403\b/.test(e?.message || "");
const payloadTooLarge = (e) => /HTTP 413\b|\bToo large\b|Request body too large/i.test(e?.message || "");
const ownerOnlyError = (cause) => Object.assign(new Error("StudyHub 只对这台电脑上的 DSH 主人开放；通过远程访问打开的浏览器不能使用它。StudyHub is only available to the owner of this DSH, not to remote-access browsers."), {
  code: "STUDY_OWNER_ONLY",
  cause,
});

/** @typedef {import('../lib/types.js').StudyActionPayload} StudyActionPayload */

/**
 * One action of the panel, sent to the host (`study-workspace/call`), answering its `value`.
 * @param {Record<string, any>} connection the DSH client connection
 * @param {string} sessionId the session that asks
 * @returns {(action: string, args?: Record<string, any>) => Promise<any>}
 */
export function createStudyCall(connection, sessionId) {
  // Switch to the legacy route only after it actually answers. While the host
  // restarts, neither route exists yet; latching onto legacy then left every
  // later call failing with HTTP 405 until the page was reloaded.
  let route = "native";
  return async (action, args = {}) => {
    const signal = AbortSignal.timeout(200000),
      /** @type {StudyActionPayload} */
      payload = { sessionId, action, args };
    const send = (which) => connection.rpc.call(...ROUTES[which], payload, signal);
    let result;
    try {
      result = await send(route);
    } catch (e) {
      if (ownerOnly(e)) throw ownerOnlyError(e);
      if (payloadTooLarge(e)) throw createPayloadTooLargeError(e);
      if (!missingRoute(e)) throw e;
      const other = route === "native" ? "legacy" : "native";
      try {
        result = await send(other);
        route = other;
      } catch (fallback) {
        route = "native";
        if (ownerOnly(fallback)) throw ownerOnlyError(fallback);
        if (payloadTooLarge(fallback)) throw createPayloadTooLargeError(fallback);
        if (!missingRoute(fallback)) throw fallback;
        throw Object.assign(new Error("StudyHub 还没有启动好（DSH 可能刚重启）。等几秒再点一次。"), {
          code: "STUDY_UNAVAILABLE",
          cause: e,
        });
      }
    }
    if (!result?.ok)
      throw Object.assign(new Error(result?.error?.message || "StudyHub 的请求没有成功，也没有拿到具体原因。可以再试一次。"), { code: result?.error?.code, details: result?.error?.details });
    return result.value;
  };
}
/** Errors worth retrying on their own: the plugin route or host connection is not up yet. */
export const isTransientStudyError = (e) =>
  e?.code === "STUDY_UNAVAILABLE" || /Study connection is unavailable|Failed to fetch|NetworkError|ECONNREFUSED/i.test(e?.message || "");

const unsupportedWaitError = (e) =>
  e?.code === "STUDY_OWNER_ONLY"
  || ownerOnly(e)
  || /Unknown study action|Capability unavailable|Unknown endpoint/i.test(String(e?.message || ""));

/**
 * @typedef {{
 *   timeoutMs?: number,
 *   retryMs?: number,
 *   retryMaxMs?: number,
 *   minEmptyWaitMs?: number,
 *   doc?: { hidden?: boolean, addEventListener?: (...args: any[]) => any, removeEventListener?: (...args: any[]) => any } | null,
 *   win?: { addEventListener?: (...args: any[]) => any, removeEventListener?: (...args: any[]) => any } | null,
 *   nav?: { onLine?: boolean } | null,
 *   setTimer?: (fn: () => void, ms: number) => any,
 *   clearTimer?: (id: any) => void,
 *   now?: () => number,
 * }} LibraryEventWaitOptions
 */

/**
 * Subscribe to `study:library-changed` events over the host's authenticated `library.events.wait`
 * RPC (backed by `fs.watch` on the server, zero polling while idle). Pauses while hidden or offline,
 * backs off exponentially on transient failures or rapid non-advancing responses, and stops
 * permanently on older hosts or owner-only (HTTP 403) sessions.
 * @param {(action: string, args?: Record<string, any>) => Promise<any>} call
 * @param {LibraryEventWaitOptions} [options]
 * @returns {(onEvent: (event: Record<string, any>) => void) => () => void}
 */
export function createLibraryEventWaitSubscription(
  call,
  {
    timeoutMs = 25000,
    retryMs = 2000,
    retryMaxMs = 30000,
    minEmptyWaitMs = 250,
    doc = typeof document !== "undefined" ? document : null,
    win = typeof window !== "undefined" ? window : null,
    nav = typeof navigator !== "undefined" ? navigator : null,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    now = () => Date.now(),
  } = {},
) {
  return (onEvent) => {
    if (typeof call !== "function" || typeof onEvent !== "function") return () => {};
    let stopped = false;
    let running = false;
    let attempt = 0;
    /** @type {string | null} */
    let sinceStamp = null;
    /** @type {number | null} */
    let sinceRevision = null;
    /** @type {any} */
    let retryTimer = null;

    const clearRetry = () => {
      if (retryTimer !== null) {
        clearTimer(retryTimer);
        retryTimer = null;
      }
    };

    const hidden = () => doc?.hidden === true;
    const offline = () => nav?.onLine === false;
    const paused = () => hidden() || offline();

    const nextRetryDelay = () => {
      const base = Math.max(0, Number(retryMs) || 0);
      const cap = Math.max(base, Number(retryMaxMs) || base);
      const delay = Math.min(cap, Math.round(base * (2 ** Math.min(attempt, 10))));
      attempt += 1;
      return delay;
    };

    const scheduleRetry = () => {
      clearRetry();
      if (stopped || paused()) return;
      retryTimer = setTimer(() => {
        retryTimer = null;
        void loop();
      }, nextRetryDelay());
      retryTimer?.unref?.();
    };

    const onVisibility = () => {
      if (stopped) return;
      if (hidden()) {
        clearRetry();
        return;
      }
      if (!paused()) {
        clearRetry();
        void loop();
      }
    };

    const onOffline = () => {
      clearRetry();
    };

    const onOnline = () => {
      if (stopped) return;
      attempt = 0;
      if (!paused()) {
        clearRetry();
        void loop();
      }
    };

    const cleanup = () => {
      stopped = true;
      clearRetry();
      doc?.removeEventListener?.("visibilitychange", onVisibility);
      win?.removeEventListener?.("online", onOnline);
      win?.removeEventListener?.("offline", onOffline);
    };

    const loop = async () => {
      if (stopped || running || paused()) return;
      running = true;
      try {
        while (!stopped && !paused()) {
          /** @type {Record<string, any>} */
          const args = { timeoutMs };
          if (sinceStamp) args.sinceStamp = sinceStamp;
          if (typeof sinceRevision === "number") args.sinceRevision = sinceRevision;
          const startedAt = now();
          const result = await call("library.events.wait", args);
          if (stopped) return;
          if (!result || typeof result !== "object") {
            scheduleRetry();
            return;
          }
          const nextStamp = typeof result.stamp === "string" && result.stamp ? result.stamp : null;
          const nextRevision = Number.isSafeInteger(result.revision) ? result.revision : null;
          const advanced = (nextStamp !== null && nextStamp !== sinceStamp)
            || (nextRevision !== null && nextRevision !== sinceRevision);
          if (nextStamp !== null) sinceStamp = nextStamp;
          if (nextRevision !== null) sinceRevision = nextRevision;
          if (result.changed === true) {
            attempt = 0;
            onEvent({
              type: "study:library-changed",
              root: result.root || "",
              revision: result.revision ?? null,
              stamp: result.stamp ?? null,
              reason: result.reason || "disk",
              at: result.at || now(),
            });
            continue;
          }
          if (!advanced && (now() - startedAt) < minEmptyWaitMs) {
            scheduleRetry();
            return;
          }
          attempt = 0;
        }
      } catch (error) {
        if (stopped) return;
        if (unsupportedWaitError(error)) {
          cleanup();
          return;
        }
        scheduleRetry();
      } finally {
        running = false;
      }
    };

    doc?.addEventListener?.("visibilitychange", onVisibility);
    win?.addEventListener?.("online", onOnline);
    win?.addEventListener?.("offline", onOffline);
    void loop();

    return cleanup;
  };
}
