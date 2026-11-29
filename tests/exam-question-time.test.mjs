import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { renderRubric } from '../lib/case-study.js';
import { createFakeModel } from '../scripts/fake-model.mjs';

/* #1449: what a submitted written exam or case paper stores as the time of each question is the time spent on that question.
   The whole time since the exam began, or the time spent waiting for grading, is not a question's time: the exam coach would judge
   every fast answer over budget and the pace estimate would stretch. */

const SEC = 1000;
const quiz = (id) => ({ id, kind: 'quiz', topic: `T-${id}`, objective: `Recall ${id}`, prompt: `${id}?`, hint: 'H', explanation: 'E', misconception: '', citations: [],
  options: [{ id: 'a', text: 'yes', correct: true, explanation: 'x' }, { id: 'b', text: 'no', correct: false, explanation: 'y' }] });

/** A clock the test moves by hand: both numeric and ISO time use it. */
function clock(t) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-29T08:00:00Z') });
  return t.mock.timers;
}
async function library(t, ids) {
  const root = await mkdtemp(join(tmpdir(), 'exam-question-time-'));
  const service = new StudyService(join(root, 'library'));
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: ids.map(quiz) }); });
  return service;
}
const elapsedOf = async (service, runId) =>
  Object.fromEntries((await service.store.read()).attempts.filter((att) => att.runId === runId).map((att) => [att.quiz_id, att.elapsed_ms]));
const pick = (service, run, selected = ['a']) => service.call('review.answer', { runId: run.id, cardId: run.card.id, selected });

test('a written exam stores the time spent on each question, not the time since the exam began', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2', 'q3']);
  const run = await service.call('review.start', { mode: 'exam', count: 3, fresh: true });
  const order = (await service.store.read()).runs.find((r) => r.id === run.id).entries.map((e) => e.card.id);
  time.tick(20 * SEC);
  await pick(service, run);                       // first question: 20 s
  time.tick(10 * SEC);
  let current = await service.call('review.move', { runId: run.id, direction: 1 });
  time.tick(25 * SEC);
  await pick(service, current);                   // second question: 25 s
  time.tick(5 * SEC);
  current = await service.call('review.move', { runId: run.id, direction: 1 });
  time.tick(40 * SEC);
  await pick(service, current);                   // third question: 40 s
  time.tick(2 * SEC);
  current = await service.call('review.move', { runId: run.id, index: 0 });
  time.tick(2 * SEC);                             // a glance back at the first question: 2 s more
  await service.call('exam.submit', { runId: run.id });
  const spent = await elapsedOf(service, run.id);
  assert.deepEqual([spent[order[0]], spent[order[1]], spent[order[2]]], [20 * SEC + 10 * SEC + 2 * SEC, 25 * SEC + 5 * SEC, 40 * SEC + 2 * SEC],
    'each question keeps its own stays, and the exam total (104 s) is not copied into every question');
});

test('the question on screen at submission counts its stay, and the time past the exam limit is nobody\'s', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2']);
  const run = await service.call('review.start', { mode: 'exam', count: 2, fresh: true, limitMinutes: 1 });
  const order = (await service.store.read()).runs.find((r) => r.id === run.id).entries.map((e) => e.card.id);
  time.tick(10 * SEC);
  await pick(service, run);
  time.tick(10 * SEC);
  const second = await service.call('review.move', { runId: run.id, direction: 1 });
  await pick(service, second);
  time.tick(5 * 60 * SEC);                        // the learner walks away from an expired exam and submits much later
  await service.call('exam.submit', { runId: run.id });
  const spent = await elapsedOf(service, run.id);
  assert.equal(spent[order[0]], 20 * SEC);
  assert.equal(spent[order[1]], 40 * SEC, 'the second question ends where the one-minute limit ended');
});

test('a written exam already in progress without a measured stay leaves the question time unknown', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2']);
  const run = await service.call('review.start', { mode: 'exam', count: 2, fresh: true });
  time.tick(10 * SEC);
  await pick(service, run);
  await service.call('review.move', { runId: run.id, direction: 1 });
  await service.store.update((state) => {
    // These saved entries predate the per-question accumulator.
    for (const entry of state.runs.find((item) => item.id === run.id).entries) delete entry.spentMs;
  });
  await service.call('exam.submit', { runId: run.id });
  const attempt = (await service.store.read()).attempts.find((item) => item.runId === run.id && item.quiz_id === run.card.id);
  assert.ok(attempt, 'the recorded answer is still graded');
  assert.equal(Object.hasOwn(attempt, 'elapsed_ms'), false);
});

const scenario = 'Orchard Cold Chain stores fresh fruit for supermarkets in three refrigerated warehouses.\n\nIn March a warehouse lost power overnight and nobody was alerted until the morning shift arrived.';
const criteria = [
  { id: 'c1', label: 'Recommendation', marks: 3, descriptor: 'Applies the concept.', keyPoints: ['Names the concept'] },
  { id: 'c2', label: 'Case linkage', marks: 2, descriptor: 'Ties choices to the case.', keyPoints: ['Power loss'] }];
const caseCard = (id, n) => ({ id, kind: 'open', topic: 'Cases', objective: `Q${n}`, prompt: `Question ${n}: what would you recommend for Orchard? Justify.`,
  answer: 'Alerting on missing readings.', hint: 'Re-read March.', explanation: 'Ties to the power loss.', misconception: 'Listing tools.', marks: 5,
  rubricCriteria: criteria, rubric: renderRubric(criteria, 'en'), caseQuestion: n, citations: [{ sourceId: 'case', quote: 'In March a warehouse lost power overnight' }] });
async function casePaper(t) {
  const root = await mkdtemp(join(tmpdir(), 'exam-question-time-case-'));
  const service = new StudyService(join(root, 'library'), { complete: createFakeModel() });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => {
    s.sources.push({ id: 'case', title: 'Case', text: scenario, courses: ['Cloud'] });
    s.decks.push({ id: 'orchard', title: 'Orchard', course: 'Cloud', format: 'case-study',
      case: { sourceId: 'case', title: 'Orchard', totalMarks: 10, origin: 'imported', language: 'English', cues: [] },
      cards: [caseCard('q1', 1), caseCard('q2', 2)] });
  });
  return service;
}
const written = 'I recommend alerting on missing readings because the March power loss went unnoticed overnight.\nI assume about 500 sensors.';

test('a case paper stores the time the page measured for each question, whenever it is graded', async (t) => {
  const time = clock(t);
  const service = await casePaper(t);
  const run = await service.call('review.start', { mode: 'exam', examKinds: 'case', deckId: 'orchard', fresh: true });
  time.tick(8 * 60 * SEC);                        // reading, then the other questions
  await service.call('review.answer', { runId: run.id, cardId: 'q1', response: written });
  await service.call('review.answer', { runId: run.id, cardId: 'q2', response: written });
  await service.call('exam.submit', { runId: run.id, timings: { readingMs: 5 * 60 * SEC, writingMs: 3 * 60 * SEC, perQuestion: { q1: 100 * SEC, q2: 80 * SEC } } });
  time.tick(3 * 60 * 60 * SEC);                   // graded hours later, for example after 重新提交批改
  await service.call('card.grade', { deckId: 'orchard', cardId: 'q1', runId: run.id, answer: written });
  await service.call('card.grade', { deckId: 'orchard', cardId: 'q2', runId: run.id, answer: written });
  assert.deepEqual(await elapsedOf(service, run.id), { q1: 100 * SEC, q2: 80 * SEC });
});

test('a case question without a measured time stores no time at all, not the time since the paper opened', async (t) => {
  const time = clock(t);
  const service = await casePaper(t);
  const run = await service.call('review.start', { mode: 'exam', examKinds: 'case', deckId: 'orchard', fresh: true });
  await service.call('review.answer', { runId: run.id, cardId: 'q1', response: written });
  time.tick(20 * 60 * SEC);
  await service.call('exam.submit', { runId: run.id, timings: { perQuestion: { q2: 0 } } });
  time.tick(60 * 60 * SEC);
  await service.call('card.grade', { deckId: 'orchard', cardId: 'q1', runId: run.id, answer: written });
  const attempt = (await service.store.read()).attempts.find((att) => att.runId === run.id && att.quiz_id === 'q1');
  assert.ok(attempt, 'the answer was graded');
  assert.equal(Object.hasOwn(attempt, 'elapsed_ms'), false);
});

test('existing case attempts use their paper’s recorded time when read, without rewriting the stored history', async (t) => {
  const service = await casePaper(t);
  const run = await service.call('review.start', { mode: 'exam', examKinds: 'case', deckId: 'orchard', fresh: true });
  await service.call('exam.submit', { runId: run.id, responses: { q1: written, q2: written }, timings: { perQuestion: { q1: 100 * SEC } } });
  await service.call('card.grade', { deckId: 'orchard', cardId: 'q1', runId: run.id, answer: written });
  await service.call('card.grade', { deckId: 'orchard', cardId: 'q2', runId: run.id, answer: written });
  const legacyElapsed = 20 * 60 * SEC;
  await service.store.update((state) => {
    const attempts = state.attempts.filter((item) => item.runId === run.id);
    for (const attempt of attempts) attempt.elapsed_ms = legacyElapsed;
    const first = attempts.find((item) => item.quiz_id === 'q1');
    state.attempts.push({ ...first, id: 'same-card-other-deck', deckId: 'unrelated' });
  });
  const snapshot = await service.call('snapshot');
  const scoped = await service.runtime.invoke('study.v1', 'state.read', { fields: ['attempts'], shared: true });
  assert.equal(Object.hasOwn(scoped, 'runs'), false, 'the timing lookup does not widen the response');
  for (const attempts of [snapshot.attempts, scoped.attempts]) {
    const match = (deckId, cardId) => attempts.find((item) => item.runId === run.id && item.deckId === deckId && item.quiz_id === cardId);
    assert.equal(match('orchard', 'q1').elapsed_ms, 100 * SEC);
    assert.equal(Object.hasOwn(match('orchard', 'q2'), 'elapsed_ms'), false);
    assert.equal(match('unrelated', 'q1').elapsed_ms, legacyElapsed);
  }
  const stored = (await service.store.read()).attempts.filter((item) => item.runId === run.id);
  assert.deepEqual(stored.map((item) => item.elapsed_ms), [legacyElapsed, legacyElapsed, legacyElapsed]);
});
