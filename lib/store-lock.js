import { AsyncLocalStorage } from 'node:async_hooks';
import { realpath } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

/** @typedef {import('proper-lockfile').LockOptions['retries']} StoreLockRetry */
/** @type {Promise<typeof import('proper-lockfile')> | null | undefined} */
let lockfilePromise;
const loadLockfile = () => (lockfilePromise ??= import('proper-lockfile')
  .then(mod => mod.default ?? mod, error => { lockfilePromise = null; throw error; }));

/** How long a writer waits for ANOTHER process's lock on the library: 20 tries, 100 ms growing by half each time, each wait randomised between once and twice that and
 * never over 2 s (so contenders do not retry in step): between 29 s and 32 s in all. Writers of this process never use it, they queue first. */
export const STORE_LOCK = Object.freeze({
  retry: Object.freeze({ retries: 20, factor: 1.5, minTimeout: 100, maxTimeout: 2000, randomize: true }),
  stale: 30_000,
});

/** One chain per library folder in this process: its writers go one at a time, in the order they asked, before they touch the file lock. */
/** @type {Map<string, Promise<void>>} */
const tails = new Map();
/** @type {AsyncLocalStorage<ReadonlySet<string>>} */
const holding = new AsyncLocalStorage();
/** Canonical process-local map key for a filesystem path: resolves relative segments and folds drive/path case on Windows. @param {string} root */
export const canonicalPathKey = root => (process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root));

const nativeRealpath = promisify(realpath.native);

/** @param {string} root */
async function nativeLockPath(root) {
  if (process.platform !== 'win32' || !/^[a-z]:[\\/]/i.test(root)) return null;
  const absolute = resolve(root);
  // Keep the upstream lookup for other spellings, aliases, and paths Windows cannot resolve natively.
  const canonical = await nativeRealpath(absolute).catch(() => null);
  return canonical === absolute ? canonical : null;
}

/** `work()` with the library's lock held: first this process's turn, then the file lock that arbitrates between processes (it refuses cleanly, with ELOCKED, once `retry` is spent).
 * A write started from inside another write of the same library would wait for itself for ever; it is refused at once instead.
 * `createDirectoryOnMissing` skips recursive mkdir when locking an existing directory succeeds.
 * `preferNativeRealpath` offers an equivalent OS lookup for an already canonical Windows drive path.
 * @template T
 * @param {string} root @param {() => T | PromiseLike<T>} work @param {{retry?: StoreLockRetry, createDirectoryOnMissing?: boolean, preferNativeRealpath?: boolean}} [options]
 * @returns {Promise<T>}
 */
export function withStoreLock(root, work, { retry = STORE_LOCK.retry, createDirectoryOnMissing = false, preferNativeRealpath = false } = {}) {
  const key = canonicalPathKey(root);
  if (holding.getStore()?.has(key)) return Promise.reject(Object.assign(new Error('A library write cannot start from inside another write of the same library'), { code: 'STORE_REENTRANT' }));
  const turn = (tails.get(key) ?? Promise.resolve()).then(async () => {
    if (!createDirectoryOnMissing) await mkdir(root, { recursive: true });
    const lockfile = await loadLockfile();
    const options = { realpath: true, retries: retry, stale: STORE_LOCK.stale };
    const acquire = preferNativeRealpath
      ? async () => {
        const canonical = await nativeLockPath(root);
        return canonical === null ? lockfile.lock(root, options) : lockfile.lock(canonical, { ...options, realpath: false });
      }
      : () => lockfile.lock(root, options);
    const lock = acquire();
    const release = await (createDirectoryOnMissing ? lock.catch(async (/** @type {unknown} */ error) => {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error;
      await mkdir(root, { recursive: true });
      return acquire();
    }) : lock);
    try { return await holding.run(new Set([...(holding.getStore() ?? []), key]), work); } finally { await release(); }
  });
  const tail = turn.then(() => {}, () => {});
  tails.set(key, tail);
  void tail.then(() => { if (tails.get(key) === tail) tails.delete(key); });
  return turn;
}
