/** The persisted identifier shared by case prompts, grading, and answer-card coverage. */
/** @param {string} criterionId @param {number} index */
export const keyPointId = (criterionId, index) => `${criterionId}.k${index + 1}`;
