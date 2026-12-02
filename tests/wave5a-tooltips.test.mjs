import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readText } from '../scripts/qa/css-tools.mjs';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

// UI wave 5A, #86: information that only a title attribute carried (the board's due date, the chart tips) goes through the shared Tooltip.
const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: {
    contents: `export { default as BoardCard } from './ui/board/Card.jsx'; export { setUiLanguage } from './ui/i18n.js'; export * as dismiss from './ui/components/use-dismiss.js';`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react-dom'],
  loader: { '.css': 'text' },
  logLevel: 'silent',
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
const { BoardCard, setUiLanguage, dismiss } = mod.exports;

const column = { id: 'todo', title: '待办', done: false, cardIds: ['a'] };
const renderBoardCard = (due) => {
  setUiLanguage('zh');
  return renderToStaticMarkup(React.createElement(BoardCard, {
    card: { id: 'a', title: '期末复习', note: '', due, labels: [], createdAt: '2026-10-01T08:00:00.000Z', updatedAt: '2026-10-01T08:00:00.000Z' },
    column,
    columns: [column],
    index: 0,
    count: 1,
    today: '2026-10-02',
    library: { courses: [], decks: [], sources: [], notes: [], skeletons: [] },
    onToggleDone() {},
    onEdit() {},
    onAction() {},
  }));
};

test('the due chip explains its date in a Tooltip: focusable, described by it, no title attribute', () => {
  const html = renderBoardCard('2026-10-19');
  const chip = html.match(/<span[^>]*class="board-due[^"]*"[^>]*>/)[0];
  assert.doesNotMatch(chip, /title=/);
  assert.match(chip, /tabindex="0"/);
  const described = chip.match(/aria-describedby="([^"]+)"/)[1];
  assert.match(html, new RegExp(`<span id="${described.replace(/:/g, '\\:')}" role="tooltip"[^>]*>2026-10-19 · 17 天后</span>`));
});

test('the chart tip is the shared tooltip surface: rendered points use sh-popover/sh-tooltip and charts.css defines no tooltip of its own', async () => {
  const ui = await loadInteractiveUi(`
    export { TrendPanel } from './ui/charts/DashboardCharts.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { TrendPanel, setUiLanguage: setInteractiveLang } = ui.exports;
  setInteractiveLang('zh');

  await withBrowserGlobals(async () => {
    const trend = [
      { date: '2026-10-01', gradedAvg: 1.5, gradedCount: 2, selfAvg: null, selfCount: 0 },
      { date: '2026-10-02', gradedAvg: 4.9, gradedCount: 3, selfAvg: null, selfCount: 0 },
    ];
    const mounted = ui.mount(() => ui.React.createElement(TrendPanel, { trend, today: '2026-10-02' }));
    try {
      const hits = mounted.findAll((node) => node.type === 'rect' && node.props?.className === 'dash-hit');
      assert.equal(hits.length, 2, 'both studied days expose interactive chart hit targets');

      // Low-score point (y >= 64): opens above the point with the shared tooltip surface classes.
      await mounted.act(() => hits[0].props.onMouseEnter());
      const aboveTip = mounted.find((node) => node.type === 'div' && typeof node.props?.className === 'string' && node.props.className.includes('sh-tooltip--point'));
      assert.ok(aboveTip, 'hovering a chart point renders the shared tooltip surface');
      const aboveClasses = new Set(aboveTip.props.className.split(/\s+/));
      assert.ok(aboveClasses.has('sh-popover'), 'chart tip uses sh-popover surface');
      assert.ok(aboveClasses.has('sh-tooltip'), 'chart tip uses sh-tooltip base');
      assert.ok(aboveClasses.has('sh-tooltip--point'), 'chart tip uses sh-tooltip--point layout');
      assert.equal(aboveClasses.has('is-below'), false, 'lower point opens above without is-below');
      assert.equal(aboveTip.props['aria-hidden'], 'true');

      // High-score point near the top of the chart (y < 64): flips below the point with is-below.
      await mounted.act(() => hits[1].props.onMouseEnter());
      const belowTip = mounted.find((node) => node.type === 'div' && typeof node.props?.className === 'string' && node.props.className.includes('sh-tooltip--point'));
      assert.ok(belowTip, 'hovering a top-edge point renders the chart tip');
      assert.ok(belowTip.props.className.split(/\s+/).includes('is-below'), 'near the top of the chart the tip opens under the point');
    } finally {
      mounted.unmount();
    }
  });

  // CSS AST guarantees: charts.css owns no tooltip surface rules, and overlays.css keeps .sh-tooltip--point layout-only.
  const chartsAst = parseCss(readText('ui/charts/charts.css'));
  const chartTooltipSelectors = chartsAst.blocks
    .map((block) => block.selector)
    .filter((selector) => /dash-tip|\.sh-tooltip/.test(selector));
  assert.deepEqual(
    chartTooltipSelectors,
    [],
    'the chart tip keeps no rule of its own in ui/charts/charts.css: surface and layout live in ui/components/overlays.css',
  );

  const overlaysAst = parseCss(readText('ui/components/overlays.css'));
  const pointDecls = overlaysAst.declarations.filter((d) => d.ctx.at(-1) === '.sh-tooltip--point');
  assert.ok(pointDecls.length > 0, 'overlays.css defines .sh-tooltip--point');
  const forbiddenSurfaceProps = new Set(['border', 'border-radius', 'background', 'box-shadow', 'z-index']);
  for (const decl of pointDecls) {
    assert.equal(
      forbiddenSurfaceProps.has(decl.prop),
      false,
      `.sh-tooltip--point must inherit ${decl.prop} from .sh-popover/.sh-tooltip rather than redeclaring it`,
    );
  }
  const belowDecls = overlaysAst.declarations.filter((d) => d.ctx.at(-1) === '.sh-tooltip--point.is-below');
  assert.ok(
    belowDecls.some((d) => d.prop === 'transform'),
    '.sh-tooltip--point.is-below repositions the tip under the point',
  );
});

function createDocumentHarness() {
  const listeners = new Map();
  let selectPopupOpen = false;
  const doc = {
    body: { contains: () => false },
    documentElement: { contains: () => false, style: {}, dataset: {} },
    head: { appendChild() {} },
    createElement: () => ({ style: {}, remove() {}, setAttribute() {} }),
    querySelector(selector) {
      return selectPopupOpen && selector.includes('.sh-pop__popup') ? {} : null;
    },
    addEventListener(type, fn, capture = false) {
      const list = listeners.get(type) || [];
      list.push({ fn, capture: Boolean(capture) });
      listeners.set(type, list);
    },
    removeEventListener(type, fn, capture = false) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.findIndex((entry) => entry.fn === fn && entry.capture === Boolean(capture));
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  const dispatch = (type, event) => {
    for (const entry of [...(listeners.get(type) || [])]) {
      entry.fn(event);
      if (event.stopped) break;
    }
  };
  return {
    doc,
    dispatch,
    setSelectPopupOpen(value) { selectPopupOpen = Boolean(value); },
  };
}

function escapeEvent(target) {
  return {
    key: 'Escape',
    target,
    defaultPrevented: false,
    stopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
  };
}

test('WCAG 1.4.13 (#1174): Tooltip dismisses on Escape regardless of focus/pointer and closes only the topmost card when stacked', async () => {
  assert.equal(typeof dismiss.registerDismiss, 'function', 'use-dismiss exports registerDismiss');

  // 1. Default useDismiss (Popover/Menu) ignores Escape when focus is on an unrelated element elsewhere.
  const harness = createDocumentHarness();
  const anchorA = { contains: (node) => node === anchorA };
  const elsewhere = { contains: () => false };
  const closedPopover = [];
  const offPop = dismiss.registerDismiss({
    getLatest: () => ({ refs: anchorA, onClose: (reason) => closedPopover.push(reason) }),
    doc: harness.doc,
  });
  harness.dispatch('keydown', escapeEvent(elsewhere));
  assert.deepEqual(closedPopover, [], 'default dismiss still ignores Escape from unrelated focused elements');
  offPop();

  // 2. Real mounted Tooltips delegate Escape through the shared useDismiss stack with escapeAnywhere: true:
  //    - open Select popups keep Escape precedence;
  //    - Escape from an unrelated focused element closes ONLY the topmost Tooltip;
  //    - the next Escape closes the Tooltip underneath.
  const ui = await loadInteractiveUi(`
    export { default as Tooltip } from './ui/components/Tooltip.jsx';
  `);
  const { Tooltip } = ui.exports;

  const docHarness = createDocumentHarness();
  await withBrowserGlobals(async () => {
    const mounted = ui.mount(() => ui.React.createElement(
      'div',
      null,
      ui.React.createElement(Tooltip, { content: 'First tooltip', forceOpen: true }, ui.React.createElement('button', { type: 'button' }, 'A')),
      ui.React.createElement(Tooltip, { content: 'Second tooltip', forceOpen: true }, ui.React.createElement('button', { type: 'button' }, 'B')),
    ));
    try {
      const tooltips = () => mounted.findAll((node) => node.type === 'span' && node.props?.role === 'tooltip');
      assert.deepEqual(tooltips().map((node) => Boolean(node.props.hidden)), [false, false], 'both mounted tooltips start visible');

      // Select popup takes precedence over tooltips.
      docHarness.setSelectPopupOpen(true);
      await mounted.act(() => docHarness.dispatch('keydown', escapeEvent(elsewhere)));
      assert.deepEqual(tooltips().map((node) => Boolean(node.props.hidden)), [false, false], 'open Select popup owns Escape first');
      docHarness.setSelectPopupOpen(false);

      // First Escape from an unrelated target closes ONLY the topmost tooltip (Second tooltip).
      const firstEsc = escapeEvent(elsewhere);
      await mounted.act(() => docHarness.dispatch('keydown', firstEsc));
      assert.equal(firstEsc.defaultPrevented, true);
      assert.equal(firstEsc.stopped, true);
      assert.deepEqual(tooltips().map((node) => Boolean(node.props.hidden)), [false, true], 'first Escape closes only the topmost stacked Tooltip even when focus is elsewhere');

      // Second Escape closes the tooltip underneath (First tooltip).
      const secondEsc = escapeEvent(elsewhere);
      await mounted.act(() => docHarness.dispatch('keydown', secondEsc));
      assert.equal(secondEsc.defaultPrevented, true);
      assert.equal(secondEsc.stopped, true);
      assert.deepEqual(tooltips().map((node) => Boolean(node.props.hidden)), [true, true], 'second Escape closes the Tooltip underneath');
    } finally {
      mounted.unmount();
    }
  }, { document: docHarness.doc });
});
