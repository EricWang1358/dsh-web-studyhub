import test from 'node:test';
import assert from 'node:assert/strict';
import { cardStemText } from '../lib/cloze-text.js';
import { wrongDetail } from '../lib/wrong-detail.js';
import { blogGenerationInput } from '../lib/blog-generation.js';

const legacyNoCloze = {
  id: 'c-legacy',
  kind: 'cloze',
  topic: 'Networking',
  objective: 'Explain TCP handshake',
  prompt: 'TCP uses {{b1}} and {{b2}}.',
  answer: 'SYN / ACK',
  explanation: 'SYN initiates and ACK acknowledges.',
  misconception: 'FIN is used to close.',
};

const legacyEmptyClozeText = {
  id: 'c-empty-cloze',
  kind: 'cloze',
  topic: 'Networking',
  objective: 'Identify first segment',
  cloze: { text: '   ', answers: [{ id: 'b1', value: 'SYN' }] },
  prompt: 'Start with {{b1}}.',
  answer: 'SYN',
  explanation: 'Client sends SYN first.',
  misconception: 'Client does not send ACK first.',
};

const modernCloze = {
  id: 'c-modern',
  kind: 'cloze',
  topic: 'Networking',
  prompt: 'Background context',
  cloze: { text: 'Handshake sends {{b1}} then {{b2}}.', answers: [{ id: 'b1', value: 'SYN' }, { id: 'b2', value: 'SYN-ACK' }] },
};

test('older cloze card with missing cloze masks by default and preserves markers when maskBlanks is false', () => {
  assert.equal(cardStemText(legacyNoCloze), 'TCP uses ＿＿ and ＿＿.');
  assert.equal(cardStemText(legacyNoCloze, { maskBlanks: true }), 'TCP uses ＿＿ and ＿＿.');
  assert.equal(cardStemText(legacyNoCloze, { maskBlanks: false }), 'TCP uses {{b1}} and {{b2}}.');
});

test('older cloze card with empty or whitespace cloze.text falls back to prompt and honors maskBlanks', () => {
  assert.equal(cardStemText(legacyEmptyClozeText), 'Start with ＿＿.');
  assert.equal(cardStemText(legacyEmptyClozeText, { maskBlanks: true }), 'Start with ＿＿.');
  assert.equal(cardStemText(legacyEmptyClozeText, { maskBlanks: false }), 'Start with {{b1}}.');
});

test('modern cloze card with nonempty cloze.text supports both maskBlanks: true and maskBlanks: false', () => {
  assert.equal(cardStemText(modernCloze), 'Handshake sends ＿＿ then ＿＿.');
  assert.equal(cardStemText(modernCloze, { maskBlanks: true }), 'Handshake sends ＿＿ then ＿＿.');
  assert.equal(cardStemText(modernCloze, { maskBlanks: false }), 'Handshake sends {{b1}} then {{b2}}.');
});

test('non-cloze cards keep {{literal}} braces unmasked under both maskBlanks values', () => {
  const quiz = { kind: 'quiz', prompt: 'What does {{name}} render in Mustache?' };
  const flashcard = { kind: 'flashcard', prompt: 'Explain {{value}} binding.' };
  for (const card of [quiz, flashcard]) {
    assert.equal(cardStemText(card), card.prompt);
    assert.equal(cardStemText(card, { maskBlanks: true }), card.prompt);
    assert.equal(cardStemText(card, { maskBlanks: false }), card.prompt);
  }
});

test('null, undefined, and non-string prompt edge cases safely return empty string', () => {
  for (const card of [
    null,
    undefined,
    { kind: 'cloze', prompt: null },
    { kind: 'cloze', prompt: undefined },
    { kind: 'cloze', prompt: 42 },
    { kind: 'cloze', cloze: { text: '  ' }, prompt: { text: '{{b1}}' } },
    { kind: 'flashcard', prompt: null },
  ]) {
    assert.equal(cardStemText(card), '');
    assert.equal(cardStemText(card, { maskBlanks: false }), '');
  }
});

test('downstream callers using { maskBlanks: false } preserve {{b1}} markers on older cloze cards', () => {
  const state = {
    decks: [{ id: 'd1', title: 'TCP', cards: [legacyNoCloze, legacyEmptyClozeText] }],
    attempts: [],
    runs: [],
    oralRuns: [],
  };

  const detailMissingCloze = wrongDetail(state, { deckId: 'd1', cardId: legacyNoCloze.id });
  assert.equal(detailMissingCloze.prompt, 'TCP uses {{b1}} and {{b2}}.');

  const detailEmptyCloze = wrongDetail(state, { deckId: 'd1', cardId: legacyEmptyClozeText.id });
  assert.equal(detailEmptyCloze.prompt, 'Start with {{b1}}.');

  const blogItems = blogGenerationInput(
    state,
    { cards: [{ deckId: 'd1', cardId: legacyNoCloze.id }, { deckId: 'd1', cardId: legacyEmptyClozeText.id }] },
    'en',
  );
  assert.equal(blogItems[0].question, 'TCP uses {{b1}} and {{b2}}.');
  assert.equal(blogItems[1].question, 'Start with {{b1}}.');
});
