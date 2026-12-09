// @ts-check
/* Read coverage, continuation and saved draft review state in the browser.
   Generation, Draft, Manage and the task console share the host projections. */
export { coverageFromDigest, coverageInRange } from '../coverage.js';
export { draftRunFacts, parseTokenBudget, roundKeys, roundList, runFacts, runForecast } from '../coverage-run.js';
export { draftPart, nextPartOfSummary, partOf, partsOf } from '../deck-parts.js';
export { canAddFromSources, canContinueDraft, missingQuestions } from '../draft-continuation.js';
export { shortfallOf } from '../shortfall.js';
export { cardMatchesReview, reviewedCardStatus } from '../review-integrity.js';
