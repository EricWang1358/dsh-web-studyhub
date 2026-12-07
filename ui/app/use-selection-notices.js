import { useCallback, useEffect, useRef } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { isActiveJob } from '../job-visibility.js';
import { logError } from '../diagnostic-log.js';

let cachedSelectionJobModule = null;
let selectionJobPromise = null;

function defaultLoadSelectionJob() {
  if (cachedSelectionJobModule) return Promise.resolve(cachedSelectionJobModule);
  if (!selectionJobPromise) {
    selectionJobPromise = import('../document-preview/selection-job.js').then(
      (mod) => {
        cachedSelectionJobModule = mod;
        return mod;
      },
      (error) => {
        selectionJobPromise = null;
        throw error;
      },
    );
  }
  return selectionJobPromise;
}

function notifyFinishedSelectionJob(job, latestRef, mod) {
  const outcome = mod.finishedNotice(job);
  const added = outcome.jump?.cardIds?.length || 0;
  latestRef.current.notify({
    text: outcome.text,
    tone: outcome.tone,
    ...(added ? {
      action: {
        label: added === 1 ? ui('马上练这 1 张') : uiFormat('马上练这 {0} 张', [added]),
        iconEnd: 'arrow-right',
        run: () => latestRef.current.open({ kind: 'cards', deckId: outcome.jump.deckId, cardIds: outcome.jump.cardIds }),
      },
    } : {}),
  });
}

function processSelectionJobs(jobs, seen, pendingFinished, latestRef, mod) {
  let needsModule = false;
  for (const job of jobs || []) {
    if (!job || job.origin !== 'selection') continue;
    const active = mod ? mod.isActive(job) : isActiveJob(job);
    if (active) {
      seen.set(job.id, 'active');
      pendingFinished.delete(job.id);
      needsModule = true;
      continue;
    }
    if (seen.get(job.id) !== 'active') continue;
    if (!mod) {
      pendingFinished.set(job.id, job);
      needsModule = true;
      continue;
    }
    seen.set(job.id, 'told');
    pendingFinished.delete(job.id);
    notifyFinishedSelectionJob(job, latestRef, mod);
  }
  if (mod) {
    for (const [jobId, stashedJob] of pendingFinished) {
      pendingFinished.delete(jobId);
      if (seen.get(jobId) !== 'active') continue;
      seen.set(jobId, 'told');
      notifyFinishedSelectionJob(stashedJob, latestRef, mod);
    }
  }
  return needsModule || pendingFinished.size > 0;
}

/* A passage supplement runs in the background: when one that was seen running ends, say so, with the jump to its questions.
   track(jobId) marks a job the learner has just started (the reader calls it) so even one that finishes before the next poll is told. */
export function useSelectionNotices({ core, learn, data, loadSelectionJob = defaultLoadSelectionJob }) {
  const seen = useRef(new Map());
  const pendingFinished = useRef(new Map());
  const modRef = useRef(loadSelectionJob === defaultLoadSelectionJob ? cachedSelectionJobModule : null);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(null);
  const latest = useRef(null);
  latest.current = { notify: core.notify, open: learn.openLearningTarget, jobs: data?.jobs, loadSelectionJob };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const jobs = data?.jobs || [];
    const activeMod = modRef.current || (loadSelectionJob === defaultLoadSelectionJob ? cachedSelectionJobModule : null);
    const needsModule = processSelectionJobs(jobs, seen.current, pendingFinished.current, latest, activeMod);
    if (!needsModule || activeMod) return;
    if (inFlightRef.current?.loader === loadSelectionJob) return;

    const loader = loadSelectionJob;
    const promise = loader().then(
      (mod) => {
        if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
        if (!mountedRef.current || latest.current.loadSelectionJob !== loader) return;
        modRef.current = mod;
        processSelectionJobs(latest.current.jobs, seen.current, pendingFinished.current, latest, mod);
      },
      (error) => {
        if (inFlightRef.current?.promise === promise) inFlightRef.current = null;
        if (!mountedRef.current || latest.current.loadSelectionJob !== loader) return;
        logError({ module: 'selection-notices', message: 'Failed to load selection-job module', error });
      },
    );
    inFlightRef.current = { loader, promise };
  }, [data?.jobs, loadSelectionJob]);

  return { track: useCallback((jobId) => { seen.current.set(jobId, 'active'); }, []) };
}
