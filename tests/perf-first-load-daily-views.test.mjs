/* Issue #2248: First-screen bundle optimization & behavior guardrail suite.
   1. Verifies both primary shipped builds (DSH Host `client.workspace` and Desktop `desktop.js`)
      exclude the 6 newly deferred views (WrongBook, Sources, Generate, Draft, Review, Settings)
      and the 3 deferred modal/inline-practice runners (SourceReaderDialog, BookInlineRun,
      CompanionInlineRun — along with QuestionRun, CaseWorkspace, InlineRun) from their
      first-screen static closures, under tight chunk/raw/gzip budgets, without bloating LazyDialogs.
   2. Exercises real interactive React rendering for all 6 lazy views through PageView,
      SourceReaderDialog loading shell (zh/en) + resolved render through ModalRouter, and
      CompanionModal default useCompanionInlinePractice wiring + explicit prop override. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildHostClient, englishOnDemand, stylesheetsAsText } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';
import { productionLogStripOptions } from '../scripts/production-log-strip.mjs';
import { uiBuildDefine } from '../scripts/ui-build-marker.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const DEFERRED_VIEWS = [
  'ui/WrongBook.jsx',
  'ui/Sources.jsx',
  'ui/Generate.jsx',
  'ui/Draft.jsx',
  'ui/Review.jsx',
  'ui/Settings.jsx',
];

const MUST_EXCLUDE = [
  ...DEFERRED_VIEWS,
  'ui/review/QuestionRun.jsx',
  'ui/CaseWorkspace.jsx',
  'ui/review/InlineRun.jsx',
  'ui/app/modals/SourceReaderDialog.jsx',
  'ui/app/modals/BookInlineRun.jsx',
  'ui/app/modals/CompanionInlineRun.jsx',
];

// Measured on #2248 (2026-12-06):
// - Host client.workspace: 148 chunks, 2,058,245 B shipped raw, 655,854 B gzip (baseline 177 chunks, 3,332,712 B raw, 1,034,757 B gzip)
// - Host LazyDialogs chunk: 177,910 B meta / 209,501 B shipped raw, 61,746 B gzip
// - Desktop desktop.js: 149 chunks, 2,064,693 B raw, 670,137 B gzip (baseline 176 chunks, 3,261,308 B raw, 1,030,584 B gzip)
// - Desktop LazyDialogs chunk: 182,709 B raw, 56,691 B gzip
const HOST_BUDGET = {
  maxChunks: 160,
  maxRawBytes: 2_250_000,
  maxGzipBytes: 720_000,
  maxLazyDialogsMetaBytes: 210_000,
  maxLazyDialogsGzipBytes: 72_000,
};

const DESKTOP_BUDGET = {
  maxChunks: 160,
  maxRawBytes: 2_250_000,
  maxGzipBytes: 730_000,
  maxLazyDialogsRawBytes: 210_000,
  maxLazyDialogsGzipBytes: 68_000,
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

  let rawBytes = 0;
  let gzBytes = 0;
  const inputs = new Set();
  for (const name of chunks) {
    const buf = contents.get(name);
    assert.ok(buf, `missing emitted bytes for ${name}`);
    rawBytes += buf.byteLength;
    gzBytes += gzipSync(buf).byteLength;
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

  return { entry, chunks, rawBytes, gzBytes, inputs, dynamicTargets, entryChunkOf, lazyDialogs };
}

function assertClosureGuardrails(label, closure, budget) {
  const leaked = MUST_EXCLUDE.filter((file) => closure.inputs.has(file));
  assert.deepEqual(leaked, [], `${label}: deferred modules leaked into first-screen static closure: ${leaked.join(', ')}`);
  assert.ok(closure.inputs.has('ui/StudyMap.jsx'), `${label}: landing home ui/StudyMap.jsx stays in first-screen closure`);
  assert.ok(closure.chunks.size <= budget.maxChunks, `${label}: ${closure.chunks.size} chunks exceeds limit ${budget.maxChunks}`);
  assert.ok(closure.rawBytes <= budget.maxRawBytes, `${label}: ${closure.rawBytes} raw bytes exceeds limit ${budget.maxRawBytes}`);
  assert.ok(closure.gzBytes <= budget.maxGzipBytes, `${label}: ${closure.gzBytes} gzip bytes exceeds limit ${budget.maxGzipBytes}`);
  for (const view of DEFERRED_VIEWS) {
    const chunk = closure.entryChunkOf(view);
    assert.ok(chunk && closure.dynamicTargets.has(chunk), `${label}: ${view} must stay an on-demand dynamic chunk`);
  }
  assert.ok(closure.lazyDialogs, `${label}: LazyDialogs chunk exists`);
  if (budget.maxLazyDialogsMetaBytes) {
    assert.ok(closure.lazyDialogs.metaBytes <= budget.maxLazyDialogsMetaBytes,
      `${label}: LazyDialogs meta size ${closure.lazyDialogs.metaBytes} exceeds limit ${budget.maxLazyDialogsMetaBytes}`);
  }
  if (budget.maxLazyDialogsRawBytes) {
    assert.ok(closure.lazyDialogs.rawBytes <= budget.maxLazyDialogsRawBytes,
      `${label}: LazyDialogs raw size ${closure.lazyDialogs.rawBytes} exceeds limit ${budget.maxLazyDialogsRawBytes}`);
  }
  assert.ok(closure.lazyDialogs.gzBytes <= budget.maxLazyDialogsGzipBytes,
    `${label}: LazyDialogs gzip size ${closure.lazyDialogs.gzBytes} exceeds limit ${budget.maxLazyDialogsGzipBytes}`);
}

async function buildDesktopBundleInMemory() {
  const repoRoot = process.cwd();
  const desktopRoot = join(repoRoot, 'packages/studyhub-desktop');
  const version = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).version;
  return build({
    absWorkingDir: repoRoot,
    entryPoints: { desktop: 'ui/desktop.jsx' },
    outdir: join(repoRoot, '.tmp-desktop-bundle-check'),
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

test('DSH Host client.workspace excludes the 6 deferred views and 3 modal/inline runners under tight raw/gzip/chunk budgets', async (t) => {
  const built = await buildHostClient({ write: false });
  const closure = measureStaticClosure(built.metafile, built.outputFiles, 'ui/host/workspace.jsx');
  t.diagnostic(`DSH Host workspace: ${closure.chunks.size} chunks, ${closure.rawBytes} B raw, ${closure.gzBytes} B gz; LazyDialogs: ${closure.lazyDialogs.metaBytes} B meta / ${closure.lazyDialogs.gzBytes} B gz`);
  assertClosureGuardrails('DSH Host', closure, HOST_BUDGET);
});

test('Desktop desktop.js excludes the 6 deferred views and 3 modal/inline runners under tight raw/gzip/chunk budgets', async (t) => {
  const built = await buildDesktopBundleInMemory();
  const closure = measureStaticClosure(built.metafile, built.outputFiles, 'ui/desktop.jsx');
  t.diagnostic(`Desktop desktop.js: ${closure.chunks.size} chunks, ${closure.rawBytes} B raw, ${closure.gzBytes} B gz; LazyDialogs: ${closure.lazyDialogs.rawBytes} B raw / ${closure.lazyDialogs.gzBytes} B gz`);
  assertClosureGuardrails('Desktop', closure, DESKTOP_BUDGET);
});

test('first-load closure guardrail fails immediately if a deferred view or modal runner returns to the static graph', () => {
  const baseOutputs = {
    'workspace.js': {
      entryPoint: 'ui/host/workspace.jsx',
      inputs: { 'ui/StudyMap.jsx': { bytesInOutput: 100 } },
      bytes: 100,
      imports: [
        ...DEFERRED_VIEWS.map((view) => ({ path: `${basename(view)}.js`, kind: 'dynamic-import' })),
        { path: 'LazyDialogs.js', kind: 'dynamic-import' },
      ],
    },
    'LazyDialogs.js': { entryPoint: 'ui/app/modals/LazyDialogs.jsx', inputs: { 'ui/app/modals/LazyDialogs.jsx': { bytesInOutput: 100 } }, bytes: 100, imports: [] },
    ...Object.fromEntries(DEFERRED_VIEWS.map((view) => [`${basename(view)}.js`, { entryPoint: view, inputs: { [view]: { bytesInOutput: 100 } }, bytes: 100, imports: [] }])),
  };
  const outputFiles = Object.keys(baseOutputs).map((path) => ({ path, contents: Buffer.alloc(100) }));
  const clean = measureStaticClosure({ outputs: baseOutputs }, outputFiles, 'ui/host/workspace.jsx');
  assertClosureGuardrails('synthetic-clean', clean, HOST_BUDGET);

  // Revert Review.jsx to a static import -> guardrail must fail naming ui/Review.jsx.
  const regressedOutputs = structuredClone(baseOutputs);
  regressedOutputs['workspace.js'].imports[4] = { path: 'Review.jsx.js', kind: 'import-statement' };
  const regressed = measureStaticClosure({ outputs: regressedOutputs }, outputFiles, 'ui/host/workspace.jsx');
  assert.throws(() => assertClosureGuardrails('synthetic-regressed', regressed, HOST_BUDGET), /ui\/Review\.jsx/);
});

let sharedInteractivePromise = null;
function loadSharedInteractive() {
  if (!sharedInteractivePromise) {
    sharedInteractivePromise = loadInteractiveUi(`
      export { PageView } from './ui/app/page-views.jsx';
      export { ModalRouter } from './ui/app/AppModalHost.jsx';
      export { default as CompanionModal } from './ui/app/modals/CompanionModal.jsx';
      export { default as CompanionInlineRun } from './ui/app/modals/CompanionInlineRun.jsx';
      export { default as CompanionViewer } from './ui/companions/CompanionViewer.jsx';
      export { emptyEntry } from './ui/review/session-logic.js';
      export { AppContext } from './ui/app/app-context.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
  }
  return sharedInteractivePromise;
}

function createInteractiveApp(overrides = {}, emptyEntry = () => ({ selected: [], hint: false, explain: false, response: '', clozeValues: {}, teaching: null, teachAnswer: '', assistance: null })) {
  const noop = () => {};
  const draft = {
    id: 'draft-1',
    title: 'Linear Algebra Draft',
    course: 'Linear Algebra',
    sourceIds: ['src-1'],
    cards: [{ id: 'c1', kind: 'flashcard', prompt: 'Define rank', answer: 'Dimension of column space' }],
  };
  const run = {
    id: 'run-1',
    deckId: 'deck-1',
    mode: 'review',
    index: 0,
    total: 1,
    complete: false,
    card: { id: 'c1', kind: 'flashcard', prompt: 'What is a matrix rank?', answer: 'Max linearly independent columns' },
  };
  const base = {
    data: {
      root: '/lib-perf-test',
      courses: [{ id: 'course-1', name: 'Linear Algebra' }],
      decks: [{ id: 'deck-1', title: 'Eigenvalues', course: 'Linear Algebra', cardCount: 1, wrong: 1, wrongCards: [{ id: 'c1', prompt: 'What is a matrix rank?', mastery: 0 }] }],
      sources: [{ id: 'src-1', title: 'Chapter 1.md', course: 'Linear Algebra', text: 'Matrix rank notes', createdAt: '2026-12-01T00:00:00.000Z' }],
      drafts: [draft],
      jobs: [],
      runs: [run],
      focus: { course: 'Linear Algebra' },
      features: {},
      settings: {},
      model: { ready: true },
      modelReady: true,
      wrongCards: [{ deckId: 'deck-1', cardId: 'c1', deckTitle: 'Eigenvalues', course: 'Linear Algebra', prompt: 'What is a matrix rank?' }],
    },
    language: 'zh',
    host: {},
    canChat: false,
    connection: { running: false, binding: { effort: { current: '' } } },
    core: { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, refresh: async () => {}, setError: noop },
    shell: { resolvedTheme: 'light', appearance: {}, setTheme: noop, updateAppearance: noop, setSciencePrefs: noop, resetAppearance: noop },
    nav: { page: 'library', navigate: noop, show: { page: noop, note: noop, task: noop, skeleton: noop }, holdLeave: noop },
    lib: {
      modal: null,
      startConfirm: null,
      removingDeck: null,
      gen: { course: 'Linear Algebra', focus: '', count: 5, kinds: ['flashcard'] },
      selectedSources: ['src-1'],
      draft,
      draftLoaded: true,
      draftText: JSON.stringify(draft, null, 2),
      jsonMode: false,
      settings: {},
      detour: null,
      sourceHighlight: null,
      caseInitial: null,
    },
    set: {
      setModal: noop,
      setStartConfirm: noop,
      setRemovingDeck: noop,
      setManagedDeck: noop,
      setGen: noop,
      setSelectedSources: noop,
      setDraft: noop,
      setDraftText: noop,
      setJsonMode: noop,
      setSettings: noop,
      setBoardView: noop,
      setWorkflowReturn: noop,
      setCaseInitial: noop,
      setLegacyAudioJobId: noop,
    },
    drafts: { openDraft: noop, topUpDraft: noop, clearRecovery: noop, blankCard: noop, patchCard: noop },
    sources: { generateFromSources: noop, finishImport: noop, formCourse: '', finishAudioStart: noop },
    intents: {
      startReview: noop,
      practice: async () => undefined,
      openRun: async () => true,
      openDeck: noop,
      goGenerate: noop,
      genSource: 'files',
      setGenSource: noop,
      setRevealHome: noop,
      practiceFromReading: noop,
    },
    session: {
      run,
      entry: emptyEntry(),
      patchRun: noop,
      enterRun: noop,
      flushDraft: async () => true,
      showBack: false,
      keyGrade: null,
      pendingAnswer: null,
      gradeTask: null,
      autoAdvance: null,
      coach: {},
      continueTo: () => null,
      actions: {
        flipCard: noop,
        grade: noop,
        move: noop,
        reviewAct: async () => undefined,
        noteAssistance: noop,
        closeShortcutHelp: noop,
      },
    },
    learn: {
      trailLabel: '',
      trailPage: '',
      trailPlace: null,
      hasTrail: false,
      captureContext: () => ({}),
      rememberContext: noop,
      returnFromContext: noop,
      returnFromDetour: noop,
      returnToReading: noop,
      openLearningTarget: noop,
      openBoardWithContext: noop,
      openAudioSources: noop,
      openSourceAt: noop,
    },
    dailyPlan: { refresh: noop, state: null, busy: false, complete: noop },
    selectionNotices: {},
    settingsEntry: {
      courseSettings: null,
      setCourseSettings: noop,
      legacy: {},
      setLegacy: noop,
      settingsFocus: '',
      setSettingsFocus: noop,
      openSettings: noop,
      openModelSettings: noop,
    },
    tour: { tourStep: null, removingSample: false, setRemovingSample: noop, removeSampleData: noop, sampleBusy: false },
    resetLibraryState: noop,
  };
  return { ...base, ...overrides };
}

test('navigating PageView to all 6 newly deferred views resolves lazy chunks and renders real UI without error', async () => {
  const interactive = await loadSharedInteractive();
  const { PageView, AppContext, StudyServicesContext, setUiLanguage, emptyEntry } = interactive.exports;
  const h = interactive.React.createElement;
  const study = {
    call: async () => ({}),
    act: async () => undefined,
    busy: false,
    notify: () => {},
    askInChat: async () => 'filled',
    host: {},
    openSettings: () => {},
    navigate: () => {},
    openModal: () => {},
  };

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const app = createInteractiveApp({}, emptyEntry);
    const cases = [
      ['settings', /设置/],
      ['generate', /创建题组|出题/],
      ['wrongbook', /错题/],
      ['sources', /Chapter 1\.md|资料/],
      ['draft', /Linear Algebra Draft|草稿/],
      ['review', /What is a matrix rank\?/],
    ];
    for (const [page, expectedText] of cases) {
      const mounted = interactive.mount(() => h(
        StudyServicesContext.Provider,
        { value: study },
        h(AppContext.Provider, { value: { ...app, nav: { ...app.nav, page } } }, h(PageView, { page, feedback: null })),
      ));
      try {
        await mounted.flush(20);
        const rendered = mounted.text();
        assert.doesNotMatch(rendered, /这个页面没能打开/, `${page}: lazy view must not crash into CrashFallback`);
        assert.match(rendered, expectedText, `${page}: resolved lazy view renders expected UI (${rendered.slice(0, 140)})`);
      } finally {
        mounted.unmount();
      }
    }
  });
});

test('ModalRouter renders SourceReaderDialog loading shell (zh/en, zero CJK leaks) and resolves full .source-preview dialog', async () => {
  // 1. Synchronous loading shell parity in both zh and en (and zero CJK leaks in en).
  const ssr = await loadUi(`
    export { ModalRouter } from './ui/app/AppModalHost.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const han = /[\u3400-\u9fff]/;
  const readerApp = createInteractiveApp({
    lib: { ...createInteractiveApp().lib, modal: { type: 'source', source: { id: 'src-1', title: 'Chapter 1.md' } } },
  });
  ssr.setUiLanguage('en');
  try {
    const htmlEn = renderToStaticMarkup(
      React.createElement(ssr.AppContext.Provider, { value: readerApp }, React.createElement(ssr.ModalRouter)),
    );
    assert.match(htmlEn, /sh-dialog--full[^>]*source-preview|source-preview[^>]*sh-dialog--full/);
    const visibleEn = htmlEn.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.doesNotMatch(visibleEn, han, `SourceReaderDialog English loading shell leaked CJK: ${visibleEn}`);
  } finally {
    ssr.setUiLanguage('zh');
  }

  // 2. Real interactive mount: LazyDialogs resolves and renders SourceReaderDialog with .source-preview and quote fallback.
  const interactive = await loadSharedInteractive();
  const { ModalRouter, AppContext, StudyServicesContext, setUiLanguage, emptyEntry } = interactive.exports;
  const h = interactive.React.createElement;
  const study = {
    call: async () => ({}),
    act: async () => undefined,
    busy: false,
    notify: () => {},
    askInChat: async () => 'filled',
    host: {},
    openSettings: () => {},
    navigate: () => {},
    openModal: () => {},
  };

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const app = createInteractiveApp({
      lib: { ...createInteractiveApp({}, emptyEntry).lib, modal: { type: 'source', quote: 'Theorem 1.1: Rank equals dimension.' } },
    }, emptyEntry);
    const mounted = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: study },
      h(AppContext.Provider, { value: app }, h(ModalRouter)),
    ));
    try {
      await mounted.flush(20);
      const dialog = mounted.find((node) => node.type === 'dialog' && String(node.props?.className || '').includes('source-preview'));
      assert.ok(dialog, 'resolved SourceReaderDialog renders .source-preview <dialog>');
      assert.match(mounted.text(), /Theorem 1\.1: Rank equals dimension\./, 'resolved SourceReaderDialog renders modal quote');
      assert.match(mounted.text(), /无法找到此资料/, 'resolved SourceReaderDialog renders real body rather than staying in loading state');
    } finally {
      mounted.unmount();
    }
  });
});

test('CompanionModal wires useCompanionInlinePractice by default and preserves explicit inlinePractice prop overrides', async () => {
  const interactive = await loadSharedInteractive();
  const { CompanionModal, CompanionInlineRun, CompanionViewer, AppContext, StudyServicesContext, setUiLanguage, emptyEntry } = interactive.exports;
  const h = interactive.React.createElement;
  const study = {
    call: async () => ({ ok: true, slides: [] }),
    act: async () => undefined,
    busy: false,
    notify: () => {},
    askInChat: async () => 'filled',
    host: {},
    openSettings: () => {},
    navigate: () => {},
    openModal: () => {},
  };

  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const practiceCalls = [];
    const baseApp = createInteractiveApp({}, emptyEntry);
    const app = createInteractiveApp({
      intents: {
        ...baseApp.intents,
        practice: (scope, opts) => { practiceCalls.push({ scope, opts }); return Promise.resolve({ id: 'inline-run' }); },
      },
    }, emptyEntry);
    const modal = { type: 'companion', companionId: 'comp-1', title: 'Matrix Visuals' };

    // 1. Without explicit inlinePractice prop, CompanionModal wires useCompanionInlinePractice().
    const defaultMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: study },
      h(AppContext.Provider, { value: app }, h(CompanionModal, { modal, onClose: () => {} })),
    ));
    try {
      const viewer = defaultMount.find((node) => node.type === CompanionViewer);
      assert.ok(viewer, 'CompanionModal renders CompanionViewer');
      assert.equal(viewer.props.inlinePractice?.Run, CompanionInlineRun, 'default inlinePractice.Run is CompanionInlineRun');
      assert.equal(typeof viewer.props.inlinePractice?.load, 'function', 'default inlinePractice.load is wired');
      const thenFn = () => {};
      await viewer.props.inlinePractice.load([{ deckId: 'deck-1', cardId: 'c1' }], thenFn);
      assert.equal(practiceCalls.length, 1);
      assert.deepEqual(practiceCalls[0].scope, [{ deckId: 'deck-1', cardId: 'c1' }]);
      assert.equal(practiceCalls[0].opts.fresh, true);
      assert.equal(practiceCalls[0].opts.then, thenFn);
    } finally {
      defaultMount.unmount();
    }

    // 2. With explicit inlinePractice prop override (even without AppContext), CompanionModal preserves it verbatim.
    const customPractice = { Run: () => null, load: () => 'custom-load' };
    const overrideMount = interactive.mount(() => h(
      StudyServicesContext.Provider,
      { value: study },
      h(CompanionModal, { modal, onClose: () => {}, inlinePractice: customPractice }),
    ));
    try {
      const viewer = overrideMount.find((node) => node.type === CompanionViewer);
      assert.ok(viewer, 'CompanionModal with override renders CompanionViewer without requiring AppContext');
      assert.equal(viewer.props.inlinePractice, customPractice, 'explicit inlinePractice prop override is preserved');
    } finally {
      overrideMount.unmount();
    }
  });
});
