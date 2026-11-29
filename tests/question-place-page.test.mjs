// The practice heading names where a question came from (QuestionPlace). When the source rides in the heading, the page badge is not drawn (QuestionParts),
// so the heading itself must carry the page: 第 N 页 / 张 / 节 in the line and in the hover.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';

const { QuestionPlace, setUiLanguage } = await loadUi(`
  export { default as QuestionPlace } from './ui/review/QuestionPlace.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const source = { id: 's1', title: 'Lecture 3' };
const run = (cardSource) => ({ id: 'r1', index: 0, total: 2, card: { id: 'q1', kind: 'quiz' }, cardSource });
const render = (props) => renderToStaticMarkup(React.createElement(QuestionPlace, { data: {}, onOpenSource: () => {}, ...props }));
const text = (html) => html.replace(/<[^>]+>/g, '');

test('the heading source shows the page the question comes from, with the unit of its material', () => {
  setUiLanguage('zh');
  const page = text(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place: null, source }));
  assert.match(page, /第 12 页/, 'a question with a page and no chapter place shows the page');
  assert.match(text(render({ run: run({ sourceId: 's1', page: 12, unit: 'slide' }), place: null, source })), /第 12 张/);
  assert.match(text(render({ run: run({ sourceId: 's1', page: 3, unit: 'part' }), place: null, source })), /第 3 节/);
  const withChapter = text(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place: { document: { key: 'd', title: 'Lecture 3' }, chapter: { key: 'c', title: 'Locks' } }, source }));
  assert.match(withChapter, /Locks/);
  assert.match(withChapter, /第 12 页/, 'and with a chapter place too');
  setUiLanguage('en');
  try {
    assert.match(text(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place: null, source })), /Page 12/);
  } finally { setUiLanguage('zh'); }
});

test('without the heading source or without a page the line is unchanged', () => {
  setUiLanguage('zh');
  const place = { document: { key: 'd', title: 'Lecture 3' }, chapter: null };
  assert.doesNotMatch(text(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place })), /第 12 页/, 'no heading source: the page badge draws it, not the heading');
  assert.doesNotMatch(text(render({ run: run({ sourceId: 's1' }), place: null, source })), /第 .* 页/, 'no page: nothing to add');
});

test('a page-level source title that already carries the page does not say it twice', () => {
  setUiLanguage('zh');
  // The line, then the hover (打开出处：…): each names the page once.
  const parts = (html) => text(html).split('打开出处：');
  const derived = { id: 's1', title: 'Lecture 3 · p.12' };
  const [line, hover] = parts(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place: null, source: derived }));
  assert.equal(line.trim(), '出处 · Lecture 3 · p.12');
  assert.equal(hover, 'Lecture 3 · p.12');
  const [zhLine] = parts(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place: null, source: { id: 's1', title: 'Lecture 3 · 第 12 页' } }));
  assert.equal(zhLine.trim(), '出处 · Lecture 3 · 第 12 页');
  // Another page than the title's, or a chapter line that does not show the title, still names the page.
  const [otherLine] = parts(render({ run: run({ sourceId: 's1', page: 13, unit: 'page' }), place: null, source: derived }));
  assert.match(otherLine, /p\.12 · 第 13 页/);
  const [chapterLine, chapterHover] = parts(render({ run: run({ sourceId: 's1', page: 12, unit: 'page' }), place: { document: { key: 'd', title: 'Lecture 3' }, chapter: { key: 'c', title: 'Locks' } }, source: derived }));
  assert.equal(chapterLine.trim(), '出处 · Locks · 第 12 页');
  assert.equal(chapterHover, 'Lecture 3 › Locks · 第 12 页');
});
