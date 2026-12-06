import { JOB_TYPES, isActiveJob } from './job-visibility.js';

/**
 * What is working on this draft right now: `{ kind, job }` with kind
 * 'topup' (a continuation of this draft), 'generating' (the run that is still
 * writing it), 'publish' or 'repair'; null when nothing is.
 */
export function draftWork(draft, jobs = []) {
  const job = (jobs || []).find((item) => item.draftId === draft?.id && isActiveJob(item));
  if (!job) return null;
  const kind = job.type === JOB_TYPES.DRAFT_PUBLISH ? 'publish' : job.type === JOB_TYPES.DRAFT_REPAIR ? 'repair' : job.continued ? 'topup' : 'generating';
  return { kind, job };
}
