import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { readText } from '../scripts/qa/css-tools.mjs';
import { globalCss } from './helpers/global-css.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

// WP17: one segmented control for every single-choice row, with a sliding thumb.
const m = await loadUi(`
  export * from './ui/components/index.js';
  export { nextSegmentIndex } from './ui/components/segmented.js';
  export { default as Ingest } from './ui/Ingest.jsx';
  export { default as WrittenSetup } from './ui/exam/WrittenSetup.jsx';
  export { default as Graph } from './ui/Graph.jsx';
  export { default as Generate } from './ui/Generate.jsx';
  export { ExtendBox } from './ui/SkeletonCanvas.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const h = React.createElement;
const noop = () => {};
const html = (type, props = {}) => renderToStaticMarkup(h(type, props));
const splitSelectors = (prelude = '') => prelude.split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
const declsMatching = (declarations, selectorPred, { insideBlock = null } = {}) =>
  declarations.filter((d) => {
    if (insideBlock && !d.ctx.some((c) => c.includes(insideBlock))) return false;
    const sel = d.ctx.at(-1) || '';
    return splitSelectors(sel).some((part) => selectorPred(part));
  });

const options = [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }, { value: 'c', label: 'Gamma', disabled: true }, { value: 'd', label: 'Delta' }];
const seg = (extra = {}) => html(m.SegmentedControl, { label: 'Pick', value: 'b', options, onChange: noop, ...extra });

test('the control renders a thumb that knows the active index, with a static active fill underneath', () => {
  const out = seg();
  assert.match(out, /<span[^>]*class="sh-seg__thumb"[^>]*aria-hidden="true"/);
  assert.match(out, /data-index="1"/);
  assert.match(out, /data-count="4"/);
  assert.match(out, /<button[^>]*class="sh-seg__item is-active"[^>]*aria-pressed="true"[^>]*>Beta<\/button>/, 'server markup keeps the fill on the item, so there is no jump before the thumb takes over');
  assert.doesNotMatch(out, /data-thumb="on"/, 'the thumb only takes over after mount');
  assert.match(seg({ value: 'zzz' }), /data-index="-1"/, 'no active option means no thumb position');
});

test('roving tab stop: only the active segment is tabbable, falling back to the first enabled one', () => {
  const out = seg();
  assert.match(out, /aria-pressed="true"[^>]*tabindex="0"|tabindex="0"[^>]*aria-pressed="true"/);
  assert.equal(out.match(/tabindex="-1"/g).length, 3);
  const none = seg({ value: 'zzz' });
  assert.match(none, /<button[^>]*tabindex="0"[^>]*>Alpha<\/button>/);
  const disabledActive = seg({ value: 'c' });
  assert.match(disabledActive, /<button[^>]*tabindex="0"[^>]*>Alpha<\/button>/, 'a disabled active segment cannot hold the tab stop');
});

test('arrow keys move between enabled segments, wrap, and honour Home/End and RTL', () => {
  const next = m.nextSegmentIndex;
  assert.equal(next(options, 0, 'ArrowRight'), 1);
  assert.equal(next(options, 1, 'ArrowRight'), 3, 'skips the disabled option');
  assert.equal(next(options, 3, 'ArrowRight'), 0, 'wraps forward');
  assert.equal(next(options, 0, 'ArrowLeft'), 3, 'wraps backward');
  assert.equal(next(options, 3, 'ArrowDown'), 0);
  assert.equal(next(options, 1, 'ArrowUp'), 0);
  assert.equal(next(options, 2, 'Home'), 0);
  assert.equal(next(options, 0, 'End'), 3);
  assert.equal(next(options, 1, 'ArrowRight', { rtl: true }), 0, 'in RTL the right arrow goes to the previous segment');
  assert.equal(next(options, 1, 'a'), -1, 'other keys are ignored');
  assert.equal(next([{ value: 'x', disabled: true }], 0, 'ArrowRight'), -1);
  assert.equal(next([{ value: 'x' }], 0, 'ArrowRight'), -1, 'a single segment has nowhere to go');
});

test('keyboard focus moves without changing the value; Enter and Space still select', async () => {
  const interactive = await loadInteractiveUi(`
    export { SegmentedControl } from './ui/components/index.js';
  `);
  const hi = interactive.React.createElement;
  let direction = 'ltr';

  await withBrowserGlobals(async () => {
    const changes = [];
    let focusedIndex = -1;
    const mounted = interactive.mount(() => hi(interactive.exports.SegmentedControl, {
      label: 'Pick',
      value: 'b',
      options,
      onChange: (val) => changes.push(val),
    }));
    try {
      const group = mounted.find((n) => n.type === 'div' && n.props?.role === 'group');
      const buttonNodes = mounted.findAll((n) => n.type === 'button');
      const buttonStubs = buttonNodes.map((_, idx) => ({
        focus: () => { focusedIndex = idx; },
        closest: (sel) => (sel === '.sh-seg__item' ? buttonStubs[idx] : null),
      }));
      const groupStub = {
        querySelectorAll: (sel) => (sel === ':scope > .sh-seg__item' ? buttonStubs : []),
      };
      const sendKey = (idx, key) => {
        let prevented = false;
        group.props.onKeyDown({
          key,
          defaultPrevented: false,
          altKey: false,
          ctrlKey: false,
          metaKey: false,
          currentTarget: groupStub,
          target: buttonStubs[idx],
          preventDefault: () => { prevented = true; },
        });
        return prevented;
      };

      assert.equal(sendKey(0, 'ArrowRight'), true);
      assert.equal(focusedIndex, 1, 'ArrowRight moves focus to Beta');
      assert.deepEqual(changes, [], 'ArrowRight does not call onChange');

      assert.equal(sendKey(1, 'ArrowRight'), true);
      assert.equal(focusedIndex, 3, 'ArrowRight skips disabled Gamma and focuses Delta');
      assert.deepEqual(changes, [], 'skipping disabled segment does not call onChange');

      assert.equal(sendKey(0, 'ArrowLeft'), true);
      assert.equal(focusedIndex, 3, 'ArrowLeft from first wraps focus to Delta');
      assert.deepEqual(changes, []);

      assert.equal(sendKey(3, 'Home'), true);
      assert.equal(focusedIndex, 0, 'Home moves focus to Alpha');
      assert.equal(sendKey(0, 'End'), true);
      assert.equal(focusedIndex, 3, 'End moves focus to Delta');
      assert.deepEqual(changes, [], 'Home/End move focus without calling onChange');

      direction = 'rtl';
      assert.equal(sendKey(1, 'ArrowRight'), true);
      assert.equal(focusedIndex, 0, 'RTL ArrowRight moves focus to Alpha');
      direction = 'ltr';

      // Enter / Space are not swallowed by onKeyDown; activating the focused button selects it
      assert.equal(sendKey(3, 'Enter'), false, 'Enter is left for native button activation');
      assert.equal(sendKey(3, ' '), false, 'Space is left for native button activation');
      await mounted.act(() => buttonNodes[3].props.onClick());
      assert.deepEqual(changes, ['d'], 'activating the newly focused segment selects it');

      // Clicking the already-active segment does not emit a redundant onChange
      await mounted.act(() => buttonNodes[1].props.onClick());
      assert.deepEqual(changes, ['d'], 'already-active segment does not re-emit onChange');
    } finally {
      mounted.unmount();
    }
  }, {
    getComputedStyle: () => ({ direction, zoom: '1', overflowY: 'auto' }),
  });
});

test('the thumb animates by transform only (position, and size through scale), and reduced motion removes every transition', () => {
  const { declarations } = parseCss(readText('ui/components/components.css'));
  const thumbDecls = declsMatching(declarations, (s) => /\.sh-seg__thumb$/.test(s));
  assert.ok(thumbDecls.some((d) => d.prop === 'position' && d.value === 'absolute'));
  assert.ok(thumbDecls.some((d) => d.prop === 'transform-origin' && d.value === '0 0'));
  const thumbTrans = thumbDecls.find((d) => d.prop === 'transition');
  assert.ok(thumbTrans, '.sh-seg__thumb declares transition');
  assert.match(thumbTrans.value, /^transform\s+var\(--dur\)[\s\S]*opacity/);
  assert.doesNotMatch(thumbTrans.value, /\b(?:width|height)\b/, 'no width or height transition (#101)');

  const itemDecls = declsMatching(declarations, (s) => /\.sh-seg__item$/.test(s));
  assert.ok(itemDecls.some((d) => d.prop === 'transition' && /\bcolor\b/.test(d.value)), 'text colour cross-fades');

  assert.ok(
    declsMatching(declarations, (s) => /\.sh-seg\[data-thumb="on"\]\s+\.sh-seg__item\.is-active$/.test(s))
      .some((d) => d.prop === 'background' && d.value === 'transparent'),
    'the item fill hands over to the thumb',
  );
  assert.ok(
    declsMatching(declarations, (s) => /\.sh-seg__item:active:not\(:disabled\)$/.test(s))
      .some((d) => d.prop === 'transform' && d.value.includes('scale(0.98)')),
    'press feedback',
  );

  const reducedThumb = declsMatching(declarations, (s) => /\.sh-seg__thumb$/.test(s), { insideBlock: 'prefers-reduced-motion: reduce' });
  const reducedItem = declsMatching(declarations, (s) => /\.sh-seg__item(?::active:not\(:disabled\))?$/.test(s), { insideBlock: 'prefers-reduced-motion: reduce' });
  assert.ok(reducedThumb.some((d) => d.prop === 'transition' && d.value === 'none'));
  assert.ok(reducedItem.some((d) => d.prop === 'transition' && d.value === 'none'));
  assert.ok(reducedItem.some((d) => d.prop === 'transform' && d.value === 'none'));
});

test('size variants, icons and disabled options keep working', () => {
  assert.match(seg({ size: 'sm' }), /class="sh-seg sh-seg--sm"/);
  assert.match(seg({ options: [{ value: 'a', label: 'A', icon: 'file' }], value: 'a' }), /<button[^>]*><svg[^>]*aria-hidden="true"/);
  assert.match(seg(), /<button[^>]*disabled=""[^>]*>Gamma<\/button>/);
  assert.match(seg({ disabled: true }), /<button[^>]*disabled=""[^>]*>Alpha<\/button>/);
});

test('the disclosure body opens with a short height and fade, only where details-content is supported', () => {
  const { declarations, blocks } = parseCss(readText('ui/components/components.css'));
  assert.ok(blocks.some((b) => b.prelude === '@supports selector(::details-content)'));
  const contentDecls = declsMatching(declarations, (s) => /\.sh-disclosure::details-content$/.test(s), { insideBlock: '@supports selector(::details-content)' });
  assert.ok(contentDecls.some((d) => d.prop === 'transition' && d.value.includes('block-size') && d.value.includes('opacity')));
  const openDecls = declsMatching(declarations, (s) => /\.sh-disclosure\[open\]::details-content$/.test(s), { insideBlock: '@supports selector(::details-content)' });
  assert.ok(openDecls.some((d) => d.prop === 'block-size' && d.value === 'auto'));
  const reducedDecls = declsMatching(declarations, (s) => /::details-content$/.test(s), { insideBlock: 'prefers-reduced-motion: reduce' });
  assert.ok(reducedDecls.some((d) => d.prop === 'transition' && d.value === 'none'));
});

test('the recording setup rows are segmented controls with the same labels and pressed state', () => {
  const out = renderToStaticMarkup(inApp(m, h(m.Ingest, { data: { decks: [], modelReady: true }, start: noop })));
  assert.equal(out.match(/class="sh-seg[ "]/g).length, 2, 'kind row and mistakes row');
  for (const label of ['自动识别', '闪卡', '单选 MQ', '多选', '开放问答', '按我标注的', '全部当错题', '都不算错题']) assert.ok(out.includes(`>${label}</button>`), label);
  assert.match(out, /aria-pressed="true"[^>]*>自动识别<\/button>/);
  assert.match(out, /aria-pressed="true"[^>]*>按我标注的<\/button>/);
  assert.match(out, /title="一律做成问答闪卡"/, 'option notes stay as tooltips');
  assert.doesNotMatch(out, /class="kind/);
});

test('every single-choice segment row uses the shared control and the old hand-rolled CSS is gone', async () => {
  m.setUiLanguage('zh');
  const data = {
    root: '/wp17-seg',
    sources: [{ id: 's1', documentId: 'd1', title: 'S1', format: 'md', chars: 100, courses: ['OS'] }],
    decks: [{ id: 'dk1', title: 'OS Deck', course: 'OS', examQuizCount: 2, examMultiCount: 1 }],
    focus: { course: 'OS', courses: [{ name: 'OS' }] },
    skeletons: [],
    settings: {},
    modelReady: true,
  };

  // 1. WrittenSetup
  const writtenHtml = renderToStaticMarkup(inApp(m, h(m.WrittenSetup, {
    data, header: null, decks: data.decks, deckNames: { dk1: 'OS Deck' },
    picked: new Set(['dk1']), onPick: noop, kinds: { quiz: 2, multi: 1 },
    typeMode: 'balanced', onTypeMode: noop, count: 5, onCount: noop,
    limit: { minutes: 10, defaults: { minutes: 10, source: 'default' }, course: 'OS' }, onLimit: noop,
    busy: false, onStart: noop,
  }), { data }));
  assert.match(writtenHtml, /<div[^>]*role="group" aria-label="考试题型" class="sh-seg exam-type-settings__seg"/);

  // 2. Graph
  const graphHtml = renderToStaticMarkup(inApp(m, h(m.Graph, {
    library: data, initialData: { nodes: [], edges: [] },
  }), { data }));
  assert.match(graphHtml, /<div[^>]*role="group" aria-label="视图模式" class="sh-seg sh-seg--sm"/);

  // 3. Ingest
  const ingestHtml = renderToStaticMarkup(inApp(m, h(m.Ingest, { data, start: noop }), { data }));
  assert.match(ingestHtml, /<div[^>]*role="group" aria-label="02 \/ 题型" class="sh-seg"/);
  assert.match(ingestHtml, /<div[^>]*role="group" aria-label="03 \/ 错题怎么记" class="sh-seg"/);

  // 4. Generate
  const generateHtml = renderToStaticMarkup(inApp(m, h(m.Generate, {
    data, running: false, openDraft: noop, setPage: noop,
    genSource: 'sources', setGenSource: noop,
    gen: { kind: 'quiz', difficulty: 'medium', language: 'zh' }, setGen: noop,
    selectedSources: ['s1'], setSelectedSources: noop, setModal: noop,
    initialRetrieval: { ready: false },
  }), { data }));
  assert.match(generateHtml, /<div[^>]*role="group" aria-label="创建方式" class="sh-seg sh-seg--wrap source-mode"/);
  assert.match(generateHtml, /<div[^>]*role="group" aria-label="难度" class="sh-seg generate-seg"/);

  // 5. SkeletonCanvas (ExtendBox)
  const extendHtml = renderToStaticMarkup(inApp(m, h(m.ExtendBox, {
    node: { id: 'n1', term: 'Mutex' },
    skeleton: { id: 'sk1', nodes: [{ id: 'n1', term: 'Mutex' }], relations: [] },
  }), { data }));
  assert.match(extendHtml, /<div[^>]*role="group" aria-label="想做什么" class="sh-seg sh-seg--sm skc-extend-intents"/);

  // 6. Skeleton (mounted interactively so topics.list and skeleton.get resolve and render both 主题视图 & 骨架视图)
  const interactive = await loadInteractiveUi(`
    export { default as Skeleton } from './ui/Skeleton.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const hi = interactive.React.createElement;
  interactive.exports.setUiLanguage('zh');
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const stubCall = async (action) => {
    if (action === 'skeleton.topics') {
      return {
        topics: [{ key: 'Locks', topic: 'Locks', count: 2, decks: [{ deckId: 'dk1', deckTitle: 'OS Deck', count: 2 }] }],
        groups: { groups: [{ id: 'g1', title: 'Concurrency', topics: ['Locks'] }], ungrouped: [] },
      };
    }
    if (action === 'skeleton.list') {
      return {
        skeletons: [{ id: 'sk1', title: 'Concurrency Skeleton', nodes: 1, relations: 0, cardRefs: [{ deckId: 'dk1', cardId: 'c1' }], decks: 1, updatedAt: '2026-10-01T00:00:00Z' }],
      };
    }
    if (action === 'skeleton.get') {
      return {
        id: 'sk1', title: 'Concurrency Skeleton',
        nodes: [{ id: 'n1', term: 'Mutex', meaning: 'Lock', cards: [{ deckId: 'dk1', cardId: 'c1' }] }],
        relations: [], scope: [{ deckId: 'dk1', topic: 'Locks' }],
      };
    }
    return {};
  };
  try {
    await withBrowserGlobals(async () => {
      const mounted = interactive.mount(() => hi(
        interactive.exports.StudyServicesContext.Provider,
        { value: { call: stubCall, act: async () => ({}), busy: false, notify: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop } },
        hi(
          interactive.exports.AppContext.Provider,
          { value: { data, core: { call: stubCall, act: async () => ({}), busy: false, notify: noop, setError: noop } } },
          hi(interactive.exports.Skeleton, { data, onPractice: noop, focusId: 'sk1', onFocus: noop, onOpenOutline: noop }),
        ),
      ));
      try {
        await mounted.flush(5);
        const segGroups = mounted.findAll((n) => n.type === 'div' && n.props?.role === 'group' && String(n.props?.className || '').includes('sh-seg'));
        const labels = segGroups.map((g) => g.props['aria-label']);
        assert.ok(labels.includes('主题视图'), 'Skeleton renders 主题视图 SegmentedControl');
        assert.ok(labels.includes('骨架视图'), 'Skeleton renders 骨架视图 SegmentedControl');
      } finally {
        mounted.unmount();
      }
    });
  } finally {
    globalThis.localStorage = prevStorage;
  }

  // Retired hand-rolled CSS selectors are absent via parseCss AST
  for (const [file, selRe] of [
    ['ui/views.css', /\.exam-type-settings\s+button\b/],
    ['ui/skeleton.css', /\.sk-seg\b/],
    ['ui/skeleton.css', /\.skc-extend-intents\s+button\b/],
    ['ui/graph.css', /\.graph-mode\b/],
  ]) {
    const { declarations } = parseCss(readText(file));
    assert.deepEqual(
      declsMatching(declarations, (s) => selRe.test(s)),
      [],
      `${file} no longer carries ${selRe}`,
    );
  }
  const globalDecls = parseCss(globalCss()).declarations;
  for (const selRe of [/\.focus-switch\s+button\b/, /\.choice-grid\b/, /\.kind-grid\b/, /\.kind\.selected\b/]) {
    assert.deepEqual(
      declsMatching(globalDecls, (s) => selRe.test(s)),
      [],
      `global sheets no longer carry ${selRe}`,
    );
  }
});

test('wrapped segments: the thumb follows both axes, so a row that wraps (narrow sidebar) still slides to the right line', async () => {
  const { declarations } = parseCss(readText('ui/components/components.css'));
  assert.ok(declsMatching(declarations, (s) => /\.sh-seg$/.test(s)).some((d) => d.prop === 'flex-wrap' && d.value === 'wrap'), 'the row may wrap');
  assert.ok(declsMatching(declarations, (s) => /\.sh-seg$/.test(s)).some((d) => d.prop === 'position' && d.value === 'relative'), 'the group is the thumb offset parent');
  const thumbDecls = declsMatching(declarations, (s) => /\.sh-seg__thumb$/.test(s));
  assert.ok(thumbDecls.some((d) => d.prop === 'top' && d.value === '0'));
  assert.ok(thumbDecls.some((d) => d.prop === 'left' && d.value === '0'));

  const genCss = parseCss(readText('ui/generate-form.css'));
  assert.ok(
    declsMatching(genCss.declarations, (s) => /\.generate-kind$/.test(s))
      .some((d) => d.prop === 'flex-wrap' && d.value === 'wrap'),
    'the Generate kind row relies on wrapping',
  );

  // Runtime FLIP & wrapped two-axis thumb placement (offsetLeft, offsetTop, offsetWidth, offsetHeight)
  const interactive = await loadInteractiveUi(`
    export { SegmentedControl } from './ui/components/index.js';
  `);
  const hi = interactive.React.createElement;
  const prevRo = globalThis.ResizeObserver;

  await withBrowserGlobals(async () => {
    // Force synchronous layout-effect placement (without ResizeObserver deferring to rAF)
    globalThis.ResizeObserver = undefined;
    let currentValue = 'b';
    const itemBoxes = [
      { offsetLeft: 4, offsetTop: 4, offsetWidth: 60, offsetHeight: 32 },
      { offsetLeft: 70, offsetTop: 4, offsetWidth: 72, offsetHeight: 32 },
      { offsetLeft: 148, offsetTop: 4, offsetWidth: 68, offsetHeight: 32 },
      // Wrapped onto second row
      { offsetLeft: 4, offsetTop: 40, offsetWidth: 90, offsetHeight: 32 },
    ];
    const transforms = [];
    const attrs = new Map();
    const markStyle = {
      set transform(v) { transforms.push(v); this._transform = v; },
      get transform() { return this._transform; },
    };
    const markStub = { style: markStyle, get offsetWidth() { return 90; } };
    const groupStub = {
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      querySelectorAll: (sel) => (sel === ':scope > .sh-seg__item' ? itemBoxes : []),
    };

    const mounted = interactive.mount(() => hi(interactive.exports.SegmentedControl, {
      label: 'Pick',
      value: currentValue,
      wrap: true,
      options,
      onChange: noop,
    }));
    try {
      const groupNode = mounted.find((n) => n.type === 'div' && n.props?.role === 'group');
      const thumbNode = mounted.find((n) => n.type === 'span' && n.props?.className === 'sh-seg__thumb');
      groupNode.ref.current = groupStub;
      thumbNode.ref.current = markStub;

      // Trigger placement after wiring refs on the group & thumb
      currentValue = 'b';
      mounted.rerender();
      assert.equal(attrs.get('data-thumb'), 'on');
      assert.equal(transforms.at(-1), 'translate(70px, 4px)');

      // Switch to wrapped segment 'd' -> FLIP scale from old width (72/90 = 0.8), then translate(x, y) on row 2
      transforms.length = 0;
      currentValue = 'd';
      mounted.rerender();
      assert.equal(transforms[0], 'translate(70px, 4px) scale(0.8, 1)', 'resize animates via FLIP scale from old box');
      assert.equal(transforms.at(-1), 'translate(4px, 40px)', 'wrapped thumb slides across both x and y axes');
    } finally {
      mounted.unmount();
    }
  });
  if (prevRo !== undefined) globalThis.ResizeObserver = prevRo;
});

test('the thumb is told when the chosen segment is disabled, so no rule has to ask the page with a :has()', () => {
  const thumb = (out) => out.match(/<span[^>]*class="sh-seg__thumb"[^>]*>/)[0];
  assert.doesNotMatch(thumb(seg()), /data-muted/, 'an enabled choice');
  assert.match(thumb(seg({ value: 'c' })), /data-muted="true"/, 'the chosen option is disabled');
  assert.match(thumb(seg({ disabled: true })), /data-muted="true"/, 'the whole control is disabled');
  assert.doesNotMatch(thumb(seg({ value: 'zzz', disabled: true })), /data-muted/, 'nothing chosen: no thumb to mute');

  const { declarations } = parseCss(readText('ui/components/components.css'));
  assert.ok(
    declsMatching(declarations, (s) => s === '.sh-seg > .sh-seg__thumb[data-muted="true"]')
      .some((d) => d.prop === 'background'),
    'muted thumb rule exists without :has()',
  );
  assert.ok(
    declsMatching(declarations, (s) => s === '.sh-seg:not([data-thumb="on"]) > .sh-seg__item.is-active:disabled')
      .some((d) => d.prop === 'background'),
    'pre-mount disabled active fallback rule exists without :has()',
  );
});
