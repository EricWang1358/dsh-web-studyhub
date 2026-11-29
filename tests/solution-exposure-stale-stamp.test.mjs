import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../lib/store.js';
import { computeCoachEvidence } from '../lib/exam-coach.js';
import { questionSolidity } from '../lib/evidence/point-evidence.js';

/* Before #1849 a receipt of deck A's q1 also stamped deck B's q1 "exposed" when B's q1 was answered, and readers trusted the stamp for
   good. Stored answers are not rewritten: readers stop trusting a stamp only where the library shows that it was another question's
   (the receipt's own question is still in its deck), and keep trusting it when its question may have moved here or a hint was used. */

const seenAt = '2026-11-18T09:00:00.000Z';
const answeredAt = '2026-11-20T09:00:00.000Z';
const quiz = (id) => ({ id, kind: 'quiz', topic: 'T', prompt: `Prompt ${id} about something specific`, options: [{ id: 'a', text: 'a', correct: true }, { id: 'b', text: 'b' }] });
const receiptOfA = { id: 'exp-a', at: seenAt, source: 'request-trace', action: 'reveal', jobId: 'JA', draftId: 'A', deckId: 'A', cardIds: ['q1'] };
// What the code before #1849 stored on the answer (assistanceEvidence of applyExposureToAssistance).
const oldStamp = { used: true, hintUsed: false, revealedBeforeAnswer: false, askedTutorBeforeAnswer: false, blueprintExposed: true, unseenStatus: 'exposed' };
const answer = (deckId, assistance) => ({ id: `att-${deckId}`, deckId, quiz_id: 'q1', grade: 4, correct: true, assessment: 'graded', timestamp: answeredAt, elapsed_ms: 20000, assistance });

function library({ decks, exposures, attempts }) {
  const s = emptyState();
  s.decks = decks;
  s.learner = { solutionExposures: exposures };
  s.attempts = attempts;
  return s;
}
const deck = (id, course, runId) => ({ id, title: id, course, cards: [quiz('q1')], editorial: { generation: { runId } } });
const solidityOf = (s, deckId) => questionSolidity(s.attempts, { exposures: s.learner.solutionExposures, library: s })({ deckId, cardId: 'q1', level: 'new', card: quiz('q1') });

test('a stamp deck A\'s receipt put on deck B\'s same-id question no longer counts as a viewed answer', () => {
  const s = library({ decks: [deck('A', 'Other', 'JA'), deck('B', 'C', 'JB')], exposures: [receiptOfA], attempts: [answer('B', oldStamp)] });
  const coach = computeCoachEvidence(s, { course: 'C' }).capabilityEvidence;
  assert.equal(coach.unseenIndependentPassCount, 1, 'exam coach');
  assert.equal(coach.assistedOrExposedCount, 0, 'exam coach');
  const point = solidityOf(s, 'B');
  assert.equal(point.exposedSolution, false, 'point evidence');
  assert.equal(point.assisted, false, 'point evidence');
  assert.equal(point.right, 1, 'point evidence');
});

test('the receipt\'s own question keeps its stamp', () => {
  const s = library({ decks: [deck('A', 'C', 'JA')], exposures: [receiptOfA], attempts: [answer('A', oldStamp)] });
  assert.equal(computeCoachEvidence(s, { course: 'C' }).capabilityEvidence.assistedOrExposedCount, 1);
  assert.equal(solidityOf(s, 'A').exposedSolution, true);
});

test('a stamp stands when the receipt\'s question has left its deck: it may be this question, moved here', () => {
  // Deck A was merged into B before receipts followed their questions: A is gone, the answer was moved to B with its question.
  const s = library({ decks: [deck('B', 'C', 'JB')], exposures: [receiptOfA], attempts: [answer('B', oldStamp)] });
  assert.equal(computeCoachEvidence(s, { course: 'C' }).capabilityEvidence.assistedOrExposedCount, 1);
  assert.equal(solidityOf(s, 'B').exposedSolution, true);
});

test('a stamp is lifted when the receipt\'s question has since moved and its receipt followed it', () => {
  const followed = { id: 'exp-a2', at: seenAt, source: 'request-trace', action: 'reveal', deckId: 'D', cardIds: ['q1'], relocatedFrom: 'exp-a' };
  const s = library({ decks: [deck('D', 'Other', 'JD'), deck('B', 'C', 'JB')], exposures: [receiptOfA, followed], attempts: [answer('B', oldStamp)] });
  assert.equal(solidityOf(s, 'B').exposedSolution, false);
});

test('a hint keeps counting when the exposure stamp is lifted', () => {
  const s = library({ decks: [deck('A', 'Other', 'JA'), deck('B', 'C', 'JB')], exposures: [receiptOfA], attempts: [answer('B', { ...oldStamp, hintUsed: true })] });
  const point = solidityOf(s, 'B');
  assert.equal(point.exposedSolution, false);
  assert.equal(point.assisted, true);
  assert.equal(computeCoachEvidence(s, { course: 'C' }).capabilityEvidence.assistedOrExposedCount, 1);
});

test('without the library a reader keeps trusting the stamp', () => {
  const s = library({ decks: [deck('A', 'Other', 'JA'), deck('B', 'C', 'JB')], exposures: [receiptOfA], attempts: [answer('B', oldStamp)] });
  const point = questionSolidity(s.attempts, { exposures: s.learner.solutionExposures })({ deckId: 'B', cardId: 'q1', level: 'new', card: quiz('q1') });
  assert.equal(point.exposedSolution, true);
});

test('the question a receipt was made for keeps its stamp when another deck of the course holds the same card ID', () => {
  // The exam coach looks a card up by its ID alone, so it finds deck X's q1 for an answer given in deck A: the receipts that mark the answer are still deck A's.
  const s = library({ decks: [deck('A', 'C', 'JA'), deck('X', 'C', 'JX')], exposures: [receiptOfA], attempts: [answer('A', oldStamp)] });
  const coach = computeCoachEvidence(s, { course: 'C' }).capabilityEvidence;
  assert.equal(coach.assistedOrExposedCount, 1, 'the answer was given after its own answer was seen');
  assert.equal(coach.unseenIndependentPassCount, 0, 'it is not an unseen independent pass');
  assert.equal(solidityOf(s, 'A').exposedSolution, true, 'point evidence agrees');
});

test('every stamp stands once the receipt list is at its limit: the receipt that made it may have been dropped', () => {
  // Deck A's own receipt is gone (the list keeps its last 500); deck X's receipt of the same card ID is still there and its question is in place.
  const filler = (n) => ({ id: `exp-f${n}`, at: seenAt, source: 'request-trace', action: 'reveal', deckId: `F${n}`, cardIds: [`f${n}`] });
  const receiptOfX = { id: 'exp-x', at: seenAt, source: 'request-trace', action: 'reveal', jobId: 'JX', draftId: 'X', deckId: 'X', cardIds: ['q1'] };
  const decks = [deck('A', 'C', 'JA'), deck('X', 'Other', 'JX')];
  const full = library({ decks, exposures: [...Array.from({ length: 499 }, (_, n) => filler(n)), receiptOfX], attempts: [answer('A', oldStamp)] });
  assert.equal(full.learner.solutionExposures.length, 500, 'set-up: the list is at its limit');
  assert.equal(solidityOf(full, 'A').exposedSolution, true, 'point evidence keeps the stamp');
  assert.equal(computeCoachEvidence(full, { course: 'C' }).capabilityEvidence.assistedOrExposedCount, 1, 'the exam coach keeps it');
  // Below the limit nothing was ever dropped, so the list is the whole story: the stamp came from deck X's receipt and is lifted.
  const whole = library({ decks, exposures: [...Array.from({ length: 20 }, (_, n) => filler(n)), receiptOfX], attempts: [answer('A', oldStamp)] });
  assert.equal(solidityOf(whole, 'A').exposedSolution, false);
});
