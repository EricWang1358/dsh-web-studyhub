// @ts-check
import { stageCodeOf } from '../lib/contracts/job-contract.js';

/** Prefer the API's stage code and classify legacy records through the Jobs contract.
 * @param {import('../lib/contracts/job-contract.js').JobStageInput | null | undefined} job
 */
export const jobCode = (job) => (typeof job?.stageCode === 'string' && job.stageCode) || stageCodeOf(job);
