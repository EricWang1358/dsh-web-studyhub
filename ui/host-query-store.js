/* The store behind ui/host-query.js: what the host reported, kept per `action + JSON(args)` for the whole page (ui-consistency #117).
   No React in here: components read it through useHostQuery, other code through fetchQuery / setQueryData / invalidate. */

export const MAX_CACHED_ENTRIES = 128;

const entries = new Map();
let storeEpoch = 0;
const keyOf = (action, args) => `${action} ${JSON.stringify(args ?? {})}`;
const IDLE = Object.freeze({ data: undefined, error: null, loading: false });

function touch(entry) {
  if (entries.get(entry.key) !== entry) return;
  entries.delete(entry.key);
  entries.set(entry.key, entry);
}

function evictIdle(preserve = null) {
  if (entries.size <= MAX_CACHED_ENTRIES) return;
  for (const [key, candidate] of entries) {
    if (entries.size <= MAX_CACHED_ENTRIES) break;
    if (candidate === preserve || candidate.listeners.size > 0 || candidate.promise) continue;
    entries.delete(key);
  }
}

export function cachedQueryCount() { return entries.size; }

/** The entry of one query (created idle): { snapshot, subscribe, getSnapshot, ... }. The snapshot is replaced, never mutated, when it changes. */
export function entryFor(action, args) {
  const key = keyOf(action, args);
  let entry = entries.get(key);
  if (entry) {
    touch(entry);
    return entry;
  }
  entry = {
    key,
    action,
    args: args ?? {},
    epoch: storeEpoch,
    version: 0,
    snapshot: IDLE,
    listeners: new Set(),
    promise: null,
    call: null,
    stale: true,
  };
  entry.subscribe = (listener) => {
    entry.listeners.add(listener);
    touch(entry);
    return () => {
      entry.listeners.delete(listener);
      evictIdle();
    };
  };
  entry.getSnapshot = () => entry.snapshot;
  entries.set(key, entry);
  evictIdle(entry);
  return entry;
}

function publish(entry, snapshot) {
  entry.snapshot = snapshot;
  for (const listener of [...entry.listeners]) listener();
}

/** Ask the host through `call` unless an answer is already on its way; resolves with the new data (or the last good data on failure). */
export function load(entry, call) {
  if (entry.epoch !== storeEpoch) return Promise.resolve(entries.get(entry.key)?.snapshot.data);
  entry.call = call || entry.call;
  if (!entry.call) return Promise.resolve(entry.snapshot.data);
  if (entry.promise) return entry.promise;
  touch(entry);
  const myEpoch = storeEpoch;
  const myVersion = (entry.version += 1);
  entry.stale = false;
  publish(entry, { ...entry.snapshot, error: null, loading: true });
  const run = entry.call;
  let started;
  try { started = Promise.resolve(run(entry.action, entry.args)); } catch (error) { started = Promise.reject(error); }
  const pending = started.then(
    (data) => {
      if (storeEpoch !== myEpoch || entry.version !== myVersion) return entries.get(entry.key)?.snapshot.data;
      entry.promise = null;
      touch(entry);
      publish(entry, { data, error: null, loading: false });
      evictIdle();
      return data;
    },
    (error) => {
      if (storeEpoch !== myEpoch || entry.version !== myVersion) return entries.get(entry.key)?.snapshot.data;
      entry.promise = null;
      touch(entry);
      publish(entry, { data: entry.snapshot.data, error, loading: false });
      evictIdle();
      return entry.snapshot.data;
    },
  );
  if (storeEpoch === myEpoch && entry.version === myVersion) entry.promise = pending;
  return pending;
}

export function fetchQuery(call, action, args = {}) { return load(entryFor(action, args), call); }

/** Ask again after a write, immediately superseding any stale request still in flight; resolves the fresh data. Every mounted reader is updated. */
export function refreshQuery(call, action, args = {}) {
  const entry = entryFor(action, args);
  entry.version += 1;
  entry.promise = null;
  entry.stale = true;
  return load(entry, call);
}

export function peekQuery(action, args = {}) {
  const entry = entries.get(keyOf(action, args));
  if (!entry) return undefined;
  touch(entry);
  return entry.snapshot.data;
}

export function invalidate(action, args) {
  const targetKey = args !== undefined ? keyOf(action, args) : null;
  for (const entry of [...entries.values()]) {
    if (entry.action !== action || (targetKey !== null && entry.key !== targetKey)) continue;
    entry.version += 1;
    entry.promise = null;
    entry.stale = true;
    if (entry.listeners.size) void load(entry);
  }
}

export function setQueryData(action, args, value) {
  const entry = entryFor(action, args ?? {});
  entry.version += 1;
  entry.promise = null;
  entry.stale = false;
  touch(entry);
  publish(entry, { data: value, error: null, loading: false });
  evictIdle(entry);
}

export function resetHostQueries() {
  storeEpoch += 1;
  entries.clear();
}

/** Listen to one query without a component (tests, non-React code): the listener runs on every change; returns the unsubscribe. */
export function watchQuery(action, args, listener) { return entryFor(action, args ?? {}).subscribe(listener); }
