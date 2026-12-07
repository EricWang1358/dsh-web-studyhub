import { actionGrants } from './domain-contracts.js';

/** Read-only / lightweight library actions routed through the lean snapshot module instead of full `library/operations.js`. */
export const LEAN_LIBRARY_ACTIONS = Object.freeze(new Set(['snapshot', 'library.revision', 'library.notifyChanged', 'ui.refresh']));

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

const snapshotLanguage = (value) => (value === 'en' || value === 'zh' ? value : undefined);
const EMPTY_JOBS = Object.freeze({ values: () => [].values() });

/** Run audio and generation recovery preflight checks in parallel and invoke recovery only when needed. */
export async function runRecoveryPreflight({ preflight, has, context, again = false }) {
  const readInbox = has(context, 'notifications') ? async () => (await context.readSnapshot(['notifications.v1'], ['inbox'], true))[0]?.inbox : undefined;
  const readDrafts = has(context, 'bank') ? async () => (await context.readSnapshot(['bank.v1'], ['drafts'], true))[0]?.drafts : undefined;
  const [needAudio, needGen] = await Promise.all([
    has(context, 'audio') ? preflight.shouldRecoverAudio({ again, readInbox }) : false,
    has(context, 'generation') ? preflight.shouldRecoverGeneration({ readDrafts }) : false,
  ]);
  if (needAudio) await context.invoke('audio.v1', 'recover', { again });
  if (needGen) await context.invoke('generation.v1', 'coverage.recover').catch(() => {});
}

/**
 * Cold-boot fast-path dispatcher for `snapshot`, `library.revision`, `library.notifyChanged`, and `ui.refresh`.
 * Loads only `library/snapshot-operations.js` and `materials/material-folders.js`, skipping full `library/operations.js`,
 * `instant`, `job-notice`, `job-calls`, `jobs`, and `estimate-calibration` when no jobs exist for this root.
 */
export function createLeanLibraryDispatcher({
  root,
  work,
  has,
  createState,
  preflight,
  recordLibraryLoad,
  ensureJobsRuntime,
  ensureJobCalls,
  loadSnapshotModule = () => import('../contexts/library/snapshot-operations.js'),
  loadMaterialFolders = () => import('../contexts/materials/material-folders.js'),
}) {
  let snapshotMod = null;
  let snapshotPromise = null;
  let foldersMod = null;
  let foldersPromise = null;

  const getSnapshotMod = () => {
    if (snapshotMod) return Promise.resolve(snapshotMod);
    if (snapshotPromise) return snapshotPromise;
    const started = performance.now();
    snapshotPromise = loadSnapshotModule().then((mod) => {
      snapshotMod = mod;
      recordLibraryLoad(started);
      return mod;
    }, (error) => {
      snapshotPromise = null;
      throw error;
    });
    return snapshotPromise;
  };

  const getMaterialFolders = () => {
    if (foldersMod) return Promise.resolve(foldersMod);
    if (foldersPromise) return foldersPromise;
    foldersPromise = loadMaterialFolders().then((mod) => {
      foldersMod = mod;
      return mod;
    }, (error) => {
      foldersPromise = null;
      throw error;
    });
    return foldersPromise;
  };

  return async function dispatch(action, args, context) {
    if (action !== 'snapshot') {
      const mod = await getSnapshotMod();
      return mod.createSnapshotOperations({ state: createState(context), work: { jobs: EMPTY_JOBS }, jobServices: {} })[action](args);
    }
    const [mod, folders] = await Promise.all([
      getSnapshotMod(),
      getMaterialFolders(),
      runRecoveryPreflight({ preflight, has, context, again: false }),
    ]);
    const services = context.services || {};
    const ops = mod.createSnapshotOperations({
      state: createState(context),
      complete: Boolean(services.complete),
      coach: Boolean(services.coach),
      light: Boolean(services.light || services.completeLight || services.complete),
      language: snapshotLanguage(services.language),
      coachActivity: async () => (has(context, 'coach') ? context.invoke('coach.v1', 'coach.activity') : [[], 0]),
      coachStatus: async () => (has(context, 'coach') ? context.invoke('coach.v1', 'coach.status') : { enabled: false, ready: 0, tasks: [] }),
      materialFoldersView: folders.materialFoldersView,
      work: { jobs: EMPTY_JOBS },
      jobServices: {},
      readLibraryJobs: async () => {
        const own = [];
        for (const job of work.jobs.values()) if (job.root === root) own.push(job);
        if (!own.length) return [];
        const [jobsRuntime, jobCalls] = await Promise.all([ensureJobsRuntime(), ensureJobCalls()]);
        return own.map((job) => jobsRuntime.cloneJobForLibrary(job, jobCalls.observeJob));
      },
      ensureJobServices: async () => (await ensureJobsRuntime()).jobServices,
    });
    return ops.snapshot(args);
  };
}
