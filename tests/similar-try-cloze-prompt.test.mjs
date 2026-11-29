/* 试一道同类题 (#1895, comment): the questions it finds and the origin it names are drawn like the wrong book draws them. A cloze question's stored sentence
   keeps its {{blank}} marks, so the list must show a blank, and the origin of a cloze must be its current sentence, not the prompt left over from before an edit. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadInteractiveUi } from './helpers/react-harness.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const uiExports = `
  export { default as SimilarTry, SimilarQuestionsList } from './ui/review/SimilarTry.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { capturePracticeFrame } from './ui/practice-context-stack.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`;
const mod = await loadUi(uiExports);
mod.setUiLanguage('zh');

const SENTENCE = '由 {{b1}} 保管历史，{{b2}} 恢复状态。';
const STALE = '旧题干：{{b1}} 保管历史。';
const h = React.createElement;
const noop = () => {};

test('the similar-question list draws a cloze question with blanks, not {{b2}}', () => {
  const html = renderToStaticMarkup(h(mod.SimilarQuestionsList, {
    originCard: { deckId: 'd', cardId: 'o', prompt: SENTENCE },
    items: [{ deckId: 'd', cardId: 'c1', topic: '模式', prompt: SENTENCE }, { deckId: 'd', cardId: 'c2', topic: '模式', prompt: '普通题干？' }],
    activeDeckId: 'd', activeCardId: 'o', onSelectItem: noop, onRestoreOriginal: noop, onClose: noop,
  }));
  assert.doesNotMatch(html, /\{\{|\}\}/, 'no raw blank mark reaches the page');
  assert.match(html, /由 ＿＿ 保管历史，＿＿ 恢复状态。/, 'the blanks are drawn');
  assert.match(html, /普通题干？/, 'an ordinary question is unchanged');
});

test('the origin line of a detour names the cloze as it reads now, with blanks, after its sentence was edited', () => {
  const origin = { id: 'c-orig', kind: 'cloze', topic: '模式', prompt: STALE, cloze: { text: SENTENCE, answers: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: '备忘录' }] } };
  const services = { call: async () => ({}), act: noop, busy: false, notify: noop, openModal: noop };
  const session = {
    run: { id: 'r2', index: 0, deckId: 'd', mode: 'quiz', card: { id: 'c-sim', kind: 'quiz', prompt: 'Sim?' }, similarFor: { deckId: 'd', cardId: 'c-orig' },
      feedback: { correct: false }, queueVersion: 0, revision: 0 },
    actions: { studyPrerequisites: noop, assistCard: async () => {} },
  };
  const html = renderToStaticMarkup(h(mod.StudyServicesContext.Provider, { value: services },
    h(mod.SimilarTry, { session, data: { assist: [], decks: [{ id: 'd', cards: [origin] }] }, model: { ready: true }, onModelSettings: noop })));
  assert.match(html, /原题：由 ＿＿ 保管历史，＿＿ 恢复状态。/, 'the current sentence, with blanks');
  assert.doesNotMatch(html, /\{\{|旧题干/, 'neither a raw mark nor the old wording');
});

test('the detour rerenders its captured origin sentence when the same card is edited', async () => {
  const interactive = await loadInteractiveUi(uiExports);
  const { SimilarTry, AppContext, capturePracticeFrame, StudyServicesContext, setUiLanguage } = interactive.exports;
  const element = interactive.React.createElement;
  setUiLanguage('zh');
  const originRun = { id: 'r1', deckId: 'd', index: 0, card: { id: 'q1', kind: 'cloze', topic: '模式', prompt: STALE, cloze: { text: '旧句子：{{b1}} 保存状态。' } } };
  const session = {
    run: { id: 'r2', deckId: 'another-deck', index: 0, mode: 'quiz', card: { id: 'q1' },
      similarFor: { deckId: 'd', cardId: 'q1' }, feedback: { correct: false } },
    actions: { studyPrerequisites: noop },
  };
  const data = { assist: [], decks: [{ id: 'd', title: 'Origin deck' }, { id: 'another-deck', title: 'Similar deck' }] };
  const renderDetour = (run) => element(StudyServicesContext.Provider, { value: { busy: false } },
    element(AppContext.Provider, { value: { learn: { practiceOrigin: capturePracticeFrame({ run, now: 1 }) } } },
      element(SimilarTry, { session, data, model: { ready: true } })));
  const mounted = interactive.mount(renderDetour(originRun));
  try {
    assert.match(mounted.text(), /原题：旧句子：＿＿ 保存状态。/);
    mounted.rerender(renderDetour({ ...originRun, card: { ...originRun.card, cloze: { text: SENTENCE } } }));
    assert.match(mounted.text(), /原题：由 ＿＿ 保管历史，＿＿ 恢复状态。/);
    assert.doesNotMatch(mounted.text(), /\{\{|旧题干|旧句子/);
  } finally {
    mounted.unmount();
  }
});

test('only the similar result with the active deck and card IDs is marked as current', () => {
  const html = renderToStaticMarkup(h(mod.SimilarQuestionsList, {
    items: [{ deckId: 'a', cardId: 'q1', prompt: 'Another deck' }, { deckId: 'b', cardId: 'q1', prompt: 'Active deck' }],
    activeDeckId: 'b', activeCardId: 'q1', onSelectItem: noop,
  }));
  const rows = html.split('</li>');
  assert.match(rows[0], /Another deck.*做这道题/);
  assert.doesNotMatch(rows[0], /当前题/);
  assert.match(rows[1], /Active deck.*当前题/);
  assert.doesNotMatch(rows[1], /做这道题/);
});
