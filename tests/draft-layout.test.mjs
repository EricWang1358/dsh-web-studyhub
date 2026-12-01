import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFile } from 'node:fs/promises';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { draftView, seedView } from './helpers/coverage-view.mjs';

/* #669 and #670 (the UI scoring of 2026-11-04): the draft page asked for the publication first and the questions started below the second screen; and the rows of the questions were not alike (the
   first one's number stood alone on its line, the others' beside the question, with a lot of air). Now the page reads coverage, then the questions, then 生成详情, and ends with the action bar,
   which sticks to the bottom of the view; every question is ONE row (number, question cut at two lines, kind at the end). The measured part (the first question on the first screen, the bar in view
   at every scroll position, rows within 72px) is tests/draft-layout-browser.test.mjs. */

const m = await loadUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as Draft, collectFlaggedCardIndices } from './ui/Draft.jsx';
  export { seedCoverage, forgetCoverage } from './ui/coverage/use-coverage.js';
  export { setUiLanguage } from './ui/i18n.js';
`);
const noop = () => {};
const css = async () => (await readFile(new URL('../ui/draft.css', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const card = (id, prompt, extra = {}) => ({ id, kind: 'quiz', topic: 't', prompt, answer: 'a', hint: 'h', explanation: 'e', misconception: 'x', options: [], citations: [], ...extra });
const LONG = '关于「间隔重复与遗忘曲线」，哪一项最准确地概括了这句话：「间隔重复的核心做法是在快要忘记之前安排下一次复习，从而用较少的次数维持长期记忆，这样复习负担不会随着卡片数量增加而失控。」？';
const draft = { id: 'd1', title: 'T', draftVersion: 3, cards: [card('c1', LONG), card('c2', '短题？'), card('c3', LONG, { kind: 'multi' }), card('c4', '短题二？', { kind: 'open' })],
  editorial: { requested: 4, generation: { sourceIds: ['s'], kind: 'quiz' }, reviewedCards: {} } };
const page = (language = 'zh') => {
  m.setUiLanguage(language);
  try {
    m.forgetCoverage(); seedView(m, draftView({ draftId: 'd1', draftVersion: 3, covered: ['r1.p1', 'r1.p2', 'r1.p3'] }));
    return renderToStaticMarkup(inApp(m, React.createElement(m.Draft, { data: { sources: [{ id: 's', title: 'S' }], decks: [], drafts: [draft], jobs: [], modelReady: true, runs: [] },
      draft, draftLoaded: JSON.stringify(draft), setDraft: noop, draftText: '', setDraftText: noop, jsonMode: false, setJsonMode: noop, openDraft: noop, onOpenPublished: noop, onStartPublished: noop,
      clearRecovery: noop, setPage: noop, setModal: noop, blankCard: noop, patchCard: noop, parseDraft: JSON.parse, topUpDraft: noop }), { data: { sources: [{ id: 's', title: 'S' }], decks: [], drafts: [draft], jobs: [] } }));
  } finally { m.setUiLanguage('zh'); }
};

test('#669: the page reads coverage, then the questions, then the details of the generation, and the bar is the last thing on it', () => {
  const html = page();
  const at = (needle) => html.indexOf(needle);
  assert.ok(at('data-coverage-summary') > 0, 'the coverage is there');
  assert.ok(at('data-coverage-summary') < at('draft-edit-heading'), 'coverage first');
  assert.ok(at('draft-edit-heading') < at('draft-card'), 'then the questions');
  assert.ok(at('draft-card') < at('draft-generation-details'), '生成详情 comes after the questions, not before them');
  assert.ok(at('draft-generation-details') < at('data-draft-bar'), 'and the bar ends the page');
  assert.equal(html.split('data-draft-bar').length - 1, 1, 'one bar');
  assert.equal(html.slice(at('data-draft-bar')).split('draft-card').length - 1, 0, 'nothing of the questions comes after the bar');
  assert.ok(html.indexOf('</section>', at('data-draft-bar')) > 0 && html.slice(at('data-draft-bar')).split('<h2').length === 1, 'no heading after it');
});

test('#669: the bar says what the draft holds on its left, keeps the primary button on the right, and has no box of its own around the buttons at the top', () => {
  const html = page();
  const bar = html.slice(html.indexOf('data-draft-bar') - 40);
  assert.match(bar, /当前草稿 <strong>4<\/strong> 题/);
  assert.ok(bar.indexOf('当前草稿') < bar.indexOf('保存并校验') && bar.indexOf('保存并校验') < bar.indexOf('发布并开始练'), 'status, save, then the primary action last');
  assert.doesNotMatch(html.slice(0, html.indexOf('data-coverage-summary')), /发布并开始练/, 'no publish button above the coverage any more');
  assert.doesNotMatch(html, /class="draft-count"/);
});

test('#669: the bar sticks to the BOTTOM of the view and is opaque', async () => {
  const sheet = await css();
  const start = sheet.indexOf('.sticky-actions {'), rule = sheet.slice(start, sheet.indexOf('}', start));
  assert.match(rule, /position:\s*sticky/);
  assert.match(rule, /bottom:\s*0/);
  assert.doesNotMatch(rule, /(?<![-\w])top:/, 'it no longer sticks under the top bar');
  assert.match(rule, /background:\s*var\(--bg-canvas\)/, 'opaque on the page ground: the page scrolls under it');
  assert.match(rule, /border-top:/, 'separated from scrolling content by a single top hairline');
  assert.doesNotMatch(rule, /box-shadow:/, 'no floating card shadow on the sticky bar');
});

const rowsOf = (html) => [...html.matchAll(/<summary class="draft-card__row">([\s\S]*?)<\/summary>/g)].map((match) => match[1]);
const shape = (row) => [...row.matchAll(/<span class="(draft-card__(?:no|prompt|tags))"/g)].map((match) => match[1]).join(' > ');

test('#670: every question is one row of the same structure: number, question, tags (the first included)', () => {
  const rows = rowsOf(page());
  assert.equal(rows.length, 4);
  assert.deepEqual(new Set(rows.map(shape)), new Set(['draft-card__no > draft-card__prompt > draft-card__tags']), rows.map(shape).join(' | '));
  assert.match(rows[0], /<span class="draft-card__no">01<\/span>/);
  assert.match(rows[3], /<span class="draft-card__no">04<\/span>/);
  for (const row of rows) assert.match(row.slice(row.indexOf('draft-card__tags')), /<small>[^<]+<\/small>/, 'the kind is at the end of the row');
  assert.match(rows[0].slice(rows[0].indexOf('draft-card__tags')), /<small>单选测验<\/small>/);
  assert.match(rows[3].slice(rows[3].indexOf('draft-card__tags')), /<small>开放问答<\/small>/);
  assert.match(rows[0], /<span class="draft-card__prompt">关于「间隔重复/, 'the whole question is in the row (the CSS cuts it at two lines)');
});

test('#670: the question is cut at two lines and shown whole when its row is open; the row has no padding of its own beyond the card\'s', async () => {
  const sheet = await css();
  const prompt = sheet.slice(sheet.indexOf('.draft-card__prompt {'), sheet.indexOf('}', sheet.indexOf('.draft-card__prompt {')));
  assert.match(prompt, /-webkit-line-clamp:\s*2/);
  assert.match(sheet, /\.draft-card\[open\] > \.draft-card__row \.draft-card__prompt \{[^}]*overflow:\s*visible/);
  const row = sheet.slice(sheet.indexOf('.draft-card .draft-card__row {'), sheet.indexOf('}', sheet.indexOf('.draft-card .draft-card__row {')));
  assert.match(row, /display:\s*grid/);
  assert.match(row, /grid-template-columns:\s*auto auto minmax\(0, 1fr\) auto/, 'chevron, number, question, tags in one row');
  assert.match(sheet, /\.draft-card \{ margin: var\(--space-2\) 0; padding: var\(--space-2-5\) var\(--space-4\); \}/, 'a closed row is about 66px high with two lines, not 120 to 145');
});

test('collectFlaggedCardIndices gathers quality and rejected warnings without adding similarity buttons and Draft shows 下一道待核对', () => {
  const flaggedDraft = {
    ...draft,
    quality: { errors: ['Card 3: duplicate prompt'] },
    editorial: {
      ...draft.editorial,
      rejectedIssues: { c1: ['Citation missing'] },
      quality: { issues: { c4: ['Missing rubric'] } },
    },
  };
  assert.deepEqual(m.collectFlaggedCardIndices(flaggedDraft), [0, 2, 3]);
  assert.deepEqual(m.collectFlaggedCardIndices(draft), []);

  const cleanHtml = page();
  assert.doesNotMatch(cleanHtml, /下一道待核对/);

  m.forgetCoverage();
  seedView(m, draftView({ draftId: 'd1', draftVersion: 3, covered: ['r1.p1'] }));
  const flaggedHtml = renderToStaticMarkup(inApp(m, React.createElement(m.Draft, {
    data: { sources: [{ id: 's', title: 'S' }], decks: [], drafts: [flaggedDraft], jobs: [], modelReady: true, runs: [] },
    draft: flaggedDraft, draftLoaded: JSON.stringify(flaggedDraft), setDraft: noop, draftText: '', setDraftText: noop,
    jsonMode: false, setJsonMode: noop, openDraft: noop, onOpenPublished: noop, onStartPublished: noop,
    clearRecovery: noop, setPage: noop, setModal: noop, blankCard: noop, patchCard: noop, parseDraft: JSON.parse, topUpDraft: noop,
  }), { data: { sources: [{ id: 's', title: 'S' }], decks: [], drafts: [flaggedDraft], jobs: [] } }));
  assert.match(flaggedHtml, /class="sh-btn sh-btn--quiet sh-btn--sm draft-next-flagged"[^>]*>下一道待核对 \(0\/3\)</);
  assert.match(flaggedHtml, /data-draft-index="0"/);
  assert.match(flaggedHtml, /data-draft-index="3"/);

  // Each flagged question says so on its row (待处理) and, inside, why: the place 定位待处理题 and 下一道待核对 land on (a sent-back one also offers the way to 交给后台修题).
  const cardHtml = (index) => flaggedHtml.split(/(?=<details[^>]*data-draft-index=")/).find((part) => part.includes(`data-draft-index="${index}"`)).split('</details>')[0];
  const flag = /<small class="draft-card__flag">待处理<\/small>/;
  for (const [index, reason] of [[0, 'Citation missing'], [2, '问题与前面的题目重复'], [3, 'Missing rubric']]) {
    assert.match(cardHtml(index), flag, `question ${index + 1} is marked on its row`);
    assert.match(cardHtml(index), new RegExp(`class="[^"]*draft-card__issues[^"]*"[\\s\\S]*${reason}`), `question ${index + 1} says why`);
  }
  assert.match(cardHtml(0), />查看修题办法</, 'a sent-back question leads to 交给后台修题');
  assert.doesNotMatch(cardHtml(2), />查看修题办法</, 'a question with a format problem only is not sent to the repair');
  assert.doesNotMatch(cardHtml(1), flag);
  assert.doesNotMatch(cardHtml(1), /draft-card__issues/);
});

test('#1971: empty prompt shows bilingual placeholder, option/citation delete actions stay quiet, and radio choice keeps natural width', async () => {
  const richDraft = {
    ...draft,
    cards: [
      card('c-blank', '', { kind: 'flashcard' }),
      card('c-quiz', 'Which option is right?', {
        kind: 'quiz',
        options: [
          { id: 'a', text: 'First', correct: true, explanation: 'Why first' },
          { id: 'b', text: 'Second', correct: false, explanation: '' },
        ],
        citations: [{ sourceId: 's', quote: 'Quoted passage' }],
      }),
    ],
  };
  const renderLang = (lang) => {
    m.setUiLanguage(lang);
    try {
      m.forgetCoverage();
      seedView(m, draftView({ draftId: 'd1', draftVersion: 3, covered: ['r1.p1'] }));
      return renderToStaticMarkup(inApp(m, React.createElement(m.Draft, {
        data: { sources: [{ id: 's', title: 'S' }], decks: [], drafts: [richDraft], jobs: [], modelReady: true, runs: [] },
        draft: richDraft, draftLoaded: JSON.stringify(richDraft), setDraft: noop, draftText: '', setDraftText: noop,
        jsonMode: false, setJsonMode: noop, openDraft: noop, onOpenPublished: noop, onStartPublished: noop,
        clearRecovery: noop, setPage: noop, setModal: noop, blankCard: noop, patchCard: noop, parseDraft: JSON.parse, topUpDraft: noop,
      }), { data: { sources: [{ id: 's', title: 'S' }], decks: [], drafts: [richDraft], jobs: [] } }));
    } finally { m.setUiLanguage('zh'); }
  };

  const zh = renderLang('zh');
  assert.match(zh, /<span class="draft-card__placeholder">问题尚未填写<\/span>/, 'empty prompt has a quiet placeholder');
  assert.match(zh, /<small class="draft-card__meta-muted">未自动审阅<\/small>/, 'unreviewed tag is visually demoted');
  assert.match(zh, /class="edit-option__head"/, 'choice radio and delete action share one header row');
  assert.match(zh, /placeholder="选项内容"/, 'option text input has a clear placeholder');
  assert.match(zh, /placeholder="选项解析（可选）"/, 'option explanation textarea has a clear placeholder');
  assert.match(zh, /class="sh-btn sh-btn--quiet sh-btn--sm edit-option__remove"[^>]*>删除这个选项</, 'option delete is quiet, not danger-bordered');
  assert.match(zh, /class="sh-btn sh-btn--quiet sh-btn--sm draft-citation__remove"[^>]*>删除这条引用</, 'citation delete is quiet, not danger-bordered');
  assert.doesNotMatch(zh, /sh-btn--danger/, 'no repeating red danger borders inside expanded draft cards');

  const en = renderLang('en');
  assert.match(en, /<span class="draft-card__placeholder">Question not entered yet<\/span>/, 'English empty prompt placeholder');
  assert.match(en, /placeholder="Option text"/, 'English option text placeholder');
  assert.match(en, /placeholder="Option explanation \(optional\)"/, 'English option explanation placeholder');

  const sheet = await css();
  const choiceStart = sheet.indexOf('.edit-option .inline .edit-option__choice {');
  const choiceRule = sheet.slice(choiceStart, sheet.indexOf('}', choiceStart));
  assert.match(choiceRule, /width:\s*auto/, 'radio/checkbox resets global input width: 100%');
  const detailsStart = sheet.indexOf('.draft-generation-details {');
  const detailsRule = sheet.slice(detailsStart, sheet.indexOf('}', detailsStart));
  assert.doesNotMatch(detailsRule, /background:\s*var\(--bg-surface\)/, 'generation details is a quiet hairline fold, not a boxed card');
});
