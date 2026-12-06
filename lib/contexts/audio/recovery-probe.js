import { createHash } from 'node:crypto';
import { access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { dshHome } from '../../runtime/dsh-home.js';

const sha16 = value => createHash('sha256').update(String(value)).digest('hex').slice(0, 16);

/** The folder holding every conversion of one library: jobs/, results/ (finished pieces by file hash) and uploads/. */
export const convertHome = root => join(dshHome(), 'study', 'tmp', 'pdf-convert', sha16(root));

const defaultFs = Object.freeze({ readdir, access });

async function hasDirEntries(dir, fsOps) {
  try {
    return (await fsOps.readdir(dir)).length > 0;
  } catch (error) {
    // Only ENOENT confirms absence; any other fs error (EACCES, ENOTDIR, EIO) fails open [C43].
    return error?.code !== 'ENOENT';
  }
}

async function hasFile(file, fsOps) {
  try {
    await fsOps.access(file);
    return true;
  } catch (error) {
    return error?.code !== 'ENOENT';
  }
}

async function hasFailedAudioLetter(readInbox) {
  if (typeof readInbox !== 'function') return false;
  try {
    const inbox = await readInbox();
    return Array.isArray(inbox) && inbox.some(item => item?.kind === 'audio-failed');
  } catch {
    return true;
  }
}

/** Fail-open preflight: true whenever audio/PDF recovery could have persisted state to restore or trim. */
export async function hasAudioRecoveryWork(root, { readInbox, fsOps = defaultFs } = {}) {
  if (typeof root !== 'string' || !root) return true;
  const checks = await Promise.all([
    hasDirEntries(join(root, 'audio-batches'), fsOps),
    hasDirEntries(join(root, 'conversion-history'), fsOps),
    hasDirEntries(convertHome(root), fsOps),
    hasFile(join(root, 'job-archive.json'), fsOps),
    hasFailedAudioLetter(readInbox),
  ]);
  return checks.some(Boolean);
}
