import test from 'node:test';
import assert from 'node:assert/strict';
import { checkScope, findCard, linkPrerequisite, prerequisiteView } from '../lib/prereq.js';

test('a stale or missing deck reference cannot select between same-ID cards or write a link to either', () => {
  const a = { id: 'shared' };
  const b = { id: 'shared' };
  const independent = { id: 'moved' };
  const deckA = { id: 'a', cards: [a] };
  const deckB = { id: 'b', cards: [b, independent] };
  const state = { decks: [deckA, deckB] };

  assert.deepEqual(findCard(state, { deckId: 'b', cardId: 'shared' }), { deck: deckB, card: b });
  assert.deepEqual(findCard(state, { deckId: 'old', cardId: 'moved' }), { deck: deckB, card: independent });
  assert.throws(() => findCard(state, { cardId: 'shared' }), /ambiguous/i);
  assert.throws(() => checkScope(state, [{ deckId: 'old', cardId: 'shared' }]), /ambiguous/i);
  assert.throws(() => linkPrerequisite(state, { deckId: 'old', cardId: 'shared' }, { deckId: 'b', cardId: 'moved' }), /ambiguous/i);
  assert.equal(a.requires, undefined);
  assert.equal(b.requires, undefined);
  assert.throws(() => findCard({ decks: [{ id: 'invalid', cards: [{}] }] }, {}), /not found/i);
});

test('prerequisites show the current cloze sentence and keep ordinary card stems', () => {
  const deck = { id: 'deck', title: 'Questions', cards: [
    { id: 'pure', kind: 'cloze', cloze: { text: 'Pure {{b1}} stem' } },
    { id: 'edited', kind: 'cloze', prompt: 'Old stem', cloze: { text: 'Current {{b2}} stem' } },
    { id: 'ordinary', kind: 'open', prompt: 'Ordinary stem', cloze: { text: 'Ignored stem' } },
  ] };
  const dependent = { requires: deck.cards.map(card => ({ deckId: deck.id, cardId: card.id })) };
  const view = prerequisiteView({ decks: [deck] }, deck.id, dependent, () => undefined);

  assert.deepEqual(view.map(({ prompt }) => prompt), ['Pure ＿＿ stem', 'Current ＿＿ stem', 'Ordinary stem']);
});
