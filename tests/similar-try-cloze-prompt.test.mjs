/* 试一道同类题 (#1895, comment): the questions it finds and the origin it names are drawn like the wrong book draws them. A cloze question's stored sentence
   keeps its {{blank}} marks, so the list must show a blank, and the origin of a cloze must be its current sentence, not the prompt left over from before an edit. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';

const mod = await loadUi(`
  export { default as SimilarTry, SimilarQuestionsList } from './ui/review/SimilarTry.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
mod.setUiLanguage('zh');

const SENTENCE = '由 {{b1}} 保管历史，{{b2}} 恢复状态。';
const STALE = '旧题干：{{b1}} 保管历史。';
const h = React.createElement;
const noop = () => {};

test('the similar-question list draws a cloze question with blanks, not {{b2}}', () => {
  const html = renderToStaticMarkup(h(mod.SimilarQuestionsList, {
    originCard: { deckId: 'd', cardId: 'o', prompt: SENTENCE },
    items: [{ deckId: 'd', cardId: 'c1', topic: '模式', prompt: SENTENCE }, { deckId: 'd', cardId: 'c2', topic: '模式', prompt: '普通题干？' }],
    activeCardId: 'o', onSelectItem: noop, onRestoreOriginal: noop, onClose: noop,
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
