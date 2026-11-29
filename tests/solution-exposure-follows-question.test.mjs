import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { cardExposureStatus, followExposedQuestions } from '../lib/solution-exposure.js';

/* An answer-exposure receipt (lib/solution-exposure.js) marks ITS question wherever the question goes — a merge, a split, a draft
   published into a deck, a repair or an edit published over its deck — and never another question that only shares the card id
   (#1849: ids such as q1 repeat across decks). Each case answers the moved question and an unrelated deck's same-id question through
   the practice flow and reads what the stored answer says. */

const at = '2026-11-20T09:00:00.000Z';
const quiz = (id, topic = `T-${id}`) => ({ id, kind: 'quiz', topic, objective: 'Recall', prompt: `${id}: which is right?`, hint: 'H', explanation: 'E',
  misconception: '', citations: [], options: [{ id: 'a', text: 'yes', correct: true, explanation: 'x' }, { id: 'b', text: 'no', correct: false, explanation: 'y' }] });
const deck = (id, cards, runId) => ({ id, title: `Deck ${id}`, course: 'C', cards, ...(runId ? { editorial: { generation: { runId } } } : {}) });
const receipt = (fields) => ({ id: `exp-${fields.cardIds.join('-')}`, at, source: 'request-trace', action: 'reveal', ...fields });

async function library(t, seed) {
  const root = await mkdtemp(join(tmpdir(), 'exposure-follows-'));
  const service = new StudyService(join(root, 'library'));
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((s) => { seed(s); });
  return { service, root };
}

/** The publication check marks these source-less fixture questions ungradable; that mark is not what these tests are about. */
const gradable = (service) => service.store.update((s) => { for (const item of s.decks) for (const card of item.cards) delete card.publicationUngrable; });

/** Answer one question right through the practice flow; what its stored answer says about seeing the answer first. */
async function answeredStatus(service, deckId, cardId) {
  const run = await service.call('review.start', { mode: 'path', fresh: true, scope: [{ deckId, cardId }] });
  assert.equal(run.card.id, cardId);
  await service.call('review.answer', { runId: run.id, cardId, selected: ['a'] });
  const attempt = (await service.store.read()).attempts.filter((item) => item.deckId === deckId && item.quiz_id === cardId).at(-1);
  return attempt.assistance?.unseenStatus === 'exposed' && attempt.assistance?.used === true ? 'exposed' : 'unseen';
}

test('deck.merge: the merged question stays exposed, another deck\'s same-id question stays unseen, and the receipt is saved', async (t) => {
  const { service, root } = await library(t, (s) => {
    s.decks.push(deck('A', [quiz('q1')], 'JA'), deck('B', [quiz('b1')], 'JB'), deck('X', [quiz('q1')], 'JX'));
    s.learner = { solutionExposures: [receipt({ jobId: 'JA', draftId: 'A', deckId: 'A', cardIds: ['q1'] })] };
  });
  await service.call('deck.merge', { sourceIds: ['A'], targetId: 'B' });
  // Saved, not only changed in memory: a second service on the same library reads it.
  const reopened = new StudyService(join(root, 'library'));
  t.after(() => reopened.dispose());
  const saved = (await reopened.call('export')).learner.solutionExposures;
  assert.ok(saved.some((item) => item.deckId === 'B' && item.cardIds.includes('q1')), `no receipt follows q1 into B: ${JSON.stringify(saved)}`);
  assert.equal(await answeredStatus(service, 'B', 'q1'), 'exposed');
  assert.equal(await answeredStatus(service, 'X', 'q1'), 'unseen');
});

test('deck.split: the split-off question stays exposed, the one left behind too, and another deck\'s same-id question stays unseen', async (t) => {
  const { service } = await library(t, (s) => {
    s.decks.push(deck('S', [quiz('q2', 'moved'), quiz('s3', 'stay')], 'JS'), deck('X', [quiz('q2'), quiz('s3')], 'JX'));
    s.learner = { solutionExposures: [receipt({ jobId: 'JS', draftId: 'S', deckId: 'S', cardIds: ['q2', 's3'] })] };
  });
  const split = await service.call('deck.split', { id: 'S', title: 'N', topics: ['moved'] });
  assert.equal(await answeredStatus(service, split.targetId, 'q2'), 'exposed');
  assert.equal(await answeredStatus(service, 'S', 's3'), 'exposed');
  assert.equal(await answeredStatus(service, 'X', 'q2'), 'unseen');
  assert.equal(await answeredStatus(service, 'X', 's3'), 'unseen');
});

test('a draft published into an existing deck: its question stays exposed there, another deck\'s same-id question stays unseen', async (t) => {
  const { service } = await library(t, (s) => {
    s.decks.push(deck('T', [quiz('t1')], 'J1'), deck('X', [quiz('q5')], 'JX'));
    s.drafts.push({ ...deck('D', [quiz('q5')], 'J2'), draftVersion: 1 });
    // Seen while the draft was a draft: the receipt names the job and the draft, not yet a deck.
    s.learner = { solutionExposures: [receipt({ jobId: 'J2', draftId: 'D', cardIds: ['q5'] })] };
  });
  await service.call('draft.publish.quick', { id: 'D', mergeTargetId: 'T' });
  await gradable(service);
  assert.ok((await service.call('export')).decks.find((item) => item.id === 'T').cards.some((card) => card.id === 'q5'));
  assert.equal(await answeredStatus(service, 'T', 'q5'), 'exposed');
  assert.equal(await answeredStatus(service, 'X', 'q5'), 'unseen');
});

test('a repair draft published into its deck: the repaired question stays exposed, another deck\'s same-id question stays unseen', async (t) => {
  const { service } = await library(t, (s) => {
    s.decks.push(deck('L', [quiz('l1')], 'JL'), deck('X', [quiz('q9')], 'JX'));
    s.drafts.push({ id: 'R', title: 'Deck L', course: 'C', cards: [quiz('q9')], draftVersion: 1, editorial: { repairOfDeckId: 'L', generation: { runId: 'JR' } } });
    s.learner = { solutionExposures: [receipt({ jobId: 'JR', draftId: 'R', cardIds: ['q9'] })] };
  });
  await service.call('draft.publish.quick', { id: 'R' });
  await gradable(service);
  assert.equal(await answeredStatus(service, 'L', 'q9'), 'exposed');
  assert.equal(await answeredStatus(service, 'X', 'q9'), 'unseen');
});

test('an edit draft published over its deck: the edited question stays exposed, another deck\'s same-id question stays unseen', async (t) => {
  const { service } = await library(t, (s) => {
    s.decks.push(deck('E', [quiz('e1')], 'JE'), deck('X', [quiz('e1')], 'JX'));
  });
  const draft = await service.call('deck.edit', { id: 'E' });
  await service.store.update((s) => { s.learner = { solutionExposures: [receipt({ jobId: 'J-edit', draftId: draft.id, cardIds: ['e1'] })] }; });
  await service.call('draft.publish.quick', { id: draft.id });
  await gradable(service);
  assert.equal(await answeredStatus(service, 'E', 'e1'), 'exposed');
  assert.equal(await answeredStatus(service, 'X', 'e1'), 'unseen');
});

test('questions moved out and back, again and again, do not grow the receipt list', () => {
  const state = { learner: { solutionExposures: [receipt({ deckId: 'P', draftId: 'P', cardIds: ['q1', 'q2'] }), { id: 'exp-batch', at, source: 'request-trace', action: 'export', jobId: 'JP', draftId: 'P', cardIds: [], unmapped: true }] } };
  const P = { id: 'P', editorial: { generation: { runId: 'JP' } } }, Q = { id: 'Q' };
  const move = (from, to) => followExposedQuestions(state, { cardIds: ['q1', 'q2'], from, toDeckId: to.id });
  assert.equal(move(P, Q), 2, 'the first move adds one receipt for each receipt that marks the questions (the direct one and the batch)');
  const once = state.learner.solutionExposures.length;
  assert.equal(move(Q, P), 0, 'coming back to the deck whose own receipts still mark them adds nothing');
  assert.equal(move(P, Q), 0, 'and going out again is the move already recorded');
  assert.equal(move(Q, P), 0);
  assert.equal(state.learner.solutionExposures.length, once);
  for (const deckId of ['P', 'Q']) assert.equal(cardExposureStatus(state.learner.solutionExposures, { cardId: 'q1', deckId, draftId: deckId }).exposed, true, `q1 reads exposed in ${deckId}`);
  assert.equal(cardExposureStatus(state.learner.solutionExposures, { cardId: 'q1', deckId: 'Z', draftId: 'Z' }).unseenStatus, 'unseen', 'the q1 of another deck stays unseen');
});
