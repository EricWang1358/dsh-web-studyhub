import { isCoverageLevel as isLevel } from './request-options.js';

export const DEFAULT_LEVEL = 'standard';

/** Shared coverage densities, quota bounds and defaults for preview and execution.
 * A lean run starts with the heaviest sections and waits before continuing.
 * Standard and full continue by default. A section shorter than minChars shares a question with a neighbor.
 */
export const STRENGTH = Object.freeze({
  lean: Object.freeze({ perTenK: 3, onePassPerTenK: 7, onePassSlotChars: 3400, minQuota: 1, maxQuota: 4, minChars: 600, share: 0.6, auto: false }),
  standard: Object.freeze({ perTenK: 6, onePassPerTenK: 14, onePassSlotChars: 4250, minQuota: 1, maxQuota: 6, minChars: 600, auto: true }),
  full: Object.freeze({ perTenK: 10, onePassPerTenK: 23, onePassSlotChars: 3450, minQuota: 1, maxQuota: 8, minChars: 0, auto: true }),
});

/** @param {unknown} value */
export const levelOf = value => (isLevel(value) ? value : DEFAULT_LEVEL);
