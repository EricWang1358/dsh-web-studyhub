import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';
import { loadInteractiveUi, click, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

function createCallTracker(host) {
  const inflight = new Set();
  const call = (action, args = {}) => {
    const promise = host.call(action, args).then((answer) => {
      if (!answer.ok) {
        throw Object.assign(new Error(answer.error || `${action} failed`), { code: answer.code });
      }
      return answer.value;
    });
    inflight.add(promise);
    promise.finally(() => inflight.delete(promise)).catch(() => {});
    return promise;
  };
  const waitSettled = async (flush) => {
    for (let round = 0; round < 32; round += 1) {
      if (flush) await flush(4);
      if (inflight.size > 0) {
        await Promise.allSettled([...inflight]);
        continue;
      }
      await new Promise((resolveTurn) => setImmediate(resolveTurn));
      if (flush) await flush(4);
      if (inflight.size === 0) return;
    }
  };
  return { call, waitSettled };
}

function deferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

const uiBundle = await loadInteractiveUi(`
  export * as libraryConnection from './ui/app/use-library-connection.js';
  export { default as DesktopModelSetup, createDesktopConfigActions } from './ui/desktop/DesktopModelSetup.jsx';
  export { DESKTOP_PARTS } from './ui/desktop/parts.jsx';
  export { AppContext, AppStoreProvider, createAppStore, syncAppStore } from './ui/app/app-context.js';
  export { readWarmSession, resetWarmSessions } from './ui/app/warm-session.js';
  export { syncDesktopConcurrency } from './ui/desktop/ipc.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

async function createRealDesktopEnv(t, { initialConfig = null, codexAuthMethod = 'account' } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-binding-sync-'));
  t.after(async () => {
    registerHostConcurrencyCap(null);
    uiBundle.exports.syncDesktopConcurrency(null);
    uiBundle.exports.resetWarmSessions();
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  if (initialConfig) await configStore.save(initialConfig);

  let hostRef = null;
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async (id, opts) => {
      if (id === 'agy') return [opts?.customPath || 'C:\\fake\\agy.exe'];
      if (id === 'codex') return [opts?.customPath || 'C:\\fake\\codex.cmd'];
      return [];
    },
    probeVersion: async (id) => {
      if (id === 'agy') return { ok: true, version: '1.5.20', reason: '' };
      if (id === 'codex') return { ok: true, version: '0.172.0', reason: '' };
      return { ok: false, reasonCode: 'not-installed' };
    },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [{ id: 'gemini-4', name: 'Gemini 4' }], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: codexAuthMethod, detail: 'Logged in' }),
    listCodexModels: async () => ({ ok: true, models: [{ id: 'gpt-5.4', name: 'GPT-5.4' }], reason: '' }),
    getCustomPath: (id) => hostRef?.config?.[id]?.executablePath || '',
    ttlMs: 60_000,
  });

  const host = await createDesktopHost({
    configStore,
    providerDiscovery,
    openaiComplete: () => undefined,
    agyComplete: () => undefined,
    codexComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (dirPath) => mkdir(dirPath, { recursive: true }),
    injectedComplete: async () => 'OK',
  });
  hostRef = host;
  t.after(() => host.dispose());

  const { call, waitSettled } = createCallTracker(host);

  return { work, env, configStore, host, call, waitSettled };
}

function makeConnectionCore(call) {
  const refs = {
    bindingRoot: { current: '' },
    dataRef: { current: null },
    snapshotKey: { current: {} },
    epoch: { current: 1 },
    requestSequence: { current: 0 },
    refreshRef: { current: null },
  };
  return {
    call,
    quick: { view: (value) => value, reconcile: noop },
    quickStamp: 0,
    setError: noop,
    setBusy: noop,
    notify: noop,
    refs,
  };
}

const STABLE_LIB_API = Object.freeze({ setGen: noop, setSettings: noop });
const STABLE_SESSION = Object.freeze({ patchRun: noop });

function mountConnectionAndSetup(ui, { core, host, warmKey }) {
  const { React } = ui;
  const h = React.createElement;
  const { AppContext, DesktopModelSetup, libraryConnection } = ui.exports;
  const stableHost = { warmKey, defaultContentLanguage: '中文', ...host };
  let latest = null;

  function Harness() {
    const connection = libraryConnection.useLibraryConnection({
      core,
      libApi: STABLE_LIB_API,
      resetLibraryState: noop,
      session: STABLE_SESSION,
      host: stableHost,
      language: 'zh',
      warm: null,
    });
    const wiredCore = React.useMemo(
      () => ({ ...core, refresh: connection.refresh }),
      [connection.refresh],
    );
    latest = { connection, core: wiredCore };
    return h(
      AppContext.Provider,
      { value: { core: wiredCore, connection } },
      h(DesktopModelSetup, {}),
    );
  }

  const mounted = ui.mount(() => h(Harness));
  return {
    mounted,
    get connection() { return latest?.connection; },
    get core() { return latest?.core; },
  };
}

test('folder move and default-root reset preserve persisted reasoningEffort without wiping or resurrecting it, while explicit clearing still works', async (t) => {
  const { work, configStore, host, call, waitSettled } = await createRealDesktopEnv(t, {
    initialConfig: {
      mode: 'openai',
      openai: {
        providerId: 'custom',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-secret-1234',
      },
      reasoningEffort: '',
    },
  });

  const { buildCustomBinding, useLibraryConnection } = uiBundle.exports.libraryConnection;
  const libA = join(work, 'LibraryA');
  const libB = join(work, 'LibraryB');
  await mkdir(libA, { recursive: true });
  await mkdir(libB, { recursive: true });

  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    await withBrowserGlobals(async () => {
      const core = makeConnectionCore(call);
      const hook = uiBundle.mountHook(useLibraryConnection, {
        core,
        libApi: { setGen: noop, setSettings: noop },
        resetLibraryState: noop,
        session: { patchRun: noop },
        host: { warmKey: 'sync-effort-test', defaultContentLanguage: '中文' },
        language: 'zh',
        warm: null,
      });
      try {
        await waitSettled(hook.flush);
        assert.equal(hook.current.binding.reasoningEffort, '');

        // 1. Save reasoningEffort: 'high' via desktop.config.save while hook still caches stale ''
        const saved = await host.call('desktop.config.save', {
          mode: 'openai',
          openai: { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini' },
          reasoningEffort: 'high',
        });
        assert.equal(saved.ok, true);
        assert.equal(hook.current.binding.reasoningEffort, '', 'precondition: hook still holds stale reasoningEffort before folder move');

        const movedA = await hook.act(() => hook.current.updateBinding({ root: libA }));
        await hook.flush(6);
        assert.equal(movedA, true);
        assert.equal(hook.current.binding.root, resolve(libA));
        assert.equal(hook.current.binding.reasoningEffort, 'high', 'moving folder must preserve saved reasoningEffort');
        assert.equal(host.config.reasoningEffort, 'high');
        const diskAfterMoveA = JSON.parse(await readFile(configStore.configPath, 'utf8'));
        assert.equal(diskAfterMoveA.reasoningEffort, 'high', 'desktop.json must keep reasoningEffort === high');
        assert.equal(diskAfterMoveA.libraryRoot, resolve(libA));

        // 2. External TUI clears reasoningEffort ('high' -> '') directly in shared desktop.json while hook still caches 'high'
        await writeFile(configStore.configPath, `${JSON.stringify({ ...diskAfterMoveA, reasoningEffort: '' }, null, 2)}\n`, 'utf8');
        const movedB = await hook.act(() => hook.current.updateBinding({ root: libB }));
        await hook.flush(6);
        assert.equal(movedB, true);
        assert.equal(hook.current.binding.root, resolve(libB));
        assert.equal(hook.current.binding.reasoningEffort, '', 'moving folder after external clear must NOT resurrect stale high');
        assert.equal(host.config.reasoningEffort, '');
        const diskAfterMoveB = JSON.parse(await readFile(configStore.configPath, 'utf8'));
        assert.equal(diskAfterMoveB.reasoningEffort, '', 'desktop.json must stay cleared after folder move');

        // 3. External TUI sets reasoningEffort to 'medium', then desktop resets folder to default ({ root: '' })
        await writeFile(configStore.configPath, `${JSON.stringify({ ...diskAfterMoveB, reasoningEffort: 'medium' }, null, 2)}\n`, 'utf8');
        const resetDefault = await hook.act(() => hook.current.updateBinding({ root: '' }));
        await hook.flush(6);
        assert.equal(resetDefault, true);
        assert.equal(hook.current.binding.rootSource, 'default');
        assert.equal(hook.current.binding.reasoningEffort, 'medium', 'resetting to default folder must preserve external reasoningEffort');
        const diskAfterReset = JSON.parse(await readFile(configStore.configPath, 'utf8'));
        assert.equal(diskAfterReset.reasoningEffort, 'medium');

        // 4. Explicit { reasoningEffort: '' } still clears it in host and desktop.json
        const cleared = await hook.act(() => hook.current.updateBinding({ reasoningEffort: '' }));
        await hook.flush(6);
        assert.equal(cleared, true);
        assert.equal(hook.current.binding.reasoningEffort, '');
        assert.equal(host.config.reasoningEffort, '');
        const diskAfterClear = JSON.parse(await readFile(configStore.configPath, 'utf8'));
        assert.equal(diskAfterClear.reasoningEffort, '');
      } finally {
        hook.unmount();
      }
    });
  } finally {
    t.mock.timers.reset();
  }

  // 5. Pure helper contract: omit reasoningEffort unless explicitly present in patch.
  assert.equal(typeof buildCustomBinding, 'function', 'buildCustomBinding must be exported as a pure helper');
  const baseBinding = { root: '/lib-a', rootSource: 'custom', provider: 'openai', model: 'gpt-4o', modelSource: 'custom', reasoningEffort: 'high' };
  const folderPatch = buildCustomBinding(baseBinding, { root: '/lib-b' });
  assert.equal(folderPatch.root, '/lib-b');
  assert.equal(Object.hasOwn(folderPatch, 'reasoningEffort'), false, 'folder move must omit reasoningEffort');
  const defaultRootPatch = buildCustomBinding(baseBinding, { root: '' });
  assert.equal(defaultRootPatch.root, '');
  assert.equal(Object.hasOwn(defaultRootPatch, 'reasoningEffort'), false, 'default-root reset must omit reasoningEffort');
  const modelPatch = buildCustomBinding(baseBinding, { provider: 'openai', model: 'gpt-5' });
  assert.equal(Object.hasOwn(modelPatch, 'reasoningEffort'), false, 'model-only patch must omit reasoningEffort');
  const explicitClear = buildCustomBinding(baseBinding, { reasoningEffort: '' });
  assert.equal(Object.hasOwn(explicitClear, 'reasoningEffort'), true);
  assert.equal(explicitClear.reasoningEffort, '', 'explicit empty reasoningEffort must be preserved to clear');
  const explicitSet = buildCustomBinding(baseBinding, { reasoningEffort: 'low' });
  assert.equal(explicitSet.reasoningEffort, 'low');
});

test('DesktopModelSetup saveCli, saveOpenAiEndpoint, saveOpenAi, and recoverConfig refresh connection.binding, warm cache, and topbar modelCostNote', async (t) => {
  const { call, waitSettled } = await createRealDesktopEnv(t, {
    initialConfig: {
      mode: 'openai',
      openai: {
        providerId: 'custom',
        baseUrl: 'https://api.example.com/v1',
        model: 'gpt-4o-mini',
        apiKey: 'sk-test-secret-1234',
      },
      reasoningEffort: '',
    },
    codexAuthMethod: 'account',
  });

  const { DESKTOP_PARTS, readWarmSession, setUiLanguage } = uiBundle.exports;
  setUiLanguage('zh');
  const warmKey = 'desktop-model-setup-sync';

  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    await withBrowserGlobals(async () => {
      const core = makeConnectionCore(call);
      const harness = mountConnectionAndSetup(uiBundle, { core, warmKey });
      try {
        await waitSettled(harness.mounted.flush);

        assert.deepEqual(harness.connection.binding.modelVia, { kind: 'api', name: 'api.example.com', billing: 'per-use' });
        assert.match(DESKTOP_PARTS.modelCostNote(harness.connection.binding), /按用量计费/);

        // 1. Switch OpenAI API -> Codex CLI via DesktopModelSetup (saveCli -> onSaveApplied -> refreshBinding)
        const codexToggle = harness.mounted.find(
          (node) => node.type === 'button' && uiBundle.textOf(node).includes('Codex CLI'),
        );
        assert.ok(codexToggle, 'expected Codex CLI provider button');
        await harness.mounted.act(() => click(codexToggle));
        await harness.mounted.flush(4);

        const enableCodexBtn = harness.mounted.find(
          (node) => node.type === 'button' && uiBundle.textOf(node).includes('一键启用本机 codex'),
        );
        assert.ok(enableCodexBtn, 'expected activate codex button');
        await harness.mounted.act(() => click(enableCodexBtn));
        await waitSettled(harness.mounted.flush);

        assert.deepEqual(
          harness.connection.binding.modelVia,
          { kind: 'cli', name: 'Codex CLI', billing: 'account' },
          'switching API -> CLI must refresh binding.modelVia to account billing',
        );
        assert.deepEqual(
          readWarmSession(warmKey)?.binding?.modelVia,
          { kind: 'cli', name: 'Codex CLI', billing: 'account' },
          'warm binding cache must update after saveCli',
        );
        assert.match(
          DESKTOP_PARTS.modelCostNote(harness.connection.binding),
          /登录账号的额度/,
          'topbar modelCostNote must immediately reflect CLI account billing',
        );

        // 2. Switch CLI -> OpenAI via DesktopModelSetup endpoint form (saveOpenAiEndpoint -> onSaveApplied -> refreshBinding)
        const endpointForm = harness.mounted.find(
          (node) => node.type === 'form' && node.props?.className === 'desktop-model__endpoint',
        );
        assert.ok(endpointForm, 'expected OpenAI endpoint form');
        await harness.mounted.act(() => endpointForm.props.onSubmit(syntheticEvent({})));
        await waitSettled(harness.mounted.flush);

        assert.deepEqual(
          harness.connection.binding.modelVia,
          { kind: 'api', name: 'api.example.com', billing: 'per-use' },
          'switching CLI -> API via saveOpenAiEndpoint must refresh binding.modelVia to per-use',
        );
        assert.deepEqual(
          readWarmSession(warmKey)?.binding?.modelVia,
          { kind: 'api', name: 'api.example.com', billing: 'per-use' },
        );
        assert.match(
          DESKTOP_PARTS.modelCostNote(harness.connection.binding),
          /按用量计费/,
          'topbar modelCostNote must immediately reflect API per-use billing',
        );

        // 3. Save new OpenAI key + reasoningEffort via SecretKeyForm (saveOpenAi -> onSaveApplied -> refreshBinding)
        const effortControl = harness.mounted.find(
          (node) => typeof node.props?.onChange === 'function'
            && Array.isArray(node.props?.options)
            && node.props.options.some((opt) => opt.value === 'high')
            && node.props.options.some((opt) => opt.label === '模型默认'),
        );
        assert.ok(effortControl, 'expected OpenAI reasoningEffort select');
        await harness.mounted.act(() => effortControl.props.onChange('high'));
        await harness.mounted.flush(4);
        const keyForm = harness.mounted.find(
          (node) => node.props?.name === 'desktop-openai-key' && typeof node.props?.onSave === 'function',
        );
        assert.ok(keyForm, 'expected SecretKeyForm');
        await harness.mounted.act(() => keyForm.props.onSave('sk-updated-secret-9999'));
        await waitSettled(harness.mounted.flush);

        assert.equal(
          harness.connection.binding.reasoningEffort,
          'high',
          'saveOpenAi must refresh connection.binding.reasoningEffort',
        );
        assert.equal(readWarmSession(warmKey)?.binding?.reasoningEffort, 'high');
      } finally {
        harness.mounted.unmount();
      }

      // 4. recoverConfig from a corrupt desktop.json via DesktopModelSetup refreshes binding (clears configProblem & syncs modelVia)
      const recoverWork = await mkdtemp(join(tmpdir(), 'studyhub-binding-recover-'));
      t.after(() => rm(recoverWork, { recursive: true, force: true }));
      const recoverStore = createConfigStore({
        env: { ...process.env, DSH_HOME: join(recoverWork, 'dsh-home') },
        home: join(recoverWork, 'home'),
        documentsDir: join(recoverWork, 'Documents'),
      });
      await mkdir(join(recoverWork, 'dsh-home', 'study'), { recursive: true });
      await writeFile(recoverStore.configPath, '{broken json', 'utf8');
      const recoverDiscovery = createProviderDiscovery({
        listCandidates: async () => [],
        probeVersion: async () => ({ ok: false, reasonCode: 'not-installed' }),
        ttlMs: 60_000,
      });
      const recoverHost = await createDesktopHost({
        configStore: recoverStore,
        providerDiscovery: recoverDiscovery,
        openaiComplete: () => undefined,
        agyComplete: () => undefined,
        codexComplete: () => undefined,
        jobExecutor: createInProcessJobExecutor(),
        openExternal: async () => ({ ok: true }),
        ensureDir: (dirPath) => mkdir(dirPath, { recursive: true }),
        injectedComplete: async () => 'OK',
      });
      t.after(() => recoverHost.dispose());

      const { call: recoverCall, waitSettled: waitRecoverSettled } = createCallTracker(recoverHost);
      const recoverCore = makeConnectionCore(recoverCall);
      const recoverWarmKey = 'desktop-recover-sync';
      const recoverHarness = mountConnectionAndSetup(uiBundle, { core: recoverCore, warmKey: recoverWarmKey });
      try {
        await waitRecoverSettled(recoverHarness.mounted.flush);
        assert.equal(recoverHarness.connection.binding.configProblem?.code, 'config-corrupt');

        const recoverBtn = recoverHarness.mounted.find(
          (node) => node.type === 'button' && uiBundle.textOf(node).includes('备份并重置配置'),
        );
        assert.ok(recoverBtn, 'expected recover config button on corrupt banner');
        await recoverHarness.mounted.act(() => click(recoverBtn));
        await waitRecoverSettled(recoverHarness.mounted.flush);

        assert.equal(
          recoverHarness.connection.binding.configProblem,
          null,
          'recoverConfig must refresh binding and clear configProblem',
        );
        assert.equal(readWarmSession(recoverWarmKey)?.binding?.configProblem, null);
      } finally {
        recoverHarness.mounted.unmount();
      }
    });
  } finally {
    t.mock.timers.reset();
  }
});

test('refreshBinding ignores stale out-of-order responses and isolates failures without breaking DesktopModelSetup onSaveApplied', async (t) => {
  const { useLibraryConnection } = uiBundle.exports.libraryConnection;
  const { createDesktopConfigActions, DesktopModelSetup, AppContext, readWarmSession } = uiBundle.exports;
  const warmKey = 'refresh-binding-race';
  const staleReply = deferred();
  const freshReply = deferred();
  let bindingCalls = 0;

  const initialBinding = { root: '/lib', rootSource: 'default', modelVia: { kind: 'api', name: 'OpenAI', billing: 'per-use' }, reasoningEffort: '' };
  const staleBinding = { root: '/lib', rootSource: 'default', modelVia: { kind: 'api', name: 'Old', billing: 'per-use' }, reasoningEffort: 'low' };
  const freshBinding = { root: '/lib', rootSource: 'default', modelVia: { kind: 'cli', name: 'Codex CLI', billing: 'account' }, reasoningEffort: 'high' };

  let failNextBindingGet = false;
  const call = async (action) => {
    if (action === 'binding.get') {
      bindingCalls += 1;
      if (bindingCalls === 1) return initialBinding;
      if (bindingCalls === 2) return staleReply.promise;
      if (bindingCalls === 3) return freshReply.promise;
      if (failNextBindingGet) throw new Error('transient binding.get failure');
      return freshBinding;
    }
    if (action === 'snapshot') return { fingerprint: 'f1', root: '/lib', decks: [], sources: [], jobs: [], settings: {} };
    return {};
  };

  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    await withBrowserGlobals(async () => {
      const core = makeConnectionCore(call);
      const hook = uiBundle.mountHook(useLibraryConnection, {
        core,
        libApi: { setGen: noop, setSettings: noop },
        resetLibraryState: noop,
        session: { patchRun: noop },
        host: { warmKey, defaultContentLanguage: '中文' },
        language: 'zh',
        warm: null,
      });
      try {
        await hook.flush(8);
        assert.deepEqual(hook.current.binding.modelVia, initialBinding.modelVia);

        // Fire two overlapping refreshBinding calls; 2nd resolves first, 1st resolves later.
        const first = hook.current.refreshBinding();
        const second = hook.current.refreshBinding();
        freshReply.resolve(freshBinding);
        await hook.act(() => second);
        await hook.flush(4);
        assert.deepEqual(hook.current.binding.modelVia, freshBinding.modelVia);

        staleReply.resolve(staleBinding);
        await hook.act(() => first);
        await hook.flush(4);
        assert.deepEqual(
          hook.current.binding.modelVia,
          freshBinding.modelVia,
          'stale earlier refreshBinding must not overwrite newer binding',
        );
        assert.deepEqual(readWarmSession(warmKey)?.binding?.modelVia, freshBinding.modelVia);

        // Rejected binding.get inside refreshBinding must resolve safely and keep current binding intact.
        failNextBindingGet = true;
        const failed = await hook.act(() => hook.current.refreshBinding());
        await hook.flush(4);
        assert.equal(failed, null);
        assert.deepEqual(hook.current.binding.modelVia, freshBinding.modelVia);
      } finally {
        staleReply.resolve(staleBinding);
        freshReply.resolve(freshBinding);
        hook.unmount();
      }

      // DesktopModelSetup onSaveApplied must not break when connection.refreshBinding rejects or throws.
      let snapshotRefreshes = 0;
      let bindingRefreshAttempts = 0;
      const setupCall = async (action) => {
        if (action === 'desktop.config.get') {
          return {
            mode: 'openai',
            openai: { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', hasKey: true, keyLast4: '1234' },
            agy: { executablePath: '', model: '', effort: '' },
            codex: { executablePath: '', model: '', effort: '' },
            reasoningEffort: '',
            providers: [{ id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', models: [] }],
            providersState: 'fresh',
            effective: { ready: true, label: 'OpenAI · gpt-4o-mini', reason: 'ok' },
          };
        }
        if (action === 'desktop.config.save') {
          return {
            mode: 'codex',
            openai: { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', hasKey: true, keyLast4: '1234' },
            agy: { executablePath: '', model: '', effort: '' },
            codex: { executablePath: '', model: '', effort: '' },
            reasoningEffort: '',
            providers: [{ id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', models: [] }],
            providersState: 'fresh',
            effective: { ready: true, label: 'Codex CLI · 默认模型', reason: 'ok' },
          };
        }
        return {};
      };
      const h = uiBundle.React.createElement;
      const mounted = uiBundle.mount(() => h(
        AppContext.Provider,
        {
          value: {
            core: { call: setupCall, refresh: async () => { snapshotRefreshes += 1; } },
            connection: {
              refreshBinding: async () => {
                bindingRefreshAttempts += 1;
                throw new Error('simulated refreshBinding failure');
              },
            },
          },
        },
        h(DesktopModelSetup, {}),
      ));
      try {
        await mounted.flush(8);
        const enableCodexBtn = mounted.find(
          (node) => node.type === 'button' && uiBundle.textOf(node).includes('一键启用本机 codex'),
        );
        assert.ok(enableCodexBtn, 'expected codex activate button');
        await mounted.act(() => click(enableCodexBtn));
        await mounted.flush(8);
        assert.equal(bindingRefreshAttempts, 1, 'onSaveApplied must invoke connection.refreshBinding');
        assert.equal(snapshotRefreshes, 1, 'refreshBinding rejection must not prevent core.refresh');
      } finally {
        mounted.unmount();
      }

      // Direct createDesktopConfigActions fallback also invokes refreshBinding safely when onSaveApplied is omitted.
      let directBindingCalls = 0;
      const directActions = createDesktopConfigActions({
        call: setupCall,
        refresh: async () => {},
        refreshBinding: () => { directBindingCalls += 1; throw new Error('sync boom'); },
        setConfig: noop,
        setError: noop,
        setWorking: noop,
      });
      const result = await directActions.saveCli('codex', { executablePath: '', model: '', effort: '' });
      assert.equal(result?.mode, 'codex');
      assert.equal(directBindingCalls, 1);
    });
  } finally {
    t.mock.timers.reset();
    uiBundle.exports.resetWarmSessions();
  }
});
