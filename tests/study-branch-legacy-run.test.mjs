import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';

/* A side question opened before #1910 was stored as a round with no key, no scope and no option order, and nothing ever closed it. Such a round is
   still in the library after the update: it must be served with its options, and it must not stand in for the ordinary round of its deck. */

const quiz = (id) => ({ id, kind: 'quiz', topic: `T-${id}`, objective: 'Recall', prompt: `${id}?`, hint: 'H', explanation: 'E', misconception: '', citations: [],
  options: [{ id: 'a', text: 'yes', correct: true, explanation: 'x' }, { id: 'b', text: 'no', correct: false, explanation: 'y' }] });

async function libraryWithStoredBranch(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-branch-legacy-'));
  const service = new StudyService(join(root, 'library'));
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: [quiz('q1'), quiz('q2'), quiz('q3')] }); });
  const session = await service.call('study.session.start', { courseId: 'C', scope: [{ kind: 'deck', id: 'd' }],
    goal: { title: 'Goal', checkItems: [{ id: 'k1', title: 'One', targetCardIds: ['q1'] }] } });
  const now = Date.now();
  await service.store.update((s) => {
    const card = s.decks[0].cards.find((c) => c.id === 'q2');
    // The shape lib/study-branch.js wrote before the update.
    s.runs.push({ id: 'stored-branch', mode: 'path', deckId: 'd',
      branchOf: { sessionId: session.id, parentRunId: null, parentCardId: 'q1', branchKind: 'prerequisite' },
      startedAt: now, index: 0,
      entries: [{ deckId: 'd', card: structuredClone(card), startedAt: now, feedback: null, revealed: false, selected: null }] });
  });
  return { service };
}

const runId = (view) => view.runId ?? view.id;

test('a side question stored before the update is served with its options', async (t) => {
  const { service } = await libraryWithStoredBranch(t);
  const served = await service.call('review.get', { runId: 'stored-branch' });
  assert.equal(served.card.id, 'q2');
  assert.deepEqual(served.card.options?.map((o) => o.id).sort(), ['a', 'b']);
  const again = await service.call('review.get', { runId: 'stored-branch' });
  assert.deepEqual(again.card.options.map((o) => o.id), served.card.options.map((o) => o.id), 'the order does not change between reads');
});

test('a side question stored before the update is not resumed as the ordinary round of its deck', async (t) => {
  const { service } = await libraryWithStoredBranch(t);
  const ordinary = await service.call('review.start', { mode: 'path', scope: [{ deckId: 'd' }] });
  assert.notEqual(runId(ordinary), 'stored-branch');
  const stored = (await service.store.read()).runs.find((r) => r.id === 'stored-branch');
  assert.equal(stored.closedAt, undefined, 'starting the deck round leaves the side question open');
});

test('a side question stored before the update is graded on its options', async (t) => {
  const { service } = await libraryWithStoredBranch(t);
  const answered = await service.call('review.answer', { runId: 'stored-branch', cardId: 'q2', selected: ['a'] });
  assert.equal(answered.feedback.correct, true);
});
