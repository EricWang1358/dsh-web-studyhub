import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { createHostHandler, servicesForHost } from '../lib/host.js';
import { cachedLoader, createLazyAssist, createLazyRetrievalPort } from '../lib/runtime/host-lazy-deps.js';
import { EXTENSION_BUILD } from '../lib/retrieval-extension.js';
import { currentVersion } from '../lib/update-check.js';
import { createRetrievalRuntimePorts } from '../packages/studyhub-desktop/adapters/retrieval/runtime-ports.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const REPO_ROOT_URL = pathToFileURL(REPO_ROOT).href;

const DEFERRED_HOST_MODULES = Object.freeze([
  'lib/assist.js',
  'lib/board.js',
  'lib/companion/companions.js',
  'lib/audio-files.js',
  'lib/focus-image-stage.js',
  'lib/retrieval-host.js',
  'lib/retrieval-extension.js',
  'lib/retrieval-index.js',
  'lib/retrieval-settings.js',
  'lib/update-check.js',
  'lib/update-install.js',
  'lib/skeleton-diagrams.js',
  'lib/notebooks.js',
]);

const DEFERRED_DESKTOP_MODULES = Object.freeze([
  'packages/studyhub-desktop/adapters/retrieval/discovery.mjs',
  'packages/studyhub-desktop/adapters/retrieval/installer.mjs',
  'packages/studyhub-desktop/adapters/retrieval/mcp-stdio-client.mjs',
  'packages/studyhub-desktop/application/update-view.js',
]);

const DEFERRED_PORTS_MODULES = Object.freeze([
  'lib/retrieval-extension.js',
  'lib/retrieval-index.js',
  'lib/retrieval-settings.js',
  'lib/update-check.js',
  'packages/studyhub-desktop/adapters/retrieval/discovery.mjs',
  'packages/studyhub-desktop/adapters/retrieval/installer.mjs',
  'packages/studyhub-desktop/adapters/retrieval/mcp-stdio-client.mjs',
]);

const DEFERRED_POST_SNAPSHOT_MODULES = Object.freeze([
  'lib/assist.js',
  'lib/audio-files.js',
  'lib/focus-image-stage.js',
  'lib/retrieval-extension.js',
  'lib/update-install.js',
  'lib/notebooks.js',
  ...DEFERRED_DESKTOP_MODULES,
]);

/** Run an isolated Worker isolate with `module.registerHooks` and report loaded file URLs. */
async function probeLoadedModules(scriptBody, envOverrides = {}) {
  const wrapper = `
import { registerHooks } from 'node:module';
import { parentPort } from 'node:worker_threads';
const rootUrl = ${JSON.stringify(REPO_ROOT_URL)};
const importFromRepo = (rel) => import(new URL(rel, rootUrl).href);
const loaded = new Set();
const directFromHost = new Set();
registerHooks({
  resolve(specifier, context, next) {
    const res = next(specifier, context);
    if (res.url?.startsWith('file://') && context.parentURL?.endsWith('/lib/host.js')) {
      directFromHost.add(res.url);
    }
    return res;
  },
  load(url, context, next) {
    if (url.startsWith('file://')) loaded.add(url);
    return next(url, context);
  },
});
const result = await (async () => {
${scriptBody}
})();
parentPort.postMessage({
  loaded: [...loaded],
  directFromHost: [...directFromHost],
  result: result ?? null,
});
`;
  return new Promise((resolvePromise, rejectPromise) => {
    const worker = new Worker(wrapper, {
      eval: true,
      env: { ...process.env, ...envOverrides },
    });
    let payload;
    let settled = false;
    const settle = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    worker.once('message', (msg) => { payload = msg; });
    worker.once('error', (error) => {
      void worker.terminate().catch(() => {});
      settle(rejectPromise, error);
    });
    worker.once('exit', (code) => {
      if (code !== 0) settle(rejectPromise, new Error(`Isolated boot probe worker exited with code ${code}`));
      else if (payload === undefined) settle(rejectPromise, new Error('Isolated boot probe worker exited without reporting loaded modules'));
      else settle(resolvePromise, payload);
    });
  });
}

const findLoaded = (urls, targets) => targets.filter((rel) => urls.some((u) => u.endsWith(`/${rel}`)));

function makeHostCtx(root, { services = {} } = {}) {
  const disposers = [];
  const sessions = new Map([['sess-1', { header: { cwd: root } }]]);
  return {
    sessions,
    get(name) {
      return Object.hasOwn(services, name) ? services[name] : undefined;
    },
    effect(setup) {
      const dispose = setup();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
    async dispose() {
      const pending = disposers.splice(0, disposers.length);
      for (const fn of pending.reverse()) await fn?.();
    },
  };
}

test('cold-boot subprocess guard: lib/host.js, runtime-ports.mjs, and sidecar boot load zero deferred modules', async (t) => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'studyhub-lazy-boot-'));
  t.after(() => rm(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const hostProbe = await probeLoadedModules(`await importFromRepo('./lib/host.js');`);
  assert.deepEqual(
    findLoaded(hostProbe.loaded, DEFERRED_HOST_MODULES),
    [],
    'importing lib/host.js must not load any of the 13 action-only modules',
  );

  const portsProbe = await probeLoadedModules(`
    const { createRetrievalRuntimePorts } = await importFromRepo('./packages/studyhub-desktop/adapters/retrieval/runtime-ports.mjs');
    const ports = createRetrievalRuntimePorts({ env: process.env, dshHome: ${JSON.stringify(join(tempRoot, 'dsh'))} });
    return { canInstall: typeof ports.canInstallPlatform, version: ports.getCurrentVersion(), since: ports.getSinceVersion() };
  `);
  assert.deepEqual(
    findLoaded(portsProbe.loaded, DEFERRED_PORTS_MODULES),
    [],
    'importing runtime-ports.mjs and reading versions must not load retrieval/update modules',
  );
  assert.equal(portsProbe.result.version, currentVersion());
  assert.equal(portsProbe.result.since, EXTENSION_BUILD.since);

  const sidecarProbe = await probeLoadedModules(`
    const { composeDesktopSidecar } = await importFromRepo('./packages/studyhub-desktop/entry/sidecar.mjs');
    const sidecar = await composeDesktopSidecar({
      token: '0123456789abcdef0123456789abcdef',
      env: {
        ...process.env,
        DSH_HOME: ${JSON.stringify(join(tempRoot, 'dsh-sidecar'))},
        STUDYHUB_LIBRARY: ${JSON.stringify(join(tempRoot, 'lib-sidecar'))},
      },
    });
    try {
      const boot = await sidecar.host.call('desktop.boot', {});
      const bound = await sidecar.host.call('binding.get', {});
      const preSnapshotLoaded = [...loaded];
      const snap = await sidecar.host.call('snapshot', {});
      return {
        bootOk: boot.ok,
        bindingOk: bound.ok,
        snapshotOk: snap.ok,
        preSnapshotLoaded,
      };
    } finally {
      await sidecar.shutdown();
    }
  `);
  assert.equal(sidecarProbe.result.bootOk, true);
  assert.equal(sidecarProbe.result.bindingOk, true);
  assert.equal(sidecarProbe.result.snapshotOk, true);
  assert.deepEqual(
    findLoaded(sidecarProbe.result.preSnapshotLoaded, [...DEFERRED_HOST_MODULES, ...DEFERRED_DESKTOP_MODULES]),
    [],
    'composeDesktopSidecar + desktop.boot + binding.get must load 0 deferred host or desktop modules',
  );
  assert.deepEqual(
    findLoaded(sidecarProbe.loaded, DEFERRED_POST_SNAPSHOT_MODULES),
    [],
    'cold-boot snapshot must not load assist, audio, focus-image, retrieval-extension, update-install, notebooks, or desktop deferred modules',
  );
  assert.deepEqual(
    findLoaded(sidecarProbe.directFromHost, DEFERRED_HOST_MODULES),
    [],
    'lib/host.js must never resolve any of the 13 deferred modules directly',
  );
});

test('cachedLoader memoizes once and recovers cleanly after a transient rejection', async () => {
  let attempts = 0;
  const loader = cachedLoader(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('transient-load-failure');
    return { ready: true, attempts };
  });

  await assert.rejects(() => loader(), /transient-load-failure/);
  const [first, second] = await Promise.all([loader(), loader()]);
  assert.equal(first, second, 'concurrent calls after recovery must share one resolved module promise');
  assert.deepEqual(first, { ready: true, attempts: 2 });
  assert.equal(attempts, 2);
});

test('createLazyAssist preserves injected assist, pre-start view/clear/dispose, and lazy startAssist behavior', async () => {
  const custom = Object.freeze({
    assistView: () => ({ tasks: [{ id: 'injected' }] }),
    startAssist: async () => ({ id: 'started-injected' }),
    clearAssist: () => true,
    dispose: () => {},
  });
  assert.equal(createLazyAssist(custom), custom, 'injected assist instance is returned verbatim');

  const lazy = createLazyAssist();
  assert.deepEqual(lazy.assistView('/tmp/any'), { tasks: [] });
  assert.equal(lazy.clearAssist('/tmp/any'), false);
  assert.equal(lazy.dispose(), undefined);

  const card = { id: 'card-1', kind: 'flashcard', prompt: 'What is 2+2?', answer: '4', citations: [] };
  const fakeService = {
    store: { read: async () => ({ decks: [{ id: 'deck-1', title: 'Math', cards: [card] }], sources: [] }) },
    complete: async () => '{"answer":"Four."}',
    saveAssistResult: async () => ({ message: 'Saved' }),
  };
  const [firstTask, secondTask] = await Promise.all([
    lazy.startAssist({}, {
      root: '/tmp/lazy-assist-root',
      sessionId: 'sess-1',
      service: fakeService,
      mode: 'ask',
      ref: { deckId: 'deck-1', cardId: 'card-1' },
      text: 'Explain first',
      card,
      deckTitle: 'Math',
    }),
    lazy.startAssist({}, {
      root: '/tmp/lazy-assist-root',
      sessionId: 'sess-1',
      service: fakeService,
      mode: 'ask',
      ref: { deckId: 'deck-1', cardId: 'card-1' },
      text: 'Explain second',
      card,
      deckTitle: 'Math',
    }),
  ]);
  assert.equal(firstTask.mode, 'ask');
  assert.equal(secondTask.mode, 'ask');
  assert.equal(lazy.assistView('/tmp/lazy-assist-root').tasks.length, 2, 'concurrent first startAssist calls must share one lazy assist instance');
  assert.equal(lazy.clearAssist('/tmp/lazy-assist-root'), true);
  assert.deepEqual(lazy.assistView('/tmp/lazy-assist-root'), { tasks: [] });
  lazy.dispose();
});

test('createLazyRetrievalPort keeps tools()/service() synchronous and lazily delegates call() with exact errors', async () => {
  const executed = [];
  const fakeRetrievalService = { retrieve: async () => [] };
  const fakeCtx = {
    get(name) {
      if (name === 'tools') {
        return {
          schemas: () => [{ name: 'mcp__studyhub__query_documents' }],
          execute: async (payload) => {
            executed.push(payload);
            return { isError: false, value: { content: [{ type: 'text', text: 'ok-hit' }] } };
          },
        };
      }
      if (name === 'studyRetrieval') return fakeRetrievalService;
      return undefined;
    },
  };

  const port = createLazyRetrievalPort(fakeCtx);
  assert.deepEqual(port.tools(), [{ name: 'mcp__studyhub__query_documents' }]);
  assert.equal(port.service(), fakeRetrievalService);

  const answer = await port.call('mcp__studyhub__query_documents', { query: 'fsrs' });
  assert.deepEqual(answer, { content: [{ type: 'text', text: 'ok-hit' }] });
  assert.equal(executed.length, 1);
  assert.equal(executed[0].name, 'mcp__studyhub__query_documents');

  const emptyPort = createLazyRetrievalPort({ get: () => undefined });
  assert.deepEqual(emptyPort.tools(), []);
  assert.equal(emptyPort.service(), undefined);
  await assert.rejects(
    () => emptyPort.call('mcp__studyhub__query_documents', {}),
    (err) => err?.code === 'retrieval-missing',
  );
});

test('on-demand host actions load lazily and return exact shapes for board, audio, notebook, update, retrieval, companion, and assist', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-lazy-actions-'));
  const dshHome = join(work, 'dsh');
  const library = join(work, 'library');
  const prevDshHome = process.env.DSH_HOME;
  const disposables = [];
  process.env.DSH_HOME = dshHome;
  t.after(async () => {
    for (const fn of disposables.splice(0).reverse()) await fn().catch(() => {});
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await mkdir(library, { recursive: true });
  await writeFile(join(work, 'lecture.mp3'), Buffer.from('ID3-stub'));

  const ctx = makeHostCtx(work);
  disposables.push(() => ctx.dispose());
  const handle = createHostHandler(ctx, { libraryRoot: library, ignoreBindingFile: true, disableWebGemini: true });
  const call = (action, args = {}) => handle('call', { sessionId: 'sess-1', action, args });

  // Pre-start host assist service is idle
  assert.deepEqual(servicesForHost(ctx).assist.assistView(library), { tasks: [] });

  // board.*
  const boardRes = await call('board.get', {});
  assert.equal(boardRes.ok, true);
  assert.ok(Array.isArray(boardRes.value.columns));

  // audio.files
  const audioRes = await call('audio.files', {});
  assert.equal(audioRes.ok, true);
  assert.ok(audioRes.value.files.some((entry) => entry.path.endsWith('lecture.mp3')));

  // notebook.list + unknown notebook action
  const nbList = await call('notebook.list', {});
  assert.equal(nbList.ok, true);
  assert.ok(Array.isArray(nbList.value.notebooks));
  const nbUnknown = await call('notebook.nope', {});
  assert.equal(nbUnknown.ok, false);
  assert.match(nbUnknown.error.message, /Unknown action/);

  // retrieval.status (exercises lazy retrieval-extension + update-check)
  const retStatus = await call('retrieval.status', {});
  assert.equal(retStatus.ok, true);
  assert.equal(retStatus.value.extension.canInstall, false);

  // retrieval.extension.uninstall normalizes EXTENSION_* errors cleanly via lazy loader
  const extCtx = makeHostCtx(work, {
    services: {
      pluginManager: {
        listBundles: async () => [{ name: '@ericwang1358/studyhub-retrieval', installed: true, enabled: true, version: '5.3.4' }],
        removeBundle: async () => { throw Object.assign(new Error('remove failed'), { code: 'EXTENSION_REMOVE_FAILED' }); },
      },
    },
  });
  disposables.push(() => extCtx.dispose());
  const extHandle = createHostHandler(extCtx, { libraryRoot: library, ignoreBindingFile: true, disableWebGemini: true });
  const extRes = await extHandle('call', { sessionId: 'sess-1', action: 'retrieval.extension.uninstall', args: {} });
  assert.equal(extRes.ok, false);
  assert.equal(extRes.error.code, 'extension-remove-failed');

  // companion.list (exercises lazy companion/companions scopeCompanionArgs)
  const compRes = await call('companion.list', {});
  assert.equal(compRes.ok, true);
  assert.ok(Array.isArray(compRes.value.companions));

  // focus.images.stage (exercises lazy focus-image-stage loader validation)
  const stageRes = await call('focus.images.stage', { paths: [] });
  assert.equal(stageRes.ok, false);
  assert.match(stageRes.error.message, /至少一张重点图片/);

  // update.check via desktop-host.js (exercises lazy desktopUpdateView + host loadUpdateInstall)
  const configStore = createConfigStore({ env: { ...process.env, DSH_HOME: dshHome, STUDYHUB_LIBRARY: library }, home: work, documentsDir: join(work, 'Documents') });
  const desktopHost = await createDesktopHost({
    configStore,
    providerDiscovery: { scan: async () => [], getCached: () => [], findReadyAgyPath: () => '', findReadyCodexPath: () => '' },
    openaiComplete: () => undefined,
    agyComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => {},
    ensureDir: (p) => mkdir(p, { recursive: true }),
  });
  disposables.push(() => desktopHost.dispose());
  const updRes = await desktopHost.call('update.check', { allowNetwork: false });
  assert.equal(updRes.ok, true);
  assert.deepEqual(updRes.value.install, { available: false, desktop: true, host: 'desktop' });
  assert.equal(updRes.value.current, currentVersion());

  // Injected assist option in createHostHandler is respected and disposed with owner
  let disposedCustom = false;
  const injectedCtx = makeHostCtx(work);
  disposables.push(() => injectedCtx.dispose());
  const customAssist = {
    assistView: () => ({ tasks: [{ id: 'custom-1', status: 'running', mode: 'ask', deckId: 'd', cardId: 'c', label: 'Help' }] }),
    startAssist: async () => ({ id: 'custom-started' }),
    clearAssist: () => false,
    dispose: () => { disposedCustom = true; },
  };
  const injectedHandle = createHostHandler(injectedCtx, { libraryRoot: library, ignoreBindingFile: true, disableWebGemini: true }, undefined, { assist: customAssist });
  const snapWithInjected = await injectedHandle('call', { sessionId: 'sess-1', action: 'snapshot', args: {} });
  assert.equal(snapWithInjected.ok, true);
  assert.equal(snapWithInjected.value.assist[0].id, 'custom-1');
  await injectedCtx.dispose();
  assert.equal(disposedCustom, true);
});

test('createRetrievalRuntimePorts lazily loads discovery, settings, index lock, and installer with exact parity', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-lazy-ports-'));
  const dshHome = join(work, 'dsh');
  const prevDshHome = process.env.DSH_HOME;
  process.env.DSH_HOME = dshHome;
  t.after(async () => {
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const ports = createRetrievalRuntimePorts({
    env: { ...process.env, DSH_HOME: dshHome, STUDYHUB_DESKTOP_RETRIEVAL_DIR: join(work, 'desktop-retrieval') },
    home: work,
    dshHome,
  });

  // Synchronous version accessors work before discover() / readSettings()
  assert.equal(ports.getCurrentVersion(), currentVersion());
  assert.equal(ports.getSinceVersion(), EXTENSION_BUILD.since);

  const discovered = await ports.discover();
  assert.equal(discovered.selected, null);
  assert.equal(discovered.desktopDir, join(work, 'desktop-retrieval'));
  assert.ok(Array.isArray(discovered.candidates));

  const saved = await ports.saveSettings({ provider: 'builtin', hfEndpoint: 'https://hf-mirror.com' });
  assert.equal(saved.hfEndpoint, 'https://hf-mirror.com');
  const loaded = await ports.readSettings();
  assert.equal(loaded.provider, 'builtin');
  assert.equal(loaded.hfEndpoint, 'https://hf-mirror.com');

  const lockResult = await ports.withIndexLock(async () => 'locked-ok');
  assert.equal(lockResult, 'locked-ok');

  await assert.rejects(
    () => ports.installer.uninstall({ targetPath: join(work, 'unrelated-dir') }),
    (err) => err?.code === 'extension-uninstall-refused',
  );
});
