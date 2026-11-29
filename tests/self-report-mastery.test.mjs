import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudyService } from '../lib/service.js';
import { emptyState } from '../lib/store.js';
import { initialReview, schedule } from '../lib/domain.js';
import { cardIndex, cardLevelFromOutcome, cardRef, latestOutcomes, latestVerifiedOutcomes, planPath } from '../lib/mastery.js';
import { studyMap, studyStats, wrongBook } from '../lib/insights.js';
import { cardSpacedReps, extractLearnerPace } from '../lib/pace/forecast.js';
import { courseBatch } from '../lib/course-route.js';
import { loadUi } from './helpers/ui-module.mjs';

const uiMod = await loadUi(`
  export { NextDue } from './ui/NextDue.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
// One hands-on task whose answers the learner reported as "写完了（自报）" (unverified), as `review.answer` records them.
const NOW = new Date('2026-11-20T09:00:00Z');
const day = (n) => new Date(Date.parse('2026-11-01T09:00:00Z') + n * 86400e3).toISOString();

test('card indexes keep equal IDs scoped and refresh outcome and mutable card state', () => {
  const frozen = Object.freeze({ id: 'deck:"a"', cards: Object.freeze([Object.freeze({ id: 'q1' })]) });
  const mutableCard = { id: 'q1' };
  const shallowFrozen = Object.freeze({ id: 'deck:b', cards: Object.freeze([mutableCard]) });
  const decks = [frozen, shallowFrozen];
  const firstRef = cardRef(frozen.id, 'q1'), secondRef = cardRef(shallowFrozen.id, 'q1');

  const first = cardIndex(decks, () => 1);
  assert.deepEqual([...first.keys()], [firstRef, secondRef]);
  assert.equal(first.get(firstRef).level, 'weak');
  mutableCard.suspended = true;
  const second = cardIndex(decks, () => 5);
  assert.deepEqual([...second.keys()], [firstRef]);
  assert.equal(second.get(firstRef).level, 'mastered');
});
const selfReport = (n) => ({ deckId: 'd', quiz_id: 't', grade: 3, correct: false, assessment: 'self-report', selfReported: true, unverified: true, timestamp: day(n) });
const miss = (n, grade = 1) => ({ deckId: 'd', quiz_id: 't', grade, assessment: 'self', timestamp: day(n) });

function reviewAfter(grades) {
  let review = initialReview({});
  for (const [i, grade] of grades.entries()) review = schedule(review, grade, day(i * 7), {});
  return review;
}
function library(attempts, review) {
  const state = emptyState();
  state.decks = [{ id: 'd', title: 'Hands-on', course: 'C', cards: [{ id: 't', kind: 'task', topic: 'Derivation', prompt: 'Derive it', answer: 'x', review }] }];
  state.attempts = attempts;
  return state;
}

test('a self-report after a miss keeps the task weak on the home map, the statistics page and the wrong book alike', () => {
  const state = library([miss(0), selfReport(1)], reviewAfter([1, 3]));
  assert.equal(wrongBook(state).total, 1, 'the wrong book keeps the task');
  assert.ok(latestOutcomes(state.attempts)('d', 't') < 3, 'the deck row counts it as 待巩固');
  assert.equal(studyMap(state, NOW.getTime()).decks[0].counts.weak, 1, 'the home map still lists it as weak');
  const stats = studyStats(state, {}, NOW);
  assert.equal(stats.totals.weak, 1, 'the statistics page does not show 已清零');
  assert.equal(stats.weakTopics.reduce((sum, topic) => sum + topic.wrong, 0), 1);
});

test('self-reports alone keep mastery at zero, with due reminders outside the new-question queue', () => {
  for (const reports of [1, 3, 5]) {
    const state = library(Array.from({ length: reports }, (_, i) => selfReport(i * 7)), reviewAfter(Array(reports).fill(3)));
    const deck = state.decks[0], card = deck.cards[0], now = Date.parse(card.review.due_at) + 1;
    const outcome = latestOutcomes(state.attempts);
    assert.equal(cardLevelFromOutcome(card, outcome, 'd'), 'new');
    assert.equal(cardLevelFromOutcome(card, latestVerifiedOutcomes(state.attempts), 'd'), 'new');
    assert.equal(cardSpacedReps(card, outcome('d', 't')), 0);
    const progress = studyMap(state, now).decks[0];
    assert.equal(progress.mastery, 0);
    assert.equal(progress.fresh, 0);
    assert.equal(progress.due, 1);
    assert.equal(studyStats(state, {}, new Date(now)).totals.due, 1);
    assert.deepEqual(planPath([deck], outcome, { now, only: 'new' }).entries, []);
    assert.deepEqual(planPath([deck], outcome, { now, only: 'due' }).entries.map(({ card }) => card.id), ['t']);
    assert.deepEqual(courseBatch(state, { course: 'C', now }).reviews.map(({ card }) => card.id), ['t']);
  }
});

test('a self-report does not wipe an earlier verified pass, and a later verified answer is what counts', () => {
  const passed = library([miss(0, 4), selfReport(8)], reviewAfter([4, 3]));
  assert.equal(latestOutcomes(passed.attempts)('d', 't'), 4);
  const verified = library([selfReport(0), miss(8, 4)], reviewAfter([3, 4]));
  assert.equal(latestOutcomes(verified.attempts)('d', 't'), 4);
  const never = library([selfReport(0)], reviewAfter([3]));
  assert.equal(latestOutcomes(never.attempts)('d', 't') === undefined, false, 'a self-reported task still reads as answered, not as never seen');
});

test('a later reminder preserves the verified review level, and self-reports stay outside the pass-rate sample', () => {
  const independentDate = '2026-11-17T09:00:00Z';
  const initial = schedule(initialReview({}), 4, independentDate, {});
  const state = library([
    { ...miss(0, 4), timestamp: independentDate },
    { ...selfReport(0), before: initial, timestamp: '2026-11-19T09:00:00Z' },
  ], { ...initial, interval_days: 30, spaced_reps: 5 });
  assert.equal(studyMap(state, +NOW).decks[0].mastery, 45);
  assert.equal(extractLearnerPace(state.attempts, { now: +NOW }).attempts14d, 1);
  assert.equal(extractLearnerPace(state.attempts, { now: +NOW }).passRate14d, 1);
});

test('a due self-report still has to be reviewed even when a dependent question is also due', () => {
  const review = reviewAfter([3]), now = Date.parse(review.due_at) + 1;
  const state = library([selfReport(0)], review);
  state.decks[0].cards.push({ id: 'derived', kind: 'flashcard', prompt: 'Derived result', review,
    requires: [{ deckId: 'd', cardId: 't' }] });
  state.attempts.push({ ...miss(0, 4), quiz_id: 'derived' });
  assert.deepEqual(planPath(state.decks, latestOutcomes(state.attempts), { now }).entries.map(({ card }) => card.id), ['t', 'derived']);
});

async function selfReportRepeatedly(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-self-report-'));
  const service = new StudyService(root);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => {
    s.decks.push({ id: 'd', title: 'Hands-on', course: 'C', cards: [{ id: 't', kind: 'task', topic: 'Derivation', prompt: 'Derive it', answer: 'x' }] });
  });
  const levels = [];
  for (let round = 0; round < 4; round++) {
    const run = await service.call('review.start', { deckId: 'd', mode: round ? 'due' : 'quiz' });
    const done = await service.call('review.answer', { runId: run.id, cardId: 't', selfReport: true });
    levels.push(done.feedback.level);
    await service.call('review.end', { runId: run.id });
    // The reminder comes due a long while later each time, as it does when the learner keeps reporting on schedule.
    await service.store.update((s) => {
      const review = s.decks[0].cards[0].review;
      review.last_review = new Date(Date.now() - 60 * 86400e3).toISOString();
      review.due_at = new Date(Date.now() - 30 * 86400e3).toISOString();
    });
  }
  return { service, levels };
}

test('the feedback and library stay at unlearned after four scheduled self-reports', async (t) => {
  const { service, levels } = await selfReportRepeatedly(t);
  assert.deepEqual(levels, ['new', 'new', 'new', 'new']);
  const state = await service.store.read();
  assert.equal(studyMap(state).decks[0].mastery, 0);
  assert.equal(studyMap(state).decks[0].due, 1);
});

test('a self-report never shows a 未学 → 学习中 style promotion chip', () => {
  uiMod.setUiLanguage('en');
  const html = renderToStaticMarkup(React.createElement(uiMod.NextDue, {
    feedback: { correct: false, grade: 3, selfReported: true, unverified: true, assessment: 'self-report', level: 'learning', nextDue: day(20) },
    telemetry: { beforeLevel: 'new', afterDays: 1 },
    now: +NOW,
  }));
  assert.doesNotMatch(html, /next-due__chip--up/);
});
