// @ts-check
/* Stage codes of study jobs (plan P29). Jobs keep their stage prose for the
   agent and for logs; every public job also carries `stageCode`, a stable word
   the UI translates. Codes are derived from the job's status and type first,
   and from its prose only for the running sub-stages, so old job records and
   jobs from an older backend read the same way.

   Pure module: the UI imports it too, and other contexts may import it
   (tests/architecture-boundaries allows cross-context contracts.js imports). */

import { isAudioJob, isDeckJob } from '../../job-status.js';

export const JOB_STAGE_CODES = Object.freeze(/** @type {const} */ (['queued', 'planning', 'blueprinting', 'authoring', 'reviewing', 'repairing', 'publishing',
  'cancelling', 'cancelled', 'done', 'partial', 'failed']));

/** @typedef {(typeof JOB_STAGE_CODES)[number] | 'held'} JobStageCode */
/** @typedef {{stage: 'planning' | 'weighing' | 'parallel', group?: number, groups?: number, fill?: number, batches?: number}} JobStageArgs */
/** @typedef {{stage?: string | null}} JobStepStageInput */
/**
 * @typedef {import('../../job-status.js').JobStatusInput & JobStepStageInput & {
 *   stageCode?: string | null, held?: boolean, requestedTotal?: number, savedCount?: number,
 *   contract?: {detail?: {held?: boolean} | null} | null,
 * }} JobStageInput
 */

/** The progress prose lib/generation.js reports, keyed by its stage code. */
export const GENERATION_STAGE_TEXT = Object.freeze({
  planning: 'Planning evidence and learning targets',
  blueprinting: 'Preparing supported answers and scenarios',
  authoring: 'Writing and self-checking questions',
  reviewing: 'Reviewing ambiguity and source support',
  repairing: 'Repairing flagged questions within this run',
});

// Most specific first: "Reviewing repaired questions" is a review, "发布前逐题复审" a publication.
/** @type {[JobStageCode, RegExp][]} */
const PROSE = [
  ['blueprinting', /Preparing supported answers|确定答案与情景/i],
  ['planning', /Planning evidence|规划考点/i],
  ['publishing', /Publishing|Publication|发布/i],
  ['reviewing', /Review|Checking citations|审阅|复审|验收|核验/i],
  ['repairing', /Repair|修复|修题/i],
  ['authoring', /Writing|Parallel generation|Self-checking|出题|生成/i],
];

/** @type {[RegExp, (found: RegExpExecArray) => JobStageArgs][]} */
const STAGE_FORMS = [
  [/^Planning evidence and learning targets · Group (\d+)\/(\d+)$/, (found) => ({ stage: 'planning', group: Number(found[1]), groups: Number(found[2]) })],
  [/^Planning evidence and learning targets · Fill round (\d+)$/, (found) => ({ stage: 'planning', fill: Number(found[1]) })],
  [/^Planning evidence and learning targets · Weighing the importance of the sections$/, () => ({ stage: 'weighing' })],
  [/^Parallel generation · up to (\d+) batches$/, (found) => ({ stage: 'parallel', batches: Number(found[1]) })],
];

/**
 * The words of a stage as data, for the log's `stage` event (`args`): the interface says them in its own language from these and uses the prose only as a fallback.
 * { stage, group?, groups?, fill?, batches? }, or null for a stage this table does not know (its prose is then what the log shows).
 * @param {unknown} text
 * @returns {JobStageArgs | null}
 */
export function stageArgsOf(text) {
  if (typeof text !== 'string') return null;
  for (const [pattern, args] of STAGE_FORMS) { const found = pattern.exec(text); if (found) return args(found); }
  return null;
}

/** Code of one stage text (a job step's or a running job's), or undefined when unknown.
 * @param {unknown} text
 * @returns {JobStageCode | undefined} */
export function stageCodeForText(text) {
  if (typeof text !== 'string' || !text) return undefined;
  return PROSE.find(([, pattern]) => pattern.test(text))?.[0];
}

/** @param {JobStepStageInput | null | undefined} step */
export const stepStageCode = (step) => stageCodeForText(step?.stage);

/** @param {JobStageInput} job */
const incomplete = (job) => {
  const requestedTotal = job.requestedTotal ?? 0;
  return !['draft-repair', 'draft-publish'].includes(job.type ?? '') &&
    requestedTotal > 0 && (job.savedCount ?? 0) < requestedTotal;
};

/** Stage code of a question job; undefined for audio imports and running non-deck background jobs, which report their own phases.
 * @param {JobStageInput | null | undefined} job
 * @returns {JobStageCode | undefined} */
export function stageCodeOf(job) {
  if (!job || typeof job !== 'object' || isAudioJob(job)) return undefined;
  switch (job.status) {
    case 'queued': return 'queued';
    case 'cancelling': return 'cancelling';
    case 'cancelled': return 'cancelled';
    case 'failed': return job.held || job.contract?.detail?.held ? 'held' : 'failed';
    case 'partial': return 'partial';
    case 'complete': return incomplete(job) ? 'partial' : 'done';
  }
  if (!isDeckJob(job)) return undefined;
  if (job.type === 'draft-publish') return 'publishing';
  const code = stageCodeForText(job.stage);
  if (job.type === 'draft-repair') return code === 'reviewing' ? 'reviewing' : 'repairing';
  return code === 'repairing' ? 'authoring' : code || 'authoring';
}

/** A job as the API shows it, with its stage code. Steps keep their prose
 * unchanged; readers classify them with stepStageCode().
 * @template {JobStageInput | null | undefined} T
 * @param {T} job
 * @returns {T | (T & {stageCode: JobStageCode})} */
export function withStageCodes(job) {
  const stageCode = stageCodeOf(job);
  return stageCode ? { ...job, stageCode } : job;
}
