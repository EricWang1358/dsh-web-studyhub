/* A draft that came out short, in plain words (the 补题 flow).

   A 20-question run can finish with every step 已完成 and 10 questions in the
   draft. The review and the local checks drop questions silently; what the
   learner needs is which ones, why, and what is working on the draft now. This
   module reads that from the draft itself (`editorial.omitted`, or for drafts
   from before it existed the omitted issues of each batch's audit and the
   failure lines) and from the job list, and says it in the UI language.
   Pure; the components are ui/DraftShortfall.jsx. */
import { ui, uiFormat } from './i18n.js';
import { isActiveJob } from './job-visibility.js';
import { JOB_STATUS, JOB_TYPES } from '../lib/job-status.js';
import { jobRunLine } from './coverage/run-job.js';

export { missingQuestions, canContinueDraft, canAddFromSources } from '../lib/draft-continuation.js';
export { issueCode, reasonLabel } from './quality-reasons.js';
export {
  describeGenerationRecord,
  describePartReport,
  generationRecordLines,
  omissionTitle,
  shortfall,
} from './shortfall-report.js';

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

/** The label of the draft's action button while something works on it, so it says what is really happening. `cover: false`: the page already says the coverage once (the draft page). */
export function draftWorkLabel(work, draft, percent, { cover = true } = {}) {
  const { kind, job } = work;
  const saved = job.savedCount ?? draft?.cards?.length, total = job.requestedTotal ?? draft?.editorial?.requested;
  const progress = Number.isInteger(saved) && Number.isInteger(total) && total > 0;
  if (kind === 'publish') return job.status === 'queued' ? ui('发布检查排队中') : ui('发布检查中…');
  if (kind === 'repair') return job.status === 'queued' ? ui('修题排队中') : ui('后台修题中…');
  if (job.status === JOB_STATUS.CANCELLING) return ui('正在停止…');
  if (job.status === 'queued') return kind === 'topup' ? ui('补题排队中') : ui('排队中…');
  // A run of several rounds says which round it is in and what it has used (ui/coverage/copy.js runLine), not a count of questions that only grows.
  const rounds = jobRunLine(job, percent, { cover });
  if (rounds) return rounds;
  if (kind === 'topup') return progress ? uiFormat('补题中 · 草稿 {0}/{1} 题', [saved, total]) : ui('补题中…');
  return progress ? uiFormat('生成中 · 草稿 {0}/{1} 题', [saved, total]) : ui('生成中…');
}
