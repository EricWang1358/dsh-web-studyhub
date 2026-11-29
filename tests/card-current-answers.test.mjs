/* The current answer of a question, for every module that echoes it (#1895): a cloze by its blanks, a choice question by the options marked correct,
   and nothing for a kind that has neither (a stray `cloze` or `options` field on it is not read). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cardCurrentAnswers, cardStemWithContext, choiceOptions, clozeBlanks } from '../lib/cloze-text.js';

test('cardCurrentAnswers: a cloze gives its blank values, a choice question its right options, anything else nothing', () => {
  assert.deepEqual(cardCurrentAnswers({ kind: 'cloze', answer: 'STALE', cloze: { text: '{{a}} {{b}}', answers: [{ id: 'a', value: ' SYN ' }, { id: 'b', value: '' }, { id: 'c', value: 'ACK' }] } }), ['SYN', 'ACK']);
  const options = [{ id: 'a', text: 'Wrong', correct: false }, { id: 'b', text: 'Live right', correct: true }, { id: 'c', text: 'Also', correct: true }];
  for (const kind of ['quiz', 'multi', 'truefalse']) assert.deepEqual(cardCurrentAnswers({ kind, answer: 'STALE', options }), ['Live right', 'Also'], kind);
  assert.deepEqual(cardCurrentAnswers({ kind: 'open', answer: 'x', options, cloze: { text: 't', answers: [{ id: 'a', value: 'v' }] } }), [], 'stray fields on another kind');
  assert.deepEqual(cardCurrentAnswers({ kind: 'cloze', answer: 'x', cloze: { text: 't', answers: [] } }), [], 'no fallback to card.answer');
  assert.deepEqual(cardCurrentAnswers(null), []);
});

test('choiceOptions: the options of a choice question only; clozeBlanks: id, value and accepted wordings of each blank', () => {
  assert.equal(choiceOptions({ kind: 'open', options: [{ id: 'a', text: 'x' }] }).length, 0);
  assert.equal(choiceOptions({ kind: 'quiz', options: [{ id: 'a', text: 'x' }, null] }).length, 1);
  assert.deepEqual(clozeBlanks({ kind: 'cloze', cloze: { answers: [{ id: 'a', value: 'SYN', accept: ['syn', ' ', 5, 'SYN'] }, { id: 'b', value: ' ' }] } }), [{ id: 'a', value: 'SYN', accept: ['syn'] }]);
  assert.deepEqual(clozeBlanks({ kind: 'quiz', cloze: { answers: [{ id: 'a', value: 'v' }] } }), []);
});

test('cardStemWithContext: the background of a cloze (when it is not the sentence over again), then the sentence with blanks', () => {
  const cloze = { text: 'The {{a}} restores state.', answers: [{ id: 'a', value: 'Originator' }] };
  assert.equal(cardStemWithContext({ kind: 'cloze', prompt: 'Design patterns, memento.', cloze }), 'Design patterns, memento.\nThe ＿＿ restores state.');
  assert.equal(cardStemWithContext({ kind: 'cloze', prompt: 'The {{a}} restores state.', cloze }), 'The ＿＿ restores state.');
  assert.equal(cardStemWithContext({ kind: 'cloze', prompt: '', cloze }), 'The ＿＿ restores state.');
  assert.equal(cardStemWithContext({ kind: 'quiz', prompt: 'Who restores?' }), 'Who restores?');
});
