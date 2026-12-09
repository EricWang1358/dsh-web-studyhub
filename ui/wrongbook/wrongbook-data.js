// One page of this view holds ten pages of the service (which gives at most 100), so a filter sees every mistake of a normal library.
export const FETCH_LIMIT = 100;
export const RECOMMENDATION_LIMIT = 10;
export const PAGE_SIZE = 1000;
export const PAGE_FETCH_CONCURRENCY = 4;
const DETAIL_FETCH_CONCURRENCY = 4;
export const PAGE_CACHE_LIMIT = 12;
const DETAIL_CACHE_LIMIT = 200;
export const POLL_MS = 2500;

/**
 * Fetch one WrongBook UI page (up to `pageSize` items) without a 10x serial waterfall:
 * read the first chunk to learn `total`, then fetch any remaining chunks with bounded concurrency while keeping offset order.
 */
export async function fetchWrongBookPage(call, {
  scope = {},
  view = "weak",
  page = 0,
  pageSize = PAGE_SIZE,
  fetchLimit = FETCH_LIMIT,
  concurrency = PAGE_FETCH_CONCURRENCY,
  isStale = () => false,
} = {}) {
  const baseOffset = page * pageSize;
  const first = await call("wrongbook", { ...scope, view, offset: baseOffset, limit: fetchLimit });
  const firstItems = Array.isArray(first?.items) ? first.items : [];
  if (isStale() || !firstItems.length) return { ...first, items: [...firstItems] };
  const wanted = Math.min(pageSize, Math.max(0, (first?.total || 0) - baseOffset));
  if (firstItems.length >= wanted) return { ...first, items: [...firstItems] };

  const step = Math.min(fetchLimit, firstItems.length);
  const offsets = [];
  for (let rel = firstItems.length; rel < wanted; rel += step) {
    offsets.push(baseOffset + rel);
  }
  const chunks = new Array(offsets.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), offsets.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < offsets.length && !isStale()) {
      const idx = cursor++;
      const more = await call("wrongbook", { ...scope, view, offset: offsets[idx], limit: fetchLimit });
      chunks[idx] = Array.isArray(more?.items) ? more.items : [];
    }
  });
  await Promise.all(workers);
  if (isStale()) return { ...first, items: [...firstItems] };

  const found = [...firstItems];
  for (const chunk of chunks) {
    if (!chunk?.length) break;
    found.push(...chunk);
  }
  return { ...first, items: found };
}

/**
 * Concurrency-limited + LRU-cached loader for `wrongbook.detail`, eliminating thundering-herd bursts
 * when expanding a group of rows and serving repeated expansions from memory.
 */
export function createWrongDetailLoader({ call, concurrency = DETAIL_FETCH_CONCURRENCY, maxCache = DETAIL_CACHE_LIMIT } = {}) {
  const cache = new Map();
  const inflight = new Map();
  const queue = [];
  let active = 0;

  const getCached = (key) => {
    if (!cache.has(key)) return undefined;
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value);
    return value;
  };

  const setCached = (key, value) => {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, value);
    while (cache.size > maxCache) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  };

  const pump = () => {
    while (active < Math.max(1, concurrency) && queue.length > 0) {
      const job = queue.shift();
      active += 1;
      Promise.resolve()
        .then(() => call("wrongbook.detail", job.args))
        .then((detail) => {
          setCached(job.key, detail);
          inflight.delete(job.key);
          job.resolve(detail);
        })
        .catch((error) => {
          inflight.delete(job.key);
          job.reject(error);
        })
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  };

  const load = (key, args) => {
    const cached = getCached(key);
    if (cached !== undefined) return Promise.resolve(cached);
    if (inflight.has(key)) return inflight.get(key);
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    inflight.set(key, promise);
    queue.push({ key, args, resolve, reject });
    pump();
    return promise;
  };

  const clear = () => {
    cache.clear();
  };

  return { getCached, load, clear };
}
// How often the open page asks whether the list changed (one row is read; the whole list only when it did). It slows down by itself while nothing moves.
export const WATCH_MS = 8000;
