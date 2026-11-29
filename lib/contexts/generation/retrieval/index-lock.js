import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import lockfile from 'proper-lockfile';
import { canonicalPathKey } from '../../../store-lock.js';
import { RetrievalError } from '../../../retrieval.js';
import { INDEX_TEXT } from '../../../retrieval-messages.js';

/* The lock of the search index, `<retrieval home>/.index.lock`: one writer at a time among the programs on this computer that write the index
   (DSH, StudyHub Desktop). This is its only implementation, so every layer that wants the lock calls it, and a caller that already holds it (a build
   asking its host to write a page) goes straight in. A second implementation does not know who holds the first one's: the desktop host had its own,
   and a desktop build waited for itself until the write's time limit (2026-11-29). */

export const INDEX_LOCK_DEFAULTS = Object.freeze({
  stale: 30_000,
  update: 10_000,
  /** How long a writer waits for another one: the first build of a big course takes minutes. The wait is shown and can be stopped. */
  retries: Object.freeze({ retries: 200, factor: 1.5, minTimeout: 200, maxTimeout: 5_000, maxRetryTime: 15 * 60 * 1000, randomize: true }),
});

export const indexLockFile = retrievalDir => join(resolve(retrievalDir), '.index.lock');

const lines = new Map(); // directory key -> { tail, open }: this process's writers, in order
const holding = new AsyncLocalStorage(); // directory key -> { held }: what the current call chain holds

function abortError(signal) {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  return Object.assign(new Error('Retrieval index operation aborted'), { name: 'AbortError', code: 'ABORT_ERR' });
}

/** `promise`, or the abort of `signal` if that comes first. */
function untilAborted(promise, signal) {
  if (!signal) return promise;
  return new Promise((done, fail) => {
    const onAbort = () => fail(abortError(signal));
    if (signal.aborted) { onAbort(); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(done, fail).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** What Windows answers while another program is removing a lock folder. It passes, so a few more tries are made; it is not another writer. */
const PASSING = new Set(['EPERM', 'EBUSY']);
const PASSING_TRIES = 5;

/** The lock file, waited for while another program holds it. */
async function lockOnDisk(directory, { stale, update, retries, signal, announce, fs }) {
  const wait = { ...INDEX_LOCK_DEFAULTS.retries, ...retries };
  const deadline = Date.now() + wait.maxRetryTime;
  for (let attempt = 0, passed = 0; ; attempt++) {
    if (signal?.aborted) throw abortError(signal);
    try {
      return await lockfile.lock(directory, { lockfilePath: indexLockFile(directory), realpath: false, stale, update, retries: 0, ...(fs ? { fs } : {}) });
    } catch (error) {
      const taken = error?.code === 'ELOCKED';
      if (!taken && !(PASSING.has(error?.code) && ++passed <= PASSING_TRIES)) throw error;
      const left = deadline - Date.now();
      if (attempt >= wait.retries || left <= 0) throw taken ? new RetrievalError('retrieval-index-locked', INDEX_TEXT.locked) : error;
      if (taken) announce();
      const pause = Math.min(wait.maxTimeout, wait.minTimeout * wait.factor ** attempt * (wait.randomize ? 1 + Math.random() : 1));
      await delay(Math.min(left, Math.round(pause)), undefined, { signal }).catch(() => { throw abortError(signal); });
    }
  }
}

/**
 * Run `work()` while holding the lock of the index in `retrievalDir`. A call made inside `work`, however deep, runs at once.
 * `onWait()` is called once, before the first wait for another writer; aborting `signal` ends a wait at once. `fs` replaces the file system the
 * lock folder is made with (tests).
 */
export function lockIndexDirectory(work, { retrievalDir, signal, stale = INDEX_LOCK_DEFAULTS.stale, update = INDEX_LOCK_DEFAULTS.update, retries, onWait = () => {}, fs }) {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  const directory = resolve(retrievalDir), key = canonicalPathKey(directory), held = holding.getStore();
  // `held` is false once its owner gave the lock back: a callback that outlived the owner takes the lock like anyone else.
  if (held?.get(key)?.held) return Promise.resolve().then(work);
  const line = lines.get(key) ?? { tail: Promise.resolve(), open: 0 };
  lines.set(key, line);
  const ahead = line.tail, behindSomeone = line.open > 0;
  line.open++;
  let announced = false;
  const announce = () => { if (!announced) { announced = true; onWait(); } };
  const turn = (async () => {
    try {
      if (behindSomeone) announce();
      await untilAborted(ahead, signal);
      if (signal?.aborted) throw abortError(signal);
      await mkdir(directory, { recursive: true });
      const release = await lockOnDisk(directory, { stale, update, retries, signal, announce, fs });
      const own = { held: true };
      try {
        if (signal?.aborted) throw abortError(signal);
        return await holding.run(new Map(held).set(key, own), work);
      } finally {
        own.held = false;
        await release().catch(() => {});
      }
    } finally { line.open--; }
  })();
  // The next in line waits for this writer and the one ahead of it: a waiter that gave up does not let a later one past the holder.
  const tail = line.tail = Promise.allSettled([ahead, turn]).then(() => {});
  void tail.then(() => { if (line.tail === tail && line.open === 0) lines.delete(key); });
  return turn;
}
