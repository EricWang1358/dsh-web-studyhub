// @ts-check
/* Read the coverage snapshot, saved rounds and continuation options shared by the generation form,
   draft, materials view and task console. The host still owns and writes that state. */
export { coverageFromDigest, coverageInRange } from '../coverage.js';
export { draftRunFacts, parseTokenBudget, roundKeys, roundList, runFacts, runForecast } from '../coverage-run.js';
export { draftPart, nextPartOfSummary, partOf, partsOf } from '../deck-parts.js';
export { canAddFromSources, canContinueDraft, missingQuestions } from '../draft-continuation.js';
export { shortfallOf } from '../shortfall.js';
