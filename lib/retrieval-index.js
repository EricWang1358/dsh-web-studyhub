import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { atomicUpdateJson, backupCorruptJsonFile, backupThenRecover, parseJsonObject, retryDenied, unsupportedVersionError } from './atomic-json.js';
import { INDEX_LOCK_DEFAULTS, indexLockFile, lockIndexDirectory } from './contexts/generation/retrieval/index-lock.js';
import { retrievalRootId } from './retrieval-settings.js';
import { studyHomePath } from './runtime/dsh-home.js';
import { isPlainObject } from './shared/primitives.js';
import { codedError } from './util.js';
import {
  INDEX_KEY_VERSION,
  RetrievalError,
  SCOPED_SOURCE_PREFIX,
  SOURCE_PREFIX,
  normalizeLibraryId,
  parseSourceKey,
  scopedSourcePrefix,
  sourceIdFromKey,
  sourceKey,
} from './retrieval.js';
import { ingestPages } from './retrieval-index-ingest.js';

/* Building the search index of a course (WP28b). The companion extension
   (packages/studyhub-retrieval) runs a local search server whose tools appear as
   mcp__studyhub__<tool>. StudyHub hands it each page of the course under a
   library-isolated source URI (`studyhub://lib/<libraryId>/source/<id>`, upgraded
   from legacy `studyhub://source/<id>`), so colliding source ids across libraries
   never overwrite or delete each other's chunks and hits resolve deterministically.
   Only new, changed, or legacy-unmigrated pages are sent; pages that left the
   library are removed. What was indexed is remembered per library in the DSH home. */

export const INDEX_SERVER = 'studyhub';
export const INDEX_TOOLS = Object.freeze({ ingest: `mcp__${INDEX_SERVER}__ingest_data`, delete: `mcp__${INDEX_SERVER}__delete_file`, query: `mcp__${INDEX_SERVER}__query_documents` });
export {
  INDEX_KEY_VERSION,
  SCOPED_SOURCE_PREFIX,
  SOURCE_PREFIX,
  normalizeLibraryId,
  parseSourceKey,
  scopedSourcePrefix,
  sourceIdFromKey,
  sourceKey,
};
/** The embedding model the search server downloads on first use (its documentation: "about 90 MB"). */
export const MODEL_DOWNLOAD_MB = 90;
const INGEST_TIMEOUT_MS = 15 * 60 * 1000;
const SAVE_EVERY = 10;
const MAX_CONSECUTIVE_FAILURES = 5;
/** What the search server answers (MCP error -32602) when none of a page's lines is long enough to become a passage: the page has no searchable text, which is not a write failure. */
export const NO_CHUNKS_ANSWER = /No chunks generated/i;
/** The mark a manifest entry carries for such a page: { hash, at, skipped }. */
export const NO_CHUNKS_MARK = 'no-chunks';

export const contentHash = text => createHash('sha256').update(String(text ?? '')).digest('hex');

/** Effective key namespace version of a manifest entry (`1` = legacy unscoped, `2` = library-isolated). */
export function entryKeyVersion(entry, manifestVersion = 1) {
  const explicit = Number(entry?.v);
  if (Number.isInteger(explicit) && explicit >= 1) return explicit;
  const fallback = Number(manifestVersion);
  return Number.isInteger(fallback) && fallback >= 1 ? fallback : 1;
}

/** Whether a manifest still contains non-skipped legacy entries that need migration to library-isolated keys. */
export function manifestNeedsMigration(manifest) {
  const entries = manifest?.sources || {};
  const manifestVersion = Number(manifest?.keyVersion) || 1;
  return Object.values(entries).some(entry => entry && !entry.skipped && entryKeyVersion(entry, manifestVersion) < INDEX_KEY_VERSION);
}

/** The markdown a page is indexed as: its title, then its text. */
export const pageDocument = source => `# ${String(source.title ?? '').trim() || source.id}\n\n${source.text}`;

/** Where the search server keeps its data and where StudyHub keeps what it indexed. */
export const retrievalHome = () => studyHomePath('retrieval');
export const manifestPath = root => join(retrievalHome(), 'manifests', `${retrievalRootId(root)}.json`);
const legacyManifestPath = root => join(retrievalHome(), 'manifests', `${createHash('sha256').update(String(root)).digest('hex').slice(0, 16)}.json`);

/* The lock of this home's index. ./contexts/generation/retrieval/index-lock.js is its one implementation; the desktop host asks here too. */
export { INDEX_LOCK_DEFAULTS };
export const indexLockPath = (retrievalDir = retrievalHome()) => indexLockFile(retrievalDir);
export const withIndexLock = (work, options = {}) => lockIndexDirectory(work, { ...options, retrievalDir: options.retrievalDir ?? retrievalHome() });

/* When the index itself was reset (the search extension moved a broken one aside before its server started, or the learner chose 修复), the extension or
   StudyHub writes <retrieval home>/reset.json { at, reason, movedTo }. The index is shared by every library, so from then on a page counts as indexed
   only when it was written after `at`; the pages indexed before are listed as `reset` until they are indexed again. */
export const RESET_MARKER = 'reset.json';

const errText = error => (error instanceof Error ? error.message : String(error));
const unreadableError = (file, cause) => codedError(
  'json-unreadable',
  `${basename(file)} 暂时读不了，为免丢失没有覆盖它，稍后再试（${cause?.code ?? errText(cause)}） / Existing ${basename(file)} could not be read (${cause?.code ?? errText(cause)}); refusing to overwrite it`,
  cause,
);
const corruptError = (file, cause) => codedError(
  'json-corrupt',
  `${basename(file)} 内容已损坏，为免丢失没有覆盖它（${errText(cause)}） / Existing ${basename(file)} is not valid JSON (${errText(cause)}); refusing to overwrite it`,
  cause,
);
const corruptPolicy = recoverCorrupt => (error, _raw, file) => {
  if (error?.code === 'json-unsupported-version') throw error;
  return recoverCorrupt ? backupThenRecover(file, null)() : { abort: true };
};

/** On Windows, reading or statting beneath a regular file yields ENOENT instead of ENOTDIR. Walk up only on ENOENT so non-directory parents fail closed on every OS. */
export async function assertParentDir(file) {
  let current = dirname(file);
  for (;;) {
    try {
      const info = await retryDenied(() => stat(current));
      if (!info.isDirectory()) throw codedError('ENOTDIR', `Expected directory at ${current}`);
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const link = await retryDenied(() => lstat(current)).catch(linkError => {
        if (linkError?.code === 'ENOENT') return null;
        throw linkError;
      });
      if (link) throw codedError('ENOTDIR', `Expected directory at ${current}`);
      const parent = dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }
}

/** Read an optional JSON file: returns null only when truly missing (`ENOENT` under directory ancestors); retries transient denials and fails closed otherwise. */
async function readOptionalFile(file) {
  try {
    return await retryDenied(() => readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      try { await assertParentDir(file); } catch (dirError) { throw unreadableError(file, dirError); }
      return null;
    }
    throw unreadableError(file, error);
  }
}

function parseResetMarker(raw, file = RESET_MARKER) {
  const value = parseJsonObject(raw);
  if (value.version !== undefined && value.version !== 1) throw unsupportedVersionError(file, value.version, 1);
  if (typeof value.at !== 'string' || !Number.isFinite(Date.parse(value.at))) {
    throw new Error('Expected reset marker with valid timestamp "at"');
  }
  return {
    at: value.at,
    reason: typeof value.reason === 'string' ? value.reason : 'unknown',
    movedTo: typeof value.movedTo === 'string' ? value.movedTo : null,
  };
}

function parseManifestDocument(raw, file = 'manifest.json') {
  const value = parseJsonObject(raw);
  if (value.version !== undefined && value.version !== 1) throw unsupportedVersionError(file, value.version, 1);
  if (!isPlainObject(value.sources)) throw new Error('Expected manifest "sources" object');
  for (const [id, entry] of Object.entries(value.sources)) {
    if (id === '__proto__') continue;
    if (!isPlainObject(entry)) throw new Error(`Expected object entry for manifest source "${id}"`);
    if (entry.v !== undefined) {
      if (!Number.isInteger(entry.v) || entry.v < 1) throw new Error(`Expected positive integer "v" for manifest source "${id}"`);
      if (entry.v > INDEX_KEY_VERSION) throw unsupportedVersionError(file, entry.v, INDEX_KEY_VERSION);
    }
  }
  if (value.reset !== undefined && !Array.isArray(value.reset)) throw new Error('Expected manifest "reset" array');
  if (value.keyVersion !== undefined) {
    if (!Number.isInteger(value.keyVersion) || value.keyVersion < 1) throw new Error('Expected positive integer manifest "keyVersion"');
    if (value.keyVersion > INDEX_KEY_VERSION) throw unsupportedVersionError(file, value.keyVersion, INDEX_KEY_VERSION);
  }
  return value;
}

/** The last reset of the index: { at, reason, movedTo } or null when never reset. Fails closed on corrupt/unreadable markers. */
export async function readResetMarker() {
  const file = join(retrievalHome(), RESET_MARKER);
  const raw = await readOptionalFile(file);
  if (raw === null) return null;
  try {
    return parseResetMarker(raw, file);
  } catch (error) {
    if (error?.code === 'json-unsupported-version') throw error;
    throw corruptError(file, error);
  }
}

/** Atomically write `<retrieval home>/reset.json` under the index lock. Refuses corrupt/unreadable/future-version files unless `recoverCorrupt` backs them up first. */
export async function writeResetMarker(marker, { lockOptions, recoverCorrupt = false } = {}) {
  if (!isPlainObject(marker) || typeof marker.at !== 'string' || !Number.isFinite(Date.parse(marker.at))) {
    throw new Error('Expected reset marker with valid timestamp "at"');
  }
  const normalized = {
    at: marker.at,
    reason: typeof marker.reason === 'string' ? marker.reason : 'unknown',
    movedTo: typeof marker.movedTo === 'string' ? marker.movedTo : null,
  };
  const file = join(retrievalHome(), RESET_MARKER);
  await withIndexLock(
    () => atomicUpdateJson(file, async prev => {
      if (prev === undefined) {
        try { await assertParentDir(file); } catch (dirError) { throw unreadableError(file, dirError); }
      }
      return normalized;
    }, {
      parse: parseResetMarker,
      onCorrupt: corruptPolicy(recoverCorrupt),
      trailingNewline: true,
      ensureDir: true,
      sync: true,
    }),
    lockOptions,
  );
  return normalized;
}

/** Inspect this library's manifest file without consulting `reset.json`. Throws `json-unreadable` on non-ENOENT I/O errors. */
export async function inspectManifestFile(root) {
  const primary = manifestPath(root), fallback = legacyManifestPath(root);
  let loadedFrom = primary;
  let raw = await readOptionalFile(primary);
  if (raw === null && fallback !== primary) {
    loadedFrom = fallback;
    raw = await readOptionalFile(fallback);
  }
  if (raw === null) return { status: 'missing', path: primary };
  try {
    return { status: 'ok', path: loadedFrom, value: parseManifestDocument(raw, loadedFrom) };
  } catch (error) {
    if (error?.code === 'json-unsupported-version') return { status: 'unsupported-version', path: loadedFrom, error };
    return { status: 'corrupt', path: loadedFrom, error: corruptError(loadedFrom, error) };
  }
}

/** What this library has in the index: { sources: { [id]: { hash, at, skipped?, v? } }, libraryId, keyVersion, legacyMigration?, legacyCount?, reset?: [...] }. */
export async function readManifest(root) {
  const libraryId = retrievalRootId(root);
  const found = await inspectManifestFile(root);
  if (found.status === 'corrupt' || found.status === 'unsupported-version') throw found.error;
  const sources = found.status === 'ok' ? found.value.sources : {};
  const carried = found.status === 'ok' && Array.isArray(found.value.reset)
    ? found.value.reset.filter(id => typeof id === 'string')
    : [];
  const storedVersion = found.status === 'ok' && found.value.keyVersion !== undefined ? found.value.keyVersion : null;
  const effectiveStoredVersion = storedVersion ?? (Object.keys(sources).length > 0 ? 1 : INDEX_KEY_VERSION);
  const marker = await readResetMarker(), since = marker ? Date.parse(marker.at) : -Infinity, kept = {}, dropped = [];
  let legacyCount = 0;
  for (const [id, entry] of Object.entries(sources)) {
    if (id === '__proto__') continue;
    if (!marker || Date.parse(entry?.at) > since) {
      kept[id] = entry;
      if (!entry?.skipped && entryKeyVersion(entry, effectiveStoredVersion) < INDEX_KEY_VERSION) legacyCount++;
    } else dropped.push(id);
  }
  const reset = [...new Set([...carried, ...dropped])].filter(id => !Object.hasOwn(kept, id));
  return {
    sources: kept,
    libraryId,
    keyVersion: legacyCount > 0 ? 1 : INDEX_KEY_VERSION,
    ...(legacyCount > 0 ? { legacyMigration: true, legacyCount } : {}),
    ...(reset.length ? { reset } : {}),
  };
}

/** Write the manifest whole to disk before it replaces the old one: refuses to clobber corrupt, unreadable, or newer-version manifests unless `recoverCorrupt` backs up first. */
export async function writeManifest(root, manifest, { lockOptions, recoverCorrupt = false } = {}) {
  if (!isPlainObject(manifest) || !isPlainObject(manifest.sources)) throw new Error('Expected manifest with "sources" object');
  const target = manifestPath(root), fallback = legacyManifestPath(root);
  const libraryId = normalizeLibraryId(manifest.libraryId) || retrievalRootId(root);
  const reset = (manifest.reset || []).filter(id => typeof id === 'string' && !Object.hasOwn(manifest.sources, id));
  const keyVersion = manifestNeedsMigration(manifest) ? 1 : INDEX_KEY_VERSION;
  const next = { libraryId, keyVersion, sources: manifest.sources, ...(reset.length ? { reset } : {}) };
  await withIndexLock(
    () => atomicUpdateJson(target, async prev => {
      if (prev === undefined) {
        try { await assertParentDir(target); } catch (dirError) { throw unreadableError(target, dirError); }
        if (fallback !== target) {
          const legacyRaw = await readOptionalFile(fallback);
          if (legacyRaw !== null) {
            try {
              parseManifestDocument(legacyRaw, fallback);
            } catch (error) {
              if (error?.code === 'json-unsupported-version') throw error;
              if (!recoverCorrupt) throw corruptError(fallback, error);
              await backupCorruptJsonFile(fallback);
            }
          }
        }
      }
      return next;
    }, {
      parse: parseManifestDocument,
      onCorrupt: corruptPolicy(recoverCorrupt),
      trailingNewline: true,
      ensureDir: true,
      sync: true,
    }),
    lockOptions,
  );
}

/** Whether the embedding model has been downloaded already (the search server's cache folder holds files). */
export async function modelCached() {
  try { return (await readdir(join(retrievalHome(), 'models'))).length > 0; } catch { return false; }
}

/**
 * What a build would do. `sources` are the course's pages, `library` the ids of every page in the library.
 * { add: pages new, changed, or needing namespace migration since they were indexed, unchanged: count,
 * skipped: count of pages recorded as having no searchable text (done until their text changes),
 * remove: indexed ids that left the library }.
 */
export function planIndex({ sources, library, manifest, libraryId }) {
  const indexed = manifest?.sources || {}, present = new Set(library);
  const lib = normalizeLibraryId(libraryId) || normalizeLibraryId(manifest?.libraryId);
  const manifestVersion = Number(manifest?.keyVersion) || (lib ? 1 : INDEX_KEY_VERSION);
  const add = [], migrate = [];
  let skipped = 0;
  for (const source of sources) {
    const entry = indexed[source.id];
    const hashChanged = entry?.hash !== contentHash(source.text);
    const needsMigration = Boolean(lib && entry && !entry.skipped && entryKeyVersion(entry, manifestVersion) < INDEX_KEY_VERSION);
    if (hashChanged) add.push(source);
    else if (needsMigration) { add.push(source); migrate.push(source); }
    else if (entry.skipped) skipped++;
  }
  return { add, migrate, unchanged: sources.length - add.length - skipped, skipped, remove: Object.keys(indexed).filter(id => !present.has(id)) };
}

/** Whether the search extension is running and offers the write tool: the one condition every build starts from. */
export const canIngest = port => (port?.tools?.() ?? []).some(tool => tool.name === INDEX_TOOLS.ingest);
export const indexUnavailable = () => new RetrievalError('retrieval-index-unavailable', '检索扩展还没有运行。到「设置 › 资料解析与检索扩展 › 检索扩展」看它的状态：还没安装就先安装（刚装完请稍等几秒）；装好了但没启动，在那里重新启动或修复。');

const NETWORK = /fetch failed|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN|network|download|huggingface|certificate|proxy|getaddrinfo/i;
const modelFailure = () => new RetrievalError('retrieval-model-download', `没能下载检索模型（首次建立索引需要联网，约 ${MODEL_DOWNLOAD_MB} MB）。请检查网络后重试；如果所在网络访问不了默认的下载地址，可以在「设置 › 资料解析与检索扩展 › 检索扩展」的高级选项里换一个模型下载地址。`);
const text = error => String(error?.message || error).slice(0, 300);

/** `target` keeps its identity (its caller holds it) and holds what `fresh` holds. */
function replaceContents(target, fresh) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, fresh);
}

function syncManifestVersion(manifest, lib) {
  if (!lib) return;
  manifest.libraryId = lib;
  if (manifestNeedsMigration(manifest)) {
    manifest.keyVersion = 1;
  } else {
    manifest.keyVersion = INDEX_KEY_VERSION;
    delete manifest.legacyMigration;
    delete manifest.legacyCount;
  }
}

/**
 * Index each page under its library-isolated source key, using bounded batches when the extension offers them.
 * `manifest` is updated in place (and handed to `save` every few pages and at the end);
 * `onProgress({ stage: 'model' | 'indexing', done, total })`; `onItem({ kind: 'ingest' | 'remove', id })` just before each write; `signal` stops between pages.
 * `onWait(true)` says another writer holds the index and this build waits for it, `onWait(false)` that the wait is over.
 * Once it holds the lock, `reload()` reads everything the plan is made from again, as `{ picked, library, manifest }`
 * (./contexts/generation/retrieval/index-plan.js): another writer may have been at work since the caller read it, waited for or not. The record is read
 * together with the library's pages as they are now, so a page that writer has just added and indexed is not taken for one that left the library.
 * Resolves { added, removed, unchanged, skipped (pages with no searchable text, those recorded earlier included), failed: [{ id, message }] }.
 * A page the search server cannot cut into passages (NO_CHUNKS_ANSWER) is recorded in the manifest as `skipped` and counts neither as a failure nor towards the limit.
 * Rejects with a RetrievalError: retrieval-index-unavailable (the extension is not running),
 * retrieval-model-download (nothing could be indexed because the model could not be fetched),
 * retrieval-index-failed (several pages in a row failed; `error.summary` is what was done and what failed until then).
 */
export async function buildIndex({ port, sources, library, manifest, libraryId, firstRun = false, signal, onProgress = () => {}, onItem = () => {},
  onWait = () => {}, reload, save = async () => {}, lockOptions }) {
  if (!canIngest(port)) throw indexUnavailable();
  let waited = false;
  return withIndexLock(async () => {
    if (waited) onWait(false);
    if (reload) {
      const now = await reload();
      sources = now.picked;
      library = now.library;
      replaceContents(manifest, now.manifest);
    }
    manifest.sources ||= {};
    const lib = normalizeLibraryId(libraryId) || normalizeLibraryId(manifest?.libraryId);
    const priorManifestVersion = Number(manifest?.keyVersion) || (lib ? 1 : INDEX_KEY_VERSION);
    const keyOf = id => sourceKey(id, lib);
    const { add, migrate, unchanged, skipped, remove } = planIndex({ sources, library, manifest, libraryId: lib });
    const migrateIds = new Set(migrate.map(source => source.id));
    const total = add.length + remove.length;
    const summary = { added: 0, ...(migrateIds.size ? { upgraded: 0 } : {}), removed: 0, unchanged, skipped, failed: [] };
    let done = 0, consecutive = 0, sinceSave = 0, dirty = false;
    const emit = stage => onProgress({ stage, done, total });
    const flush = async () => {
      if (!dirty) return;
      sinceSave = 0;
      syncManifestVersion(manifest, lib);
      await save(manifest);
    };
    emit(firstRun && add.length ? 'model' : 'indexing');
    try {
      for await (const { source, error: ingestError, batchEnd } of ingestPages({ port, add, document: pageDocument, sourceKey: keyOf, ingestTool: INDEX_TOOLS.ingest,
        timeoutMs: INGEST_TIMEOUT_MS, signal, onItem })) {
        try {
          if (ingestError) throw ingestError;
          const writtenKey = keyOf(source.id);
          const plainKey = `${scopedSourcePrefix(lib)}${source.id}`;
          manifest.sources[source.id] = {
            hash: contentHash(source.text),
            at: new Date().toISOString(),
            ...(lib ? { v: INDEX_KEY_VERSION } : {}),
            ...(writtenKey !== plainKey ? { key: writtenKey } : {}),
          };
          dirty = true;
          if (migrateIds.has(source.id)) summary.upgraded++; else summary.added++;
          consecutive = 0;
          if (++sinceSave >= SAVE_EVERY) await flush();
        } catch (error) {
          if (signal?.aborted) throw error;
          if (NO_CHUNKS_ANSWER.test(text(error))) {
            // The server keeps what it had under the key when it writes nothing: a page that was indexed with other text is taken out, as writing the changed page would have replaced it.
            // Never delete a legacy unscoped key when library isolation is active, as another library may share that legacy sourceId.
            const earlier = manifest.sources[source.id];
            const canDeleteEarlier = earlier && !earlier.skipped && (!lib || entryKeyVersion(earlier, priorManifestVersion) >= INDEX_KEY_VERSION);
            if (canDeleteEarlier) await port.call(INDEX_TOOLS.delete, { source: earlier?.key || keyOf(source.id) }, { signal }).catch(failure => { if (signal?.aborted) throw failure; });
            manifest.sources[source.id] = { hash: contentHash(source.text), at: new Date().toISOString(), skipped: NO_CHUNKS_MARK, ...(lib ? { v: INDEX_KEY_VERSION } : {}) };
            dirty = true;
            summary.skipped++;
            if (++sinceSave >= SAVE_EVERY) await flush();
          } else {
            if (summary.added + (summary.upgraded ?? 0) === 0 && summary.failed.length === 0 && NETWORK.test(text(error))) throw modelFailure();
            summary.failed.push({ id: source.id, message: text(error) });
            if (++consecutive >= MAX_CONSECUTIVE_FAILURES)
              throw Object.assign(new RetrievalError('retrieval-index-failed', `连续 ${consecutive} 页没能写入索引，已停止：${text(error)}`), { summary });
          }
        }
        done++;
        emit('indexing');
        if (batchEnd && dirty) await flush();
      }
      for (const id of remove) {
        signal?.throwIfAborted();
        onItem({ kind: 'remove', id });
        const earlier = manifest.sources[id];
        const canDeleteRemote = !lib || entryKeyVersion(earlier, priorManifestVersion) >= INDEX_KEY_VERSION;
        if (canDeleteRemote) {
          try { await port.call(INDEX_TOOLS.delete, { source: earlier?.key || keyOf(id) }, { signal }); } catch (error) { if (signal?.aborted) throw error; }
        }
        delete manifest.sources[id];
        dirty = true;
        summary.removed++; done++;
        emit('indexing');
      }
    } catch (error) {
      if (!signal?.aborted && summary.added + (summary.upgraded ?? 0) === 0 && summary.failed.length === 0 && NETWORK.test(text(error))) throw modelFailure();
      throw error;
    } finally { if (dirty) await flush().catch(() => {}); }
    return summary;
  }, { signal, ...lockOptions, onWait: () => { waited = true; onWait(true); } });
}
