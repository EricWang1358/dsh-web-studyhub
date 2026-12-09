import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildHostClient, englishOnDemand, stylesheetsAsText } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';
import { productionLogStripOptions } from '../scripts/production-log-strip.mjs';
import { uiBuildDefine } from '../scripts/ui-build-marker.mjs';
import { loadInteractiveUi } from './helpers/react-harness.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

function collectStaticClosure(metafile, entryPoint) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([file, meta]) => [basename(file), meta]));
  const entryOut = [...outputs.entries()].find(([, meta]) => meta.entryPoint === entryPoint)?.[0];
  assert.ok(entryOut, `expected esbuild output for entryPoint ${entryPoint}`);
  const visited = new Set();
  const stack = [entryOut];
  while (stack.length) {
    const chunk = stack.pop();
    if (!chunk || visited.has(chunk)) continue;
    visited.add(chunk);
    for (const edge of outputs.get(chunk)?.imports || []) {
      if (!edge.external && edge.kind === 'import-statement') stack.push(basename(edge.path));
    }
  }
  const staticInputs = new Set();
  for (const chunk of visited) {
    for (const inputPath of Object.keys(outputs.get(chunk)?.inputs || {})) {
      staticInputs.add(inputPath.replaceAll('\\', '/'));
    }
  }
  const lazyInputs = new Set();
  for (const [chunk, meta] of outputs.entries()) {
    if (visited.has(chunk)) continue;
    for (const inputPath of Object.keys(meta.inputs || {})) {
      lazyInputs.add(inputPath.replaceAll('\\', '/'));
    }
  }
  return { outputs, staticInputs, lazyInputs };
}

function hasDynamicEntry(outputs, entryPoint) {
  const target = [...outputs.entries()].find(([, meta]) => meta.entryPoint === entryPoint)?.[0];
  if (!target) return false;
  return [...outputs.values()].some((meta) =>
    meta.imports.some((edge) => edge.kind === 'dynamic-import' && basename(edge.path) === target),
  );
}

test('host workspace and desktop static closures keep material organization and selection lazy and folder mutations on the host (#2482)', async () => {
  const desktopRoot = join(ROOT, 'packages/studyhub-desktop');
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  const [hostBuild, desktopBuild] = await Promise.all([
    buildHostClient({ write: false }),
    build({
      absWorkingDir: ROOT,
      entryPoints: { desktop: 'ui/desktop.jsx' },
      outdir: join(tmpdir(), 'studyhub-desktop-first-load-2482-test'),
      chunkNames: 'chunks/[name]-[hash]',
      assetNames: 'assets/[name]-[hash]',
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'browser',
      charset: 'utf8',
      minify: true,
      ...productionLogStripOptions(true),
      metafile: true,
      write: false,
      nodePaths: [join(desktopRoot, 'node_modules'), join(ROOT, 'node_modules')],
      plugins: [shimJsxRuntime, englishOnDemand, stylesheetsAsText],
      loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' },
      define: { ...uiBuildDefine(version), 'process.env.NODE_ENV': '"production"' },
      logLevel: 'silent',
    }),
  ]);

  const expectedLazy = [
    'ui/use-material-classify.js',
    'lib/contexts/materials/material-organization.js',
    'ui/document-preview/selection.js',
    'lib/contracts/reader-passage-contract.js',
    'ui/document-preview/selection-job.js',
  ];

  for (const [label, metafile, entryPoint] of [
    ['workspace', hostBuild.metafile, 'ui/host/workspace.jsx'],
    ['desktop', desktopBuild.metafile, 'ui/desktop.jsx'],
  ]) {
    const { outputs, staticInputs, lazyInputs } = collectStaticClosure(metafile, entryPoint);
    for (const modulePath of expectedLazy) {
      assert.equal(staticInputs.has(modulePath), false, `${label} static closure must exclude ${modulePath}`);
      assert.equal(lazyInputs.has(modulePath), true, `${label} lazy chunks must still resolve ${modulePath}`);
    }
    const folderWrites = 'lib/contexts/materials/material-folders.js';
    assert.equal(staticInputs.has(folderWrites) || lazyInputs.has(folderWrites), false, `${label} must keep folder writes in the host`);
    assert.equal(
      hasDynamicEntry(outputs, 'ui/document-preview/selection-job.js'),
      true,
      `${label}: ui/document-preview/selection-job.js must remain reachable via dynamic import`,
    );
  }
});

test('sources-organize-signal round-trip, single-consume semantics, re-export identity, and task-actions material-organize opener (#2482)', async () => {
  const uiMod = await loadInteractiveUi(`
    export * as Signal from './ui/sources-organize-signal.js';
    export * as Classify from './ui/use-material-classify.js';
    export { resultOpener } from './ui/tasks/task-actions.js';
  `);
  const { Signal, Classify, resultOpener } = uiMod.exports;

  assert.equal(Classify.requestOpenSourcesOrganize, Signal.requestOpenSourcesOrganize, 'use-material-classify re-exports requestOpenSourcesOrganize');
  assert.equal(Classify.consumeOpenSourcesOrganize, Signal.consumeOpenSourcesOrganize, 'use-material-classify re-exports consumeOpenSourcesOrganize');

  // Drain any prior signal, then test memory-only single-consume semantics.
  Signal.consumeOpenSourcesOrganize();
  assert.equal(Signal.consumeOpenSourcesOrganize(), false);
  Signal.requestOpenSourcesOrganize();
  assert.equal(Classify.consumeOpenSourcesOrganize(), true);
  assert.equal(Signal.consumeOpenSourcesOrganize(), false);

  // Test sessionStorage persistence across separate consume when memory flag is clear.
  const store = new Map();
  const hadSessionStorage = Object.prototype.hasOwnProperty.call(globalThis, 'sessionStorage');
  const prevSessionStorage = globalThis.sessionStorage;
  globalThis.sessionStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => { store.set(key, String(val)); },
    removeItem: (key) => { store.delete(key); },
  };
  try {
    Signal.requestOpenSourcesOrganize();
    assert.equal(store.size, 1, 'writes organize-open signal to sessionStorage');
    assert.equal(Signal.consumeOpenSourcesOrganize(), true);
    assert.equal(store.size, 0, 'clears sessionStorage entry after consuming');
    assert.equal(Signal.consumeOpenSourcesOrganize(), false);

    // resultOpener for material-organize triggers requestOpenSourcesOrganize, setter, and navigation.
    const navigated = [];
    const setterCalls = [];
    const organizeJob = {
      id: 'job-org-1',
      type: 'material-organize',
      status: 'complete',
      result: { refs: [{ kind: 'material-organize' }] },
    };
    const opener = resultOpener(organizeJob, {
      data: { root: 'r1', settings: {} },
      nav: { navigate: (page) => navigated.push(page) },
      set: { setSourcesOrganizeOpen: (open) => setterCalls.push(open) },
    });
    assert.equal(opener?.kind, 'material-organize');
    opener.run();
    assert.deepEqual(navigated, ['sources']);
    assert.deepEqual(setterCalls, [true]);
    assert.equal(Signal.consumeOpenSourcesOrganize(), true);
    assert.equal(Signal.consumeOpenSourcesOrganize(), false);
  } finally {
    if (hadSessionStorage) globalThis.sessionStorage = prevSessionStorage;
    else delete globalThis.sessionStorage;
  }
});

test('sessionFileAddress encodes DSH session file URLs identically across session-file-address.js and selection.js (#2482)', async () => {
  const uiMod = await loadInteractiveUi(`
    export { sessionFileAddress as standaloneSessionFileAddress } from './ui/document-preview/session-file-address.js';
    export { sessionFileAddress as selectionSessionFileAddress } from './ui/document-preview/selection.js';
  `);
  const { standaloneSessionFileAddress, selectionSessionFileAddress } = uiMod.exports;

  assert.equal(selectionSessionFileAddress, standaloneSessionFileAddress, 'selection.js re-exports the exact sessionFileAddress function');
  assert.equal(
    standaloneSessionFileAddress('session 1', 'D:\\Notes\\资料 #1.pdf'),
    'dsh-resource://file/session/session%201/D:/Notes/%E8%B5%84%E6%96%99%20%231.pdf',
  );
  assert.equal(
    standaloneSessionFileAddress('s:1', '././sub dir/lecture 2.md'),
    'dsh-resource://file/session/s:1/sub%20dir/lecture%202.md',
  );
  assert.equal(
    standaloneSessionFileAddress('abc', 'notes.txt'),
    'dsh-resource://file/session/abc/notes.txt',
  );
});

test('useSelectionNotices skips loading selection-job for non-selection jobs and fires exact notices across async import resolution (#2482)', async () => {
  const uiMod = await loadInteractiveUi(`
    export { useSelectionNotices } from './ui/app/use-selection-notices.js';
    export * as SelectionJob from './ui/document-preview/selection-job.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { useSelectionNotices, SelectionJob, setUiLanguage } = uiMod.exports;
  setUiLanguage('zh');

  // 1) Non-selection jobs (plus historical already-complete selection job) never load selection-job.js or notify.
  let loadCalls = 0;
  const notices = [];
  const opened = [];
  const baseDeps = {
    core: { notify: (item) => notices.push(item) },
    learn: { openLearningTarget: (target) => opened.push(target) },
  };
  const hookNonSelection = uiMod.mountHook(
    (props) => useSelectionNotices(props),
    {
      ...baseDeps,
      data: {
        jobs: [
          { id: 'gen-1', origin: 'generation', status: 'running' },
          { id: 'audio-1', type: 'audio-import', status: 'complete' },
          { id: 'sel-old', origin: 'selection', status: 'complete', deckId: 'd0', savedCount: 1, requestedTotal: 1 },
        ],
      },
      loadSelectionJob: async () => {
        loadCalls += 1;
        return SelectionJob;
      },
    },
  );
  await hookNonSelection.flush(6);
  assert.equal(loadCalls, 0, 'must not load selection-job.js when no active/tracked selection job exists');
  assert.equal(notices.length, 0);
  hookNonSelection.unmount();

  // 2) Active -> complete -> removed from jobs BEFORE async import resolves still fires once with single loader call.
  const loaders = [];
  let deferredCalls = 0;
  const deferredLoader = () => {
    deferredCalls += 1;
    return new Promise((resolve) => { loaders.push(resolve); });
  };
  const activeJob = {
    id: 'sel-1',
    origin: 'selection',
    type: 'supplement',
    status: 'running',
    deckId: 'd1',
    deckTitle: '线性代数',
    count: 2,
    requestedTotal: 2,
    savedCount: 0,
  };
  const doneJob = {
    ...activeJob,
    status: 'complete',
    savedCount: 2,
    passed: 2,
    publication: { deckId: 'd1', added: 2, total: 5, cardIds: ['c1', 'c2'] },
  };

  const hookAsync = uiMod.mountHook(
    (props) => useSelectionNotices(props),
    { ...baseDeps, data: { jobs: [activeJob] }, loadSelectionJob: deferredLoader },
  );
  await hookAsync.flush(4);
  assert.equal(deferredCalls, 1, 'starts loading selection-job.js once an active selection job appears');
  assert.equal(notices.length, 0);

  // Transition to complete, then disappear from data.jobs BEFORE the dynamic import resolves!
  hookAsync.rerender({ ...baseDeps, data: { jobs: [doneJob] }, loadSelectionJob: deferredLoader });
  await hookAsync.flush(4);
  assert.equal(deferredCalls, 1, 'must not re-invoke loader while import is in flight');
  assert.equal(notices.length, 0, 'notice waits cleanly until selection-job.js finishes loading');

  hookAsync.rerender({ ...baseDeps, data: { jobs: [] }, loadSelectionJob: deferredLoader });
  await hookAsync.flush(4);
  assert.equal(deferredCalls, 1, 'must not re-invoke loader after job leaves snapshot while import is pending');

  loaders[0](SelectionJob);
  await hookAsync.flush(6);
  assert.equal(notices.length, 1, 'completion notice must not be dropped even if job leaves data.jobs before import resolves');
  assert.equal(notices[0].tone, 'success');
  assert.equal(notices[0].text, '已加入「线性代数」2 张');
  assert.equal(notices[0].action?.label, '马上练这 2 张');
  assert.equal(notices[0].action?.iconEnd, 'arrow-right');
  notices[0].action.run();
  assert.deepEqual(opened, [{ kind: 'cards', deckId: 'd1', cardIds: ['c1', 'c2'] }]);
  hookAsync.unmount();

  // 2b) Two selection jobs finishing while import is pending (one removed from jobs before resolve) both notify once without duplicates.
  notices.length = 0;
  let resolveBatch;
  let batchCalls = 0;
  const batchLoader = () => {
    batchCalls += 1;
    return new Promise((resolve) => { resolveBatch = resolve; });
  };
  const activeJob2 = { ...activeJob, id: 'sel-2', deckId: 'd2', deckTitle: '概率论' };
  const doneJob2 = {
    ...activeJob2,
    status: 'complete',
    savedCount: 1,
    passed: 1,
    requestedTotal: 1,
    publication: { deckId: 'd2', added: 1, total: 3, cardIds: ['c3'] },
  };
  const hookBatch = uiMod.mountHook(
    (props) => useSelectionNotices(props),
    { ...baseDeps, data: { jobs: [activeJob, activeJob2] }, loadSelectionJob: batchLoader },
  );
  await hookBatch.flush(2);
  hookBatch.rerender({ ...baseDeps, data: { jobs: [doneJob, doneJob2] }, loadSelectionJob: batchLoader });
  await hookBatch.flush(2);
  hookBatch.rerender({ ...baseDeps, data: { jobs: [doneJob2] }, loadSelectionJob: batchLoader });
  await hookBatch.flush(2);
  assert.equal(batchCalls, 1, 'batches all pending transitions behind single in-flight import');

  resolveBatch(SelectionJob);
  await hookBatch.flush(6);
  assert.equal(notices.length, 2, 'delivers both notices once without duplicates');
  assert.deepEqual(
    notices.map((item) => item.text).sort(),
    ['已加入「概率论」1 张', '已加入「线性代数」2 张'].sort(),
  );
  // Subsequent poll with doneJob2 still present must not duplicate notices.
  hookBatch.rerender({ ...baseDeps, data: { jobs: [doneJob2] }, loadSelectionJob: batchLoader });
  await hookBatch.flush(4);
  assert.equal(notices.length, 2, 'does not re-notify on subsequent renders');
  hookBatch.unmount();

  // 3) Tracked failed job using the REAL default dynamic import fires exact error notice.
  notices.length = 0;
  const hookRealFailed = uiMod.mountHook(
    (props) => useSelectionNotices(props),
    { ...baseDeps, data: { jobs: [] } },
  );
  hookRealFailed.current.track('sel-fail-1');
  hookRealFailed.rerender({
    ...baseDeps,
    data: {
      jobs: [{
        id: 'sel-fail-1',
        origin: 'selection',
        type: 'supplement',
        status: 'failed',
        deckId: 'd2',
        deckTitle: '编译原理',
        stage: 'model_unavailable',
      }],
    },
  });
  await hookRealFailed.flush(8);
  assert.equal(notices.length, 1, 'fires error notice for tracked selection job via default dynamic import');
  assert.equal(notices[0].tone, 'error');
  assert.match(notices[0].text, /^补题「编译原理」没有完成：/);
  assert.equal(notices[0].action, undefined);
  hookRealFailed.unmount();

  // 4) Unmount before dynamic import resolves must never fire notice callbacks.
  notices.length = 0;
  let resolveUnmounted;
  const unmountLoader = () => new Promise((resolve) => { resolveUnmounted = resolve; });
  const hookUnmount = uiMod.mountHook(
    (props) => useSelectionNotices(props),
    {
      ...baseDeps,
      data: { jobs: [{ ...activeJob, id: 'sel-unmount' }] },
      loadSelectionJob: unmountLoader,
    },
  );
  await hookUnmount.flush(2);
  hookUnmount.rerender({
    ...baseDeps,
    data: { jobs: [{ ...doneJob, id: 'sel-unmount' }] },
    loadSelectionJob: unmountLoader,
  });
  await hookUnmount.flush(2);
  hookUnmount.unmount();
  resolveUnmounted(SelectionJob);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(notices.length, 0, 'unmounted hook must never trigger notice callbacks');

  // 5) Transient import rejection logs error without crashing and allows retry on subsequent update.
  notices.length = 0;
  let attempt = 0;
  const flakyLoader = async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('chunk fetch failed');
    return SelectionJob;
  };
  const prevConsoleError = console.error;
  const loggedErrors = [];
  console.error = (...args) => { loggedErrors.push(args); };
  try {
    const hookRetry = uiMod.mountHook(
      (props) => useSelectionNotices(props),
      { ...baseDeps, data: { jobs: [{ ...activeJob, id: 'sel-retry' }] }, loadSelectionJob: flakyLoader },
    );
    await hookRetry.flush(6);
    assert.equal(attempt, 1);
    assert.equal(loggedErrors.length, 1, 'logs import failure instead of silently swallowing');
    hookRetry.rerender({
      ...baseDeps,
      data: { jobs: [{ ...doneJob, id: 'sel-retry' }] },
      loadSelectionJob: flakyLoader,
    });
    await hookRetry.flush(6);
    assert.equal(attempt, 2, 'retries loading selection-job.js on next job update');
    assert.equal(notices.length, 1, 'delivers notice once retry succeeds');
    hookRetry.unmount();
  } finally {
    console.error = prevConsoleError;
  }
});
