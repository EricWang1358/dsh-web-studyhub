import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

const defaultFs = Object.freeze({ readdir });

async function hasRunFiles(root, fsOps) {
  try {
    return (await fsOps.readdir(join(root, 'generation-runs'))).length > 0;
  } catch (error) {
    // Only ENOENT confirms absence; any other fs error (EACCES, ENOTDIR, EIO) fails open [C43].
    return error?.code !== 'ENOENT';
  }
}

export function hasRecoverableCoverageDraft(drafts) {
  if (!Array.isArray(drafts)) return false;
  return drafts.some(draft => {
    const marker = draft?.editorial?.coverageRun;
    const spec = draft?.editorial?.coverageSpec;
    return Boolean(
      marker
      && (marker.state === 'running' || marker.state === 'paused')
      && Array.isArray(spec?.rounds)
      && spec.rounds.length > 0
      && !draft.editingDeckId,
    );
  });
}

async function hasInterruptedDraft(readDrafts) {
  if (typeof readDrafts !== 'function') return false;
  try {
    return hasRecoverableCoverageDraft(await readDrafts());
  } catch {
    return true;
  }
}

/** Fail-open preflight: true whenever generation recovery could restore a disk run or interrupted coverage draft. */
export async function hasGenerationRecoveryWork(root, { readDrafts, fsOps = defaultFs } = {}) {
  if (typeof root !== 'string' || !root) return true;
  const [runs, drafts] = await Promise.all([
    hasRunFiles(root, fsOps),
    hasInterruptedDraft(readDrafts),
  ]);
  return runs || drafts;
}
