import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmCalibrationFamily, normalizeTaskFamily } from '../lib/exam-coach.js';
import { cardExposureStatus } from '../lib/solution-exposure.js';

/* Revealing a calibration sample's solution marks the questions that are near-duplicates of the sample (#853). The receipt names the deck
   or draft of each such question, so another deck's question that only shares its card ID is not marked (#1849 follow-up, E4). */

const stem = '围绕进程调度，当约束条件发生变化时，下列哪一项判断严格成立？';
const question = (id, prompt) => ({ id, kind: 'quiz', topic: 'T', prompt, options: [{ id: 'a', text: 'a', correct: true }, { id: 'b', text: 'b' }] });

test('a revealed sample marks its near-duplicate questions in their own deck or draft only', () => {
  const family = normalizeTaskFamily({ id: 'f', title: '调度判断', primaryFormat: 'choice', reasoningSteps: ['比较约束'], sample: { format: 'choice', stem, answer: 'a' } });
  const state = {
    decks: [
      { id: 'A', title: 'A', course: 'C', cards: [question('n1', stem)] },
      { id: 'B', title: 'B', course: 'C', cards: [question('n1', '文件系统日志的写入顺序是什么？')] },
    ],
    drafts: [{ id: 'D', title: 'D', course: 'C', cards: [question('d1', stem)] }],
  };
  const now = '2026-11-20T09:00:00.000Z';
  const { learner } = confirmCalibrationFamily({ course: 'C', taskFamilies: [family] }, { familyId: 'f', revealSampleSolution: true, learner: {}, state, now });
  const status = (cardId, deckId) => cardExposureStatus(learner.solutionExposures, { cardId, deckId, draftId: deckId, beforeAt: '2026-11-21T09:00:00.000Z' }).unseenStatus;
  assert.equal(status('n1', 'A'), 'exposed');
  assert.equal(status('d1', 'D'), 'exposed', 'a draft question keeps its mark once published as a deck of its own');
  assert.equal(status('n1', 'B'), 'unseen', "deck B's n1 is a different question");
  assert.ok(learner.solutionExposures.every((item) => item.source === 'sample-calibration'));
});
