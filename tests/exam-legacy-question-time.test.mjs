import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';

/* A written exam submitted before per-question time existed stored "now minus the time the question was opened" for every answered question,
   so its first questions carry the whole exam's time. The record cannot be corrected, but it can be told apart: new code puts `spentMs` on every
   question the learner leaves, and with none of them left it can store a time for the question on screen only. Such a run's times are unknown. */

const SEC = 1000;
const quiz = (id) => ({ id, kind: 'quiz', topic: `T-${id}`, objective: `Recall ${id}`, prompt: `${id}?`, hint: 'H', explanation: 'E', misconception: '', citations: [],
  options: [{ id: 'a', text: 'yes', correct: true, explanation: 'x' }, { id: 'b', text: 'no', correct: false, explanation: 'y' }] });
function clock(t) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-29T08:00:00Z') });
  return t.mock.timers;
}
async function library(t, ids) {
  const root = await mkdtemp(join(tmpdir(), 'exam-legacy-time-'));
  const service = new StudyService(join(root, 'library'));
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: ids.map(quiz) }); });
  return service;
}
const pick = (service, run) => service.call('review.answer', { runId: run.id, cardId: run.card.id, selected: ['a'] });
/** An exam taken through the app: every question answered after a stay of `stay` seconds, then submitted. Returns the run id. */
async function takeExam(service, time, count, stay = 20) {
  let run = await service.call('review.start', { mode: 'exam', count, fresh: true });
  const runId = run.id;
  for (let i = 0; i < count; i++) {
    time.tick(stay * SEC);
    await pick(service, run);
    if (i < count - 1) run = await service.call('review.move', { runId, direction: 1 });
  }
  await service.call('exam.submit', { runId });
  return runId;
}
const elapsedByRun = async (service, runId) =>
  Object.fromEntries((await service.store.read()).attempts.filter((a) => a.runId === runId).map((a) => [a.quiz_id, a.elapsed_ms]));
const shown = async (service, runId) =>
  Object.fromEntries((await service.call('snapshot')).attempts.filter((a) => a.runId === runId).map((a) => [a.quiz_id, a.elapsed_ms]));
/** The record an exam left before the update: no spentMs on any entry, and every answered question holding the time since the exam began. */
async function ageLikeBeforeTheUpdate(service, runId, total) {
  await service.store.update((s) => {
    for (const entry of s.runs.find((r) => r.id === runId).entries) delete entry.spentMs;
    for (const attempt of s.attempts) if (attempt.runId === runId) attempt.elapsed_ms = total;
  });
}

test('a written exam submitted before the update reads its question times as unknown, and the stored record is left alone', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2', 'q3']);
  const runId = await takeExam(service, time, 3);
  await ageLikeBeforeTheUpdate(service, runId, 60 * SEC);
  const seen = await shown(service, runId);
  assert.deepEqual(Object.values(seen), [undefined, undefined, undefined], 'no question carries a time');
  // The coach and the other domains read the attempts through the same projection.
  const scoped = await service.runtime.invoke('study.v1', 'state.read', { fields: ['attempts'], shared: true });
  assert.deepEqual(scoped.attempts.filter((a) => a.runId === runId).map((a) => a.elapsed_ms), [undefined, undefined, undefined]);
  assert.deepEqual(Object.values(await elapsedByRun(service, runId)), [60 * SEC, 60 * SEC, 60 * SEC], 'storage is not rewritten');
});

test('a written exam taken now keeps its question times, including one answered without leaving the first question', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2', 'q3']);
  const three = await takeExam(service, time, 3);
  assert.deepEqual(Object.values(await shown(service, three)).sort(), [20 * SEC, 20 * SEC, 20 * SEC]);
  // One question answered and submitted without moving: nothing was left, only the question on screen has a time.
  const solo = await takeExam(service, time, 1, 30);
  assert.deepEqual(Object.values(await shown(service, solo)), [30 * SEC]);
  // Two questions where only the first was answered and the learner moved on without answering the second.
  const run = await service.call('review.start', { mode: 'exam', count: 2, fresh: true });
  time.tick(15 * SEC);
  await pick(service, run);
  await service.call('review.move', { runId: run.id, direction: 1 });
  time.tick(5 * SEC);
  await service.call('exam.submit', { runId: run.id });
  assert.deepEqual(Object.values(await shown(service, run.id)), [15 * SEC]);
});

test('an exam open while the app updated keeps the time of the question on screen', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2']);
  let run = await service.call('review.start', { mode: 'exam', count: 2, fresh: true });
  time.tick(10 * SEC);
  await pick(service, run);
  run = await service.call('review.move', { runId: run.id, direction: 1 });
  time.tick(25 * SEC);
  await pick(service, run);
  // The app is updated here: the first question was left before it, so it has no stay on record.
  await service.store.update((s) => { for (const entry of s.runs.find((r) => r.id === run.id).entries) delete entry.spentMs; });
  await service.call('exam.submit', { runId: run.id });
  const seen = await shown(service, run.id);
  assert.deepEqual(Object.values(seen).filter((x) => x !== undefined), [25 * SEC], 'the question on screen keeps its own time; the one left earlier has none');
});

test('a practice round keeps the time of its answer', async (t) => {
  const time = clock(t);
  const service = await library(t, ['q1', 'q2']);
  const run = await service.call('review.start', { deckId: 'd', mode: 'quiz', fresh: true });
  time.tick(8 * SEC);
  await service.call('review.answer', { runId: run.id, cardId: run.card.id, selected: ['a'] });
  assert.equal((await shown(service, run.id))[run.card.id], 8 * SEC);
});
