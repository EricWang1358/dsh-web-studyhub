import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss, ROOT } from '../scripts/qa/guardrail-baseline.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const readSheet = (rel) => parseCss(readFileSync(join(ROOT, rel), 'utf8'));
const splitSel = (sel = '') => sel.split(/,(?![^(]*\))/).map((s) => s.trim());
const findDecls = (sheet, selector, prop, ctxPattern = null) => sheet.declarations.filter(
  (d) => splitSel(d.ctx.at(-1)).includes(selector)
    && d.prop === prop
    && (!ctxPattern || d.ctx.some((c) => ctxPattern.test(c))),
);
const hasDecl = (sheet, selector, prop, value, ctxPattern = null) =>
  findDecls(sheet, selector, prop, ctxPattern).some((d) => d.value === value);

test('tokens.css defines --touch-target: 44px without overriding --control-h', () => {
  const tokens = readSheet('ui/tokens.css');
  assert.equal(
    hasDecl(tokens, '.study-app', '--touch-target', '44px', /^@layer study\.tokens$/)
      && hasDecl(tokens, '.study-seat', '--touch-target', '44px', /^@layer study\.tokens$/),
    true,
    'ui/tokens.css defines --touch-target: 44px in @layer study.tokens',
  );
  assert.equal(
    tokens.declarations.some((d) => d.prop === '--control-h'),
    false,
    'ui/tokens.css leaves --control-h at the component default',
  );
});

test('nav drawer drops header divider, matches sidebar canvas surface, and removes clipped left active bar', () => {
  const drawer = readSheet('ui/app/nav-drawer.css');
  const shell = readSheet('ui/shell.css');
  const groups = readSheet('ui/side-groups.css');

  assert.equal(hasDecl(drawer, '.nav-drawer', 'background', 'var(--bg-canvas)'), true);
  assert.equal(hasDecl(drawer, '.nav-drawer__header', 'border-bottom', '0'), true);
  assert.equal(hasDecl(drawer, '.nav-dock', 'min-height', 'var(--touch-target)'), true);

  const edgeBarDecls = shell.declarations.filter((d) =>
    splitSel(d.ctx.at(-1)).some((s) => /\.nav-mark::before\b|\.sidebar-bottom\s+\.nav\[aria-current="page"\]::before\b/.test(s)),
  );
  // main (#1978) now draws a quiet outer-edge bar offset outside the padding box; the bug this test
  // guards is a bar pinned at x=0, which got clipped. Keep the guard, allow the offset successor.
  const clippedAtZero = edgeBarDecls.filter((d) => d.prop === 'left' && /^0(px)?$/.test(String(d.value).trim()));
  assert.deepEqual(clippedAtZero, [], 'no clipped x=0 active edge bar remains in ui/shell.css');
  assert.equal(
    edgeBarDecls.some((d) => d.prop === 'left' && /calc\(var\(--sidebar-pad\) \* -1\)/.test(String(d.value))),
    true,
    'the remaining active-edge bar is offset outside the padding box instead of sitting at x=0',
  );

  assert.equal(hasDecl(shell, '.sidebar.is-drawer', '--nav-row', 'var(--touch-target)'), true);
  assert.equal(hasDecl(shell, '.sidebar.is-drawer', '--nav-row-upkeep', 'var(--touch-target)'), true);
  assert.equal(hasDecl(shell, '.sidebar', '--nav-row', 'var(--touch-target)', /@media \(pointer:\s*coarse\)/), true);
  assert.equal(hasDecl(shell, '.sidebar', '--nav-row-upkeep', 'var(--touch-target)', /@media \(pointer:\s*coarse\)/), true);

  assert.equal(
    groups.declarations.some((d) => splitSel(d.ctx.at(-1)).includes('.nav-drawer .nav-dot')),
    false,
    'nav-dot inside .nav-drawer inherits the canvas cutout ring rather than --bg-raised',
  );
});

test('topbar icon toggles and sidebar collapse toggle expand to --touch-target at <=768px and coarse pointer', () => {
  const drawer = readSheet('ui/app/nav-drawer.css');
  const appShell = readSheet('ui/app/app-shell.css');
  const inbox = readSheet('ui/inbox.css');
  const atelier = readSheet('ui/desk-atelier/desk-atelier-trigger.css');

  assert.equal(hasDecl(appShell, '.collapse-toggle', 'flex-shrink', '0'), true);
  assert.equal(hasDecl(appShell, '.sidebar.is-drawer .nav-reset', 'min-height', 'var(--touch-target)'), true);

  for (const ctx of [/@container study \(max-width:\s*768px\)/, /@media \(pointer:\s*coarse\)/]) {
    assert.equal(hasDecl(drawer, '.nav-menu-toggle', 'width', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(drawer, '.nav-menu-toggle', 'height', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(appShell, '.collapse-toggle', 'width', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(appShell, '.collapse-toggle', 'height', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(inbox, '.mailbox__toggle', 'width', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(inbox, '.mailbox__toggle', 'height', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(inbox, '.mailbox__count', 'top', '0', ctx), true);
    assert.equal(hasDecl(inbox, '.mailbox__count', 'right', '0', ctx), true);
    assert.equal(hasDecl(atelier, '.desk-atelier__toggle', 'width', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(atelier, '.desk-atelier__toggle', 'height', 'var(--touch-target)', ctx), true);
  }
});

test('shared buttons, segments, and chips reach --touch-target at <=768px and coarse pointer', () => {
  const components = readSheet('ui/components/components.css');
  const segmented = readSheet('ui/components/segmented.css');
  const feedback = readSheet('ui/components/feedback.css');

  for (const ctx of [/@container study \(max-width:\s*768px\)/, /@media \(pointer:\s*coarse\)/]) {
    for (const sel of ['.sh-btn--md:not(.sh-btn--link)', '.sh-btn--sm:not(.sh-btn--link)']) {
      assert.equal(hasDecl(components, sel, 'min-height', 'var(--touch-target)', ctx), true, `${sel} sets min-height under ${ctx}`);
    }
    for (const sel of ['.sh-seg__item', '.sh-seg--sm .sh-seg__item', '.sh-seg--xs > .sh-seg__item']) {
      assert.equal(hasDecl(segmented, sel, 'min-height', 'var(--touch-target)', ctx), true, `${sel} sets min-height under ${ctx}`);
    }
    for (const sel of ['.sh-btn--icon.sh-btn--md', '.sh-btn--icon.sh-btn--sm']) {
      assert.equal(hasDecl(components, sel, 'width', 'var(--touch-target)', ctx), true, `${sel} sets width under ${ctx}`);
    }
    for (const sel of ['.sh-chip', '.sh-chip--sm', '.sh-chip__main']) {
      assert.equal(hasDecl(feedback, sel, 'min-height', 'var(--touch-target)', ctx), true, `${sel} sets min-height under ${ctx}`);
    }
    assert.equal(hasDecl(feedback, '.sh-chip .sh-chip__remove.sh-chip__remove', 'width', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(feedback, '.sh-chip .sh-chip__remove.sh-chip__remove', 'height', 'var(--touch-target)', ctx), true);
  }
});

test('reader drawer scrim uses var(--scrim), outline items scale to --touch-target, and footer CTA line-height tightens', () => {
  const reader = readSheet('ui/document-preview/reader/reader.css');

  assert.deepEqual(
    findDecls(reader, '.reader-scrim', 'background').map((d) => d.value),
    ['var(--scrim)'],
    '.reader-scrim uses var(--scrim)',
  );
  assert.equal(hasDecl(reader, '.reader-assist__actions', 'gap', 'var(--space-half) var(--space-2)'), true);
  assert.equal(hasDecl(reader, '.reader-assist__actions .reader-assist__btn', 'line-height', 'var(--lh-tight)'), true);

  for (const ctx of [/@container reader \(max-width:\s*899\.98px\)/, /@container study \(max-width:\s*768px\)/, /@media \(pointer:\s*coarse\)/]) {
    assert.equal(hasDecl(reader, '.reader-outline__twisty', 'width', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(reader, '.reader-outline__twisty', 'min-height', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(reader, '.reader-outline__link', 'min-height', 'var(--touch-target)', ctx), true);
    assert.equal(hasDecl(reader, '.reader-outline__filter .reader-outline__filter-input', 'min-height', 'var(--touch-target)', ctx), true);
  }
});

test('rendered components emit the exact classes targeted by the drawer and touch-target rules', async () => {
  const uiMod = await loadUi(`
    export { Button, IconButton, SegmentedControl, Chip } from './ui/components/index.js';
    export { default as OutlinePanel } from './ui/document-preview/reader/OutlinePanel.jsx';
    export { OutlineAssistView } from './ui/document-preview/reader/OutlineAssist.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  uiMod.setUiLanguage('zh');
  const h = React.createElement;

  const smBtn = renderToStaticMarkup(h(uiMod.Button, { size: 'sm' }, '确定'));
  assert.match(smBtn, /class="[^"]*\bsh-btn\b[^"]*\bsh-btn--sm\b/);

  const seg = renderToStaticMarkup(h(uiMod.SegmentedControl, {
    label: '视图',
    value: 'a',
    size: 'xs',
    options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }],
    onChange: () => {},
  }));
  assert.match(seg, /class="[^"]*\bsh-seg\b[^"]*\bsh-seg--xs\b/);
  assert.match(seg, /class="[^"]*\bsh-seg__item\b/);

  const chip = renderToStaticMarkup(h(uiMod.Chip, { size: 'sm', onClick: () => {}, onRemove: () => {} }, '标签'));
  assert.match(chip, /class="[^"]*\bsh-chip\b[^"]*\bsh-chip--sm\b/);
  assert.match(chip, /class="[^"]*\bsh-chip__main\b/);
  assert.match(chip, /class="[^"]*\bsh-chip__remove\b/);

  const outline = renderToStaticMarkup(h(uiMod.OutlinePanel, {
    items: [
      { id: 'c1', title: '第一章', depth: 0, children: 1 },
      { id: 's1', title: '第一节', depth: 1, parent: 'c1', children: 0 },
    ],
    activeId: 's1',
    onJump: () => {},
    footer: h(uiMod.OutlineAssistView, {
      state: { phase: 'idle' },
      saved: null,
      stale: false,
      onStart: () => {},
    }),
  }));
  assert.match(outline, /class="[^"]*\breader-outline__twisty\b/);
  assert.match(outline, /class="[^"]*\breader-outline__link\b/);
  assert.match(outline, /class="[^"]*\breader-outline__foot\b/);
  assert.match(outline, /class="[^"]*\breader-assist__actions\b/);
  assert.match(outline, /class="[^"]*\breader-assist__btn\b/);
});
