import { cardMatchesReview } from '../lib/contracts/coverage-resume.js';
import { draftWork } from './draft-work.js';

/* Every question is what the review saw (lib/review-integrity.js: the stamped place of a citation, citation.at, is not part of what the review saw; any other difference is an edit, and the draft is looked at first). */
function reviewedAsIs(draft) {
  const marks = draft.editorial?.reviewedCards;
  if (!marks || typeof marks !== 'object') return false;
  return draft.cards.every((card) => cardMatchesReview(marks[card.id], card));
}

/**
 * May the finished card publish this draft at once? Only when there is nothing left to look at: the run is done and nothing is missing (the shortfall says 'done' only once the plan is met or the
 * coverage has arrived and every section has a question, so a draft whose coverage is not known yet is not offered), every question is the one that was reviewed, no problem is recorded, nothing works on the draft, it is an ordinary new deck (not an edit of a published one) and there is no deck to choose
 * (`targets`: the next part of a deck chooses where it goes on the draft page). Anything else is for the draft page, where the learner looks first.
 */
export function canPublishAtOnce({ draft, shortfall, jobs = [], targets = null } = {}) {
  if (!draft || !draft.cards?.length || shortfall?.state !== 'done' || shortfall.questionsMissing !== 0 || targets) return false;
  if (draft.editingDeckId || draft.editorial?.repairOfDeckId || draft.editorial?.partialEdit) return false;
  if (draftWork(draft, jobs)) return false;
  if (Object.keys(draft.editorial?.rejectedIssues || {}).length || draft.quality?.errors?.length) return false;
  return reviewedAsIs(draft);
}
