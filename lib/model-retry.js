/* Light 陪学 calls (rewrite, nudge, followup, translation, variants) hit the
   model in the background; a single empty reply or a provider hiccup used to
   surface as a failed task ("Model returned no text"). Retry those a couple
   of times with backoff. A timeout or a caller abort is not retried: the
   attempt already spent its whole budget, or nobody wants the answer. */

import { sleep } from './shared/async.js';

export const MODEL_RETRY_DELAYS_MS = [800, 2000];
export const MAX_RETRY_AFTER_MS = 60_000;
export const AGY_INVALID_MODEL_SELECTION = 'AGY_INVALID_MODEL_SELECTION';

const TRANSIENT =
  /Model returned no text|overloaded|rate.?limit|too many requests|temporar(il)?y|unavailable|\b(408|409|425|429|500|502|503|504|520|522|524|529)\b|ECONNRESET|ECONNREFUSED|EPIPE|socket hang up|fetch failed|network|stream (closed|ended|error)|premature/i;

const TRANSIENT_CODES = /^(EMPTY_RESPONSE|RATE_LIMIT|TRANSPORT|OVERLOADED|SERVER|SERVER_ERROR|UNAVAILABLE|STALLED)$/i;

/** Whether the error indicates provider rate limiting (handled by batch concurrency/backoff). */
export const isRateLimitError = (error) =>
  Number(error?.status) === 429 ||
  error?.code === 429 ||
  /^RATE_LIMIT$/i.test(String(error?.code || "")) ||
  /\b429\b|rate.?limit|too many requests|限流/i.test(String(error?.message || ""));

const PERMANENT_CODES = new Set(['NO_ADAPTER', 'MISSING_CREDENTIAL', 'INVALID_CREDENTIAL', 'AUTHENTICATION', 'AUTH', 'QUOTA', 'ACCOUNT_QUOTA', AGY_INVALID_MODEL_SELECTION]);

/** Failures that require a configuration or account change, or that explicitly rejected the request. */
export const isPermanentModelError = error => PERMANENT_CODES.has(String(error?.code || '').toUpperCase());

/**
 * @typedef {{code: string, modelCatalog?: 'unavailable' | 'missing' | 'listed'}} ModelFailureDiagnostic
 */

/**
 * Approved model failure facts for local task summaries and copyable reports.
 * @param {unknown} error
 * @returns {ModelFailureDiagnostic | undefined}
 */
export function modelFailureDiagnostic(error) {
  if (!error || typeof error !== 'object') return undefined;
  try {
    const code = Object.getOwnPropertyDescriptor(error, 'code')?.value;
    if (code === AGY_INVALID_MODEL_SELECTION) {
      const modelCatalog = Object.getOwnPropertyDescriptor(error, 'modelCatalog')?.value;
      return allowedCatalog(modelCatalog) ? { code, modelCatalog } : { code };
    }
    const normalized = typeof code === 'string' ? code.toUpperCase() : '';
    if (PERMANENT_CODES.has(normalized) || TRANSIENT_CODES.test(normalized) || normalized === 'MAX_TOKENS' || normalized === 'TIMEOUT') {
      return { code: normalized };
    }
    if (Object.getOwnPropertyDescriptor(error, 'name')?.value === 'TimeoutError') return { code: 'TIMEOUT' };
    return undefined;
  } catch {
    return undefined;
  }
}

function allowedCatalog(value) {
  return value === 'unavailable' || value === 'missing' || value === 'listed';
}

export function isTransientModelError(error) {
  if (!error) return false;
  if (isPermanentModelError(error)) return false;
  // A reply cut at its output cap: asking again unchanged is cut again (lib/index.js).
  if (String(error.code || "") === "MAX_TOKENS") return false;
  if (error.name === "AbortError" || error.name === "TimeoutError") return false;
  if (TRANSIENT_CODES.test(String(error.code || ""))) return true;
  if (Number(error.status) === 429 || Number(error.status) >= 500) return true;
  return TRANSIENT.test(`${error.message || ""} ${error.code || ""} ${error.status || ""}`);
}
/** Any failure of the model call itself, as opposed to a bad reply we could correct. */
export const isModelFailure = (error) =>
  !!error && (error.modelFailure === true || isPermanentModelError(error) || error.name === "TimeoutError" || error.name === "AbortError" || isTransientModelError(error));

function abortError(signal) {
  if (signal?.reason !== undefined) return signal.reason;
  if (typeof DOMException === "function") return new DOMException("The operation was aborted.", "AbortError");
  return Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
}

/** Compute retry backoff honoring capped `error.retryAfterMs` and bounded jitter (via injectable `random` seam). */
export function computeRetryDelayMs(baseDelayMs, error, { maxRetryAfterMs = MAX_RETRY_AFTER_MS, random = Math.random } = {}) {
  const rawRandom = typeof random === "function" ? Number(random()) : Math.random();
  const r = Number.isFinite(rawRandom) ? Math.min(1, Math.max(0, rawRandom)) : 0.5;
  const safeBase = Number.isFinite(Number(baseDelayMs)) ? Math.max(0, Number(baseDelayMs)) : 0;
  const jitteredBase = Math.round(safeBase * (0.75 + 0.25 * r));
  const cap = Number.isFinite(Number(maxRetryAfterMs)) && Number(maxRetryAfterMs) >= 0 ? Number(maxRetryAfterMs) : MAX_RETRY_AFTER_MS;
  const rawRetryAfter = Number(error?.retryAfterMs);
  if (!Number.isFinite(rawRetryAfter) || rawRetryAfter <= 0) return jitteredBase;
  const bounded = Math.min(cap, rawRetryAfter);
  const retryAfterWait = Math.min(cap, Math.round(bounded + Math.min(1000, bounded * 0.25) * r));
  return Math.max(jitteredBase, retryAfterWait);
}

/** Call fn, retrying transient model failures after each delay in turn. `skip(error)` names failures the caller handles itself (not retried here). */
export async function withModelRetry(
  fn,
  { delays = MODEL_RETRY_DELAYS_MS, skip = () => false, signal, maxRetryAfterMs = MAX_RETRY_AFTER_MS, random = Math.random } = {},
) {
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) throw abortError(signal);
    try {
      return await fn(attempt);
    } catch (error) {
      if (signal?.aborted || attempt >= delays.length || !isTransientModelError(error) || skip(error)) {
        if (attempt > 0 && error && typeof error === "object") error.attempts = attempt + 1;
        throw error;
      }
      const waitMs = computeRetryDelayMs(delays[attempt], error, { maxRetryAfterMs, random });
      await sleep(waitMs, signal);
    }
  }
}

/** Learner-facing wording for a background model failure. */
export function modelFailureMessage(error) {
  const message = String(error?.message || error || "");
  const tries = error?.attempts > 1 ? `，已自动重试 ${error.attempts - 1} 次` : "";
  if (String(error?.code || "") === "MAX_TOKENS") return "模型这次没有返回内容：还没写出答案就用完了输出上限（多半是想得太久），可以把推理调低再试";
  if (/Model returned no text/i.test(message)) return `模型这次没有返回内容${tries}`;
  if (error?.name === "TimeoutError" || /timed? ?out|aborted/i.test(message)) return "模型长时间没有响应（请求超时），可以稍后重试";
  if (/RATE_LIMIT/i.test(error?.code || "") || Number(error?.status) === 429) return `模型请求太频繁，被限流了${tries}`;
  if (isTransientModelError(error)) return `模型服务暂时不可用${tries}`;
  return message.slice(0, 200);
}

/** Error for a stream that ended with a provider `error`/`aborted` finish. */
export function streamFailure(finish, { timedOut = false, timeoutMs = 0 } = {}) {
  if (timedOut) {
    const error = new Error(`Model timed out after ${Math.round(timeoutMs / 1000)}s`);
    error.name = "TimeoutError";
    return error;
  }
  const failure = finish?.failure || {};
  const error = new Error(failure.message || `Model stream ${finish?.kind || "failed"}`);
  if (finish?.kind === "aborted") error.name = "AbortError";
  if (failure.code) error.code = failure.code;
  if (failure.status) error.status = failure.status;
  if (failure.providerRetryAfterMs) error.retryAfterMs = failure.providerRetryAfterMs;
  return error;
}

/**
 * Start one attempt; if it has produced no chunk at all after hedgeMs, start a
 * second one in parallel and keep whichever answers first (the other is
 * aborted). A stalled provider request usually stays stalled, while a fresh
 * one is served normally. run(signal, onChunk) resolves to the reply text.
 */
export function hedgeFirstChunk(run, { hedgeMs = 15000, signal } = {}) {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const attempts = [];
    let settled = false,
      streaming = false,
      leader = null,
      timer = null;
    const abortOthers = (winner, reason) => {
      for (const a of attempts) {
        if (a !== winner && !a.done && !a.controller.signal.aborted) {
          a.abortedByHedge = true;
          a.controller.abort(reason);
        }
      }
    };
    const onCallerAbort = () => finish(reject, abortError(signal), undefined, abortError(signal));
    const finish = (fn, value, winner, abortReason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onCallerAbort);
      abortOthers(winner, abortReason);
      fn(value);
    };
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    const launch = () => {
      if (settled || signal?.aborted) return;
      const attempt = { controller: new AbortController(), done: false, abortedByHedge: false, error: null };
      attempts.push(attempt);
      let invocation;
      try {
        invocation = Promise.resolve(run(attempt.controller.signal, () => {
          if (settled || attempt.controller.signal.aborted) return;
          if (!streaming) {
            streaming = true;
            leader = attempt;
            clearTimeout(timer);
            // Stop any slower hedged request as soon as the first real chunk arrives to avoid double billing.
            abortOthers(attempt);
          }
        }));
      } catch (error) {
        invocation = Promise.reject(error);
      }
      invocation.then(
        (text) => finish(resolve, text, attempt),
        (error) => {
          attempt.done = true;
          attempt.error = error;
          // Another attempt still running may yet answer; wait for it.
          if (attempts.every((a) => a.done)) {
            const primaryError = leader?.error ?? attempts.find((a) => !a.abortedByHedge && a.error)?.error ?? error;
            finish(reject, primaryError);
          }
        },
      );
    };
    launch();
    if (!settled && !streaming) {
      timer = setTimeout(() => {
        if (!settled && !streaming && !attempts[0]?.done) launch();
      }, hedgeMs);
    }
  });
}
