import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../lib/store.js';
import { initialReview, schedule } from '../lib/domain.js';
import { creditPrerequisites, currentPrerequisites } from '../lib/study-state.js';

/* One answer record has one meaning on every surface: the same card reads at the same level on the home map, in the statistics and in the
   prerequisite strip of a practice round. Fixture dates are fixed, none reads today's date. */
const day = (n) => new Date(Date.parse('2026-11-10T09:00:00Z') + n * 86400e3).toISOString();

function taskLibrary(attempts, review) {
  const s = emptyState();
  s.decks = [{ id: 'd', title: 'D', course: 'C', cards: [
    { id: 'p', kind: 'task', topic: 'T', prompt: 'prereq', review },
    { id: 'a', kind: 'quiz', topic: 'T', prompt: 'asks', options: [{ id: 'x', text: 'x', correct: true }, { id: 'y', text: 'y' }], requires: [{ deckId: 'd', cardId: 'p' }] },
  ] }];
  s.attempts = attempts;
  return s;
}
const chainLevel = (s) => currentPrerequisites(s, { deckId: 'd' }, { card: { id: 'a' } })[0].level;
const selfReport = (n, before, after) => ({ deckId: 'd', quiz_id: 'p', grade: 3, assessment: 'self-report', selfReported: true, unverified: true, correct: false, timestamp: day(n), before, after });
const answer = (n, grade, assessment, before, after) => ({ deckId: 'd', quiz_id: 'p', grade, assessment, timestamp: day(n), before, after });

test('the prerequisite strip shows the level the map shows after a self-report that follows a real answer', () => {
  const r0 = initialReview({});
  const passed = schedule(r0, 4, day(0), {}), reported = schedule(passed, 3, day(7), {});
  assert.equal(chainLevel(taskLibrary([answer(0, 4, 'rubric', r0, passed), selfReport(7, passed, reported)], reported)), 'learning', 'pass then self-report');
  const failed = schedule(r0, 1, day(0), {}), reportedAfterFail = schedule(failed, 3, day(7), {});
  assert.equal(chainLevel(taskLibrary([answer(0, 1, 'rubric', r0, failed), selfReport(7, failed, reportedAfterFail)], reportedAfterFail)), 'weak', 'fail then self-report');
  const graded5 = schedule(r0, 5, day(0), {}), reportedAfter5 = schedule(graded5, 3, day(7), {});
  assert.equal(chainLevel(taskLibrary([answer(0, 5, 'self', r0, graded5), selfReport(7, graded5, reportedAfter5)], reportedAfter5)), 'mastered', 'a self-graded 5 stays mastered');
});

test('the prerequisite strip shows a task only ever self-reported as not yet learned', () => {
  const r0 = initialReview({}), reported = schedule(r0, 3, day(0), {});
  assert.equal(chainLevel(taskLibrary([selfReport(0, r0, reported)], reported)), 'new');
});

test('crediting prerequisites still ignores a self-report: it neither credits a not-yet-due task nor changes a weak one', () => {
  const r0 = initialReview({});
  const credited = (attempts, review) => {
    const s = taskLibrary(attempts, review);
    return creditPrerequisites(s, { deckId: 'd', cardId: 'a' }, 'run', day(8));
  };
  const failed = schedule(r0, 1, day(0), {});
  // The failed task is not due again until a week later: a real miss is credited early (as before) ...
  const notDue = { ...failed, due_at: day(30) };
  assert.equal(credited([answer(0, 1, 'rubric', r0, failed)], notDue), 1, 'a real miss that is not due yet is credited');
  // ... but a self-report after the miss is not a verified outcome: nothing is credited, as before the strip changed.
  const reported = { ...schedule(failed, 3, day(7), {}), due_at: day(30) };
  assert.equal(credited([answer(0, 1, 'rubric', r0, failed), selfReport(7, failed, reported)], reported), 0);
  const passed = schedule(r0, 4, day(0), {});
  const reportedAfterPass = { ...schedule(passed, 3, day(7), {}), due_at: day(30) };
  assert.equal(credited([answer(0, 4, 'rubric', r0, passed), selfReport(7, passed, reportedAfterPass)], reportedAfterPass), 0);
});
