import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { emptyState } from '../lib/store.js';
import { initialReview, schedule } from '../lib/domain.js';
import { studyMap, wrongBook } from '../lib/insights.js';
import { stageEvidenceCounts } from '../lib/course-method-progress.js';
import { startPracticeRun } from '../lib/daily-plan/practice-run.js';
import { extractLearnerPace } from '../lib/pace/forecast.js';
import { observedPracticeMinutes } from '../lib/daily-plan/tasks.js';
import { commitRubricGrade } from '../lib/rubric-grading.js';
import { PROCESS_BOOT } from '../lib/contexts/study/grading-marker.js';
import { masteryAtStart, masteryBefore, masteryView, scopeSummary } from '../lib/run-mastery.js';
import { creditPrerequisites, currentPrerequisites, projection } from '../lib/study-state.js';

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

/* An implicit prerequisite credit (creditPrerequisites) moves a weak card's schedule and level on, but the learner never answered it. */
async function weakThenCredited(t) {
  const root = await mkdtemp(join(tmpdir(), 'one-record-'));
  const service = new StudyService(root);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  const quiz = (id, extra = {}) => ({ id, kind: 'quiz', topic: 'T', objective: id, prompt: `${id}?`, hint: 'h', explanation: 'e', misconception: '', citations: [],
    options: [{ id: 'a', text: 'yes', correct: true, explanation: 'x' }, { id: 'b', text: 'no', correct: false, explanation: 'y' }], ...extra });
  await service.store.update((s) => {
    const r0 = initialReview(s.settings), missed = schedule(r0, 1, day(0), {});
    s.decks.push({ id: 'd', title: 'D', course: 'C', cards: [quiz('p', { review: missed }), quiz('b', { requires: [{ deckId: 'd', cardId: 'p' }] })] });
    s.attempts.push({ id: 'a1', quiz_id: 'p', deckId: 'd', topic: 'T', timestamp: day(0), grade: 1, assessment: 'graded', before: r0, after: missed });
    // b is answered right, and the prerequisite p, still weak, is credited as the app does.
    const credited = creditPrerequisites(s, { deckId: 'd', cardId: 'b' }, 'run-1', day(1));
    assert.equal(credited, 1);
  });
  return service;
}

test('a weak question stays 待巩固 on the home deck row, the statistics and the practice-weak list after a prerequisite credit', async (t) => {
  const service = await weakThenCredited(t);
  const s = await service.store.read();
  assert.ok(s.attempts.some((a) => a.implicit && a.quiz_id === 'p'), 'the credit was written');
  assert.equal(wrongBook(s).total, 1, 'the wrong book keeps it');
  const stats = await service.call('stats');
  assert.equal(stats.weakTopics.reduce((n, topic) => n + topic.wrong, 0), 1, 'the weak-topic list keeps it');
  assert.equal(stats.totals.weak, 1, 'the statistics count it as weak');
  assert.deepEqual(stats.weakScope, [{ deckId: 'd', cardId: 'p' }], '练薄弱 practises what the list shows');
  assert.equal((await service.call('snapshot')).decks[0].wrong, 1, 'the home deck row counts it');
  const round = await service.call('review.start', { deckId: 'd', mode: 'wrong' });
  assert.deepEqual(round.entries?.map?.((e) => e.card.id) ?? [round.card?.id], ['p'], '待巩固重练 asks exactly what the row counts');
});

test('the credit still moves the schedule and the level of the question on; only the weak label stays', async (t) => {
  const service = await weakThenCredited(t);
  const s = await service.store.read();
  const map = studyMap(s, Date.parse(day(2)));
  const deck = map.decks[0];
  assert.equal(deck.counts.weak, 0, 'the mastery level of p is no longer weak');
  assert.equal(deck.counts.learning, 1);
  assert.equal(deck.mastery, 23, 'the mastery percentage counts the credit as before');
  assert.ok(s.decks[0].cards[0].review.interval_days >= 1, 'the schedule moved on');
});

test('a direct pass clears the weak label, and a self-report or a redo does not', async (t) => {
  const service = await weakThenCredited(t);
  await service.store.update((s) => {
    s.attempts.push({ id: 'sr', quiz_id: 'p', deckId: 'd', topic: 'T', timestamp: day(2), grade: 3, assessment: 'self-report', selfReported: true, unverified: true, correct: false });
    s.attempts.push({ id: 'rt', quiz_id: 'p', deckId: 'd', topic: 'T', timestamp: day(3), grade: 4, assessment: 'graded', retry: true });
  });
  assert.equal((await service.call('stats')).totals.weak, 1);
  await service.store.update((s) => { s.attempts.push({ id: 'ok', quiz_id: 'p', deckId: 'd', topic: 'T', timestamp: day(4), grade: 4, assessment: 'graded' }); });
  const stats = await service.call('stats');
  assert.equal(stats.totals.weak, 0);
  assert.equal(stats.weakScope, undefined);
  assert.equal((await service.call('snapshot')).decks[0].wrong, 0);
});

/* 本组掌握度 a% → b%: `before` is stored when a round starts and `after` is read from the live library, so both must be measured by the same rule. */
test('a round stored under the old rule shows no before-and-after change, and one stored now compares on the same rule', () => {
  const s = emptyState();
  const r0 = initialReview({}), reported = schedule(schedule(r0, 4, day(0), {}), 3, day(7), {});
  s.decks = [{ id: 'd', title: 'D', course: 'C', cards: [{ id: 't', kind: 'task', topic: 'T', prompt: 'p', review: reported }] }];
  s.attempts = [{ deckId: 'd', quiz_id: 't', grade: 3, assessment: 'self-report', selfReported: true, unverified: true, correct: false, timestamp: day(7) }];
  const run = { deckId: 'd', entries: [{ deckId: 'd', card: { id: 't' } }] };
  // Saved by the old rule: a self-reported task counted for 45%.
  const old = { ...run, mastery: { v: 1, before: { percent: 45, total: 1, state: 'learning', due: 0, weak: 0, fresh: 0 }, cards: [{ deckId: 'd', cardId: 't' }] } };
  assert.equal(masteryView(s, old), null, 'the 45% is not compared with the 0% the same card reads now');
  assert.equal(masteryBefore(old), null);
  const stamped = { ...run, mastery: masteryAtStart(s, run) };
  const view = masteryView(s, stamped);
  assert.equal(view.before.percent, 0);
  assert.equal(view.after.percent, 0, 'no drop with no new answer');
});

test('a round open across the update still ends and shows no change line', () => {
  const s = emptyState();
  s.decks = [{ id: 'd', title: 'D', course: 'C', cards: [{ id: 'q', kind: 'quiz', topic: 'T', prompt: 'p', options: [{ id: 'x', text: 'x', correct: true }, { id: 'y', text: 'y' }] }] }];
  const run = { id: 'r', mode: 'path', deckId: 'd', startedAt: 1, index: 1, closedAt: '2026-11-10T00:00:00.000Z', entries: [{ deckId: 'd', card: s.decks[0].cards[0] }],
    mastery: { v: 1, before: { percent: 80, total: 1, state: 'done', due: 0, weak: 0, fresh: 0 }, cards: [{ deckId: 'd', cardId: 'q' }] } };
  assert.equal(masteryView(s, run), null);
});

test('two questions whose deck and question ids join to the same text are two questions', () => {
  const s = emptyState();
  const card = (id) => ({ id, kind: 'quiz', topic: 'T', prompt: id, options: [{ id: 'x', text: 'x', correct: true }, { id: 'y', text: 'y' }] });
  s.decks = [{ id: 'a|b', title: 'D1', course: 'C', cards: [card('c')] }, { id: 'a', title: 'D2', course: 'C', cards: [card('b|c')] }];
  const summary = scopeSummary(s, [{ deckId: 'a|b', cardId: 'c' }, { deckId: 'a', cardId: 'b|c' }]);
  assert.equal(summary.total, 2);
});

/* The time an answer took is the stay on the question; the wait for a background grade is not part of it. */
function gradingState(entryExtra) {
  const card = { id: 'o1', kind: 'open', topic: 'T', prompt: 'p', rubricCriteria: [{ id: 'c', text: 'c', points: 2 }] };
  return { settings: { request_retention: 0.9 }, courses: [], decks: [{ id: 'd', course: 'C', cards: [card] }], inbox: [], sources: [], attempts: [],
    runs: [{ id: 'r', mode: 'path', deckId: 'd', index: 0, startedAt: 0, entries: [{ deckId: 'd', card, feedback: null, ...entryExtra }] }] };
}
const gradedAnswer = { summary: '', questions: [{ cardId: 'o1', total: 2, max: 2, ratio: 1, band: 'full', unanswered: false, criteria: [], unanchored: [], assumptions: [] }] };

test('a practice answer graded in the background takes the time up to the moment grading began', (t) => {
  const opened = Date.parse('2026-11-20T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: opened + 10 * 60000 });
  const state = gradingState({ startedAt: opened, grading: { taskId: 't1', since: new Date(opened + 40000).toISOString(), boot: PROCESS_BOOT } });
  commitRubricGrade(state, { ref: { deckId: 'd', cardId: 'o1' }, runId: 'r', answer: 'text', grading: gradedAnswer, timestamp: '2026-11-20T08:10:00.000Z' });
  assert.equal(state.attempts[0].elapsed_ms, 40000, 'the ten minutes of waiting for the grade are not the answer time');
});

test('an answer graded with no run entry stores no time, and an unmarked one keeps the time until it was committed', (t) => {
  const opened = Date.parse('2026-11-20T08:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: opened + 25000 });
  const bare = gradingState({});
  commitRubricGrade(bare, { ref: { deckId: 'd', cardId: 'o1' }, answer: 'text', grading: gradedAnswer, timestamp: '2026-11-20T08:00:25.000Z' });
  assert.equal(Object.hasOwn(bare.attempts[0], 'elapsed_ms'), false, 'no entry, no time (it used to be 0)');
  const plain = gradingState({ startedAt: opened });
  commitRubricGrade(plain, { ref: { deckId: 'd', cardId: 'o1' }, runId: 'r', answer: 'text', grading: gradedAnswer, timestamp: '2026-11-20T08:00:25.000Z' });
  assert.equal(plain.attempts[0].elapsed_ms, 25000);
});

/* The 「薄弱 → …」 climb under an answer starts from the level the question had before it: the latest answer the map reads, not any record with a grade. */
test('the level before an answer is the one the map showed, not the grade of a self-report in between', () => {
  const s = emptyState();
  const quiz = { id: 'q', kind: 'quiz', topic: 'T', prompt: 'p', options: [{ id: 'x', text: 'x', correct: true }, { id: 'y', text: 'y' }] };
  const r0 = initialReview({}), r1 = schedule(r0, 1, day(0), {}), r2 = schedule(r1, 3, day(1), {}), r3 = schedule(r2, 4, day(2), {});
  s.decks = [{ id: 'd', title: 'D', course: 'C', cards: [{ ...quiz, review: r3 }] }];
  s.attempts = [
    { id: 'a1', deckId: 'd', quiz_id: 'q', grade: 1, assessment: 'graded', timestamp: day(0), before: r0, after: r1 },
    { id: 'a2', deckId: 'd', quiz_id: 'q', grade: 3, assessment: 'self-report', selfReported: true, unverified: true, timestamp: day(1), before: r1, after: r2 },
    { id: 'a3', runId: 'r', deckId: 'd', quiz_id: 'q', grade: 4, assessment: 'graded', timestamp: day(2), before: r2, after: r3 },
  ];
  const entry = { deckId: 'd', card: quiz, startedAt: 1, feedback: { grade: 4, correct: true, level: 'learning' }, revealed: true, selected: ['x'] };
  const run = { id: 'r', mode: 'path', deckId: 'd', startedAt: 1, index: 0, entries: [entry] };
  s.runs = [run];
  assert.equal(projection(s, run).feedbackTelemetry.beforeLevel, 'weak', 'the question was weak on the map before this answer');
});

test('a stage rollup reads a self-reported task at the level the map shows', () => {
  const r0 = initialReview({}), failed = schedule(r0, 1, day(0), {}), reported = schedule(failed, 3, day(7), {});
  const s = taskLibrary([answer(0, 1, 'rubric', r0, failed), selfReport(7, failed, reported)], reported);
  s.decks[0].cards.pop();
  s.courses = [{ id: 'C', name: 'C' }];
  const counts = stageEvidenceCounts(s, 'C', null);
  assert.equal(studyMap(s, Date.parse(day(8))).decks[0].counts.weak, 1, 'the map shows it weak');
  assert.equal(counts.weak, 1, 'the stage rollup agrees');
});

test('a self-reported task is restored into the daily queue as reported, not as passed or revealed', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'one-record-daily-'));
  const service = new StudyService(root);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  const task = (id) => ({ id, kind: 'task', topic: 'T', prompt: `do ${id}`, answer: 'x' });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: [task('t1'), task('t2')] }); });
  const scope = [{ deckId: 'd', cardId: 't1' }, { deckId: 'd', cardId: 't2' }];
  const card = { id: 'plan-1', learningTask: { kind: 'practice', scope }, studyRef: { id: 'd', root } };
  const run = await startPracticeRun(service.store, card, root);
  const first = run.runId ?? run.id;
  await service.call('review.answer', { runId: first, cardId: 't1', selfReport: true });
  // The round loses its entry for t1 (a narrowed scope that is widened again); the self-report stays in the answer log.
  await service.store.update((s) => {
    const stored = s.runs.find((item) => item.id === first);
    stored.entries = stored.entries.filter((entry) => entry.card.id !== 't1');
    stored.index = 0;
  });
  await startPracticeRun(service.store, card, root);
  const restored = (await service.store.read()).runs.find((item) => item.id === first).entries.find((entry) => entry.card.id === 't1');
  assert.ok(restored.feedback, 'the answered question is restored as answered');
  assert.equal(restored.feedback.selfReported, true);
  assert.equal(restored.feedback.correct, false, 'a self-report is not a pass');
  assert.equal(restored.feedback.level, 'new', 'it reads at the level the map shows: not learned yet');
  assert.equal(restored.revealed, false, 'the solution was not shown');
});

/* Every reader of "was this a prerequisite credit" and "was this a self-report" reads the shared rule, so a record carries one meaning. */
const creditMarkers = [{ implicit: true }, { credited: true }, { assessment: 'prerequisite' }];

test('the pace estimate and the daily-plan practice time leave out a prerequisite credit whichever marker it carries', () => {
  const NOW = Date.parse('2026-11-20T12:00:00Z');
  for (const marker of creditMarkers) {
    const credit = { id: 'c', runId: 'r', deckId: 'd', quiz_id: 'q', grade: 4, assessment: 'graded', timestamp: '2026-11-20T09:00:00Z', elapsed_ms: 60000, ...marker };
    assert.equal(extractLearnerPace([credit], { now: NOW }).attempts14d, 0, `the pace estimate does not count ${JSON.stringify(marker)}`);
    const state = { runs: [{ id: 'r', dailyPlanTaskId: 'plan' }], attempts: [credit] };
    assert.equal(observedPracticeMinutes(state, { id: 'plan', learningTask: { kind: 'practice' } }), undefined, `the practice time does not count ${JSON.stringify(marker)}`);
  }
});
