// @ts-check
/* Job statuses and types shared by the host and the browser-facing Jobs contract. */

export const JOB_STATUS = Object.freeze({
  QUEUED: 'queued', RUNNING: 'running', CANCELLING: 'cancelling', CANCELLED: 'cancelled',
  COMPLETE: 'complete', FAILED: 'failed', INTERRUPTED: 'interrupted',
});

/** The `type` of a background job. */
export const JOB_TYPES = Object.freeze({
  GENERATION: 'generation',
  AUDIO_IMPORT: 'audio-import', AUDIO_BATCH: 'audio-batch', AUDIO_SUBTITLES: 'audio-subtitles', AUDIO_REVIEW: 'audio-review', AUDIO_LIVE_SAVE: 'audio-live-save', AUDIO_LIVE_CORRECTION: 'audio-live-correction', PDF_CONVERT: 'pdf-convert', TRANSLATION: 'translation',
  SUPPLEMENT: 'supplement', DRAFT_REPAIR: 'draft-repair', DRAFT_PUBLISH: 'draft-publish',
  // One day of 为你定制 (lib/coach-daily.js): a record the 任务 console lists, never a job the rest of the app waits for or draws a card for.
  COACH_DAILY: 'coach-daily',
});

/** @typedef {(typeof JOB_STATUS)[keyof typeof JOB_STATUS]} JobStatus */
/** @typedef {(typeof JOB_TYPES)[keyof typeof JOB_TYPES]} JobType */
/**
 * The status predicates also read older and extension records with unrecognized values.
 * @typedef {{status?: string | null, type?: string | null, listedIn?: string | null, contract?: {kind?: string | null} | null}} JobStatusInput
 */

/** The audio family: kinds that share the audio page's card and the console's audio section. A new audio kind is one entry here. */
export const AUDIO_JOB_TYPES = Object.freeze([JOB_TYPES.AUDIO_IMPORT, JOB_TYPES.AUDIO_BATCH, JOB_TYPES.AUDIO_SUBTITLES, JOB_TYPES.AUDIO_REVIEW, JOB_TYPES.AUDIO_LIVE_SAVE,
  JOB_TYPES.AUDIO_LIVE_CORRECTION]);
/** @param {JobStatusInput | null | undefined} job */
export const isAudioJob = (job) => /** @type {readonly (string | null | undefined)[]} */ (AUDIO_JOB_TYPES).includes(job?.type);

const GENERATION_RUN_TYPES = new Set([undefined, null, '', 'generate', JOB_TYPES.GENERATION]);
/** @type {ReadonlySet<string | null | undefined>} */
const DECK_SIBLING_TYPES = new Set([JOB_TYPES.SUPPLEMENT, JOB_TYPES.DRAFT_REPAIR, JOB_TYPES.DRAFT_PUBLISH]);

/** A question-generation run (`generate` / `generation` or legacy untyped job), excluding supplements, repairs, publications, and non-deck background tasks.
 * @param {JobStatusInput | null | undefined} job */
export const isGenerationRun = (job) => !!job && typeof job === 'object' && GENERATION_RUN_TYPES.has(job.type)
  && (!job.contract?.kind || job.contract.kind === JOB_TYPES.GENERATION);

/** Any job belonging to the Home's deck/draft generation pipeline (a question run, supplement, draft repair, or draft publication check).
 * @param {JobStatusInput | null | undefined} job */
export const isDeckJob = (job) => isGenerationRun(job) || (!!job && typeof job === 'object' && DECK_SIBLING_TYPES.has(job.type)
  && (!job.contract?.kind || DECK_SIBLING_TYPES.has(job.contract.kind)));

/** @type {ReadonlySet<string | null | undefined>} */
const ACTIVE = new Set([JOB_STATUS.QUEUED, JOB_STATUS.RUNNING, JOB_STATUS.CANCELLING]);
/** @type {ReadonlySet<string | null | undefined>} */
const CANCELLABLE = new Set([JOB_STATUS.QUEUED, JOB_STATUS.RUNNING]);

/** Still moving: waiting, working, or stopping.
 * @param {JobStatusInput | null | undefined} job */
export const isActiveJob = (job) => ACTIVE.has(job?.status) && job?.type !== JOB_TYPES.COACH_DAILY;

/** A job that is one part of another row of the 任务 console (a batch of 为你定制 belongs to its day) names that row in `listedIn`: it is no row, archive record or count of its own.
 * @param {JobStatusInput | null | undefined} job */
export const isOwnRow = (job) => !job?.listedIn;
/** How many finished parts of other rows the job table keeps per library (the day of 为你定制 keeps its batches itself). */
export const PART_JOBS_KEPT = 20;

/** A stop request still means something: not already stopping, not finished.
 * @param {JobStatusInput | null | undefined} job */
export const isCancellable = (job) => CANCELLABLE.has(job?.status) && job?.type !== JOB_TYPES.COACH_DAILY;
