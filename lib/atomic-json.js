import { realpathSync } from 'node:fs';
import { lstat, mkdir, readdir, readFile, rename as fsRename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { codedError, id, parseStoredJson } from './util.js';
import { atomicWriteFile, canHaveFileCode, renameWithRetry, retryDenied } from './runtime/atomic-file.js';

export { atomicWriteFile, renameWithRetry, retryDenied };

/** @typedef {Record<string, unknown>} JsonObject */
/** @typedef {import('./runtime/atomic-file.js').AtomicFileOptions} AtomicFileOptions */
/** @typedef {import('./runtime/atomic-file.js').RenameOptions} RenameOptions */
/** @typedef {RenameOptions & Pick<AtomicFileOptions, 'mode' | 'sync'>} BackupOptions */
/** @typedef {Omit<AtomicFileOptions, 'encoding'> & {space?: string | number, trailingNewline?: boolean}} JsonWriteOptions */
/** @typedef {(text: string, file: string) => unknown} JsonParser */
/** @typedef {{status: 'ok', value: unknown} | {status: 'missing'} |
 *   {status: 'corrupt' | 'unreadable' | 'unsupported-version', error: unknown}} JsonInspection */
/** @typedef {{abort?: boolean} &
 *   ({abort: true} | {skip: unknown} | {recover: unknown, beforeWrite?: () => unknown})} RecoveryDecision */
/** @typedef {RecoveryDecision | null | undefined} OptionalRecovery */
/** @typedef {BackupOptions & {
 *   parse?: JsonParser, onCorrupt?: (error: unknown, raw: string, file: string) => OptionalRecovery | PromiseLike<OptionalRecovery>,
 *   onReadError?: (error: unknown, file: string) => OptionalRecovery | PromiseLike<OptionalRecovery>,
 *   space?: string | number, trailingNewline?: boolean, ensureDir?: boolean, queue?: boolean, supported?: unknown,
 *   read?: (file: string, encoding: 'utf8') => PromiseLike<string>,
 * }} JsonUpdateOptions */
/** @template Value @typedef {{path: string} & ({updated: true, value: Value} | {updated: false, value: unknown})} JsonUpdateResult */

/** @param {unknown} value @returns {value is JsonObject} */
const isJsonObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** @param {unknown} error */
const fileErrorCode = error => canHaveFileCode(error) ? error.code : undefined;

/** @param {string} dirPath */
function resolveExistingAncestorRealpath(dirPath) {
  let current = resolve(dirPath);
  const tail = [];
  for (;;) {
    try {
      const real = realpathSync(current);
      return tail.length ? join(real, ...tail.reverse()) : real;
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(dirPath);
      tail.push(basename(current));
      current = parent;
    }
  }
}

/** @param {string} file */
const canonicalFileKey = file => {
  const resolved = resolve(file);
  const parent = dirname(resolved);
  const canonical = parent === resolved ? resolved : join(resolveExistingAncestorRealpath(parent), basename(resolved));
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
};
/** @param {unknown} error */
const errText = error => (error instanceof Error ? error.message : String(error));

// The existing audio manifest writer, shared by domain and lifecycle mutations.
// This queue contains file operations, not Jobs or provider work.
/** @type {Map<string, Promise<unknown>>} */
const writing = new Map();
/** @template Value @param {string} file @param {() => Value | PromiseLike<Value>} operation */
export function serializeJsonFile(file, operation) {
  const key = canonicalFileKey(file);
  const pending = (writing.get(key) || Promise.resolve()).catch(() => {}).then(operation);
  writing.set(key, pending);
  void pending.finally(() => { if (writing.get(key) === pending) writing.delete(key); }).catch(() => {});
  return pending;
}
/** @param {string} file */
export const readJsonFile = file => readFile(file, 'utf8').then(parseStoredJson);
/** @param {string} file @param {unknown} value @param {JsonWriteOptions} [options] */
export async function atomicJson(file, value, { space, trailingNewline = false, ...options } = {}) {
  const text = JSON.stringify(value, null, space) + (trailingNewline ? '\n' : '');
  await atomicWriteFile(file, text, { ...options, encoding: 'utf8' });
}

/** @param {unknown} error */
const ignoreMissing = error => { if (fileErrorCode(error) !== 'ENOENT') throw error; };

/** On Windows an ancestor that is a file can surface as ENOENT. After a miss,
 * lstat distinguishes a dangling link from a directory just made by another writer.
 * @param {string} startDir
 */
export async function assertAncestorDirectories(startDir) {
  let current = startDir;
  for (;;) {
    const info = await retryDenied(() => stat(current)).catch(ignoreMissing)
      ?? await retryDenied(() => lstat(current)).catch(ignoreMissing);
    if (info) {
      if (!info.isDirectory()) throw codedError('ENOTDIR', `Expected directory at ${current}`);
      return;
    }
    const parent = dirname(current);
    if (parent === current) return;
    current = parent;
  }
}

/** Resolve a managed sidecar directory without following a symlink beneath the library root.
 * @param {string} root @param {readonly string[]} folders
 */
export async function sidecarDirectory(root, folders) {
  let directory = root;
  for (const folder of folders) {
    directory = join(directory, folder);
    const info = await lstat(directory).catch(ignoreMissing);
    if (info && !info.isDirectory()) throw new Error(`Backup sidecar directory is not a library directory: ${folder}`);
  }
  return directory;
}

/** Restore a set of owned JSON sidecars, leaving other files in their directory alone. An owned file the set does not supply leaves the directory:
 * with `removedTo` it is moved there (same relative folders, byte for byte, readable or not) instead of deleted. Answers how many left.
 * @param {string} root @param {readonly string[]} folders @param {readonly {name: string, text: string | Uint8Array}[]} files
 * @param {(name: string) => boolean} ownsName @param {{removedTo?: string}} [options]
 */
export async function replaceSidecarFiles(root, folders, files, ownsName, { removedTo } = {}) {
  if (files.some(({ name }) => !ownsName(name))) throw new Error('Invalid backup sidecar name');
  const directory = await sidecarDirectory(root, folders);
  const entries = await readdir(directory, { withFileTypes: true }).catch(ignoreMissing) ?? [];
  /** @param {string} name */
  const fileKey = name => process.platform === 'win32' ? name.toLowerCase() : name;
  const kept = new Set(files.map(file => fileKey(file.name)));
  // Write each supplied file atomically before removing files absent from the backup.
  for (const { name, text } of files) await atomicWriteFile(join(directory, name), text, { sync: true, ensureDir: true });
  let removed = 0;
  for (const entry of entries) {
    if (!(entry.isFile() || entry.isSymbolicLink()) || !ownsName(entry.name) || kept.has(fileKey(entry.name))) continue;
    const from = join(directory, entry.name);
    if (removedTo) {
      await mkdir(join(removedTo, ...folders), { recursive: true });
      await renameWithRetry(from, join(removedTo, ...folders, entry.name));
    } else await retryDenied(() => rm(from, { force: true }));
    removed += 1;
  }
  return removed;
}

/** Parse JSON text that must decode to a plain object (rejects primitives, null, and arrays).
 * @param {string} text
 */
export function parseJsonObject(text) {
  const parsed = parseStoredJson(text);
  if (!isJsonObject(parsed)) {
    throw new Error('Expected JSON object');
  }
  return parsed;
}

/**
 * Atomically copy a corrupt JSON file aside to `<file>.corrupt-<ts>-<id>.bak` before overwriting it.
 * Never swallows backup failures: throws a coded `corrupt-backup-failed` error so callers abort
 * instead of silently destroying the only remaining copy of the file (#1354 D11).
 * @param {string} file @param {BackupOptions} [options]
 */
export async function backupCorruptJsonFile(file, { mode, sync = true, rename = fsRename, wait, tries } = {}) {
  const backupPath = `${file}.corrupt-${Date.now()}-${id()}.bak`;
  try {
    const bytes = await readFile(file);
    await atomicWriteFile(backupPath, bytes, { mode, sync, ensureDir: true, rename, wait, tries });
    return { backupPath, bytes: bytes.byteLength };
  } catch (error) {
    throw Object.assign(
      new Error(`${basename(file)} 无法备份，为免丢失没有覆盖它（${errText(error)}） / Existing ${basename(file)} could not be backed up (${errText(error)}); refusing to overwrite it`),
      { code: 'corrupt-backup-failed', targetPath: file, backupPath, cause: error },
    );
  }
}

/**
 * The `onCorrupt` policy of a write that may replace a damaged file: start again from `recover`, but only after
 * `backupCorruptJsonFile` has copied the damaged bytes aside (a failed copy aborts the write).
 * @param {string} file @param {unknown} recover @param {BackupOptions} [backupOptions]
 */
export const backupThenRecover = (file, recover, backupOptions) => () => ({ recover, beforeWrite: () => backupCorruptJsonFile(file, backupOptions) });

/** The `version` a newer release wrote into this JSON object text, or undefined: such a file ([C38]) is neither read as empty nor rewritten.
 * @param {string} text @param {unknown} supported
 */
export function newerVersion(text, supported) {
  if (supported === undefined) return undefined;
  let value;
  try { value = parseStoredJson(text); } catch { return undefined; }
  return isJsonObject(value) && value.version !== undefined && value.version !== supported ? value.version : undefined;
}
/** @param {string} file @param {unknown} version @param {unknown} supported */
export const unsupportedVersionError = (file, version, supported) => Object.assign(
  new Error(`${basename(file)} 由更新的版本写入（${String(version)}，这个版本读 ${String(supported)}），为免丢失没有覆盖它；请升级后再用 / Existing ${basename(file)} was written by a newer version (${String(version)}; this one reads ${String(supported)}); refusing to overwrite it`),
  { code: 'json-unsupported-version', version },
);
/** @param {string} file @param {unknown} cause */
export const unreadableJsonError = (file, cause) => Object.assign(
  new Error(`${basename(file)} 暂时读不了，为免丢失没有覆盖它，稍后再试（${fileErrorCode(cause) ?? errText(cause)}） / Existing ${basename(file)} could not be read (${fileErrorCode(cause) ?? errText(cause)}); refusing to overwrite it`),
  { code: 'json-unreadable', cause },
);
/** @param {string} file @param {unknown} cause */
export const corruptJsonError = (file, cause) => Object.assign(
  new Error(`${basename(file)} 内容已损坏，为免丢失没有覆盖它（${errText(cause)}） / Existing ${basename(file)} is not valid JSON (${errText(cause)}); refusing to overwrite it`),
  { code: 'json-corrupt', cause },
);

/**
 * One read of a JSON object file for a decision, with what it is (#1354 D11): `{ status: 'ok', value }`, `missing`, `corrupt` (not a JSON object, or
 * `parse` threw), `unreadable` (any read error but ENOENT: it says nothing about the contents) or `unsupported-version` (with `supported`, see newerVersion).
 * @param {string} file @param {{parse?: JsonParser, supported?: unknown}} [options] @returns {Promise<JsonInspection>}
 */
export async function inspectJsonFile(file, { parse = parseJsonObject, supported } = {}) {
  let raw;
  try { raw = await readFile(file, 'utf8'); } catch (error) { return fileErrorCode(error) === 'ENOENT' ? { status: 'missing' } : { status: 'unreadable', error }; }
  const version = newerVersion(raw, supported);
  if (version !== undefined) return { status: 'unsupported-version', error: unsupportedVersionError(file, version, supported) };
  try { return { status: 'ok', value: parse(raw, file) }; } catch (error) { return { status: 'corrupt', error }; }
}

/**
 * Serialized atomic read-modify-write for a JSON file (#1354 P3):
 * - Queues overlapping updates for the same canonical path via `serializeJsonFile`.
 * - Aborts by default on read errors (other than `ENOENT`) or corrupt JSON instead of clobbering.
 * - With `supported`, always aborts on a file a newer release wrote (`json-unsupported-version`), whatever `onCorrupt` says.
 * - `onCorrupt` / `onReadError` may return `{ recover, beforeWrite? }`, `{ skip }`, or `{ abort: true }`.
 *   `beforeWrite` runs only after `mutator(prev)` succeeds, so validation failures never leave `.bak` files.
 * @template Value @param {string} file @param {(previous: unknown) => Value | PromiseLike<Value>} mutator
 * @param {JsonUpdateOptions} [options] @returns {Promise<JsonUpdateResult<Value>>}
 */
export async function atomicUpdateJson(file, mutator, {
  parse = parseStoredJson,
  onCorrupt,
  onReadError,
  space,
  trailingNewline = true,
  mode,
  sync = true,
  ensureDir = true,
  queue = true,
  supported,
  read = readFile,
  rename = fsRename,
  wait,
  tries,
} = {}) {
  /** @returns {Promise<JsonUpdateResult<Value>>} */
  const run = async () => {
    /** @type {string | null} */
    let raw = null;
    /** @type {unknown} */
    let prev;
    /** @type {(() => unknown) | null} */
    let beforeWrite = null;
    try {
      raw = await retryDenied(() => read(file, 'utf8'), { wait, ...(tries !== undefined ? { tries } : {}) });
    } catch (error) {
      if (fileErrorCode(error) !== 'ENOENT') {
        const policy = await onReadError?.(error, file);
        if (!policy || policy.abort || (!('skip' in policy) && !('recover' in policy))) {
          throw unreadableJsonError(file, error);
        }
        if ('skip' in policy) return { path: file, updated: false, value: policy.skip };
        prev = policy.recover;
        beforeWrite = policy.beforeWrite ?? null;
      }
    }
    if (raw !== null) {
      const version = newerVersion(raw, supported);
      if (version !== undefined) throw unsupportedVersionError(file, version, supported);
      try {
        prev = parse(raw, file);
      } catch (error) {
        const policy = await onCorrupt?.(error, raw, file);
        if (!policy || policy.abort || (!('skip' in policy) && !('recover' in policy))) {
          throw corruptJsonError(file, error);
        }
        if ('skip' in policy) return { path: file, updated: false, value: policy.skip };
        prev = policy.recover;
        beforeWrite = policy.beforeWrite ?? null;
      }
    }
    const next = await mutator(prev);
    if (next === undefined) return { path: file, updated: false, value: prev };
    if (beforeWrite) await beforeWrite();
    await atomicJson(file, next, { space, trailingNewline, mode, sync, ensureDir, rename, wait, tries });
    return { path: file, updated: true, value: next };
  };
  return queue ? serializeJsonFile(file, run) : run();
}
