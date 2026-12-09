import { randomUUID } from 'node:crypto';
import { mkdir, open, rename as fsRename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';

/** @type {ReadonlySet<unknown>} */
const IGNORABLE_SYNC_CODES = new Set(['EINVAL', 'ENOSYS', 'ENOTSUP', 'EROFS']);
/** @type {ReadonlySet<unknown>} */
const DENIED_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

/** @typedef {(ms: number) => void | PromiseLike<void>} BackoffWait */
/** @typedef {{tries?: number, wait?: BackoffWait}} RetryOptions */
/** @typedef {RetryOptions & {rename?: typeof fsRename}} RenameOptions */
/** @typedef {'after-temp-write' | 'after-fsync'} TempStage */
/** @typedef {RenameOptions & {
 *   encoding?: BufferEncoding | null, mode?: import('node:fs').Mode, sync?: boolean, ensureDir?: boolean, tempPath?: string | null,
 *   onTempStage?: (stage: TempStage, path: string) => unknown, beforeReplace?: (path: string) => unknown
 * }} AtomicFileOptions */

/** @param {unknown} error @returns {error is {code?: unknown, message?: unknown}} */
export function canHaveFileCode(error) {
  return error != null && (typeof error === 'object' || typeof error === 'function');
}

/** @param {unknown} error @returns {error is {message?: unknown}} */
export function isFileAccessDenied(error) {
  return canHaveFileCode(error) && DENIED_CODES.has(error.code);
}

/** @type {BackoffWait} */
const waitFor = ms => new Promise(resolve => setTimeout(resolve, ms));

// Windows scanners and indexers can briefly deny opening, reading or replacing a file. Ask again after a growing pause, only for that denial
// (EPERM, EACCES, EBUSY; a missing file or any other error answers at once), and give up with the last error after `tries` tries.
/** @template T @param {() => T | PromiseLike<T>} operation @param {RetryOptions} [options] */
export async function retryDenied(operation, { tries = 8, wait = waitFor } = {}) {
  const baseMs = Number(process.env.STUDY_FS_RETRY_MS) > 0 ? Number(process.env.STUDY_FS_RETRY_MS) : 25;
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (!isFileAccessDenied(error) || attempt >= tries - 1) throw error;
      await wait(Math.min(baseMs * 2 ** attempt, baseMs * 20));
    }
  }
}
// Retry the same completed file (never replay the write, never unlink the destination: readers must always see a whole file).
/** @param {string} from @param {string} to @param {RenameOptions} [options] */
export async function renameWithRetry(from, to, { rename = fsRename, wait, tries } = {}) {
  return retryDenied(() => rename(from, to), { wait, ...(tries !== undefined ? { tries } : {}) });
}
/**
 * Atomically write `content` (string or Buffer/Uint8Array) to `file` via exclusive temp file (`wx`),
 * optional `fsync` before close, Windows-safe `renameWithRetry`, and guaranteed `.tmp` cleanup on error.
 * @param {string} file @param {string | Uint8Array} content @param {AtomicFileOptions} [options]
 */
export async function atomicWriteFile(file, content, {
  encoding,
  mode,
  sync = false,
  ensureDir = false,
  tempPath,
  onTempStage,
  beforeReplace,
  rename = fsRename,
  wait,
  tries,
} = {}) {
  if (ensureDir) await mkdir(dirname(file), { recursive: true });
  const temporary = tempPath || `${file}.${randomUUID()}.tmp`;
  const dataEncoding = encoding ?? (typeof content === 'string' ? 'utf8' : undefined);
  try {
    const handle = mode !== undefined ? await open(temporary, 'wx', mode) : await open(temporary, 'wx');
    try {
      await handle.writeFile(content, dataEncoding);
      if (onTempStage) await onTempStage('after-temp-write', temporary);
      if (sync) {
        let synced = false;
        try {
          await handle.sync();
          synced = true;
        } catch (syncError) {
          if (!canHaveFileCode(syncError) || !IGNORABLE_SYNC_CODES.has(syncError.code)) throw syncError;
        }
        if (synced && onTempStage) await onTempStage('after-fsync', temporary);
      }
    } finally {
      await handle.close();
    }
    await beforeReplace?.(temporary);
    await renameWithRetry(temporary, file, { rename, wait, tries });
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
