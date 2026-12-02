import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { parseTree, walkTree } from '../scripts/qa/css-tools.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const h = React.createElement;
const noop = () => {};
const HAN = /[㐀-鿿]/;

const m = await loadUi(`
  export { default as Generate } from './ui/Generate.jsx';
  export * as jsonImport from './ui/JsonImport.jsx';
  export { partitionFiles } from './ui/components/FileDrop.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const baseGen = {
  kind: 'quiz',
  kinds: ['quiz'],
  count: 10,
  difficulty: 'mixed',
  language: '中文',
  focus: '',
  role: '',
  coverageLevel: 'standard',
  customCount: '',
  notation: 'auto',
};

const sampleSources = [
  { id: 's1', title: '索引笔记.md', text: '数据库索引加快查找。', courses: ['数据库'], usedBy: [], chars: 12 },
];

function renderGenerate({ sources = sampleSources, gen = baseGen, selectedSources = sources.length ? ['s1'] : [], lang = 'zh' } = {}) {
  m.setUiLanguage(lang);
  try {
    const data = {
      root: 'lib',
      decks: [],
      drafts: [],
      jobs: [],
      sources,
      courses: [{ id: 'db', name: '数据库', aliases: [], generationRules: [] }],
      modelReady: true,
      focus: { course: '数据库', courses: [{ name: '数据库' }] },
    };
    return renderToStaticMarkup(h(m.Generate, {
      data,
      running: false,
      openDraft: noop,
      setPage: noop,
      genSource: 'files',
      setGenSource: noop,
      gen,
      setGen: noop,
      selectedSources,
      setSelectedSources: noop,
      setModal: noop,
      openModelSettings: noop,
    }));
  } finally {
    m.setUiLanguage('zh');
  }
}

function renderJsonImport(lang = 'zh') {
  m.setUiLanguage(lang);
  try {
    return renderToStaticMarkup(h(m.jsonImport.default, {
      data: { focus: { courses: [] }, decks: [] },
      openDraft: noop,
    }));
  } finally {
    m.setUiLanguage('zh');
  }
}

const stripTags = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('#1972 JsonImport renders a single exact 2 MB file size limit in zh and en without contradicting 1.9 MB', () => {
  const limit = m.jsonImport.MAX_JSON_IMPORT_BYTES;
  assert.equal(limit, 2 * 1024 * 1024, 'JSON import limit is an exact 2 MiB constant shared by FileDrop and file reader');

  const zhHtml = renderJsonImport('zh');
  const zhHintMatch = zhHtml.match(/class="sh-drop__hint"[^>]*>([^<]+)</);
  assert.ok(zhHintMatch, 'zh FileDrop renders its hint line');
  assert.equal(zhHintMatch[1], 'JSON 或内容为 JSON 的 TXT · 最大 2 MB', `zh hint must show exact 2 MB once, got: ${zhHintMatch[1]}`);

  const enHtml = renderJsonImport('en');
  const enHintMatch = enHtml.match(/class="sh-drop__hint"[^>]*>([^<]+)</);
  assert.ok(enHintMatch, 'en FileDrop renders its hint line');
  assert.equal(enHintMatch[1], 'JSON, or TXT containing JSON · Up to 2 MB', `en hint must show exact 2 MB once, got: ${enHintMatch[1]}`);
  assert.doesNotMatch(stripTags(enHtml).replace(/JSON/g, ''), HAN, 'en JsonImport stays free of Han characters');

  const atLimit = { name: 'exact.json', size: limit, lastModified: 1, type: 'application/json' };
  const overLimit = { name: 'over.json', size: limit + 1, lastModified: 2, type: 'application/json' };
  const { accepted, rejected } = m.partitionFiles([atLimit, overLimit], { accept: ['.json', '.txt'], maxBytes: limit });
  assert.equal(accepted.length, 1, 'a 2 MiB file is accepted');
  assert.equal(rejected.length, 1, 'a file 1 byte above 2 MiB is rejected');
  assert.equal(rejected[0].reason, 'size');
});

test('#1972 Generate empty-state secondary JSON import action renders as bordered secondary button without stealing primary focus', () => {
  for (const [lang, expectedLabel] of [['zh', '已有题目？导入 JSON 题组'], ['en', 'Already have questions? Import a JSON deck']]) {
    const html = renderGenerate({ sources: [], selectedSources: [], lang });
    const actionsStart = html.indexOf('class="sh-empty__actions"');
    assert.ok(actionsStart > 0, `${lang}: empty state renders actions`);
    const actionsHtml = html.slice(actionsStart, html.indexOf('</div>', actionsStart));
    const secondaryBtn = actionsHtml.match(/<button[^>]*class="[^"]*sh-btn--secondary[^"]*"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(secondaryBtn, `${lang}: secondary action renders as bordered neutral secondary button`);
    assert.ok(secondaryBtn[0].includes(expectedLabel), `${lang}: secondary action displays expected label`);
    assert.doesNotMatch(secondaryBtn[0], /sh-btn--primary/, `${lang}: secondary action does not compete with primary accent button`);
  }
});

test('#1972 Generate places .generate-focus-bar inside the 想练什么 FormRow control column for grid alignment', () => {
  const html = renderGenerate();
  const focusRowStart = html.indexOf('data-tour="generate-focus"');
  assert.ok(focusRowStart > 0, '想练什么 FormRow is rendered');
  const nextGroupStart = html.indexOf('aria-label="难度与语言"', focusRowStart);
  assert.ok(nextGroupStart > focusRowStart, '难度与语言 group follows 想练什么');
  const focusSlice = html.slice(focusRowStart, nextGroupStart);
  const controlStart = focusSlice.indexOf('class="generate-row__control"');
  const textareaAt = focusSlice.indexOf('id="generate-focus"');
  const focusBarAt = focusSlice.indexOf('<div class="generate-focus-bar"');
  assert.ok(controlStart > 0 && textareaAt > controlStart && focusBarAt > textareaAt,
    'focus-bar appears inside 想练什么 after the textarea');
  // Verify focus-bar is inside .generate-row__control (before the closing of FormRow's .generate-row__control div)
  const betweenTextareaAndBar = focusSlice.slice(textareaAt, focusBarAt);
  const opens = (betweenTextareaAndBar.match(/<div\b/g) || []).length;
  const closes = (betweenTextareaAndBar.match(/<\/div>/g) || []).length;
  assert.equal(opens, closes, '.generate-focus-bar must be a sibling inside .generate-row__control, not outside FormRow');
});

test('#1972 generate-form.css defines hairline dividers between top-level groups, muted tertiary custom titles, and json-prompt-fold spacing', async () => {
  const cssText = await readFile(join(root, 'ui/generate-form.css'), 'utf8');
  const tree = parseTree(cssText);
  let hasGroupDivider = false;
  let hasCustomTertiaryTitle = false;
  let hasJsonFoldMargin = false;

  walkTree(tree, (node) => {
    if (node.kind !== 'rule') return;
    const sel = node.prelude.replace(/\s+/g, ' ').trim();
    const declMap = new Map(node.decls.map((d) => [d.prop, d.value]));
    if (sel.includes('.generate-more__body') && sel.includes('.generate-group') && declMap.has('border-top')) {
      assert.match(declMap.get('border-top'), /var\(--hairline\)\s+solid\s+var\(--line-soft\)/);
      hasGroupDivider = true;
    }
    if (sel.includes('.generate-custom__body') && sel.includes('.generate-group__title')) {
      assert.equal(declMap.get('color'), 'var(--text-muted)');
      assert.equal(declMap.get('font-weight'), 'var(--fw-medium)');
      hasCustomTertiaryTitle = true;
    }
    if (sel.includes('.json-prompt-fold') && declMap.has('margin-top')) {
      assert.equal(declMap.get('margin-top'), 'var(--space-4)');
      hasJsonFoldMargin = true;
    }
  });

  assert.equal(hasGroupDivider, true, 'top-level groups inside .generate-more__body have a hairline divider');
  assert.equal(hasCustomTertiaryTitle, true, 'tertiary group titles inside .generate-custom__body are visually subordinated');
  assert.equal(hasJsonFoldMargin, true, '.json-prompt-fold has var(--space-4) top spacing below the submit button');
});
