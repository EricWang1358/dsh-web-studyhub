import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { wrongBook } from '../lib/insights.js';
import { StudyService } from '../lib/service.js';

const day = (date, hour = 9) => new Date(2026, 10, date, hour).toISOString();
const attempt = (deckId, quiz_id, date, grade, other = {}) => ({ deckId, quiz_id, timestamp: day(date), grade, ...other });
const deck = (id, cards) => ({ id, title: id, cards: cards.map((id) => ({ id, kind: 'quiz', topic: 'Review', prompt: id })) });

test('#1161 keeps weak, waiting, due, and independently rechecked evidence distinct', () => {
  const state = {
    decks: [deck('A', ['same', 'waiting', 'weak', 'verified']), deck('B', ['same'])],
    attempts: [
      attempt('A', 'same', 27, 1), attempt('A', 'same', 27, 4, { timestamp: day(27, 23) }),
      attempt('A', 'same', 28, 4, { assistance: { hintUsed: true } }),
      attempt('A', 'same', 29, 4, { retry: true }), attempt('A', 'same', 29, 4, { implicit: true }),
      attempt('A', 'waiting', 29, 1), attempt('A', 'waiting', 29, 4, { timestamp: day(29, 10) }),
      attempt('A', 'weak', 27, 1), attempt('A', 'weak', 28, 4, { implicit: true }),
      attempt('A', 'verified', 28, 1, { timestamp: day(28, 23) }), attempt('A', 'verified', 29, 4),
      attempt('B', 'same', 27, 1), attempt('B', 'same', 28, 4),
    ],
    sources: [], runs: [], settings: {},
  };
  const now = new Date(day(29, 15));
  const pending = wrongBook(state, { view: 'recheck' }, now);
  assert.deepEqual(pending.recheck, { total: 2, ready: 1 });
  assert.deepEqual(pending.items.map(({ deckId, cardId, recheck }) => [deckId, cardId, recheck]), [
    ['A', 'waiting', 'waiting'], ['A', 'same', 'ready'],
  ]);
  assert.deepEqual(wrongBook(state, {}, now).items.map((row) => row.cardId), ['weak']);
  assert.equal(wrongBook(state, { view: 'history' }, now).total, 4);

  state.attempts.push(attempt('A', 'same', 29, 4, { timestamp: day(29, 12) }));
  assert.deepEqual(wrongBook(state, { view: 'recheck' }, now).recheck, { total: 1, ready: 0 });
  assert.deepEqual(wrongBook(state, { view: 'recheck' }, new Date(day(30))).recheck, { total: 1, ready: 1 });
});

test('#1161 starts a full scoped recheck round without changing FSRS', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-recheck-'));
  const study = new StudyService(root);
  t.after(async () => {
    await study.dispose?.();
    await rm(root, { recursive: true, force: true });
  });
  const ids = Array.from({ length: 102 }, (_, i) => `q-${i}`);
  const scopeDeck = { ...deck('in-course', [...ids, 'today']), course: 'Networks' };
  const offCourse = { ...deck('other-course', [ids[0]]), course: 'Calculus' };
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(8, 0, 0, 0);
  const earlier = yesterday.toISOString();
  const later = new Date(+yesterday + 1000).toISOString();
  const recorded = (deckId, quiz_id, grade, timestamp) => ({ deckId, quiz_id, grade, timestamp });
  for (const source of [scopeDeck, offCourse]) for (const card of source.cards) {
    card.options = [{ id: 'yes', correct: true, text: 'Yes' }, { id: 'no', correct: false, text: 'No' }];
    card.review = { stability: 12, reps: 6 };
  }
  await study.store.update((state) => {
    state.decks.push(scopeDeck, offCourse);
    state.attempts.push(...ids.flatMap((id) => [
      recorded(scopeDeck.id, id, 1, earlier), recorded(scopeDeck.id, id, 4, later),
    ]), recorded(offCourse.id, ids[0], 1, earlier), recorded(offCourse.id, ids[0], 4, later),
    recorded(scopeDeck.id, 'today', 1, new Date().toISOString()), recorded(scopeDeck.id, 'today', 4, new Date().toISOString()));
  });
  const page = await study.call('wrongbook', { course: 'Networks', view: 'recheck' });
  assert.equal(page.items.length, 100);
  assert.deepEqual(page.recheck, { total: 103, ready: 102 });
  const before = (await study.store.read()).decks.map((d) => d.cards.map((card) => card.review));
  const run = await study.call('review.start', { course: 'Networks', mode: 'path', recheck: true });
  const state = await study.store.read();
  const entries = state.runs.find((row) => row.id === run.id).entries;
  assert.deepEqual(entries.map((entry) => [entry.deckId, entry.card.id]), ids.map((id) => [scopeDeck.id, id]));
  assert.deepEqual(state.decks.map((d) => d.cards.map((card) => card.review)), before);
});

test('#1161 a pass right after receiving help still waits for independent recall on a later day', () => {
  const state = {
    decks: [deck('A', ['q'])],
    attempts: [
      attempt('A', 'q', 27, 1),
      attempt('A', 'q', 28, 4, { assistance: { revealedBeforeAnswer: true } }),
      attempt('A', 'q', 28, 4, { timestamp: day(28, 10) }),
    ],
    sources: [], runs: [], settings: {},
  };
  assert.deepEqual(wrongBook(state, { view: 'recheck' }, new Date(day(28, 12))).recheck, { total: 1, ready: 0 });
  assert.deepEqual(wrongBook(state, { view: 'recheck' }, new Date(day(29))).recheck, { total: 1, ready: 1 });
  state.attempts.push(attempt('A', 'q', 29, 4));
  state.attempts.push(attempt('A', 'q', 30, 4, { assistance: { hintUsed: true } }));
  assert.deepEqual(wrongBook(state, { view: 'recheck' }, new Date(day(30, 12))).recheck, { total: 0, ready: 0 });
});
