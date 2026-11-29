import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';

/* 备考补习, the create page: what it says before a build about pages the build can read next to nothing from. Fakes only. */

const ui = await loadUi(`
  export { default as UnreadPages } from './ui/exam-prep/UnreadPages.jsx';
  export { setUiLanguage } from './ui/i18n.js';`);
const draw = (unread, onImport = () => {}) => renderToStaticMarkup(React.createElement(ui.UnreadPages, { unread, onImport }))
  .replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const slides = { title: '数字信号处理.pptx', slides: true, pages: [3, 4, 5, 6, 7, 8, 9, 10], total: 12 };
const scan = { title: '讲义.pdf', slides: false, pages: [1], total: 1 };

test('it names each material, how many of its pages are bare and which, what to do, and that starting is still allowed', () => {
  ui.setUiLanguage('zh');
  const text = draw([slides, scan]);
  assert.match(text, /考点清单列不出它们的内容/);
  // The same name as the table above it shows (displayTitle).
  assert.match(text, /数字信号处理：共 12 张，其中 8 张几乎没有文字（张号：3、4、5、6、7 等 8 处）/);
  assert.match(text, /讲义：共 1 页，其中 1 页几乎没有文字（页码：1）/);
  assert.match(text, /「PDF 解析」/);
  assert.match(text, /也可以直接开始/);
  assert.match(text, /打开添加资料/);
});

test('in English, with wording that fits one page as well as many', () => {
  ui.setUiLanguage('en');
  try {
    const text = draw([slides, scan]);
    assert.match(text, /slides with almost no text: 8 of 12 \(numbers: /);
    assert.match(text, /pages with almost no text: 1 of 1 \(numbers: 1\)/);
    assert.doesNotMatch(text.replace(/数字信号处理|讲义/g, ''), /[㐀-鿿]/);
  } finally { ui.setUiLanguage('zh'); }
});

test('nothing is drawn without unread pages, and no button where nothing can be imported', () => {
  assert.equal(draw([]), '');
  assert.equal(draw(undefined), '');
  assert.doesNotMatch(draw([scan], null), /打开添加资料/);
});
