/* Two older shapes of a fill-in-the-blank card, read by the shared helpers of lib/cloze-text.js and so by every place that shows or asks the question:
   answers stored as plain strings (`answers: ['CPU']`), and a card with no `cloze` object at all whose prompt holds the {{b1}} marks. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cardClozeAnswerText, cardCurrentAnswers, cardStemText, cardStemWithContext, clozeBlanks, clozeContext, clozePrimaryAnswers, clozeSearchAnswers } from '../lib/cloze-text.js';
import { oralCardAnswer, oralCardPrompt } from '../lib/oral-exam.js';
import { buildRevealMessage } from '../lib/contexts/study/socratic-inline.js';
import { inboxView } from '../lib/inbox.js';
import { questionNote } from '../lib/contexts/notes/question-note.js';

const base = { id: 'c1', topic: 'T', objective: 'o', hint: 'h', explanation: 'It fetches and runs instructions.', misconception: 'm', citations: [] };
const textAnswers = { ...base, kind: 'cloze', prompt: '', answer: '', cloze: { text: 'The {{b1}} runs code.', answers: ['CPU'] } };
const noCloze = { ...base, kind: 'cloze', prompt: 'The {{b1}} runs code.', answer: 'CPU' };

test('a blank stored as a plain string is an answer in every shared helper', () => {
  assert.deepEqual(clozePrimaryAnswers(textAnswers), ['CPU']);
  assert.deepEqual(clozeBlanks(textAnswers).map(({ value, accept }) => [value, accept]), [['CPU', []]]);
  assert.deepEqual(cardCurrentAnswers(textAnswers), ['CPU']);
  assert.deepEqual(cardCurrentAnswers(textAnswers, { includeAccepted: true }), ['CPU']);
  assert.equal(cardClozeAnswerText(textAnswers), 'CPU');
  assert.deepEqual(clozeSearchAnswers(textAnswers), ['CPU']);
  const mixed = { ...textAnswers, cloze: { text: 'A {{b1}}, {{b2}} and {{b3}}.', answers: [{ id: 'b1', value: 'x', accept: ['ex'] }, ' y ', { id: 'b3', text: 'z' }, '  ', 7] } };
  assert.deepEqual(clozePrimaryAnswers(mixed), ['x', 'y', 'z']);
  assert.deepEqual(clozeBlanks(mixed).map(({ id, value, accept }) => [id, value, accept]), [['b1', 'x', ['ex']], [undefined, 'y', []], ['b3', 'z', []]]);
});

test('a background that gives away a blank stored as a plain string is not shown above the sentence', () => {
  const leaking = { ...textAnswers, prompt: 'Think of the CPU of a computer.' };
  assert.equal(clozeContext(leaking), '', 'the answer is in the background');
  assert.equal(clozeContext({ ...leaking, prompt: 'Think of a computer.' }), 'Think of a computer.');
});

test('with no answer field, the oral exam and the tutor take the blank stored as a string as the reference answer', () => {
  assert.equal(oralCardAnswer(textAnswers, 'en'), 'CPU');
  assert.match(buildRevealMessage(textAnswers, 'en'), /\*\*Reference answer\*\*: CPU/);
  assert.doesNotMatch(buildRevealMessage(textAnswers, 'en'), /Reference answer\*\*: It fetches/);
});

test('a cloze card with no cloze object shows its marks as blanks, like every other cloze card', () => {
  assert.equal(cardStemText(noCloze), 'The ＿＿ runs code.');
  assert.equal(oralCardPrompt(noCloze), 'The ＿＿ runs code.');
  assert.equal(cardStemText({ ...noCloze, prompt: 'Link {{ b1 }} to {{b2}}.' }), 'Link ＿＿ to ＿＿.');
  assert.equal(cardStemText({ ...noCloze, cloze: { text: '   ', answers: [] } }), 'The ＿＿ runs code.', 'an empty sentence falls back to the prompt, marks shown as blanks');
  assert.equal(cardStemWithContext(noCloze), 'The ＿＿ runs code.', 'what the tutor and the coach are told');
});

test('other kinds keep a double brace in their prompt as written', () => {
  const flash = { ...base, kind: 'flashcard', prompt: 'What does {{ name }} print in the template?', answer: 'x' };
  assert.equal(cardStemText(flash), flash.prompt);
  assert.equal(cardStemText({ ...base, kind: 'cloze', prompt: 'Plain stem', answer: 'x' }), 'Plain stem');
});

test('the inbox line and the note show the sentence of a card with no cloze object with blanks', () => {
  const state = { decks: [{ id: 'd', title: 'D', course: 'C', cards: [noCloze] }], inbox: [{ id: 'm', kind: 'variant', deckId: 'd', cardId: 'c1', at: '2026-11-01' }], notes: [], sources: [], runs: [], attempts: [] };
  assert.equal(inboxView(state).items[0].promptFull, 'The ＿＿ runs code.');
  const { markdown } = questionNote(state, [{ deckId: 'd', cardId: 'c1' }], 'N', 'en');
  assert.doesNotMatch(markdown, /\{\{b1\}\}/);
  assert.match(markdown, /The ＿＿ runs code\./);
});
