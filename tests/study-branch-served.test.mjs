import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';

/* A branch question (study.branch.open) is a round like every other: the learner gets it served with its options, in the order the round
   fixed, and the round it interrupted is still there to come back to (#1449 item 3). */

const quiz = (id) => ({ id, kind: 'quiz', topic: `T-${id}`, objective: 'Recall', prompt: `${id}?`, hint: 'H', explanation: 'E', misconception: '', citations: [],
  options: [{ id: 'a', text: 'yes', correct: true, explanation: 'x' }, { id: 'b', text: 'no', correct: false, explanation: 'y' }] });

async function library(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-branch-served-'));
  const service = new StudyService(join(root, 'library'));
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: [quiz('q1'), quiz('q2'), quiz('q3')] }); });
  const session = await service.call('study.session.start', { courseId: 'C', scope: [{ kind: 'deck', id: 'd' }],
    goal: { title: 'Goal', checkItems: [{ id: 'k1', title: 'One', targetCardIds: ['q1'] }] } });
  const run = await service.call('review.start', { mode: 'path', fresh: true, scope: [{ deckId: 'd', cardId: 'q1' }] });
  await service.call('study.session.update', { sessionId: session.id, focus: { kind: 'card', id: 'q1', deckId: 'd', runId: run.id } });
  const open = (cardId) => service.call('study.branch.open', { sessionId: session.id, targetDeckId: 'd', targetCardId: cardId, reason: 'prerequisite' });
  return { service, session, run, open };
}

test('a branch choice question is served with its options, like any round', async (t) => {
  const { service, open } = await library(t);
  const { branchRun } = await open('q2');
  const served = await service.call('review.get', { runId: branchRun.id });
  assert.equal(served.card.id, 'q2');
  assert.ok(Array.isArray(served.card.options), 'options reach the front end (they were undefined)');
  assert.deepEqual(served.card.options.map((o) => o.id).sort(), ['a', 'b']);
});

test('the practice page can reach the branch round and its choice question through the snapshot', async (t) => {
  const { service, open } = await library(t);
  const { branchRun } = await open('q2');
  const snapshot = await service.call('snapshot');
  assert.equal(snapshot.lastRun?.id, branchRun.id);
  const served = await service.call('review.get', { runId: snapshot.lastRun.id });
  assert.equal(served.card.options?.length, 2);
});

test('a branch question answered on its options is graded, never refused for lack of an answer', async (t) => {
  const { service, open } = await library(t);
  const { branchRun } = await open('q2');
  const answered = await service.call('review.answer', { runId: branchRun.id, cardId: 'q2', selected: ['a'] });
  assert.equal(answered.feedback.correct, true);
});

test('opening a branch keeps the ordinary round of the same deck open', async (t) => {
  const { service, run, open } = await library(t);
  const rid = (view) => view.runId ?? view.id;
  const ordinary = await service.call('review.start', { mode: 'path', scope: [{ deckId: 'd' }] });
  const { branchRun } = await open('q2');
  const stored = (await service.store.read()).runs;
  assert.equal(stored.find((r) => r.id === rid(ordinary))?.closedAt, undefined, 'the deck round is not closed by the branch');
  assert.notEqual(branchRun.id, run.id);
  const again = await service.call('review.start', { mode: 'path', scope: [{ deckId: 'd' }] });
  assert.equal(rid(again), rid(ordinary), 'taking the deck round up again resumes it, not the branch');
});

test('returning from a branch ends the branch round so it no longer stands in for the learner\'s last round', async (t) => {
  const { service, session, run, open } = await library(t);
  const { branchRun } = await open('q2');
  await service.call('review.answer', { runId: branchRun.id, cardId: 'q2', selected: ['a'] });
  const back = await service.call('study.branch.return', { sessionId: session.id });
  assert.equal(back.session.focus.runId, run.id);
  const stored = (await service.store.read()).runs.find((r) => r.id === branchRun.id);
  assert.ok(stored.closedAt, 'the finished branch round is closed');
  const snapshot = await service.call('snapshot');
  assert.equal(snapshot.lastRun?.id, run.id);
});
