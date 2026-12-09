import { parseStoredJson } from "./util.js";
import { mkdir, readFile, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { atomicWriteFile, isFileAccessDenied } from "./runtime/atomic-file.js";
import { canonicalPathKey, withStoreLock } from "./store-lock.js";
import { noteCommit } from "./runtime/commit-log.js";
import { defaults, LEGACY_KEYS } from "./domain.js";
import { normalizeGenerationSettings } from "./generation-settings.js";
import { normalizeExamPrepSettings } from "./exam-prep-settings.js";
import { normalizePracticeSettings } from "./practice-settings.js";
import { normalizeBookSettings } from "./book-settings.js";
import { normalizeDailyRecapSettings } from "./daily-recap-settings.js";
import { preserveUnknownKeys } from "./contexts/system/preserve-unknown-keys.js";
import { normalizeLearner } from "./learner.js";
import { COURSE_CARRIERS, materializeCourses, migrateInterviewFocus, syncCourseReferences } from "./courses.js";
import {
  backupPreUpgrade,
  backupV1Library,
  collectUnreferencedShards,
  filterDamagedPrevious,
  listLibraryRestorePoints,
  loadRestorePoints,
  resolveShardPath,
  restoreLibrary,
  restoreLibraryFromPoint,
} from "./runtime/store-restore.js";
import {
  ATTEMPT_CHUNK, BASE_COLLECTIONS, FIELDS, LATEST_VERSION, SHARD_DIR, SHARD_FORMAT,
  collectionDefinitions, isManifest, isStoredRecord, normalizeCollectionDefinition, readLibraryMetadata,
  shardNames, storedSettings, validCollectionName,
} from "./runtime/store-manifest.js";

/** @typedef {import("./runtime/store-manifest.js").StoredRecord} StoredRecord */
/** @typedef {import("./runtime/store-manifest.js").CollectionInput} CollectionInput */
/** @typedef {import("./runtime/store-manifest.js").CollectionDefinition["mode"]} CollectionMode */
/** @typedef {import("./runtime/store-manifest.js").LibraryManifest} LibraryManifest */
/** @typedef {StoredRecord & {version: number, revision: number, settings: StoredRecord}} NormalizedState */
/** @typedef {{file: string, message: string}} StorageIssue */
/** @typedef {Map<string, string | null | undefined>} ShardTexts */
/** @typedef {{values: Map<string, unknown>, lists: Map<string, {key: string, value: unknown[]}>,
 *   private?: (field: string, name?: unknown, mode?: CollectionMode, index?: number, chunkSize?: number) => boolean}} ParsedShards */

/* Library storage.
 *
 * `study-workspace.json` is a small manifest: scalar fields (settings, learner
 * profile, recording state) plus the ordered list of shard files under
 * `shards/`. Every source, deck, draft and practice run is its own shard,
 * attempts are chunked, and the small coach logs are one shard each. Shard
 * names carry a content hash, so a commit only writes the shards whose content
 * changed and then atomically replaces the manifest; until that rename the
 * previous library is untouched. Unreferenced shards are removed afterwards.
 *
 * Reads are served from an in-process cache validated by the manifest's stat,
 * so polling an unchanged library costs one stat. Parsed shards are kept too,
 * deep-frozen and keyed by their content hash: a commit or reload parses only
 * the shards whose names are new, and a transaction reads the fields it does
 * not write straight from those shared values (a write to one throws instead
 * of reaching the cache). Once a shard is parsed its text is dropped from
 * memory (`files` keeps the name with null): a library is held once, as
 * parsed values, not twice, and a transaction that copies a shard reads its
 * text from disk again. Scoped updates decode only declared fields from
 * committed text, privately, except the fields they only read and the items
 * a `changed` hint leaves alone. Unscoped updates rebuild the full state.
 * Neither uses objects a reader may have touched. STUDY_STORE_PRIVATE=1 turns
 * the sharing off (every update parses private copies). Version 1 libraries (one monolithic file) still open; the
 * first update keeps a copy in `backups/` and writes the sharded form.
 *
 * Course references are kept referentially consistent at commit time
 * (lib/courses.js): whichever transaction writes a source, deck or draft also
 * commits the matching course ids and any new course record. */

export { LATEST_VERSION, SHARD_FORMAT };

/** @returns {NormalizedState} */
export const emptyState = () => ({
  version: LATEST_VERSION,
  revision: 0,
  settings: { ...defaults, generation: normalizeGenerationSettings(), dailyRecap: normalizeDailyRecapSettings() },
  ...Object.fromEntries(FIELDS.map((f) => [f, []])),
});
/* Stepwise upgrades: MIGRATIONS[from] upgrades state to from + 1. Migration
   runs in memory on read and persists on the next update. */
/** @type {Partial<Record<number, (state: StoredRecord) => StoredRecord>>} */
const MIGRATIONS = {
  // 2: storage became sharded; the in-memory shape is unchanged.
  1: (s) => ({ ...s, version: 2 }),
  2: (s) => ({ ...s, version: 3, workflowTemplates: s.workflowTemplates || [], workflowSessions: s.workflowSessions || [] }),
  // 4: courses became records with stable ids; references gained ids beside their names.
  3: (s) => ({ ...materializeCourses(s), version: 4 }),
  // 5: global interview focus migrated idempotently into a course record (#779).
  4: (s) => ({ ...migrateInterviewFocus(s), version: 5 }),
};

/** @param {string} target @param {string} text
 * @param {Pick<import("./runtime/atomic-file.js").AtomicFileOptions, "beforeReplace" | "onTempStage">} [hooks]
 */
async function writeStoreFile(target, text, { beforeReplace, onTempStage } = {}) {
  // Durable atomic write (wx temp + fsync + Windows retry + temp cleanup).
  // Never replay the transaction or unlink the destination (readers must always see a complete committed state).
  try {
    await atomicWriteFile(target, text, { encoding: "utf8", sync: true, beforeReplace, onTempStage });
  } catch (error) {
    if (isFileAccessDenied(error)) {
      error.message = `学习库保存失败：文件持续被占用或没有替换权限。请关闭占用该文件的程序，并检查文件是否只读，然后重试。原学习库未被覆盖。\n${error.message}`;
    }
    throw error;
  }
}

/** Apply pending migrations and restore fields this build expects. @param {unknown} raw @returns {NormalizedState} */
export function normalizeState(raw) {
  let { state: s, version } = readLibraryMetadata(raw);
  while (version < LATEST_VERSION) {
    const migrate = MIGRATIONS[version];
    if (!migrate) throw new Error(`Unsupported library version ${version}`);
    s = migrate(s);
    version++;
  }
  const rawSettings = storedSettings(s.settings);
  const baseSettings = {
    ...defaults,
    ...(Object.hasOwn(rawSettings, "request_retention") && rawSettings.request_retention !== undefined ? { request_retention: rawSettings.request_retention } : {}),
    ...(Object.hasOwn(rawSettings, "maximum_interval") && rawSettings.maximum_interval !== undefined ? { maximum_interval: rawSettings.maximum_interval } : {}),
    generation: normalizeGenerationSettings(rawSettings.generation),
    dailyRecap: normalizeDailyRecapSettings(rawSettings.dailyRecap),
    // 备考补习 defaults are saved on demand: no key until the learner saves one.
    ...(rawSettings.examPrep !== undefined ? { examPrep: normalizeExamPrepSettings(rawSettings.examPrep) } : {}),
    // 练习 defaults: the same, saved on demand.
    ...(rawSettings.practice !== undefined ? { practice: normalizePracticeSettings(rawSettings.practice) } : {}),
    // 复习全书 settings: the same, saved on demand.
    ...(rawSettings.book !== undefined ? { book: normalizeBookSettings(rawSettings.book) } : {}),
  };
  /** @type {StoredRecord & {version: number, settings: StoredRecord}} */
  const out = {
    ...s,
    version,
    // Unknown top-level keys survive for rollback compatibility (#1629); legacy SM-2 keys stay dropped.
    settings: preserveUnknownKeys(rawSettings, baseSettings, LEGACY_KEYS),
  };
  for (const f of FIELDS) {
    if (out[f] === undefined) out[f] = [];
    else if (!Array.isArray(out[f]))
      throw new Error(`Invalid library ${f}: expected an array`);
  }
  const normalized = Object.assign(out, { revision: typeof out.revision === "number" ? out.revision : 0 });
  normalized.learner = normalizeLearner(normalized.learner);
  return normalized;
}

const hash = (text) => createHash("sha1").update(text).digest("hex").slice(0, 20);
const safeName = (id) => String(id ?? "item").replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 48) || "item";

/** Split a state into shard texts and the manifest that lists them. */
/** @param {ReadonlySet<string> | null} [fields] @param {string | null} [committedDay] */
function serialize(state, previous, changed, registered, fields = null, committedDay = null) {
  const files = new Map();
  /** @type {Record<string, string | string[]>} */
  const shards = {};
  const add = (dir, stem, value) => {
    const text = JSON.stringify(value ?? null);
    const name = `${dir}/${stem}.${hash(text)}.json`;
    // The same name is the same content: a shard that was already there keeps what the cache holds of it (nothing, once parsed).
    files.set(name, previous?.files.has(name) ? previous.files.get(name) : text);
    return name;
  };
  const reuse = (name) => {
    const text = previous?.files.get(name);
    if (text === undefined) return false;
    files.set(name, text);
    return true;
  };
  const definitions = collectionDefinitions(state, previous?.manifest, registered);
  for (const [field, descriptor] of definitions) {
    if (fields && !fields.has(field) && Object.hasOwn(previous?.manifest?.shards || {}, field)) {
      const names = previous.manifest.shards[field];
      for (const name of Array.isArray(names) ? names : [names]) reuse(name);
      shards[field] = names;
      continue;
    }
    const values = state[field] ?? [];
    if (descriptor.mode === "item") shards[field] = values.map((item) => {
      // Reuse an existing shard in O(1) only when `item` is the exact deep-frozen shared reference
      // loaded from that shard: immune to reordering, insertions/deletions, and missing `changed` hints.
      const frozenName = previous?.itemRefs?.[field]?.get(item);
      if (frozenName && reuse(frozenName)) return frozenName;
      return add(field, safeName(item?.id), item);
    });
    else if (descriptor.mode === "chunk") {
      const names = [];
      shards[field] = names;
      const size = descriptor.chunkSize || ATTEMPT_CHUNK;
      const hint = changed?.[field];
      const prevLen = previous?.lengths?.[field] || 0;
      const cleanBefore = hint && typeof hint === "object"
        ? (hint.appendOnly === true ? prevLen : Number.isInteger(hint.from) ? Math.min(hint.from, prevLen) : 0)
        : 0;
      const canSkipPrefix = cleanBefore > 0 && values.length >= prevLen;
      for (let at = 0; at < values.length; at += size) {
        const oldName = previous?.manifest?.shards[field]?.[at / size];
        const untouched = changed && (!hint || (canSkipPrefix && at + size <= cleanBefore));
        if (untouched && oldName && reuse(oldName)) names.push(oldName);
        else names.push(add(field, String(at / size), values.slice(at, at + size)));
      }
    } else {
      const oldName = previous?.manifest?.shards[field];
      const unchangedFrozen = oldName && previous?.wholeRefs?.[field] === values && Object.isFrozen(values);
      shards[field] = unchangedFrozen && reuse(oldName)
        ? oldName : add("misc", field, values);
    }
  }
  const scalars = Object.fromEntries(Object.entries(state).filter(([key]) => !definitions.has(key) && key !== "shards" && key !== "format" && key !== "collections"));
  return { files, manifest: /** @satisfies {LibraryManifest} */ ({ format: SHARD_FORMAT, ...scalars,
    collections: { format: 'study-collections/v1', definitions: Object.fromEntries(definitions),
      ...(committedDay ? { committedDay } : {}),
      ...(Object.hasOwn(state, 'collections') ? { value: state.collections } : {}) }, shards }) };
}
/* Parsed shard values shared by every reader of one library path: { values: shard name -> frozen value,
   lists: field -> { key: its shard names, value: the frozen assembled array } }. Names carry a hash of the
   content, so a value never goes stale; remember() drops what the current manifest no longer lists. */
/** @type {Map<string, ParsedShards>} */
const parsedByPath = new Map();
/** @param {string} path */
const parsedFor = (path) => {
  let parsed = parsedByPath.get(path);
  if (!parsed) parsedByPath.set(path, parsed = { values: new Map(), lists: new Map() });
  return parsed;
};
const sharing = () => !process.env.STUDY_STORE_PRIVATE;
/* The values handed out as shared: a parsed shard, or a collection assembled from them. Each is deep-frozen, so whoever holds one cannot write it
   and needs no copy of it (lib/runtime.js). */
const sharedValues = new WeakSet();
export const isStoreShared = (value) => sharedValues.has(value);
/* A shard that holds a list (a chunk of attempts, a whole collection) is also handed on item by item. */
const markShared = (value) => {
  if (!value || typeof value !== "object") return;
  sharedValues.add(value);
  if (Array.isArray(value)) for (const item of value) if (item && typeof item === "object") sharedValues.add(item);
};
/** Freeze a parsed JSON tree in place: a shared value must never be written through. */
function freezeTree(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  if (Array.isArray(value)) for (const item of value) freezeTree(item);
  else for (const key in value) freezeTree(value[key]);
  return value;
}
/** `<field>/<stem>.<hash>.json` -> stem (the item's safeName). */
const stemOf = (name) => name.slice(name.indexOf("/") + 1).replace(/\.[0-9a-f]{20}\.json$/, "");
/** Which shards a transaction must copy: those of fields it writes, minus items its `changed` hint leaves alone. */
function copyRule(writable, changed) {
  const stems = new Map(Object.entries(changed || {}).filter(([, ids]) => ids instanceof Set).map(([field, ids]) => [field, new Set([...ids].map(safeName))]));
  const chunkHints = new Map(Object.entries(changed || {})
    .filter(([, hint]) => hint && typeof hint === "object" && !(hint instanceof Set) && (hint.appendOnly === true || (Number.isInteger(hint.from) && hint.from > 0))));
  return (field, name, mode, index, chunkSize) => {
    if (!writable.has(field)) return false;
    // No name: does the field's whole array have to be a private, mutable one? (Always, when the transaction writes it.)
    if (name === undefined) return true;
    if (mode === "chunk") {
      const hint = chunkHints.get(field);
      if (hint?.appendOnly === true) return false;
      if (hint && Number.isInteger(index) && Number.isInteger(chunkSize) && (index + 1) * chunkSize <= hint.from) return false;
    }
    const touched = stems.get(field);
    return !(touched && mode === "item") || touched.has(stemOf(name));
  };
}

/** Rebuild the in-memory state from a manifest and its shard texts.
 *  `share` (parsedFor(path), plus an optional `private(field, name, mode)` rule) serves frozen shared values; without it every shard is parsed afresh.
 *  @param {LibraryManifest} manifest @param {ShardTexts} files @param {StorageIssue[] | null} [issues]
 *  @param {ReadonlySet<string> | null} [fields] @param {ParsedShards | null} [share]
 *  @param {((name: string) => string) | null} [readText]
 */
function assemble(manifest, files, issues = null, fields = null, share = null, readText = null) {
  const unreadable = Symbol('unreadable shard');
  /** @param {unknown} name @param {boolean} shared */
  const parse = (name, shared) => {
    if (typeof name === "string" && shared && share?.values.has(name)) {
      if (typeof files.get(name) === "string") files.set(name, null);
      return share.values.get(name);
    }
    // A private copy of a shard that is held parsed is a copy of that value: reading the file again took 100-500 ms for a
    // collection of a thousand shards (blocking), copying the parsed value 25-120 ms.
    if (typeof name === "string" && !shared && share?.values.has(name)) return structuredClone(share.values.get(name));
    let text = typeof name === "string" ? files.get(name) : undefined;
    try {
      // The text of a shard that was parsed and shared is dropped (null); a private copy of it reads the file again.
      if (text === null && readText && typeof name === "string") text = readText(name);
      if (typeof name !== "string" || text === undefined || text === null)
        throw Object.assign(new Error(`Missing library shard ${name}`), { code: "ENOENT" });
      /** @type {unknown} */
      const value = parseStoredJson(text);
      if (shared && share) { freezeTree(value); share.values.set(name, value); files.set(name, null); markShared(value); }
      return value;
    }
    catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined;
      if (!issues || !(error instanceof Error) || !(error instanceof SyntaxError || code === "ENOENT" || code === "EINVAL")) throw error;
      issues.push({ file: `${SHARD_DIR}/${name}`, message: error.message });
      return unreadable;
    }
  };
  const { shards, format, collections, ...scalars } = manifest;
  /** @param {unknown} value @returns {unknown[]} */
  const list = (value) => (Array.isArray(value) ? value : []);
  // Scalars like `ingest` are nested objects too; never share them with the cached manifest.
  const state = structuredClone(scalars);
  // `collections` was an ordinary additive field in older libraries. Metadata
  // is tagged and carries that original value rather than reserving it silently.
  if (isStoredRecord(collections) && collections.format === 'study-collections/v1') {
    if (Object.hasOwn(collections, 'value')) state.collections = structuredClone(collections.value);
  } else if (collections !== undefined) state.collections = structuredClone(collections);
  for (const [field, descriptor] of collectionDefinitions(state, { shards, collections })) {
    if (fields && !fields.has(field)) continue;
    // Older v3 writers kept unrecognized arrays in the manifest itself.
    // Discovering them as collections must not replace those values with [].
    if (!Object.hasOwn(shards, field) && Object.hasOwn(state, field)) continue;
    const chunkSize = descriptor.chunkSize || ATTEMPT_CHUNK;
    /** @param {unknown} name @param {number} index */
    const shareable = (name, index) => !!share && !share.private?.(field, name, descriptor.mode, index, chunkSize);
    /** @param {unknown} name @param {number} index */
    const readable = (name, index) => { const value = parse(name, shareable(name, index)); return value === unreadable ? [] : [value]; };
    if (descriptor.mode === "whole") {
      const values = typeof shards[field] === "string" ? readable(shards[field], 0) : [];
      state[field] = values.length ? values[0] : [];
    } else {
      const names = list(shards[field]), key = names.join("\n");
      const everyShared = share && !share.private?.(field, undefined, descriptor.mode) && names.every((name, index) => shareable(name, index));
      const cached = everyShared ? share.lists.get(field) : null;
      if (cached?.key === key) state[field] = cached.value;
      else {
        const before = issues?.length ?? 0;
        const values = names.flatMap((name, index) => readable(name, index));
        const built = descriptor.mode === "chunk" ? values.flat() : values;
        state[field] = built;
        // An array of shared values is shared too (same identity until a shard of the field changes), unless a shard was unreadable.
        if (share && everyShared && (issues?.length ?? 0) === before) { Object.freeze(built); sharedValues.add(built); share.lists.set(field, { key, value: built }); }
      }
    }
  }
  return state;
}
/** A validated commit can defer decoding untouched collections until requested.
 * Each value still comes from committed text, never the caller's mutable draft.
 * @param {LibraryManifest} manifest @param {ShardTexts} files @param {ParsedShards | null} [share]
 * @param {((name: string) => string) | null} [readText]
 */
function deferredState(manifest, files, share = null, readText = null) {
  const state = normalizeState(assemble(manifest, files, null, new Set(), share, readText));
  for (const field of collectionDefinitions(state, manifest).keys()) {
    /** @type {unknown} */
    let value;
    let loaded = false;
    Object.defineProperty(state, field, { enumerable: true, configurable: true,
      get() {
        if (!loaded) {
          value = assemble(manifest, files, null, new Set([field]), share, readText)[field] ?? [];
          if (!Array.isArray(value)) throw new Error(`Invalid library ${field}: expected an array`);
          loaded = true;
        }
        return value;
      },
      set(next) { value = next; loaded = true; },
    });
  }
  return state;
}
function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** Shard reuse hints must include the records the course sync touched. */
function withCourseChanges(changed, synced) {
  const next = { ...changed };
  for (const [field, ids] of Object.entries(synced.fields)) {
    const touched = next[field];
    if (touched === "all") continue;
    next[field] = touched instanceof Set ? new Set([...touched, ...ids]) : touched ? "all" : new Set(ids);
  }
  if (synced.courses) next.courses = "all";
  return next;
}

// Parsed libraries shared by every Store instance in this process, keyed by manifest path.
// Active runtime/session owners pin their library path; unpinned idle libraries stay bounded by LRU eviction.
export const MAX_IDLE_STORE_CACHES = 8;
const cache = new Map();
const activeLeases = new Map();
const inflightLoads = new Map();
const cacheEpochs = new Map();
const currentEpoch = (path) => cacheEpochs.get(path) || 0;
const bumpEpoch = (path) => {
  const next = currentEpoch(path) + 1;
  cacheEpochs.set(path, next);
  inflightLoads.delete(path);
  return next;
};
const evictPathCache = (path) => {
  bumpEpoch(path);
  cache.delete(path);
  parsedByPath.delete(path);
};
const touchCacheEntry = (path, entry) => {
  cache.delete(path);
  cache.set(path, entry);
};
const evictIdleStoreCaches = (limit = MAX_IDLE_STORE_CACHES) => {
  const max = Number.isInteger(limit) && limit >= 0 ? limit : MAX_IDLE_STORE_CACHES;
  const unpinned = [...cache.keys()].filter(path => !activeLeases.get(path)?.size);
  const overflow = unpinned.length - max;
  for (let i = 0; i < overflow; i++) evictPathCache(unpinned[i]);
  for (const path of [...parsedByPath.keys()]) {
    if (!cache.has(path) && !activeLeases.get(path)?.size) parsedByPath.delete(path);
  }
};

export class Store {
  /** @param {string} root
   * @param {{lockRetry?: import("./store-lock.js").StoreLockRetry, onCommitStage?: unknown, now?: () => number}} [options]
   */
  constructor(root, { lockRetry, onCommitStage } = {}) {
    if (!root || !isAbsolute(root))
      throw new Error("Choose an absolute study library path first");
    this.root = root;
    // How long this store waits for another process's lock (STORE_LOCK in lib/store-lock.js unless a test shortens it).
    this.lockRetry = lockRetry;
    this.onCommitStage = typeof onCommitStage === "function" ? onCommitStage : null;
    this.path = join(root, "study-workspace.json");
    this.cacheKey = canonicalPathKey(this.path);
    this.shardRoot = join(root, SHARD_DIR);
    this.collections = new Map(BASE_COLLECTIONS);
    this.now = typeof arguments[1]?.now === "function" ? arguments[1].now : Date.now;
  }
  #shardPath(name) {
    return resolveShardPath(this.shardRoot, name);
  }
  /** A shard's text again, for a private copy of a shard whose text was dropped after it was parsed and shared. */
  #shardText = (name) => readFileSync(this.#shardPath(name), "utf8");
  /** Publish a fresh shard via fsynced temp-file + rename so truncated or tampered orphan shards can never be adopted. */
  /** @param {string} name @param {string} text */
  async #writeShard(name, text) {
    const target = this.#shardPath(name);
    const existing = await readFile(target, "utf8").catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing === text) return;
    if (!this.onCommitStage) return writeStoreFile(target, text);
    const info = { name, targetPath: target };
    await writeStoreFile(target, text, {
      onTempStage: (stage, tempPath) => this.onCommitStage(stage, { ...info, tempPath }),
      beforeReplace: (tempPath) => this.onCommitStage("during-shard-write", { ...info, tempPath }),
    });
    await this.onCommitStage("after-shard-replace", info);
  }
  /** Register persistence structure without adding fields to the core dispatcher.
   * @param {string} name @param {CollectionInput} [descriptor]
   */
  registerCollection(name, descriptor = {}) {
    if (!validCollectionName(name)) throw new Error("Invalid collection name");
    const definition = normalizeCollectionDefinition(descriptor);
    const existing = this.collections.get(name);
    if (existing && JSON.stringify(existing) !== JSON.stringify(definition))
      throw new Error(`Collection ${name} has an incompatible definition`);
    this.collections.set(name, definition);
    return () => { if (!BASE_COLLECTIONS.has(name)) this.collections.delete(name); };
  }
  /** A context can read and replace only its declared fields in an atomic update. */
  scoped(fields) {
    const names = [...new Set(fields)];
    if (!names.every(validCollectionName)) throw new Error("Invalid scoped state field");
    // `wanted` (an array of field names) narrows a read to the fields the caller needs; the others are not copied.
    const project = (state, wanted) => Object.fromEntries(names.filter(name => !Array.isArray(wanted) || wanted.includes(name)).map(name => [name,
      structuredClone(state[name] ?? (this.collections.has(name) ? [] : undefined))]));
    return Object.freeze({
      read: async wanted => {
        const state = await this.read();
        return { revision: state.revision, ...project(state, wanted) };
      },
      update: async fn => structuredClone(await this.update(async state => {
        // The transaction already decoded a private projection from shard text.
        const owned = Object.fromEntries(names.map(name => [name,
          state[name] ?? (this.collections.has(name) ? [] : undefined)]));
        const result = await fn(owned);
        for (const name of names) {
          if (this.collections.has(name) && !Array.isArray(owned[name]))
            throw new Error(`Invalid collection ${name}: expected an array`);
          state[name] = owned[name];
        }
        return result;
      }, null, names)),
    });
  }
  /**
   * Cheap change token for the library. Every commit replaces the manifest
   * atomically, so a changed library always changes its stat.
   */
  async stamp(path = this.path) {
    try {
      const info = await stat(path, { bigint: true });
      return `${info.mtimeNs}:${info.size}:${info.ino}`;
    } catch (e) {
      if (e.code === "ENOENT") return "missing";
      throw e;
    }
  }
  /** The committed library as {stamp, manifest, files, raw, state}; cached per stat and deduplicated in flight. */
  async load() { return this.#loadWithSingleFlight(0); }
  async #loadWithSingleFlight(invalidationRetries) {
    const key = this.cacheKey, epoch = currentEpoch(key), stamp = await this.stamp();
    if (currentEpoch(key) !== epoch && invalidationRetries < 2) return this.#loadWithSingleFlight(invalidationRetries + 1);
    const hit = cache.get(key);
    if (hit && hit.stamp === stamp && !hit.storageIssues?.length) { touchCacheEntry(key, hit); return hit; }
    if (stamp === "missing") return { stamp, manifest: null, files: new Map(), raw: null, state: emptyState() };
    const active = inflightLoads.get(key);
    if (active && active.epoch === epoch && active.stamp === stamp) return active.promise;
    const promise = this.#performDiskLoad(epoch, stamp, hit, invalidationRetries).finally(() => {
      if (inflightLoads.get(key)?.promise === promise) inflightLoads.delete(key);
    });
    inflightLoads.set(key, { epoch, stamp, promise });
    return promise;
  }
  async #performDiskLoad(epoch, initialStamp, initialHit, invalidationRetries) {
    const key = this.cacheKey;
    for (let attempt = 0; ; attempt++) {
      let stamp = initialStamp, hit = initialHit;
      if (attempt > 0) {
        stamp = await this.stamp();
        if (currentEpoch(key) !== epoch && invalidationRetries < 2) return this.#loadWithSingleFlight(invalidationRetries + 1);
        hit = cache.get(key);
        if (hit && hit.stamp === stamp && !hit.storageIssues?.length) { touchCacheEntry(key, hit); return hit; }
        if (stamp === "missing") return { stamp, manifest: null, files: new Map(), raw: null, state: emptyState() };
      }
      let raw;
      try {
        raw = await readFile(this.path, "utf8");
      } catch (e) {
        if (e.code === "ENOENT" && attempt < 4) continue;
        throw e;
      }
      const parsed = parseStoredJson(raw);
      if (!isManifest(parsed)) {
        if (currentEpoch(key) !== epoch) {
          if (invalidationRetries < 2) return this.#loadWithSingleFlight(invalidationRetries + 1);
          return { stamp, manifest: null, files: new Map(), raw, state: normalizeState(parsed) };
        }
        return this.remember({ stamp, manifest: null, files: new Map(), raw, state: normalizeState(parsed) });
      }
      try {
        const files = new Map();
        let missing = false;
        await Promise.all(shardNames(parsed).map(async (name) => {
          const damaged = hit?.storageIssues?.some(issue => issue.file === `${SHARD_DIR}/${name}`);
          const known = damaged ? undefined : hit?.files.get(name);
          // null: the shard is held parsed (see assemble); its text is not read again.
          try {
            files.set(name, known !== undefined ? known : await readFile(this.#shardPath(name), "utf8"));
          } catch (error) {
            if (error.code === "EINVAL") {
              files.set(name, undefined);
              return;
            }
            if (error.code !== "ENOENT") throw error;
            missing = true;
            files.set(name, undefined);
          }
        }));
        // A concurrent commit may have collected this manifest's shards. Retry
        // first; a persistently missing shard is isolated like malformed JSON.
        if (missing && attempt < 4) continue;
        if (currentEpoch(key) !== epoch) {
          if (invalidationRetries < 2) return this.#loadWithSingleFlight(invalidationRetries + 1);
          const storageIssues = [];
          const state = normalizeState(assemble(parsed, files, storageIssues, null, null, this.#shardText));
          return { stamp, manifest: parsed, files, raw: null, state, storageIssues };
        }
        const storageIssues = [];
        // Older versions are migrated in place on read, so only the current format shares frozen values.
        const state = normalizeState(assemble(parsed, files, storageIssues, null, parsed.version === LATEST_VERSION && sharing() ? parsedFor(key) : null, this.#shardText));
        return this.remember({ stamp, manifest: parsed, files, raw: null, state, storageIssues });
      } catch (e) {
        // A writer in another process replaced the manifest and collected the
        // shards this one listed; read the newer manifest instead.
        if (e.code !== "ENOENT" || attempt >= 4) throw e;
      }
    }
  }
  remember(entry) {
    if (process.env.STUDY_STORE_FREEZE) deepFreeze(entry.state);
    touchCacheEntry(this.cacheKey, entry);
    if (entry.manifest?.version === LATEST_VERSION && sharing())
      // A collection a reader gets is frozen already; its plain fields are shared the same way.
      for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(entry.state)))
        if ("value" in descriptor && key !== "storageIssues") freezeTree(descriptor.value);
    if (entry.manifest) {
      // Parsed values live exactly as long as the manifest lists their shard.
      const live = new Set(shardNames(entry.manifest)), parsed = parsedFor(this.cacheKey);
      for (const name of parsed.values.keys()) if (!live.has(name)) parsed.values.delete(name);
      for (const [field, { key }] of parsed.lists) if (!key.split("\n").every((name) => !name || live.has(name))) parsed.lists.delete(field);
    }
    evictIdleStoreCaches();
    return entry;
  }
  /** Shared, read-only view of the committed library. Do not mutate it. */
  async read() {
    const entry = await this.load();
    return entry.storageIssues?.length ? { ...entry.state, storageIssues: entry.storageIssues } : entry.state;
  }
  assertWritable(entry) {
    if (entry.storageIssues?.length)
      throw new Error(`学习库有损坏文件，其他内容可查看；请修复后再保存，避免覆盖原数据：${entry.storageIssues.map(issue => issue.file).join(", ")}`);
  }
  async update(fn, changed = null, fields = null) {
    const selected = fields ? new Set(fields.reads || fields) : null;
    const writable = fields ? new Set(fields.writes || fields) : null;
    if (selected && (![...selected, ...writable].every(validCollectionName) || [...writable].some(field => !selected.has(field))))
      throw new Error('Invalid transaction state field');
    // A write to a course reference also commits its id and any new course record.
    if (writable && COURSE_CARRIERS.some(field => writable.has(field))) { selected.add("courses"); writable.add("courses"); }
    return withStoreLock(this.root, async () => {
      const current = await this.load();
      this.assertWritable(current);
      // A hint worked out from the records (lib/runtime/write-scope.js) reads them here, under the lock: nothing can change them before the write.
      if (typeof changed === "function") changed = changed(current.state) ?? null;
      // Old formats still need a complete migration and backup on their first write.
      const projection = current.manifest?.version === LATEST_VERSION ? selected : null;
      // A private working copy from committed text: a failed mutation, or a
      // reader that touched the cached view, can never leak into the commit.
      // Fields the transaction only reads, and items its hint leaves alone, are the shared frozen values instead.
      const share = projection && sharing() ? { ...parsedFor(this.cacheKey), private: copyRule(writable, changed) } : null;
      const runtimeIssues = [];
      const working = current.manifest
        ? normalizeState(assemble(current.manifest, current.files, runtimeIssues, projection, share, this.#shardText))
        : current.raw !== null
          ? normalizeState(parseStoredJson(current.raw))
          : emptyState();
      if (runtimeIssues.length) {
        evictPathCache(this.cacheKey);
        this.assertWritable({ storageIssues: runtimeIssues });
      }
      const itemRefs = {}, wholeRefs = {}, lengths = {};
      if (current.manifest) for (const [field, descriptor] of collectionDefinitions(working, current.manifest, this.collections)) {
        if (descriptor.mode === 'item') {
          const items = working[field] || [];
          const names = Array.isArray(current.manifest.shards?.[field]) ? current.manifest.shards[field] : [];
          const refs = new Map();
          for (let index = 0; index < items.length && index < names.length; index++) {
            const item = items[index], name = names[index];
            if (name && item && typeof item === 'object' && Object.isFrozen(item)) refs.set(item, name);
          }
          if (refs.size) itemRefs[field] = refs;
        } else if (descriptor.mode === 'chunk' && changed) {
          lengths[field] = (working[field] || []).length;
        } else if (descriptor.mode === 'whole' && Object.isFrozen(working[field])) {
          wholeRefs[field] = working[field];
        }
      }
      const value = await fn(working);
      const synced = syncCourseReferences(working, projection ? writable : null);
      if (changed) changed = withCourseChanges(changed, synced);
      working.revision++;
      await this.commit(working, { ...current, itemRefs, wholeRefs, lengths }, changed, projection ? writable : null);
      return value;
    }, { retry: this.lockRetry });
  }
  #restoreContext() {
    return {
      root: this.root,
      path: this.path,
      shardRoot: this.shardRoot,
      collections: this.collections,
      now: this.now,
      emptyState,
      isManifest,
      normalizeState,
      syncCourseReferences,
      assemble: (manifest, files, issues) => assemble(manifest, files, issues, null, null, this.#shardText),
      load: () => this.load(),
      evictCache: () => evictPathCache(this.cacheKey),
      commit: (state, previous) => this.commit(state, previous),
      /** @template T @param {() => T | PromiseLike<T>} work */
      withLock: (work) => withStoreLock(this.root, work, { retry: this.lockRetry }),
    };
  }
  /** Replace the current library with a validated full export under the store lock. */
  async restore(backup, hooks = {}) {
    return restoreLibrary(this.#restoreContext(), backup, hooks);
  }
  async listRestorePoints() {
    return listLibraryRestorePoints(this.#restoreContext());
  }
  /** Restore a sharded manifest snapshot from `restore-points/`, saving current state to `backups/` first. */
  async restoreFromPoint(id) {
    return restoreLibraryFromPoint(this.#restoreContext(), id);
  }
  async commit(state, previous, changed = null, fields = null) {
    const { localDayKey, recordDailyRestorePoint } = await loadRestorePoints();
    const nowMs = this.now();
    const today = localDayKey(nowMs);
    let previousDay = typeof previous.manifest?.collections?.committedDay === "string"
      ? previous.manifest.collections.committedDay
      : null;
    if (!previousDay && previous.manifest) {
      const info = await stat(this.path).catch(() => null);
      if (info) previousDay = localDayKey(info.mtimeMs);
    }
    const previousHealthy = !previous.storageIssues?.length && !previous.corruptManifest;
    // Keep a complete pre-upgrade export, including old shards before GC.
    if (previous.manifest && previousHealthy && previous.manifest.version < state.version) {
      await backupPreUpgrade(this.root, previous, () => assemble(previous.manifest, previous.files, null, null, null, this.#shardText));
    }
    const serializePrevious = filterDamagedPrevious(previous);
    const { files, manifest } = serialize(state, serializePrevious, serializePrevious.manifest && serializePrevious.manifest.version === state.version ? changed : null, this.collections, fields, today);
    const fresh = [...files].filter(([name]) => !serializePrevious.files.has(name));
    await Promise.all([...new Set(fresh.map(([name]) => dirname(this.#shardPath(name))))].map((dir) => mkdir(dir, { recursive: true })));
    await Promise.all(fresh.map(([name, text]) => this.#writeShard(name, text)));
    if (previous.raw !== null) {
      // First sharded commit of a version 1 library: keep the original file.
      await backupV1Library(this.root, this.path);
    }
    await this.onCommitStage?.("before-manifest-write");
    let stamp;
    await writeStoreFile(this.path, JSON.stringify(manifest, null, 2) + "\n", {
      beforeReplace: async (temp) => {
        await this.onCommitStage?.("before-manifest-replace", { tempPath: temp });
        // The renamed file keeps this identity. Reading the destination could return a foreign writer's replacement.
        stamp = await this.stamp(temp);
      },
    });
    bumpEpoch(this.cacheKey);
    await this.onCommitStage?.("after-manifest-replace");
    bumpEpoch(this.cacheKey);
    // With shared parsing the committed state is built now (unchanged shards are cache hits, so only the shards this commit
    // wrote are parsed): a view handed out earlier must stay complete after the shard texts and files of its commit are gone.
    // Without it the state decodes its collections lazily from the texts it keeps.
    const share = sharing() ? parsedFor(this.cacheKey) : null;
    noteCommit({ from: previous.stamp, to: stamp, revision: state.revision });
    this.remember({ stamp, manifest, files, raw: null,
      state: share ? normalizeState(assemble(manifest, files, null, null, share, this.#shardText)) : deferredState(manifest, files, null, this.#shardText) });
    if (previous.manifest && previousHealthy && previousDay && today && previousDay < today) {
      await recordDailyRestorePoint(this.root, { day: previousDay, manifest: previous.manifest, state: previous.state, now: nowMs }).catch(() => {});
    }
    await this.collect(files, previous);
  }
  /** Remove shards no longer referenced; failures only leave garbage behind. */
  async collect(files, previous, options) {
    return collectUnreferencedShards(this.#restoreContext(), files, previous, options);
  }
  /** Pin this library's in-memory shard cache for an active runtime or session owner. */
  retainCache(owner = Symbol("store-owner")) {
    let owners = activeLeases.get(this.cacheKey);
    if (!owners) activeLeases.set(this.cacheKey, owners = new Set());
    owners.add(owner);
    return () => this.releaseCache(owner);
  }
  /** Release one owner's pin; evicts in-memory shard copies only when no other owner still holds this library. */
  releaseCache(owner) {
    const owners = activeLeases.get(this.cacheKey);
    if (!owners) return false;
    owners.delete(owner);
    if (owners.size > 0) return false;
    activeLeases.delete(this.cacheKey);
    evictPathCache(this.cacheKey);
    return true;
  }
  /** Release cached manifest and parsed shard copies for this library without touching disk state. */
  releaseMemory({ force = false } = {}) {
    const retainedOwners = activeLeases.get(this.cacheKey)?.size || 0;
    if (retainedOwners > 0 && !force) return { released: false, retainedOwners };
    if (force) activeLeases.delete(this.cacheKey);
    const hadCache = cache.has(this.cacheKey) || parsedByPath.has(this.cacheKey);
    evictPathCache(this.cacheKey);
    return { released: hadCache, retainedOwners: activeLeases.get(this.cacheKey)?.size || 0 };
  }
  /** Redacted per-library cache summary (no paths, source text, or credentials). */
  cacheStats() {
    const parsed = parsedByPath.get(this.cacheKey);
    return {
      cached: cache.has(this.cacheKey),
      retainedOwners: activeLeases.get(this.cacheKey)?.size || 0,
      parsedShards: parsed?.values.size || 0,
      cachedLists: parsed?.lists.size || 0,
    };
  }
  /** Redacted process-wide Store cache diagnostics (counts only, never paths or library prose). */
  static cacheDiagnostics() {
    let totalParsedShards = 0, totalCachedLists = 0, pinnedLibraries = 0;
    for (const owners of activeLeases.values()) if (owners.size > 0) pinnedLibraries++;
    for (const parsed of parsedByPath.values()) {
      totalParsedShards += parsed.values.size;
      totalCachedLists += parsed.lists.size;
    }
    return {
      cachedLibraries: cache.size,
      parsedLibraries: parsedByPath.size,
      pinnedLibraries,
      idleCachedLibraries: [...cache.keys()].filter(path => !activeLeases.get(path)?.size).length,
      totalParsedShards,
      totalCachedLists,
      maxIdleLibraries: MAX_IDLE_STORE_CACHES,
    };
  }
  /** Trim unpinned idle library caches down to `limit`. */
  static evictIdleCaches(limit = MAX_IDLE_STORE_CACHES) {
    evictIdleStoreCaches(limit);
    return Store.cacheDiagnostics();
  }
}
