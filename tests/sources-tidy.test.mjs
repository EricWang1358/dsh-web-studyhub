// The 资料 page and the 添加资料 dialog, tidied (#1081, #1083, #1085): one box per purpose, one add icon, no reserved blank under a narrow row, and the
// course scope and the filter as one small form.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { readText } from '../scripts/qa/css-tools.mjs';
import { ICON_PATHS } from '../ui/components/icon-paths.js';
import { FINDER_ENTRIES } from '../ui/finder/entries.js';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const m = await loadUi(`
  export { default as FileDrop } from './ui/components/FileDrop.jsx';
  export { default as ImportHub } from './ui/ImportHub.jsx';
  export { default as Sources, DocumentRow, ROWS_NARROW } from './ui/Sources.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const h = React.createElement;
const noop = () => {};
const splitSelectors = (prelude = '') => prelude.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
const declsMatching = (declarations, selectorPred, { containerOnly = false, insideMedia = null } = {}) =>
  declarations.filter((d) => {
    if (containerOnly && !d.ctx.some((c) => c.startsWith('@container'))) return false;
    if (insideMedia && !d.ctx.some((c) => c.includes(insideMedia))) return false;
    const sel = d.ctx.at(-1) || '';
    return splitSelectors(sel).some((part) => selectorPred(part));
  });

const makeStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

const sampleSourcesData = ({
  sources = [
    { id: 's1', documentId: 'doc-1', title: 'Lecture 1', format: 'pdf', chars: 1200, courses: ['OS'], createdAt: '2026-10-01T00:00:00Z' },
    { id: 's2', documentId: 'doc-2', title: 'Lecture 2', format: 'md', chars: 800, courses: ['DB'], createdAt: '2026-10-02T00:00:00Z' },
    { id: 's3', documentId: 'doc-3', title: 'Archived Doc', format: 'txt', chars: 300, courses: ['OS'], archived: true, createdAt: '2026-10-03T00:00:00Z' },
  ],
  coverage = {},
  companion = false,
} = {}) => ({
  root: '/lib-tidy',
  sources,
  decks: [],
  jobs: [],
  courses: companion ? [{ name: 'OS', companions: [{ id: 'comp-1', title: 'OS Companion', slideCount: 10 }] }] : [{ name: 'OS' }, { name: 'DB' }],
  focus: { course: '*', courses: [{ name: 'OS' }, { name: 'DB' }] },
  settings: {},
  modelReady: true,
  materialCoverage: coverage,
  materialMastery: { 'source:s1': { document: { total: 2, weak: 1, due: 1 } } },
});

test('#1081: the compact drop zone has one add icon, the upload on its button, as 添加资料 has', () => {
  const markup = renderToStaticMarkup(h(m.FileDrop, { compact: true, multiple: true, onFiles: noop }));
  assert.doesNotMatch(markup, /sh-drop__icon/, 'no second, round upload icon beside the button');
  assert.ok(markup.includes(ICON_PATHS.upload.slice(0, 40)), 'the button shows the upload icon');
  assert.ok(!markup.includes(ICON_PATHS.plus.slice(0, 40)), 'no plus on 选择文件');
});

test('#1081: where the files go is a line of text in the dialog, not a box', async () => {
  const { declarations } = parseCss(readText('ui/import-hub.css'));
  const courseDecls = declsMatching(declarations, (s) => /(?:^|\s)\.import-hub__course$/.test(s));
  assert.ok(courseDecls.length > 0, '.import-hub__course exists in import-hub.css');
  assert.deepEqual(
    courseDecls.filter((d) => /^(?:border|background)(?:-|$)/.test(d.prop)),
    [],
    'the course line has no border or fill',
  );

  m.setUiLanguage('zh');
  const zhHtml = renderToStaticMarkup(inApp(m, h(m.ImportHub, {
    data: { focus: { course: '', courses: [] }, courses: [] },
    course: '',
  })));
  assert.match(zhHtml, /<div class="import-hub__course"><p class="import-hub__chip"><strong>归入：未分类<\/strong>/, 'no course chosen says where the files go, not a bare 未分类');
  assert.match(zhHtml, />更改<\/button>/);

  m.setUiLanguage('en');
  try {
    const enHtml = renderToStaticMarkup(inApp(m, h(m.ImportHub, {
      data: { focus: { course: '', courses: [] }, courses: [] },
      course: '',
    })));
    assert.match(enHtml, /<strong>Filed under: Uncategorised<\/strong>/);
  } finally {
    m.setUiLanguage('zh');
  }
});

test('#1083: the index badge has one place on every row, the status line, in a slot of a real width; the row width is decided in one place', async () => {
  assert.equal(typeof m.ROWS_NARROW, 'number');
  assert.ok(m.ROWS_NARROW > 0);

  // CSS layout contracts via parseCss AST
  const sourcesCss = parseCss(readText('ui/sources.css'));
  const pageCss = parseCss(readText('ui/sources-page.css'));

  assert.deepEqual(
    sourcesCss.blocks.filter((b) => b.prelude.startsWith('@container')),
    [],
    'sources.css follows .is-narrow; no @container width rule of its own',
  );
  assert.deepEqual(
    declsMatching(pageCss.declarations, (s) => /\.index-badge__full|\.source-main\s+small/.test(s), { containerOnly: true }),
    [],
    'no 资料 row rule inside @container follows the window width',
  );

  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /\.source-doc__status\s*>\s*\.source-doc__index$/.test(s))
      .some((d) => d.prop === 'min-width' && d.value === 'var(--index-slot)'),
    'the slot is never narrower than --index-slot, so a long button line cannot crush it',
  );
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /\.source-doc__line\s*>\s*\.source-doc__status$/.test(s))
      .some((d) => d.prop === 'grid-column' && d.value === 'text-start / -1'),
    'the status line runs under the actions too: hidden actions never narrow it',
  );
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /(?:^|\s)\.source-doc__line$/.test(s))
      .some((d) => d.prop === 'grid-template-columns' && d.value === '[text-start] minmax(0, 1fr) [text-end] fit-content(50%)'),
    'a content-sized column, capped at half the row',
  );
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /\.source-doc__line\s*>\s*\.source-doc__actions$/.test(s))
      .some((d) => d.prop === 'flex-wrap' && d.value === 'nowrap'),
    'one line of buttons, never one alone on a line',
  );
  const actionDecls = declsMatching(sourcesCss.declarations, (s) => /\.source-doc__actions\s+\.source-doc__action$/.test(s));
  for (const [prop, value] of [['white-space', 'normal'], ['word-break', 'keep-all'], ['text-wrap', 'pretty'], ['text-align', 'start']]) {
    assert.ok(actionDecls.some((d) => d.prop === prop && d.value === value), `.source-doc__action has ${prop}: ${value}`);
  }
  assert.deepEqual(
    declsMatching(sourcesCss.declarations, (s) => /\.source-doc__actions?/.test(s))
      .filter((d) => d.prop === 'overflow-wrap' && d.value === 'anywhere'),
    [],
    'no button is squeezed into a column of letters',
  );
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /\.source-doc__actions$/.test(s))
      .some((d) => d.prop === 'justify-content' && d.value === 'safe flex-end'),
    'a narrow row never pushes a button out past its start',
  );
  assert.deepEqual(
    sourcesCss.declarations.filter((d) =>
      d.ctx.some((c) => c.includes('@media (hover: hover) and (pointer: fine)'))
      && (/source-doc__actions/.test(d.ctx.at(-1) || '') || d.prop === '--source-doc-veil' || d.value.includes('--source-doc-veil'))),
    [],
    'hover only tints the row: no actions laid over it',
  );
  assert.deepEqual(
    declsMatching(sourcesCss.declarations, (s) => /(?:^|\s)\.source-doc__actions$/.test(s))
      .filter((d) => (d.prop === 'position' && d.value === 'absolute') || (d.prop === 'opacity' && d.value === '0')),
    [],
    'no overlay, no hidden actions',
  );
  assert.deepEqual(
    sourcesCss.declarations.filter((d) => d.value.includes('var(--bg-canvas) var(--space-8)')),
    [],
    'no fade painted in a fixed colour',
  );
  assert.deepEqual(
    sourcesCss.declarations.filter((d) => d.prop === 'max-width' && d.value === '45%'),
    [],
    'the facts line has no fixed cap that cuts a line that fits',
  );
  const rowBadgeDecls = declsMatching(pageCss.declarations, (s) => /\.source-doc__index\s+\.index-badge__text$/.test(s));
  assert.ok(rowBadgeDecls.some((d) => d.prop === 'white-space' && d.value === 'nowrap'));
  assert.ok(rowBadgeDecls.some((d) => d.prop === 'text-overflow' && d.value === 'ellipsis'));

  // Rendered DocumentRow DOM contracts: indexSlot placement, actions order, single row action + 更多 items
  const docItem = {
    key: 'doc-1',
    documentId: 'doc-1',
    title: 'OS Notes',
    format: 'pdf',
    chars: 1200,
    courses: ['OS'],
    usedBy: [],
    warnings: [],
    archived: false,
    sourceIds: ['s1'],
    pages: [{ sourceId: 's1', page: 1, chars: 1200 }],
    chapters: [],
  };
  const rowActions = {
    open: noop, select: noop, generate: noop, archive: noop, remove: noop,
    changeCourse: noop, moveFolder: noop, segment: noop, rename: () => ({ save: noop, restore: noop }),
    pin: noop, pinMove: noop, buildIndex: noop, openSettings: noop,
  };
  const renderRow = (extra = {}) => renderToStaticMarkup(inApp(m, h(m.DocumentRow, {
    item: docItem,
    source: { id: 's1', documentId: 'doc-1', title: 'OS Notes', format: 'pdf', chars: 1200, courses: ['OS'] },
    actions: rowActions,
    canGenerate: true,
    canPractice: true,
    canRename: true,
    slot: true,
    indexInfo: { state: 'partial', indexed: 1, total: 2, label: '已索引 1/2 页' },
    ...extra,
  })));

  const genRowHtml = renderRow({ topUp: false });
  assert.equal((genRowHtml.match(/class="source-doc__index"/g) || []).length, 1, 'indexSlot is drawn once');
  const actionsIdx = genRowHtml.indexOf('<div class="source-doc__actions">');
  const statusIdx = genRowHtml.indexOf('<div class="source-doc__status">');
  const indexIdx = genRowHtml.indexOf('<span class="source-doc__index">');
  assert.ok(actionsIdx > 0 && statusIdx > actionsIdx, 'the actions come before the status line in the DOM');
  assert.ok(indexIdx > statusIdx, 'indexSlot sits inside .source-doc__status');
  assert.match(genRowHtml, /class="[^"]*source-doc__action"[^>]*>从这份资料出题/, 'one action beside title: 从这份资料出题');
  assert.doesNotMatch(genRowHtml, /source-doc__rename/, 'no pencil rename button on the row');
  assert.match(genRowHtml, /class="source-row-menu"[\s\S]*重命名…/, 'rename stays in 更多');
  assert.match(genRowHtml, /class="sh-popover-anchor source-doc__facts-tip"/, 'cut courses tooltip anchor is rendered');

  const topUpRowHtml = renderRow({
    topUp: true,
    coverage: { leaves: 4, covered: 2, hasTopUpTarget: true },
    companionTarget: { companionId: 'comp-1', course: 'OS', slide: 1, anchor: '#1', label: 'OS Companion' },
  });
  const menuHtml = topUpRowHtml.slice(topUpRowHtml.indexOf('<div class="source-row-menu">'));
  const directActionsHtml = topUpRowHtml.slice(topUpRowHtml.indexOf('<div class="source-doc__actions">'), topUpRowHtml.indexOf('<details class="source-row-actions">'));
  assert.match(directActionsHtml, /data-document-topup-open/, '补题 is the one action beside the title when offered');
  assert.doesNotMatch(directActionsHtml, /从这份资料出题/, '从这份资料出题 moves into 更多 when 补题 is shown');
  assert.match(menuHtml, /从这份资料出题/, '从这份资料出题 is in 更多 when 补题 is shown');
  assert.equal((topUpRowHtml.match(/打开交互伴学页/g) || []).length, 1, '打开交互伴学页 appears once');
  assert.match(menuHtml, /打开交互伴学页/, 'interactive companion lives in 更多');

  // Interactive column-width measurement: useNarrow(pageRef, ROWS_NARROW, { content: true }) toggles .is-narrow and .is-tight
  const interactive = await loadInteractiveUi(`
    export { default as Sources, ROWS_NARROW } from './ui/Sources.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { ToastContext } from './ui/components/index.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const hi = interactive.React.createElement;
  interactive.exports.setUiLanguage('zh');

  const prevLocalStorage = globalThis.localStorage;
  globalThis.localStorage = makeStorage();
  const observers = [];
  let sectionEl = null;
  let currentWidth = m.ROWS_NARROW + 100; // wide enough with 40px horizontal padding
  const stubCall = async (action) => (action === 'search.index.coverage' ? { canIndex: false, documents: {} } : {});

  try {
    await withBrowserGlobals(async () => {
      globalThis.ResizeObserver = class {
        constructor(cb) { this.cb = cb; observers.push(cb); }
        observe(el) {
          if (el?.tagName === 'SECTION') {
            sectionEl = el;
            el.clientWidth = currentWidth;
          }
        }
        unobserve() {}
        disconnect() {}
      };
      const data = sampleSourcesData();
      const mounted = interactive.mount(() => hi(
        interactive.exports.StudyServicesContext.Provider,
        { value: { call: stubCall, act: async () => ({}), busy: false, notify: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop } },
        hi(
          interactive.exports.AppContext.Provider,
          { value: { data, core: { call: stubCall, act: async () => ({}), busy: false, notify: noop, setError: noop } } },
          hi(
            interactive.exports.ToastContext.Provider,
            { value: { success: noop, info: noop, warning: noop, error: noop, show: noop, dismiss: noop } },
            hi(interactive.exports.Sources, {
              data, setModal: noop, sourceForm: null, openAgent: noop, onGenerate: noop, onPractice: noop,
              onOpenSources: noop, onLegacyRetry: noop, onOpenSettings: noop, onBuildIndex: noop,
            }),
          ),
        ),
      ));
      try {
        await mounted.flush();
        await mounted.act(() => {
          for (const cb of observers) cb([]);
        });
        const sectionNode = mounted.find((n) => n.type === 'section' && String(n.props?.className || '').includes('sources-page'));
        assert.ok(sectionNode, 'Sources mounts <section class="page sources-page">');
        assert.doesNotMatch(sectionNode.props.className, /\bis-narrow\b/);
        assert.doesNotMatch(sectionNode.props.className, /\bis-tight\b/);

        // Content box = clientWidth (m.ROWS_NARROW + 30) - padding (20 + 20) = ROWS_NARROW - 10 < ROWS_NARROW -> is-narrow only
        currentWidth = m.ROWS_NARROW + 30;
        if (sectionEl) sectionEl.clientWidth = currentWidth;
        await mounted.act(() => {
          for (const cb of observers) cb([]);
        });
        const narrowNode = mounted.find((n) => n.type === 'section' && String(n.props?.className || '').includes('sources-page'));
        assert.match(narrowNode.props.className, /\bis-narrow\b/, 'page column < ROWS_NARROW (after subtracting padding) sets .is-narrow');
        assert.doesNotMatch(narrowNode.props.className, /\bis-tight\b/, 'toolbar stays non-tight above TOOLS_TIGHT');

        // Content box = 440 - 1 = 439 -> both .is-narrow and .is-tight
        currentWidth = 439 + 40;
        if (sectionEl) sectionEl.clientWidth = currentWidth;
        await mounted.act(() => {
          for (const cb of observers) cb([]);
        });
        const tightNode = mounted.find((n) => n.type === 'section' && String(n.props?.className || '').includes('sources-page'));
        assert.match(tightNode.props.className, /\bis-narrow\b/);
        assert.match(tightNode.props.className, /\bis-tight\b/, 'toolbar column < TOOLS_TIGHT sets .is-tight');
      } finally {
        mounted.unmount();
      }
    }, {
      getComputedStyle: () => ({ paddingLeft: '20px', paddingRight: '20px', columnGap: '8px', zoom: '1', overflowY: 'auto' }),
    });
  } finally {
    globalThis.localStorage = prevLocalStorage;
  }
});

test('#1083: the header keeps 添加资料 last on the title row and shows the other actions only when they fit', async () => {
  const interactive = await loadInteractiveUi(`
    export { default as Sources } from './ui/Sources.jsx';
    export { useRowFit } from './ui/use-row-fit.js';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { ToastContext } from './ui/components/index.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const hi = interactive.React.createElement;
  interactive.exports.setUiLanguage('zh');

  // 1. Direct useRowFit runtime check: never eagerly flips fits to true before measurement
  await withBrowserGlobals(async () => {
    let rowWidth = 300;
    const titleWidth = 100;
    let probeWidth = 220;
    const rowEl = {
      firstElementChild: { getBoundingClientRect: () => ({ width: titleWidth, left: 0, right: titleWidth, top: 0, bottom: 32, height: 32 }) },
      getBoundingClientRect: () => ({ width: rowWidth, left: 0, right: rowWidth, top: 0, bottom: 40, height: 40 }),
    };
    const probeEl = {
      getBoundingClientRect: () => ({ width: probeWidth, left: 0, right: probeWidth, top: 0, bottom: 32, height: 32 }),
    };
    const obsCallbacks = [];
    const containerRef = { current: { querySelector: (sel) => (sel === '.row' ? rowEl : sel === '.probe' ? probeEl : null) } };

    // Need ResizeObserver in window overrides
    const prevRo = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb) { obsCallbacks.push(cb); }
      observe() {}
      disconnect() {}
    };
    try {
      const hook = interactive.mountHook(
        ({ rowSel, probeSel }) => interactive.exports.useRowFit(containerRef, rowSel, probeSel),
        { rowSel: '.row', probeSel: '.probe' },
      );
      assert.equal(hook.current, false, 'measured overflow sets fits=false');

      // Effect re-run while probe selector is missing must NOT flip fits back to true before measuring
      hook.rerender({ rowSel: '.row', probeSel: '.missing' });
      assert.equal(hook.current, false, 'hook never eagerly flips fits back to true before measurement');

      // Now widen the row and re-attach valid probe -> ResizeObserver reports fits=true
      rowWidth = 420;
      probeWidth = 200;
      hook.rerender({ rowSel: '.row', probeSel: '.probe' });
      assert.equal(hook.current, true, 'fits becomes true only once measured to fit');
      hook.unmount();
    } finally {
      globalThis.ResizeObserver = prevRo;
    }
  }, {
    getComputedStyle: () => ({ columnGap: '12px', zoom: '1' }),
  });

  // 2. Full Sources header measurement & menu order + scopeView group label stability during filter
  const prevLocalStorage = globalThis.localStorage;
  globalThis.localStorage = makeStorage();
  const rowObs = [];
  let headerRowWidth = 900;
  const fullProbeWidth = 420;
  const compactProbeWidth = 260;

  const makeBoxEl = (getWidth, extra = {}) => ({
    getBoundingClientRect: () => {
      const w = getWidth();
      return { width: w, left: 0, right: w, top: 0, bottom: 40, height: 40 };
    },
    ...extra,
  });
  const titleEl = makeBoxEl(() => 120);
  const headerRowEl = makeBoxEl(() => headerRowWidth, { firstElementChild: titleEl });
  const fullProbeEl = makeBoxEl(() => fullProbeWidth);
  const compactProbeEl = makeBoxEl(() => compactProbeWidth);

  const stubCall = async (action) => (action === 'search.index.coverage' ? { canIndex: false, documents: {} } : {});
  try {
    await withBrowserGlobals(async () => {
      globalThis.ResizeObserver = class {
        constructor(cb) { rowObs.push(cb); }
        observe(el) {
          if (el?.tagName === 'SECTION') {
            el.clientWidth = 900;
            el.querySelector = (sel) => {
              if (sel === '.sources-page__header .sh-page-header__title-row') return headerRowEl;
              if (sel === '.sources-page__fit:not(.sources-page__fit--compact) > .sh-page-header__actions') return fullProbeEl;
              if (sel === '.sources-page__fit--compact > .sh-page-header__actions') return compactProbeEl;
              return null;
            };
          }
        }
        unobserve() {}
        disconnect() {}
      };
      const data = sampleSourcesData();
      const mounted = interactive.mount(() => hi(
        interactive.exports.StudyServicesContext.Provider,
        { value: { call: stubCall, act: async () => ({}), busy: false, notify: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop } },
        hi(
          interactive.exports.AppContext.Provider,
          { value: { data, core: { call: stubCall, act: async () => ({}), busy: false, notify: noop, setError: noop } } },
          hi(
            interactive.exports.ToastContext.Provider,
            { value: { success: noop, info: noop, warning: noop, error: noop, show: noop, dismiss: noop } },
            hi(interactive.exports.Sources, {
              data, setModal: noop, sourceForm: null, openAgent: noop, onGenerate: noop, onPractice: noop,
              onOpenSources: noop, onLegacyRetry: noop, onOpenSettings: noop, onBuildIndex: noop,
            }),
          ),
        ),
      ));
      try {
        await mounted.flush();
        const headerActions = () => {
          const header = mounted.find((n) => n.type === 'header' && String(n.props?.className || '').includes('sources-page__header'));
          assert.ok(header, 'header is rendered');
          const titleRow = mounted.find((n) => n.type === 'div' && n.props?.className === 'sh-page-header__title-row', header);
          assert.ok(titleRow, 'actionsOnTitleRow renders .sh-page-header__title-row inside <header>');
          const title = mounted.find((n) => n.type === 'h1' && String(n.props?.className || '').includes('sh-page-header__title'), titleRow);
          assert.ok(title, 'title sits inside .sh-page-header__title-row');
          const actions = mounted.find((n) => n.type === 'div' && n.props?.className === 'sh-page-header__actions', titleRow);
          assert.ok(actions, 'actions sit inside .sh-page-header__title-row');
          return actions;
        };
        const fitProbes = () => mounted.findAll((n) => n.type === 'div' && String(n.props?.className || '').includes('sources-page__fit'));

        // Wide header: full actions on title row, 添加资料 last, 全部收起 shown (2 course groups)
        const wideBtns = mounted.findAll((n) => n.type === 'button', headerActions());
        assert.ok(wideBtns.some((b) => textOf(b).includes('已归档（1）')));
        assert.ok(wideBtns.some((b) => textOf(b).includes('全部收起')));
        assert.ok(wideBtns.some((b) => textOf(b).includes('批量整理')));
        assert.ok(textOf(wideBtns.at(-1)).includes('添加资料'), '添加资料 is last on the title row');

        // Hidden probes are aria-hidden + inert and carry no data-tour anchor
        const probes = fitProbes();
        assert.equal(probes.length, 2);
        for (const probe of probes) {
          assert.equal(probe.props['aria-hidden'], 'true');
          assert.equal(probe.props.inert, true);
          assert.equal(mounted.findAll((n) => n.props?.['data-tour'] === 'sources-archived', probe).length, 0);
        }

        // Narrow enough that full actions overflow, but compact + organizeBeside still fit
        headerRowWidth = 460;
        await mounted.act(() => {
          for (const cb of rowObs) cb([]);
        });
        const midActions = headerActions();
        const midButtons = mounted.findAll((n) => n.type === 'button', midActions);
        assert.ok(textOf(midButtons[0]).includes('更多'), 'compact header puts 更多 first');
        assert.ok(midButtons.some((b) => textOf(b).includes('批量整理')), '批量整理 stands beside 更多 when measured to fit');
        assert.ok(textOf(midButtons.at(-1)).includes('添加资料'), '添加资料 stays last at the right edge');
        const midMenu = mounted.find((n) => n.props?.['data-tour'] === 'sources-archived', midActions);
        assert.ok(midMenu, 'live 更多 carries data-tour="sources-archived"');
        assert.deepEqual(
          midMenu.props.items.map((item) => item.id),
          ['archived', 'groups', 'companions'],
          'menu order keeps archived, groups, companions when organize stands beside',
        );

        // Even narrower: organizeBeside also overflows -> organize moves into 更多
        headerRowWidth = 340;
        await mounted.act(() => {
          for (const cb of rowObs) cb([]);
        });
        const tightMenu = mounted.find((n) => n.props?.['data-tour'] === 'sources-archived', headerActions());
        assert.deepEqual(
          tightMenu.props.items.map((item) => item.id),
          ['archived', 'groups', 'companions', 'organize'],
          'compact menu holds archived, groups, companions, organize in order',
        );

        // Narrowing via 只看待巩固 leaves 1 group visible while keeping 全部收起 in the header/menu (named by scope, not filter)
        const toolsToggle = mounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('sources-tools-toggle'));
        await mounted.act(() => click(toolsToggle));
        const reviewBtn = mounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('sources-view-bar__review'));
        await mounted.act(() => click(reviewBtn));
        const filteredMenu = mounted.find((n) => n.props?.['data-tour'] === 'sources-archived', headerActions());
        const groupItem = filteredMenu.props.items.find((item) => item.id === 'groups');
        assert.ok(groupItem, 'manyGroups stays true when narrowing leaves 1 group');
        assert.equal(groupItem.label, '全部收起', 'allOpen stays named by scope, not the filter');
      } finally {
        mounted.unmount();
      }
    }, {
      getComputedStyle: () => ({ paddingLeft: '0px', paddingRight: '0px', columnGap: '8px', zoom: '1', overflowY: 'auto' }),
    });
  } finally {
    globalThis.localStorage = prevLocalStorage;
  }

  const archiveFinder = FINDER_ENTRIES.find((entry) => entry.id === 'archive');
  assert.ok(archiveFinder?.what.includes('窄窗口里在「添加资料」旁的「更多」里'), 'the finder says where 已归档 went');
});

test('#1085: 课程范围 and 筛选资料 share one grid column; the follow mark and the filter count take no width from it', () => {
  const scopeCss = parseCss(readText('ui/course-active.css'));
  assert.ok(
    declsMatching(scopeCss.declarations, (s) => /(?:^|\s)\.page-scope-form$/.test(s))
      .some((d) => d.prop === 'grid-template-columns' && d.value === 'auto minmax(0, 24rem) auto'),
    'the third column is as wide as the mark, so the mark stays inside a narrow page',
  );
  assert.ok(
    declsMatching(scopeCss.declarations, (s) => /\.page-scope-form\s+\.page-scope__select$/.test(s))
      .some((d) => d.prop === 'grid-column' && d.value === '2'),
  );

  const sourcesCss = parseCss(readText('ui/sources.css'));
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /\.sources-toolbar\s*>\s*\.sources-filter$/.test(s))
      .some((d) => d.prop === 'grid-column' && d.value === '2'),
  );
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /\.sources-filter__state\)\s*>\s*\.sources-filter__input$/.test(s))
      .some((d) => d.prop === 'padding-inline-end' && d.value.startsWith('var(--sources-filter-end)')),
    'while filtering the field keeps the room its count needs, inside its own box',
  );
  assert.ok(
    declsMatching(sourcesCss.declarations, (s) => /(?:^|\s)\.sources-filter__state$/.test(s))
      .some((d) => d.prop === 'position' && d.value === 'absolute'),
    'the count and 清除筛选 sit inside the field, so typing changes no box',
  );

  const data = sampleSourcesData();
  const html = renderToStaticMarkup(inApp(m, h(m.Sources, {
    data, setModal: noop, sourceForm: null, openAgent: noop, onGenerate: noop, onPractice: noop,
    onOpenSources: noop, onLegacyRetry: noop, onOpenSettings: noop, onBuildIndex: noop,
  })));
  assert.match(html, /<div class="page-scope-form sources-toolbar"><div class="page-scope">/);
  assert.match(html, /<div class="sources-filter">/);
});

test('#1083: a row\'s 更多 has the ink of the header\'s 更多, not a grey word', () => {
  const pageCss = parseCss(readText('ui/sources-page.css'));
  assert.ok(
    declsMatching(pageCss.declarations, (s) => /\.source-row-actions\s*>\s*summary$/.test(s))
      .some((d) => d.prop === 'color' && d.value === 'var(--text)'),
    'a row\'s 更多 keeps --text ink',
  );
});
