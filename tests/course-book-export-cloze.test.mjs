/* The 复习全书 export prints a fill-in-the-blank question once, as the card shows it (#1834, #1496 item 7): the sentence of `cloze.text`, with the
   background above it when the card has one; never `prompt` stored a second time or left over from before an edit. A question without its blanks
   falls back to `card.answer`, and a code question keeps its list. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { exportBook as runExport } from '../lib/course-book-export.js';
import { bookHtml } from '../ui/book/book-html.js';
import { exportBook as makeBook } from './helpers/course-book-export-book.mjs';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const SENTENCE = '二分查找要求序列{{order}}。';
const OLD_SENTENCE = '二分查找要求序列{{order}}才能比较。';
const count = (text, part) => text.split(part).length - 1;

/** The book of the fixtures with the given cards under the first point; `cards` maps a card id to the card. */
function exported(cards, { questions = 'all', answerKey = true } = {}) {
  const book = makeBook();
  book.nodes[0].children[0].questions = Object.keys(cards).map((cardId) => ({ deckId: 'd', cardId }));
  return runExport(book, { cardOf: (deckId, cardId) => (deckId === 'd' ? cards[cardId] ?? null : null), answerKey, questions });
}
/* Written outside the app and pasted in: no citations are asked of it. */
const cloze = (id, extra) => ({ id, kind: 'cloze', topic: '二分查找', objective: '说出前提', hint: '想想有序', explanation: '要折半。', misconception: '以为无序也行。',
  importedFromJson: true, citations: [], cloze: { text: SENTENCE, answers: [{ id: 'order', value: '有序' }] }, ...extra });
const lineOf = (text, number) => text.split('\n').find((line) => line.includes(`**${number}**`)) ?? '';

test('a generated cloze question (prompt is the sentence a second time) is printed once, in a list of questions and in a linked line', () => {
  const card = cloze('c1', { prompt: SENTENCE, answer: '有序' });
  const all = exported({ c1: card });
  assert.equal(count(all.text, '二分查找要求序列＿＿'), 1, 'the sentence once under 本节的题');
  const linked = exported({ c1: card }, { questions: 'linked' });
  assert.equal(count(linked.text, '二分查找要求序列＿＿'), 0, 'linked prints only what the text links: nothing here');
  assert.match(lineOf(all.text, 'H2-Q1'), /^- \*\*H2-Q1\*\* 二分查找要求序列＿＿。$/);
});

test('a cloze question whose prompt is a stale wording of the sentence (before an edit) prints only the new sentence', () => {
  const card = cloze('c1', { prompt: OLD_SENTENCE, answer: 'STALE' });
  const done = exported({ c1: card });
  assert.equal(count(done.text, '才能比较'), 0, 'the old wording is not printed');
  assert.match(lineOf(done.text, 'H2-Q1'), /^- \*\*H2-Q1\*\* 二分查找要求序列＿＿。$/);
});

test('edit a cloze through card.update, then export again: the book shows the new sentence and the new answer, once', async (t) => {
  const service = new StudyService(await privateRoot(t, 'book-export-cloze-'));
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'Search', cards: [cloze('c1', { prompt: OLD_SENTENCE, answer: '有序' })] }); });
  const read = async () => {
    const state = await service.store.read();
    const cards = Object.fromEntries(state.decks[0].cards.map((card) => [card.id, card]));
    return exported(cards);
  };
  assert.equal(count((await read()).text, '二分查找要求序列＿＿'), 1);
  await service.call('card.update', { deckId: 'd', cardId: 'c1', reason: 'reword',
    patch: { cloze: { text: '折半查找要求序列{{order}}。', answers: [{ id: 'order', value: '单调' }] } } });
  const after = (await read()).text;
  assert.equal(count(after, '折半查找要求序列＿＿'), 1, 'the new sentence once');
  assert.equal(count(after, '二分查找'), 0, 'the old sentence is gone');
  assert.match(after, /\*\*H2-Q1\*\* 答案：单调$/m, 'the answer key has the new answer');
});

test('a cloze question keeps its separate background above the sentence, and does not print one that gives the answer away', () => {
  const asked = exported({ c1: cloze('c1', { prompt: '回忆查找算法。' }) });
  assert.match(lineOf(asked.text, 'H2-Q1'), /^- \*\*H2-Q1\*\* 回忆查找算法。 二分查找要求序列＿＿。$/);
  const leaking = exported({ c1: cloze('c1', { prompt: '提示：序列必须有序。' }) });
  assert.match(lineOf(leaking.text, 'H2-Q1'), /^- \*\*H2-Q1\*\* 二分查找要求序列＿＿。$/, 'a background that names the answer is not printed');
});

test('a card of another kind with a stray cloze field prints its own prompt', () => {
  const done = exported({ c1: { id: 'c1', kind: 'open', prompt: 'Explain binary search.', answer: 'Halve the range.', cloze: { text: SENTENCE, answers: [] } } });
  assert.match(lineOf(done.text, 'H2-Q1'), /^- \*\*H2-Q1\*\* Explain binary search\.$/);
});

test('a cloze question without cloze.text prints its prompt', () => {
  const done = exported({ c1: { id: 'c1', kind: 'cloze', prompt: 'Fallback stem', cloze: { text: '', answers: [] }, answer: 'Fallback answer' } });
  assert.match(lineOf(done.text, 'H2-Q1'), /^- \*\*H2-Q1\*\* Fallback stem$/);
});

test('the answer key falls back to card.answer when there are no blank answers, or no option is marked right', () => {
  const done = exported({
    c1: { id: 'c1', kind: 'cloze', prompt: 'Fallback stem', cloze: { text: '', answers: [] }, answer: 'Fallback answer' },
    c2: { id: 'c2', kind: 'cloze', prompt: SENTENCE, cloze: { text: SENTENCE, answers: [{ id: 'order', value: '  ' }] }, answer: '有序' },
    c3: { id: 'c3', kind: 'quiz', prompt: 'Which?', options: [{ id: 'a', text: 'One' }, { id: 'b', text: 'Two' }], answer: 'Two' },
  });
  assert.match(done.text, /\*\*H2-Q1\*\* 答案：Fallback answer$/m);
  assert.match(done.text, /\*\*H2-Q2\*\* 答案：有序$/m);
  assert.match(done.text, /\*\*H2-Q3\*\* 答案：Two$/m);
});

test('the answer key lists the current blanks of a cloze with several, ignoring a stale card.answer', () => {
  const done = exported({ c1: cloze('c1', { prompt: SENTENCE, answer: 'STALE', cloze: { text: '由 {{b1}} 创建并 {{b2}} 快照。', answers: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: '恢复' }] } }) });
  assert.match(done.text, /\*\*H2-Q1\*\* 答案：Originator；恢复$/m);
  assert.doesNotMatch(done.text, /STALE/);
});

test('code cloze questions stay inside their list: one list holds both questions and the code sits in its item', () => {
  const code = (id, body) => ({ id, kind: 'cloze', prompt: '填入缺的一行。', cloze: { text: `\`\`\`python\n${body}\n    {{b1}}\n\`\`\``, answers: [{ id: 'b1', value: 'break' }] } });
  const done = exported({ c1: code('c1', 'while True:'), c2: code('c2', 'for x in xs:') }, { answerKey: false });
  const html = bookHtml(done.text, { language: 'zh' });
  const from = html.indexOf('本节的题'), part = html.slice(from, from + html.slice(from).search(/<h[1-6]/));
  assert.equal(count(part, '<ul>'), 1, 'one list of questions');
  assert.equal(count(part, '<pre>'), 2, 'both code blocks are drawn');
  assert.equal(part.replace(/<li>[\s\S]*?<\/li>/g, '').includes('<pre>'), false, 'no code block sits outside a list item');
  assert.match(done.text, /while True:\n\s*＿＿/, 'the code keeps its line breaks');
});
