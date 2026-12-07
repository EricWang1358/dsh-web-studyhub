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

/**
 * Map `items` through `worker(item, index)` with at most `concurrency` active workers.
 * Preserves input order and clamps invalid/non-positive limits to 1.
 * By default (`settleOnError: false`), fails fast on the first error without starting
 * remaining items or leaving unhandled sibling rejections. When `settleOnError: true`,
 * stops starting new items on the first error and waits for already-in-flight workers
 * to settle their current item before rethrowing the first error.
 * @template T, U
 * @param {readonly T[] | Iterable<T>} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<U> | U} worker
 * @param {{ settleOnError?: boolean }} [options]
 * @returns {Promise<U[]>}
 */
export async function mapWithConcurrency(items, concurrency, worker, { settleOnError = false } = {}) {
  if (!Array.isArray(items) && (!items || typeof items[Symbol.iterator] !== 'function')) {
    throw new TypeError('items must be an array or iterable');
  }
  if (typeof worker !== 'function') throw new TypeError('worker must be a function');
  /** @type {readonly T[]} */
  const list = Array.isArray(items) ? items : Array.from(items);
  if (!list.length) return [];
  const limit = Math.max(1, Math.min(list.length, Math.floor(concurrency) || 1));
  const results = new Array(list.length);
  let next = 0;
  let failed = false;
  let hasError = false;
  /** @type {unknown} */
  let firstError;
  const runWorker = async () => {
    while (!failed) {
      const index = next++;
      if (index >= list.length) return;
      try {
        results[index] = await worker(list[index], index);
      } catch (error) {
        failed = true;
        if (!settleOnError) throw error;
        if (!hasError) {
          hasError = true;
          firstError = error;
        }
        return;
      }
    }
  };
  await Promise.all(Array.from({ length: limit }, runWorker));
  if (hasError) throw firstError;
  return results;
}
