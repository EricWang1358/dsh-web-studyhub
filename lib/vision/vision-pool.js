// @ts-check
/* Dual-controlled concurrency & in-flight byte pool for Luxury Vision requests:
   - Dual semaphore: concurrency slots + bounded in-flight image bytes (default 16 MiB),
     with single oversized-item fast-pass when inFlightBytes === 0 (deadlock-free) and
     early byte release immediately after request serialization.
   - AIMD rate-limit control: multiplicative decrease on 429/rate-limit, honoring Retry-After,
     and additive probe recovery after clean successes.
   - Consecutive-failure circuit breaker (deadRun = 6 -> VISION_CIRCUIT_OPEN), isolating
     single-image permanent rejections (IMAGE_PAYLOAD_REJECTED) so one bad image never trips the run.
   - Per-task no-progress silence watchdog (silentMs = 180_000 -> VISION_TIMEOUT). */

import { defaultBackoff, isLimitError } from '../audio-pool.js';
import { sleep } from '../shared/async.js';
import { createVisionError } from './ports.js';

export const DEFAULT_MAX_SLOTS = 4;
export const DEFAULT_MAX_IN_FLIGHT_BYTES = 16 * 1024 * 1024;
export const DEFAULT_DEAD_RUN = 6;
export const DEFAULT_SILENT_MS = 180_000;
export const DEFAULT_MAX_RETRY_AFTER_MS = 30_000;

/**
 * Parse an HTTP `Retry-After` header value (seconds or HTTP-Date) into non-negative milliseconds, or `undefined`.
 * @param {unknown} value
 * @param {number} [nowMs]
 * @returns {number | undefined}
 */
export function parseRetryAfterMs(value, nowMs = Date.now()) {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : undefined;
  }
  if (!/[A-Za-z]/.test(trimmed)) return undefined;
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.max(0, Math.round(timestamp - nowMs));
}

/**
 * Extract a provider-supplied Retry-After duration in ms from an error object, or `undefined`.
 * @param {unknown} error
 * @param {number} [nowMs]
 * @returns {number | undefined}
 */
export function extractRetryAfterMs(error, nowMs = Date.now()) {
  if (!error || typeof error !== 'object') return undefined;
  const err = /** @type {Record<string, unknown>} */ (error);
  if (typeof err.retryAfterMs === 'number' && Number.isFinite(err.retryAfterMs) && err.retryAfterMs >= 0) {
    return Math.round(err.retryAfterMs);
  }
  const direct = parseRetryAfterMs(err.retryAfter, nowMs);
  if (direct !== undefined) return direct;
  const headers = /** @type {{ get?: (name: string) => unknown, [key: string]: unknown } | undefined} */ (err.headers);
  if (headers && typeof headers === 'object') {
    const raw = typeof headers.get === 'function'
      ? headers.get('retry-after')
      : (headers['retry-after'] ?? headers['Retry-After']);
    return parseRetryAfterMs(raw, nowMs);
  }
  return undefined;
}

/**
 * Whether an error represents a provider rate-limit / 429 refusal eligible for AIMD backoff.
 * @param {unknown} error
 * @returns {boolean}
 */
export function isVisionRateLimitError(error) {
  if (!error || typeof error !== 'object') return false;
  const err = /** @type {{ code?: unknown }} */ (error);
  return err.code === 'VISION_RATE_LIMITED' || isLimitError(error);
}

/**
 * Consecutive-failure circuit breaker for Vision runs.
 * Trips after `deadRun` consecutive qualifying failures with `VISION_CIRCUIT_OPEN`.
 * Single-image permanent rejections (`IMAGE_PAYLOAD_REJECTED`) are ignored by default so one corrupt image never aborts the batch.
 * @param {{ deadRun?: number, ignoreCodes?: readonly string[] }} [options]
 */
export function createBreaker({ deadRun = DEFAULT_DEAD_RUN, ignoreCodes = ['IMAGE_PAYLOAD_REJECTED'] } = {}) {
  if (!Number.isSafeInteger(deadRun) || deadRun < 1) {
    throw new TypeError(`deadRun must be a positive integer (got ${String(deadRun)})`);
  }
  const ignored = new Set(ignoreCodes);
  let consecutiveFailures = 0;
  /** @type {(Error & { code: 'VISION_CIRCUIT_OPEN' }) | null} */
  let tripped = null;

  return {
    get tripped() { return tripped; },
    get consecutiveFailures() { return consecutiveFailures; },
    recordSuccess() {
      if (!tripped) consecutiveFailures = 0;
    },
    /** @param {unknown} error */
    recordFailure(error) {
      if (tripped) return tripped;
      const errCode = error && typeof error === 'object' ? String(/** @type {{ code?: unknown }} */ (error).code ?? '') : '';
      if (errCode && ignored.has(errCode)) return null;
      consecutiveFailures += 1;
      if (consecutiveFailures < deadRun) return null;
      tripped = /** @type {Error & { code: 'VISION_CIRCUIT_OPEN' }} */ (createVisionError(
        'VISION_CIRCUIT_OPEN',
        `Vision circuit opened after ${consecutiveFailures} consecutive failures`,
        { consecutiveFailures, cause: error },
      ));
      return tripped;
    },
    reset() {
      consecutiveFailures = 0;
      tripped = null;
    },
  };
}

/**
 * No-progress silence watchdog for a single Vision call.
 * Armed via `start()`, reset via `touch()` (or gateway `output` callbacks), and always cleaned up via `clear()`.
 * Fires `AbortController.abort(VISION_TIMEOUT)` when silent for `ms` milliseconds.
 * @param {number} [ms]
 * @param {{ onTimeout?: (reason: Error) => void }} [options]
 */
export function watchSilence(ms = DEFAULT_SILENT_MS, { onTimeout } = {}) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    throw new TypeError(`silentMs must be a non-negative finite number (got ${String(ms)})`);
  }
  const controller = new AbortController();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let cleared = false;
  /** @type {(Error & { code: 'VISION_TIMEOUT' }) | null} */
  let reason = null;

  const arm = () => {
    if (cleared || controller.signal.aborted || ms <= 0) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (cleared || controller.signal.aborted) return;
      reason = /** @type {Error & { code: 'VISION_TIMEOUT' }} */ (createVisionError(
        'VISION_TIMEOUT',
        `Vision request produced no progress for ${ms} ms`,
        { silentMs: ms, reason: 'model-silent' },
      ));
      controller.abort(reason);
      onTimeout?.(reason);
    }, ms);
  };

  const clear = () => {
    cleared = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return {
    signal: controller.signal,
    get fired() { return reason !== null; },
    get reason() { return reason; },
    start: arm,
    touch: arm,
    clear,
    output: { open: arm, append: arm, reasoning: arm, close: clear },
  };
}

/**
 * Create a Vision execution pool combining concurrency slots, an in-flight byte semaphore,
 * AIMD 429 backoff (honoring Retry-After), a consecutive-failure circuit breaker, and a silence watchdog.
 * @param {{
 *   maxSlots?: number,
 *   floor?: number,
 *   maxInFlightBytes?: number,
 *   deadRun?: number,
 *   silentMs?: number,
 *   probeAfter?: number,
 *   maxRateLimitRetries?: number,
 *   maxRetryAfterMs?: number,
 *   backoff?: (attempt: number) => number,
 *   sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>,
 *   now?: () => number,
 *   onChange?: (state: ReturnType<typeof Object>) => void,
 *   onWait?: (event: { phase: 'start' | 'end', attempt: number, slot: number, ms: number, retryAfterMs: number | undefined }) => void,
 * }} [options]
 */
export function createVisionPool({
  maxSlots = DEFAULT_MAX_SLOTS,
  floor = 1,
  maxInFlightBytes = DEFAULT_MAX_IN_FLIGHT_BYTES,
  deadRun = DEFAULT_DEAD_RUN,
  silentMs = DEFAULT_SILENT_MS,
  probeAfter = 4,
  maxRateLimitRetries = 6,
  maxRetryAfterMs = DEFAULT_MAX_RETRY_AFTER_MS,
  backoff = defaultBackoff,
  sleepFn = sleep,
  now = Date.now,
  onChange = () => {},
  onWait = () => {},
} = {}) {
  if (!Number.isSafeInteger(maxSlots) || maxSlots < 1) {
    throw new TypeError(`maxSlots must be a positive integer (got ${String(maxSlots)})`);
  }
  if (!Number.isSafeInteger(floor) || floor < 1 || floor > maxSlots) {
    throw new TypeError(`floor must be an integer in [1, maxSlots] (got ${String(floor)})`);
  }
  if (typeof maxInFlightBytes !== 'number' || !Number.isFinite(maxInFlightBytes) || maxInFlightBytes < 1) {
    throw new TypeError(`maxInFlightBytes must be a positive finite number (got ${String(maxInFlightBytes)})`);
  }
  if (!Number.isSafeInteger(probeAfter) || probeAfter < 1) {
    throw new TypeError(`probeAfter must be a positive integer (got ${String(probeAfter)})`);
  }
  if (!Number.isSafeInteger(maxRateLimitRetries) || maxRateLimitRetries < 0) {
    throw new TypeError(`maxRateLimitRetries must be a non-negative integer (got ${String(maxRateLimitRetries)})`);
  }

  const breaker = createBreaker({ deadRun });
  let effectiveSlots = maxSlots;
  let running = 0;
  let inFlightBytes = 0;
  let peakInFlightBytes = 0;
  let peakRunning = 0;
  let streak = 0;
  let epoch = 0;
  let refused = 0;
  let lowestSlots = maxSlots;
  let cooldownUntil = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let cooldownTimer = null;
  let closed = false;

  /** @type {Set<number>} */
  const slots = new Set();
  /** @type {Array<{ bytes: number, start: () => void, reject: (error: unknown) => void }>} */
  const waiting = [];

  const takeSlot = () => {
    let slot = 1;
    while (slots.has(slot)) slot += 1;
    slots.add(slot);
    return slot;
  };

  const snapshot = () => ({
    maxSlots,
    effectiveSlots,
    lowestSlots,
    running,
    peakRunning,
    maxInFlightBytes,
    inFlightBytes,
    peakInFlightBytes,
    queued: waiting.length,
    refused,
    consecutiveFailures: breaker.consecutiveFailures,
    circuitOpen: breaker.tripped !== null,
    closed,
  });

  const emit = () => onChange(snapshot());

  const clearCooldownTimer = () => {
    if (cooldownTimer !== null) {
      clearTimeout(cooldownTimer);
      cooldownTimer = null;
    }
  };

  /** @param {number} bytes */
  const canAdmit = (bytes) => {
    if (running >= effectiveSlots) return false;
    if (bytes <= 0) return true;
    if (inFlightBytes + bytes <= maxInFlightBytes) return true;
    // Oversized single-item fast-pass: admit when no other bytes are in flight to prevent deadlock.
    return bytes > maxInFlightBytes && inFlightBytes === 0;
  };

  const rejectWaiting = (error) => {
    while (waiting.length > 0) {
      const next = waiting.shift();
      next?.reject(error);
    }
  };

  const pump = () => {
    clearCooldownTimer();
    if (closed) {
      rejectWaiting(createVisionError('VISION_CIRCUIT_OPEN', 'Vision pool is closed'));
      return;
    }
    if (breaker.tripped) {
      rejectWaiting(breaker.tripped);
      return;
    }
    const remainingCooldown = cooldownUntil - now();
    if (waiting.length > 0 && remainingCooldown > 0) {
      cooldownTimer = setTimeout(pump, Math.min(remainingCooldown, 2 ** 31 - 1));
      return;
    }
    while (waiting.length > 0 && canAdmit(waiting[0].bytes)) {
      const entry = waiting.shift();
      if (!entry) break;
      running += 1;
      peakRunning = Math.max(peakRunning, running);
      if (entry.bytes > 0) {
        inFlightBytes += entry.bytes;
        peakInFlightBytes = Math.max(peakInFlightBytes, inFlightBytes);
      }
      entry.start();
    }
  };

  /**
   * @param {number} bytes
   * @param {AbortSignal | undefined} signal
   * @returns {Promise<void>}
   */
  const acquire = (bytes, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    if (closed) { reject(createVisionError('VISION_CIRCUIT_OPEN', 'Vision pool is closed')); return; }
    if (breaker.tripped) { reject(breaker.tripped); return; }

    let settled = false;
    const cleanup = () => { signal?.removeEventListener('abort', onAbort); };
    const remove = (error) => {
      if (settled) return;
      settled = true;
      const index = waiting.indexOf(entry);
      if (index >= 0) waiting.splice(index, 1);
      cleanup();
      reject(error);
      pump();
    };
    const onAbort = () => remove(signal?.reason);
    const entry = {
      bytes,
      start: () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      },
      reject: (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    waiting.push(entry);
    pump();
  });

  /**
   * Execute `work(ctx)` inside the dual-controlled Vision pool.
   * @template T
   * @param {(ctx: {
   *   attempt: number,
   *   slot: number,
   *   signal: AbortSignal,
   *   releaseBytes: () => void,
   *   touch: () => void,
   *   output: { open: () => void, append: () => void, reasoning: () => void, close: () => void },
   * }) => Promise<T> | T} work
   * @param {{ bytes?: number, signal?: AbortSignal, silentMs?: number }} [taskOptions]
   * @returns {Promise<T>}
   */
  async function run(work, { bytes = 0, signal, silentMs: taskSilentMs = silentMs } = {}) {
    if (typeof work !== 'function') throw new TypeError('Vision pool work must be a function');
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
      throw new TypeError(`bytes must be a non-negative finite number (got ${String(bytes)})`);
    }
    const taskBytes = Math.trunc(bytes);

    for (let attempt = 0; ; attempt += 1) {
      await acquire(taskBytes, signal);
      const born = epoch;
      const slot = takeSlot();
      let bytesHeld = taskBytes;
      let bytesReleased = false;
      const releaseBytes = () => {
        if (bytesReleased) return;
        bytesReleased = true;
        if (bytesHeld > 0) {
          inFlightBytes = Math.max(0, inFlightBytes - bytesHeld);
          bytesHeld = 0;
          pump();
        }
      };

      const silence = watchSilence(taskSilentMs);
      const signals = signal ? [signal, silence.signal] : [silence.signal];
      const taskSignal = AbortSignal.any(signals);
      /** @type {{ attempt: number, slot: number, ms: number, retryAfterMs: number | undefined } | null} */
      let retryWait = null;

      try {
        silence.start();
        const result = await work({
          attempt,
          slot,
          signal: taskSignal,
          releaseBytes,
          touch: silence.touch,
          output: silence.output,
        });
        breaker.recordSuccess();
        streak += 1;
        if (streak >= probeAfter && effectiveSlots < maxSlots) {
          effectiveSlots += 1;
          streak = 0;
          emit();
        }
        return result;
      } catch (rawError) {
        if (signal?.aborted && !silence.fired) throw signal.reason ?? rawError;
        const error = silence.fired && silence.reason ? silence.reason : rawError;

        if (isVisionRateLimitError(error)) {
          refused += 1;
          streak = 0;
          if (born === epoch && effectiveSlots > floor) {
            effectiveSlots = Math.max(floor, Math.floor(effectiveSlots / 2));
            lowestSlots = Math.min(lowestSlots, effectiveSlots);
            epoch += 1;
          }
          emit();

          const retryAfterMs = extractRetryAfterMs(error, now());
          if (attempt < maxRateLimitRetries) {
            const rawWait = retryAfterMs !== undefined ? retryAfterMs : backoff(attempt);
            const waitMs = Math.max(0, Math.min(maxRetryAfterMs, Math.round(rawWait)));
            cooldownUntil = Math.max(cooldownUntil, now() + waitMs);
            retryWait = { attempt, slot, ms: waitMs, retryAfterMs };
          } else {
            const exhausted = createVisionError(
              'VISION_RATE_LIMITED',
              `Vision request remained rate-limited after ${attempt + 1} attempts`,
              { cause: error, retryAfterMs, attempts: attempt + 1 },
            );
            const tripped = breaker.recordFailure(exhausted);
            if (tripped) {
              emit();
              throw tripped;
            }
            throw exhausted;
          }
        } else {
          const tripped = breaker.recordFailure(error);
          if (tripped) {
            emit();
            throw tripped;
          }
          throw error;
        }
      } finally {
        silence.clear();
        releaseBytes();
        slots.delete(slot);
        running -= 1;
        pump();
      }

      if (retryWait) {
        onWait({ phase: 'start', ...retryWait });
        try {
          await sleepFn(retryWait.ms, signal);
        } finally {
          onWait({ phase: 'end', ...retryWait });
        }
      }
    }
  }

  return {
    run,
    get state() { return snapshot(); },
    resetBreaker() {
      breaker.reset();
      emit();
    },
    close() {
      closed = true;
      clearCooldownTimer();
      rejectWaiting(createVisionError('VISION_CIRCUIT_OPEN', 'Vision pool is closed'));
      emit();
    },
  };
}
