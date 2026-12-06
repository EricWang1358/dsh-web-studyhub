// Regression tests for Issue #2270: Desktop/TUI parity for `configProblem`
// (`config-corrupt` / `config-unsupported-version`) surfacing and `desktop.config.recover`.
// Run: node --test packages/studyhub-tui/tests/tui-config-problem-recovery.test.mjs
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
const PREV_DSH_HOME = process.env.DSH_HOME;
const tempDirs = [];

after(async () => {
  unregisterTsx?.();
  if (PREV_DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = PREV_DSH_HOME;
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {})));
});

const [
  configProblemMod,
  { estimateConfigProblemBannerHeight },
  { SettingsView },
  { TopBar },
  { StudyHubTuiApp },
  { createTuiHost },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { ShellActionsContext },
] = await Promise.all([
  import('../src/views/settings/config-problem.js'),
  import('../src/views/settings/ConfigProblemBanner.js'),
  import('../src/views/settings/SettingsView.js'),
  import('../src/shell/TopBar.js'),
  import('../src/App.js'),
  import('../src/host/index.js'),
  import('../src/state/store.js'),
  import('../src/input/hooks.js'),
  import('../src/shell/actions.js'),
]);

async function makeTempDir(label) {
  const dir = await mkdtemp(path.join(os.tmpdir(), `studyhub-cfgprob-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function resetStore({
  page = 'settings',
  language = 'zh',
  asciiMode = false,
  binding = null,
  desktopConfig = null,
} = {}) {
  useTuiStore.setState({
    page,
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
    notificationHistoryOpen: false,
    voicePackOpen: false,
    quitConfirmOpen: false,
    assistantOpen: false,
    assistantFocused: false,
    assistantFullscreen: false,
    showLaunchpad: false,
    inputCaptured: false,
    activeRunId: null,
    practiceStack: [],
    preferences: { ...DEFAULT_PREFERENCES, recentCommands: [...DEFAULT_PREFERENCES.recentCommands], language, asciiMode },
  });
}

function fakeDiscovery() {
  const providers = [
    {
      id: 'agy',
      name: 'Antigravity CLI',
      supported: true,
      status: 'not-installed',
      executablePath: null,
      version: null,
      reasonCode: 'not-installed',
      reason: '',
    },
  ];
  return {
    async scan() { return providers; },
    getCached: () => providers,
    findReadyPath: () => '',
    findReadyAgyPath: () => '',
    findReadyCodexPath: () => '',
  };
}

function Harness({ cols, rows, onRefreshSnapshot, children }) {
  useKeyDispatcherBridge();
  return React.createElement(
    ShellActionsContext.Provider,
    { value: { refresh: onRefreshSnapshot ?? (async () => {}) } },
    React.createElement(Box, { width: cols, height: rows }, children),
  );
}

function mountInk(element, { cols = 104, rows = 28, onRefreshSnapshot, raw = false } = {}) {
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.isTTY = true;
  stdin.isTTY = true;
  stdin.setRawMode = () => {};
  stdin.ref = () => {};
  stdin.unref = () => {};

  let latest = '';
  let latestRaw = '';
  const listeners = new Set();
  const timers = new Set();
  stdout.on('data', (chunk) => {
    latestRaw = chunk.toString('utf8');
    latest = stripAnsi(latestRaw);
    for (const fn of listeners) fn(latest);
  });

  const node = raw ? element : React.createElement(Harness, { cols, rows, onRefreshSnapshot }, element);
  const instance = render(node, { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true });

  function waitFor(pred, { timeoutMs = 4_000, label = 'condition' } = {}) {
    if (pred(latest)) return Promise.resolve(latest);
    return new Promise((resolveWait, rejectWait) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        listeners.delete(check);
        clearInterval(poll);
        clearTimeout(timer);
        timers.delete(poll);
        timers.delete(timer);
      };
      const check = () => {
        if (!done && pred(latest)) {
          finish();
          resolveWait(latest);
        }
      };
      const poll = setInterval(check, 20);
      const timer = setTimeout(() => {
        const snap = latest;
        finish();
        rejectWait(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms.\n--- FRAME ---\n${snap}\n---`));
      }, timeoutMs);
      timers.add(poll);
      timers.add(timer);
      listeners.add(check);
      setImmediate(check);
    });
  }

  return {
    send: (data) => stdin.write(data),
    frame: () => latest,
    rawFrame: () => latestRaw,
    waitFor,
    cleanup() {
      for (const h of timers) {
        clearTimeout(h);
        clearInterval(h);
      }
      timers.clear();
      listeners.clear();
      stdout.removeAllListeners();
      instance.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

describe('Issue #2270: TUI configProblem surfacing and desktop.config.recover parity', () => {
  test('1) pure helpers: resolveConfigProblem, canRecoverConfigProblem, describeConfigProblem, executeConfigRecovery', async () => {
    const corrupt = { code: 'config-corrupt', path: '/tmp/dsh/study/desktop.json', reason: 'Unexpected token }' };
    const newer = {
      code: 'config-unsupported-version',
      path: '/tmp/dsh/study/desktop.json',
      reason: 'Unsupported desktop.json schema version 99 (supported: 1)',
    };

    assert.equal(configProblemMod.resolveConfigProblem(null, null), null);
    assert.equal(configProblemMod.resolveConfigProblem({ configProblem: null }, { configProblem: corrupt }), null);
    // When desktopConfig comes from host.getConfig() (configProblem === undefined), binding.configProblem wins.
    assert.deepEqual(configProblemMod.resolveConfigProblem({}, { configProblem: corrupt }), corrupt);
    assert.deepEqual(configProblemMod.resolveConfigProblem({ configProblem: newer }, null), newer);
    assert.equal(configProblemMod.resolveConfigProblem({ configProblem: { code: 'unknown', path: '/x' } }, null), null);

    assert.equal(configProblemMod.canRecoverConfigProblem(corrupt), true);
    assert.equal(configProblemMod.canRecoverConfigProblem(newer), false);
    assert.equal(configProblemMod.canRecoverConfigProblem(null), false);

    assert.equal(estimateConfigProblemBannerHeight(null, null), 0);
    assert.equal(estimateConfigProblemBannerHeight(corrupt, null), 4);
    assert.equal(estimateConfigProblemBannerHeight(corrupt, 'backup failed'), 5);

    const corruptZh = configProblemMod.describeConfigProblem(corrupt, { lang: 'zh' });
    assert.equal(corruptZh.canRecover, true);
    assert.match(corruptZh.summary, /desktop\.json/);
    assert.match(corruptZh.actionHint, /\[R\]/);
    assert.match(corruptZh.saveBlockedMessage, /\[R\]/);

    const newerEn = configProblemMod.describeConfigProblem(newer, { lang: 'en' });
    assert.equal(newerEn.canRecover, false);
    assert.equal(newerEn.actionHint, null);
    assert.match(newerEn.summary, /desktop\.json/);
    assert.match(newerEn.guidance, /Upgrade StudyHub/);

    // executeConfigRecovery success path
    const events = [];
    const okOutcome = await configProblemMod.executeConfigRecovery({
      host: {
        call: async (action) => {
          events.push(`call:${action}`);
          return {
            ok: true,
            value: {
              recovered: true,
              backupPath: '/tmp/dsh/study/desktop.json.corrupt-123.bak',
              config: { mode: 'openai', configProblem: null },
            },
          };
        },
      },
      lang: 'en',
      applyRecoveredConfig: () => events.push('apply'),
      refreshConfig: async () => { events.push('refreshConfig'); },
      refreshBinding: async () => { events.push('refreshBinding'); },
      refreshSnapshot: async () => { events.push('refreshSnapshot'); },
    });
    assert.equal(okOutcome.ok, true);
    assert.equal(okOutcome.recovered, true);
    assert.equal(okOutcome.backupPath, '/tmp/dsh/study/desktop.json.corrupt-123.bak');
    assert.match(okOutcome.message, /desktop\.json\.corrupt-123\.bak/);
    assert.deepEqual(events, ['call:desktop.config.recover', 'apply', 'refreshConfig', 'refreshBinding', 'refreshSnapshot']);

    // executeConfigRecovery failure path must NOT clear or refresh state
    const failEvents = [];
    const failOutcome = await configProblemMod.executeConfigRecovery({
      host: {
        call: async () => ({ ok: false, error: { code: 'config-backup-failed', message: 'ENOSPC: no space left' } }),
      },
      lang: 'en',
      applyRecoveredConfig: () => failEvents.push('apply'),
      refreshConfig: async () => { failEvents.push('refreshConfig'); },
    });
    assert.equal(failOutcome.ok, false);
    assert.equal(failOutcome.code, 'config-backup-failed');
    assert.match(failOutcome.message, /ENOSPC/);
    assert.deepEqual(failEvents, []);
  });

  test('2) real createTuiHost + corrupt desktop.json: banner, blocked save, cancel confirm, then [R] -> y recovers & reloads', async () => {
    const base = await makeTempDir('corrupt-e2e');
    const dshHome = path.join(base, 'dsh-home');
    const home = path.join(base, 'home');
    const studyDir = path.join(dshHome, 'study');
    const configPath = path.join(studyDir, 'desktop.json');
    const brokenRaw = '{ "mode": "openai", BROKEN';
    await mkdir(studyDir, { recursive: true });
    await writeFile(configPath, brokenRaw, 'utf8');

    const host = await createTuiHost({
      env: { DSH_HOME: dshHome },
      home,
      skipAutoProbe: true,
      providerDiscovery: fakeDiscovery(),
      launchExternal: () => {},
    });

    let snapshotRefreshCount = 0;
    resetStore({ language: 'zh', asciiMode: false });
    const app = mountInk(React.createElement(SettingsView, { host, width: 108, height: 30, isActive: true }), {
      cols: 108,
      rows: 30,
      onRefreshSnapshot: async () => { snapshotRefreshCount += 1; },
    });

    try {
      // Banner appears with desktop.json path and [R] recovery hint
      const initialFrame = await app.waitFor(
        (f) => f.includes('配置文件已损坏') && f.includes('desktop.json') && f.includes('[R] 备份并重置配置'),
        { label: 'corrupt config banner rendered' },
      );
      assert.ok(initialFrame.includes('配置文件已损坏'));
      assert.equal(useTuiStore.getState().desktopConfig?.configProblem?.code, 'config-corrupt');
      assert.equal(useTuiStore.getState().binding?.configProblem?.code, 'config-corrupt');

      // In ModelsTab (1): attempting Ctrl+S save is blocked with warning toast and never overwrites desktop.json
      app.send('\x13');
      await app.waitFor(
        () => useTuiStore.getState().toasts.some((toast) => toast.tone === 'warning' && toast.text.includes('[R]')),
        { label: 'ModelsTab blocks save with warning toast while config is corrupt' },
      );
      assert.equal(await readFile(configPath, 'utf8'), brokenRaw, 'Blocked ModelsTab save must leave desktop.json untouched');
      useTuiStore.setState({ toasts: [] });

      // Switch to WorkspaceTab (2): [c] confirm place is paused/hidden, pressing e warns instead of opening edit modal
      app.send('2');
      const wsFrame = await app.waitFor(
        (f) => f.includes('学习库路径与工作区') && f.includes('配置异常已暂停'),
        { label: 'WorkspaceTab shows paused place status while config is corrupt' },
      );
      assert.ok(!wsFrame.includes('[c] 确认位置'), 'WorkspaceTab must hide [c] confirm action while configProblem is active');

      app.send('e');
      await app.waitFor(
        () => useTuiStore.getState().toasts.some((toast) => toast.tone === 'warning' && toast.text.includes('[R]')),
        { label: 'WorkspaceTab blocks [e] folder edit with warning toast' },
      );
      assert.ok(!app.frame().includes('更改学习库文件夹路径'), 'Root edit modal must not open while config is corrupt');

      // Press R -> opens 2-step ConfirmDialog -> cancel with n -> recover NOT called
      app.send('R');
      await app.waitFor(
        (f) => f.includes('备份并重置配置') && f.includes('.corrupt-*.bak') && f.includes('取消 (n)'),
        { label: 'ConfirmDialog opened on [R]' },
      );
      app.send('n');
      await app.waitFor(
        (f) => !f.includes('取消 (n)') && f.includes('配置文件已损坏'),
        { label: 'ConfirmDialog closed on cancel and banner preserved' },
      );
      assert.equal(await readFile(configPath, 'utf8'), brokenRaw, 'Cancelling confirmation must leave corrupt desktop.json untouched');
      const filesAfterCancel = await readdir(studyDir);
      assert.equal(filesAfterCancel.some((name) => name.includes('.corrupt-')), false, 'No backup file should exist after cancel');

      // Press R -> confirm with y -> backs up corrupt file, resets desktop.json, clears banner, reloads state
      app.send('R');
      await app.waitFor((f) => f.includes('备份并重置 (y)'), { label: 'ConfirmDialog reopened on second [R]' });
      app.send('y');
      await app.waitFor(
        (f) =>
          !f.includes('配置文件已损坏') &&
          !f.includes('[R] 备份并重置配置') &&
          useTuiStore.getState().desktopConfig?.configProblem === null &&
          useTuiStore.getState().binding?.configProblem === null,
        { label: 'banner cleared and store reloaded after recovery' },
      );

      assert.ok(snapshotRefreshCount >= 1, 'Recovery must trigger snapshot refresh');
      const filesAfterRecover = await readdir(studyDir);
      const bakFile = filesAfterRecover.find((name) => name.startsWith('desktop.json.corrupt-') && name.endsWith('.bak'));
      assert.ok(bakFile, `Expected .corrupt-*.bak backup file in ${studyDir}, found: ${filesAfterRecover.join(', ')}`);
      assert.equal(await readFile(path.join(studyDir, bakFile), 'utf8'), brokenRaw, 'Backup must preserve original corrupt bytes');

      const resetJson = JSON.parse(await readFile(configPath, 'utf8'));
      assert.equal(resetJson.mode, 'openai', 'Reset desktop.json must be clean defaultDesktopConfig()');
      assert.equal(resetJson.libraryRoot, '', 'Reset desktop.json must have clean default libraryRoot');
      assert.ok(
        useTuiStore.getState().toasts.some((toast) => toast.tone === 'success' && toast.text.includes(bakFile)),
        'Success toast must surface the backup file path',
      );

      // Post-recovery: WorkspaceTab now unlocks [c] confirm place and persists cleanly to the recovered desktop.json
      await app.waitFor(
        (f) => f.includes('待确认 [c]') && f.includes('[c] 确认位置'),
        { label: 'WorkspaceTab unlocked [c] confirm place after recovery' },
      );
      app.send('c');
      await app.waitFor(
        (f) => f.includes('已确认') && !f.includes('待确认 [c]'),
        { label: 'WorkspaceTab confirmed library place after recovery' },
      );
      assert.equal(JSON.parse(await readFile(configPath, 'utf8')).libraryPlaceConfirmed, true);
    } finally {
      app.cleanup();
      await host.dispose();
    }
  });

  test('3) real createTuiHost + unsupported schema version: shows upgrade banner, hides [R], leaves file untouched', async () => {
    const base = await makeTempDir('unsupported-ver');
    const dshHome = path.join(base, 'dsh-home');
    const home = path.join(base, 'home');
    const studyDir = path.join(dshHome, 'study');
    const configPath = path.join(studyDir, 'desktop.json');
    const futureRaw = `${JSON.stringify({ version: 99, futureFeature: { keep: true } }, null, 2)}\n`;
    await mkdir(studyDir, { recursive: true });
    await writeFile(configPath, futureRaw, 'utf8');

    const host = await createTuiHost({
      env: { DSH_HOME: dshHome },
      home,
      skipAutoProbe: true,
      providerDiscovery: fakeDiscovery(),
      launchExternal: () => {},
    });

    resetStore({ language: 'en', asciiMode: true });
    const app = mountInk(React.createElement(SettingsView, { host, width: 108, height: 30, isActive: true }), {
      cols: 108,
      rows: 30,
    });

    try {
      const frame = await app.waitFor(
        (f) => f.includes('Config Written by Newer Version') && f.includes('desktop.json') && f.includes('Upgrade StudyHub'),
        { label: 'unsupported-version banner rendered' },
      );
      assert.ok(!frame.includes('[R]'), 'Unsupported-version banner must NOT offer [R] recovery');
      assert.equal(useTuiStore.getState().desktopConfig?.configProblem?.code, 'config-unsupported-version');

      // Pressing R must NOT open ConfirmDialog or modify desktop.json
      app.send('R');
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(!app.frame().includes('Back Up & Reset'), 'Pressing R must not open recovery confirm dialog for newer schema');
      assert.equal(await readFile(configPath, 'utf8'), futureRaw, 'Newer schema desktop.json bytes must stay untouched');
    } finally {
      app.cleanup();
      await host.dispose();
    }
  });

  test('4) recover failure keeps banner visible, shows error inline + toast, and never clears configProblem', async () => {
    let recoverCalls = 0;
    const problem = { code: 'config-corrupt', path: '/fake/.dsh/study/desktop.json', reason: 'Unexpected end of JSON input' };
    const cfg = {
      mode: 'openai',
      openai: { providerId: '', baseUrl: '', model: '' },
      agy: { executablePath: '', model: '', effort: '' },
      codex: { executablePath: '', model: '', effort: '' },
      libraryRoot: '/fake/StudyHub',
      libraryPlaceConfirmed: false,
      reasoningEffort: '',
      configPath: problem.path,
      configProblem: problem,
      effective: { ready: false, label: '未配置模型', reason: 'no-route' },
    };
    const host = {
      getLibraryRoot: () => '/fake/StudyHub',
      getConfig: () => cfg,
      subscribeEvents: () => () => {},
      dispose: async () => {},
      call: async (action) => {
        if (action === 'desktop.config.get') return { ok: true, value: cfg };
        if (action === 'binding.get') return { ok: true, value: { root: '/fake/StudyHub', configProblem: problem } };
        if (action === 'desktop.config.recover') {
          recoverCalls += 1;
          return { ok: false, error: { code: 'config-backup-failed', message: 'Backup failed: permission denied' } };
        }
        return { ok: true, value: {} };
      },
    };

    resetStore({ language: 'en', asciiMode: true });
    const app = mountInk(React.createElement(SettingsView, { host, width: 108, height: 30, isActive: true }), {
      cols: 108,
      rows: 30,
    });

    try {
      await app.waitFor((f) => f.includes('Config File Corrupted') && f.includes('[R] Back up & reset config'), {
        label: 'corrupt banner rendered before failure',
      });
      app.send('R');
      await app.waitFor((f) => f.includes('Back Up & Reset (y)'), { label: 'confirm dialog opened' });
      app.send('y');
      const afterFail = await app.waitFor(
        (f) => f.includes('Backup failed: permission denied') && f.includes('Config File Corrupted'),
        { label: 'inline recovery error displayed while preserving banner' },
      );
      assert.equal(recoverCalls, 1);
      assert.ok(afterFail.includes('[R] Back up & reset config'), 'Retry hint must remain available after failure');
      assert.equal(useTuiStore.getState().desktopConfig?.configProblem?.code, 'config-corrupt');
      assert.ok(
        useTuiStore.getState().toasts.some((toast) => toast.tone === 'error' && toast.text.includes('permission denied')),
        'Error toast must be emitted on recover failure',
      );
    } finally {
      app.cleanup();
    }
  });

  test('5) healthy config shows no banner and TopBar + StudyHubTuiApp surface startup configProblem cleanly', async () => {
    const healthyCfg = {
      mode: 'openai',
      openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
      agy: { executablePath: '', model: '', effort: '' },
      codex: { executablePath: '', model: '', effort: '' },
      libraryRoot: '/fake/StudyHub',
      libraryPlaceConfirmed: true,
      reasoningEffort: '',
      configPath: '/fake/.dsh/study/desktop.json',
      configProblem: null,
      effective: { ready: true, label: 'DeepSeek · deepseek-chat', reason: 'ok' },
    };

    // (a) Healthy TopBar renders normal model label, never config error text
    resetStore({
      page: 'library',
      language: 'zh',
      desktopConfig: healthyCfg,
      binding: { root: '/fake/StudyHub', configProblem: null },
    });
    const healthyBar = mountInk(React.createElement(TopBar, { width: 110 }), { cols: 110, rows: 2 });
    try {
      const f = await healthyBar.waitFor((s) => s.includes('deepseek-chat'), { label: 'healthy TopBar' });
      assert.ok(!f.includes('配置已损坏') && !f.includes('配置版本过高'));
    } finally {
      healthyBar.cleanup();
    }

    // (b) Corrupt TopBar (even when desktopConfig came from host.getConfig() without configProblem, binding carries it)
    const { configProblem: _omitted, ...cfgWithoutField } = healthyCfg;
    resetStore({
      page: 'library',
      language: 'zh',
      desktopConfig: cfgWithoutField,
      binding: { root: '/fake/StudyHub', configProblem: { code: 'config-corrupt', path: '/fake/desktop.json' } },
    });
    const corruptBar = mountInk(React.createElement(TopBar, { width: 110 }), { cols: 110, rows: 2 });
    try {
      const f = await corruptBar.waitFor((s) => s.includes('配置已损坏 [,]'), { label: 'corrupt TopBar warning' });
      assert.ok(f.includes('⚠ 配置已损坏 [,]'));
    } finally {
      corruptBar.cleanup();
    }

    // (c) Real StudyHubTuiApp boot on corrupt desktop.json emits startup warning toast & TopBar indicator
    const base = await makeTempDir('app-boot');
    const dshHome = path.join(base, 'dsh-home');
    const home = path.join(base, 'home');
    await mkdir(path.join(dshHome, 'study'), { recursive: true });
    await writeFile(path.join(dshHome, 'study', 'desktop.json'), 'not json!!!', 'utf8');

    const host = await createTuiHost({
      env: { DSH_HOME: dshHome },
      home,
      skipAutoProbe: true,
      providerDiscovery: fakeDiscovery(),
      launchExternal: () => {},
    });
    resetStore({ page: 'library', language: 'en', asciiMode: true });
    const app = mountInk(
      React.createElement(StudyHubTuiApp, {
        host,
        initialPage: 'library',
        initialLanguage: 'en',
        initialAsciiMode: true,
        autoLaunchpad: false,
      }),
      { cols: 110, rows: 28, raw: true },
    );
    try {
      await app.waitFor(
        (f) =>
          f.includes('! Config corrupt [,]') &&
          useTuiStore.getState().toasts.some((toast) => toast.tone === 'warning' && toast.text.includes('desktop.json')),
        { label: 'App boot surfaces TopBar indicator and startup warning toast' },
      );
      const configToasts = useTuiStore.getState().toasts.filter((toast) => toast.source === 'config');
      assert.equal(configToasts.length, 1, 'Startup config warning toast must be deduplicated');
    } finally {
      app.cleanup();
      await host.dispose();
    }
  });
});
