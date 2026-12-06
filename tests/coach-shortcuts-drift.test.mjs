import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { shortcutAction } from '../ui/review/session-logic.js';
import { chapterStep } from '../ui/document-preview/reader/chapter-reads.js';
import { opensFinder } from '../ui/finder/keys.js';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};
const HAN = /[\u3400-\u9FFF]/;

const uiMod = await loadUi(`
  export { default as ShortcutHelp } from './ui/ShortcutHelp.jsx';
  export { openAssistPanel } from './ui/review/assist-panel.js';
  export { keyMove, NAV_DEFAULTS } from './ui/nav-order.js';
  export { startsEditing } from './ui/document-preview/rename.js';
  export { ENGLISH_SOURCES, mergeCatalogues, setUiLanguage, uiCatalogue } from './ui/i18n.js';
`);
Object.assign(uiMod.uiCatalogue(), uiMod.mergeCatalogues(uiMod.ENGLISH_SOURCES).catalogue);

const baseEvent = (overrides = {}) => ({
  key: '',
  code: '',
  shiftKey: false,
  repeat: false,
  defaultPrevented: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  inEditable: false,
  onButton: false,
  ...overrides,
});

const baseReviewCtx = (overrides = {}) => ({
  inside: true,
  modalOpen: false,
  page: 'review',
  run: {
    id: 'run-1',
    index: 1,
    mode: 'path',
    undoable: true,
    revealed: false,
    feedback: null,
    grading: false,
    complete: false,
    card: {
      id: 'c1',
      kind: 'quiz',
      multiple: false,
      options: [
        { id: 'opt-1', text: 'A' },
        { id: 'opt-2', text: 'B' },
        { id: 'opt-3', text: 'C' },
      ],
    },
  },
  busy: false,
  showBack: false,
  shortcutHelp: false,
  endAsked: false,
  markingTerms: false,
  choice: true,
  isCloze: false,
  rubricCard: false,
  selected: [],
  clozeValues: {},
  ...overrides,
});

function extractKbdTokens(html) {
  const tokens = [];
  for (const match of html.matchAll(/<kbd>([^<]+)<\/kbd>/g)) {
    const raw = match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    tokens.push(...normalizeKeyCell(raw));
  }
  return tokens;
}

function normalizeKeyCell(cell) {
  const cleaned = cell.trim().replace(/^`([^`]+)`$/, '$1');
  // Split slash-separated alternatives while preserving standalone `/` (feature finder shortcut).
  const parts = cleaned
    .replace(/\s+\/\s+\/$/g, ' / SLASH_TOKEN')
    .split(/\s+\/\s+/)
    .map((part) => (part === 'SLASH_TOKEN' ? '/' : part.trim()))
    .filter(Boolean);
  const out = [];
  for (const part of parts) {
    if (part === '← →') out.push('←', '→');
    else out.push(part);
  }
  return out;
}

function parseShortcutSectionRows(markdown, heading) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === heading);
  assert.ok(start >= 0, `found section heading ${heading}`);
  const rows = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (/^##\s+/.test(line)) break;
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cells.length < 2) continue;
    if (/^:?-{3,}:?$/.test(cells[0])) continue;
    if (/^(?:Key|按键)$/.test(cells[0])) continue;
    rows.push({ keyCell: cells[0], action: cells[1], tokens: normalizeKeyCell(cells[0]) });
  }
  return rows;
}

test('shortcutAction handles every documented Review and global shortcut accurately', () => {
  const choiceCtx = baseReviewCtx();
  assert.deepEqual(shortcutAction(baseEvent({ key: '1', code: 'Digit1' }), choiceCtx)?.action, { type: 'choose', id: 'opt-1' });
  assert.deepEqual(shortcutAction(baseEvent({ key: '3', code: 'Digit3' }), choiceCtx)?.action, { type: 'choose', id: 'opt-3' });

  const multiCtx = baseReviewCtx({
    run: { ...choiceCtx.run, card: { ...choiceCtx.run.card, multiple: true } },
    selected: ['opt-1'],
  });
  assert.deepEqual(shortcutAction(baseEvent({ key: '0', code: 'Digit0' }), multiCtx)?.action, { type: 'clear-choice' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'Backspace', code: 'Backspace' }), multiCtx)?.action, { type: 'clear-choice' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'Enter', code: 'Enter' }), multiCtx)?.action, { type: 'answer', args: { selected: ['opt-1'] } });

  const flashUnrevealedCtx = baseReviewCtx({
    choice: false,
    run: { ...choiceCtx.run, revealed: false, card: { id: 'f1', kind: 'flashcard' } },
  });
  assert.deepEqual(shortcutAction(baseEvent({ key: ' ', code: 'Space' }), flashUnrevealedCtx)?.action, { type: 'flip' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'Enter', code: 'Enter' }), flashUnrevealedCtx)?.action, { type: 'flip' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'h', code: 'KeyH' }), flashUnrevealedCtx)?.action, { type: 'hint' });

  const flashRevealedCtx = baseReviewCtx({
    choice: false,
    run: { ...choiceCtx.run, revealed: true, card: { id: 'f1', kind: 'flashcard' } },
  });
  assert.deepEqual(shortcutAction(baseEvent({ key: '4', code: 'Digit4' }), flashRevealedCtx)?.action, { type: 'answer', args: { grade: 4 } });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'h', code: 'KeyH' }), flashRevealedCtx)?.action, { type: 'explain' });

  const answeredCtx = baseReviewCtx({
    run: { ...choiceCtx.run, feedback: { correct: true } },
  });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'Enter', code: 'Enter' }), answeredCtx)?.action, { type: 'move', direction: 1 });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'ArrowRight', code: 'ArrowRight' }), answeredCtx)?.action, { type: 'move', direction: 1 });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'ArrowLeft', code: 'ArrowLeft' }), answeredCtx)?.action, { type: 'move', direction: -1 });

  // Undo (Z / Ctrl+Z)
  assert.deepEqual(shortcutAction(baseEvent({ key: 'z', code: 'KeyZ' }), choiceCtx)?.action, { type: 'undo' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'z', code: 'KeyZ', ctrlKey: true }), choiceCtx)?.action, { type: 'undo' });

  // T opens Help me understand pre-selected on plain-language explanation; Shift+T toggles inline Socratic tutoring
  assert.deepEqual(shortcutAction(baseEvent({ key: 't', code: 'KeyT' }), choiceCtx)?.action, { type: 'assist-open', choice: 'plain' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'T', code: 'KeyT', shiftKey: true }), choiceCtx)?.action, { type: 'socratic-toggle' });

  // Exam mode disables T and Shift+T
  const examRunCtx = baseReviewCtx({ run: { ...choiceCtx.run, mode: 'exam' } });
  assert.equal(shortcutAction(baseEvent({ key: 't', code: 'KeyT' }), examRunCtx)?.action ?? null, null);
  assert.equal(shortcutAction(baseEvent({ key: 'T', code: 'KeyT', shiftKey: true }), examRunCtx)?.action ?? null, null);

  // Review action keys: A, K, N, F, O, W, V, Shift+V
  assert.deepEqual(shortcutAction(baseEvent({ key: 'a', code: 'KeyA' }), choiceCtx)?.action, { type: 'autopilot' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'k', code: 'KeyK' }), choiceCtx)?.action, { type: 'skip' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'n', code: 'KeyN' }), choiceCtx)?.action, { type: 'note' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'f', code: 'KeyF' }), choiceCtx)?.action, { type: 'focus' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'o', code: 'KeyO' }), choiceCtx)?.action, { type: 'source' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'w', code: 'KeyW' }), choiceCtx)?.action, { type: 'mark-terms' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'v', code: 'KeyV' }), flashUnrevealedCtx)?.action, { type: 'voice' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'V', code: 'KeyV', shiftKey: true }), choiceCtx)?.action, { type: 'voice-ask' });

  // Global keys: S (outside exam / active review), ?, Esc
  const libraryCtx = baseReviewCtx({ page: 'library', run: null, choice: false });
  assert.deepEqual(shortcutAction(baseEvent({ key: 's', code: 'KeyS' }), libraryCtx)?.action, { type: 'resume' });
  assert.deepEqual(shortcutAction(baseEvent({ key: '?', code: 'Slash', shiftKey: true }), libraryCtx)?.action, { type: 'help' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'Escape', code: 'Escape' }), { ...libraryCtx, shortcutHelp: true })?.action, { type: 'help-close' });
  assert.deepEqual(shortcutAction(baseEvent({ key: 'Escape', code: 'Escape' }), { ...choiceCtx, markingTerms: true })?.action, { type: 'mark-terms-exit' });
});

test('openAssistPanel (T) selects plain-language chip and focuses input without auto-submitting a model call', () => {
  try {
    for (const [lang, expectedChipLabel] of [['zh', '通俗详解'], ['en', 'Explain simply']]) {
      uiMod.setUiLanguage(lang);
      let chipClicks = 0;
      let focused = false;
      let submitted = 0;

      const chip = {
        textContent: expectedChipLabel,
        pressed: false,
        getAttribute(name) { return name === 'aria-pressed' ? String(this.pressed) : null; },
        click() { chipClicks += 1; this.pressed = true; },
      };
      const input = {
        focus() { focused = true; },
      };
      const form = {
        submit() { submitted += 1; },
        querySelectorAll(sel) { return sel === '.assist-quick-choices button' ? [chip] : []; },
        querySelector(sel) { return sel === '.assist-form__input' ? input : null; },
      };
      const root = {
        querySelector(sel) { return sel === '.assist-form' ? form : null; },
      };

      const opened = uiMod.openAssistPanel(root, 'plain');
      assert.equal(opened, true, `${lang}: openAssistPanel succeeds`);
      assert.equal(chipClicks, 1, `${lang}: pre-selects "${expectedChipLabel}" chip`);
      assert.equal(focused, true, `${lang}: focuses assist input for user confirmation`);
      assert.equal(submitted, 0, `${lang}: does not auto-submit or fire a model request`);
    }
  } finally {
    uiMod.setUiLanguage('zh');
  }
});

test('non-review live key handlers match documented Reader, Sidebar, Sources, Finder, and Book keys', async () => {
  // Reader chapter navigation: [ / ]
  assert.equal(chapterStep({ key: '[', code: 'BracketLeft' }), -1);
  assert.equal(chapterStep({ key: ']', code: 'BracketRight' }), 1);
  assert.equal(chapterStep({ key: '[', code: 'BracketLeft', altKey: true }), 0);
  assert.equal(chapterStep({ key: ']', code: 'BracketRight', target: { closest: () => ({}) } }), 0);

  // Sidebar navigation reorder: Alt+↑ (-1) / Alt+↓ (+1)
  const down = uiMod.keyMove(uiMod.NAV_DEFAULTS, uiMod.NAV_DEFAULTS.main[0], 1);
  assert.ok(down && down.order, 'Alt+Down moves first sidebar item down');
  assert.equal(down.order.main[1], uiMod.NAV_DEFAULTS.main[0]);
  const up = uiMod.keyMove(down.order, uiMod.NAV_DEFAULTS.main[0], -1);
  assert.equal(up?.order.main[0], uiMod.NAV_DEFAULTS.main[0], 'Alt+Up restores item position');

  // Sources / Reader title rename: F2
  assert.equal(uiMod.startsEditing({ key: 'F2' }), true);
  assert.equal(uiMod.startsEditing({ key: 'F2', shiftKey: true }), false);
  assert.equal(uiMod.startsEditing({ key: 'Enter' }), false);

  // Feature finder: Ctrl+K / ⌘K / /
  assert.equal(opensFinder({ key: 'k', ctrlKey: true }, { typing: true }), true);
  assert.equal(opensFinder({ key: 'k', metaKey: true }, { typing: true }), true);
  assert.equal(opensFinder({ key: '/' }, { typing: false }), true);
  assert.equal(opensFinder({ key: '/' }, { typing: true }), false);

  // Review book step keys: ← / → via live useStepKeys hook
  const windowListeners = new Map();
  await withBrowserGlobals(async () => {
    const bookUi = await loadInteractiveUi(`
      export { useStepKeys } from './ui/book/reading.js';
    `);
    const { React: R, exports: ex, mount } = bookUi;
    const moves = [];
    function BookHarness() {
      ex.useStepKeys(true, (delta) => moves.push(delta));
      return R.createElement('div', null, 'book');
    }
    const mounted = mount(() => R.createElement(BookHarness));
    try {
      const dispatch = (event) => {
        for (const fn of windowListeners.get('keydown') || []) fn(event);
      };
      let prevented = 0;
      dispatch({ key: 'ArrowRight', preventDefault() { prevented += 1; } });
      dispatch({ key: 'ArrowLeft', preventDefault() { prevented += 1; } });
      dispatch({ key: 'ArrowRight', altKey: true, preventDefault() { prevented += 1; } });
      assert.deepEqual(moves, [1, -1], 'Book useStepKeys maps ArrowRight -> +1 and ArrowLeft -> -1');
      assert.equal(prevented, 2, 'Book useStepKeys ignores modified arrow presses');
    } finally {
      mounted.unmount();
    }
  }, {
    window: {
      addEventListener(type, fn) {
        if (!windowListeners.has(type)) windowListeners.set(type, new Set());
        windowListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        windowListeners.get(type)?.delete(fn);
      },
    },
  });
});

test('ShortcutHelp (zh & en) stays aligned with docs/coach.md and docs/coach.zh-CN.md shortcut tables', async () => {
  const pages = ['review', 'exam', 'book', 'sources', 'library'];
  const renderedTokens = new Set();

  try {
    for (const page of pages) {
      uiMod.setUiLanguage('zh');
      const zh = renderToStaticMarkup(React.createElement(uiMod.ShortcutHelp, { page, onClose: noop }));
      for (const token of extractKbdTokens(zh)) renderedTokens.add(token);

      uiMod.setUiLanguage('en');
      const en = renderToStaticMarkup(React.createElement(uiMod.ShortcutHelp, { page, onClose: noop }));
      const enPlain = en.replace(/<[^>]+>/g, ' ');
      assert.doesNotMatch(enPlain, HAN, `zero Han characters leaked in English ShortcutHelp (${page})`);

      if (page === 'review') {
        assert.match(zh, /<kbd>Shift\+T<\/kbd>/, 'Review ShortcutHelp lists Shift+T in zh');
        assert.match(en, /<kbd>Shift\+T<\/kbd>/, 'Review ShortcutHelp lists Shift+T in en');
        assert.match(zh, /不自动调用模型/, 'Review ShortcutHelp clarifies T does not auto-call a model (zh)');
        assert.match(enPlain, /does not call a model automatically/i, 'Review ShortcutHelp clarifies T does not auto-call a model (en)');
        assert.doesNotMatch(zh, /<kbd>F2<\/kbd>/, 'Review ShortcutHelp omits sources-only F2');
      }
      if (page === 'sources') {
        assert.match(zh, /<kbd>F2<\/kbd>/, 'Sources ShortcutHelp lists F2 in zh');
        assert.match(en, /<kbd>F2<\/kbd>/, 'Sources ShortcutHelp lists F2 in en');
      }
      if (page === 'exam') {
        assert.match(zh, /<kbd>1–9<\/kbd><kbd>A–I<\/kbd>/, 'Exam ShortcutHelp lists 1–9 / A–I');
      }
      if (page === 'book') {
        assert.match(zh, /<kbd>← →<\/kbd><kbd>Esc<\/kbd>/, 'Book ShortcutHelp lists ← → / Esc');
      }
    }
  } finally {
    uiMod.setUiLanguage('zh');
  }

  const [enDoc, zhDoc] = await Promise.all([
    readFile(new URL('../docs/coach.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/coach.zh-CN.md', import.meta.url), 'utf8'),
  ]);

  const enRows = parseShortcutSectionRows(enDoc, '## Keyboard shortcuts');
  const zhRows = parseShortcutSectionRows(zhDoc, '## 快捷键');
  assert.ok(enRows.length >= 25, 'docs/coach.md lists full shortcut tables');
  assert.ok(zhRows.length >= 25, 'docs/coach.zh-CN.md lists full shortcut tables');

  const enTokens = new Set(enRows.flatMap((row) => row.tokens));
  const zhTokens = new Set(zhRows.flatMap((row) => row.tokens));

  assert.deepEqual(
    [...enTokens].sort(),
    [...zhTokens].sort(),
    'docs/coach.md and docs/coach.zh-CN.md have identical normalized shortcut key sets',
  );

  for (const token of renderedTokens) {
    assert.ok(enTokens.has(token), `ShortcutHelp badge "${token}" is documented in docs/coach.md`);
    assert.ok(zhTokens.has(token), `ShortcutHelp badge "${token}" is documented in docs/coach.zh-CN.md`);
  }

  // Verify live reader / sources shortcuts omitted before this fix stay documented in both languages
  for (const required of ['Shift+T', 'T', 'Alt+`', '1–9', 'A–I', '[', ']', 'Ctrl+F', '⌘F', 'Alt+←', 'Alt+↑', 'Alt+↓', 'F2', '←', '→', 'Esc', '?']) {
    assert.ok(enTokens.has(required), `docs/coach.md covers live shortcut "${required}"`);
    assert.ok(zhTokens.has(required), `docs/coach.zh-CN.md covers live shortcut "${required}"`);
  }

  // Verify accurate T description in both docs (no longer claiming T auto-fires a background assistant call)
  const enTRow = enRows.find((row) => row.keyCell === 'T');
  const zhTRow = zhRows.find((row) => row.keyCell === 'T');
  assert.ok(enTRow && zhTRow, 'both docs have a dedicated T row');
  assert.doesNotMatch(enTRow.action, /Ask the background assistant/i);
  assert.match(enTRow.action, /does not call a model automatically/i);
  assert.doesNotMatch(zhTRow.action, /请后台助教/);
  assert.match(zhTRow.action, /不自动调用模型/);
});
