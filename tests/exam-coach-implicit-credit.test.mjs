import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../lib/store.js';
import { computeCoachEvidence } from '../lib/exam-coach.js';

// A prerequisite credit (lib/prereq.js: implicit: true, grade 4, no assistance) is not an answer the learner gave:
// the exam coach must not count it as an unseen independent pass the way it counts a real answer.
const card = (id) => ({ id, kind: 'quiz', topic: 'T', prompt: `Prompt ${id} about something specific`, options: [{ id: 'a', text: 'a', correct: true }, { id: 'b', text: 'b' }] });

function evidenceWith(attempt) {
  const s = emptyState();
  s.decks = [{ id: 'd', title: 'D', course: 'C', cards: [card('pre'), card('main')] }];
  s.attempts = [{ id: 'x', deckId: 'd', quiz_id: 'pre', grade: 4, timestamp: '2026-11-20T09:00:00Z', ...attempt }];
  return computeCoachEvidence(s, { course: 'C' }).capabilityEvidence;
}

test('a direct unassisted answer is an unseen independent pass', () => {
  const ev = evidenceWith({ assessment: 'graded', correct: true, assistance: { unseenStatus: 'unseen' }, elapsed_ms: 20000 });
  assert.equal(ev.unseenIndependentPassCount, 1);
  assert.equal(ev.timedIndependent.untimedUnknownCount, 1);
});

test('an implicit prerequisite credit is not counted as any kind of answer by the exam coach', () => {
  for (const credit of [{ implicit: true }, { credited: true }, { assessment: 'prerequisite' }]) {
    const ev = evidenceWith(credit);
    assert.equal(ev.unseenIndependentPassCount, 0, `credit ${JSON.stringify(credit)} counted as an unseen pass`);
    assert.equal(ev.timedIndependent.untimedUnknownCount, 0, `credit ${JSON.stringify(credit)} counted as an untimed pass`);
    assert.equal(ev.selfReportedCount, 0, `credit ${JSON.stringify(credit)} counted as a self report`);
  }
});
