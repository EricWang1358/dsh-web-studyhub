import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { seedLibrary } from '../scripts/qa/perf-seed.mjs';

test('a fixed seed balances an uneven card total across the requested decks', async t => {
  async function sample() {
    const root = await mkdtemp(join(tmpdir(), 'perf-seed-scale-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const result = await seedLibrary(root, { sources: 20, decks: 20, cards: 103, runs: 1, attempts: 35, courses: 2, seed: 19 });
    const library = await new Store(root).read();
    assert.equal(result.decks, 20);
    assert.equal(result.cards, 103);
    assert.equal(result.sources, 20);
    assert.equal(result.seed, 19);
    assert.deepEqual(library.decks.map(deck => deck.cards.length), [6, 6, 6, ...Array(17).fill(5)]);
    const byDeck = new Map(library.decks.map(deck => [deck.id, new Set(deck.cards.map(card => card.id))]));
    assert.equal(library.attempts.length, 35);
    assert.ok(library.attempts.every(attempt => byDeck.get(attempt.deckId)?.has(attempt.quiz_id)));
    return library.decks.map(deck => [deck.id, deck.course, deck.cards.map(card => card.prompt)]);
  }

  assert.deepEqual(await sample(), await sample());
});
