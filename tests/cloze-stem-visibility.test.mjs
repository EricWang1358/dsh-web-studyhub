// A fill-in-the-blank card has two stem fields and the card draws cloze.text. A card written outside the app may keep the background of the
// question in `prompt`, and 修题 could save a new stem into `prompt` alone: the letter showed it and the card did not change.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { writeRewrite } from '../lib/coach.js';
import { clozeContext } from '../lib/cloze-text.js';
import { translateSource } from '../lib/translation-source.js';
import { patchContent } from '../lib/card-content.js';
import { publicCard } from '../lib/domain.js';
import { wrongDetail } from '../lib/wrong-detail.js';
import { assistInstruction } from '../lib/assist-content.js';
import { createAssistService } from '../lib/assist.js';
import { localizeAppMessage } from '../lib/application-messages.js';
import { inboxView } from '../lib/inbox.js';
import { StudyService } from '../lib/service.js';
import { maskedClozeTextOf, maskedPromptOf } from '../ui/review/lookback-recall.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { until } from './helpers/wait.mjs';

const SENTENCE = '客户端发送 {{a}} 报文。';
const BACKGROUND = '关于 TCP 三次握手，请填空。';
const NEW_STEM = '在 TCP 三次握手的第一步，客户端为了请求建立连接，会向服务器发送哪种报文？';
const NEW_SENTENCE = `${NEW_STEM}{{a}}`;
const REFUSED = /没有改到那句话/;

const cloze = (prompt = BACKGROUND, extra = {}) => ({
  id: 'c1', kind: 'cloze', topic: 'TCP', objective: '说出握手第一步', prompt, answer: 'SYN', hint: '想想同步', explanation: '第一步发送 SYN。',
  misconception: '以为先发 ACK。', cloze: { text: SENTENCE, answers: [{ id: 'a', value: 'SYN', accept: ['同步报文'] }] },
  // Written outside the app and pasted in: no citations are asked of it.
  importedFromJson: true, citations: [], ...extra,
});
/* Every card the app generates keeps one sentence twice (lib/generation.js bindSupportedAnswers). */
const generated = (extra = {}) => cloze(SENTENCE, extra);

test('the background of a cloze card is shown only when it is another text than the sentence', () => {
  assert.equal(clozeContext(cloze()), BACKGROUND);
  assert.equal(clozeContext(cloze(NEW_STEM)), NEW_STEM);
  for (const copy of [SENTENCE, ' 客户端发送 {{ a }} 报文 ', '客户端发送____报文。', '客户端发送＿＿报文', '客户端发送'])
    assert.equal(clozeContext(cloze(copy)), '', `a copy of the sentence: ${copy}`);
  // A text with blanks of its own is a wording of the sentence, possibly the one a fix replaced: never drawn beside the current one.
  assert.equal(clozeContext(cloze('旧题干：客户端先发 {{a}}。')), '');
  assert.equal(clozeContext(cloze('')), '');
  assert.equal(clozeContext({ kind: 'flashcard', prompt: BACKGROUND }), '');
  assert.equal(clozeContext(cloze(BACKGROUND, { cloze: { text: '', answers: [] } })), '');
});

test('a background that gives an answer away is not shown', () => {
  for (const leak of ['客户端先发送 SYN 报文。', '第一步发出的是 syn。', '提示：这些 SYNs 用于建立连接', '它也叫同步报文，请填空。', '答案是ＳＹＮ'])
    assert.equal(clozeContext(cloze(leak)), '', leak);
  // The whole sentence written out in `answer`, and the sentence with its blanks filled in.
  assert.equal(clozeContext(cloze('请记住：客户端发送连接请求。', { answer: '客户端发送连接请求' })), '');
  const ordered = { ...cloze(), prompt: '二分查找要求序列有序。', answer: '有序', cloze: { text: '二分查找要求序列{{order}}。', answers: [{ id: 'order', value: '有序' }] } };
  assert.equal(clozeContext(ordered), '');
  // A Latin answer is matched as a word: it is not found inside another word, nor a number inside a longer one.
  assert.equal(clozeContext(cloze('What does synchronisation mean here?')), 'What does synchronisation mean here?');
  const numbered = cloze('TCP 的第 10 步之前发生了什么？', { answer: '1', cloze: { text: '第 {{a}} 步', answers: [{ id: 'a', value: '1' }] } });
  assert.equal(clozeContext(numbered), 'TCP 的第 10 步之前发生了什么？');
});

/* Double braces are ordinary text in templates, initializer lists and TeX: only this card's own blank ids make a text a wording of the sentence. */
test('a background with double braces of its own is shown and survives an edit of the sentence', () => {
  for (const background of ['下面的 Vue 模板 `<p>{{ msg }}</p>` 渲染时，请填空。', '在 C++ 里写 `std::array<int,2> a{{1,2}};` 时，请填空。', '设 $f(x)=x^{{2}}$，请填空。']) {
    assert.equal(clozeContext(cloze(background)), background);
    assert.equal(patchContent(cloze(background), { cloze: { text: NEW_SENTENCE } }).prompt, undefined, background);
  }
});

test('an answer spelled a little differently still counts as given away', () => {
  const answering = (value, prompt) => clozeContext(cloze(prompt, { answer: value, cloze: { text: '它叫 {{a}}。', answers: [{ id: 'a', value }] } }));
  assert.equal(answering('three-way handshake', 'The three way handshake starts here.'), '');
  assert.equal(answering('$\\frac{1}{2}$', '提示：概率为 \\frac{1}{2}'), '');
  assert.equal(answering('\\(n^2\\)', '复杂度写作 $n^2$ 时'), '');
  // An answer that is itself punctuation keeps being looked for.
  assert.equal(answering('--', '运算符 -- 的作用是什么时'), '');
  assert.equal(answering('$', 'Shell 里取变量用 $ 时'), '');
});

test('the translation of the background is sent only when it gives no answer away either', () => {
  const translated = (prompt) => {
    const card = cloze();
    card.translation = { digest: translateSource(card).digest, prompt, clozeText: 'The client sends {{a}}.', blanks: [{ id: 'a', value: 'a synchronise packet' }] };
    return publicCard(card).cloze;
  };
  assert.equal(translated('About the first step of the handshake.').contextTranslation, 'About the first step of the handshake.');
  assert.equal(translated('The first step sends the SYN packet.').contextTranslation, undefined, 'the answer in the card\'s own words');
  assert.equal(translated('The first step sends a synchronise packet.').contextTranslation, undefined, 'the translated answer');
});

/* 陪学改题 writes both fields at once and what it writes is kept, so what the model is asked decides whether a background survives. */
test('the coach rewrite asks its model to keep a separate background, in both languages', async () => {
  for (const [language, keep, overwrite] of [['zh', /另外的背景说明时原样保留/, /同步为同一句/], ['en', /keep a prompt that is separate background as it is/, /sync prompt to the same sentence/]]) {
    let asked;
    await writeRewrite(async (_system, request) => { asked = JSON.parse(request); return '{"patch":{},"summary":"ok"}'; },
      { card: cloze(), deck: { title: 'TCP' }, tags: ['stem-vague'], evidence: [], learner: { levels: {} }, language });
    assert.equal(asked.card.prompt, BACKGROUND, 'the model sees the background it is asked to keep');
    assert.equal(asked.card.cloze.text, SENTENCE, 'the editable sentence keeps its marker in the cloze field');
    assert.match(asked.task, keep);
    assert.doesNotMatch(asked.task, overwrite);
  }
});

test('a new stem written into prompt alone is refused when the card would not show it', () => {
  // One sentence stored twice: its wording changes in cloze.text or not at all.
  assert.throws(() => patchContent(generated(), { prompt: NEW_STEM }), REFUSED);
  assert.throws(() => patchContent(generated(), { prompt: NEW_STEM, explanation: '补充了条件。' }), REFUSED, 'another visible change does not hide it');
  assert.throws(() => patchContent(generated(), { prompt: `${NEW_STEM}{{blank}}` }), REFUSED, 'a blank id the card does not have');
  assert.throws(() => patchContent(generated(), { prompt: NEW_STEM, cloze: { text: `${SENTENCE}\n` } }), REFUSED, 'the old sentence echoed with a line end is not a change');
  assert.throws(() => patchContent(cloze('客户端发送 SYN 报文。'), { prompt: NEW_STEM }), REFUSED, 'the sentence with its answers filled in is the same one stem');
  // A card with a background: a new background that would stay hidden is refused as well.
  assert.throws(() => patchContent(cloze(), { prompt: '客户端第一步发送 SYN，请填空。' }), REFUSED);
});

test('changes that the card shows, and edits that leave the stem alone, are kept', () => {
  assert.deepEqual(patchContent(cloze(), { prompt: NEW_STEM }), { prompt: NEW_STEM }, 'a new background is drawn above the sentence');
  const marked = patchContent(generated(), { prompt: NEW_SENTENCE });
  assert.equal(marked.cloze.text, NEW_SENTENCE);
  assert.deepEqual(marked.cloze.answers, generated().cloze.answers);
  assert.deepEqual(patchContent(generated(), { prompt: SENTENCE, explanation: '更清楚。' }), { prompt: SENTENCE, explanation: '更清楚。' }, 'an unchanged echo');
  assert.deepEqual(patchContent(generated(), { explanation: '更清楚。' }), { explanation: '更清楚。' });
  // A stale second copy may be brought back to the sentence on the card, although nothing on the card changes.
  assert.deepEqual(patchContent(cloze('旧题干 {{old}}'), { prompt: SENTENCE }).prompt, SENTENCE);
});

test('editing cloze.text keeps the two copies together and keeps a separate background', () => {
  const edited = patchContent(generated(), { cloze: { text: NEW_SENTENCE } });
  assert.equal(edited.prompt, NEW_SENTENCE, 'the stored copy follows, so the old wording cannot come back as a background');
  assert.equal(patchContent(generated(), { cloze: { text: NEW_SENTENCE }, prompt: SENTENCE }).prompt, NEW_SENTENCE, 'also when the old wording is echoed');
  assert.equal(patchContent(cloze('更早的题干 {{a}}'), { cloze: { text: NEW_SENTENCE } }).prompt, NEW_SENTENCE, 'a stale copy is healed');
  assert.equal(patchContent(cloze(), { cloze: { text: NEW_SENTENCE } }).prompt, undefined, 'a background stays as it was written');
  const both = patchContent(generated(), { cloze: { text: NEW_SENTENCE }, prompt: BACKGROUND });
  assert.equal(both.prompt, BACKGROUND, 'a caller that writes both keeps both');
});

test('an answer-only edit does not turn a filled-in copy of the sentence into a background', () => {
  const card = cloze('客户端发送 SYN 报文。', { answer: '第一步的报文名称' });
  const patch = patchContent(card, { cloze: { answers: [{ id: 'a', value: 'ACK' }] } });
  assert.equal(patch.prompt, SENTENCE);
  assert.equal(clozeContext({ ...card, ...patch }), '');
});

test('turning another question into a cloze keeps its own checks', async (t) => {
  const service = new StudyService(await privateRoot(t, 'cloze-convert-'));
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'TCP', cards: [{ ...cloze(NEW_STEM), id: 'f1', kind: 'flashcard', cloze: undefined }] }); });
  await assert.rejects(service.call('card.convert', { cardId: 'f1', kind: 'cloze', patch: { prompt: SENTENCE }, reason: 'x' }), /patch\.cloze/);
});

test('the card sent to the page carries the background and no answer', () => {
  const shown = publicCard(cloze());
  assert.equal(shown.cloze.context, BACKGROUND);
  assert.deepEqual(shown.cloze.blanks, [{ id: 'a' }]);
  assert.equal('answers' in shown.cloze, false);
  assert.equal('context' in publicCard(generated()).cloze, false);
  assert.equal('context' in publicCard(cloze('客户端先发送 SYN 报文。')).cloze, false);
});

test('the wrong-book row shows the same background as the practice card', () => {
  const state = (card) => ({ decks: [{ id: 'd', title: 'TCP', cards: [card] }], attempts: [], runs: [], sources: [] });
  assert.equal(wrongDetail(state(cloze()), { deckId: 'd', cardId: 'c1' }).cloze.context, BACKGROUND);
  assert.equal(wrongDetail(state(generated()), { deckId: 'd', cardId: 'c1' }).cloze.context, undefined);
});

test('the veiled look-back shows the background by the same rule', () => {
  const row = (card) => ({ card: publicCard(card) });
  assert.equal(maskedPromptOf(row(cloze())), BACKGROUND);
  assert.equal(maskedClozeTextOf(row(cloze())), '客户端发送 ＿＿ 报文。');
  assert.equal(maskedPromptOf(row(cloze('客户端先发送 SYN 报文。'))), '', 'the answer is not shown before it is asked for');
  assert.equal(maskedPromptOf(row(generated())), '');
  assert.equal(maskedClozeTextOf(row(generated())), '客户端发送 ＿＿ 报文。');
});

test('the card draws the background above the sentence', async () => {
  const { Cloze } = await loadUi("export { default as Cloze } from './ui/Cloze.jsx';");
  const html = (card) => renderToStaticMarkup(React.createElement(Cloze, { card: publicCard(card), values: {}, onChange() {}, onSubmit() {} }));
  const withBackground = html(cloze());
  assert.match(withBackground, /class="cloze-context"/);
  assert.ok(withBackground.indexOf(BACKGROUND) < withBackground.indexOf('class="cloze-text"'), 'read before the sentence');
  assert.doesNotMatch(html(generated()), /cloze-context/);
});

test('the repair instruction says which field the card shows', () => {
  assert.match(assistInstruction('improve', false), /cloze\.text/);
});

test('the refusal has an English wording', () => {
  let message = '';
  try { patchContent(generated(), { prompt: NEW_STEM }); } catch (error) { message = error.message; }
  const english = localizeAppMessage(message, 'en');
  assert.notEqual(english, message);
  assert.match(english, /cloze\.text/);
});

/* 修题 from the practice page, with a model that first writes only `prompt` (what happened to the learners who reported it). */
async function repair(t, replies) {
  const root = await privateRoot(t, 'cloze-repair-');
  const asked = [];
  const service = new StudyService(root, { complete: async (system, payload) => { asked.push(payload); return JSON.stringify(replies[Math.min(asked.length, replies.length) - 1]); } });
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'TCP', cards: [generated()] }); });
  const run = await service.call('review.start', { mode: 'path', scope: [{ deckId: 'd', cardId: 'c1' }], fresh: true });
  const assist = createAssistService();
  await assist.startAssist({ sessions: { get: () => undefined }, get: () => undefined }, {
    root, service, sessionId: 's', mode: 'improve', ref: { deckId: 'd', cardId: 'c1' }, runId: run.id, text: `题干不全，请补成：${NEW_STEM}`,
    helpChoices: [], card: generated(), deckTitle: 'TCP', language: 'zh',
  });
  await until(() => assist.assistView(root).tasks.every((task) => task.status !== 'running'), 'the repair to end');
  const state = await service.store.read();
  return { asked, task: assist.assistView(root).tasks.at(-1), card: state.decks[0].cards[0], shown: (await service.call('review.get', { runId: run.id })).card, letters: inboxView(state).items };
}

test('a repair that only rewrote prompt is sent back once with the reason, and the card then changes', async (t) => {
  const result = await repair(t, [{ patch: { prompt: NEW_STEM }, reason: '补全了题干' }, { patch: { cloze: { text: NEW_SENTENCE } }, reason: '补全了题干' }]);
  assert.equal(result.asked.length, 2);
  assert.match(result.asked[1], REFUSED);
  assert.equal(result.task.status, 'done', result.task.message);
  assert.equal(result.shown.cloze.text, NEW_SENTENCE, 'the question on screen is the new one');
  assert.equal(result.card.prompt, NEW_SENTENCE);
  assert.equal(result.letters.length, 1);
});

test('when the second reply is still invisible nothing is saved, no letter says it was, and the task says why', async (t) => {
  const result = await repair(t, [{ patch: { prompt: NEW_STEM }, reason: '补全了题干' }]);
  assert.equal(result.asked.length, 2);
  assert.equal(result.task.status, 'failed');
  assert.match(result.task.message, REFUSED);
  assert.equal(result.card.prompt, SENTENCE);
  assert.equal(result.card.revisions, undefined);
  assert.equal(result.shown.cloze.text, SENTENCE);
  assert.deepEqual(result.letters, []);
});
