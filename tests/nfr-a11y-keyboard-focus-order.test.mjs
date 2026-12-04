import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';
import { parseTree, readText, splitSelectorList, walkTree } from '../scripts/qa/css-tools.mjs';

const HAN_RE = /\p{Script=Han}/u;

const collectRules = (file) => {
  const tree = parseTree(readText(file));
  const rules = [];
  walkTree(tree, (node, ancestors) => {
    if (node.kind !== 'rule') return;
    const layers = ancestors.filter((a) => a.kind === 'at' && a.prelude.startsWith('@layer')).map((a) => a.prelude);
    const scopes = ancestors.filter((a) => a.kind === 'rule').map((a) => a.prelude);
    for (const sel of splitSelectorList(node.prelude)) {
      rules.push({ selector: sel, decls: node.decls, layers, scopes });
    }
  });
  return rules;
};

const declMap = (rule) => Object.fromEntries(rule.decls.map((d) => [d.prop, d.value]));

test('1) guided-study.css keeps :focus { outline: none } and adds :focus-visible ring in study.features layer', () => {
  const rules = collectRules('ui/guided-study/guided-study.css');
  const focusRule = rules.find((r) => r.selector === '.guided-study-card-view:focus');
  assert.ok(focusRule, '.guided-study-card-view:focus rule exists');
  assert.equal(declMap(focusRule).outline, 'none');

  const fvRule = rules.find((r) => r.selector === '.guided-study-card-view:focus-visible');
  assert.ok(fvRule, '.guided-study-card-view:focus-visible rule exists');
  assert.ok(fvRule.layers.includes('@layer study.features'), 'lives inside @layer study.features');
  assert.ok(fvRule.scopes.some((s) => s.includes('.study-app') && s.includes('.study-seat')), 'scoped to study root');
  const decls = declMap(fvRule);
  assert.equal(decls.outline, '2px solid var(--accent-soft)');
  assert.equal(decls['outline-offset'], '2px');
});

test('2) inline-run.css replaces unconditional outline: none on .inline-run with :focus and :focus-visible rules', () => {
  const rules = collectRules('ui/review/inline-run.css');
  const baseRule = rules.find((r) => r.selector === '.inline-run');
  assert.ok(baseRule, '.inline-run rule exists');
  assert.equal(declMap(baseRule).outline, undefined, '.inline-run must not suppress outline unconditionally');

  const focusRule = rules.find((r) => r.selector === '.inline-run:focus');
  assert.ok(focusRule, '.inline-run:focus rule exists');
  assert.equal(declMap(focusRule).outline, 'none');

  const fvRule = rules.find((r) => r.selector === '.inline-run:focus-visible');
  assert.ok(fvRule, '.inline-run:focus-visible rule exists');
  assert.ok(fvRule.layers.includes('@layer study.features'), 'lives inside @layer study.features');
  assert.ok(fvRule.scopes.some((s) => s.includes('.study-app') && s.includes('.study-seat')), 'scoped to study root');
  const decls = declMap(fvRule);
  assert.equal(decls.outline, '2px solid var(--accent-soft)');
  assert.equal(decls['outline-offset'], '2px');
});

test('3) SourceColumn moves focus to rail on collapse and back to scroller on rail expand without stealing initial focus', async () => {
  const shimPlugin = {
    name: 'source-column-a11y-shim',
    setup(builder) {
      builder.onResolve({ filter: /source-reader\.jsx$/ }, () => ({ path: 'source-reader', namespace: 'sc-sr' }));
      builder.onLoad({ filter: /.*/, namespace: 'sc-sr' }, () => ({
        contents: `export function useSourceReader({ modal }) { return { title: modal?.source?.title || 'Title', viewer: modal ? { source: modal.source } : null }; }`,
        loader: 'js',
      }));
      builder.onResolve({ filter: /workspace-views\.jsx$/ }, () => ({ path: 'workspace-views', namespace: 'sc-wv' }));
      builder.onLoad({ filter: /.*/, namespace: 'sc-wv' }, () => ({
        contents: `import React from 'react'; export const DocumentViewer = (p) => React.createElement('div', { className: 'reader-scroll', tabIndex: -1, 'data-source-id': p.source?.id });`,
        loader: 'js',
      }));
    },
  };

  await withBrowserGlobals(async () => {
    const focusLog = [];
    const scrollerStub = {
      className: 'reader-scroll',
      focus(opts) {
        globalThis.document.activeElement = this;
        focusLog.push({ target: 'scroller', opts });
      },
    };
    const pageEl = {
      clientWidth: 1200,
      classList: { contains: () => false },
      style: { setProperty() {}, removeProperty() {} },
      toggleAttribute() {},
      removeAttribute() {},
    };
    const mod = await loadInteractiveUi(`
      export { default as SourceColumn } from './ui/review/SourceColumn.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `, { plugins: [shimPlugin] });
    mod.exports.setUiLanguage('zh');

    const { SourceColumn } = mod.exports;
    const request = { modal: { type: 'source', source: { id: 'doc-p1', title: 'Doc p.1' }, back: true }, nonce: 1 };
    const place = { id: 'doc-p1' };
    const pageRef = { current: pageEl };
    const shownRef = { current: null };
    const mounted = mod.mount(() => mod.React.createElement(SourceColumn, {
      request,
      followKey: 'k1',
      place,
      pageRef,
      shownRef,
      onWidth() {},
      onResetWidth() {},
      onClose() {},
    }));

    // Attach querySelector so asideRef finds .reader-scroll, and wrap railRef if present.
    const asideNode = mounted.find((n) => n.type === 'aside');
    const asideRef = asideNode?.ref;
    assert.ok(asideRef?.current, 'asideRef attached');
    asideRef.current.querySelector = (sel) => (sel === '.reader-scroll' ? scrollerStub : null);
    assert.equal(globalThis.document.activeElement, null, 'initial mount must not steal focus');

    const collapseBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '收起资料栏');
    assert.ok(collapseBtn, 'collapse button rendered');
    await mounted.act(() => click(collapseBtn));

    const railNode = mounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('source-column__rail'));
    assert.ok(railNode, 'rail button rendered after collapse');
    assert.ok(railNode.ref?.current, 'rail button carries railRef');
    assert.equal(globalThis.document.activeElement, railNode.ref.current, 'collapsing moves focus to .source-column__rail');

    // Click rail to expand; focus should move into expanded scroller with preventScroll: true.
    await mounted.act(() => click(railNode));
    assert.equal(globalThis.document.activeElement, scrollerStub, 'expanding from rail moves focus into .reader-scroll');
    assert.deepEqual(focusLog.at(-1), { target: 'scroller', opts: { preventScroll: true } });

    mounted.unmount();
  });
});

test('4) SocraticInlineDrawer routes Escape and header 收起带学 through closeToQuestion with fallback to onClose', async () => {
  await withBrowserGlobals(async () => {
    const mod = await loadInteractiveUi(`
      export { default as SocraticInlineDrawer } from './ui/review/SocraticInlineDrawer.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    mod.exports.setUiLanguage('zh');
    const { SocraticInlineDrawer, StudyServicesContext } = mod.exports;
    const initialView = {
      prompt: 'Why does ordering prevent deadlock?',
      topic: 'Deadlock',
      persisted: false,
      hasHint: false,
      state: { stage: 'answer', hintLevel: 0, revealed: false, turns: [{ id: 't1', role: 'tutor', kind: 'open', text: 'Think about cycles.' }] },
    };

    const calls = [];
    const mounted = mod.mount(() => mod.React.createElement(
      StudyServicesContext.Provider,
      { value: { call: async () => initialView } },
      mod.React.createElement(SocraticInlineDrawer, {
        deckId: 'd1',
        cardId: 'c1',
        initialView,
        modelReady: true,
        onClose: () => calls.push('onClose'),
        onCloseToQuestion: () => calls.push('onCloseToQuestion'),
      }),
    ));

    const drawer = mounted.find((n) => n.props?.['data-testid'] === 'socratic-inline-drawer');
    assert.ok(drawer, 'drawer rendered');
    const composer = mounted.find((n) => n.type === 'textarea');
    assert.equal(globalThis.document.activeElement, composer.ref.current, 'opening tutoring focuses the composer');

    // Escape inside nested [role="dialog"] or while IME composing must NOT close drawer.
    await mounted.act(() => drawer.props.onKeyDown(syntheticEvent({
      key: 'Escape',
      target: { closest: (sel) => (sel.includes('dialog') ? {} : null) },
    })));
    await mounted.act(() => drawer.props.onKeyDown(syntheticEvent({ key: 'Escape', isComposing: true })));
    assert.deepEqual(calls, [], 'Escape in nested dialog or IME composition must not close drawer');

    await mounted.act(() => drawer.props.onKeyDown(syntheticEvent({ key: 'Escape' })));
    assert.deepEqual(calls, ['onCloseToQuestion'], 'Escape routes through closeToQuestion');

    const headerClose = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '收起带学');
    assert.ok(headerClose, 'header 收起带学 button rendered');
    await mounted.act(() => click(headerClose));
    assert.deepEqual(calls, ['onCloseToQuestion', 'onCloseToQuestion'], 'header 收起带学 routes through closeToQuestion');
    mounted.unmount();

    // Fallback to onClose when onCloseToQuestion is absent.
    const fallbackCalls = [];
    const fallbackMount = mod.mount(() => mod.React.createElement(
      StudyServicesContext.Provider,
      { value: { call: async () => initialView } },
      mod.React.createElement(SocraticInlineDrawer, {
        deckId: 'd1',
        cardId: 'c1',
        initialView,
        onClose: () => fallbackCalls.push('onClose'),
      }),
    ));
    const fbDrawer = fallbackMount.find((n) => n.props?.['data-testid'] === 'socratic-inline-drawer');
    assert.equal(globalThis.document.activeElement, fbDrawer.ref.current, 'without a model, the drawer receives focus');
    await fallbackMount.act(() => fbDrawer.props.onKeyDown(syntheticEvent({ key: 'Escape' })));
    const fbBtn = fallbackMount.find((n) => n.type === 'button' && n.props?.['aria-label'] === '收起带学');
    await fallbackMount.act(() => click(fbBtn));
    assert.deepEqual(fallbackCalls, ['onClose', 'onClose']);
    fallbackMount.unmount();
  });
});

test('5) BookToc narrow slide-over traps Tab and Shift+Tab inside panel and yields to open dialogs', async () => {
  const listeners = new Set();
  const dialogState = { active: false, tooltipVisible: false };
  const prevNode = globalThis.Node;
  globalThis.Node = { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 };

  try {
    await withBrowserGlobals(async () => {
      const mod = await loadInteractiveUi(`
        export { default as BookToc } from './ui/book/BookToc.jsx';
        export { setUiLanguage } from './ui/i18n.js';
      `);
      mod.exports.setUiLanguage('zh');
      const { BookToc } = mod.exports;

      const makeEl = (label, { disabled = false, tabIndex = 0, hidden = false, inert = false, collapsedDetails = false } = {}) => {
        const el = {
          label,
          disabled,
          tabIndex,
          hidden,
          hasAttribute: (attr) => (attr === 'disabled' ? disabled : attr === 'hidden' ? hidden : false),
          getAttribute: (attr) => (attr === 'tabindex' ? String(tabIndex) : null),
          closest: (sel) => {
            if (sel.includes('[hidden]') && hidden) return el;
            if (sel.includes('[inert]') && inert) return el;
            if (sel === 'details' && collapsedDetails) return { open: false };
            if (sel.includes('dialog') && dialogState.active) return {};
            return null;
          },
          getClientRects: () => (hidden ? [] : [{ width: 100, height: 24 }]),
          focus() { globalThis.document.activeElement = el; },
          compareDocumentPosition: () => 0,
        };
        return el;
      };

      const searchEl = makeEl('search', { tabIndex: 0 });
      const disabledEl = makeEl('disabled-btn', { disabled: true, tabIndex: 0 });
      const hiddenEl = makeEl('hidden-btn', { hidden: true, tabIndex: 0 });
      const inertEl = makeEl('inert-btn', { inert: true, tabIndex: 0 });
      const collapsedDetailChildEl = makeEl('collapsed-details-btn', { collapsedDetails: true, tabIndex: 0 });
      const rovingInactiveEl = makeEl('row-inactive', { tabIndex: -1 });
      const lastRowEl = makeEl('row-last', { tabIndex: 0 });
      const allChildren = [searchEl, disabledEl, hiddenEl, inertEl, collapsedDetailChildEl, rovingInactiveEl, lastRowEl];

      let closeCalls = 0;
      const mounted = mod.mount(() => mod.React.createElement(BookToc, {
        entries: [
          { id: 'c1', level: 2, title: 'Chapter 1', chapter: 'c1' },
          { id: 'p1', level: 3, title: 'Point 1', chapter: 'c1' },
        ],
        here: 'p1',
        onGo() {},
        narrow: true,
        onClose() { closeCalls += 1; },
        onFound() {},
      }));

      const nav = mounted.find((n) => n.type === 'nav');
      const panelEl = nav?.ref?.current;
      assert.ok(panelEl, 'BookToc panel ref attached');
      panelEl.querySelectorAll = () => allChildren;
      panelEl.querySelector = () => null;
      panelEl.contains = (el) => el === panelEl || allChildren.includes(el);

      const dispatchKey = (key, { shiftKey = false, target = panelEl } = {}) => {
        let prevented = false;
        const ev = {
          key,
          shiftKey,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          defaultPrevented: false,
          isComposing: false,
          keyCode: key === 'Tab' ? 9 : 27,
          target,
          preventDefault() { prevented = true; this.defaultPrevented = true; },
          stopPropagation() {},
        };
        for (const fn of listeners) fn(ev);
        return prevented;
      };

      // 1. Focus on panel itself -> Tab moves to first visible, non-disabled focusable (searchEl).
      globalThis.document.activeElement = panelEl;
      assert.equal(dispatchKey('Tab', { target: panelEl }), true, 'Tab from panel is trapped');
      assert.equal(globalThis.document.activeElement, searchEl);

      // 2. Shift+Tab from first -> wraps to last visible, non-disabled, non-negative-tabindex focusable (lastRowEl).
      assert.equal(dispatchKey('Tab', { shiftKey: true, target: searchEl }), true, 'Shift+Tab from first wraps');
      assert.equal(globalThis.document.activeElement, lastRowEl);

      // 3. Tab from last -> wraps to first (searchEl), even when a boundary item's tooltip (.sh-popover.sh-tooltip[role="tooltip"]) is visible.
      dialogState.tooltipVisible = true;
      assert.equal(dispatchKey('Tab', { target: lastRowEl }), true, 'Tab trap stays active when row tooltip is visible');
      assert.equal(globalThis.document.activeElement, searchEl);
      assert.equal(dispatchKey('Tab', { shiftKey: true, target: searchEl }), true, 'Shift+Tab trap stays active when row tooltip is visible');
      assert.equal(globalThis.document.activeElement, lastRowEl);
      // Escape still yields to the visible tooltip so Escape dismisses the tooltip before closing BookToc.
      assert.equal(dispatchKey('Escape', { target: lastRowEl }), false, 'Escape yields when tooltip overlay is visible');
      assert.equal(closeCalls, 0);
      dialogState.tooltipVisible = false;

      // 4. Focus outside panel -> Shift+Tab pulls focus to last.
      const outsideEl = makeEl('outside');
      globalThis.document.activeElement = outsideEl;
      assert.equal(dispatchKey('Tab', { shiftKey: true, target: outsideEl }), true, 'Shift+Tab from outside moves to last');
      assert.equal(globalThis.document.activeElement, lastRowEl);

      // 5. Open dialog active -> Tab trap skips.
      dialogState.active = true;
      globalThis.document.activeElement = lastRowEl;
      assert.equal(dispatchKey('Tab', { target: lastRowEl }), false, 'Tab trap yields when open dialog is active');
      assert.equal(globalThis.document.activeElement, lastRowEl);

      mounted.unmount();
    }, {
      document: {
        addEventListener(type, fn) { if (type === 'keydown') listeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'keydown') listeners.delete(fn); },
        querySelector(sel) {
          if (dialogState.active && sel.includes('dialog')) return { contains: () => false, getClientRects: () => [{ width: 400, height: 300 }], hasAttribute: () => true };
          return null;
        },
        querySelectorAll(sel) {
          const out = [];
          if (dialogState.tooltipVisible && sel.includes('.sh-popover')) {
            out.push({
              getAttribute: (attr) => (attr === 'role' ? 'tooltip' : null),
              contains: () => false,
              closest: () => null,
              getClientRects: () => [{ width: 120, height: 24 }],
            });
          }
          if (dialogState.active && sel.includes('dialog')) {
            out.push({
              tagName: 'DIALOG',
              hasAttribute: (attr) => attr === 'open',
              getAttribute: () => null,
              contains: () => false,
              closest: () => null,
              getClientRects: () => [{ width: 400, height: 300 }],
            });
          }
          return out;
        },
      },
    });
  } finally {
    if (prevNode === undefined) delete globalThis.Node;
    else globalThis.Node = prevNode;
  }
});

test('6) Graph renders graph-svg with role="group" and aria-label while exposing clickable card buttons', async () => {
  const m = await loadUi(`
    export { default as Graph } from './ui/Graph.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  m.setUiLanguage('zh');
  const topicId = `topic:${JSON.stringify(['d1', 'Deadlock'])}`;
  const cardId = `card:${JSON.stringify(['d1', 'c1'])}`;
  const initialData = {
    mode: 'structure',
    nodes: [
      { id: 'deck:d1', kind: 'deck', label: 'OS', total: 1, mastery: 50 },
      { id: topicId, kind: 'topic', label: 'Deadlock', total: 1, mastery: 50 },
      { id: cardId, kind: 'card', label: 'Cycle', prompt: 'Explain cycle', level: 'learning' },
    ],
    edges: [
      { type: 'tree', from: 'deck:d1', to: topicId, seq: 0 },
      { type: 'tree', from: topicId, to: cardId, seq: 0 },
    ],
  };
  const html = renderToStaticMarkup(React.createElement(
    m.StudyServicesContext.Provider,
    { value: { call: async () => initialData, busy: false } },
    React.createElement(m.Graph, { initialData, onClose() {}, onStudyCard() {} }),
  ));
  const svgTag = html.match(/<svg[^>]*class="graph-svg"[^>]*>/)?.[0] || '';
  assert.ok(svgTag, 'graph-svg element rendered');
  assert.match(svgTag, /\brole="group"/, 'graph-svg uses role="group" instead of role="img"');
  assert.doesNotMatch(svgTag, /\brole="img"/);
  assert.match(svgTag, /\baria-label="知识结构图"/);
  assert.match(html, /<g[^>]*role="button"[^>]*tabindex="0"/i, 'card leaf nodes remain accessible as buttons');
});

test('7) CaseWorkspace ScenarioPanel adds role="button"/aria-expanded on interactive marks and restores focus on 完成 and 移除高亮', async () => {
  const ssr = await loadUi(`
    export { ScenarioPanel } from './ui/CaseWorkspace.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  ssr.setUiLanguage('zh');
  const editableHtml = renderToStaticMarkup(React.createElement(ssr.ScenarioPanel, {
    text: 'Alpha Beta Gamma',
    highlights: [{ id: 'h1', paragraph: 1, start: 0, end: 5, color: 'yellow', note: 'first note' }],
    onChange() {},
  }));
  const markTag = editableHtml.match(/<mark[^>]*data-highlight-id="h1"[^>]*>/)?.[0] || '';
  assert.match(markTag, /\brole="button"/, 'editable mark has role="button"');
  assert.match(markTag, /\baria-expanded="false"/, 'collapsed editable mark has aria-expanded="false"');

  const readOnlyHtml = renderToStaticMarkup(React.createElement(ssr.ScenarioPanel, {
    text: 'Alpha Beta Gamma',
    readOnly: true,
    highlights: [{ id: 'h1', paragraph: 1, start: 0, end: 5, color: 'yellow', note: 'read-only note' }],
  }));
  const roMarkTag = readOnlyHtml.match(/<mark[^>]*data-highlight-id="h1"[^>]*>/)?.[0] || '';
  assert.match(roMarkTag, /\btabindex="0"/, 'read-only noted mark keeps tabIndex for tooltip');
  assert.doesNotMatch(roMarkTag, /\brole="button"/, 'non-editable mark is not a button');
  assert.doesNotMatch(roMarkTag, /\baria-expanded=/, 'non-editable mark does not emit aria-expanded');

  const prevRaf = globalThis.requestAnimationFrame;
  const rafQueue = [];
  globalThis.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
  const flushRaf = () => { while (rafQueue.length) rafQueue.shift()(); };

  try {
    await withBrowserGlobals(async () => {
      const mod = await loadInteractiveUi(`
        export { ScenarioPanel } from './ui/CaseWorkspace.jsx';
        export { setUiLanguage } from './ui/i18n.js';
      `);
      mod.exports.setUiLanguage('zh');
      const { ScenarioPanel } = mod.exports;

      let highlights = [
        { id: 'h1', paragraph: 1, start: 0, end: 5, color: 'yellow' },
        { id: 'h2', paragraph: 1, start: 6, end: 10, color: 'green' },
      ];
      const markEls = {};
      const makeMarkEl = (id) => ({
        id,
        getAttribute: (attr) => (attr === 'data-highlight-id' ? id : null),
        focus() { globalThis.document.activeElement = this; },
      });
      const penEl = {
        className: 'case-pen',
        focus() { globalThis.document.activeElement = this; },
      };
      let showPen = true;

      const mounted = mod.mount(() => mod.React.createElement(ScenarioPanel, {
        text: 'Alpha Beta Gamma',
        highlights,
        onChange: (next) => { highlights = next; },
      }));

      const section = mounted.find((n) => n.type === 'section');
      const rootEl = section?.ref?.current;
      assert.ok(rootEl, 'ScenarioPanel rootRef attached');
      assert.equal(section.props.tabIndex, -1, 'ScenarioPanel root has tabIndex={-1} fallback');
      rootEl.querySelectorAll = (sel) => {
        if (sel === '[data-highlight-id]') {
          return highlights.map((item) => (markEls[item.id] ||= makeMarkEl(item.id)));
        }
        return [];
      };
      rootEl.querySelector = (sel) => (sel === '.case-pen' && showPen ? penEl : null);

      // Activate h1 and check aria-expanded="true".
      const h1Mark = mounted.find((n) => n.type === 'mark' && n.props?.['data-highlight-id'] === 'h1');
      await mounted.act(() => click(h1Mark));
      const activeH1 = mounted.find((n) => n.type === 'mark' && n.props?.['data-highlight-id'] === 'h1');
      assert.equal(activeH1.props['aria-expanded'], true);

      // Click 完成 -> restores focus to h1.
      const doneBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '完成');
      assert.ok(doneBtn, '完成 button rendered');
      await mounted.act(() => click(doneBtn));
      flushRaf();
      assert.equal(globalThis.document.activeElement, markEls.h1, '完成 restores focus to the mark');

      // Re-open h1 and click 移除高亮 -> restores focus to adjacent remaining mark h2.
      await mounted.act(() => click(mounted.find((n) => n.type === 'mark' && n.props?.['data-highlight-id'] === 'h1')));
      const removeBtn1 = mounted.find((n) => n.type === 'button' && mounted.text(n) === '移除高亮');
      await mounted.act(() => click(removeBtn1));
      flushRaf();
      assert.equal(globalThis.document.activeElement, markEls.h2, '移除高亮 moves focus to adjacent remaining mark');

      // Activate h2 and remove last mark -> restores focus to .case-pen button.
      await mounted.act(() => click(mounted.find((n) => n.type === 'mark' && n.props?.['data-highlight-id'] === 'h2')));
      const removeBtn2 = mounted.find((n) => n.type === 'button' && mounted.text(n) === '移除高亮');
      await mounted.act(() => click(removeBtn2));
      flushRaf();
      assert.equal(globalThis.document.activeElement, penEl, 'removing last mark falls back to .case-pen button');

      // Also verify fallback to rootEl if .case-pen is absent.
      highlights = [{ id: 'h3', paragraph: 1, start: 0, end: 5, color: 'blue' }];
      mounted.rerender();
      await mounted.act(() => click(mounted.find((n) => n.type === 'mark' && n.props?.['data-highlight-id'] === 'h3')));
      showPen = false;
      const removeBtn3 = mounted.find((n) => n.type === 'button' && mounted.text(n) === '移除高亮');
      await mounted.act(() => click(removeBtn3));
      flushRaf();
      assert.equal(globalThis.document.activeElement, rootEl, 'falls back to rootRef.current when no mark or pen remains');

      mounted.unmount();
    });
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
  }
});

test('8) FinderSheet .finder-results ArrowDown/ArrowUp moves focus to input, selects group first/last option, and scrolls into view', async () => {
  const scrolled = [];
  const optionsById = new Map();

  await withBrowserGlobals(async () => {
    const mod = await loadInteractiveUi(`
      export { default as FinderSheet } from './ui/finder/FinderSheet.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    mod.exports.setUiLanguage('zh');
    const { FinderSheet } = mod.exports;

    const mounted = mod.mount(() => mod.React.createElement(FinderSheet, {
      data: { features: { examBlueprint: true }, contexts: ['bank', 'study', 'materials', 'generation', 'authoring', 'audio', 'recording', 'notes', 'workflows', 'skeleton', 'system'] },
      initialRecentIds: [],
      onGo() {},
      onClose() {},
      onTour() {},
    }));

    const getResults = () => mounted.find((n) => n.props?.className === 'finder-results');
    const resultsEl = getResults();
    assert.equal(typeof resultsEl?.props?.onKeyDown, 'function', '.finder-results attaches onKeyDown');

    const inputNode = mounted.find((n) => n.type === 'input');
    assert.ok(inputNode?.ref?.current, 'finder input ref attached');

    // Collect options rendered inside the first open <details class="finder-group">.
    const firstAreaDetails = mounted.find((n) => n.type === 'details' && n.props?.['data-area'] === 'daily');
    assert.ok(firstAreaDetails, 'first area <details> exists');
    const groupOptions = mounted.findAll((n) => n.props?.role === 'option', firstAreaDetails);
    assert.ok(groupOptions.length >= 2, 'first open area has multiple options');
    for (const opt of mounted.findAll((n) => n.props?.role === 'option')) {
      optionsById.set(opt.props.id, {
        id: opt.props.id,
        getAttribute: (attr) => (attr === 'data-entry' ? opt.props['data-entry'] : null),
        scrollIntoView(opts) { scrolled.push({ id: opt.props.id, opts }); },
      });
    }

    const openDetailsStub = {
      open: true,
      dataset: { area: 'daily' },
      getAttribute: (attr) => (attr === 'data-area' ? 'daily' : null),
      querySelectorAll: (sel) => (sel === '[role="option"]' ? groupOptions.map((o) => optionsById.get(o.props.id)) : []),
    };
    const openSummaryTarget = {
      closest: (sel) => (sel === 'summary' ? { closest: (s) => (s === 'details' ? openDetailsStub : null) } : null),
    };

    // ArrowUp from open <summary> -> selects LAST option in that group, focuses input, scrolls into view.
    let arrowUpPrevented = false;
    await mounted.act(() => getResults().props.onKeyDown({
      key: 'ArrowUp',
      target: openSummaryTarget,
      preventDefault() { arrowUpPrevented = true; },
      stopPropagation() {},
    }));
    assert.equal(arrowUpPrevented, true);
    assert.equal(globalThis.document.activeElement, inputNode.ref.current, 'input focused on ArrowUp from summary');
    const afterUpInput = mounted.find((n) => n.type === 'input');
    const lastOptId = groupOptions.at(-1).props.id;
    assert.equal(afterUpInput.props['aria-activedescendant'], lastOptId, 'ArrowUp selects last option in open group');
    assert.equal(scrolled.at(-1)?.id, lastOptId, 'selected option scrolled into view');

    // ArrowDown from open <summary> -> selects FIRST option in that group, focuses input, scrolls into view.
    let arrowDownPrevented = false;
    globalThis.document.activeElement = null;
    await mounted.act(() => getResults().props.onKeyDown({
      key: 'ArrowDown',
      target: openSummaryTarget,
      preventDefault() { arrowDownPrevented = true; },
      stopPropagation() {},
    }));
    assert.equal(arrowDownPrevented, true);
    assert.equal(globalThis.document.activeElement, inputNode.ref.current, 'input focused on ArrowDown from summary');
    const afterDownInput = mounted.find((n) => n.type === 'input');
    const firstOptId = groupOptions[0].props.id;
    assert.equal(afterDownInput.props['aria-activedescendant'], firstOptId, 'ArrowDown selects first option in open group');
    assert.equal(scrolled.at(-1)?.id, firstOptId);

    // Closed <summary> falls back to moveActive instead of breaking.
    const closedDetailsStub = {
      open: false,
      dataset: { area: 'materials' },
      getAttribute: (attr) => (attr === 'data-area' ? 'materials' : null),
      querySelectorAll: () => [],
    };
    const closedSummaryTarget = {
      closest: (sel) => (sel === 'summary' ? { closest: (s) => (s === 'details' ? closedDetailsStub : null) } : null),
    };
    let closedPrevented = false;
    await mounted.act(() => getResults().props.onKeyDown({
      key: 'ArrowDown',
      target: closedSummaryTarget,
      preventDefault() { closedPrevented = true; },
      stopPropagation() {},
    }));
    assert.equal(closedPrevented, true);
    const afterClosedInput = mounted.find((n) => n.type === 'input');
    assert.equal(afterClosedInput.props['aria-activedescendant'], groupOptions[1].props.id, 'closed group falls back to moveActive');

    // Enter and Space on <summary> must NOT be prevented.
    let enterPrevented = false;
    let spacePrevented = false;
    await mounted.act(() => getResults().props.onKeyDown({
      key: 'Enter',
      target: openSummaryTarget,
      preventDefault() { enterPrevented = true; },
      stopPropagation() {},
    }));
    await mounted.act(() => getResults().props.onKeyDown({
      key: ' ',
      target: openSummaryTarget,
      preventDefault() { spacePrevented = true; },
      stopPropagation() {},
    }));
    assert.equal(enterPrevented, false, 'Enter on <summary> stays native');
    assert.equal(spacePrevented, false, 'Space on <summary> stays native');

    mounted.unmount();

    // Empty search results (.finder-empty): ArrowDown on 打开功能导览 must NOT preventDefault or steal focus.
    const emptyMounted = mod.mount(() => mod.React.createElement(FinderSheet, {
      data: { features: { examBlueprint: true }, contexts: ['bank', 'study', 'materials', 'generation', 'authoring', 'audio', 'recording', 'notes', 'workflows', 'skeleton', 'system'] },
      initialQuery: 'zzqx-no-match',
      initialRecentIds: [],
      onGo() {},
      onClose() {},
      onTour() {},
    }));
    const emptyResults = emptyMounted.find((n) => n.props?.className === 'finder-results');
    const tourBtn = { id: 'tour-btn', closest: () => null };
    globalThis.document.activeElement = tourBtn;
    let emptyPrevented = false;
    await emptyMounted.act(() => emptyResults.props.onKeyDown({
      key: 'ArrowDown',
      target: tourBtn,
      preventDefault() { emptyPrevented = true; },
      stopPropagation() {},
    }));
    assert.equal(emptyPrevented, false, 'ArrowDown with zero selectable options does not preventDefault');
    assert.equal(globalThis.document.activeElement, tourBtn, 'ArrowDown with zero selectable options does not steal focus');
    emptyMounted.unmount();
  }, {
    document: {
      getElementById: (id) => optionsById.get(id) || null,
    },
  });
});

test('9) VoicePackDialog uses Field group, labelled chip groups, and labelled SegmentedControl in zh and en with zero Han in en', async () => {
  const m = await loadUi(`
    export { default as VoicePackDialog } from './ui/VoicePackDialog.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const renderDialog = (lang) => {
    m.setUiLanguage(lang);
    try {
      return renderToStaticMarkup(React.createElement(
        m.StudyServicesContext.Provider,
        { value: { call: () => new Promise(() => {}), host: { capabilities: { chat: true } } } },
        React.createElement(m.VoicePackDialog, { modal: { course: 'OS' }, onClose() {} }),
      ));
    } finally {
      m.setUiLanguage('zh');
    }
  };

  const zhHtml = renderDialog('zh');
  for (const label of ['抽题策略', '本次题数', '时间预算', '防跑偏互动节奏']) {
    assert.ok(zhHtml.includes(`<span class="sh-field__label">${label}</span>`), `Field "${label}" renders span group label instead of label[for]`);
    assert.doesNotMatch(zhHtml, new RegExp(`<label[^>]*>${label}</label>`), `Field "${label}" must not emit <label for> targeting a div`);
  }
  for (const label of ['抽题策略', '本次题数', '时间预算']) {
    assert.match(zhHtml, new RegExp(`<div class="vp-chip-row" role="group" aria-label="${label}">`), `.vp-chip-row "${label}" has role="group" and aria-label`);
  }
  assert.match(zhHtml, /<div role="group" aria-label="防跑偏互动节奏" class="sh-seg"/, 'SegmentedControl has aria-label');
  assert.match(zhHtml, /<label class="sh-field__label" for="[^"]+">本次速成目标（可选）<\/label>/, 'TextInput field keeps label[for]');

  const enHtml = renderDialog('en');
  assert.equal(HAN_RE.test(enHtml.replace(/<style[\s\S]*?<\/style>/g, '')), false, 'English VoicePackDialog emits zero Han characters');
  for (const label of ['Selection mode', 'Question count', 'Time budget', 'Anti-drift pacing']) {
    assert.ok(enHtml.includes(`<span class="sh-field__label">${label}</span>`), `English group label "${label}" present`);
  }
  for (const label of ['Selection mode', 'Question count', 'Time budget']) {
    assert.match(enHtml, new RegExp(`<div class="vp-chip-row" role="group" aria-label="${label}">`));
  }
  assert.match(enHtml, /<div role="group" aria-label="Anti-drift pacing" class="sh-seg"/);
});

test('10) CompanionBuildDialog labels Advanced Options SegmentedControl in zh and en with zero Han in en', async () => {
  const m = await loadUi(`
    export { default as CompanionBuildDialog } from './ui/companions/CompanionBuildDialog.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const fakeStudy = {
    busy: false,
    call: () => new Promise(() => {}),
    act: async () => ({}),
    notify() {},
    openModal() {},
  };
  const makeApp = (courseName) => ({
    data: {
      focus: { course: courseName, courses: [courseName] },
      courses: [{ id: 'c1', name: courseName, companions: [] }],
      sources: [],
      decks: [],
      settings: { modelReady: true },
      modelStatus: { ready: true, reason: 'ok', label: 'Mock' },
    },
    core: { refresh() {} },
  });

  const renderDialog = (lang, courseName) => {
    m.setUiLanguage(lang);
    try {
      return renderToStaticMarkup(React.createElement(
        m.StudyServicesContext.Provider,
        { value: fakeStudy },
        React.createElement(m.AppContext.Provider, { value: makeApp(courseName) }, React.createElement(m.CompanionBuildDialog, { modal: { course: courseName }, onClose() {} })),
      ));
    } finally {
      m.setUiLanguage('zh');
    }
  };

  const zhHtml = renderDialog('zh', '操作系统');
  assert.match(zhHtml, /<div role="group" aria-label="生成 \/ 挂载伴学课" class="sh-seg"/, 'Advanced Options SegmentedControl has aria-label in zh');

  const enHtml = renderDialog('en', 'Operating Systems');
  assert.equal(HAN_RE.test(enHtml.replace(/<style[\s\S]*?<\/style>/g, '')), false, 'English CompanionBuildDialog emits zero Han characters');
  assert.match(enHtml, /<div role="group" aria-label="Build \/ Mount Companion" class="sh-seg"/, 'Advanced Options SegmentedControl has aria-label in en');
});
