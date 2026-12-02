import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ROOT, parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';

const read = (file) => readFileSync(join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const declsOf = (file) => parseCss(read(file)).declarations;
const propOf = (file, selector, prop) => declsOf(file).find((d) => d.ctx.at(-1) === selector && d.prop === prop)?.value;

const ui = await loadUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { default as DeckTree } from './ui/study-map/DeckTree.jsx';
  export { default as SidebarNav } from './ui/app/SidebarNav.jsx';
`);

test('folder rows render play and menu width spacers instead of hardcoded margin offsets (#1978)', () => {
  const deck = { id: 'd1', title: '进程调度', available: 10, course: '操作系统' };
  const progress = { d1: { total: 10, mastered: 4, familiar: 2, learning: 2, weak: 1, fresh: 1, counts: { new: 1, weak: 1, learning: 2, familiar: 2, mastered: 4 }, topics: [] } };
  const tree = { selected: new Set(), expanded: new Set(['folder:操作系统']), toggleOpen: () => {}, toggleSelect: () => {} };
  const actions = { start: () => {}, confirmStart: () => {}, resume: () => {}, manage: () => {}, archiveDeck: () => {} };
  const html = renderToStaticMarkup(inApp(ui, React.createElement(ui.DeckTree, {
    data: { focus: { course: '' }, decks: [deck], courses: [] },
    folders: [['操作系统', [deck]]],
    tree,
    query: '',
    showArchived: false,
    singleCourse: false,
    inFocus: () => false,
    parkedByName: new Map(),
    progress,
    runFor: () => null,
    actions,
  }), { data: { focus: { course: '' }, decks: [deck] } }));

  assert.match(html, /class="map-play map-row__spacer" aria-hidden="true"/);
  assert.match(html, /class="map-menu-spacer" aria-hidden="true"/);
  assert.equal(propOf('ui/study-map/catalog.css', '.folder-row > .mastery', 'margin-right'), undefined);
});

test('SidebarNav hides zero board count while displaying positive counts (#1978)', () => {
  const renderNav = (boardCount) => renderToStaticMarkup(inApp(ui, React.createElement(ui.SidebarNav, {
    alert: null,
    reason: '',
    tasks: { running: 0, unseen: 0, failed: 0, total: 0 },
  }), {
    data: { decks: [], sources: [], contexts: {}, features: {} },
    app: {
      nav: { navPage: 'board', pageTarget: null, page: 'board', navigate: () => {} },
      board: { count: boardCount },
      shell: { navDrawer: false },
      session: { run: null },
      intents: { resumeOrStart: () => {} },
      core: { notify: () => {}, call: async () => ({}) },
    },
  }));

  const boardButton = (html) => {
    const start = html.indexOf('data-tour="nav-board"');
    assert.ok(start >= 0, 'nav-board button rendered');
    return html.slice(start, html.indexOf('</button>', start));
  };

  const zeroHtml = renderNav(0);
  assert.doesNotMatch(boardButton(zeroHtml), /nav-count/, 'zero board count must not render a 0 badge');

  const threeHtml = renderNav(3);
  assert.match(boardButton(threeHtml), /<span class="nav-count">3<\/span>/);
});

test('catalog toolbar, mastery legend, muted hierarchy and sidebar CSS match #1978 contract', () => {
  // Catalog secondary text & mastery percentage step down from --fs-md to --fs-sm.
  assert.equal(propOf('ui/study-map/catalog.css', '.map-name small', 'font-size'), 'var(--fs-sm)');
  assert.equal(propOf('ui/study-map/catalog.css', '.map-name small', 'font-weight'), 'var(--fw-regular)');
  assert.equal(propOf('ui/study-map/catalog.css', '.mastery-value', 'font-size'), 'var(--fs-sm)');

  // Search box and Archived switch align in height and corner radius; legend is --fs-sm.
  assert.equal(propOf('ui/study-map/catalog.css', '.map-tools .map-tools__search', 'height'), 'var(--space-7)');
  assert.equal(propOf('ui/study-map/catalog.css', '.map-tools__archived', 'min-height'), 'var(--space-7)');
  assert.equal(propOf('ui/study-map/catalog.css', '.map-tools__archived', 'border-radius'), 'var(--radius-sm)');
  assert.equal(propOf('ui/study-map/catalog.css', '.map-legend', 'font-size'), 'var(--fs-sm)');

  // Five mastery colors use softened semantic swatch tokens instead of saturated raw status tokens.
  assert.equal(propOf('ui/study-map/catalog.css', '.lv-weak', 'background'), 'var(--bad-solid)');
  assert.equal(propOf('ui/study-map/catalog.css', '.lv-learning', 'background'), 'var(--warn-solid)');
  assert.equal(propOf('ui/study-map/catalog.css', '.lv-familiar', 'background'), 'var(--ok-mid)');
  assert.equal(propOf('ui/study-map/catalog.css', '.lv-mastered', 'background'), 'var(--ok-solid)');

  // Sidebar count reduced, active state simplified (2px edge bar + medium weight, no stacked pill fill), footer has top hairline, .brand small defined once.
  assert.equal(propOf('ui/shell.css', '.nav-count', 'font-size'), 'var(--fs-sm)');
  assert.equal(propOf('ui/shell.css', '.nav[aria-current="page"]', 'font-weight'), 'var(--fw-medium)');
  assert.equal(propOf('ui/shell.css', '.nav-mark', 'background'), 'transparent');
  assert.equal(propOf('ui/shell.css', '.sidebar-bottom .nav[aria-current="page"]', 'background'), 'transparent');
  assert.equal(declsOf('ui/shell.css').find((d) => /\.nav-mark::before/.test(d.ctx.at(-1) || '') && d.prop === 'width')?.value, '2px');
  assert.equal(propOf('ui/shell.css', '.sidebar-bottom', 'border-top'), '1px solid var(--line-soft)');
  const brandSmallFontSizes = declsOf('ui/shell.css').filter(
    (d) => !d.ctx.some((c) => c.startsWith('@media') || c.startsWith('@container')) && /\.brand small$/.test(d.ctx.at(-1) || '') && d.prop === 'font-size',
  );
  assert.equal(brandSmallFontSizes.length, 1, 'base .brand small has a single non-duplicated definition');
});
