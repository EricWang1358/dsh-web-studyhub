import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ROOT, parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const read = (file) => readFileSync(join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const ruleDecls = (file, selector) => parseCss(read(file)).declarations.filter((d) => d.ctx.at(-1) === selector);
const propOf = (file, selector, prop) => ruleDecls(file, selector).find((d) => d.prop === prop)?.value;

const ui = await loadUi(`
  export { Toast, createToastApi } from './ui/components/Feedback.jsx';
  export { default as ConfirmDialog } from './ui/components/ConfirmDialog.jsx';
  export { noticeToToast } from './ui/ActionFeedback.jsx';
  export { offerDeckArchived, offerDocumentsArchived } from './ui/archive-entries.js';
  export { default as LazyFinderSheet } from './ui/finder/lazy-sheet.jsx';
`);

test('archive toasts give Undo a quiet button and mark permanent delete as danger secondary', () => {
  let captured = null;
  const api = ui.createToastApi({ setNotice: (n) => { captured = n; }, setError: () => {} });
  ui.offerDeckArchived({
    toast: api,
    deck: { id: 'd1', title: '微积分' },
    done: { closedRuns: 0 },
    runs: [],
    restore: async () => true,
    onRemove: () => {},
  });
  assert.ok(captured, 'offerDeckArchived sets a notice');
  const toast = ui.noticeToToast(captured, false);
  assert.equal(toast.secondary?.tone, 'danger');

  const html = renderToStaticMarkup(React.createElement(ui.Toast, {
    tone: toast.tone,
    action: toast.action,
    secondary: toast.secondary,
    onDismiss: () => {},
  }, toast.message));
  assert.match(html, /sh-btn--quiet[^"]*sh-toast__action/);
  assert.match(html, /sh-toast__secondary--danger/);
  assert.match(html, /撤销/);
  assert.match(html, /永久删除…/);

  let docNotice = null;
  const docApi = ui.createToastApi({ setNotice: (n) => { docNotice = n; }, setError: () => {} });
  ui.offerDocumentsArchived({
    toast: docApi,
    items: [{ id: 's1', title: '讲义.pdf', sourceIds: ['s1'] }],
    restore: async () => true,
    onRemove: () => {},
  });
  assert.equal(ui.noticeToToast(docNotice, false).secondary?.tone, 'danger');
});

test('ConfirmDialog attaches sh-confirm-dialog for compact footer styling without a hard top rule', () => {
  const html = renderToStaticMarkup(React.createElement(ui.ConfirmDialog, {
    title: '永久删除？',
    description: '删除后无法恢复。',
    confirmLabel: '删除',
    onConfirm: () => {},
    onClose: () => {},
  }));
  assert.match(html, /class="[^"]*sh-dialog sh-dialog--sm[^"]*sh-confirm-dialog/);
  assert.equal(propOf('ui/components/components.css', '.sh-confirm-dialog.sh-dialog--sm .sh-dialog__footer', 'border-top'), '0');
});

test('global toast, loading, drawer, finder placeholder and shortcut sheet CSS rules match #1965 contract', () => {
  // Loading state centered; Finder placeholder keeps ready height before chunk loads.
  assert.equal(propOf('ui/shell.css', '.app-loading', 'margin'), 'auto');
  assert.match(propOf('ui/shell.css', '.finder-loading', 'min-height') || '', /56dvh/);

  // Toast has no redundant border next to --shadow-popover, aligns close button vertically, and separates danger secondary.
  assert.equal(propOf('ui/components/components.css', '.sh-toast', 'border'), '0');
  assert.equal(propOf('ui/components/components.css', '.sh-toast', 'box-shadow'), 'var(--shadow-popover)');
  assert.equal(propOf('ui/components/components.css', '.sh-toast', 'align-items'), 'center');
  assert.equal(propOf('ui/components/components.css', '.sh-toast__close', 'align-self'), 'center');
  assert.equal(propOf('ui/components/components.css', '.sh-toast__secondary--danger', 'color'), 'var(--bad-ink)');

  // Navigation drawer anchors footer to bottom and aligns dock button left.
  assert.equal(propOf('ui/shell.css', '.sidebar.is-drawer .sidebar-bottom', 'margin-top'), 'auto');
  assert.equal(propOf('ui/app/nav-drawer.css', '.nav-dock', 'align-self'), 'flex-start');

  // Shortcut sheet separates header from key grid and widens column gap.
  assert.match(propOf('ui/coach.css', '.shortcut-sheet__head', 'border-bottom') || '', /var\(--line-soft\)/);
  assert.equal(propOf('ui/coach.css', '.shortcut-sheet dl', 'gap'), 'var(--space-2) var(--space-4)');
});

test('App loading screen forwards appearance attributes and styles to prevent light-theme dark flash', () => {
  const src = read('ui/App.jsx');
  const loadingLine = src.split('\n').slice(148, 154).join(' ');
  assert.match(loadingLine, /connection\.loading/);
  assert.match(loadingLine, /\.\.\.shell\.appearanceAttrs/);
  assert.match(loadingLine, /appearanceStyle\(shell\.appearance\)/);
});
