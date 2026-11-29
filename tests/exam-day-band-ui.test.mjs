/* global process */
/* #894: the review book shows exam-day bands without percentages. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: {
    contents: `
      export { setUiLanguage } from './ui/i18n.js';
      export { default as CrunchDay } from './ui/book/CrunchDay.jsx';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom'], loader: { '.css': 'text' }, logLevel: 'silent',
});
const uiModule = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, uiModule, uiModule.exports);
const { setUiLanguage, CrunchDay } = uiModule.exports;

const TODAY = '2026-11-10';
const ref = (cardId, rank) => ({ deckId: 'd', cardId, rank });
const point = (id, number, examDay) => ({ id, key: `bk:${id}`, code: id.toUpperCase(), number, title: `Point ${id}`, questions: 4, ...(examDay ? { examDay } : {}) });
/** Chapter 3 and chapter 7 slip, chapter 5 holds, chapter 2 is already weak, chapter 9 was never answered. */
const points = () => [
  point('a', '2.1', { band: 'weak' }),
  point('b', '3.1', { band: 'slip', atRisk: [ref('b1', 4), ref('b2', 1)] }),
  point('c', '3.2', { band: 'solid' }),
  point('d', '5.1', { band: 'solid' }),
  point('e', '7', { band: 'slip', atRisk: [ref('e1', 0), ref('e2', 3), ref('e3', 2)] }),
  point('f', '9.1'),
];
test('a crunch point row says its band in one word with a Tooltip; a never-answered point says nothing new; the row\'s numbers stay', () => {
  setUiLanguage('zh');
  const day = { date: TODAY, mode: 'learn', points: points().map(item => item.id), done: [], reason: { code: 'learn', count: 6, tested: 0, minutes: 60 } };
  const html = renderToStaticMarkup(React.createElement(CrunchDay, { course: 'SA', day, points: points(), onRead: () => {}, onPractice: () => {} }));
  const rowOf = id => html.split(`data-point="${id}"`)[1].split('</li>')[0];
  assert.match(rowOf('a'), /已经不稳/);
  assert.match(rowOf('b'), /到考试日会掉/);
  assert.match(rowOf('c'), /到考试日仍稳/);
  assert.doesNotMatch(rowOf('f'), /已经不稳|到考试日会掉|到考试日仍稳/);
  assert.match(rowOf('b'), /4 道题/, 'the row keeps its question count');
  assert.doesNotMatch(html, /title=/);
  assert.doesNotMatch(html, /\d+(\.\d+)?\s*%/);
  setUiLanguage('en');
  const english = renderToStaticMarkup(React.createElement(CrunchDay, { course: 'SA', day, points: points(), onRead: () => {}, onPractice: () => {} }));
  assert.match(english, /Slips by exam day/);
  assert.match(english, /Holds on exam day/);
  assert.match(english, /Already shaky/);
  setUiLanguage('zh');
});
test('Finder directs learners to exam-day bands in the review book', async () => {
  const { FEATURES } = await import('../ui/finder/entries.js');
  const entry = FEATURES.find(item => item.id === 'exam-day-band');
  assert.equal(entry.page, 'book');
  assert.match(entry.what, /考试日期还没到时/);
});
