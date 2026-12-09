// Translating a question reads the card as it is now: a cloze card's sentence and blanks, a choice card's correct options. A pure cloze card
// (no prompt, no answer: only cloze.text) was refused by the reply check, and an edit of the blanks or of which option is right kept the old English (#1862).
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { translateSource, currentTranslation } from '../lib/translation-source.js';
import { normalizeTranslation } from '../lib/translation.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const pureCloze = () => ({
  id: 'c1', kind: 'cloze', topic: '设计模式', objective: '说出备忘录模式的角色', hint: '想想谁保存状态', explanation: '解释',
  misconception: '以为由 Caretaker 恢复。', citations: [], importedFromJson: true,
  cloze: { text: '由 {{b1}} 负责 {{b2}}。', answers: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: '恢复' }] },
});
const quiz = () => ({
  id: 'q1', kind: 'quiz', topic: '设计模式', objective: '谁恢复', prompt: '谁恢复？', answer: '旧答案', hint: '提示', explanation: '解释', misconception: '常见错误',
  citations: [], importedFromJson: true, options: [
    { id: 'a', text: 'Caretaker', correct: false, explanation: '管历史' },
    { id: 'b', text: 'Originator', correct: true, explanation: '建并恢复' },
    { id: 'c', text: 'Memento', correct: false, explanation: '只存状态' }],
});
// What a model that gives only the sentence and the blanks sends back, and one that repeats the stem and the answer as well.
const reply = { explanation: 'Why.', clozeText: 'The {{b1}} does {{b2}}.', blanks: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: 'restore' }] };
const everything = { prompt: 'The {{b1}} does {{b2}}.', answer: 'restore', ...reply };

async function library(t, cards, model) {
  const root = await privateRoot(t, 'translate-cloze-');
  const service = new StudyService(root, { completeLight: model });
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd1', title: '设计模式', cards }); });
  return service;
}
const translate = (service, cardId) => service.call('card.translate', { deckId: 'd1', cardId });

test('a pure cloze card is translated from its sentence and its blanks', () => {
  const { source } = translateSource(pureCloze());
  assert.equal(source.clozeText, '由 {{b1}} 负责 {{b2}}。');
  assert.equal(source.answer, 'Originator / 恢复', 'the answer is the blanks, not an empty text');
  assert.notEqual(source.prompt, '', 'the model is given the sentence to translate');
});

test('a reply with the sentence and the blanks is enough for a cloze card, and the program fills the rest', () => {
  const out = normalizeTranslation(pureCloze(), reply);
  assert.equal(out.clozeText, reply.clozeText);
  assert.equal(out.answer, 'Originator / restore');
  assert.equal(out.prompt, reply.clozeText);
});

test('a reply that leaves out the English of another question is still refused', () => {
  assert.throws(() => normalizeTranslation(quiz(), { explanation: 'x', options: [] }), /题干/);
  assert.throws(() => normalizeTranslation({ ...quiz(), kind: 'flashcard' }, { prompt: 'x', explanation: 'x' }), /答案/);
  assert.throws(() => normalizeTranslation(pureCloze(), { ...reply, clozeText: 'The blank is missing.' }), /\{\{id\}\}/);
  assert.throws(() => normalizeTranslation(pureCloze(), { ...reply, blanks: [{ id: 'b1', value: 'Originator' }] }), /b2/);
});

test('card.translate works on a pure cloze card', async (t) => {
  const service = await library(t, [pureCloze()], async () => JSON.stringify(reply));
  const result = await translate(service, 'c1');
  assert.equal(result.cached, false);
  assert.deepEqual(result.translation.blanks, reply.blanks);
});

test('after card.update changes the blanks the English is made again from the new ones', async (t) => {
  const sent = [];
  // Written outside the app, a cloze card may keep nothing but its sentence; once it is edited the program asks for an answer too, and it is the old one.
  const service = await library(t, [{ ...pureCloze(), answer: '旧答案' }], async (system, payload) => { sent.push(JSON.parse(payload.split("\n\nYour previous")[0])); return JSON.stringify(everything); });
  await translate(service, 'c1');
  await service.call('card.update', { deckId: 'd1', cardId: 'c1', reason: 'reword', patch: {
    cloze: { text: '由 {{b1}} 负责 {{b2}}，不是别人。', answers: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: '还原' }] } } });
  const state = await service.store.read();
  assert.equal(currentTranslation(state.decks[0].cards[0]), null, 'the old English is not current any more');
  const again = await translate(service, 'c1');
  assert.equal(again.cached, false);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].prompt, '由 {{b1}} 负责 {{b2}}。');
  assert.equal(sent[1].clozeText, '由 {{b1}} 负责 {{b2}}，不是别人。');
  assert.equal(sent[1].answer, 'Originator / 还原');
  assert.deepEqual(sent[1].blanks, [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: '还原' }]);
});

test('an old prompt and answer that are left over from before an edit are not sent with the new sentence', async (t) => {
  const stale = { ...pureCloze(), prompt: '旧句子 {{b1}} 与 {{b2}}。', answer: '旧答案' };
  const sent = [];
  const service = await library(t, [stale], async (system, payload) => { sent.push(JSON.parse(payload.split("\n\nYour previous")[0])); return JSON.stringify(everything); });
  await translate(service, 'c1');
  assert.equal(sent[0].answer, 'Originator / 恢复');
  assert.doesNotMatch(sent[0].prompt, /旧句子/);
});

test('flipping which option is correct makes the English of the answer stale', async (t) => {
  const sent = [];
  const service = await library(t, [quiz()], async (system, payload) => {
    sent.push(JSON.parse(payload.split("\n\nYour previous")[0]));
    return JSON.stringify({ prompt: 'Who restores?', answer: 'x', explanation: 'Why.', options: ['a', 'b', 'c'].map((id) => ({ id, text: `Option ${id}`, explanation: `Why ${id}` })) });
  });
  await translate(service, 'q1');
  assert.equal(sent[0].answer, 'Originator', 'the answer is the correct option, not the old answer field');
  const options = quiz().options.map((option) => ({ ...option, correct: option.id === 'a' }));
  await service.call('card.update', { deckId: 'd1', cardId: 'q1', reason: 'the other one is right', patch: { options } });
  const again = await translate(service, 'q1');
  assert.equal(again.cached, false, 'the cached English told the learner the old answer');
  assert.equal(sent[1].answer, 'Caretaker');
});

test('what a kind does not have is not read from it, and an empty field falls back', () => {
  const flash = { id: 'f', kind: 'flashcard', prompt: '问题', answer: '答案', explanation: '解析', cloze: { text: '杂散 {{b1}}', answers: [{ id: 'b1', value: 'z' }] }, options: [{ id: 'a', text: 'o', correct: true }] };
  const { source } = translateSource(flash);
  assert.deepEqual([source.prompt, source.answer, source.clozeText, source.options], ['问题', '答案', undefined, undefined]);
  const noRight = translateSource({ ...quiz(), options: quiz().options.map((option) => ({ ...option, correct: false })) }).source;
  assert.equal(noRight.answer, '旧答案', 'a choice card with no correct option keeps its answer field');
  const emptyCloze = translateSource({ ...pureCloze(), prompt: '回退题干', answer: '回退答案', cloze: { text: '  ', answers: [] } }).source;
  assert.equal(emptyCloze.prompt, '回退题干');
  assert.equal(emptyCloze.answer, '回退答案');
});

test('stored translations keep their byte-for-byte digest for older cloze and choice shapes', () => {
  const oldCloze = { kind: 'cloze', cloze: { text: 'Use {{b1}} then {{b2}}.', answers: ['set', { id: 'b2', text: 'reset' }] } };
  const oldChoice = { kind: 'quiz', prompt: 'Which one?', answer: 'old', options: ['other', { id: 'b', text: 'right', correct: true }] };
  const olderCards = [
    [oldCloze, { lang: 'en', kind: 'cloze', prompt: 'Use {{b1}} then {{b2}}.', answer: 'set / reset', explanation: '',
      clozeText: 'Use {{b1}} then {{b2}}.', blanks: [{ id: '', value: '' }, { id: 'b2', value: '' }] }],
    [oldChoice, { lang: 'en', kind: 'quiz', prompt: 'Which one?', answer: 'right', explanation: '',
      options: [{ id: '', text: '', explanation: '' }, { id: 'b', text: 'right', explanation: '' }] }],
  ];
  for (const [card, fields] of olderCards) {
    const translation = { digest: JSON.stringify(fields), prompt: 'Cached', explanation: 'Keep the saved explanation.' };
    assert.equal(translateSource(card).digest, translation.digest);
    assert.equal(currentTranslation({ ...card, translation }), translation);
    assert.equal(currentTranslation({ ...card, explanation: 'Changed', translation }), null);
  }
});
