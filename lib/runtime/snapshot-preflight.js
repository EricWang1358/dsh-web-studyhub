import { actionGrants } from './domain-contracts.js';

/** Actions that require `lib/audio-upload.js`; snapshot and normal library/system calls never touch uploads. */
export const needsUploads = (id, action) => id === 'audio'
  || (id === 'system' && typeof action === 'string' && action.startsWith('backup.upload.'))
  || (id === 'library' && action === 'restore');

/** Compute transitive cross-context mutation targets that an action with writable fields could synchronously `.mutate()`. */
export function mutationTargetsFor(id, action, hasContext, { actionWrites, mutationSets }) {
  const writes = actionWrites(id, action);
  if (!writes || !writes.length) return [];
  const writeSet = new Set(writes);
  const visited = new Set([id]);
  const frontier = [id];
  const targets = [];
  while (frontier.length) {
    const current = frontier.shift();
    const granted = actionGrants[current];
    if (!granted) continue;
    for (const [targetId, ops] of Object.entries(granted)) {
      if (visited.has(targetId) || !hasContext(targetId)) continue;
      const targetMutations = mutationSets[targetId];
      if (!targetMutations?.size) continue;
      const canMutate = ops.some(op => {
        if (!targetMutations.has(op)) return false;
        const targetWrites = actionWrites(targetId, op);
        return !targetWrites?.length || targetWrites.some(field => writeSet.has(field));
      });
      if (!canMutate) continue;
      visited.add(targetId);
      targets.push(targetId);
      frontier.push(targetId);
    }
  }
  return targets;
}

/**
 * Fail-open recovery preflight coordinator for `library:snapshot` and `jobs:*`.
 * - Audio recovery is memoized once per `root` (matching `recoveredBatches`), bypassed whenever `again === true` or `audio` is already loaded.
 * - Generation recovery is memoized per `(root, store.stamp())` so unchanged `snapshot({ since })` polls pay O(1) zero extra fs syscalls,
 *   while any library write invalidates and re-checks automatically.
 */
export function createRecoveryPreflight({
  root,
  readStamp,
  isLoaded,
  loadAudioProbe = () => import('../contexts/audio/recovery-probe.js'),
  loadGenerationProbe = () => import('../contexts/generation/recovery-probe.js'),
  fsOps,
}) {
  let audioClean = false;
  let hasGenerationClean = false;
  let generationCleanStamp = null;
  let audioProbePromise = null;
  let generationProbePromise = null;

  const getAudioProbe = () => (audioProbePromise ??= loadAudioProbe().catch(error => {
    audioProbePromise = null;
    throw error;
  }));
  const getGenerationProbe = () => (generationProbePromise ??= loadGenerationProbe().catch(error => {
    generationProbePromise = null;
    throw error;
  }));

  return Object.freeze({
    resetAudio() { audioClean = false; },
    resetGeneration() {
      hasGenerationClean = false;
      generationCleanStamp = null;
    },
    async shouldRecoverAudio({ again = false, readInbox } = {}) {
      if (again || isLoaded('audio')) return true;
      if (audioClean) return false;
      try {
        const { hasAudioRecoveryWork } = await getAudioProbe();
        const needed = await hasAudioRecoveryWork(root, { readInbox, ...(fsOps ? { fsOps } : {}) });
        if (!needed) audioClean = true;
        return needed;
      } catch {
        return true;
      }
    },
    async shouldRecoverGeneration({ readDrafts } = {}) {
      if (isLoaded('generation')) return true;
      let stamp;
      try {
        stamp = await readStamp();
      } catch {
        return true;
      }
      if (hasGenerationClean && stamp !== undefined && stamp === generationCleanStamp) return false;
      try {
        const { hasGenerationRecoveryWork } = await getGenerationProbe();
        const needed = await hasGenerationRecoveryWork(root, { readDrafts, ...(fsOps ? { fsOps } : {}) });
        if (!needed && stamp !== undefined) {
          generationCleanStamp = stamp;
          hasGenerationClean = true;
        } else {
          generationCleanStamp = null;
          hasGenerationClean = false;
        }
        return needed;
      } catch {
        return true;
      }
    },
  });
}
