import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, realpath, rename, rm, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, Writable } from 'node:stream';
import { megabytes } from '../../office/limits.js';
import { canonicalPathKey } from '../../store-lock.js';
import { ORIGINAL_MAX_BYTES, attachmentPath, bytesHash, formatFor } from './files.js';

/* Originals that are attached to a document that only kept its text (WP "补全原文件").
   Two ways to hold one: a COPY in the library (version.attachment, exactly like a retained original) or a REFERENCE
   to the learner's own file (version.external: path, size, mtime, hash). Files are always read in small chunks here;
   only a file that must be parsed (to verify it) or served to the reader is ever held in memory, and never more than
   ORIGINAL_MAX_BYTES. */

export { ORIGINAL_MAX_BYTES };
const CHUNK = 256 * 1024;
const tooBig = () => new Error(`Document must be a file of at most ${megabytes(ORIGINAL_MAX_BYTES)} MB`);
const GONE = new Set(['ENOENT', 'ENOTDIR']);
const DENIED = new Set(['EACCES', 'EPERM', 'EBUSY']);
const drain = () => new Writable({ write(_chunk, _encoding, done) { done(); } });

/** SHA-256 of a file, read as a stream of small chunks. onChunk(size) is for tests and progress. */
export async function hashFile(path, { limit = Infinity, onChunk } = {}) {
  const hash = createHash('sha256');
  let bytes = 0;
  const counted = new Transform({ transform(chunk, _encoding, done) {
    bytes += chunk.length;
    if (bytes > limit) return done(tooBig());
    hash.update(chunk); onChunk?.(chunk.length); done();
  } });
  await pipeline(createReadStream(path, { highWaterMark: CHUNK }), counted, drain());
  return { hash: hash.digest('hex'), bytes };
}

/** The file's bytes (bounded by `expected`, which is the size recorded when it was attached), verified against its recorded hash. */
export async function readFileChecked(path, { bytes: expected, hash: wanted }) {
  const chunks = []; let size = 0;
  const hash = createHash('sha256');
  const collector = new Transform({ transform(chunk, _encoding, done) {
    size += chunk.length;
    if (size > expected) return done(new Error('The original changed while being read'));
    hash.update(chunk); chunks.push(chunk); done();
  } });
  await pipeline(createReadStream(path, { highWaterMark: CHUNK }), collector, drain());
  if (size !== expected || hash.digest('hex') !== wanted) throw new Error('The original changed while being read');
  return Buffer.concat(chunks, size);
}

/**
 * What a path names: an absolute file of the document's own type. A referenced original has no size limit (nothing is copied or loaded);
 * `limit` is for a file that will be copied. Throws plain English errors a person can act on.
 */
export async function inspectFile(input, format, { limit = Infinity } = {}) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('Provide the original file path');
  if (!isAbsolute(input)) throw new Error('Document path must be absolute');
  const path = resolve(input);
  let real, info;
  try { real = await realpath(path); info = await stat(path); }
  catch (error) {
    if (GONE.has(error.code)) throw new Error(`The file was not found: ${path}`);
    if (DENIED.has(error.code)) throw new Error(`The file cannot be read: ${path}`);
    throw error;
  }
  if (!info.isFile()) throw new Error(`The path is not a file: ${path}`);
  if (info.size > limit) throw tooBig();
  const own = formatFor({ filename: path });
  if (own !== format) throw new Error(`The file must be the same type as the document (${format}), not ${own}`);
  return { path, realPath: real, bytes: info.size, mtimeMs: info.mtimeMs };
}

/** Bytes that arrived in a request (a file the browser chose), within the same limit. */
export function decodeUpload(encoded) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(ORIGINAL_MAX_BYTES / 3) * 4 || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))
    throw new Error(`Invalid document dataBase64 or document exceeds ${megabytes(ORIGINAL_MAX_BYTES)} MB`);
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.toString('base64') !== encoded) throw new Error('Invalid document dataBase64');
  return bytes;
}

/** Copy a file into the library as a retained original (same content-addressed place and shape as retainOriginal), streaming. */
export async function copyOriginalFile(root, path, format) {
  const folder = join(root, 'attachments', 'materials');
  await mkdir(folder, { recursive: true });
  const temporary = join(folder, `.incoming-${randomUUID()}.tmp`), hash = createHash('sha256');
  let bytes = 0;
  const copier = new Transform({ transform(chunk, _encoding, done) {
    bytes += chunk.length;
    if (bytes > ORIGINAL_MAX_BYTES) return done(tooBig());
    hash.update(chunk); done(null, chunk);
  } });
  try {
    await pipeline(createReadStream(path, { highWaterMark: CHUNK }), copier, createWriteStream(temporary, { flags: 'wx' }));
    const digest = hash.digest('hex');
    const attachment = { path: `attachments/materials/${digest}.${format}`, hash: digest, bytes, format };
    const target = attachmentPath(root, attachment);
    const existing = await stat(target).catch(() => null);
    if (existing) {
      if (existing.size !== bytes || (await hashFile(target)).hash !== digest) throw new Error('The retained original has changed; restore the original attachment before continuing');
    } else await rename(temporary, target);
    const savedInfo = await stat(target).catch(() => null);
    if (savedInfo?.isFile()) rememberVerifiedCopy(target, savedInfo, digest);
    return attachment;
  } finally { await rm(temporary, { force: true }); }
}

/** Write bytes that arrived in a request as a retained original of any size within the limit. */
export async function storeOriginalBytes(root, bytes, format) {
  const attachment = { path: `attachments/materials/${bytesHash(bytes)}.${format}`, hash: bytesHash(bytes), bytes: bytes.length, format };
  const target = attachmentPath(root, attachment);
  await mkdir(dirname(target), { recursive: true });
  const existing = await stat(target).catch(() => null);
  if (existing) {
    if (existing.size !== bytes.length || (await hashFile(target)).hash !== attachment.hash) throw new Error('The retained original has changed; restore the original attachment before continuing');
    rememberVerifiedCopy(target, existing, attachment.hash);
    return attachment;
  }
  const temporary = `${target}.${randomUUID()}.tmp`;
  try { await pipeline(async function* () { yield bytes; }, createWriteStream(temporary, { flags: 'wx' })); await rename(temporary, target); }
  finally { await rm(temporary, { force: true }); }
  const savedInfo = await stat(target).catch(() => null);
  if (savedInfo?.isFile()) rememberVerifiedCopy(target, savedInfo, attachment.hash);
  return attachment;
}

/** The record kept on a document revision for a referenced original. */
export const externalRecord = (file, hash, format, verifiedAt = new Date().toISOString()) =>
  ({ path: file.path, realPath: file.realPath, bytes: file.bytes, mtimeMs: file.mtimeMs, hash, format, verifiedAt });

/* A referenced file whose date changed (copied, synced, opened and saved by a viewer) or a library copy whose mtime changed
   is hashed again to know it is still the one that was verified. That read of a whole big file must not happen on every call
   (document.get, every page asked for, every row of a list): the answer is remembered per canonical path, size, date and hash
   in a bounded LRU, a hash already running is shared by whoever asks for it, and only one file is hashed at a time (a list of
   fifty big books does not read them in parallel). The memory is this process's only. */
const verifiedStamps = new Set(), observedCopyMtime = new Map(), hashing = new Map(), rehashed = { hashes: 0, active: 0, peak: 0 };
let hashQueue = Promise.resolve();
const STAMPS_KEPT = 500;
/** For tests: how many full re-hashes ran, and the most that ran at once. */
export const rehashStats = () => ({ ...rehashed });

const stampKeyOf = (path, info, hash) => `${canonicalPathKey(path)}|${info.size}|${info.mtimeMs}|${hash}`;
const copyKeyOf = (path, hash) => `${canonicalPathKey(path)}|${hash}`;

function touchStamp(key) {
  verifiedStamps.delete(key);
  verifiedStamps.add(key);
  if (verifiedStamps.size > STAMPS_KEPT) verifiedStamps.delete(verifiedStamps.keys().next().value);
}

function rememberObservedCopy(copyKey, mtimeMs) {
  observedCopyMtime.delete(copyKey);
  observedCopyMtime.set(copyKey, mtimeMs);
  if (observedCopyMtime.size > STAMPS_KEPT) observedCopyMtime.delete(observedCopyMtime.keys().next().value);
}

function rememberVerifiedCopy(path, info, hash) {
  touchStamp(stampKeyOf(path, info, hash));
  rememberObservedCopy(copyKeyOf(path, hash), info.mtimeMs);
}

function stillTheFile(path, info, hash, { limit = Infinity, bypassCache = false } = {}) {
  const key = stampKeyOf(path, info, hash);
  if (!bypassCache && verifiedStamps.has(key)) {
    touchStamp(key);
    return Promise.resolve(true);
  }
  const inflightKey = bypassCache ? `deep:${key}` : key;
  if (!hashing.has(inflightKey)) {
    const run = hashQueue.then(async () => {
      rehashed.active += 1; rehashed.peak = Math.max(rehashed.peak, rehashed.active); rehashed.hashes += 1;
      try {
        const { hash: digest, bytes } = await hashFile(path, { limit });
        const same = bytes === info.size && digest === hash;
        if (same) touchStamp(key);
        else verifiedStamps.delete(key);
        return same;
      } finally { rehashed.active -= 1; }
    });
    hashQueue = run.catch(() => {});
    hashing.set(inflightKey, run);
    run.then(() => hashing.delete(inflightKey), () => hashing.delete(inflightKey));
  }
  return hashing.get(inflightKey);
}

/**
 * Where a revision's original stands. Cheap by default (a size and date check for a copy or referenced file);
 * `deep` reads and verifies the bytes. Never throws for a file that is merely missing, moved, changed or unreadable.
 */
export async function originalStatus(root, version, { deep = false } = {}) {
  const attachment = version.attachment;
  if (attachment) {
    const intact = await copyIntact(root, attachment, { deep });
    if (intact) return { mode: 'copy', status: 'ok', bytes: attachment.bytes, format: attachment.format };
    if (!version.external) return { mode: 'copy', status: 'missing', bytes: attachment.bytes, format: attachment.format };
  }
  const external = version.external;
  if (!external) return { mode: null, status: 'none' };
  const base = { mode: 'reference', path: external.path, bytes: external.bytes, format: external.format, verifiedAt: external.verifiedAt };
  let info, real;
  try { info = await stat(external.path); real = await realpath(external.path); }
  catch (error) { return { ...base, status: GONE.has(error.code) ? 'missing' : 'unreadable', reason: GONE.has(error.code) ? 'missing' : 'unreadable' }; }
  if (!info.isFile()) return { ...base, status: 'missing', reason: 'missing' };
  if (real !== (external.realPath || external.path)) return { ...base, status: 'changed', reason: 'redirected' };
  if (info.size !== external.bytes) return { ...base, status: 'changed', reason: 'changed' };
  if (deep || info.mtimeMs !== external.mtimeMs) {
    try { if (!(deep ? (await hashFile(external.path)).hash === external.hash : await stillTheFile(external.path, info, external.hash))) return { ...base, status: 'changed', reason: 'changed' }; }
    catch { return { ...base, status: 'unreadable', reason: 'unreadable' }; }
  }
  return { ...base, status: 'ok' };
}

async function copyIntact(root, attachment, { deep = false } = {}) {
  const file = attachmentPath(root, attachment);
  let info;
  try { info = await stat(file); }
  catch (error) {
    if (GONE.has(error.code) || DENIED.has(error.code) || error.code === 'EISDIR') return false;
    throw error;
  }
  if (!info.isFile() || info.size !== attachment.bytes || info.size > ORIGINAL_MAX_BYTES) return false;
  const cKey = copyKeyOf(file, attachment.hash);
  if (deep) {
    try {
      const same = await stillTheFile(file, info, attachment.hash, { limit: ORIGINAL_MAX_BYTES, bypassCache: true });
      if (same) rememberObservedCopy(cKey, info.mtimeMs);
      else observedCopyMtime.delete(cKey);
      return same;
    } catch (error) {
      if (GONE.has(error.code) || DENIED.has(error.code) || error.code === 'EISDIR' || /at most \d+ MB/.test(error.message)) return false;
      throw error;
    }
  }
  const sKey = stampKeyOf(file, info, attachment.hash);
  if (verifiedStamps.has(sKey)) {
    touchStamp(sKey);
    rememberObservedCopy(cKey, info.mtimeMs);
    return true;
  }
  const observed = observedCopyMtime.get(cKey);
  if (observed !== undefined && observed !== info.mtimeMs) {
    try {
      const same = await stillTheFile(file, info, attachment.hash, { limit: ORIGINAL_MAX_BYTES });
      if (same) rememberObservedCopy(cKey, info.mtimeMs);
      return same;
    } catch (error) {
      if (GONE.has(error.code) || DENIED.has(error.code) || error.code === 'EISDIR' || /at most \d+ MB/.test(error.message)) return false;
      throw error;
    }
  }
  rememberObservedCopy(cKey, info.mtimeMs);
  return true;
}

/**
 * Where a revision's original is on disk, without reading it: { status: 'ok', mode, path, bytes, mtimeMs } for a copy in the library or a referenced file that is still the one
 * that was verified; else { status: 'unavailable', reason, path? }. For what reads a file in pieces (a page of a big PDF), never from a path the caller sends.
 */
export async function originalLocation(root, version) {
  const state = await originalStatus(root, version);
  if (state.status !== 'ok') return { status: 'unavailable', reason: state.reason || state.status, ...(state.path ? { path: state.path } : {}) };
  const path = state.mode === 'copy' ? attachmentPath(root, version.attachment) : version.external.path;
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return { status: 'unavailable', reason: 'missing', path };
  return { status: 'ok', mode: state.mode, path, bytes: info.size, mtimeMs: info.mtimeMs };
}

/**
 * Open a revision's verified original on disk as a streaming file-descriptor source without reading the whole file
 * into memory (avoids the >40 MiB `too-large` refusal and 3x base64 RPC memory blowup).
 * Callers MUST close the returned source via `await source.close()` (or `await using`).
 */
export async function openDocumentSource(root, version) {
  const location = await originalLocation(root, version);
  if (location.status !== 'ok') return location;
  const format = (location.mode === 'copy' ? version.attachment?.format : version.external?.format) || formatFor({ filename: location.path });
  let handle;
  try {
    handle = await open(location.path, 'r');
  } catch (error) {
    if (GONE.has(error?.code)) return { status: 'unavailable', reason: 'missing', path: location.path };
    if (DENIED.has(error?.code)) return { status: 'unavailable', reason: 'unreadable', path: location.path };
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      await handle.close().catch(() => {});
      return { status: 'unavailable', reason: 'missing', path: location.path };
    }
    if (info.size !== location.bytes || info.mtimeMs !== location.mtimeMs) {
      await handle.close().catch(() => {});
      return { status: 'unavailable', reason: 'changed', path: location.path };
    }
  } catch (error) {
    await handle.close().catch(() => {});
    if (GONE.has(error?.code)) return { status: 'unavailable', reason: 'missing', path: location.path };
    if (DENIED.has(error?.code)) return { status: 'unavailable', reason: 'unreadable', path: location.path };
    throw error;
  }
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await handle.close().catch(() => {});
  };
  const readRange = async (offset, length) => {
    if (closed) throw new Error('Document source is closed');
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > location.bytes) {
      throw Object.assign(new RangeError(`Byte range [${offset}, ${offset + length}) is outside document size (${location.bytes} bytes)`), { code: 'range-out-of-bounds' });
    }
    if (length === 0) return Buffer.alloc(0);
    const buffer = Buffer.allocUnsafe(length);
    let filled = 0;
    while (filled < length) {
      const { bytesRead } = await handle.read(buffer, filled, length - filled, offset + filled);
      if (bytesRead === 0) throw Object.assign(new Error('The original changed while being read'), { code: 'changed' });
      filled += bytesRead;
    }
    return buffer;
  };
  return {
    status: 'ok',
    mode: location.mode,
    format,
    path: location.path,
    bytes: location.bytes,
    mtimeMs: location.mtimeMs,
    handle,
    readRange,
    close,
    [Symbol.asyncDispose]: close,
  };
}

/**
 * The verified bytes of a revision's original, for the reader. A referenced file is read from its stored path only,
 * and only if it is still the very file that was verified; otherwise the reason is returned, never the bytes.
 */
export async function readOriginal(root, version) {
  const attachment = version.attachment;
  if (attachment) {
    const file = attachmentPath(root, attachment);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && info.size === attachment.bytes && info.size <= ORIGINAL_MAX_BYTES) {
      try {
        const bytes = await readFileChecked(file, attachment);
        rememberVerifiedCopy(file, info, attachment.hash);
        return { status: 'ok', mode: 'copy', bytes };
      } catch (error) {
        if (!GONE.has(error?.code) && !DENIED.has(error?.code) && error?.code !== 'EISDIR' && error?.message !== 'The original changed while being read') throw error;
      }
    }
  }
  if (!version.external) return { status: 'unavailable', reason: 'none' };
  const state = await originalStatus(root, version, { deep: false });
  if (state.status !== 'ok') return { status: 'unavailable', reason: state.reason || state.status, path: state.path, mode: 'reference' };
  // A big file is never loaded into memory to be served: the reader is told why, and the path stays for whoever can open the file itself.
  if (version.external.bytes > ORIGINAL_MAX_BYTES) return { status: 'unavailable', mode: 'reference', path: version.external.path, bytes: version.external.bytes, reason: 'too-large' };
  try { return { status: 'ok', mode: 'reference', bytes: await readFileChecked(version.external.path, version.external) }; }
  catch (error) {
    return { status: 'unavailable', mode: 'reference', path: version.external.path, reason: GONE.has(error.code) ? 'missing' : DENIED.has(error.code) ? 'unreadable' : 'changed' };
  }
}
