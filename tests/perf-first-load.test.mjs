/* Issue #1997: First-screen load performance regression suite (TDD).
   Verifies all 3 Top Bottlenecks:
   1. Non-daily modals, overlays, Manage/AudioImport views, Tour steps and collapsed HomeBookPlansBody stay out of the workspace static closure.
   2. ui/agent-prompts/index.js and lib/application-messages.js stay out of the Chinese workspace static closure while preserving synchronous isHandOff(), dynamic send(), and English uiMessage() parity.
   3. Startup CPU hotspots: lazy/pre-filtered nextStepFacts().newSources, lazy i18n mergeCatalogues on zh boot, and cached Intl.DateTimeFormat in ui/format.js. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { buildHostClient, englishOnDemand } from '../scripts/build.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

function workspaceClosureInputs(built) {
  const outputs = new Map(Object.entries(built.metafile.outputs).map(([p, out]) => [basename(p), out]));
  const workspace = [...outputs].find(([, out]) => out.entryPoint === 'ui/host/workspace.jsx')?.[0];
  assert.ok(workspace, 'workspace entry chunk exists');
  const chunks = new Set();
  const stack = [workspace];
  while (stack.length) {
    const name = stack.pop();
    if (chunks.has(name)) continue;
    chunks.add(name);
    for (const edge of outputs.get(name).imports) {
      if (!edge.external && edge.kind === 'import-statement') stack.push(basename(edge.path));
    }
  }
  const inputs = new Set([...chunks].flatMap((name) => Object.keys(outputs.get(name).inputs)));
  return { chunks, inputs, outputs };
}

test('Bottleneck 1 & 2: deferred modals, overlays, views, HomeBookPlansBody, agent-prompts/index, and lib/application-messages are excluded from initial workspace static closure', async () => {
  const built = await buildHostClient({ write: false });
  const { inputs } = workspaceClosureInputs(built);

  const mustExclude = [
    // Bottleneck 1: modals, overlays, non-daily views, collapsed HomeBookPlans body, ImportHub & tour steps
    'ui/CourseSettings.jsx',
    'ui/course-settings.css',
    'ui/FocusIntakeDialog.jsx',
    'ui/VoicePackDialog.jsx',
    'ui/RemoveDeckDialog.jsx',
    'ui/tour/SampleControls.jsx',
    'ui/companions/CompanionViewer.jsx',
    'ui/companions/CompanionBuildDialog.jsx',
    'ui/app/modals/AddSourceDialog.jsx',
    'ui/ImportHub.jsx',
    'ui/import-hub.css',
    'ui/app/modals/FlagDialog.jsx',
    'ui/app/modals/SourceListDialog.jsx',
    'ui/app/modals/StartConfirmDialog.jsx',
    'ui/Manage.jsx',
    'ui/AudioImport.jsx',
    'ui/tour/Tour.jsx',
    'ui/tour/steps.js',
    'ui/ShortcutHelp.jsx',
    'ui/hand-off/HandOffSheet.jsx',
    'ui/book/HomeBookPlansBody.jsx',
    'ui/book/book.css',
    // Bottleneck 2: prompt-builder barrel and English-only application-messages
    'ui/agent-prompts/index.js',
    'lib/application-messages.js',
    'lib/application-messages-en.js',
  ];

  const leaked = mustExclude.filter((file) => inputs.has(file));
  assert.deepEqual(leaked, [], `these deferred modules leaked into the workspace initial static closure: ${leaked.join(', ')}`);
});

test('Bottleneck 1: TopicChips carries the stylesheet of .topic-field*, so 录入重点… is styled without the course settings panel having opened', async () => {
  const result = await build({
    entryPoints: ['ui/TopicChips.jsx'], bundle: true, write: false, metafile: true, format: 'esm', platform: 'browser',
    loader: { '.css': 'text' }, external: ['react', 'react-dom', 'react/jsx-runtime'], logLevel: 'silent', jsx: 'transform',
  });
  const sheets = Object.keys(result.metafile.inputs).filter((file) => file.endsWith('.css'));
  const styled = sheets.filter((file) => /\.topic-field__list\b/.test(readFileSync(file, 'utf8')));
  assert.deepEqual(styled, ['ui/topic-chips.css'], `the .topic-field rules come with TopicChips (stylesheets in its graph: ${sheets.join(', ')})`);
  assert.doesNotMatch(readFileSync('ui/course-settings.css', 'utf8'), /\.topic-field/, 'course-settings.css no longer owns the chips');
});

test('Bottleneck 1: ExamCountdown lives in ui/ExamCountdown.jsx, not in ui/CourseSettings.jsx; CORE_TOUR_LENGTH matches TOUR_STEPS', async () => {
  const m = await loadUi(`
    export { ExamCountdown, examCountdown, examFormatLabel } from './ui/ExamCountdown.jsx';
    export * as CourseSettingsModule from './ui/CourseSettings.jsx';
    export { CORE_TOUR_LENGTH, FULL_TOUR_ORDER } from './ui/tour/constants.js';
    export { TOUR_STEPS, inCoreTour, CORE_TOUR_LENGTH as STEPS_CORE_LENGTH } from './ui/tour/steps.js';
  `);
  assert.equal(typeof m.ExamCountdown, 'function');
  assert.equal(m.CourseSettingsModule.ExamCountdown, undefined, 'the heading countdown stays out of the course settings module');
  assert.equal(m.CORE_TOUR_LENGTH, m.STEPS_CORE_LENGTH);
  const actualCoreLength = m.TOUR_STEPS.filter((step) => m.inCoreTour(step) && step.line !== true).length;
  assert.equal(m.CORE_TOUR_LENGTH, actualCoreLength, 'CORE_TOUR_LENGTH stays in sync with TOUR_STEPS');
});

test('Bottleneck 2: ui/agent-prompts/ids.js provides synchronous isHandOff() matching HAND_OFFS, and useHandOff().send() dynamically loads prompts', async () => {
  const m = await loadUi(`
    export { HAND_OFF_IDS, isHandOff } from './ui/agent-prompts/ids.js';
    export { HAND_OFFS, isHandOff as indexIsHandOff, handOffText } from './ui/agent-prompts/index.js';
  `);
  assert.deepEqual([...m.HAND_OFF_IDS].sort(), Object.keys(m.HAND_OFFS).sort(), 'HAND_OFF_IDS matches HAND_OFFS keys exactly');
  assert.equal(m.isHandOff('book.edit'), true);
  assert.equal(m.isHandOff('coach.debrief'), true);
  assert.equal(m.isHandOff('toString'), false);
  assert.equal(m.isHandOff('no.such.id'), false);
  assert.equal(m.indexIsHandOff('book.edit'), true);

  // Verify useHandOff().send() works dynamically with real hook mount
  const interactive = await loadInteractiveUi(`
    export { useHandOff } from './ui/hand-off/use-hand-off.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { useHandOff, StudyServicesContext, setUiLanguage } = interactive.exports;
  const h = interactive.React.createElement;
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const sent = [];
    const study = {
      askInChat: async (text) => { sent.push(text); return 'filled'; },
      notify: () => {},
      host: { capabilities: { chat: true } },
    };
    let api;
    function Probe() { api = useHandOff(); return null; }
    const mounted = interactive.mount(() => h(StudyServicesContext.Provider, { value: study }, h(Probe)));
    try {
      assert.throws(() => api.action('unknown.id', {}), /Unknown hand-off/);
      const outcome = await api.send('guide.start', {});
      assert.equal(outcome, 'filled');
      assert.equal(sent.length, 1);
      assert.equal(sent[0], m.handOffText('guide.start', {}, 'zh'));
    } finally {
      mounted.unmount();
    }
  });
});

test('Bottleneck 2: a mounted useHandOff() warms the prompt chunk, so a click fills the chat in the same tick (not one async hop later)', async () => {
  const interactive = await loadInteractiveUi(`
    export { useHandOff } from './ui/hand-off/use-hand-off.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { useHandOff, StudyServicesContext, setUiLanguage } = interactive.exports;
  const h = interactive.React.createElement;
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const sent = [];
    const study = { askInChat: async (text) => { sent.push(text); return 'filled'; }, notify: () => {}, host: { capabilities: { chat: true } } };
    let api;
    function Probe() { api = useHandOff(); return null; }
    const mounted = interactive.mount(() => h(StudyServicesContext.Provider, { value: study }, h(Probe)));
    try {
      await mounted.flush(10);
      const pending = api.send('guide.start', {});
      assert.equal(sent.length, 1, 'object input reaches askInChat synchronously once the prompt chunk is warm (the click is not deferred a tick)');
      assert.equal(await pending, 'filled');
    } finally {
      mounted.unmount();
    }
  });
});

test('Bottleneck 2: host englishOnDemand defers lib/application-messages.js on zh boot and preserves full English uiMessage() template parity', async (t) => {
  const reactStub = {
    name: 'react-stub',
    setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'react-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'react-stub' }, () => ({ contents: 'export const useSyncExternalStore = subscribe => subscribe;', loader: 'js' }));
    },
  };
  const outdir = await mkdtemp(join(tmpdir(), 'studyhub-perf-i18n-'));
  t.after(() => rm(outdir, { recursive: true, force: true }));
  const built = await build({
    stdin: { contents: `export * from './ui/i18n.js';`, resolveDir: process.cwd(), sourcefile: 'host-i18n-entry.js' },
    bundle: true, splitting: true, format: 'esm', platform: 'neutral', outdir, entryNames: 'i18n', chunkNames: '[name]-[hash]',
    metafile: true, plugins: [reactStub, englishOnDemand], logLevel: 'silent',
  });
  const entryMeta = Object.entries(built.metafile.outputs).find(([p]) => basename(p) === 'i18n.js')?.[1];
  assert.ok(entryMeta);
  const entryInputs = Object.keys(entryMeta.inputs);
  assert.ok(!entryInputs.some((p) => /^(?:[^:]*[\\/])?lib[\\/]application-messages\.js$/.test(p)), 'lib/application-messages.js is excluded from the Chinese entry chunk');

  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map([['study-ui-language', 'zh']]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  t.after(() => {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  });

  const i18n = await import(pathToFileURL(join(outdir, 'i18n.js')).href);
  assert.equal(i18n.getUiLanguage(), 'zh');
  assert.equal(i18n.uiMessage('这个操作现在不可用。'), '这个操作现在不可用。');
  i18n.setUiLanguage('en');
  await i18n.loadEnglishCatalogue();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(i18n.getUiLanguage(), 'en');
  assert.equal(i18n.uiMessage('这个操作现在不可用。'), 'That is not available right now.');
  assert.equal(i18n.uiMessage('备考计划阶段最多 6 个'), 'A study plan can have at most 6 phases', 'regex templates in lib/application-messages.js work in English mode');
});

test('Bottleneck 3a: nextStepFacts().newSources is a lazy memoized enumerable getter, skipped when due/resume/draft wins, and pre-filters old sources', async () => {
  const m = await loadUi(`
    export { nextStep, nextStepFacts } from './ui/study-map/next-step.js';
    export { nextCardView } from './ui/study-map/next-card-view.js';
  `);
  const NOW = new Date(2026, 9, 28, 10, 0, 0);
  const day = (offset) => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() + offset, 9, 0, 0).toISOString();

  // 1. When `due` wins, sources must NOT be grouped at all (neither by nextStepFacts, nextStep, nor nextCardView)
  let touchedTrap = 0;
  const trappedSource = {
    id: 's-trap',
    title: 'Trapped.pdf',
    createdAt: day(-1),
    get document() {
      touchedTrap += 1;
      return { id: 'a'.repeat(64), format: 'pdf', page: 1 };
    },
  };
  const dueData = {
    root: '/lib',
    model: { ready: true },
    decks: [{ id: 'd1', title: 'D', course: 'A', wrong: 0 }],
    sources: [trappedSource],
    drafts: [],
    jobs: [],
    courses: [],
    today: { due: 3, weak: 0, new: 0, size: 3, ahead: false },
  };
  const facts = m.nextStepFacts(dueData, { now: NOW });
  assert.equal(typeof Object.getOwnPropertyDescriptor(facts, 'newSources')?.get, 'function', 'newSources is an own getter');
  assert.ok(Object.keys(facts).includes('newSources'), 'newSources stays enumerable');
  const step = m.nextStep(facts);
  assert.deepEqual(step, { id: 'due', surface: 'card' });
  const card = m.nextCardView(step.id, facts, { today: { label: '开始', run: () => {} } });
  assert.equal(card.id, 'due');
  assert.equal(touchedTrap, 0, 'groupSourcesByDocument never ran while higher-priority due won');

  // 2. Accessing facts.newSources computes once and memoizes
  const firstRead = facts.newSources;
  const secondRead = facts.newSources;
  assert.equal(firstRead, secondRead, 'newSources result is memoized across reads');
  assert.equal(firstRead.count, 1);
  assert.ok(touchedTrap > 0, 'getter actually evaluated when read');

  // 3. Pre-filter skips old sources before groupSourcesByDocument / describe()
  let oldTextRead = 0;
  const oldSource = {
    id: 'old-1',
    title: 'Old.md',
    createdAt: day(-60),
    get text() {
      oldTextRead += 1;
      return 'old content';
    },
  };
  const recentSource = { id: 'new-1', title: 'New.md', createdAt: day(-2), text: 'fresh' };
  const sparseFacts = m.nextStepFacts({
    ...dueData,
    today: { due: 0, weak: 0, new: 0, size: 0, ahead: false },
    sources: [oldSource, recentSource],
  }, { now: NOW });
  assert.deepEqual(m.nextStep(sparseFacts), { id: 'new-source', surface: 'card' });
  assert.equal(sparseFacts.newSources.count, 1);
  assert.deepEqual(sparseFacts.newSources.sourceIds, ['new-1']);
  assert.equal(oldTextRead, 0, 'old source outside 14-day window never entered groupSourcesByDocument/describe()');

  // 4. Multi-part document where one part is old and another is recent preserves ALL parts of the document
  const docHash = 'b'.repeat(64);
  const multiPartFacts = m.nextStepFacts({
    ...dueData,
    today: { due: 0, weak: 0, new: 0, size: 0, ahead: false },
    sources: [
      { id: 'pdf-p1', title: 'Slides · p.1', createdAt: day(-45), text: 'p1', document: { id: docHash, format: 'pdf', page: 1 } },
      { id: 'pdf-p2', title: 'Slides · p.2', createdAt: day(-1), text: 'p2', document: { id: docHash, format: 'pdf', page: 2 } },
    ],
  }, { now: NOW });
  assert.deepEqual(m.nextStep(multiPartFacts), { id: 'new-source', surface: 'card' });
  assert.equal(multiPartFacts.newSources.count, 1);
  assert.deepEqual(multiPartFacts.newSources.sourceIds, ['pdf-p1', 'pdf-p2'], 'older page of a recently updated multi-part document stays grouped');
});

test('Bottleneck 3b: ui/i18n.js skips mergeCatalogues() on Chinese boot even when ENGLISH_SOURCES is bundled', async (t) => {
  const reactStub = {
    name: 'react-stub',
    setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'react-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'react-stub' }, () => ({ contents: 'export const useSyncExternalStore = subscribe => subscribe;', loader: 'js' }));
    },
  };
  const spyCatalogue = {
    name: 'spy-catalogue',
    setup(b) {
      b.onResolve({ filter: /english-catalogue\.js$/ }, () => ({ path: 'spy-english-catalogue', namespace: 'spy-cat' }));
      b.onLoad({ filter: /.*/, namespace: 'spy-cat' }, () => ({
        loader: 'js',
        contents: `
          export let reads = 0;
          export const ENGLISH_SOURCES = new Proxy({ 'en.json': { '重新加载状态': 'Reload status' } }, {
            ownKeys(target) { reads += 1; return Reflect.ownKeys(target); },
            get(target, prop, receiver) { if (prop === 'en.json') reads += 1; return Reflect.get(target, prop, receiver); },
          });
          export const APP_MESSAGES = {};
        `,
      }));
    },
  };
  const outdir = await mkdtemp(join(tmpdir(), 'studyhub-perf-lazy-merge-'));
  t.after(() => rm(outdir, { recursive: true, force: true }));
  await build({
    stdin: { contents: `export * from './ui/i18n.js'; export { reads } from './ui/english-catalogue.js';`, resolveDir: process.cwd(), sourcefile: 'entry.js' },
    bundle: true, format: 'esm', platform: 'neutral', outdir, entryNames: 'bundle',
    plugins: [reactStub, spyCatalogue], logLevel: 'silent',
  });
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => (k === 'study-ui-language' ? 'zh' : null), setItem() {} },
  });
  t.after(() => {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
  });

  const mod = await import(pathToFileURL(join(outdir, 'bundle.js')).href);
  assert.equal(mod.getUiLanguage(), 'zh');
  assert.equal(mod.ui('重新加载状态'), '重新加载状态');
  assert.equal(mod.reads, 0, 'ENGLISH_SOURCES is NOT traversed / merged at module load when language is zh');
  mod.setUiLanguage('en');
  assert.equal(mod.ui('重新加载状态'), 'Reload status');
  assert.ok(mod.reads > 0, 'ENGLISH_SOURCES merges lazily on first English lookup');
});

test('Bottleneck 3c: formatDateTime caches Intl.DateTimeFormat instances per (locale, shape) and preserves exact output across all shapes', async () => {
  const m = await loadUi(`
    export { formatDateTime } from './ui/format.js';
    export { setUiLanguage, uiLocale } from './ui/i18n.js';
  `);
  const OriginalDTF = Intl.DateTimeFormat;
  let constructed = 0;
  function CountingDTF(...args) {
    constructed += 1;
    return new OriginalDTF(...args);
  }
  CountingDTF.prototype = OriginalDTF.prototype;
  CountingDTF.supportedLocalesOf = OriginalDTF.supportedLocalesOf;
  Intl.DateTimeFormat = CountingDTF;
  try {
    const shapes = {
      short: { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
      day: { year: 'numeric', month: 'short', day: 'numeric' },
      stamp: { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' },
      date: { year: 'numeric', month: 'numeric', day: 'numeric' },
      weekday: { weekday: 'short', month: 'short', day: 'numeric' },
      weekdayYear: { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' },
      time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
      timeSeconds: { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
      longDay: { month: 'long', day: 'numeric', weekday: 'short' },
      monthDay: { month: 'long', day: 'numeric' },
      weekdayLong: { weekday: 'long' },
    };
    const sample = '2026-10-04T08:05:09';
    for (const lang of ['zh', 'en']) {
      m.setUiLanguage(lang);
      const locale = m.uiLocale();
      for (const [shape, opts] of Object.entries(shapes)) {
        const expected = new OriginalDTF(locale, opts).format(Date.parse(sample));
        const before = constructed;
        const first = m.formatDateTime(sample, shape);
        assert.equal(first, expected, `${lang}/${shape} matches Intl.DateTimeFormat`);
        const afterFirst = constructed;
        for (let i = 0; i < 10; i++) {
          assert.equal(m.formatDateTime(sample, shape), expected);
        }
        assert.equal(constructed, afterFirst, `${lang}/${shape}: repeated calls reuse cached formatter (no extra constructions)`);
        assert.equal(afterFirst - before, 1, `${lang}/${shape}: constructs one cached Intl.DateTimeFormat`);
      }
    }
    assert.equal(m.formatDateTime('invalid-date', 'short'), '');
    assert.equal(m.formatDateTime(null, 'day'), '');
    assert.equal(m.formatDateTime('', 'stamp'), '');
    assert.equal(m.formatDateTime(1e20, 'short'), '', 'timestamps beyond ECMAScript TimeClip return empty string instead of throwing');
    assert.equal(m.formatDateTime(-1e20, 'day'), '');
  } finally {
    Intl.DateTimeFormat = OriginalDTF;
    m.setUiLanguage('zh');
  }
});

test('Bottleneck 1: lazyBoundary catches both load() rejections and missing/throwing pick(mod) exports, renders dismissible Dialog CrashFallback, and recovers on retry', async () => {
  const interactive = await loadInteractiveUi(`
    export { lazyBoundary } from './ui/lazy-boundary.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { lazyBoundary, setUiLanguage } = interactive.exports;
  const h = interactive.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // Case A: load() rejects, renders CrashFallback inside Dialog, invokes onErrorClose, then recovers on retry
    let attemptA = 0;
    const LazyReject = lazyBoundary(
      () => {
        attemptA += 1;
        if (attemptA === 1) return Promise.reject(new Error('network boom'));
        return Promise.resolve({ default: ({ label }) => h('div', { 'data-ok': 'yes' }, label) });
      },
      { onErrorClose: ({ onClose, onDismissed }) => { onClose?.(); onDismissed?.(); } },
    );
    let closed = 0, dismissed = 0;
    const mountedA = interactive.mount(() => h(LazyReject, {
      label: 'loaded-ok',
      onClose: () => { closed += 1; },
      onDismissed: () => { dismissed += 1; },
    }));
    try {
      await mountedA.flush(5);
      assert.match(mountedA.text(), /这个页面没能打开/);
      const dialogNode = mountedA.find((node) => node.type === 'dialog');
      assert.ok(dialogNode, 'modal error renders inside a dismissible Dialog');
      const closeBtn = mountedA.find((node) => node.type === 'button' && node.props?.['aria-label'] === '关闭');
      assert.ok(closeBtn, 'error Dialog has a close button');
      await mountedA.act(() => click(closeBtn));
      assert.equal(closed, 1);
      assert.equal(dismissed, 1, 'onErrorClose runs when dismissing error Dialog');

      const retryBtn = mountedA.find((node) => node.type === 'button' && /重新加载/.test(interactive.textOf(node)));
      assert.ok(retryBtn, 'CrashFallback offers retry button');
      await mountedA.act(() => click(retryBtn));
      await mountedA.flush(5);
      assert.match(mountedA.text(), /loaded-ok/, 'retry recovers and renders the loaded component');
    } finally {
      mountedA.unmount();
    }

    // Case B: pick(mod) returns undefined on first load, then returns valid component on retry (zero unhandled rejection)
    let attemptB = 0;
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const LazyMissing = lazyBoundary(
      () => {
        attemptB += 1;
        return Promise.resolve(attemptB === 1 ? {} : { Named: () => h('span', null, 'named-ok') });
      },
      { pick: (mod) => mod.Named },
    );
    const mountedB = interactive.mount(() => h(LazyMissing, {}));
    try {
      await mountedB.flush(5);
      assert.equal(unhandled.length, 0, 'missing pick(mod) export does not trigger unhandledRejection');
      assert.match(mountedB.text(), /这个页面没能打开/, 'missing export falls into CrashFallback instead of hanging in LoadingState');
      const retryBtn = mountedB.find((node) => node.type === 'button' && /重新加载/.test(interactive.textOf(node)));
      await mountedB.act(() => click(retryBtn));
      await mountedB.flush(5);
      assert.match(mountedB.text(), /named-ok/, 'retry after missing export recovers cleanly');
    } finally {
      process.off('unhandledRejection', onUnhandled);
      mountedB.unmount();
    }
  });
});

test('Bottleneck 1: closing the HandOffSheet loading shell still reports onClosed(false) and calls onClose', async () => {
  const interactive = await loadInteractiveUi(`
    export { default as HandOffSheet } from './ui/hand-off/lazy-sheet.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { HandOffSheet, setUiLanguage } = interactive.exports;
  const h = interactive.React.createElement;
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const closed = [], ended = [];
    // No flush: the LazyDialogs chunk has not arrived, so the shell is what the learner sees.
    const mounted = interactive.mount(() => h(HandOffSheet, {
      sheet: { mode: 'shown', text: 'x', onClosed: (copied) => ended.push(copied) },
      onClose: () => closed.push('close'),
    }));
    try {
      const closeBtn = mounted.find((node) => node.type === 'button' && node.props?.['aria-label'] === '关闭');
      assert.ok(closeBtn, 'the loading shell is a Dialog with a close button');
      await mounted.act(() => click(closeBtn));
      assert.deepEqual(closed, ['close'], 'onClose runs once');
      assert.deepEqual(ended, [false], 'sheet.onClosed(false) runs once, so the receipt with 再看一眼 comes back');
    } finally {
      mounted.unmount();
    }
  });
});

test('Bottleneck 1: lazy modal loading shells speak English with zero CJK leaks', async () => {
  const m = await loadUi(`
    export { default as AppModalHost } from './ui/app/AppModalHost.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { setUiLanguage, ui } from './ui/i18n.js';
    export { HAND_OFF_RECEIPTS } from './ui/hand-off/use-hand-off.js';
  `);
  const han = /[\u3400-\u9fff]/;
  const noop = () => {};
  const makeApp = (modal, coursePanel = null) => ({
    data: { root: '/lib', courses: [{ id: 'c1', name: 'Algorithms' }], sources: [], decks: [], focus: {} },
    lib: { modal, removingDeck: null, startConfirm: null },
    set: { setModal: noop, setRemovingDeck: noop, setStartConfirm: noop, setManagedDeck: noop },
    settingsEntry: { courseSettings: coursePanel, setCourseSettings: noop },
    session: { run: null, patchRun: noop },
    intents: { startReview: noop, goGenerate: noop },
    tour: { removingSample: false, setRemovingSample: noop, removeSampleData: noop, sampleBusy: false },
    core: { refresh: async () => {}, notify: noop },
    sources: { finishImport: noop, formCourse: '', finishAudioStart: noop },
    nav: { page: 'library', navigate: noop },
    learn: { openAudioSources: noop },
  });

  m.setUiLanguage('en');
  try {
    const cases = [
      ['add', { type: 'add' }, null],
      ['focusIntake', { type: 'focusIntake', course: 'Algorithms' }, null],
      ['voicePack', { type: 'voicePack', course: 'Algorithms' }, null],
      ['companion', { type: 'companion' }, null],
      ['companionBuild', { type: 'companionBuild', course: 'Algorithms' }, null],
      ['courseSettings', null, 'c1'],
      ['courseSettingsFallback', null, 'missing-id'],
    ];
    for (const [label, modal, coursePanel] of cases) {
      const html = renderToStaticMarkup(
        React.createElement(m.AppContext.Provider, { value: makeApp(modal, coursePanel) }, React.createElement(m.AppModalHost)),
      );
      const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      assert.ok(text.length > 0, `${label} renders a loading shell`);
      assert.doesNotMatch(text, han, `${label} English loading shell has zero CJK leaks: ${text}`);
    }
    // HandOffSheet loading titles translate cleanly in both 'shown' and 'copied' modes
    for (const mode of ['shown', 'copied']) {
      const title = m.ui(m.HAND_OFF_RECEIPTS[mode].title);
      assert.ok(title.length > 0);
      assert.doesNotMatch(title, han, `HandOffSheet ${mode} loading title has zero CJK leaks: ${title}`);
    }
  } finally {
    m.setUiLanguage('zh');
  }
});
