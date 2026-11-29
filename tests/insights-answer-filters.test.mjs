import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../lib/store.js';
import { studyStats, wrongBook, graphData } from '../lib/insights.js';

const NOW = new Date('2026-11-20T12:00:00Z');
const at = (h) => `2026-11-20T${String(h).padStart(2, '0')}:00:00Z`;
const quiz = (id, topic = 'T') => ({ id, kind: 'quiz', topic, prompt: `${id}?`, answer: 'a',
  options: [{ id: 'y', text: 'Y', correct: true }, { id: 'n', text: 'N', correct: false }] });
const lib = (cards, attempts, deckExtra = {}) => {
  const state = emptyState();
  state.decks = [{ id: 'd', title: 'Deck', course: 'C', cards, ...deckExtra }];
  state.attempts = attempts;
  return state;
};
const wrongTotal = (stats) => stats.weakTopics.reduce((sum, topic) => sum + topic.wrong, 0);

test('weak topics keep a missed question that an implicit prerequisite credit or an unverified self-report came after, as the wrong book does', () => {
  for (const later of [
    { implicit: true, grade: 4 },
    { assessment: 'prerequisite', grade: 4 },
    { credited: true, grade: 4 },
    { assessment: 'self-report', selfReported: true, unverified: true, grade: 3 },
  ]) {
    const state = lib([quiz('q')], [
      { deckId: 'd', quiz_id: 'q', assessment: 'graded', grade: 1, timestamp: at(8) },
      { deckId: 'd', quiz_id: 'q', timestamp: at(9), ...later },
    ]);
    assert.equal(wrongBook(state).total, 1, 'the wrong book keeps it');
    assert.equal(wrongTotal(studyStats(state, {}, NOW)), 1, `weak topics keep it after ${later.assessment}`);
  }
});

test('positive-looking prerequisite credits do not count as answers or learning activity', () => {
  const state = lib([quiz('q')], [
    { deckId: 'd', quiz_id: 'q', assessment: 'graded', grade: 1, timestamp: at(8), updatedAfterOpening: true },
    { deckId: 'd', quiz_id: 'q', assessment: 'graded', grade: 4, timestamp: at(9), implicit: true },
    { deckId: 'd', quiz_id: 'q', assessment: 'prerequisite', grade: 4, timestamp: at(10) },
    { deckId: 'd', quiz_id: 'q', assessment: 'graded', grade: 4, timestamp: '2026-11-21T08:00:00Z', credited: true },
  ]);
  const stats = studyStats(state, {}, NOW);
  assert.equal(stats.totals.attempts, 1);
  assert.equal(stats.totals.correctRate, 0);
  assert.equal(stats.totals.gradedAttempts, 1);
  assert.equal(stats.totals.activeDays, 1);
});

test('the wrong book and graph show the current cloze stem and fall back for old cards', () => {
  const state = lib([
    { ...quiz('new'), kind: 'cloze', prompt: 'Old sentence', cloze: { text: 'Updated {{gap}} sentence' } },
    { ...quiz('legacy'), kind: 'cloze', prompt: 'Legacy sentence' },
    { ...quiz('objective'), kind: 'cloze', objective: 'Objective', cloze: { text: 'The {{other}} stem' } },
  ], ['new', 'legacy'].map((quiz_id) => ({ deckId: 'd', quiz_id, assessment: 'graded', grade: 1, timestamp: at(8) })));
  const prompts = new Map(wrongBook(state).items.map((item) => [item.cardId, item.prompt]));
  assert.equal(prompts.get('new'), 'Updated ＿＿ sentence');
  assert.equal(prompts.get('legacy'), 'Legacy sentence');
  const nodes = new Map(graphData(state).nodes.filter((node) => node.kind === 'card').map((node) => [node.cardId, node.label]));
  assert.equal(nodes.get('new'), 'Updated ＿＿ sentence');
  assert.equal(nodes.get('legacy'), 'Legacy sentence');
  assert.equal(nodes.get('objective'), 'Objective');
});

test('equal-time answers are applied in write order and an incomplete historical run is ignored', () => {
  const state = lib([quiz('q')], [1, 4].map((grade) => ({ deckId: 'd', quiz_id: 'q', grade, timestamp: at(8) })));
  assert.equal(wrongBook(state).total, 0);
  assert.equal(wrongBook(state, { view: 'history' }).total, 1);
  state.attempts.reverse();
  assert.equal(wrongBook(state).total, 1);
  assert.equal(wrongTotal(studyStats(state, {}, NOW)), 1);
  state.runs.push({ id: 'incomplete', deckId: 'd', entries: [{}, { card: quiz('q') }] });
  assert.equal(wrongBook(state).total, 1);
  assert.equal(studyStats(state, {}, NOW).totals.gradedAttempts, 2);
});
