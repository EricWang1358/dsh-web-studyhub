// @ts-check
/* Shared HTTP weak-network download resilience primitives used by lib/update-install.js
   and packages/studyhub-desktop/adapters/retrieval/installer.mjs. */
import { sleep as sharedSleep } from './async.js';

export const DOWNLOAD_IDLE_TIMEOUT_MS = 30 * 1000;
export const DOWNLOAD_ATTEMPTS = 4;
export const RETRY_DELAYS_MS = Object.freeze([200, 600, 1500]);
export const MAX_RETRY_AFTER_MS = 15 * 1000;
export const RETRYABLE_HTTP = new Set([408, 429, 500, 502, 503, 504]);

/** @param {number} ms @param {AbortSignal} [signal] */
export const defaultDownloadSleep = (ms, signal) => sharedSleep(ms, signal);
export const defaultAbortError = () => Object.assign(new Error('download aborted'), { name: 'AbortError', detail: 'aborted' });
export const defaultTimeoutError = () => Object.assign(new Error('download stream stalled'), { name: 'TimeoutError' });

/** @param {any} response @param {string} name @returns {string | null} */
export function headerOf(response, name) {
  return typeof response?.headers?.get === 'function' ? response.headers.get(name) : null;
}

/** @param {any} response @returns {string | null} */
export function strongEtagOf(response) {
  const tag = headerOf(response, 'etag');
  return tag && !tag.startsWith('W/') ? tag : null;
}

/** @param {any} response @returns {Promise<void>} */
export function cancelResponseBody(response) {
  return typeof response?.body?.cancel === 'function'
    ? response.body.cancel().catch(() => {})
    : Promise.resolve();
}

/** @param {number} timeoutMs @param {AbortSignal | null | undefined} [signal] */
export function attemptSignal(timeoutMs, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([timeout, signal]) : timeout;
}

/** @param {any} error @returns {boolean} */
export function isTimeoutError(error) {
  if (!error) return false;
  const name = String(error.name || error.cause?.name || '');
  const text = String(error.message || error.cause?.message || '');
  return name === 'TimeoutError' || name === 'AbortError' || /timeout|timed out|UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT/i.test(text);
}

/** @param {string | number | null | undefined} header @param {number} nowMs @param {number} maxMs @returns {number | null} */
export function parseRetryAfterMs(header, nowMs, maxMs) {
  if (header === null || header === undefined) return null;
  const text = String(header).trim();
  if (!text) return null;
  const cap = Math.max(0, maxMs);
  if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) {
    const seconds = Number(text);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return Math.min(Math.round(seconds * 1000), cap);
  }
  const targetMs = Date.parse(text);
  if (!Number.isFinite(targetMs)) return null;
  const deltaMs = targetMs - nowMs;
  if (deltaMs < 0) return null;
  return Math.min(deltaMs, cap);
}

/** @param {number} baseDelayMs @param {number | null | undefined} retryAfterMs @param {number} maxRetryAfterMs @returns {number} */
export function resolveRetryDelayMs(baseDelayMs, retryAfterMs, maxRetryAfterMs) {
  if (retryAfterMs === null || retryAfterMs === undefined) return baseDelayMs;
  return Math.min(Math.max(baseDelayMs, retryAfterMs), Math.max(0, maxRetryAfterMs));
}

/** @param {string | null | undefined} header @param {number} expectedStart @returns {{ start: number, end: number, total: number | null } | null} */
export function parse206ContentRange(header, expectedStart) {
  if (typeof header !== 'string') return null;
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start !== expectedStart || end < start) return null;
  if (total !== null && (!Number.isSafeInteger(total) || end >= total)) return null;
  return { start, end, total };
}

/** @param {string | null | undefined} header @param {number} expectedStart @returns {boolean} */
export function isValid206ContentRange(header, expectedStart) {
  return parse206ContentRange(header, expectedStart) !== null;
}

/** @param {string | null | undefined} header @returns {number | null} */
export function parseUnsatisfiedContentRangeTotal(header) {
  if (typeof header !== 'string') return null;
  const match = /^bytes\s+\*\/(\d+)$/i.exec(header.trim());
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

/**
 * Validate whether a 416 response confirms `currentSize` already holds the complete resource.
 * Defaults to strict `bytes *\/<total>` where `total === currentSize`; pass `{ allowMissing: true }`
 * only for callers with an explicit outer checksum-fallback re-download contract.
 * @param {string | null | undefined} header
 * @param {number} currentSize
 * @param {{ allowMissing?: boolean }} [options]
 * @returns {boolean}
 */
export function isComplete416Range(header, currentSize, { allowMissing = false } = {}) {
  if (header === null || header === undefined) return allowMissing;
  const trimmed = String(header).trim();
  if (!trimmed) return allowMissing;
  const total = parseUnsatisfiedContentRangeTotal(trimmed);
  return total !== null && total === currentSize;
}

/**
 * @param {(ms: number, signal?: AbortSignal) => Promise<void>} sleep
 * @param {number} ms
 * @param {AbortSignal | null | undefined} signal
 * @param {() => Error} [makeAbortError]
 * @returns {Promise<void>}
 */
export function sleepCancelable(sleep, ms, signal, makeAbortError = defaultAbortError) {
  if (sleep === defaultDownloadSleep) {
    if (signal?.aborted) return Promise.reject(makeAbortError());
    return sharedSleep(ms, signal ?? undefined).catch(() => { throw makeAbortError(); });
  }
  if (!signal) return sleep(ms);
  if (signal.aborted) return Promise.reject(makeAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(makeAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(sleep(ms)).then(
      () => { signal.removeEventListener('abort', onAbort); resolve(); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {{ idleTimeoutMs?: number, signal?: AbortSignal | null, makeAbortError?: () => Error, makeTimeoutError?: () => Error }} [options]
 * @returns {Promise<T>}
 */
export function raceChunkRead(promise, {
  idleTimeoutMs,
  signal,
  makeAbortError = defaultAbortError,
  makeTimeoutError = defaultTimeoutError,
} = {}) {
  if (signal?.aborted) {
    Promise.resolve(promise).catch(() => {});
    return Promise.reject(makeAbortError());
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @param {(v: any) => void} fn @param {any} value */
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };
    const onAbort = () => finish(reject, makeAbortError());
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    if (typeof idleTimeoutMs === 'number' && Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0) {
      timer = setTimeout(() => finish(reject, makeTimeoutError()), idleTimeoutMs);
    }
    Promise.resolve(promise).then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error),
    );
  });
}

/** @param {any} response */
export function readableBodyStream(response) {
  const body = response?.body;
  if (!body) return null;
  if (typeof body.getReader === 'function' || typeof body[Symbol.asyncIterator] === 'function') return body;
  return null;
}

/** @param {unknown} value @returns {Uint8Array} */
function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (typeof value === 'string') return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return new Uint8Array(/** @type {ArrayLike<number>} */ (value));
}

/**
 * @param {any} stream
 * @param {{ idleTimeoutMs?: number, signal?: AbortSignal | null, onChunk: (chunk: Uint8Array) => void | Promise<void>, makeAbortError?: () => Error, makeTimeoutError?: () => Error }} options
 */
export async function readStreamChunks(stream, {
  idleTimeoutMs,
  signal,
  onChunk,
  makeAbortError = defaultAbortError,
  makeTimeoutError = defaultTimeoutError,
}) {
  const reader = typeof stream.getReader === 'function' ? stream.getReader() : null;
  const iter = reader ? null : stream[Symbol.asyncIterator]();
  const cancelStream = async () => {
    if (reader) {
      await reader.cancel().catch(() => {});
    } else {
      await iter?.return?.().catch(() => {});
      await stream.cancel?.().catch(() => {});
    }
  };
  try {
    for (;;) {
      if (signal?.aborted) {
        await cancelStream();
        throw makeAbortError();
      }
      let next;
      try {
        next = await raceChunkRead(reader ? reader.read() : iter.next(), {
          idleTimeoutMs, signal, makeAbortError, makeTimeoutError,
        });
      } catch (error) {
        await cancelStream();
        throw error;
      }
      if (next.done) return;
      try {
        const chunk = toBytes(next.value);
        await onChunk(chunk);
      } catch (error) {
        await cancelStream();
        throw error;
      }
    }
  } finally {
    if (reader) {
      try { reader.releaseLock(); } catch { /* already released or errored */ }
    }
  }
}
