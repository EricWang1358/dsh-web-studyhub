/* 写笔记 / 存进笔记 from a question (#1826): the note is written from the question as it is now. A cloze by its sentence (blanks shown as blanks) and its
   current blank values, a choice question by the options marked right, never by the `prompt` / `answer` left from before an edit; and a cloze with no
   prompt and no citation is recognised as already in the note, so adding it again does not append another empty section. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { appendQuestionEntries, questionNote } from '../lib/contexts/notes/question-note.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const card = (id, extra) => ({ id, topic: 'Memento', objective: 'say who restores', hint: 'think', explanation: '', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [], ...extra });
const pureCloze = (id, extra = {}) => card(id, { kind: 'cloze', prompt: '', answer: '', explanation: 'Because.', cloze: {
  text: 'TCP uses {{b1}} and {{b2}}.', answers: [{ id: 'b1', value: 'SYN' }, { id: 'b2', value: 'ACK' }] }, ...extra });

async function setup(t, cards) {
  const service = new StudyService(await privateRoot(t, 'note-cloze-'));
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'Net', cards }); });
  return { service, state: () => service.store.read() };
}
const ref = (cardId) => ({ deckId: 'd', cardId });
const section = (markdown, heading, next) => markdown.slice(markdown.indexOf(`## ${heading}`), next ? markdown.indexOf(`## ${next}`) : undefined);

test('a cloze with no prompt and no answer field: the note has its sentence and its blank values', async (t) => {
  const { state } = await setup(t, [pureCloze('c1')]);
  const { markdown } = questionNote(await state(), [ref('c1')], 'Note', 'en');
  const core = section(markdown, 'Core concepts', 'Common misconceptions');
  assert.match(core, /\*\*Question:\*\*\n\nTCP uses ＿＿ and ＿＿\./);
  assert.match(core, /\*\*Answer:\*\*\n\nSYN; ACK/);
});

test('edit the cloze with card.update, then write the note: the new sentence and answers, not the old ones', async (t) => {
  const { service } = await setup(t, [pureCloze('c1', { prompt: 'STALE_PROMPT {{b1}}', answer: 'STALE_ANS' })]);
  await service.call('card.update', { ...ref('c1'), reason: 'reword', patch: { cloze: { text: 'Updated {{b1}} text.', answers: [{ id: 'b1', value: 'NewVal' }] } } });
  const note = await service.call('note.create', { title: 'Study note', cards: [ref('c1')], reuse: true, prefill: true, language: 'en' });
  const core = section(note.markdown, 'Core concepts', 'Common misconceptions');
  assert.match(core, /Updated ＿＿ text\./);
  assert.match(core, /NewVal/);
  assert.doesNotMatch(note.markdown, /STALE_/);
});

test('edit the options of a choice question, then write the note: the answer is the option marked right now', async (t) => {
  const { service } = await setup(t, [card('q1', { kind: 'quiz', prompt: 'Who restores?', answer: 'STALE_OPT', explanation: 'Because.', options: [
    { id: 'a', text: 'Originator', correct: true, explanation: 'x' }, { id: 'b', text: 'Caretaker', correct: false, explanation: 'x' }, { id: 'c', text: 'Observer', correct: false, explanation: 'x' }] })]);
  await service.call('card.update', { ...ref('q1'), reason: 'fix key', patch: { options: [
    { id: 'a', text: 'Originator', correct: false, explanation: 'no' }, { id: 'b', text: 'Caretaker holds it', correct: true, explanation: 'yes' }, { id: 'c', text: 'Observer', correct: false, explanation: 'no' }] } });
  const note = await service.call('note.create', { title: 'Study note', cards: [ref('q1')], reuse: true, prefill: true, language: 'en' });
  assert.match(section(note.markdown, 'Core concepts', 'Common misconceptions'), /Caretaker holds it/);
  assert.doesNotMatch(note.markdown, /STALE_OPT/);
});

test('a question that is not a choice question keeps its own answer, whatever stray options it carries', async (t) => {
  const { state } = await setup(t, [card('o1', { kind: 'open', prompt: 'Explain mementos.', answer: 'Snapshots of state.', options: [{ id: 'a', text: 'STRAY', correct: true }] })]);
  const { markdown } = questionNote(await state(), [ref('o1')], 'Note', 'en');
  assert.match(markdown, /Snapshots of state\./);
  assert.doesNotMatch(markdown, /STRAY/);
});

test('adding a cloze with no prompt and no citation twice appends it once, not an empty section each time', async (t) => {
  const { state } = await setup(t, [pureCloze('c1'), pureCloze('c2', { cloze: { text: 'UDP has no {{b1}}.', answers: [{ id: 'b1', value: 'handshake' }] } })]);
  const first = appendQuestionEntries(await state(), '# Daily\n\n## Core concepts\n\nEarlier.\n', [], [ref('c1')], 'en');
  const again = appendQuestionEntries(await state(), first.markdown, first.followupIds, [ref('c1')], 'en');
  assert.equal(again.markdown, first.markdown, 'the same question is not appended again');
  assert.equal((first.markdown.match(/\n---\n/g) || []).length, 1);
  const other = appendQuestionEntries(await state(), first.markdown, first.followupIds, [ref('c2')], 'en');
  assert.match(other.markdown, /UDP has no ＿＿\./, 'another question is still added');
});
