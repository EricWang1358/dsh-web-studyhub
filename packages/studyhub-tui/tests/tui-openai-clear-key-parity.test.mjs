// Behavioral & Desktop-parity tests for Issue #2381:
// 1) TUI ModelsTab clears saved OpenAI API keys via [x] (with two-step staged->saved safety,
//    env-managed refusal, configProblem guard, and active agy/codex/openai mode preservation
//    verified through real applyConfigPatch).
// 2) TUI ModelsTab derives openai.providerId from the live Base URL on both save [s] and test [t].
// Run: node --test packages/studyhub-tui/tests/tui-openai-clear-key-parity.test.mjs
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';
import { applyConfigPatch, defaultDesktopConfig, redactDesktopConfig } from '../../studyhub-desktop/domain/config-policy.js';
import { createTempTracker, createVirtualTty, disposeTerminalPool } from './helpers/virtual-tty.mjs';

const unregisterTsx = register();
const temps = createTempTracker('studyhub-tui-openai-clear-2381-');

const [
  { ModelsTab },
  draftMod,
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { getHub, dispatchToHub },
  { ShellActionsContext },
] = await Promise.all([
  import('../src/views/settings/ModelsTab.tsx'),
  import('../src/views/settings/models-tab-draft.ts'),
  import('../src/state/store.ts'),
  import('../src/input/hooks.ts'),
  import('../src/input/dispatcher.ts'),
  import('../src/shell/actions.ts'),
]);

const CJK_RE = /[\u4e00-\u9fff]/;
const EMPTY_KEY = { upArrow: false, downArrow: false, leftArrow: false, rightArrow: false, pageDown: false, pageUp: false, home: false, end: false, return: false, escape: false, ctrl: false, shift: false, tab: false, backspace: false, delete: false, meta: false };

function resetStore({ language = 'zh', asciiMode = false, desktopConfig = null, binding = null } = {}) {
  useTuiStore.setState({
    page: 'settings', navContext: {}, history: [],
    snapshot: { revision: 1, experimental: false, sample: { loaded: false } },
    binding, desktopConfig, loading: false, refreshing: false, lastError: null,
    toasts: [], footerHints: [], commandPaletteOpen: false, helpOpen: false,
    coursePickerOpen: false, inboxOpen: false, voicePackOpen: false,
    showLaunchpad: false, inputCaptured: false, activeRunId: null,
    preferences: { ...DEFAULT_PREFERENCES, recentCommands: [...DEFAULT_PREFERENCES.recentCommands], language, asciiMode },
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

function makeProviders() {
  return [
    { id: 'agy', name: 'Antigravity CLI', ready: true, executablePath: '/fake/bin/agy', version: '1.2.0', reason: 'Ready', unauthenticated: false, models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }] },
    { id: 'codex', name: 'Codex CLI', ready: true, executablePath: '/fake/bin/codex', version: '0.9.0', reason: 'Ready', unauthenticated: false, models: [{ id: 'gpt-5', name: 'gpt-5' }] },
  ];
}

function toSnapshot(rawConfig, { keyFromEnv = false, envDetection = null, configProblem = null, providers = makeProviders() } = {}) {
  const redacted = redactDesktopConfig(rawConfig);
  return {
    ...redacted,
    libraryRoot: '/tmp/fake-studyhub',
    libraryPlaceConfirmed: true,
    configPath: '/tmp/.dsh/study/desktop.json',
    configProblem,
    providers,
    keyFromEnv,
    envDetection,
    effective: {
      ready: rawConfig.mode !== 'openai' || Boolean(rawConfig.openai.apiKey),
      label: rawConfig.mode === 'openai' ? `OpenAI · ${rawConfig.openai.model}` : `${rawConfig.mode} CLI`,
      reason: 'ok',
    },
  };
}

async function createStatefulModelsHarness(t, {
  initialConfig, language = 'en', asciiMode = true, cols = 96, rows = 24,
  keyFromEnv = false, envDetection = null, configProblem = null, onSave = null, onRefresh = null,
} = {}) {
  const dshHome = await temps.make('dsh-home');
  let rawConfig = applyConfigPatch(defaultDesktopConfig(), initialConfig).config;
  const savePatches = [];
  const testDrafts = [];
  const pendingPrefs = [];
  const snapshotOpts = { keyFromEnv, envDetection, configProblem };
  const makeSnap = () => toSnapshot(rawConfig, snapshotOpts);
  let currentSnap = makeSnap();

  resetStore({
    language, asciiMode, desktopConfig: currentSnap,
    binding: configProblem ? { root: '/tmp/fake-studyhub', configProblem } : null,
  });

  const applySave = (args) => {
    rawConfig = applyConfigPatch(rawConfig, args).config;
    currentSnap = makeSnap();
    return { ok: true, value: currentSnap };
  };

  const host = {
    dshHome,
    getConfig: () => currentSnap,
    call: async (action, args) => {
      if (action === 'desktop.config.save') {
        savePatches.push(args);
        if (onSave) return onSave(args, applySave);
        return applySave(args);
      }
      if (action === 'desktop.config.test') {
        testDrafts.push(args);
        return { ok: true, value: { ok: true, message: `TEST-OK-${testDrafts.length}`, latencyMs: 7 } };
      }
      return { ok: true, value: {} };
    },
  };

  let instanceRef = null;
  const buildElement = (snap) =>
    React.createElement(Harness, { cols, rows }, React.createElement(ModelsTab, {
      host, config: snap, width: cols, height: rows, isActive: true,
      onPreferencesSave: (p) => pendingPrefs.push(p),
      onRefreshConfig: async () => {
        if (onRefresh) await onRefresh();
        currentSnap = makeSnap();
        instanceRef?.rerender(buildElement(currentSnap));
      },
    }));

  const tty = createVirtualTty(cols, rows);
  const instance = render(buildElement(currentSnap), {
    stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stderr,
    interactive: true, exitOnCtrlC: false, patchConsole: false,
  });
  instanceRef = instance;
  t.after(async () => { await Promise.allSettled(pendingPrefs); instance.unmount(); tty.dispose(); });
  return { tty, savePatches, testDrafts, getRawConfig: () => rawConfig, getSnapshot: () => currentSnap, flushPrefs: () => Promise.allSettled(pendingPrefs) };
}

async function press(tty, key) {
  tty.send(key);
  await tty.flush();
}

async function typeText(tty, text) {
  for (const ch of text) {
    tty.send(ch);
  }
  await tty.flush();
}

after(async () => {
  resetStore();
  disposeTerminalPool();
  unregisterTsx?.();
  await temps.cleanup();
});

describe('Issue #2381: TUI ModelsTab OpenAI API key clear & Base URL providerId parity', () => {
  test('1) Pure helpers: resolveOpenAiProviderId, resolveOpenAiKeyClearAction, buildClearOpenAiKeyPatch, openAiKeyClearMessage & canClearKey', () => {
    const {
      resolveOpenAiProviderId,
      resolveOpenAiKeyClearAction,
      buildClearOpenAiKeyPatch,
      openAiKeyClearMessage,
      buildOpenAiFormModel,
      buildTestConnectionDraft,
    } = draftMod;

    assert.equal(typeof resolveOpenAiProviderId, 'function', 'resolveOpenAiProviderId must be exported');
    assert.equal(typeof resolveOpenAiKeyClearAction, 'function', 'resolveOpenAiKeyClearAction must be exported');
    assert.equal(typeof buildClearOpenAiKeyPatch, 'function', 'buildClearOpenAiKeyPatch must be exported');
    assert.equal(typeof openAiKeyClearMessage, 'function', 'openAiKeyClearMessage must be exported');

    // providerId derivation from live Base URL
    assert.equal(resolveOpenAiProviderId('https://api.deepseek.com/', 'custom'), 'deepseek');
    assert.equal(resolveOpenAiProviderId('https://proxy.example/v1', 'deepseek'), 'custom');
    assert.equal(resolveOpenAiProviderId('https://opencode.ai/inference/go/openai/v1/', 'custom'), 'opencode-go');
    assert.equal(resolveOpenAiProviderId('https://opencode.ai/other/v1', 'opencode-go'), 'custom');
    assert.equal(resolveOpenAiProviderId('   ', 'deepseek'), 'deepseek');
    assert.equal(resolveOpenAiProviderId('', ''), 'custom');

    // buildTestConnectionDraft uses resolved providerId rather than stale left-pane route
    const testDraft = buildTestConnectionDraft({
      routeKind: 'preset',
      agyModel: '', agyEffort: '', codexModel: '', codexEffort: '',
      config: null,
      openaiPresetId: 'deepseek',
      openaiBaseUrl: 'https://proxy.example/v1',
      openaiModel: 'proxy-chat',
      openaiApiKey: '',
      openaiEffort: 'medium',
    });
    assert.equal(testDraft.openai?.providerId, 'custom');

    // buildClearOpenAiKeyPatch omits mode so active CLI mode is preserved
    const clearPatch = buildClearOpenAiKeyPatch();
    assert.deepEqual(clearPatch, { openai: { apiKey: '' } });
    assert.equal('mode' in clearPatch, false, 'clear patch must omit mode');

    // Key clear action matrix
    const savedConfig = toSnapshot(
      applyConfigPatch(defaultDesktopConfig(), {
        mode: 'agy',
        openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-saved-1234' },
      }).config,
    );
    const envDet = { presetId: 'deepseek', providerName: 'DeepSeek', envKey: 'DEEPSEEK_API_KEY', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', keyLast4: '9999', fromBaseUrlEnv: false };

    // Staged key wins first ([C18] two-step safety)
    assert.deepEqual(
      resolveOpenAiKeyClearAction({ config: savedConfig, envDetection: envDet, openaiBaseUrl: 'https://api.deepseek.com', openaiApiKey: 'sk-new-99' }),
      { kind: 'clear-staged' },
    );
    // Persisted saved key on matching endpoint
    assert.deepEqual(
      resolveOpenAiKeyClearAction({ config: savedConfig, envDetection: envDet, openaiBaseUrl: 'https://api.deepseek.com', openaiApiKey: '' }),
      { kind: 'clear-saved' },
    );
    // Different endpoint does NOT touch DeepSeek's saved key
    assert.deepEqual(
      resolveOpenAiKeyClearAction({ config: savedConfig, envDetection: envDet, openaiBaseUrl: 'https://api.openai.com/v1', openaiApiKey: '' }),
      { kind: 'noop' },
    );
    // Env-managed key refuses clear and names envKey
    const envOnlyConfig = toSnapshot(
      applyConfigPatch(defaultDesktopConfig(), {
        mode: 'openai',
        openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-env-9999' },
      }).config,
      { keyFromEnv: true, envDetection: envDet },
    );
    assert.deepEqual(
      resolveOpenAiKeyClearAction({ config: envOnlyConfig, envDetection: envDet, openaiBaseUrl: 'https://api.deepseek.com', openaiApiKey: '' }),
      { kind: 'env-managed', envKey: 'DEEPSEEK_API_KEY' },
    );

    // canClearKey flag in buildOpenAiFormModel
    const savedForm = buildOpenAiFormModel({
      config: savedConfig, envDetection: null, openaiPresetId: 'deepseek',
      openaiBaseUrl: 'https://api.deepseek.com', openaiApiKey: '', openaiModel: 'deepseek-chat',
      openaiEffort: '', saving: false, lang: 'en', asciiMode: true,
    });
    assert.equal(savedForm.canClearKey, true);

    const envForm = buildOpenAiFormModel({
      config: envOnlyConfig, envDetection: envDet, openaiPresetId: 'deepseek',
      openaiBaseUrl: 'https://api.deepseek.com', openaiApiKey: '', openaiModel: 'deepseek-chat',
      openaiEffort: '', saving: false, lang: 'en', asciiMode: true,
    });
    assert.equal(envForm.canClearKey, false);

    // Bilingual messages: EN has zero CJK characters, env-managed names envKey in both languages
    for (const outcome of ['cleared-staged', 'cleared-saved', 'env-managed', 'save-failed']) {
      const enMsg = openAiKeyClearMessage(outcome, 'en', 'DEEPSEEK_API_KEY');
      const zhMsg = openAiKeyClearMessage(outcome, 'zh', 'DEEPSEEK_API_KEY');
      assert.ok(enMsg.length > 0 && zhMsg.length > 0);
      assert.equal(CJK_RE.test(enMsg), false, `EN clear message for ${outcome} must contain zero CJK: ${enMsg}`);
      if (outcome === 'env-managed') {
        assert.ok(enMsg.includes('DEEPSEEK_API_KEY'));
        assert.ok(zhMsg.includes('DEEPSEEK_API_KEY'));
      }
    }
  });

  test('2) Live <ModelsTab>: clears saved OpenAI key in openai mode via [x] in zh (67x20) & en, updating real applyConfigPatch & badge', async (t) => {
    for (const { language, asciiMode, cols, rows, hintRe, savedRe, emptyRe } of [
      { language: 'zh', asciiMode: false, cols: 67, rows: 20, hintRe: /\[x\] 清除密钥/, savedRe: /1234 \(已保存\)/, emptyRe: /未填写/ },
      { language: 'en', asciiMode: true, cols: 96, rows: 24, hintRe: /\[x\] Clear Key/, savedRe: /1234 \(saved\)/, emptyRe: /empty/ },
    ]) {
      const h = await createStatefulModelsHarness(t, {
        language,
        asciiMode,
        cols,
        rows,
        initialConfig: {
          mode: 'openai',
          reasoningEffort: 'medium',
          openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-live-1234' },
        },
      });

      await h.tty.waitFor((s) => s.includes('DeepSeek'), { label: `DeepSeek visible (${language})` });
      await press(h.tty, '\t');
      const beforeScreen = await h.tty.waitFor((s) => hintRe.test(s) && savedRe.test(s), {
        label: `[x] clear hint and saved badge visible (${language})`,
      });
      h.tty.assertHealthyScreen(beforeScreen, cols, rows, `before clear (${language} ${cols}x${rows})`);

      await press(h.tty, 'x');
      await h.tty.waitFor(() => h.savePatches.length === 1, { label: `desktop.config.save dispatched (${language})` });

      assert.deepEqual(h.savePatches[0], { openai: { apiKey: '' } });
      assert.equal('mode' in h.savePatches[0], false);
      assert.equal(h.getRawConfig().mode, 'openai');
      assert.equal(h.getRawConfig().openai.apiKey, '');
      assert.equal(h.getRawConfig().openai.baseUrl, 'https://api.deepseek.com');
      assert.equal(h.getRawConfig().openai.model, 'deepseek-chat');
      assert.equal(h.getRawConfig().reasoningEffort, 'medium');
      assert.equal(h.getSnapshot().openai.hasKey, false);

      const afterScreen = await h.tty.waitFor((s) => emptyRe.test(s) && !hintRe.test(s), {
        label: `badge empty and [x] hint hidden after clear (${language})`,
      });
      h.tty.assertHealthyScreen(afterScreen, cols, rows, `after clear (${language} ${cols}x${rows})`);
      const toasts = useTuiStore.getState().toasts;
      const successToast = toasts.find((item) => item.tone === 'success');
      assert.ok(successToast, `expected success toast (${language})`);
      if (language === 'en') {
        assert.equal(CJK_RE.test(successToast.text), false, `EN toast must have zero CJK: ${successToast.text}`);
      }
    }
  });

  test('3) Live <ModelsTab>: clearing saved OpenAI key preserves active CLI mode (both agy and codex) through real applyConfigPatch', async (t) => {
    for (const cliMode of ['agy', 'codex']) {
      const h = await createStatefulModelsHarness(t, {
        language: 'en',
        asciiMode: true,
        initialConfig: {
          mode: cliMode,
          agy: { executablePath: '/fake/bin/agy', model: 'gemini-2.5-pro', effort: 'high' },
          codex: { executablePath: '/fake/bin/codex', model: 'gpt-5', effort: 'medium' },
          openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-saved-9876' },
        },
      });

      await h.tty.waitFor((s) => s.includes('Routes & Presets'), { label: `routes ready (${cliMode})` });
      // Route list order: 0 = agy, 1 = deepseek, ..., last = codex
      if (cliMode === 'agy') {
        await press(h.tty, 'j');
      } else {
        // codex is the last item: move down wraps to agy (0), then j reaches deepseek (1)
        await press(h.tty, 'j');
        await press(h.tty, 'j');
      }
      await h.tty.waitFor((s) => s.includes('9876 (saved)'), { label: `navigated to deepseek from ${cliMode}` });

      await press(h.tty, '\t');
      await h.tty.waitFor((s) => s.includes('[x] Clear Key'), { label: `detail focused on deepseek (${cliMode})` });
      await press(h.tty, 'x');
      await h.tty.waitFor(() => h.savePatches.length === 1, { label: `clear patch sent (${cliMode})` });

      assert.deepEqual(h.savePatches[0], { openai: { apiKey: '' } });
      assert.equal('mode' in h.savePatches[0], false, `clearing key while in ${cliMode} mode must omit mode`);
      const persisted = h.getRawConfig();
      assert.equal(persisted.mode, cliMode, `active ${cliMode} mode must be preserved after clearing OpenAI key`);
      assert.equal(persisted.openai.apiKey, '', 'saved OpenAI key must be cleared');
      assert.equal(persisted.agy.model, 'gemini-2.5-pro');
      assert.equal(persisted.agy.effort, 'high');
      assert.equal(persisted.codex.model, 'gpt-5');
      assert.equal(persisted.codex.effort, 'medium');
    }
  });

  test('4) Live <ModelsTab>: two-step staged-then-saved clear ([C18]) discards unsaved draft first, then clears persisted key', async (t) => {
    const h = await createStatefulModelsHarness(t, {
      language: 'en',
      asciiMode: true,
      initialConfig: {
        mode: 'openai',
        openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-saved-4321' },
      },
    });

    await h.tty.waitFor((s) => s.includes('4321 (saved)'), { label: 'saved key visible' });
    await press(h.tty, '\t');
    // Move to row 1 (API Key), open editor, type a staged key containing 'x' to prove TextInput owns 'x'
    await press(h.tty, 'j');
    await press(h.tty, '\r');
    await h.tty.waitFor((s) => s.includes('[Editing'), { label: 'API Key editor open' });
    await typeText(h.tty, 'sk-xstaged-9999');
    await press(h.tty, '\r');
    await h.tty.waitFor((s) => s.includes('new key staged'), { label: 'staged key badge visible' });

    // First [x]: discards ONLY the staged draft; 0 host save calls; saved key badge returns
    await press(h.tty, 'x');
    await h.tty.waitFor((s) => s.includes('4321 (saved)') && !s.includes('new key staged'), {
      label: 'first [x] reverted to saved key badge',
    });
    assert.equal(h.savePatches.length, 0, 'first [x] must not write desktop.json while clearing staged draft');
    assert.equal(h.getRawConfig().openai.apiKey, 'sk-saved-4321');
    const infoToast = useTuiStore.getState().toasts.find((item) => item.tone === 'info');
    assert.ok(infoToast && !CJK_RE.test(infoToast.text), 'expected ASCII EN info toast for staged clear');

    // Second [x]: clears the persisted saved key via desktop.config.save
    await press(h.tty, 'x');
    await h.tty.waitFor(() => h.savePatches.length === 1, { label: 'second [x] dispatched save patch' });
    assert.deepEqual(h.savePatches[0], { openai: { apiKey: '' } });
    assert.equal(h.getRawConfig().openai.apiKey, '');
  });

  test('5) Live <ModelsTab>: env-managed key refusal names DEEPSEEK_API_KEY (0 writes) and configProblem blocks clear (0 writes)', async (t) => {
    const envDet = { presetId: 'deepseek', providerName: 'DeepSeek', envKey: 'DEEPSEEK_API_KEY', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', keyLast4: '7777', fromBaseUrlEnv: false };

    // 5a) Env-managed key refusal (en & zh)
    for (const language of ['en', 'zh']) {
      const h = await createStatefulModelsHarness(t, {
        language,
        asciiMode: language === 'en',
        keyFromEnv: true,
        envDetection: envDet,
        initialConfig: {
          mode: 'openai',
          openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-env-7777' },
        },
      });

      await h.tty.waitFor((s) => s.includes('DEEPSEEK_API_KEY'), { label: `env badge visible (${language})` });
      await press(h.tty, '\t');
      await h.tty.flush();
      assert.equal(h.tty.readScreen().includes('[x]'), false, 'env-managed key must not advertise [x] clear hint');

      await press(h.tty, 'x');
      await h.tty.waitFor(
        () => useTuiStore.getState().toasts.some((item) => item.tone === 'warning' && item.text.includes('DEEPSEEK_API_KEY')),
        { label: `env-managed warning toast naming DEEPSEEK_API_KEY (${language})` },
      );
      assert.equal(h.savePatches.length, 0, 'env-managed key clear must make 0 desktop.config.save calls');
      if (language === 'en') {
        const warn = useTuiStore.getState().toasts.find((item) => item.tone === 'warning');
        assert.equal(CJK_RE.test(warn.text), false, `EN env warning must contain zero CJK: ${warn.text}`);
        // Two-step staged key typed over env-managed key: 1st [x] clears staged draft (0 writes), 2nd [x] refuses env key (0 writes)
        await press(h.tty, 'j');
        await press(h.tty, '\r');
        await h.tty.waitFor((s) => s.includes('[Editing'), { label: 'env API Key editor open' });
        await typeText(h.tty, 'sk-staged-over-env');
        await press(h.tty, '\r');
        await h.tty.waitFor((s) => s.includes('new key staged') && s.includes('[x] Clear Key'), { label: 'staged key over env visible' });
        useTuiStore.setState({ toasts: [] });
        await press(h.tty, 'x');
        await h.tty.waitFor((s) => s.includes('ENV: DEEPSEEK_API_KEY') && !s.includes('new key staged'), { label: '1st [x] restored ENV badge' });
        assert.equal(h.savePatches.length, 0);
        await press(h.tty, 'x');
        await h.tty.waitFor(() => useTuiStore.getState().toasts.some((i) => i.tone === 'warning' && i.text.includes('DEEPSEEK_API_KEY')), { label: '2nd [x] refused env key' });
        assert.equal(h.savePatches.length, 0);
      }
    }

    // 5b) configProblem guard blocks clearing saved key
    const problem = { code: 'config-corrupt', path: '/tmp/.dsh/study/desktop.json', reason: 'Unexpected token }' };
    const corruptH = await createStatefulModelsHarness(t, {
      language: 'en',
      asciiMode: true,
      configProblem: problem,
      initialConfig: {
        mode: 'openai',
        openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-saved-5555' },
      },
    });
    await corruptH.tty.waitFor((s) => s.includes('5555 (saved)'), { label: 'corrupt saved key visible' });
    await press(corruptH.tty, '\t');
    await press(corruptH.tty, 'x');
    await corruptH.tty.waitFor(
      () => useTuiStore.getState().toasts.some((item) => item.tone === 'warning'),
      { label: 'configProblem blocked clear warning toast' },
    );
    assert.equal(corruptH.savePatches.length, 0, 'configProblem must block desktop.config.save on clear');
    assert.equal(corruptH.getRawConfig().openai.apiKey, 'sk-saved-5555');
  });

  test('6) Live <ModelsTab>: Base URL edit derives live providerId on both test [t] and save [s] (deepseek->custom, custom->opencode-go)', async (t) => {
    // 6a) Start on deepseek, edit Base URL to custom proxy -> providerId must become 'custom'
    const h1 = await createStatefulModelsHarness(t, {
      language: 'en',
      asciiMode: true,
      initialConfig: {
        mode: 'openai',
        reasoningEffort: 'low',
        openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-live-1111' },
      },
    });
    await h1.tty.waitFor((s) => s.includes('https://api.deepseek.com'), { label: 'deepseek URL rendered' });
    await press(h1.tty, '\t');
    // Row 0 is Base URL: Enter -> Ctrl+U -> type custom proxy URL (contains 'x') -> Enter
    await press(h1.tty, '\r');
    await h1.tty.waitFor((s) => s.includes('[Editing'), { label: 'Base URL editor open (deepseek)' });
    await press(h1.tty, '\x15');
    await typeText(h1.tty, 'https://proxy.example/v1');
    await press(h1.tty, '\r');
    await h1.tty.waitFor((s) => s.includes('https://proxy.example/v1'), { label: 'custom proxy URL committed' });

    await press(h1.tty, 't');
    await h1.tty.waitFor(() => h1.testDrafts.length === 1, { label: 'test dispatched for proxy URL' });
    assert.equal(h1.testDrafts[0]?.openai?.providerId, 'custom', 'test draft must derive providerId "custom" for custom proxy URL');
    assert.equal(h1.testDrafts[0]?.openai?.baseUrl, 'https://proxy.example/v1');

    await press(h1.tty, 's');
    await h1.tty.waitFor(() => h1.savePatches.length === 1, { label: 'save dispatched for proxy URL' });
    await h1.flushPrefs();
    assert.equal(h1.savePatches[0]?.openai?.providerId, 'custom', 'save patch must derive providerId "custom" for custom proxy URL');
    assert.equal(h1.savePatches[0]?.openai?.baseUrl, 'https://proxy.example/v1');
    assert.equal(h1.savePatches[0]?.reasoningEffort, 'low');
    assert.equal(h1.getRawConfig().openai.providerId, 'custom');
    assert.equal(useTuiStore.getState().preferences.lastOpenAiPreset, 'custom');

    // 6b) Start on custom, edit Base URL to OpenCode Go -> providerId must become 'opencode-go'
    const h2 = await createStatefulModelsHarness(t, {
      language: 'en',
      asciiMode: true,
      initialConfig: {
        mode: 'openai',
        openai: { providerId: 'custom', baseUrl: 'https://old.example/v1', model: 'hy4-flash', apiKey: 'sk-live-2222' },
      },
    });
    await h2.tty.waitFor((s) => s.includes('https://old.example/v1'), { label: 'custom URL rendered' });
    await press(h2.tty, '\t');
    await press(h2.tty, '\r');
    await h2.tty.waitFor((s) => s.includes('[Editing'), { label: 'Base URL editor open (custom)' });
    await press(h2.tty, '\x15');
    await typeText(h2.tty, 'https://opencode.ai/inference/go/openai/v1');
    await press(h2.tty, '\r');
    await h2.tty.waitFor((s) => s.includes('opencode.ai'), { label: 'OpenCode Go URL committed' });

    await press(h2.tty, 't');
    await h2.tty.waitFor(() => h2.testDrafts.length === 1, { label: 'test dispatched for OpenCode Go URL' });
    assert.equal(h2.testDrafts[0]?.openai?.providerId, 'opencode-go', 'test draft must derive providerId "opencode-go"');

    await press(h2.tty, 's');
    await h2.tty.waitFor(() => h2.savePatches.length === 1, { label: 'save dispatched for OpenCode Go URL' });
    await h2.flushPrefs();
    assert.equal(h2.savePatches[0]?.openai?.providerId, 'opencode-go', 'save patch must derive providerId "opencode-go"');
    assert.equal(h2.getRawConfig().openai.providerId, 'opencode-go');
    assert.equal(useTuiStore.getState().preferences.lastOpenAiPreset, 'opencode-go');
  });

  test('7) Live <ModelsTab>: same-tick double-[x] fires 1 save; failed save & throwing refresh reset saving so retry succeeds', async (t) => {
    // 7a) Same-tick rapid double-'x' via dispatchToHub while 1st save is in-flight -> exactly 1 save call
    let releaseDeferred;
    const deferred = new Promise((resolve) => { releaseDeferred = resolve; });
    const h1 = await createStatefulModelsHarness(t, {
      language: 'en', asciiMode: true,
      initialConfig: { mode: 'openai', openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-race-1234' } },
      onSave: async (args, applySave) => { await deferred; return applySave(args); },
    });
    await h1.tty.waitFor((s) => s.includes('1234 (saved)'), { label: 'race test saved key visible' });
    await press(h1.tty, '\t');
    await h1.tty.waitFor((s) => s.includes('[x] Clear Key'), { label: 'race test detail focused' });
    const hub = getHub(h1.tty.stdin);
    dispatchToHub(hub, 'x', EMPTY_KEY);
    dispatchToHub(hub, 'x', EMPTY_KEY);
    await h1.tty.flush();
    assert.equal(h1.savePatches.length, 1, 'same-tick double-x must fire exactly 1 desktop.config.save call');
    releaseDeferred();
    await h1.tty.waitFor((s) => s.includes('empty') && !s.includes('[x] Clear Key'), { label: 'deferred clear completed' });
    assert.equal(h1.getRawConfig().openai.apiKey, '');

    // 7b) Attempt 1: { ok: false } emits EN error toast (zero CJK) & keeps saved badge;
    //     Attempt 2: onRefreshConfig throws -> finally resets saving; Attempt 3: retry succeeds & clears key
    let attempt = 0;
    const h2 = await createStatefulModelsHarness(t, {
      language: 'en', asciiMode: true,
      initialConfig: { mode: 'openai', openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-err-5678' } },
      onSave: async (args, applySave) => {
        attempt += 1;
        if (attempt <= 2) return { ok: false, error: { code: 'io-error', message: 'Disk read-only' } };
        return applySave(args);
      },
      onRefresh: async () => { if (attempt === 2) throw new Error('refresh boom'); },
    });
    await h2.tty.waitFor((s) => s.includes('5678 (saved)'), { label: 'h2 saved key visible' });
    await press(h2.tty, '\t');
    await h2.tty.waitFor((s) => s.includes('[x] Clear Key'), { label: 'h2 detail focused' });

    await press(h2.tty, 'x');
    await h2.tty.waitFor(() => useTuiStore.getState().toasts.some((i) => i.tone === 'error' && i.text.includes('Disk read-only')), { label: 'error toast surfaced' });
    const errToast = useTuiStore.getState().toasts.find((i) => i.tone === 'error');
    assert.equal(CJK_RE.test(errToast.text), false, `EN error toast must contain zero CJK: ${errToast.text}`);
    assert.equal(h2.getRawConfig().openai.apiKey, 'sk-err-5678', 'failed clear must preserve saved key');
    assert.ok(h2.tty.readScreen().includes('5678 (saved)'), 'saved badge kept on save error');

    await press(h2.tty, 'x');
    await h2.tty.waitFor(() => h2.savePatches.length === 2, { label: 'attempt 2 (throwing refresh) dispatched' });
    await h2.tty.flush();
    assert.equal(h2.getRawConfig().openai.apiKey, 'sk-err-5678');

    await press(h2.tty, 'x');
    await h2.tty.waitFor(() => h2.savePatches.length === 3, { label: 'attempt 3 retry after error & refresh throw dispatched' });
    await h2.tty.waitFor((s) => s.includes('empty') && !s.includes('[x] Clear Key'), { label: 'retry cleared saved key' });
    assert.equal(h2.getRawConfig().openai.apiKey, '');
  });
});
