/* Inline Socratic tutoring reads a question as it is now (#1853): the drawer's stem, the reference answer a learner is shown, what the tutor is sent, and
   whether a reply gave the answer away, for a cloze by its sentence and blanks and for a choice question by its right options, never by the
   `prompt` / `answer` it had before an edit. The list in an English reference answer is joined with an English semicolon. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const card = (id, extra) => ({ id, topic: 'Memento', objective: 'say who restores', hint: 'think', explanation: 'Because.', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [], ...extra });
const pureCloze = (id = 'c1', extra = {}) => card(id, { kind: 'cloze', prompt: '', answer: '', cloze: {
  text: 'The {{b1}} restores {{b2}}.', answers: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: 'snapshots', accept: ['saved checkpoints'] }] }, ...extra });
const quiz = (id = 'q1', extra = {}) => card(id, { kind: 'quiz', prompt: 'Who restores?', answer: 'Originator', options: [
  { id: 'a', text: 'Originator', correct: true }, { id: 'b', text: 'Caretaker', correct: false }, { id: 'c', text: 'Observer', correct: false }], ...extra });

async function setup(t, cards, complete = null) {
  const service = new StudyService(await privateRoot(t, 'socratic-current-'), complete ? { complete } : {});
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'Patterns', cards }); });
  return service;
}
const ref = (cardId) => ({ deckId: 'd', cardId });
const tutor = (reply) => {
  const calls = [];
  return { calls, complete: async (system, prompt) => { calls.push(JSON.parse(prompt)); return JSON.stringify(reply); } };
};
const revealed = async (service, cardId, language) => (await service.call('socratic.step', { ...ref(cardId), action: 'reveal', language })).state.turns.at(-1).text.split(String.fromCharCode(10))[0];

test('a cloze with no prompt: the drawer shows its sentence with blanks, and the reference answer lists the blanks in the interface language', async (t) => {
  const service = await setup(t, [pureCloze('c1'), pureCloze('c2')]);
  assert.equal((await service.call('socratic.get', { ...ref('c1'), language: 'en' })).prompt, 'The ＿＿ restores ＿＿.');
  assert.equal(await revealed(service, 'c1', 'en'), '**Reference answer**: Originator; snapshots (saved checkpoints)');
  assert.equal(await revealed(service, 'c2', 'zh'), '**参考答案**：Originator；snapshots (saved checkpoints)');
});

test('edit the cloze, then read again: the stem, the reference answer and the tutor payload are the new ones', async (t) => {
  const model = tutor({ reply: 'What do you see?', understood: false, help: 'none' });
  const service = await setup(t, [pureCloze('c1', { prompt: 'STALE_PROMPT {{b1}}', answer: 'STALE_ANS' })], model.complete);
  await service.call('card.update', { ...ref('c1'), reason: 'reword', patch: { cloze: { text: 'Updated {{b1}} text.', answers: [{ id: 'b1', value: 'NewVal', accept: ['New synonym'] }] } } });
  const view = await service.call('socratic.get', ref('c1'));
  assert.equal(view.prompt, 'Updated ＿＿ text.', 'the stem is the new sentence');
  assert.equal(await revealed(service, 'c1', 'en'), '**Reference answer**: NewVal (New synonym)');
  await service.call('socratic.step', { ...ref('c1'), text: 'I think it is about restoring' });
  assert.equal(model.calls[0].card.question, 'Updated ＿＿ text.');
  assert.equal(model.calls[0].card.referenceAnswer, 'NewVal (New synonym)');
});

test('edit the options of a choice question: the reference answer and the tutor payload follow the options marked right', async (t) => {
  const model = tutor({ reply: 'Why?', understood: false, help: 'none' });
  const service = await setup(t, [quiz('q1', { answer: 'STALE_QUIZ_ANS' })], model.complete);
  await service.call('card.update', { ...ref('q1'), reason: 'fix key', patch: { options: [
    { id: 'a', text: 'Originator', correct: false, explanation: 'no' }, { id: 'b', text: 'Caretaker holds it', correct: true, explanation: 'yes' }, { id: 'c', text: 'Observer', correct: false, explanation: 'no' }] } });
  assert.equal(await revealed(service, 'q1', 'en'), '**Reference answer**: Caretaker holds it');
  await service.call('socratic.step', { ...ref('q1'), text: 'maybe the one that keeps it' });
  assert.equal(model.calls[0].card.referenceAnswer, 'Caretaker holds it');
});

test('a question that is not a choice question does not send stray options to the tutor, and keeps its own answer', async (t) => {
  const model = tutor({ reply: 'Say more.', understood: false, help: 'none' });
  const service = await setup(t, [card('o1', { kind: 'open', prompt: 'Explain mementos.', answer: 'Snapshots of state.',
    options: [{ id: 'a', text: 'STRAY', correct: true }] })], model.complete);
  assert.equal(await revealed(service, 'o1', 'en'), '**Reference answer**: Snapshots of state.');
  await service.call('socratic.step', { ...ref('o1'), text: 'it keeps state' });
  assert.equal(model.calls[0].card.options, undefined, 'stray options are not sent');
  assert.equal(model.calls[0].card.referenceAnswer, 'Snapshots of state.');
});

test('a reply that quotes one blank, or a wording the blank accepts, counts as showing the answer', async (t) => {
  const accepted = tutor({ reply: 'It is the saved checkpoints, as you know.', understood: false, help: 'none' });
  const service = await setup(t, [pureCloze()], accepted.complete);
  assert.equal((await service.call('socratic.step', { ...ref('c1'), text: 'no idea at all' })).state.revealed, true, 'an accepted wording of one blank');
  const one = tutor({ reply: 'Look at the Originator class: it creates snapshots.', understood: false, help: 'none' });
  const service2 = await setup(t, [pureCloze()], one.complete);
  assert.equal((await service2.call('socratic.step', { ...ref('c1'), text: 'no idea at all' })).state.revealed, true, 'one blank on its own');
});

test('a cloze whose blank values are blank falls back to the card answer', async (t) => {
  const service = await setup(t, [pureCloze('c1', { answer: 'Fallback answer', cloze: { text: 'A {{b1}}.', answers: [{ id: 'b1', value: '   ' }] } })]);
  assert.equal(await revealed(service, 'c1', 'en'), '**Reference answer**: Fallback answer');
});

test('a cloze with a background line keeps it: the tutor is sent the background and then the sentence', async (t) => {
  const model = tutor({ reply: 'Go on.', understood: false, help: 'none' });
  const service = await setup(t, [pureCloze('c1', { prompt: 'Behavioural patterns, undo support.' })], model.complete);
  await service.call('socratic.step', { ...ref('c1'), text: 'it saves state' });
  assert.equal(model.calls[0].card.question, 'Behavioural patterns, undo support.\nThe ＿＿ restores ＿＿.');
});
