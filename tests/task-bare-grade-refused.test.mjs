import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';

/* #1449 item 2: a hands-on task in a round is passed by the main chat's check (card.grade) or reported as it is (自报，未验收); a bare self-grade
   (grade: 3) would write an unverified claim as a verified result, so it is refused. A task in a flashcard round stays an ordinary flashcard. */

const task = { id: 't1', kind: 'task', topic: 'Search', objective: 'Write binary search', prompt: 'Write a binary search.', answer: 'See the reference.', hint: 'H',
  explanation: 'E', misconception: 'M', citations: [], marks: 2, rubric: '1. Empty array (1); 2. Absent key (1)',
  rubricCriteria: [{ id: 'c1', label: 'Empty array', marks: 1, descriptor: 'Handles empty input.' }, { id: 'c2', label: 'Absent key', marks: 1, descriptor: 'Returns -1.' }] };

async function library(t) {
  const root = await mkdtemp(join(tmpdir(), 'task-bare-grade-'));
  const service = new StudyService(join(root, 'library'));
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: [structuredClone(task)] }); });
  return service;
}
const attemptsOf = async (service) => (await service.store.read()).attempts;

test('a bare grade on a task in a round is refused: nothing is recorded as passed', async (t) => {
  const service = await library(t);
  const run = await service.call('review.start', { mode: 'path', fresh: true, scope: [{ deckId: 'd', cardId: 't1' }] });
  await service.call('review.reveal', { runId: run.id, cardId: 't1' });
  await assert.rejects(() => service.call('review.answer', { runId: run.id, cardId: 't1', grade: 3 }), /self-report|check/i);
  assert.equal((await attemptsOf(service)).length, 0, 'no attempt was written');
  const still = await service.call('review.get', { runId: run.id });
  assert.equal(still.feedback ?? null, null, 'the question is still open');
});

test('a task in a round is still answered by a self-report, which is recorded as unverified', async (t) => {
  const service = await library(t);
  const run = await service.call('review.start', { mode: 'path', fresh: true, scope: [{ deckId: 'd', cardId: 't1' }] });
  const reported = await service.call('review.answer', { runId: run.id, cardId: 't1', selfReport: true });
  assert.equal(reported.feedback.selfReported, true);
  assert.equal(reported.feedback.unverified, true);
  assert.equal(reported.feedback.correct, false);
});

test('a task in a flashcard round is an ordinary flashcard: revealed, then graded by the learner', async (t) => {
  const service = await library(t);
  const run = await service.call('review.start', { deckId: 'd', mode: 'flashcard' });
  await service.call('review.reveal', { runId: run.id, cardId: 't1' });
  const graded = await service.call('review.answer', { runId: run.id, cardId: 't1', grade: 3 });
  assert.equal(graded.feedback.grade, 3);
});
