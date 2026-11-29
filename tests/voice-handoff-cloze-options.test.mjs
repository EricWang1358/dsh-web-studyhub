// The voice tutoring pack (语音带学包) tells the voice AI each question and its answer. A blank without an id printed "undefined:", an answer was
// overwritten by the options of a card that is not a choice question, and an empty cloze did not fall back to the card's own answer (#1874).
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { buildVoicePack } from '../lib/contexts/study/voice-handoff.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const base = (id, extra) => ({ id, topic: 'T', objective: `goal ${id}`, hint: '', explanation: 'Because.', misconception: '', citations: [], importedFromJson: true, ...extra });
const cards = () => [
  base('c1', { kind: 'cloze', prompt: 'Earth orbits {{b1}} in {{b2}} days.', answer: 'Sun, 365',
    cloze: { text: 'Earth orbits {{b1}} in {{b2}} days.', answers: [{ id: 'b1', value: 'Sun', accept: ['the Sun', 'Sol', 'Sun'] }, { value: '365' }, 'legacy text'] } }),
  base('c2', { kind: 'flashcard', prompt: 'Real prompt', answer: 'REAL_ANSWER', options: [{ id: 'a', text: 'STRAY_OPT', correct: true }] }),
  base('c3', { kind: 'cloze', prompt: 'Fallback stem', answer: 'FALLBACK_ANSWER', cloze: { text: '   ', answers: [{ id: 'b1', value: '  ' }] } }),
  base('c4', { kind: 'quiz', prompt: 'Which is right?', answer: 'old answer', options: [
    { id: 'a', text: 'Wrong one', correct: false, explanation: 'x' }, { id: 'b', text: 'Right one', correct: true, explanation: 'y' }, { id: 'c', text: 'Wrong two', explanation: 'z' }] }),
];

const pack = (deckCards, language = 'zh') => buildVoicePack({ settings: {}, attempts: [], sources: [], decks: [{ id: 'd1', title: 'D', cards: deckCards }] },
  { only: 'all', language, limit: 20 }, Date.parse('2026-11-29T00:00:00Z'));
const byId = (result) => Object.fromEntries(result.cards.map((card) => [card.cardId, card]));

test('a blank without an id is listed without "undefined:", and its other accepted answers are kept once', () => {
  const [c1] = pack(cards()).cards.filter((card) => card.cardId === 'c1');
  assert.doesNotMatch(c1.answer, /undefined/);
  assert.match(c1.answer, /b1: Sun/);
  assert.match(c1.answer, /365/);
  assert.match(c1.answer, /legacy text/, 'a text-only blank is also an answer');
  assert.match(c1.answer, /b1: Sun（也接受：the Sun、Sol）/, 'the repeat of Sun among its accepted spellings is dropped');
  assert.equal(c1.prompt, 'Earth orbits {{b1}} in {{b2}} days.', 'the blanks stay marked so each answer finds its place');
});

test('a card that is not a choice question keeps its own answer whatever options it carries', () => {
  assert.equal(byId(pack(cards())).c2.answer, 'REAL_ANSWER');
});

test('an empty cloze falls back to the sentence and the answer the card has', () => {
  const c3 = byId(pack(cards())).c3;
  assert.equal(c3.prompt, 'Fallback stem');
  assert.equal(c3.answer, 'FALLBACK_ANSWER');
});

test('a choice question answers with its correct options', () => {
  assert.equal(byId(pack(cards())).c4.answer, 'Right one');
});

test('the pack text shows the same questions and answers, in both languages', () => {
  for (const language of ['zh', 'en']) {
    const markdown = pack(cards(), language).markdown;
    assert.doesNotMatch(markdown, /undefined/);
    assert.match(markdown, /REAL_ANSWER/);
    assert.match(markdown, language === 'en' ? /\(also accepted: the Sun, Sol\)/ : /（也接受：the Sun、Sol）/, language);
    assert.doesNotMatch(markdown, /STRAY_OPT/);
  }
});

test('after card.update edits the cloze, the pack reads the new sentence and blanks', async (t) => {
  const service = new StudyService(await privateRoot(t, 'voice-cloze-'));
  t.after(() => service.dispose());
  const card = base('c1', { kind: 'cloze', prompt: '', answer: '旧答案', hint: 'h', misconception: 'm', cloze: { text: 'Old {{b1}} sentence.', answers: [{ id: 'b1', value: 'old' }] } });
  await service.store.update((state) => { state.decks.push({ id: 'd1', title: 'D', cards: [card] }); });
  await service.call('card.update', { deckId: 'd1', cardId: 'c1', reason: 'reword', patch: { cloze: { text: 'New {{b1}} sentence.', answers: [{ id: 'b1', value: 'fresh' }] } } });
  const [after] = (await service.call('study.voicePack', { deckId: 'd1', only: 'all' })).cards;
  assert.equal(after.prompt, 'New {{b1}} sentence.');
  assert.equal(after.answer, 'b1: fresh');
});
