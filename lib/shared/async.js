// @ts-check
/* Pure, browser-safe zero-dependency async helpers shared across lib/ modules (#2044). */

/**
 * Wait `ms` milliseconds, optionally aborting immediately with `signal.reason`.
 * Cleans up its `abort` listener upon normal completion and clears its timer on abort.
 * @param {number} ms
 * @param {AbortSignal} [signal]
 * @returns {Promise<void>}
 */
export const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(signal.reason);
  const onAbort = () => {
    clearTimeout(timer);
    reject(signal.reason);
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener('abort', onAbort);
    resolve();
  }, ms);
  signal?.addEventListener('abort', onAbort, { once: true });
});
