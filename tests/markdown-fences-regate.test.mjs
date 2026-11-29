import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { assignHeadingIds, closeFences } from '../lib/course-book-links.js';
import { fenceMask, fenceOpening, closesFence, markdownHeadings } from '../lib/contexts/notes/markdown-fences.js';
import { relabelFootnotes } from '../lib/book-parked-text.js';
import { Worker } from 'node:worker_threads';
import { loadUi } from './helpers/ui-module.mjs';
import { assertCpuBudget } from './helpers/perf-gate.mjs';

/* #1038 re-gate: a line that is the book's own (a footnote definition, a link reference definition, a math block) is never the text of an underlined title;
   the lines over an underline are read once; a fence the book closes is closed the way the reader reads it, and the reader, the book's HTML and the
   footnote tools read fences with the same scanner. */

const rows = text => text.split('\n');
const titles = text => markdownHeadings(rows(text)).map(item => item.text);

test('a footnote definition, a link reference definition or a math block over --- is no heading', () => {
  const footnotes = 'Body [^1] [^2].\n\n[^1]: 「a」 · S\n[^2]: 「b」 · S\n---\nend';
  assert.deepEqual(titles(footnotes), []);
  assert.equal(assignHeadingIds(footnotes).text, footnotes, 'the 出处 list is left as it is');
  assert.deepEqual(titles('[x]: http://e.com\n---'), []);
  assert.deepEqual(titles('$$\na^2+b^2=c^2\n$$\n---'), []);
  assert.deepEqual(titles('$$ a^2 $$\n---'), []);
  assert.deepEqual(titles('$$\nx\ny\n---\n$$'), [], 'an underline inside a math block');
  assert.deepEqual(titles('$$\nx\n===\n$$\ntext\n---'), ['text'], 'text after the block is read again');
  assert.deepEqual(titles('Cost is $$5 today.\n---'), ['Cost is $$5 today.'], 'a $$ in the middle of a line opens no block');
  assert.deepEqual(titles('$$\nnever closed\n---'), ['$$ never closed'], 'a $$ line with no closing one is no block');
});

test('lines over an underline are read once, whichever underline: = or ---', () => {
  for (const underline of ['=', '---']) {
    const lines = ['- item', ...Array.from({ length: 20000 }, (_, at) => (at % 2 ? underline : 'x'))];
    const { value } = assertCpuBudget(() => markdownHeadings(lines), {
      maxMedianMs: 500,
      label: `find headings above ${underline} underlines`,
    });
    assert.deepEqual(value, []);
  }
});

test('an underline after an underline that belonged to a list item is no heading either', () => {
  assert.deepEqual(titles('- item\n===\nx\n==='), []);
});

test('fenceOpening and closesFence are the one rule of a fence', () => {
  assert.deepEqual(fenceOpening('````js'), { char: '`', length: 4 });
  assert.deepEqual(fenceOpening('  ~~~'), { char: '~', length: 3 });
  assert.equal(fenceOpening('``` a`b'), null);
  assert.equal(fenceOpening('text'), null);
  const open = { char: '`', length: 4 };
  assert.equal(closesFence('```', open), false);
  assert.equal(closesFence('````', open), true);
  assert.equal(closesFence('`````  ', open), true);
  assert.equal(closesFence('````js', open), false);
  assert.equal(closesFence('~~~~', open), false);
});

const ui = await loadUi(`
  export { default as Markdown } from './ui/Markdown.jsx';
  export { default as BookFile } from './ui/book/BookFile.jsx';
  export * from './ui/book/model.js';
  export { StudyServicesContext } from './ui/study-context.jsx';`);
const noop = () => {}, h = React.createElement;
const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };
const handlers = { gone: ui.goneSet([]), qaOpen: () => false, toggleQa: noop, source: noop, card: noop, practice: noop, create: noop, files: {}, choose: noop, busy: false };
const render = text => renderToStaticMarkup(h(ui.StudyServicesContext.Provider, { value: services }, h(ui.BookFile, { text, hid: 'h2', handlers })));
const headingsOutsideCode = html => [...html.replace(/<pre[\s\S]*?<\/pre>/g, '').matchAll(/<h\d[^>]*>(.*?)<\/h\d>/g)].map(match => match[1]);

test('a file the book closes with closeFences never swallows the text stitched after it, in the reader', () => {
  for (const open of ['```js\nx\n```js', '````\nx\n```', '~~~js\nx', '```\nx\n~~~', '````md\n```\ninner\n```']) {
    const stitched = `${closeFences(open)}\n\n## After`;
    assert.deepEqual(headingsOutsideCode(render(stitched)), ['After'], JSON.stringify(open));
    assert.deepEqual(fenceMask(rows(stitched)).slice(-1), [false], 'the scanner agrees');
  }
});

test('the reader closes a fence the way CommonMark does: a shorter or other fence line inside is code', () => {
  const html = render('````\n```\n## not a heading\n```\n````\n\n## Real');
  assert.deepEqual(headingsOutsideCode(html), ['Real']);
  assert.match(html, /## not a heading/);
});

test('the footnote tools do not relabel what a mixed fence holds', () => {
  const text = '~~~\n```\n[^1]\n~~~\nBody [^1].\n\n[^1]: note';
  const relabeled = relabelFootnotes(text, label => `x-${label}`);
  assert.match(relabeled, /~~~\n```\n\[\^1\]\n~~~/, 'the mark inside the fence stays');
  assert.match(relabeled, /Body \[\^x-1\]/);
});

/* The reader's block loop decides what a fence is in ONE place (fenceOpening): a line that starts with ``` but is no fence (its info string holds a backtick) is
   an ordinary paragraph line, and a render never stands still on it. A worker gives up after a time. */
async function renderWithin(text, ms = 30000) {
  const worker = new Worker(new URL('./helpers/render-markdown-worker.mjs', import.meta.url));
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`Markdown worker exited with code ${code} before replying`)));
      worker.once('message', ready => {
        if (ready !== 'ready') return reject(new Error('expected the Markdown worker to signal ready'));
        // Loading the UI bundle is setup. Time only the render that could loop forever.
        timer = setTimeout(() => reject(new Error(`the reader does not finish ${JSON.stringify(text)}`)), ms);
        worker.once('message', resolve);
        worker.postMessage(text);
      });
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

test('a line that starts with ``` and is no fence is a paragraph line, never an endless render', async () => {
  const cases = { inlineTriple: "Text\n```print('hi')```\nmore", alone: '```a`b```', afterPara: 'para\n```x`y\nmore', thenHeading: '``` a`b\n\n## After' };
  for (const [name, text] of Object.entries(cases)) {
    const html = await renderWithin(text);
    assert.match(html, /<p>/, name);
    assert.doesNotMatch(html, /<p><\/p>/, `${name}: no empty paragraph`);
  }
  assert.match(await renderWithin('``` a`b\n\n## After'), /<h\d[^>]*>After<\/h\d>/);
});

test('an ordinary fence still renders as code, and a ```js line inside a fence is code (CommonMark)', async () => {
  const html = await renderWithin('a\n\n```js\nx\n```js\nstill code\n```\n\nafter');
  assert.match(html, /<pre[^>]*><code>x\n```js\nstill code<\/code><\/pre>/);
  assert.match(html, /<p>after<\/p>/);
});
