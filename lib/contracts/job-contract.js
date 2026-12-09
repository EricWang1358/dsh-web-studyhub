// @ts-check
/** Shared job status, snapshot projections and model-call figures for browser consumers. */

/** @typedef {import('../job-status.js').JobStatus} JobStatus */
/** @typedef {import('../job-status.js').JobType} JobType */
/** @typedef {import('../job-status.js').JobStatusInput} JobStatusInput */
/** @typedef {import('../contexts/jobs/contracts.js').JobStageCode} JobStageCode */
/** @typedef {import('../contexts/jobs/contracts.js').JobStageArgs} JobStageArgs */
/** @typedef {import('../contexts/jobs/contracts.js').JobStageInput} JobStageInput */
/** @typedef {import('../contexts/jobs/contracts.js').JobStepStageInput} JobStepStageInput */

export {
  AUDIO_JOB_TYPES, JOB_STATUS, JOB_TYPES,
  isActiveJob, isAudioJob, isCancellable, isDeckJob, isGenerationRun,
} from '../job-status.js';
export { stageArgsOf, stageCodeOf, stepStageCode } from '../contexts/jobs/contracts.js';
export { archivedContract } from '../contexts/jobs/archive-projection.js';
export { STATUS, isLiveStatus } from '../jobs/constants.js';
export { stageUsage, USAGE_STAGES } from '../stage-usage.js';
export { cacheHitPercent, formatCompactTokens, formatExactTokens, promptTokens, totalTokens } from '../token-usage.js';

/** Load the recorded call timing projection when the Task Console opens. */
export async function loadJobTiming() {
  const { jobTiming } = await import('../job-timing.js');
  return jobTiming;
}
