import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveExcerptSelection } from '../lib/contexts/audio/live-excerpt-selection.js';
import { StudyService } from '../lib/service.js';

test('#1161 prepare marks expands short sentences with nearby text and merges shared context', () => {
  const rows = [
    { id: 1, en: 'opening '.repeat(20) },
    { id: 2, en: 'First confusion' },
    { id: 3, en: 'details '.repeat(20) },
    { id: 4, en: '' },
    { id: 5, en: 'Second confusion' },
    { id: 6, en: 'conclusion '.repeat(20) },
  ];
  assert.deepEqual(liveExcerptSelection(rows, new Set([5, 2])), [1, 2, 3, 5]);
  assert.deepEqual(liveExcerptSelection(rows, new Set([3])), [3]);
  assert.deepEqual(liveExcerptSelection(rows, new Set([123])), []);
});

test('#1161 post-class warmup uses at most five due or weak questions in that course without a model', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-class-warmup-'));
  const study = new StudyService(root);
  t.after(async () => {
    await study.dispose?.();
    await rm(root, { recursive: true, force: true });
  });
  const at = new Date(Date.now() - 60_000).toISOString();
  const cards = ['due-1', 'new', 'weak-1', 'due-2', 'weak-2', 'weak-3', 'weak-4', 'stale'].map((id) => ({
    id, kind: 'quiz', prompt: id, topic: 'Warmup',
    options: [{ id: 'yes', text: 'Yes', correct: true }, { id: 'no', text: 'No', correct: false }],
    ...(id.startsWith('due') ? { review: { due_at: at, stability: 4, reps: 2 } } : {}),
    ...(id === 'stale' ? { suspended: true, review: { due_at: at } } : {}),
  }));
  await study.store.update((state) => {
    state.decks.push({ id: 'in', title: 'In scope', course: 'Networks', cards },
      { id: 'out', title: 'Other course', course: 'Calculus', cards: [cards[0]] });
    for (const card of cards.filter((item) => item.id.startsWith('weak'))) {
      state.attempts.push({ quiz_id: card.id, deckId: 'in', timestamp: at, grade: 1 });
    }
  });
  const run = await study.call('review.start', { course: 'Networks', mode: 'path', classWarmup: true });
  const entries = (await study.store.read()).runs.find((item) => item.id === run.id).entries;
  assert.deepEqual(entries.map(({ deckId, card }) => [deckId, card.id]), [
    ['in', 'due-1'], ['in', 'due-2'], ['in', 'weak-1'], ['in', 'weak-2'], ['in', 'weak-3'],
  ]);
});
