// @ts-check
/* Browser coverage, continuation and draft state shared with host authoring.
   The reader and generation form share source sections. Draft, Manage and the task console read the same saved projections. */
export { isLabelTitle, isSectionLabel, isTranscriptFurniture, nonEvidenceRanges, sectionAtOffset, sectionsOf } from '../sections.js';
export { coverageFromDigest, coverageInRange } from '../coverage.js';
export { draftRunFacts, parseTokenBudget, roundKeys, roundList, runFacts, runForecast } from '../coverage-run.js';
export { draftPart, nextPartOfSummary, partOf, partsOf } from '../deck-parts.js';
export { canAddFromSources, canContinueDraft, missingQuestions } from '../draft-continuation.js';
export { shortfallOf } from '../shortfall.js';
export { cardMatchesReview, reviewedCardStatus } from '../review-integrity.js';
export { fillMissingDraftText, omitInapplicableNullFields } from '../draft-fields.js';
