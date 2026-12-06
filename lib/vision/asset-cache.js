/* Fail-closed disk cache for Luxury Vision IR JSON and raster assets:
   - Layout: <DSH_HOME>/study/cache/vision/<sha16(root)>/ir/<hh>/<cacheKey>.json
             <DSH_HOME>/study/cache/vision/<sha16(root)>/<hh>/<sha256>.<ext>
             <DSH_HOME>/study/cache/vision/<sha16(root)>/index.json
   - Windows safety: 2-char hash sharding, relative path strictly < 140 chars (no titles),
     canonicalPathKey for root hashing, and EBUSY/EPERM/EACCES skipped during LRU eviction.
   - Fail-closed persistence: every JSON read/write flows through lib/atomic-json.js.
     Corrupted or tampered JSON triggers backupCorruptJsonFile (.corrupt-*.bak) and throws
     CORRUPT_IR_CACHE — never silently swallowed or overwritten. */

import { createHash } from 'node:crypto';
import { readFile, stat, unlink } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import {
  atomicJson,
  atomicWriteFile,
  backupCorruptJsonFile,
  inspectJsonFile,
  parseJsonObject,
  serializeJsonFile,
  unreadableJsonError,
} from '../atomic-json.js';
import { resolveDshHome } from '../runtime/dsh-home.js';
import { sha256Json } from '../shared/hash.js';
import { canonicalPathKey } from '../store-lock.js';
import { detectRasterImageMime, MAX_LOCAL_IMAGE_BYTES } from '../study-image-policy.js';
import { createVisionAssetStorePort, createVisionError } from './ports.js';

export const DEFAULT_MAX_CACHE_BYTES = 512 * 1024 * 1024;
export const MAX_CACHE_RELATIVE_PATH = 140;
export const CACHE_SCHEMA_VERSION = 1;
export const LOCKED_CACHE_CODES = Object.freeze(new Set(['EBUSY', 'EPERM', 'EACCES']));

const CACHE_KEY_RE = /^[a-f0-9]{16,64}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const ALLOWED_ASSET_EXTS = Object.freeze(['png', 'jpg', 'webp', 'gif']);
const MIME_TO_EXT = Object.freeze({
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
});

/** @param {unknown} value */
export const isValidCacheKey = (value) => typeof value === 'string' && CACHE_KEY_RE.test(value);

/** @param {unknown} value */
export const isValidAssetSha256 = (value) => typeof value === 'string' && SHA256_HEX_RE.test(value);

/**
 * Deterministic 16-char lowercase hex identifier for a library root path.
 * @param {string} root
 * @returns {string}
 */
export function rootCacheId(root) {
  if (typeof root !== 'string' || !root.trim()) {
    throw new TypeError('root path must be a non-empty string');
  }
  return createHash('sha256').update(canonicalPathKey(root)).digest('hex').slice(0, 16);
}

/**
 * Compute a deterministic 64-hex IR cache key from content & prompt coordinates.
 * @param {{ imageSha256: string, irSchemaVersion: number | string, promptVersion: string, modelFamily: string, language?: string }} coords
 * @returns {string}
 */
export function computeIrCacheKey({ imageSha256, irSchemaVersion, promptVersion, modelFamily, language = 'zh' }) {
  if (!isValidAssetSha256(imageSha256)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'imageSha256 must be a 64-char lowercase hex SHA-256 digest');
  }
  return sha256Json({
    imageSha256,
    irSchemaVersion: String(irSchemaVersion),
    promptVersion: String(promptVersion),
    modelFamily: String(modelFamily),
    language: String(language),
  });
}

/**
 * Resolve `<DSH_HOME>/study/cache/vision/<sha16(root)>` (aligned with Desktop local-server & opener).
 * @param {string} root
 * @param {{ env?: NodeJS.ProcessEnv, home?: string, dshHomeDir?: string }} [options]
 * @returns {{ dshHomeDir: string, rootId: string, cacheRoot: string, relativeRoot: string }}
 */
export function visionCacheRoot(root, { env = process.env, home, dshHomeDir } = {}) {
  const baseHome = typeof dshHomeDir === 'string' && dshHomeDir.trim()
    ? resolve(dshHomeDir)
    : resolveDshHome({ env, home });
  const rootId = rootCacheId(root);
  const cacheRoot = join(baseHome, 'study', 'cache', 'vision', rootId);
  const relativeRoot = `study/cache/vision/${rootId}`;
  return { dshHomeDir: baseHome, rootId, cacheRoot, relativeRoot };
}

/**
 * Verify that `candidatePath` stays strictly inside `baseDir` and its relative path under `DSH_HOME` is `< 140` chars.
 * @param {string} dshHomeDir
 * @param {string} cacheRoot
 * @param {string} relUnderCache
 * @returns {{ fullPath: string, dshRelativePath: string }}
 */
function guardCachePath(dshHomeDir, cacheRoot, relUnderCache) {
  if (relUnderCache.includes('\0') || relUnderCache.includes('..') || relUnderCache.includes('\\')) {
    throw createVisionError('ASSET_ACCESS_DENIED', `Unsafe vision cache relative path: ${relUnderCache}`);
  }
  const fullPath = resolve(cacheRoot, relUnderCache);
  const relFromCache = relative(cacheRoot, fullPath);
  if (!relFromCache || relFromCache.startsWith('..') || relFromCache.split(sep).includes('..')) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Resolved vision cache path escapes cache root');
  }
  const dshRelativePath = relative(dshHomeDir, fullPath).replaceAll('\\', '/');
  if (dshRelativePath.length >= MAX_CACHE_RELATIVE_PATH) {
    throw createVisionError(
      'ASSET_ACCESS_DENIED',
      `Vision cache path length (${dshRelativePath.length}) exceeds ${MAX_CACHE_RELATIVE_PATH - 1} char Windows MAX_PATH guard`,
      { dshRelativePath },
    );
  }
  return { fullPath, dshRelativePath };
}

/**
 * Parse and validate an IR cache JSON file. Throws on malformed JSON or tampered envelope structure.
 * @param {string} text
 * @returns {{ version: number, cacheKey: string, updatedAt: string, data: Record<string, unknown> }}
 */
function parseIrEnvelope(text) {
  const obj = parseJsonObject(text);
  if (obj.version !== CACHE_SCHEMA_VERSION) {
    throw new Error(`Invalid IR cache version: ${String(obj.version)}`);
  }
  if (!isValidCacheKey(obj.cacheKey)) {
    throw new Error('Invalid IR cacheKey field');
  }
  if (typeof obj.updatedAt !== 'string' || !obj.updatedAt) {
    throw new Error('Missing IR updatedAt field');
  }
  if (!obj.data || typeof obj.data !== 'object' || Array.isArray(obj.data)) {
    throw new Error('Invalid IR data payload');
  }
  return /** @type {{ version: number, cacheKey: string, updatedAt: string, data: Record<string, unknown> }} */ (obj);
}

/**
 * @typedef {{ relPath: string, kind: 'ir' | 'asset', bytes: number, lastAccessMs: number }} CacheIndexEntry
 * @typedef {{ version: number, totalBytes: number, entries: Record<string, CacheIndexEntry> }} CacheIndex
 */

/** @returns {CacheIndex} */
function emptyIndex() {
  return { version: CACHE_SCHEMA_VERSION, totalBytes: 0, entries: {} };
}

/**
 * Parse and validate `index.json`. Throws on tampered/invalid structure so fail-closed backup runs.
 * @param {string} text
 * @returns {CacheIndex}
 */
function parseIndexObject(text) {
  const obj = parseJsonObject(text);
  if (obj.version !== CACHE_SCHEMA_VERSION) {
    throw new Error(`Invalid vision cache index version: ${String(obj.version)}`);
  }
  if (!obj.entries || typeof obj.entries !== 'object' || Array.isArray(obj.entries)) {
    throw new Error('Invalid vision cache index entries');
  }
  let totalBytes = 0;
  /** @type {Record<string, CacheIndexEntry>} */
  const entries = {};
  for (const [key, raw] of Object.entries(obj.entries)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`Invalid vision cache index entry: ${key}`);
    }
    const entry = /** @type {Record<string, unknown>} */ (raw);
    if (
      typeof entry.relPath !== 'string'
      || !entry.relPath
      || (entry.kind !== 'ir' && entry.kind !== 'asset')
      || typeof entry.bytes !== 'number'
      || !Number.isFinite(entry.bytes)
      || entry.bytes < 0
      || typeof entry.lastAccessMs !== 'number'
      || !Number.isFinite(entry.lastAccessMs)
    ) {
      throw new Error(`Malformed vision cache index entry: ${key}`);
    }
    entries[key] = {
      relPath: entry.relPath,
      kind: entry.kind,
      bytes: Math.trunc(entry.bytes),
      lastAccessMs: Math.trunc(entry.lastAccessMs),
    };
    totalBytes += entries[key].bytes;
  }
  return { version: CACHE_SCHEMA_VERSION, totalBytes, entries };
}

/**
 * Isolate a corrupt JSON file via `backupCorruptJsonFile` and throw coded `CORRUPT_IR_CACHE`.
 * @param {string} file
 * @param {unknown} cause
 * @returns {Promise<never>}
 */
async function isolateCorruptCacheFile(file, cause) {
  const backup = await backupCorruptJsonFile(file, { sync: true });
  throw createVisionError(
    'CORRUPT_IR_CACHE',
    `Corrupt vision cache JSON (${basename(file)}) backed up to ${basename(backup.backupPath)}`,
    { file, backupPath: backup.backupPath, backupBytes: backup.bytes, cause },
  );
}

/**
 * Create a fail-closed, 512 MiB LRU Vision asset & IR cache under `<DSH_HOME>/study/cache/vision/<sha16(root)>`.
 * Implements `VisionAssetStorePort`.
 * @param {string} root
 * @param {{
 *   env?: NodeJS.ProcessEnv,
 *   home?: string,
 *   dshHomeDir?: string,
 *   maxBytes?: number,
 *   maxAssetBytes?: number,
 *   now?: () => number,
 *   unlinkFile?: (path: string) => Promise<void>,
 * }} [options]
 */
export function createVisionAssetCache(root, {
  env = process.env,
  home,
  dshHomeDir,
  maxBytes = DEFAULT_MAX_CACHE_BYTES,
  maxAssetBytes = MAX_LOCAL_IMAGE_BYTES,
  now = Date.now,
  unlinkFile = unlink,
} = {}) {
  if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes) || maxBytes < 1) {
    throw new TypeError(`maxBytes must be a positive finite number (got ${String(maxBytes)})`);
  }
  if (typeof maxAssetBytes !== 'number' || !Number.isFinite(maxAssetBytes) || maxAssetBytes < 1) {
    throw new TypeError(`maxAssetBytes must be a positive finite number (got ${String(maxAssetBytes)})`);
  }

  const { dshHomeDir: resolvedHome, rootId, cacheRoot } = visionCacheRoot(root, { env, home, dshHomeDir });
  const indexPath = join(cacheRoot, 'index.json');

  /** @param {string} cacheKey */
  function irPathFor(cacheKey) {
    if (!isValidCacheKey(cacheKey)) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Invalid vision IR cacheKey: ${String(cacheKey)}`);
    }
    const shard = cacheKey.slice(0, 2);
    const relUnderCache = `ir/${shard}/${cacheKey}.json`;
    const { fullPath, dshRelativePath } = guardCachePath(resolvedHome, cacheRoot, relUnderCache);
    return { fullPath, relUnderCache, dshRelativePath };
  }

  /** @param {string} sha256 @param {string} ext */
  function assetPathFor(sha256, ext) {
    if (!isValidAssetSha256(sha256)) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Invalid vision asset sha256: ${String(sha256)}`);
    }
    if (!ALLOWED_ASSET_EXTS.includes(ext)) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Unsupported vision asset extension: ${String(ext)}`);
    }
    const shard = sha256.slice(0, 2);
    const relUnderCache = `${shard}/${sha256}.${ext}`;
    const { fullPath, dshRelativePath } = guardCachePath(resolvedHome, cacheRoot, relUnderCache);
    return { fullPath, relUnderCache, dshRelativePath };
  }

  /**
   * Read `index.json` fail-closed. Must be called inside `serializeJsonFile(indexPath, ...)`.
   * @returns {Promise<CacheIndex>}
   */
  async function readIndexUnlocked() {
    const inspected = await inspectJsonFile(indexPath, {
      parse: parseIndexObject,
      supported: CACHE_SCHEMA_VERSION,
    });
    if (inspected.status === 'missing') return emptyIndex();
    if (inspected.status === 'unsupported-version') {
      throw createVisionError('UNSUPPORTED_IR_VERSION', inspected.error.message, { file: indexPath, cause: inspected.error });
    }
    if (inspected.status === 'unreadable') {
      throw unreadableJsonError(indexPath, inspected.error);
    }
    if (inspected.status === 'corrupt') {
      return isolateCorruptCacheFile(indexPath, inspected.error);
    }
    return inspected.value;
  }

  /**
   * Evict oldest entries in `index` until `totalBytes <= maxBytes`, skipping Windows locked files (`EBUSY`/`EPERM`/`EACCES`).
   * @param {CacheIndex} index
   * @param {Set<string>} [protectedIds]
   * @returns {Promise<{ evicted: number, skipped: number }>}
   */
  async function evictUnlocked(index, protectedIds = new Set()) {
    let evicted = 0;
    let skipped = 0;
    if (index.totalBytes <= maxBytes) return { evicted, skipped };

    const candidates = Object.entries(index.entries)
      .filter(([entryId]) => !protectedIds.has(entryId))
      .sort((a, b) => a[1].lastAccessMs - b[1].lastAccessMs || a[0].localeCompare(b[0]));

    for (const [entryId, entry] of candidates) {
      if (index.totalBytes <= maxBytes) break;
      const { fullPath } = guardCachePath(resolvedHome, cacheRoot, entry.relPath);
      try {
        await unlinkFile(fullPath);
        delete index.entries[entryId];
        index.totalBytes = Math.max(0, index.totalBytes - entry.bytes);
        evicted += 1;
      } catch (error) {
        const code = error && typeof error === 'object' ? /** @type {{ code?: string }} */ (error).code : undefined;
        if (code === 'ENOENT') {
          delete index.entries[entryId];
          index.totalBytes = Math.max(0, index.totalBytes - entry.bytes);
          evicted += 1;
          continue;
        }
        if (code && LOCKED_CACHE_CODES.has(code)) {
          skipped += 1;
          continue;
        }
        throw error;
      }
    }
    return { evicted, skipped };
  }

  /**
   * Serialized atomic read-modify-write of `index.json` with fail-closed corruption handling.
   * @template T
   * @param {(index: CacheIndex) => Promise<{ write: boolean, result: T }> | { write: boolean, result: T }} mutate
   * @returns {Promise<T>}
   */
  function withIndex(mutate) {
    return serializeJsonFile(indexPath, async () => {
      const index = await readIndexUnlocked();
      const { write, result } = await mutate(index);
      if (write) {
        await atomicJson(indexPath, index, { ensureDir: true, sync: true, trailingNewline: true });
      }
      return result;
    });
  }

  /** @param {string} cacheKey */
  async function getIr(cacheKey) {
    const { fullPath, relUnderCache } = irPathFor(cacheKey);
    const envelope = await serializeJsonFile(fullPath, async () => {
      const inspected = await inspectJsonFile(fullPath, {
        parse: parseIrEnvelope,
        supported: CACHE_SCHEMA_VERSION,
      });
      if (inspected.status === 'missing') return null;
      if (inspected.status === 'unsupported-version') {
        throw createVisionError('UNSUPPORTED_IR_VERSION', inspected.error.message, { file: fullPath, cause: inspected.error });
      }
      if (inspected.status === 'unreadable') {
        throw unreadableJsonError(fullPath, inspected.error);
      }
      if (inspected.status === 'corrupt') {
        return isolateCorruptCacheFile(fullPath, inspected.error);
      }
      if (inspected.value.cacheKey !== cacheKey) {
        return isolateCorruptCacheFile(fullPath, new Error(`cacheKey mismatch: expected ${cacheKey}, got ${inspected.value.cacheKey}`));
      }
      return inspected.value;
    });

    if (!envelope) return null;

    const info = await stat(fullPath).catch(() => null);
    const entryId = `ir:${cacheKey}`;
    await withIndex((index) => {
      const prev = index.entries[entryId];
      const entryBytes = info?.size ?? prev?.bytes ?? 0;
      if (prev) index.totalBytes = Math.max(0, index.totalBytes - prev.bytes);
      index.entries[entryId] = { relPath: relUnderCache, kind: 'ir', bytes: entryBytes, lastAccessMs: Math.trunc(now()) };
      index.totalBytes += entryBytes;
      return { write: true, result: undefined };
    });

    return envelope.data;
  }

  /**
   * @param {string} cacheKey
   * @param {Record<string, unknown>} payload
   */
  async function putIr(cacheKey, payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new TypeError('Vision IR payload must be a plain JSON object');
    }
    const { fullPath, relUnderCache } = irPathFor(cacheKey);
    const timestamp = Math.trunc(now());
    const envelope = {
      version: CACHE_SCHEMA_VERSION,
      cacheKey,
      updatedAt: new Date(timestamp).toISOString(),
      data: payload,
    };

    const writtenBytes = await serializeJsonFile(fullPath, async () => {
      const existing = await inspectJsonFile(fullPath, {
        parse: parseIrEnvelope,
        supported: CACHE_SCHEMA_VERSION,
      });
      if (existing.status === 'unsupported-version') {
        throw createVisionError('UNSUPPORTED_IR_VERSION', existing.error.message, { file: fullPath, cause: existing.error });
      }
      if (existing.status === 'unreadable') {
        throw unreadableJsonError(fullPath, existing.error);
      }
      if (existing.status === 'corrupt') {
        return isolateCorruptCacheFile(fullPath, existing.error);
      }
      await atomicJson(fullPath, envelope, { ensureDir: true, sync: true, trailingNewline: true });
      const info = await stat(fullPath);
      return info.size;
    });

    const entryId = `ir:${cacheKey}`;
    await withIndex(async (index) => {
      const prev = index.entries[entryId];
      if (prev) index.totalBytes = Math.max(0, index.totalBytes - prev.bytes);
      index.entries[entryId] = { relPath: relUnderCache, kind: 'ir', bytes: writtenBytes, lastAccessMs: timestamp };
      index.totalBytes += writtenBytes;
      await evictUnlocked(index, new Set([entryId]));
      return { write: true, result: undefined };
    });

    return { path: fullPath, bytes: writtenBytes };
  }

  /** @param {string} cacheKey */
  async function deleteIr(cacheKey) {
    const { fullPath } = irPathFor(cacheKey);
    let removed = false;
    await serializeJsonFile(fullPath, async () => {
      try {
        await unlinkFile(fullPath);
        removed = true;
      } catch (error) {
        const code = error && typeof error === 'object' ? /** @type {{ code?: string }} */ (error).code : undefined;
        if (code === 'ENOENT') return;
        if (code && LOCKED_CACHE_CODES.has(code)) return;
        throw error;
      }
    });
    const entryId = `ir:${cacheKey}`;
    await withIndex((index) => {
      const prev = index.entries[entryId];
      if (!prev) return { write: false, result: undefined };
      delete index.entries[entryId];
      index.totalBytes = Math.max(0, index.totalBytes - prev.bytes);
      return { write: true, result: undefined };
    });
    return removed;
  }

  /** @param {Uint8Array} rawBytes */
  async function putAsset(rawBytes) {
    if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength === 0) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', 'Cached vision asset must be non-empty binary bytes');
    }
    if (rawBytes.byteLength > maxAssetBytes) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', `Cached vision asset exceeds ${maxAssetBytes} bytes`);
    }
    const bytes = Buffer.isBuffer(rawBytes) ? rawBytes : Buffer.from(rawBytes);
    const mimeType = detectRasterImageMime(bytes);
    const ext = mimeType ? MIME_TO_EXT[mimeType] : undefined;
    if (!mimeType || !ext) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', 'Cached vision asset failed raster magic-byte verification');
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { fullPath, relUnderCache } = assetPathFor(sha256, ext);
    const timestamp = Math.trunc(now());

    await serializeJsonFile(fullPath, async () => {
      await atomicWriteFile(fullPath, bytes, { ensureDir: true, sync: true });
    });

    const entryId = `asset:${sha256}`;
    await withIndex(async (index) => {
      const prev = index.entries[entryId];
      if (prev) index.totalBytes = Math.max(0, index.totalBytes - prev.bytes);
      index.entries[entryId] = { relPath: relUnderCache, kind: 'asset', bytes: bytes.byteLength, lastAccessMs: timestamp };
      index.totalBytes += bytes.byteLength;
      await evictUnlocked(index, new Set([entryId]));
      return { write: true, result: undefined };
    });

    return { sha256, mimeType, ext, path: fullPath, bytes: bytes.byteLength };
  }

  /** @param {string} sha256 */
  async function getAsset(sha256) {
    if (!isValidAssetSha256(sha256)) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Invalid vision asset sha256: ${String(sha256)}`);
    }
    for (const ext of ALLOWED_ASSET_EXTS) {
      const { fullPath, relUnderCache } = assetPathFor(sha256, ext);
      let bytes;
      try {
        bytes = await readFile(fullPath);
      } catch (error) {
        if (error && typeof error === 'object' && /** @type {{ code?: string }} */ (error).code === 'ENOENT') continue;
        throw error;
      }
      const mimeType = detectRasterImageMime(bytes);
      if (!mimeType || MIME_TO_EXT[mimeType] !== ext) {
        throw createVisionError('IMAGE_PAYLOAD_REJECTED', `Cached asset ${sha256}.${ext} failed magic-byte check`);
      }
      const entryId = `asset:${sha256}`;
      await withIndex((index) => {
        const prev = index.entries[entryId];
        if (prev) index.totalBytes = Math.max(0, index.totalBytes - prev.bytes);
        index.entries[entryId] = { relPath: relUnderCache, kind: 'asset', bytes: bytes.byteLength, lastAccessMs: Math.trunc(now()) };
        index.totalBytes += bytes.byteLength;
        return { write: true, result: undefined };
      });
      return { bytes, mimeType, ext, path: fullPath };
    }
    return null;
  }

  async function prune() {
    return withIndex(async (index) => {
      const { evicted, skipped } = await evictUnlocked(index);
      return { write: evicted > 0, result: { evicted, skipped, totalBytes: index.totalBytes } };
    });
  }

  async function stats() {
    return withIndex((index) => ({
      write: false,
      result: {
        cacheRoot,
        totalBytes: index.totalBytes,
        maxBytes,
        entryCount: Object.keys(index.entries).length,
      },
    }));
  }

  const port = createVisionAssetStorePort({ getIr, putIr, deleteIr, getAsset, putAsset, prune, stats });
  return Object.freeze({
    ...port,
    cacheRoot,
    rootId,
    indexPath,
    irPathFor,
    assetPathFor,
  });
}
