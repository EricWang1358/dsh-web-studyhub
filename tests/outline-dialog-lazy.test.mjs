import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup, renderToReadableStream } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { withStudy } from './helpers/study-services.mjs';

/* "AI 重新分段…" on a row of the 资料 page opens OutlineDialog through ui/document-preview/reader/outline-dialog-lazy.jsx, so the dialog, the 让 AI 帮你 flow
   and the reader's stylesheet are not in the workspace's first load (tests/workspace-closure-pages.test.mjs lists it under ON_DEMAND). Until the chunk is there
   the learner sees the same dialog, titled and closable, with the loading state; once it has arrived the dialog is the one it always was. */

const m = await loadUi(`
  export { default as OutlineDialog } from './ui/document-preview/reader/outline-dialog-lazy.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
const item = { key: 'd', title: 'Operating Systems notes', sourceIds: ['p1'], chapters: [] };
const element = () => withStudy(m.StudyServicesContext, React.createElement(m.OutlineDialog, { item, onClose() {} }));

test('before its chunk arrives the dialog is already titled and closable, and shows the loading state, not the flow', () => {
  const html = renderToStaticMarkup(element());
  assert.match(html, /<dialog[^>]*role="dialog"/);
  assert.match(html, /AI 重新分段：Operating Systems notes/);
  assert.match(html, />关闭</);
  assert.match(html, /role="status"|aria-busy/, 'the loading state is announced');
  assert.doesNotMatch(html, /原文、页码、引用和题目都不会改变/);
});

test('the loading dialog speaks English in an English interface', () => {
  m.setUiLanguage('en');
  try {
    const html = renderToStaticMarkup(element());
    assert.doesNotMatch(html.replace(/Operating Systems notes/g, ''), /[㐀-鿿]/);
  } finally { m.setUiLanguage('zh'); }
});

test('once the chunk has arrived the dialog is the one the 资料 page always opened', async () => {
  const stream = await renderToReadableStream(element());
  await stream.allReady;
  const html = await new Response(stream).text();
  assert.match(html, /AI 重新分段：Operating Systems notes/);
  assert.match(html, /原文、页码、引用和题目都不会改变/);
  assert.match(html, /让 AI 找出章节/);
});
