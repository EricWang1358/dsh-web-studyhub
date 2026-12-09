/* Issue #2388: First-load home & desktop bundle optimization + behavioral guardrail suite.
   1. Verifies both primary shipped builds (DSH Host `client.workspace` and Desktop `desktop.js`)
      exclude conditional Home panels (HomeActivity, HomeDrafts, FirstRunLine, useFirstDeck,
      CourseCompanionsBar), pure-helper barrel leaks (coverage/copy, run-job, draft-publish,
      draft-shortfall, generate-form, wrongbook-model, sound-effects, NextDue), non-landing CSS
      leaks (case-study.css, audio-dashboard.css), and Desktop non-landing parts (DesktopModelSetup,
      DesktopUpgradeGuide, DesktopLibraryNotice) from first-paint static closures, emit dynamic
      chunks for the new lazy barrels, and stay within tightened raw/gzip/module/wave budgets.
   2. Exercises real React mounts for StudyMap (returning learner + active jobs/drafts/companions +
      LibraryView firstRun with lazy useFirstDeck), DESKTOP_PARTS lazy wrappers with prop forwarding,
      pure-helper re-export parity, and useReviewSession lazy sound playback. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { buildHostClient, englishOnDemand, stylesheetsAsText } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';
import { productionLogStripOptions } from '../scripts/production-log-strip.mjs';
import { uiBuildDefine } from '../scripts/ui-build-marker.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const SHARED_MUST_EXCLUDE = [
  'lib/contexts/generation/paper-selection.js',
  'lib/contracts/audio-setup-contract.js',
  'lib/contracts/local-tool-progress.js',
  'lib/contracts/book/content.js',
  'lib/contracts/book/plan.js',
  'lib/course-book-ai-anchor.js',
  'lib/plan-weekly.js',
  'lib/contracts/course-method-card.js',
  'lib/course-method-gate.js',
  'lib/course-method-schedule.js',
  'lib/exam-prep-settings.js',
  'lib/exam-timing.js',
  'lib/import-errors.js',
  'lib/job-timing.js',
  'lib/contracts/jev-contract.js',
  'lib/jev-messages.js',
  'lib/jev-providers.js',
  'lib/office/index.js',
  'lib/pdf-runtime.js',
  'lib/pdf-text.js',
  'ui/ImportHub.jsx',
  'ui/document-preview/DocumentViewer.jsx',
  'ui/outline/model.js',
  'lib/footnote-html.js',
  'ui/study-map/HomeActivity.jsx',
  'ui/study-map/JobCard.jsx',
  'ui/first-run/FirstRunLine.jsx',
  'ui/first-run/use-first-deck.js',
  'ui/TokenUsage.jsx',
  'ui/coverage/copy.js',
  'ui/coverage/run-job.js',
  'ui/draft-publish.js',
  'ui/draft-shortfall.js',
  'ui/generate-form.js',
  'ui/wrongbook-model.js',
  'ui/sound-effects.js',
  'ui/NextDue.jsx',
  'ui/case-study.css',
  'ui/companions/CourseCompanionsBar.jsx',
  'ui/audio-dashboard.css',
];

const DESKTOP_MUST_EXCLUDE = [
  ...SHARED_MUST_EXCLUDE,
  'ui/desktop/DesktopModelSetup.jsx',
  'ui/desktop/DesktopUpgradeGuide.jsx',
  'ui/desktop/DesktopLibraryNotice.jsx',
];

// Measured on #2388 (origin/main da90a7c97 -> after):
// - Host client.workspace: 147 -> 134 chunks, 6 -> 6 waves, 540 -> 501 modules,
//   1,618,744 -> 1,400,088 B meta (-218.7 KB), 1,800,236 -> 1,560,103 B shipped raw (-240.1 KB),
//   646,200 -> 561,716 B gzip (-84.5 KB)
// - Desktop desktop.js: 148 -> 139 chunks, 559 -> 504 modules,
//   2,066,596 -> 1,748,776 B raw (-317.8 KB), 670,245 -> 574,897 B gzip (-95.3 KB)
const HOST_BUDGET = {
  maxChunks: 145,
  maxWaves: 6,
  maxModules: 520,
  maxMetaBytes: 1_520_000,
  maxRawBytes: 1_700_000,
  maxGzipBytes: 610_000,
  maxLazyDialogsMetaBytes: 190_000,
  requiredDynamicEntries: ['ui/study-map/LazyHomePanels.jsx'],
};

const DESKTOP_BUDGET = {
  maxChunks: 146,
  maxModules: 525,
  maxRawBytes: 1_900_000,
  maxGzipBytes: 625_000,
  maxLazyDialogsRawBytes: 210_000,
  requiredDynamicEntries: ['ui/study-map/LazyHomePanels.jsx', 'ui/desktop/lazy-parts.jsx'],
};

function measureStaticClosure(metafile, outputFiles, entryPoint) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([path, record]) => [basename(path), record]));
  const contents = new Map(outputFiles.map((file) => [basename(file.path), file.contents]));
  const statics = (name) => outputs.get(name).imports
    .filter((edge) => !edge.external && edge.kind === 'import-statement')
    .map((edge) => basename(edge.path));
  const entry = [...outputs].find(([, record]) => record.entryPoint === entryPoint)?.[0];
  assert.ok(entry, `missing entry chunk for ${entryPoint}`);

  const chunks = new Set();
  const stack = [entry];
  while (stack.length) {
    const name = stack.pop();
    if (chunks.has(name)) continue;
    chunks.add(name);
    stack.push(...statics(name));
  }

  const depthMemo = new Map();
  const computeWaves = (name, visiting = new Set()) => {
    if (depthMemo.has(name)) return depthMemo.get(name);
    if (visiting.has(name)) return 0;
    const next = new Set(visiting);
    next.add(name);
    const deps = statics(name);
    const waves = deps.length ? 1 + Math.max(...deps.map((dep) => computeWaves(dep, next))) : 0;
    depthMemo.set(name, waves);
    return waves;
  };

  let rawBytes = 0;
  let gzBytes = 0;
  let metaBytes = 0;
  const inputs = new Set();
  for (const name of chunks) {
    const buf = contents.get(name);
    assert.ok(buf, `missing emitted bytes for ${name}`);
    rawBytes += buf.byteLength;
    gzBytes += gzipSync(buf).byteLength;
    metaBytes += outputs.get(name).bytes;
    for (const input of Object.keys(outputs.get(name).inputs)) inputs.add(input);
  }

  const dynamicTargets = new Set(
    [...outputs.values()].flatMap((record) => record.imports
      .filter((edge) => edge.kind === 'dynamic-import')
      .map((edge) => basename(edge.path))),
  );
  const entryChunkOf = (input) => [...outputs].find(([, record]) => record.entryPoint === input)?.[0];
  const lazyDialogsName = entryChunkOf('ui/app/modals/LazyDialogs.jsx');
  const lazyDialogs = lazyDialogsName ? {
    name: lazyDialogsName,
    metaBytes: outputs.get(lazyDialogsName).bytes,
    rawBytes: contents.get(lazyDialogsName).byteLength,
    gzBytes: gzipSync(contents.get(lazyDialogsName)).byteLength,
  } : null;

  return { entry, chunks, waves: computeWaves(entry), rawBytes, gzBytes, metaBytes, inputs, dynamicTargets, entryChunkOf, lazyDialogs };
}

function assertHomeDesktopGuardrails(label, closure, mustExclude, budget) {
  const leaked = mustExclude.filter((file) => closure.inputs.has(file));
  assert.deepEqual(leaked, [], `${label}: deferred modules leaked into first-paint static closure: ${leaked.join(', ')}`);
  assert.ok(closure.inputs.has('ui/StudyMap.jsx'), `${label}: landing home ui/StudyMap.jsx stays in first-paint closure`);
  assert.ok(closure.chunks.size <= budget.maxChunks, `${label}: ${closure.chunks.size} chunks exceeds limit ${budget.maxChunks}`);
  assert.ok(closure.inputs.size <= budget.maxModules, `${label}: ${closure.inputs.size} modules exceeds limit ${budget.maxModules}`);
  assert.ok(closure.rawBytes <= budget.maxRawBytes, `${label}: ${closure.rawBytes} raw bytes exceeds limit ${budget.maxRawBytes}`);
  assert.ok(closure.gzBytes <= budget.maxGzipBytes, `${label}: ${closure.gzBytes} gzip bytes exceeds limit ${budget.maxGzipBytes}`);
  if (budget.maxMetaBytes) {
    assert.ok(closure.metaBytes <= budget.maxMetaBytes, `${label}: ${closure.metaBytes} meta bytes exceeds limit ${budget.maxMetaBytes}`);
  }
  if (budget.maxWaves !== undefined) {
    assert.ok(closure.waves <= budget.maxWaves, `${label}: ${closure.waves} dependency waves exceeds limit ${budget.maxWaves}`);
  }
  for (const entry of budget.requiredDynamicEntries) {
    const chunk = closure.entryChunkOf(entry);
    assert.ok(chunk && closure.dynamicTargets.has(chunk), `${label}: ${entry} must be emitted as an on-demand dynamic chunk`);
  }
  assert.ok(closure.lazyDialogs, `${label}: LazyDialogs chunk exists`);
  if (budget.maxLazyDialogsMetaBytes) {
    assert.ok(
      closure.lazyDialogs.metaBytes <= budget.maxLazyDialogsMetaBytes,
      `${label}: LazyDialogs meta size ${closure.lazyDialogs.metaBytes} exceeds limit ${budget.maxLazyDialogsMetaBytes}`,
    );
  }
  if (budget.maxLazyDialogsRawBytes) {
    assert.ok(
      closure.lazyDialogs.rawBytes <= budget.maxLazyDialogsRawBytes,
      `${label}: LazyDialogs raw size ${closure.lazyDialogs.rawBytes} exceeds limit ${budget.maxLazyDialogsRawBytes}`,
    );
  }
}

async function buildDesktopBundleInMemory() {
  const repoRoot = process.cwd();
  const desktopRoot = join(repoRoot, 'packages/studyhub-desktop');
  const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version;
  return build({
    absWorkingDir: repoRoot,
    entryPoints: { desktop: 'ui/desktop.jsx' },
    outdir: join(repoRoot, '.tmp-desktop-home-check'),
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    minify: true,
    ...productionLogStripOptions(true),
    metafile: true,
    write: false,
    nodePaths: [join(desktopRoot, 'node_modules'), join(repoRoot, 'node_modules')],
    plugins: [shimJsxRuntime, englishOnDemand, stylesheetsAsText],
    loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' },
    define: { ...uiBuildDefine(version), 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  });
}

test('DSH Host client.workspace excludes conditional home panels, helper barrel leaks, and case-study.css within 6 waves', async (t) => {
  const built = await buildHostClient({ write: false });
  const closure = measureStaticClosure(built.metafile, built.outputFiles, 'ui/host/workspace.jsx');
  t.diagnostic(`DSH Host workspace: ${closure.chunks.size} chunks, ${closure.waves} waves, ${closure.inputs.size} modules, ${closure.metaBytes} B meta / ${closure.rawBytes} B raw / ${closure.gzBytes} B gz`);
  assertHomeDesktopGuardrails('DSH Host', closure, SHARED_MUST_EXCLUDE, HOST_BUDGET);
  for (const entry of ['ui/LiveClass.jsx', 'ui/PdfConversion.jsx']) {
    const { inputs } = measureStaticClosure(built.metafile, built.outputFiles, entry);
    for (const file of ['lib/live-local-install-text.js', 'lib/live-loopback-install-text.js', 'lib/mineru-install-text.js'])
      assert.ok(!inputs.has(file), `${entry} reads the stage names without loading installer messages from ${file}`);
  }
  for (const entry of ['ui/book/BookEditor.jsx', 'ui/book/BookExport.jsx']) {
    const { inputs } = measureStaticClosure(built.metafile, built.outputFiles, entry);
    for (const file of ['lib/contracts/book/content.js', 'lib/course-book-ai-anchor.js', 'lib/book-flip.js'])
      assert.ok(!inputs.has(file), `${entry} loads without the book reading projection ${file}`);
  }
  for (const entry of ['ui/Draft.jsx', 'ui/Review.jsx']) {
    const { inputs } = measureStaticClosure(built.metafile, built.outputFiles, entry);
    assert.ok(!inputs.has('lib/exam-timing.js'), `${entry} loads without the written exam clock`);
  }
  for (const entry of ['ui/document-preview/DocumentViewer.jsx', 'ui/book/BookPage.jsx']) {
    const { inputs } = measureStaticClosure(built.metafile, built.outputFiles, entry);
    assert.ok(!inputs.has('lib/study-image-markdown.js'), `${entry} loads without the draft image text projection`);
  }
});

test('Desktop desktop.js excludes conditional home panels, desktop setup/upgrade/notice parts, helper leaks, and stale CSS', async (t) => {
  const built = await buildDesktopBundleInMemory();
  const closure = measureStaticClosure(built.metafile, built.outputFiles, 'ui/desktop.jsx');
  t.diagnostic(`Desktop desktop.js: ${closure.chunks.size} chunks, ${closure.inputs.size} modules, ${closure.rawBytes} B raw / ${closure.gzBytes} B gz`);
  assertHomeDesktopGuardrails('Desktop', closure, DESKTOP_MUST_EXCLUDE, DESKTOP_BUDGET);
});

test('closure guardrail catches re-introduced eager imports and wave budget regressions', () => {
  const baseOutputs = {
    'workspace.js': {
      entryPoint: 'ui/host/workspace.jsx',
      inputs: { 'ui/StudyMap.jsx': { bytesInOutput: 100 } },
      bytes: 100,
      imports: [
        { path: 'LazyHomePanels.js', kind: 'dynamic-import' },
        { path: 'LazyDialogs.js', kind: 'dynamic-import' },
      ],
    },
    'LazyHomePanels.js': {
      entryPoint: 'ui/study-map/LazyHomePanels.jsx',
      inputs: { 'ui/study-map/HomeActivity.jsx': { bytesInOutput: 100 }, 'ui/coverage/copy.js': { bytesInOutput: 100 } },
      bytes: 200,
      imports: [],
    },
    'LazyDialogs.js': {
      entryPoint: 'ui/app/modals/LazyDialogs.jsx',
      inputs: { 'ui/app/modals/LazyDialogs.jsx': { bytesInOutput: 100 } },
      bytes: 100,
      imports: [],
    },
  };
  const outputFiles = Object.keys(baseOutputs).map((path) => ({ path, contents: Buffer.alloc(100) }));
  const clean = measureStaticClosure({ outputs: baseOutputs }, outputFiles, 'ui/host/workspace.jsx');
  assertHomeDesktopGuardrails('synthetic-clean', clean, SHARED_MUST_EXCLUDE, HOST_BUDGET);

  const leakedOutputs = structuredClone(baseOutputs);
  leakedOutputs['workspace.js'].imports[0] = { path: 'LazyHomePanels.js', kind: 'import-statement' };
  const leaked = measureStaticClosure({ outputs: leakedOutputs }, outputFiles, 'ui/host/workspace.jsx');
  assert.throws(
    () => assertHomeDesktopGuardrails('synthetic-leaked', leaked, SHARED_MUST_EXCLUDE, HOST_BUDGET),
    /ui\/study-map\/HomeActivity\.jsx/,
  );

  const deepOutputs = structuredClone(baseOutputs);
  for (let i = 1; i <= 7; i += 1) {
    deepOutputs[`w${i}.js`] = {
      inputs: { [`ui/w${i}.js`]: { bytesInOutput: 10 } },
      bytes: 10,
      imports: i < 7 ? [{ path: `w${i + 1}.js`, kind: 'import-statement' }] : [],
    };
  }
  deepOutputs['workspace.js'].imports.push({ path: 'w1.js', kind: 'import-statement' });
  const deepFiles = Object.keys(deepOutputs).map((path) => ({ path, contents: Buffer.alloc(50) }));
  const deep = measureStaticClosure({ outputs: deepOutputs }, deepFiles, 'ui/host/workspace.jsx');
  assert.throws(
    () => assertHomeDesktopGuardrails('synthetic-waves', deep, SHARED_MUST_EXCLUDE, HOST_BUDGET),
    /dependency waves exceeds limit 6/,
  );
});

let sharedInteractivePromise = null;
function loadSharedInteractive() {
  if (!sharedInteractivePromise) {
    sharedInteractivePromise = loadInteractiveUi(`
      export { default as StudyMap } from './ui/StudyMap.jsx';
      export { PAGE_VIEWS } from './ui/app/page-views.jsx';
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { DESKTOP_PARTS } from './ui/desktop/parts.jsx';
      export { useReviewSession } from './ui/review/useReviewSession.js';
      export { setUiLanguage } from './ui/i18n.js';
    `);
  }
  return sharedInteractivePromise;
}

const noop = () => {};

function baseStudyServices(overrides = {}) {
  return {
    call: async () => ({}),
    act: async () => undefined,
    busy: false,
    notify: noop,
    askInChat: async () => '',
    host: {},
    openSettings: noop,
    navigate: noop,
    openModal: noop,
    ...overrides,
  };
}

test('StudyMap stays lean for returning learners and lazily resolves HomeActivity, HomeDrafts, CourseCompanionsBar, and LibraryView firstRun', async () => {
  const interactive = await loadSharedInteractive();
  const { StudyMap, PAGE_VIEWS, AppContext, StudyServicesContext, setUiLanguage } = interactive.exports;
  const h = interactive.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // 1. Returning learner (1 own case-study deck, 0 jobs, 0 drafts, 0 companions): conditional panels never mount.
    const returningData = {
      root: '/lib-2388-returning',
      model: { ready: true, reason: 'ok', label: 'DeepSeek' },
      courses: [{ id: 'c1', name: 'Algorithms' }],
      decks: [{
        id: 'd1', title: 'Graph Case Paper', format: 'case-study', folder: 'Algorithms', course: 'Algorithms',
        topics: ['Shortest Path'], available: 4, count: 4, quizCount: 4, createdAt: '2026-12-01T00:00:00Z',
      }],
      progress: { d1: { counts: { mastered: 2, familiar: 1, learning: 1, weak: 0, new: 0 }, total: 4, mastery: 75, due: 1, status: 'active', topics: [] } },
      sources: [{ id: 's1', title: 'Graphs.md', course: 'Algorithms', text: 'Dijkstra notes' }],
      drafts: [],
      jobs: [],
      runs: [],
      today: { due: 1, weak: 0, new: 0, size: 1 },
      focus: { mode: 'class', course: 'Algorithms', courses: [{ name: 'Algorithms' }], fresh: [] },
    };
    const returningMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: baseStudyServices() },
      h(StudyMap, { data: returningData, actions: { start: noop, resume: noop, manage: noop, addSource: noop, createManual: noop, importLibrary: noop } }),
    ));
    try {
      await returningMount.flush(6);
      assert.ok(returningMount.find((n) => String(n.props?.className || '').includes('deck-case-mark')), 'case-study deck badge renders cleanly');
      assert.equal(returningMount.find((n) => String(n.props?.className || '').includes('home-activity')), null, 'HomeActivity stays unmounted with 0 jobs');
      assert.equal(returningMount.find((n) => String(n.props?.className || '').includes('home-drafts')), null, 'HomeDrafts stays unmounted with 0 drafts');
      assert.equal(returningMount.find((n) => n.props?.['data-first-run']), null, 'FirstRunLine stays unmounted once own deck exists');
      assert.equal(returningMount.find((n) => String(n.props?.className || '').includes('companions-bar')), null, 'CourseCompanionsBar stays unmounted with 0 companions');
    } finally {
      returningMount.unmount();
    }

    // 2. Populated conditional state: active job + pending draft + course companion lazily resolve and render.
    const activeData = {
      ...returningData,
      courses: [{ id: 'c1', name: 'Algorithms', companions: [{ id: 'comp-1', title: 'Graph Intuition', slideCount: 4 }] }],
      jobs: [{ id: 'j-live', type: 'generate', status: 'running', stageCode: 'authoring', deckTitle: 'Dynamic Programming', steps: [] }],
      drafts: [{ id: 'dr-1', title: 'DP Draft', course: 'Algorithms', cards: [{ id: 'q1', kind: 'flashcard', prompt: 'Define DP' }], editorial: {} }],
    };
    const activeMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: baseStudyServices() },
      h(StudyMap, { data: activeData, actions: { start: noop, resume: noop, manage: noop, openDraft: noop, topUpDraft: noop, addSource: noop, createManual: noop, importLibrary: noop } }),
    ));
    try {
      await activeMount.flush(10);
      assert.match(activeMount.text(), /Dynamic Programming/, 'lazy HomeActivity renders running job card');
      assert.match(activeMount.text(), /待发布/, 'lazy HomeDrafts renders pending draft disclosure');
      assert.match(activeMount.text(), /Graph Intuition/, 'lazy CourseCompanionsBar renders course companion');
    } finally {
      activeMount.unmount();
    }

    // 3. New learner through LibraryView: lazy FirstRunLineWithDeck runs useFirstDeck (estimate + startGeneration).
    const rpcCalls = [];
    const actCalls = [];
    const firstRunData = {
      root: '/lib-2388-firstrun',
      model: { ready: true, reason: 'ok', label: 'DeepSeek · Chat' },
      courses: [],
      decks: [],
      progress: {},
      sources: [{ id: 's-own-1', title: 'Lecture 1.md', text: '操作系统进程与线程概念详解。'.repeat(20) }],
      drafts: [],
      jobs: [],
      runs: [],
      today: { due: 0, weak: 0, new: 0, size: 0 },
      focus: { mode: 'all', course: '*', courses: [], fresh: [] },
      features: {},
      settings: {},
    };
    const core = {
      call: async (action, args) => {
        rpcCalls.push({ action, args });
        if (action === 'usage.estimate') {
          return { totalTokens: { low: 4200, high: 5800 }, calls: { low: 2, high: 3 }, coverage: { goal: 10, goalLow: 8 } };
        }
        return {};
      },
      act: async (action, args, then) => {
        actCalls.push({ action, args });
        then?.({ id: 'job-first-1', status: 'running' });
        return { id: 'job-first-1', status: 'running' };
      },
      busy: false,
      notify: noop,
      refresh: async () => firstRunData,
      setError: noop,
      refs: { dataRef: { current: firstRunData } },
    };
    const appVal = {
      data: firstRunData,
      core,
      nav: { page: 'library', navigate: noop, show: { page: noop } },
      lib: { gen: { kind: 'quiz', kinds: ['quiz'], count: 10, difficulty: 'mixed', focus: '', notation: 'auto', coverageLevel: 'standard', customCount: '', tokenBudget: '', learnerLevel: '' } },
      set: { setGen: noop, setModal: noop, setRemovingDeck: noop, setGraphScope: noop, setGraphCanvas: noop, setGraphMode: noop, setBoardView: noop },
      session: { enterRun: noop, onCoachPractice: noop },
      intents: { startReview: noop, openRun: noop, openDeck: noop, goGenerate: noop, revealHome: 0, setRevealHome: noop },
      drafts: { openDraft: noop, topUpDraft: noop, createManual: noop },
      notebooks: { notebooks: [] },
      tour: { tourStep: null, lineLater: false, sampleBusy: false, sampleForTour: false, openFirstImport: noop, loadSampleAndTour: noop, hideWelcome: noop, startTour: noop, setRemovingSample: noop },
      dailyPlan: { date: '2026-12-06', items: [] },
      settingsEntry: { openModelSettings: noop, setCourseSettings: noop },
      learn: { captureContext: () => ({}), rememberContext: noop, clearPracticeStack: noop },
      connection: { binding: { effort: { current: '' } } },
    };
    const timers = [];
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    globalThis.setTimeout = (fn) => {
      const entry = { fn, cleared: false };
      timers.push(entry);
      return entry;
    };
    globalThis.clearTimeout = (id) => {
      if (id && typeof id === 'object') id.cleared = true;
    };
    const firstRunMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: baseStudyServices({ call: core.call, act: core.act }) },
      h(AppContext.Provider, { value: appVal }, h(PAGE_VIEWS.library)),
    ));
    try {
      await firstRunMount.flush(12);
      for (const entry of timers.splice(0)) {
        if (!entry.cleared) entry.fn();
      }
      await firstRunMount.flush(8);
      assert.ok(rpcCalls.some((c) => c.action === 'usage.estimate'), 'FirstRunLineWithDeck invokes useFirstDeck usage.estimate lazily');
      assert.match(firstRunMount.text(), /将从 1 份资料出/, 'FirstRunLine renders real summary from lazy useFirstDeck');
      const genBtn = firstRunMount.find((n) => n.type === 'button' && n.props?.['data-first-run'] === 'generate');
      assert.ok(genBtn, 'FirstRunLine renders 出第一组题 button after lazy resolution');
      await firstRunMount.act(() => click(genBtn));
      assert.equal(actCalls.length, 1, 'clicking 出第一组题 starts generation through useFirstDeck.start');
      assert.equal(actCalls[0].action, 'generate');
    } finally {
      firstRunMount.unmount();
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  });
});

test('DESKTOP_PARTS lazy wrappers resolve and forward props for ModelSetup, ModelQuickEnable, UpgradeGuide, and LibraryNotice', async () => {
  const interactive = await loadSharedInteractive();
  const { DESKTOP_PARTS, AppContext, StudyServicesContext, setUiLanguage } = interactive.exports;
  const h = interactive.React.createElement;

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const desktopCalls = [];
    const desktopCore = {
      call: async (action, args) => {
        desktopCalls.push({ action, args });
        if (action === 'desktop.config.get') {
          return {
            mode: 'openai',
            providers: [{ id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', executablePath: '/usr/bin/codex', version: '0.170.0', reason: '' }],
            openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
          };
        }
        return {};
      },
      act: async () => undefined,
      busy: false,
      notify: noop,
      refresh: async () => {},
      setError: noop,
    };
    const desktopApp = {
      core: desktopCore,
      host: {},
      connection: { binding: {}, refreshBinding: async () => {} },
    };

    // 1. ModelQuickEnable forwards onOffer & compact/quick props
    const offeredStates = [];
    const quickMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: baseStudyServices({ call: desktopCore.call }) },
      h(AppContext.Provider, { value: desktopApp }, h(DESKTOP_PARTS.ModelQuickEnable, { onOffer: (val) => offeredStates.push(val) })),
    ));
    try {
      await quickMount.flush(12);
      assert.ok(desktopCalls.some((c) => c.action === 'desktop.config.get'), 'lazy DesktopModelSetup fetches desktop.config.get');
      assert.ok(offeredStates.includes(true), 'ModelQuickEnable forwards onOffer callback and reports ready CLI offer');
    } finally {
      quickMount.unmount();
    }

    // 2. ModelSetup renders full setup surface
    const setupMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: baseStudyServices({ call: desktopCore.call }) },
      h(AppContext.Provider, { value: desktopApp }, h(DESKTOP_PARTS.ModelSetup)),
    ));
    try {
      await setupMount.flush(12);
      assert.match(setupMount.text(), /Codex CLI|OpenAI|DeepSeek/, 'lazy ModelSetup renders desktop model setup UI');
    } finally {
      setupMount.unmount();
    }

    // 3. UpgradeGuide forwards update prop cleanly
    const upgradeMount = interactive.mount(() => h(
      DESKTOP_PARTS.UpgradeGuide,
      { update: { assetUrl: 'https://example.com/StudyHub.msi', assetName: 'StudyHub.msi' } },
    ));
    try {
      await upgradeMount.flush(8);
      assert.match(upgradeMount.text(), /SHA256SUMS/, 'lazy UpgradeGuide resolves and renders release verification info');
      assert.match(upgradeMount.text(), /StudyHub\.msi/, 'lazy UpgradeGuide forwards update prop');
    } finally {
      upgradeMount.unmount();
    }

    // 4. LibraryNotice forwards binding prop cleanly in zh and en (zero Han leaks in en)
    const noticeMount = interactive.mount(() => h(
      DESKTOP_PARTS.LibraryNotice,
      { binding: { root: 'D:\\notes\\.dsh-study', pickedRoot: 'D:\\notes', libraryProblem: { message: 'Folder locked' } } },
    ));
    try {
      await noticeMount.flush(8);
      assert.match(noticeMount.text(), /Folder locked/, 'lazy LibraryNotice forwards binding.libraryProblem');
      assert.match(noticeMount.text(), /DSH/, 'lazy LibraryNotice renders WorkspaceNote');
    } finally {
      noticeMount.unmount();
    }

    setUiLanguage('en');
    try {
      const enNoticeMount = interactive.mount(() => h(
        DESKTOP_PARTS.LibraryNotice,
        { binding: { root: 'D:\\notes\\.dsh-study', pickedRoot: 'D:\\notes' } },
      ));
      try {
        await enNoticeMount.flush(8);
        assert.match(enNoticeMount.text(), /already holds a library from the DSH plugin/);
        assert.doesNotMatch(enNoticeMount.text(), /[\u3400-\u9fff]/, 'English LibraryNotice has zero Han leaks');
      } finally {
        enNoticeMount.unmount();
      }
    } finally {
      setUiLanguage('zh');
    }
  });
});

test('extracted pure helpers stay identical to their original module re-exports', async () => {
  const m = await loadUi(`
    export { activeJobOf as directActiveJobOf } from './ui/coverage/active-job.js';
    export { activeJobOf as reexportedActiveJobOf } from './ui/coverage/run-job.js';
    export { draftWork as directDraftWork } from './ui/draft-work.js';
    export { draftWork as reexportedDraftWork } from './ui/draft-shortfall.js';
    export { canPublishAtOnce as directCanPublishAtOnce } from './ui/draft-can-publish.js';
    export { canPublishAtOnce as reexportedCanPublishAtOnce } from './ui/draft-publish.js';
    export { appendFocus as directAppendFocus, focusIncludes as directFocusIncludes } from './ui/focus-append.js';
    export { appendFocus as reexportedAppendFocus, focusIncludes as reexportedFocusIncludes } from './ui/generate-form.js';
    export { refKey as directRefKey } from './ui/card-ref.js';
    export { refKey as reexportedRefKey } from './ui/wrongbook-model.js';
    export { isEarnedLevelClimb as directIsEarnedLevelClimb, nextDueGap as directNextDueGap } from './ui/next-due-logic.js';
    export { isEarnedLevelClimb as reexportedIsEarnedLevelClimb, nextDueGap as reexportedNextDueGap } from './ui/NextDue.jsx';
    export { WorkspaceNote as directWorkspaceNote } from './ui/desktop/WorkspaceNote.jsx';
    export { WorkspaceNote as reexportedWorkspaceNote } from './ui/desktop/DesktopLibraryNotice.jsx';
  `);

  assert.equal(m.directActiveJobOf, m.reexportedActiveJobOf);
  assert.equal(m.directDraftWork, m.reexportedDraftWork);
  assert.equal(m.directCanPublishAtOnce, m.reexportedCanPublishAtOnce);
  assert.equal(m.directAppendFocus, m.reexportedAppendFocus);
  assert.equal(m.directFocusIncludes, m.reexportedFocusIncludes);
  assert.equal(m.directRefKey, m.reexportedRefKey);
  assert.equal(m.directIsEarnedLevelClimb, m.reexportedIsEarnedLevelClimb);
  assert.equal(m.directNextDueGap, m.reexportedNextDueGap);
  assert.equal(m.directWorkspaceNote, m.reexportedWorkspaceNote);

  assert.equal(m.directAppendFocus('图论', ['最短路', '图论', '拓扑排序']), '图论；最短路；拓扑排序');
  assert.equal(m.directRefKey({ deckId: 'd1', cardId: 'c2' }), '["d1","c2"]');
  assert.equal(m.directIsEarnedLevelClimb({ correct: true, level: 'familiar', beforeLevel: 'learning' }), true);
  assert.equal(m.directIsEarnedLevelClimb({ correct: true, level: 'learning', beforeLevel: 'new' }), false);
  const now = Date.UTC(2026, 11, 6, 10, 0, 0);
  const inThreeDays = new Date(now + 3 * 24 * 60 * 60 * 1000).toISOString();
  assert.match(m.directNextDueGap({ nextDue: inThreeDays }, now), /3/);
});

test('useReviewSession flips and grades cards via lazy sound-effects import without throwing or unhandled rejections', async () => {
  const interactive = await loadSharedInteractive();
  const { useReviewSession, setUiLanguage } = interactive.exports;
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on('unhandledRejection', onUnhandled);

  try {
    await withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const run = {
        id: 'run-sound-1',
        deckId: 'd1',
        mode: 'review',
        index: 0,
        total: 1,
        complete: false,
        revealed: false,
        card: { id: 'c1', kind: 'flashcard', prompt: 'Q?', answer: 'A!' },
      };
      const calls = [];
      const core = {
        call: async (action, args) => {
          calls.push({ action, args });
          if (action === 'review.reveal') return { ...run, revealed: true };
          return {};
        },
        act: async (action, args, then) => {
          calls.push({ action, args });
          const next = { ...run, revealed: true, complete: true, answered: 1, feedback: { correct: true, level: 'familiar', beforeLevel: 'learning' } };
          then?.(next);
          return next;
        },
        busy: false,
        notify: noop,
        setError: noop,
        refs: { dataRef: { current: { settings: {} } }, bindingRoot: { current: '/lib' } },
      };
      const hook = interactive.mountHook(
        () => useReviewSession({
          core,
          nav: { page: 'review', setPage: noop, show: { page: noop } },
          modalOpen: false,
          host: {},
          rootRef: { current: null },
          late: { resume: noop },
        }),
      );
      try {
        await hook.act(() => { hook.current.enterRun(run); });
        await hook.act(() => hook.current.actions.flipCard());
        await hook.flush(6);
        assert.equal(hook.current.showBack, true, 'flipCard reveals back immediately while triggering lazy sound');
        assert.ok(calls.some((c) => c.action === 'review.reveal'), 'flipCard sends review.reveal');
        await hook.act(() => hook.current.actions.reviewAct('review.answer', { grade: 4 }));
        await hook.flush(6);
        assert.equal(hook.current.run?.complete, true, 'reviewAct completes the run while triggering lazy completion sound');
        assert.deepEqual(unhandled, [], 'lazy sound-effects import never raises unhandled rejections');
      } finally {
        hook.unmount();
      }
    });
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
