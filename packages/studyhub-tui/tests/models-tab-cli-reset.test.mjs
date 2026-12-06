// Regression tests for Issue #2291:
// TUI ModelsTab must let users reset saved CLI (agy / codex) effort & model back to
// CLI default ('') instead of snapping back to the previously saved config values,
// matching Desktop DesktopCliCard + cli-draft.js persistence parity.
// Run: node --test packages/studyhub-tui/tests/models-tab-cli-reset.test.mjs
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';
import {
  createTempTracker,
  createVirtualTty,
  disposeTerminalPool,
  sanitizedTestEnv,
} from './helpers/virtual-tty.mjs';

const unregisterTsx = register();
const PREV_DSH_HOME = process.env.DSH_HOME;
const temps = createTempTracker('studyhub-tui-cli-reset-2291-');

const [
  { SettingsView },
  { ModelsTab },
  {
    buildCliConfigPatch,
    buildCliModelOptions,
    cycleOption,
    extractSyncedConfig,
    reconcileConfigDraftSync,
  },
  { AGY_EFFORTS, CODEX_EFFORTS },
  { cliDraftState },
  { createTuiHost },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { ShellActionsContext },
] = await Promise.all([
  import('../src/views/settings/SettingsView.tsx'),
  import('../src/views/settings/ModelsTab.tsx'),
  import('../src/views/settings/models-tab-draft.ts'),
  import('../src/views/settings/types.ts'),
  import('../../../ui/desktop/cli-draft.js'),
  import('../src/host/index.ts'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
  import('../src/shell/actions.ts'),
]);

function resetStore({ language = 'zh', asciiMode = false, desktopConfig = null, binding = null } = {}) {
  useTuiStore.setState({
    page: 'settings',
    navContext: {},
    history: [],
    snapshot: { revision: 1, experimental: false, sample: { loaded: false } },
    binding,
    desktopConfig,
    loading: false,
    refreshing: false,
    lastError: null,
    toasts: [],
    footerHints: [],
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    inboxOpen: false,
    voicePackOpen: false,
    showLaunchpad: false,
    inputCaptured: false,
    activeRunId: null,
    preferences: {
      ...DEFAULT_PREFERENCES,
      recentCommands: [...DEFAULT_PREFERENCES.recentCommands],
      language,
      asciiMode,
    },
  });
}

function Harness({ cols, rows, children }) {
  useKeyDispatcherBridge();
  return React.createElement(
    ShellActionsContext.Provider,
    { value: { refresh: async () => {} } },
    React.createElement(Box, { width: cols, height: rows }, children),
  );
}

async function pressKey(tty, key) {
  tty.send(key);
  await tty.flush();
}

function mountInTty(t, element, { cols = 104, rows = 28 } = {}) {
  const tty = createVirtualTty(cols, rows);
  const instance = render(
    React.createElement(Harness, { cols, rows }, element),
    {
      stdin: tty.stdin,
      stdout: tty.stdout,
      stderr: tty.stderr,
      interactive: true,
      exitOnCtrlC: false,
      patchConsole: false,
    },
  );
  t.after(() => {
    instance.unmount();
    tty.dispose();
  });
  return { tty, instance };
}

function makeFakeDiscovery({ agyPath = '/fake/bin/agy', codexPath = '/fake/bin/codex' } = {}) {
  const providers = [
    {
      id: 'agy',
      name: 'Antigravity CLI',
      supported: true,
      status: 'ready',
      executablePath: agyPath,
      version: '1.2.0',
      reasonCode: 'ready',
      reason: 'Ready',
      models: [
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
        { id: 'claude-sonnet-4', name: 'Claude Sonnet 4' },
      ],
    },
    {
      id: 'codex',
      name: 'Codex CLI',
      supported: true,
      status: 'ready',
      executablePath: codexPath,
      version: '0.9.0',
      reasonCode: 'ready',
      reason: 'Ready',
      authMethod: 'account',
      models: [
        { id: 'o3', name: 'o3' },
        { id: 'gpt-5', name: 'gpt-5' },
      ],
    },
  ];
  return {
    async scan() { return providers; },
    getCached: () => providers,
    getCacheState: () => ({ providers, hasScanned: true, fresh: true, state: 'fresh' }),
    findReadyPath: () => agyPath,
    findReadyAgyPath: () => agyPath,
    findReadyCodexPath: () => codexPath,
  };
}

async function createRealCliHost(t, initialConfig, discovery = makeFakeDiscovery()) {
  const base = await temps.make('host');
  const dshHome = join(base, 'dsh-home');
  const libRoot = join(base, 'library');
  await mkdir(join(dshHome, 'study'), { recursive: true });
  await mkdir(libRoot, { recursive: true });
  const configPath = join(dshHome, 'study', 'desktop.json');
  await writeFile(configPath, JSON.stringify({ ...initialConfig, libraryRoot: libRoot }, null, 2), 'utf8');

  const runnerCalls = [];
  const host = await createTuiHost({
    env: sanitizedTestEnv({ DSH_HOME: dshHome }),
    home: base,
    libraryRoot: libRoot,
    skipAutoProbe: true,
    providerDiscovery: discovery,
    runner: {
      async run(req) {
        runnerCalls.push(req);
        return { ok: true, code: 0, stdout: 'OK', stderr: '', durationMs: 5 };
      },
    },
  });
  t.after(async () => {
    await host.dispose();
  });
  return { host, configPath, runnerCalls };
}

after(async () => {
  resetStore();
  disposeTerminalPool();
  unregisterTsx?.();
  if (PREV_DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = PREV_DSH_HOME;
  await temps.cleanup();
});

describe('Issue #2291: TUI ModelsTab CLI effort & model reset parity', () => {
  test('1) agy CLI: cycles effort back to auto ("") and resets model to CLI default ("") into real desktop.json', async (t) => {
    const { host, configPath } = await createRealCliHost(t, {
      mode: 'agy',
      agy: { executablePath: '/fake/bin/agy', model: 'gemini-2.5-pro', effort: 'high' },
      codex: { executablePath: '/fake/bin/codex', model: '', effort: '' },
    });

    const testDrafts = [];
    const wrappedHost = {
      ...host,
      getConfig: () => host.getConfig(),
      call: async (action, args) => {
        if (action === 'desktop.config.test') {
          testDrafts.push(args);
          return { ok: true, value: { ok: true, message: 'OK', latencyMs: 5 } };
        }
        return host.call(action, args);
      },
    };

    resetStore({ language: 'zh', asciiMode: false });
    const { tty } = mountInTty(
      t,
      React.createElement(SettingsView, { host: wrappedHost, width: 104, height: 28, isActive: true }),
      { cols: 104, rows: 28 },
    );

    // Wait for initial async config hydration in SettingsView
    await tty.waitFor((s) => s.includes('agy CLI') && s.includes('Gemini 2.5 Pro'), {
      label: 'SettingsView hydrated agy route',
    });

    // Enter agy detail pane
    tty.send('\x1b[C');
    await tty.waitFor((s) => s.includes('思考强度 [e]:'), {
      label: 'agy detail pane active',
    });

    // Saved effort is 'high': press 'e' 3 times -> xhigh -> max -> '' (auto)
    await pressKey(tty, 'e');
    await pressKey(tty, 'e');
    await pressKey(tty, 'e');

    // Verify effort stayed '' (did NOT snap back to 'high') via Test Connection ('t')
    await pressKey(tty, 't');
    await tty.waitFor(() => testDrafts.length >= 1, { label: 'agy test connection dispatched' });
    assert.equal(testDrafts[0]?.mode, 'agy');
    assert.equal(testDrafts[0]?.agy?.effort, '', 'agy effort must stay "" (auto) instead of snapping back to high');

    // Move cursor up from gemini-2.5-pro to "使用 CLI 默认模型" (requires CLI default option in list)
    assert.ok(tty.readScreen().includes('使用 CLI 默认模型'), 'agy model list must offer CLI default model option');
    await pressKey(tty, '\x1b[A');

    // Wait for first test to finish rendering its result badge, then test again with model ''
    await tty.waitFor((s) => s.includes('OK'), { label: 'first agy test finished' });
    await pressKey(tty, 't');
    await tty.waitFor(() => testDrafts.length >= 2, { label: 'second agy test dispatched' });
    assert.equal(testDrafts[1]?.agy?.model, '', 'agy test draft model must stay "" instead of falling back to saved model');
    assert.equal(testDrafts[1]?.agy?.effort, '', 'agy effort must remain ""');

    // Press 'a' to Activate & Save into real desktop.json
    await pressKey(tty, 'a');
    await tty.waitFor(
      () => useTuiStore.getState().toasts.some((toast) => toast.tone === 'success' && toast.text.includes('default')),
      { label: 'agy activate & save succeeded with default model' },
    );

    const persisted = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(persisted.mode, 'agy');
    assert.equal(persisted.agy.model, '', 'desktop.json must persist agy.model === ""');
    assert.equal(persisted.agy.effort, '', 'desktop.json must persist agy.effort === ""');

    const refreshed = host.getConfig();
    assert.equal(refreshed?.agy?.model, '');
    assert.equal(refreshed?.agy?.effort, '');
    assert.match(refreshed?.effective?.label || '', /默认模型/);
  });

  test('2) codex CLI: cycles effort back to auto ("") and clears model via [m] to "" without falling back to provider.models[0]', async (t) => {
    const { host, configPath } = await createRealCliHost(t, {
      mode: 'codex',
      agy: { executablePath: '/fake/bin/agy', model: '', effort: '' },
      codex: { executablePath: '/fake/bin/codex', model: 'gpt-5', effort: 'high' },
    });

    const testDrafts = [];
    const wrappedHost = {
      ...host,
      getConfig: () => host.getConfig(),
      call: async (action, args) => {
        if (action === 'desktop.config.test') {
          testDrafts.push(args);
          return { ok: true, value: { ok: true, message: 'OK', latencyMs: 4 } };
        }
        return host.call(action, args);
      },
    };

    resetStore({ language: 'en', asciiMode: true });
    const { tty } = mountInTty(
      t,
      React.createElement(SettingsView, { host: wrappedHost, width: 80, height: 24, isActive: true }),
      { cols: 80, rows: 24 },
    );

    const screen = await tty.waitFor((s) => s.includes('codex CLI') && s.includes('gpt-5'), {
      label: 'SettingsView hydrated codex route in 80x24 en ascii mode',
    });
    tty.assertHealthyScreen(screen, 80, 24, 'codex 80x24 en ascii');

    // Enter codex detail pane
    await pressKey(tty, '\x1b[C');
    await tty.waitFor((s) => s.includes('Effort [e]:'), { label: 'codex detail pane active' });

    // Saved codex effort is 'high': press 'e' twice -> xhigh -> '' (auto)
    await pressKey(tty, 'e');
    await pressKey(tty, 'e');

    // Open manual model editor with 'm', clear 'gpt-5' via Ctrl+U, submit ''
    await pressKey(tty, 'm');
    await tty.waitFor((s) => s.includes('Model >'), { label: 'codex manual model editor opened' });
    await pressKey(tty, '\x15'); // Ctrl+U clears input
    await pressKey(tty, '\r');
    await tty.waitFor((s) => !s.includes('Model >'), { label: 'codex manual model editor closed' });

    // Verify Test Connection ('t') receives model: '' and effort: '' (not stale 'gpt-5'/'high')
    await pressKey(tty, 't');
    await tty.waitFor(() => testDrafts.length >= 1, { label: 'codex test connection dispatched' });
    assert.equal(testDrafts[0]?.mode, 'codex');
    assert.equal(testDrafts[0]?.codex?.effort, '', 'codex effort must stay "" (auto) instead of snapping back to high');
    assert.equal(testDrafts[0]?.codex?.model, '', 'codex model must stay "" after clearing via [m]');

    // Activate & Save ('a'): must persist model: '' (NOT codexProvider.models[0].id = 'o3') and effort: ''
    await pressKey(tty, 'a');
    await tty.waitFor(
      () => useTuiStore.getState().toasts.some((toast) => toast.tone === 'success' && toast.text.includes('default')),
      { label: 'codex activate & save succeeded with default model' },
    );

    const persisted = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(persisted.mode, 'codex');
    assert.equal(persisted.codex.model, '', 'desktop.json must persist codex.model === "" (never models[0])');
    assert.equal(persisted.codex.effort, '', 'desktop.json must persist codex.effort === ""');
  });

  test('3) ModelsTab hydrates async config (null -> loaded), preserves local empty draft across unchanged refreshes, and resets on external recovery', async (t) => {
    const testDrafts = [];
    const stubHost = {
      getConfig: () => null,
      call: async (action, args) => {
        if (action === 'desktop.config.test') {
          testDrafts.push(args);
          return { ok: true, value: { ok: true, message: `OK-${testDrafts.length}`, latencyMs: testDrafts.length } };
        }
        return { ok: true, value: {} };
      },
    };
    const providers = makeFakeDiscovery().getCached().map((p) => ({
      ...p,
      ready: p.status === 'ready',
      unauthenticated: false,
    }));

    resetStore({ language: 'en', asciiMode: true });
    const renderProps = (config) => ({
      host: stubHost,
      config,
      width: 100,
      height: 26,
      isActive: true,
      onRefreshConfig: async () => {},
    });

    const { tty, instance } = mountInTty(
      t,
      React.createElement(ModelsTab, renderProps(null)),
      { cols: 100, rows: 26 },
    );

    await tty.waitFor((s) => s.includes('Routes & Presets'), { label: 'ModelsTab mounted with config=null' });

    // Async config hydration (null -> loaded)
    const loadedConfig = {
      mode: 'agy',
      agy: { executablePath: '/fake/bin/agy', model: 'gemini-2.5-pro', effort: 'xhigh' },
      codex: { executablePath: '/fake/bin/codex', model: 'gpt-5', effort: 'high' },
      openai: { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'custom-m1', hasKey: true, keyLast4: '1234' },
      reasoningEffort: 'high',
      providers,
      effective: { ready: true, label: 'Antigravity CLI · gemini-2.5-pro', reason: 'ok' },
    };
    instance.rerender(
      React.createElement(Harness, { cols: 100, rows: 26 }, React.createElement(ModelsTab, renderProps(loadedConfig))),
    );
    await tty.waitFor((s) => s.includes('Gemini 2.5 Pro'), { label: 'ModelsTab hydrated async config' });

    // Enter agy detail pane and verify hydrated draft via 't'
    await pressKey(tty, '\x1b[C');
    await tty.waitFor((s) => s.includes('Effort [e]:'), { label: 'entered agy detail pane' });
    await pressKey(tty, 't');
    await tty.waitFor((s) => s.includes('OK-1'), { label: 'initial hydrated test completed' });
    assert.equal(testDrafts[0]?.agy?.model, 'gemini-2.5-pro');
    assert.equal(testDrafts[0]?.agy?.effort, 'xhigh');

    // Cycle agy effort from xhigh -> max -> '' (auto)
    await pressKey(tty, 'e');
    await pressKey(tty, 'e');

    // Simulate a non-changing config refresh (new object reference, same saved agy.effort: 'xhigh')
    instance.rerender(
      React.createElement(
        Harness,
        { cols: 100, rows: 26 },
        React.createElement(ModelsTab, renderProps({ ...loadedConfig, agy: { ...loadedConfig.agy } })),
      ),
    );
    await tty.flush();
    await pressKey(tty, 't');
    await tty.waitFor((s) => s.includes('OK-2'), { label: 'post-refresh test completed' });
    assert.equal(testDrafts[1]?.agy?.effort, '', 'unchanged config refresh must NOT clobber local auto ("") effort draft');

    // Move local agyEffort to a non-empty value ('low') so the recovery assertion below is strictly non-vacuous ('low' -> '')
    await pressKey(tty, 'e');
    await pressKey(tty, 't');
    await tty.waitFor((s) => s.includes('OK-3'), { label: 'pre-recovery non-empty effort test completed' });
    assert.equal(testDrafts[2]?.agy?.effort, 'low', 'cycling once past "" must reach "low"');

    // Simulate external config recovery (desktop.config.recover resets config fields to clean defaults)
    const recoveredConfig = {
      mode: 'openai',
      agy: { executablePath: '', model: '', effort: '' },
      codex: { executablePath: '', model: '', effort: '' },
      openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
      reasoningEffort: '',
      providers,
      effective: { ready: false, label: '', reason: 'no-route' },
    };
    instance.rerender(
      React.createElement(Harness, { cols: 100, rows: 26 }, React.createElement(ModelsTab, renderProps(recoveredConfig))),
    );
    await tty.flush();
    await pressKey(tty, 't');
    await tty.waitFor((s) => s.includes('OK-4'), { label: 'post-recovery test completed' });
    assert.equal(testDrafts[3]?.agy?.model, '', 'external config recovery must reset agy model draft to ""');
    assert.equal(testDrafts[3]?.agy?.effort, '', 'external config recovery must reset agy effort draft from "low" to ""');
  });

  test('4) Desktop cli-draft parity & pure draft reconciliation edge cases', () => {
    const agyProvider = {
      id: 'agy',
      name: 'Antigravity CLI',
      ready: true,
      executablePath: '/fake/bin/agy',
      models: [
        { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
        { id: 'claude-sonnet-4', name: 'Claude Sonnet 4' },
      ],
    };
    const codexProvider = {
      id: 'codex',
      name: 'Codex CLI',
      ready: true,
      executablePath: '/fake/bin/codex',
      models: [{ id: 'o3', name: 'o3' }],
    };
    const savedConfig = {
      mode: 'agy',
      agy: { executablePath: '/fake/bin/agy', model: 'gemini-2.5-pro', effort: 'high' },
      codex: { executablePath: '/fake/bin/codex', model: 'gpt-5', effort: 'xhigh' },
      openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', hasKey: true, keyLast4: '1111' },
      reasoningEffort: 'medium',
      providers: [agyProvider, codexProvider],
    };

    // Exact parity between Desktop cliDraftState and TUI buildCliConfigPatch when resetting to ''
    const desktopAgy = cliDraftState(agyProvider, savedConfig.agy, { model: '  ', effort: '', prewarm: 'after-use' });
    const tuiAgy = buildCliConfigPatch('agy', { model: '  ', effort: '' }, agyProvider, savedConfig);
    assert.equal(desktopAgy.dirty, true);
    assert.deepEqual(tuiAgy, {
      mode: 'agy',
      agy: {
        executablePath: desktopAgy.payload.executablePath,
        model: desktopAgy.payload.model,
        effort: desktopAgy.payload.effort,
      },
    });
    assert.equal(tuiAgy.agy.model, '');
    assert.equal(tuiAgy.agy.effort, '');

    const desktopCodex = cliDraftState(codexProvider, savedConfig.codex, { model: '', effort: '' });
    const tuiCodex = buildCliConfigPatch('codex', { model: '', effort: '' }, codexProvider, savedConfig);
    assert.equal(desktopCodex.dirty, true);
    assert.deepEqual(tuiCodex, {
      mode: 'codex',
      codex: {
        executablePath: desktopCodex.payload.executablePath,
        model: desktopCodex.payload.model,
        effort: desktopCodex.payload.effort,
      },
    });

    // CLI model options match Desktop DesktopCliCard and keep unlisted saved models visible while navigating
    const agyOpts = buildCliModelOptions(agyProvider, 'custom-preview', 'en');
    assert.deepEqual(agyOpts.map((o) => o.value), ['', 'gemini-2.5-pro', 'claude-sonnet-4', 'custom-preview']);
    assert.equal(agyOpts[0].label, 'Use CLI default model');
    assert.deepEqual(buildCliModelOptions({ id: 'codex', ready: true, models: [] }, '', 'zh', ''), []);
    assert.deepEqual(
      buildCliModelOptions({ id: 'codex', ready: true, models: [] }, '', 'zh', 'gpt-5-codex').map((o) => o.value),
      ['', 'gpt-5-codex'],
    );
    assert.deepEqual(
      buildCliModelOptions(codexProvider, 'o3', 'en', 'gpt-5-codex').map((o) => o.value),
      ['', 'o3', 'gpt-5-codex'],
    );

    // Full effort cycle reaches every tier including '' -> low -> medium -> high -> xhigh -> max -> ''
    let eff = 'high';
    const visitedAgy = [];
    for (let i = 0; i < AGY_EFFORTS.length; i += 1) {
      eff = cycleOption(eff, AGY_EFFORTS);
      visitedAgy.push(eff);
    }
    assert.deepEqual(visitedAgy, ['xhigh', 'max', '', 'low', 'medium', 'high']);

    let cEff = 'high';
    const visitedCodex = [];
    for (let i = 0; i < CODEX_EFFORTS.length; i += 1) {
      cEff = cycleOption(cEff, CODEX_EFFORTS);
      visitedCodex.push(cEff);
    }
    assert.deepEqual(visitedCodex, ['xhigh', '', 'low', 'medium', 'high']);

    // Reconcile emits only changed fields; unchanged clone emits empty patch
    const initial = reconcileConfigDraftSync(null, savedConfig);
    assert.equal(initial.isInitialHydration, true);
    assert.equal(initial.agyEffort, 'high');
    assert.equal(initial.codexModel, 'gpt-5');

    const unchanged = reconcileConfigDraftSync(extractSyncedConfig(savedConfig), {
      ...savedConfig,
      agy: { ...savedConfig.agy },
      codex: { ...savedConfig.codex },
      openai: { ...savedConfig.openai },
    });
    assert.equal(unchanged.isInitialHydration, false);
    assert.equal(unchanged.agyModel, undefined);
    assert.equal(unchanged.agyEffort, undefined);
    assert.equal(unchanged.codexModel, undefined);
    assert.equal(unchanged.codexEffort, undefined);
    assert.equal(unchanged.openaiBaseUrl, undefined);
    assert.equal(unchanged.openaiModel, undefined);
    assert.equal(unchanged.openaiEffort, undefined);

    // Recovery transition (config-corrupt -> null) forces full draft resync even when fallback fields were already ''
    const corruptFallback = {
      mode: 'openai',
      configProblem: { code: 'config-corrupt', path: '/tmp/desktop.json', reason: 'Unexpected token' },
      agy: { executablePath: '', model: '', effort: '' },
      codex: { executablePath: '', model: '', effort: '' },
      openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
      reasoningEffort: '',
      providers: [],
    };
    const recoveredClean = { ...corruptFallback, configProblem: null };
    const envDetection = { presetId: 'deepseek', baseUrl: 'https://env.deepseek.test/v1', model: 'deepseek-reasoner', envKey: 'DEEPSEEK_API_KEY', keyLast4: '4321' };
    const recPatch = reconcileConfigDraftSync(extractSyncedConfig(corruptFallback), recoveredClean, envDetection);
    assert.equal(recPatch.isRecovered, true);
    assert.equal(recPatch.agyModel, '');
    assert.equal(recPatch.agyEffort, '');
    assert.equal(recPatch.codexModel, '');
    assert.equal(recPatch.codexEffort, '');
    assert.equal(recPatch.openaiEffort, '');
    assert.equal(recPatch.openaiModel, 'deepseek-reasoner');
  });

  test('5) empty provider.models keeps saved model navigable on ↑/↓ and Enter-savable, and config-corrupt recovery resets dirty drafts', async (t) => {
    // 5a) provider.models = [] with saved agy.model = 'gemini-2.5-pro':
    //     moving ↑ to CLI default must NOT collapse SelectList to emptyText, ↓ returns to saved model, and ↑ + Enter saves ''.
    const emptyModelsDiscovery = {
      ...makeFakeDiscovery(),
      async scan() {
        return makeFakeDiscovery().getCached().map((p) => ({ ...p, models: [] }));
      },
      getCached: () => makeFakeDiscovery().getCached().map((p) => ({ ...p, models: [] })),
      getCacheState: () => ({
        providers: makeFakeDiscovery().getCached().map((p) => ({ ...p, models: [] })),
        hasScanned: true,
        fresh: true,
        state: 'fresh',
      }),
    };
    const { host, configPath } = await createRealCliHost(
      t,
      {
        mode: 'agy',
        agy: { executablePath: '/fake/bin/agy', model: 'gemini-2.5-pro', effort: '' },
        codex: { executablePath: '/fake/bin/codex', model: '', effort: '' },
      },
      emptyModelsDiscovery,
    );

    resetStore({ language: 'zh', asciiMode: false });
    const { tty: emptyTty } = mountInTty(
      t,
      React.createElement(SettingsView, { host, width: 104, height: 28, isActive: true }),
      { cols: 104, rows: 28 },
    );

    await emptyTty.waitFor((s) => s.includes('使用 CLI 默认模型') && s.includes('gemini-2.5-pro'), {
      label: 'agy list with empty provider.models shows default + saved model',
    });

    await pressKey(emptyTty, '\x1b[C');
    await emptyTty.waitFor((s) => s.includes('思考强度 [e]:'), { label: 'entered agy detail pane (empty models)' });

    // Move ↑ onto "使用 CLI 默认模型" ('') — list must NOT collapse and saved model must stay visible
    await pressKey(emptyTty, '\x1b[A');
    const afterUp = await emptyTty.waitFor((s) => /❯\s+使用 CLI 默认模型/.test(s), {
      label: 'cursor moved onto CLI default without collapsing SelectList',
    });
    assert.ok(afterUp.includes('gemini-2.5-pro'), 'saved model row must stay visible while uncommitted draft is ""');

    // Move ↓ back to saved model, then ↑ back to default and press Enter to save ''
    await pressKey(emptyTty, '\x1b[B');
    await emptyTty.waitFor((s) => /❯\s+gemini-2\.5-pro/.test(s), {
      label: 'cursor returned to saved model row on ↓',
    });
    await pressKey(emptyTty, '\x1b[A');
    await emptyTty.waitFor((s) => /❯\s+使用 CLI 默认模型/.test(s), {
      label: 'cursor moved back onto CLI default before Enter save',
    });
    await pressKey(emptyTty, '\r');
    await emptyTty.waitFor(
      () => useTuiStore.getState().toasts.some((toast) => toast.tone === 'success' && toast.text.includes('default')),
      { label: 'Enter on CLI default option saved agy.model === ""' },
    );
    const persisted = JSON.parse(await readFile(configPath, 'utf8'));
    assert.equal(persisted.agy.model, '', 'Enter on CLI default with empty provider.models must persist agy.model === ""');

    // 5b) config-corrupt -> null recovery resets dirty local effort even when fallback saved effort was already ''
    const testDrafts = [];
    const stubHost = {
      getConfig: () => null,
      call: async (action, args) => {
        if (action === 'desktop.config.test') {
          testDrafts.push(args);
          return { ok: true, value: { ok: true, message: `REC-${testDrafts.length}`, latencyMs: testDrafts.length } };
        }
        return { ok: true, value: {} };
      },
    };
    const corruptConfig = {
      mode: 'agy',
      configProblem: { code: 'config-corrupt', path: '/tmp/desktop.json', reason: 'Unexpected token' },
      agy: { executablePath: '/fake/bin/agy', model: '', effort: '' },
      codex: { executablePath: '/fake/bin/codex', model: '', effort: '' },
      openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
      reasoningEffort: '',
      providers: makeFakeDiscovery().getCached().map((p) => ({ ...p, ready: true, unauthenticated: false })),
      effective: { ready: false, label: '', reason: 'config-corrupt' },
    };
    resetStore({ language: 'en', asciiMode: true });
    const makeProps = (cfg) => ({
      host: stubHost,
      config: cfg,
      width: 100,
      height: 26,
      isActive: true,
      onRefreshConfig: async () => {},
    });
    const { tty: recTty, instance: recInst } = mountInTty(
      t,
      React.createElement(ModelsTab, makeProps(corruptConfig)),
      { cols: 100, rows: 26 },
    );
    await recTty.waitFor((s) => s.includes('Routes & Presets'), { label: 'corrupt ModelsTab mounted' });
    await pressKey(recTty, '\x1b[C');
    await recTty.waitFor((s) => s.includes('Effort [e]:'), { label: 'entered agy detail pane (corrupt)' });

    // Dirty local effort to 'low' while config-corrupt is active
    await pressKey(recTty, 'e');
    await pressKey(recTty, 't');
    await recTty.waitFor((s) => s.includes('REC-1'), { label: 'corrupt dirty effort test completed' });
    assert.equal(testDrafts[0]?.agy?.effort, 'low', 'dirty draft effort must be "low" before recovery');

    // Deliver recovered snapshot (configProblem: null, agy.effort still '') -> dirty 'low' must reset to ''
    recInst.rerender(
      React.createElement(
        Harness,
        { cols: 100, rows: 26 },
        React.createElement(ModelsTab, makeProps({ ...corruptConfig, configProblem: null })),
      ),
    );
    await recTty.flush();
    await pressKey(recTty, 't');
    await recTty.waitFor((s) => s.includes('REC-2'), { label: 'post-corrupt-recovery test completed' });
    assert.equal(testDrafts[1]?.agy?.effort, '', 'config-corrupt -> null recovery must reset dirty local effort to ""');
  });
});
