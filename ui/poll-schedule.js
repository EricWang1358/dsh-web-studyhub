/* How often the panel asks the host for a snapshot. While anything may be moving (a job runs, the learner just did
   something) it asks every 2.5 s as before; after the host has answered "unchanged" many times in a row it slows down,
   and the first change, or any activity in the panel, brings the quick rhythm back. A hidden panel does not ask at all
   (App.jsx skips the tick). An unchanged answer is one stat on the host, so this saves requests, not CPU. */

export const POLL_FAST_MS = 2500;
/** [unchanged answers in a row, delay]: the first row that matches wins. */
export const POLL_BACKOFF = Object.freeze([[48, 10000], [12, 5000]]);
/** Ceiling for consecutive-failure exponential backoff; a slower base interval keeps its own base. */
export const FAILURE_BACKOFF_MAX_MS = 30000;

/**
 * Exponential backoff for consecutive poll failures.
 * The first failure (`failures === 1`) keeps `intervalMs` so a single transient glitch recovers promptly;
 * subsequent failures double (2x, 4x, 8x, ...) up to `Math.max(maxMs, intervalMs)`.
 */
export function failureBackoffDelay(intervalMs, failures = 0, maxMs = FAILURE_BACKOFF_MAX_MS) {
  if (!(failures > 0)) return intervalMs;
  const ceiling = Math.max(maxMs, intervalMs);
  const exponent = Math.min(Math.max(0, failures - 1), 30);
  return Math.min(ceiling, Math.round(intervalMs * 2 ** exponent));
}

const failureStreak = (failed, failures) => (failures > 0 ? failures : (failed ? 1 : 0));

/** The same table for a poll that does not run at POLL_FAST_MS: the base interval scaled by the row's delay (usePolling's `backoff`). */
export function backoffDelay(intervalMs, { unchanged = 0, running = false, failed = false, failures = 0 } = {}) {
  const failCount = failureStreak(failed, failures);
  if (failCount > 0) return failureBackoffDelay(intervalMs, failCount);
  if (running) return intervalMs;
  for (const [streak, delay] of POLL_BACKOFF) if (unchanged >= streak) return Math.round(intervalMs * delay / POLL_FAST_MS);
  return intervalMs;
}

/** The practice page's poll of the open question (#1011): its own interval while anything may move (a helper task runs on the question), half as fast again
    after each unchanged answer, never slower than every 30 s. A usePolling `backoff`. */
export const REVIEW_POLL_MAX_MS = 30000;
export function reviewPollDelay(intervalMs, { unchanged = 0, running = false, failed = false, failures = 0 } = {}) {
  const failCount = failureStreak(failed, failures);
  if (failCount > 0) return failureBackoffDelay(intervalMs, failCount, REVIEW_POLL_MAX_MS);
  if (running) return intervalMs;
  return Math.min(REVIEW_POLL_MAX_MS, Math.round(intervalMs * 1.5 ** Math.max(0, unchanged)));
}

/** Delay before the next poll. `running`: a job or coach task is in progress; `unchanged`: consecutive unchanged answers; `failed`/`failures`: consecutive failures. */
export function pollDelay({ unchanged = 0, running = false, failed = false, failures = 0 } = {}) {
  const failCount = failureStreak(failed, failures);
  if (failCount > 0) return failureBackoffDelay(POLL_FAST_MS, failCount);
  if (running) return POLL_FAST_MS;
  for (const [streak, delay] of POLL_BACKOFF) if (unchanged >= streak) return delay;
  return POLL_FAST_MS;
}
