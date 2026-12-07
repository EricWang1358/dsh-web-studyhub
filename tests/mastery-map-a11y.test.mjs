import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const HAN = /[\u3400-\u9fff]/;
const noop = () => {};
const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, host: {} };

const ui = await loadInteractiveUi(`
  export * from './ui/mastery-map/model.js';
  export { default as MasteryMap } from './ui/mastery-map/MasteryMap.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
const h = ui.React.createElement;

const ptNode = (id, title, total, summary, extra = {}) => ({ key: `bk:${id}`, id, depth: 2, title, total, summary, ...extra });
const sampleOutline = () => ({
  status: 'ok', course: 'Algorithms', total: 10, placed: 10,
  summary: { total: 10, counts: { mastered: 4, familiar: 1, learning: 2, weak: 2, new: 1 }, due: 2, weak: 2, percent: 60 },
  documents: [],
  book: {
    id: 'bk-algo', notes: { id: 'notes-1' },
    nodes: [
      {
        key: 'bk:ch1', id: 'ch1', depth: 1, title: 'Dynamic Programming', total: 6,
        summary: { total: 6, counts: { mastered: 2, familiar: 1, learning: 1, weak: 2, new: 0 }, due: 2, weak: 2, percent: 58 },
        children: [
          ptNode('p1', 'State Transition Equations', 4, { total: 4, counts: { mastered: 2, familiar: 1, learning: 1, weak: 0, new: 0 }, due: 0, weak: 0, percent: 80 }),
          ptNode('p2', 'Knapsack Optimization', 2, { total: 2, counts: { mastered: 0, familiar: 0, learning: 0, weak: 2, new: 0 }, due: 2, weak: 2, percent: 15 }, { resume: { runId: 'r-1' } }),
          ptNode('p3', 'Bitmask DP', 0, { total: 0, counts: { mastered: 0, familiar: 0, learning: 0, weak: 0, new: 0 }, due: 0, weak: 0, percent: null }),
        ],
      },
      {
        key: 'bk:ch2', id: 'ch2', depth: 1, title: 'Graph Algorithms', total: 4,
        summary: { total: 4, counts: { mastered: 2, familiar: 0, learning: 1, weak: 0, new: 1 }, due: 0, weak: 0, percent: 61 },
        children: [
          ptNode('p4', 'Shortest Paths (Dijkstra)', 4, { total: 4, counts: { mastered: 2, familiar: 0, learning: 1, weak: 0, new: 1 }, due: 0, weak: 0, percent: 61 }),
        ],
      },
    ],
  },
});

function makeFocusable(name, docRef, { connected = true, attrs = {} } = {}) {
  const focusCalls = [];
  const el = {
    name, isConnected: connected, focusCalls,
    focus(opts) { focusCalls.push(opts); if (docRef()) docRef().activeElement = el; },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    contains: (node) => node === el,
    closest: () => null,
    getClientRects: () => [{ width: 80, height: 32 }],
  };
  return el;
}

function createDocHarness() {
  const listeners = new Map();
  let overlays = [];
  const doc = {
    activeElement: null,
    body: { tagName: 'BODY', isConnected: true, contains: () => false, addEventListener: noop, removeEventListener: noop },
    documentElement: { tagName: 'HTML', isConnected: true, style: {}, dataset: {}, contains: () => false, addEventListener: noop, removeEventListener: noop },
    head: { appendChild: noop },
    createElement: () => ({ style: {}, remove: noop, setAttribute: noop }),
    querySelector: () => null,
    querySelectorAll: (sel) => overlays.filter((ov) => sel.includes(ov.match)),
    addEventListener(type, fn) { const list = listeners.get(type) || []; list.push(fn); listeners.set(type, list); },
    removeEventListener(type, fn) { const list = listeners.get(type); const i = list ? list.indexOf(fn) : -1; if (i >= 0) list.splice(i, 1); },
  };
  const dispatch = (type, event) => { for (const fn of [...(listeners.get(type) || [])]) { fn(event); if (event.stopped) break; } };
  return { doc, dispatch, setOverlays(next) { overlays = next; } };
}

const makeKeyEvent = (key, extra = {}) => ({
  key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
  isComposing: false, keyCode: 0, nativeEvent: {}, defaultPrevented: false, stopped: false,
  target: {}, currentTarget: {},
  preventDefault() { this.defaultPrevented = true; },
  stopPropagation() { this.stopped = true; },
  ...extra,
});

const mountMap = (extraProps = {}, onParentKeyDown = null) => ui.mount(() => {
  const body = h(ui.exports.MasteryMap, {
    outline: sampleOutline(), course: 'Algorithms',
    onPracticeChapter: noop, onPracticePoint: noop, onGoGenerate: noop, onOpenBook: noop, ...extraProps,
  });
  return h(ui.exports.StudyServicesContext.Provider, { value: services },
    onParentKeyDown ? h('section', { 'data-test-host': 'graph', onKeyDown: onParentKeyDown }, body) : body);
});

const bubbleReactKeyDown = (event, ...nodes) => {
  for (const node of nodes) {
    node?.props?.onKeyDown?.(event);
    if (event.stopped) break;
  }
};

test('1. pure helpers (grid guard, toggle selection, injection-safe opener lookup) & heatmap grid keyboard navigation', async () => {
  const { shouldIgnoreMasteryGridKey, toggleMasterySelection, findMasteryOpener } = ui.exports;
  assert.equal(shouldIgnoreMasteryGridKey({ key: 'ArrowRight' }), false);
  for (const ev of [
    { key: 'ArrowLeft', altKey: true }, { key: 'ArrowRight', metaKey: true }, { key: 'Home', ctrlKey: true },
    { key: 'ArrowDown', shiftKey: true }, { key: 'ArrowRight', isComposing: true }, { key: 'ArrowRight', keyCode: 229 },
    { key: 'ArrowRight', defaultPrevented: true },
  ]) assert.equal(shouldIgnoreMasteryGridKey(ev), true);

  assert.deepEqual(toggleMasterySelection({ chapterId: 'c1', pointId: null }, 'c1', null), { chapterId: null, pointId: null });
  assert.deepEqual(toggleMasterySelection({ chapterId: 'c1', pointId: 'p1' }, 'c1', 'p1'), { chapterId: null, pointId: null });
  assert.deepEqual(toggleMasterySelection({ chapterId: 'c1', pointId: 'p1' }, 'c1', 'p2'), { chapterId: 'c1', pointId: 'p2' });
  assert.deepEqual(toggleMasterySelection({ chapterId: 'c1', pointId: 'p1' }, 'c1', null), { chapterId: null, pointId: null });

  // findMasteryOpener uses static selectors + getAttribute matching (never interpolates special chars) and scopes points by chapter.
  const weirdCh = 'deck"1\\]a:b\n\r\f\0';
  const weirdPt = 'topic"x\\]y:z\n\0';
  const seenSelectors = [];
  const otherPtBtn = makeFocusable('other-pt', () => null, { attrs: { 'data-mm-spine-point': weirdPt } });
  const scopedPtBtn = makeFocusable('scoped-pt', () => null, { attrs: { 'data-mm-spine-point': weirdPt } });
  const scopedChBtn = makeFocusable('scoped-ch', () => null);
  const spineItem = {
    getAttribute: (k) => (k === 'data-mm-spine-chapter' ? weirdCh : null),
    querySelector: (s) => (s === '.mm-spine__chapter-btn' ? scopedChBtn : null),
    querySelectorAll: (s) => { seenSelectors.push(s); return s === '[data-mm-spine-point]' ? [scopedPtBtn] : []; },
  };
  const fakeRoot = {
    querySelectorAll(sel) {
      seenSelectors.push(sel);
      if (sel === '[data-mm-spine-chapter]') return [spineItem];
      if (sel === '[data-mm-spine-point]') return [otherPtBtn, scopedPtBtn];
      return [];
    },
  };
  assert.equal(findMasteryOpener(fakeRoot, { chapterId: weirdCh, pointId: weirdPt }), scopedPtBtn, 'prefers chapter-scoped spine point with special chars');
  assert.equal(findMasteryOpener(fakeRoot, { chapterId: weirdCh, pointId: null }), scopedChBtn);
  assert.ok(seenSelectors.every((s) => !s.includes('deck') && !s.includes('topic')), 'never interpolates arbitrary IDs into CSS selectors');

  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = mountMap();
    try {
      const grid = () => mounted.find((n) => n.type === 'div' && n.props?.className === 'mm-grid');
      const cells = () => mounted.findAll((n) => n.type === 'button' && n.props?.['data-mm-chapter']);
      const cell0Target = { closest: () => ({ dataset: { mmGridIndex: '0' } }) };
      assert.equal(cells()[0].props.tabIndex, 0);
      assert.equal(cells()[1].props.tabIndex, -1);

      for (const extra of [
        { key: 'ArrowLeft', altKey: true }, { key: 'ArrowRight', metaKey: true }, { key: 'Home', ctrlKey: true },
        { key: 'ArrowDown', shiftKey: true }, { key: 'ArrowRight', isComposing: true }, { key: 'ArrowRight', keyCode: 229 },
      ]) {
        const ev = makeKeyEvent(extra.key, { ...extra, target: cell0Target });
        await mounted.act(() => grid().props.onKeyDown(ev));
        assert.equal(ev.defaultPrevented, false);
        assert.equal(cells()[0].props.tabIndex, 0);
      }

      const cleanRight = makeKeyEvent('ArrowRight', { target: cell0Target });
      await mounted.act(() => grid().props.onKeyDown(cleanRight));
      assert.equal(cleanRight.defaultPrevented, true);
      assert.equal(cells()[1].props.tabIndex, 0);
      assert.equal(cells()[0].props.tabIndex, -1);
    } finally { mounted.unmount(); ui.exports.setUiLanguage('zh'); }
  }, { document: harness.doc, window: { getComputedStyle: () => ({ gridTemplateColumns: '1fr 1fr' }) } });
});

test('2. ChapterInspector Escape stops before enclosing Graph host, yields to IME/overlays, and restores focus (incl. filtered-out fallback)', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    let parentClosed = 0;
    const mounted = mountMap({}, (ev) => {
      if (ev.key === 'Escape') { ev.stopPropagation(); parentClosed += 1; }
    });
    try {
      const host = () => mounted.find((n) => n.type === 'section' && n.props?.['data-test-host'] === 'graph');
      const mmRoot = () => mounted.find((n) => n.type === 'div' && n.props?.className === 'mm-root');
      const ch1Btn = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-chapter'] === 'bk:ch1');
      const ch2Btn = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-chapter'] === 'bk:ch2');
      const inspector = (id = 'bk:ch1') => mounted.find((n) => n.type === 'div' && n.props?.['data-mm-inspector'] === id);
      const allFilterBtn = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-filter'] === 'all');

      const triggerEl = makeFocusable('ch1-trigger', () => globalThis.document, { attrs: { 'data-mm-chapter': 'bk:ch1' } });
      const insideEl = makeFocusable('inspector-btn', () => globalThis.document);
      const fallbackEl = makeFocusable('ch1-fallback', () => globalThis.document, { attrs: { 'data-mm-chapter': 'bk:ch1' } });
      let mountedCells = [fallbackEl];
      mmRoot().ref.current.querySelectorAll = (sel) => (sel === '[data-mm-chapter]' ? mountedCells : []);

      await mounted.act(() => click(ch1Btn(), { currentTarget: triggerEl }));
      assert.ok(inspector()?.props?.id);
      assert.equal(ch1Btn().props['aria-controls'], inspector().props.id);

      // Guarded Escape (IME, defaultPrevented, .sh-menu, dialog[open], [role="dialog"]) leaves inspector open.
      for (const ev of [
        makeKeyEvent('Escape', { target: insideEl, isComposing: true }),
        makeKeyEvent('Escape', { target: insideEl, keyCode: 229 }),
        makeKeyEvent('Escape', { target: insideEl, defaultPrevented: true }),
      ]) {
        await mounted.act(() => mmRoot().props.onKeyDown(ev));
        assert.ok(inspector());
      }
      for (const match of ['.sh-menu', 'dialog[open]', '[role="dialog"]']) {
        harness.setOverlays([{ match, getClientRects: () => [{ width: 120, height: 80 }], contains: () => false }]);
        const blocked = makeKeyEvent('Escape', { target: insideEl });
        await mounted.act(() => mmRoot().props.onKeyDown(blocked));
        assert.equal(blocked.defaultPrevented, false);
        assert.ok(inspector());
      }
      harness.setOverlays([]);

      // First Escape inside MasteryMap closes ChapterInspector (NOT enclosing Graph host) and restores focus.
      const firstEsc = makeKeyEvent('Escape', { target: insideEl });
      await mounted.act(() => bubbleReactKeyDown(firstEsc, mmRoot(), host()));
      assert.equal(firstEsc.defaultPrevented, true);
      assert.equal(firstEsc.stopped, true);
      assert.equal(inspector(), null);
      assert.equal(parentClosed, 0, 'first Escape must close ChapterInspector without closing enclosing Graph');
      assert.equal(globalThis.document.activeElement, triggerEl);
      assert.deepEqual(triggerEl.focusCalls.at(-1), { preventScroll: true });

      // Second Escape (inspector closed) bubbles to enclosing Graph host.
      const secondEsc = makeKeyEvent('Escape', { target: triggerEl });
      await mounted.act(() => bubbleReactKeyDown(secondEsc, mmRoot(), host()));
      assert.equal(parentClosed, 1, 'second Escape reaches enclosing Graph host');

      // document.body fallback Escape closes open inspector, while off-root unrelated targets are ignored.
      await mounted.act(() => click(ch1Btn(), { currentTarget: triggerEl }));
      const unrelatedEl = makeFocusable('unrelated', () => globalThis.document);
      await mounted.act(() => harness.dispatch('keydown', makeKeyEvent('Escape', { target: unrelatedEl })));
      assert.ok(inspector(), 'document listener ignores Escape on unrelated off-root targets');
      await mounted.act(() => harness.dispatch('keydown', makeKeyEvent('Escape', { target: harness.doc.body })));
      assert.equal(inspector(), null, 'document.body fallback Escape closes ChapterInspector');
      assert.equal(globalThis.document.activeElement, triggerEl);

      // Disconnected trigger + 收起 restores via findMasteryOpener; filtered-out chapter falls back to filter bar instead of body.
      const staleTrigger = makeFocusable('stale', () => globalThis.document, { connected: false });
      await mounted.act(() => click(ch1Btn(), { currentTarget: staleTrigger }));
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && mounted.text(n) === '收起')));
      assert.equal(globalThis.document.activeElement, fallbackEl);

      await mounted.act(() => click(ch2Btn(), { currentTarget: staleTrigger }));
      assert.ok(inspector('bk:ch2'));
      mountedCells = [fallbackEl]; // bk:ch2 filtered out after clicking weak filter
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-mm-filter'] === 'weak')));
      globalThis.document.activeElement = harness.doc.body;
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && mounted.text(n) === '收起')));
      assert.equal(inspector('bk:ch2'), null);
      assert.equal(globalThis.document.activeElement, allFilterBtn().ref.current, 'filtered-out opener falls back to filter control instead of body');
    } finally { mounted.unmount(); ui.exports.setUiLanguage('zh'); }
  }, { document: harness.doc });
});

test('3. Spine point pills expose aria-pressed & aria-controls, switch points, toggle off via pill/chapter/heatmap, and restore focus on Escape', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = mountMap({ defaultLayout: 'spine' });
    try {
      const mmRoot = () => mounted.find((n) => n.type === 'div' && n.props?.className === 'mm-root');
      const ch1Btn = () => mounted.find((n) => n.type === 'button' && n.props?.className?.includes('mm-spine__chapter-btn') && mounted.text(n).includes('Dynamic Programming'));
      const p1Pill = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-spine-point'] === 'bk:p1');
      const p2Pill = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-spine-point'] === 'bk:p2');
      const p4Pill = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-spine-point'] === 'bk:p4');
      const inspector = (id) => mounted.find((n) => n.type === 'div' && n.props?.['data-mm-inspector'] === id);

      // Select p1 -> switch to sibling p2 in same chapter -> click aria-pressed="true" chapter button toggles inspector closed!
      await mounted.act(() => click(p1Pill()));
      const panel1 = inspector('bk:ch1');
      assert.ok(panel1?.props?.id);
      assert.equal(p1Pill().props['aria-pressed'], true);
      assert.equal(p1Pill().props['aria-controls'], panel1.props.id);
      assert.equal(ch1Btn().props['aria-pressed'], true);
      assert.equal(ch1Btn().props['aria-controls'], panel1.props.id);

      await mounted.act(() => click(p2Pill()));
      assert.equal(p1Pill().props['aria-pressed'], false);
      assert.equal(p1Pill().props['aria-controls'], undefined);
      assert.equal(p2Pill().props['aria-pressed'], true);
      assert.equal(p2Pill().props['aria-controls'], panel1.props.id);

      await mounted.act(() => click(ch1Btn()));
      assert.equal(inspector('bk:ch1'), null, 'clicking aria-pressed="true" spine chapter button closes inspector even when a point is focused');
      assert.equal(ch1Btn().props['aria-pressed'], false);
      assert.equal(ch1Btn().props['aria-controls'], undefined);

      // Select p4 -> Escape restores focus to p4 -> re-open & re-click p4 toggles closed -> re-open, switch to heatmap & click ch2 cell toggles closed!
      const p4El = makeFocusable('p4-pill', () => globalThis.document);
      await mounted.act(() => click(p4Pill(), { currentTarget: p4El }));
      assert.ok(inspector('bk:ch2'));
      await mounted.act(() => mmRoot().props.onKeyDown(makeKeyEvent('Escape', { target: p4El })));
      assert.equal(inspector('bk:ch2'), null);
      assert.equal(globalThis.document.activeElement, p4El);

      await mounted.act(() => click(p4Pill(), { currentTarget: p4El }));
      await mounted.act(() => click(p4Pill(), { currentTarget: p4El }));
      assert.equal(inspector('bk:ch2'), null, 're-clicking active spine point pill toggles inspector off');

      await mounted.act(() => click(p4Pill(), { currentTarget: p4El }));
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && mounted.text(n) === '热力矩阵')));
      const ch2Cell = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-chapter'] === 'bk:ch2');
      assert.equal(ch2Cell().props['aria-pressed'], true);
      await mounted.act(() => click(ch2Cell()));
      assert.equal(inspector('bk:ch2'), null, 'clicking aria-pressed="true" heatmap cell closes inspector after spine point selection');
      assert.equal(ch2Cell().props['aria-pressed'], false);
    } finally { mounted.unmount(); ui.exports.setUiLanguage('zh'); }
  }, { document: harness.doc });
});

test('4. Filter-clear recovers focus, polite role="status" announces filtered count, and point action buttons carry unique titles (zh & en)', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = mountMap();
    try {
      const statusNode = () => mounted.find((n) => n.type === 'div' && n.props?.role === 'status' && n.props?.['aria-live'] === 'polite' && String(n.props?.className || '').includes('sh-visually-hidden'));
      const searchInput = () => mounted.find((n) => n.type === 'input' && String(n.props?.className || '').includes('mm-search'));
      const allFilterBtn = () => mounted.find((n) => n.type === 'button' && n.props?.['data-mm-filter'] === 'all');

      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-mm-filter'] === 'weak')));
      assert.equal(mounted.text(statusNode()), '共 1 章');

      globalThis.document.activeElement = harness.doc.body;
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && mounted.text(n) === '清除筛选')));
      assert.equal(globalThis.document.activeElement, allFilterBtn().ref.current);
      assert.equal(mounted.text(statusNode()), '共 2 章');

      await mounted.act(() => searchInput().props.onChange({ target: { value: 'no-such-topic' } }));
      globalThis.document.activeElement = harness.doc.body;
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && mounted.text(n) === '显示全部')));
      assert.equal(globalThis.document.activeElement, searchInput().ref.current);

      await mounted.act(() => searchInput().props.onChange({ target: { value: 'Dijkstra' } }));
      globalThis.document.activeElement = harness.doc.body;
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && mounted.text(n) === '清除筛选')));
      assert.equal(globalThis.document.activeElement, searchInput().ref.current);

      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-mm-chapter'] === 'bk:ch1')));
      for (const [lang, expected] of [
        ['zh', { p1: '去练 · State Transition Equations', p2: '继续 · Knapsack Optimization', p3: '去出题 · Bitmask DP', book: '打开书页 · State Transition Equations', status: '共 2 章' }],
        ['en', { p1: 'Practise · State Transition Equations', p2: 'Resume · Knapsack Optimization', p3: 'Generate questions · Bitmask DP', book: 'Open the book page · State Transition Equations', status: '2 chapters' }],
      ]) {
        ui.exports.setUiLanguage(lang);
        mounted.rerender();
        const labels = [
          [mounted.find((n) => n.type === 'button' && n.props?.['data-mm-practice-point'] === 'bk:p1').props['aria-label'], expected.p1],
          [mounted.find((n) => n.type === 'button' && n.props?.['data-mm-practice-point'] === 'bk:p2').props['aria-label'], expected.p2],
          [mounted.find((n) => n.type === 'button' && n.props?.['data-mm-generate-point'] === 'bk:p3').props['aria-label'], expected.p3],
          [mounted.find((n) => n.type === 'button' && n.props?.['data-mm-book-point'] === 'bk:p1').props['aria-label'], expected.book],
          [mounted.text(statusNode()), expected.status],
        ];
        for (const [actual, want] of labels) {
          assert.equal(actual, want);
          if (lang === 'en') assert.equal(HAN.test(actual), false, `EN aria text must not contain Han: ${actual}`);
        }
      }
    } finally { mounted.unmount(); ui.exports.setUiLanguage('zh'); }
  }, { document: harness.doc });
});
