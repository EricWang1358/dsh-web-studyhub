// Regression tests for Issue #2205:
// 1) WorkspaceTab empty/whitespace root input resets to default library (binding.set({ root: '' }))
// 2) WorkspaceTab expands `~`, `~/...`, `~\...` (including quoted paths) via shared expandHomePath
// 3) WorkspaceTab reads authoritative `binding.libraryPlace.confirmed` and updates immediately after [c]
// Run: node --test packages/studyhub-tui/tests/workspace-root-and-confirm.test.mjs
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  workspaceModel,
  { WorkspaceTab },
  { SettingsView },
  { createTuiHost },
  { resolveBoardLibraryRoot, runBoardFastPath },
  { useTuiStore, DEFAULT_PREFERENCES },
  { useKeyDispatcherBridge },
  { ShellActionsContext },
] = await Promise.all([
  import('../src/views/settings/workspace-model.js'),
  import('../src/views/settings/WorkspaceTab.js'),
  import('../src/views/settings/SettingsView.js'),
  import('../src/host/index.js'),
  import('../src/cli-commands.js'),
  import('../src/state/store.js'),
  import('../src/input/hooks.js'),
  import('../src/shell/actions.js'),
]);

async function makeTempDir(label) {
  const dir = await mkdtemp(path.join(os.tmpdir(), `studyhub-ws2205-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function resetStore({ language = 'zh', asciiMode = false, binding = null, desktopConfig = null } = {}) {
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

function fakeDiscovery() {
  const providers = [
    { id: 'agy', name: 'Antigravity CLI', supported: true, status: 'not-installed', executablePath: null, version: null, reasonCode: 'not-installed', reason: '' },
  ];
  return { async scan() { return providers; }, getCached: () => providers, findReadyPath: () => '', findReadyAgyPath: () => '', findReadyCodexPath: () => '' };
}

function Harness({ cols, rows, onRefreshSnapshot, children }) {
  useKeyDispatcherBridge();
  return React.createElement(
    ShellActionsContext.Provider,
    { value: { refresh: onRefreshSnapshot ?? (async () => {}) } },
    React.createElement(Box, { width: cols, height: rows }, children),
  );
}

function mountInk(element, { cols = 104, rows = 28, onRefreshSnapshot } = {}) {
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
  const listeners = new Set();
  const timers = new Set();
  stdout.on('data', (chunk) => {
    latest = stripAnsi(chunk.toString('utf8'));
    for (const fn of listeners) fn(latest);
  });

  const instance = render(
    React.createElement(Harness, { cols, rows, onRefreshSnapshot }, element),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true },
  );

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
      const check = () => { if (!done && pred(latest)) { finish(); resolveWait(latest); } };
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
    waitFor,
    cleanup() {
      for (const h of timers) { clearTimeout(h); clearInterval(h); }
      timers.clear();
      listeners.clear();
      stdout.removeAllListeners();
      instance.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

describe('Issue #2205: WorkspaceTab root reset, ~ expansion & libraryPlace.confirmed', () => {
  test('1) pure model helpers: resolveWorkspaceRootInput, isLibraryPlaceConfirmed, describeWorkspaceRootOutcome', () => {
    assert.equal(typeof workspaceModel.resolveWorkspaceRootInput, 'function');
    assert.equal(typeof workspaceModel.isLibraryPlaceConfirmed, 'function');
    assert.equal(typeof workspaceModel.describeWorkspaceRootOutcome, 'function');
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput(''), { root: '', isReset: true });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput('   \t  '), { root: '', isReset: true });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput('""'), { root: '', isReset: true });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput('~', { home: '/home/alice', platform: 'linux' }), { root: '/home/alice', isReset: false });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput('~/study/lib', { home: '/home/alice', platform: 'linux' }), { root: '/home/alice/study/lib', isReset: false });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput("'~/My Study'", { home: '/home/alice', platform: 'linux' }), { root: '/home/alice/My Study', isReset: false });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput('~\\StudyHub', { home: 'C:\\Users\\Alice', platform: 'win32' }), { root: 'C:\\Users\\Alice\\StudyHub', isReset: false });
    assert.deepEqual(workspaceModel.resolveWorkspaceRootInput('"/opt/study/lib"', { home: '/home/alice', platform: 'linux' }), { root: '/opt/study/lib', isReset: false });
    assert.equal(workspaceModel.isLibraryPlaceConfirmed({ root: '/a', libraryPlace: { confirmed: true } }, { libraryPlaceConfirmed: false }), true);
    assert.equal(workspaceModel.isLibraryPlaceConfirmed({ root: '/a', libraryPlace: { confirmed: false } }, { libraryPlaceConfirmed: true }), false);
    assert.equal(workspaceModel.isLibraryPlaceConfirmed({ root: '/a', libraryPlace: { confirmed: false } }, null), false);
    assert.equal(workspaceModel.isLibraryPlaceConfirmed({ root: '/a' }, { libraryPlaceConfirmed: false }), false);
    assert.equal(workspaceModel.isLibraryPlaceConfirmed(null, null), true);
    const envZh = workspaceModel.describeWorkspaceRootOutcome({ requestedRoot: '', isReset: true, nextBinding: { root: '/env/lib', rootSource: 'config' }, lang: 'zh' });
    assert.equal(envZh.tone, 'warning');
    assert.match(envZh.message, /STUDYHUB_LIBRARY/);
    const envEn = workspaceModel.describeWorkspaceRootOutcome({ requestedRoot: '/x', isReset: false, nextBinding: { root: '/env/lib', rootSource: 'env' }, lang: 'en' });
    assert.equal(envEn.tone, 'warning');
    assert.match(envEn.message, /STUDYHUB_LIBRARY/);
  });

  test('2) real SettingsView + createTuiHost + desktop.json: [c] confirm converges UI & empty input resets root to default', async () => {
    const base = await makeTempDir('real-host');
    const dshHome = path.join(base, 'dsh-home');
    const home = path.join(base, 'home');
    const customRoot = path.join(base, 'custom-lib');
    const configPath = path.join(dshHome, 'study', 'desktop.json');
    await mkdir(path.dirname(configPath), { recursive: true });
    await mkdir(customRoot, { recursive: true });
    await writeFile(configPath, `${JSON.stringify({ version: 1, libraryRoot: customRoot, libraryPlaceConfirmed: false }, null, 2)}\n`, 'utf8');

    const host = await createTuiHost({
      env: { DSH_HOME: dshHome }, home, skipAutoProbe: true, providerDiscovery: fakeDiscovery(), launchExternal: () => {},
    });

    resetStore({ language: 'en', asciiMode: true });
    const app = mountInk(React.createElement(SettingsView, { host, width: 104, height: 28, isActive: true }));

    try {
      await app.waitFor(() => Boolean(useTuiStore.getState().binding?.root), { label: 'initial binding loaded' });
      app.send('2');
      const before = await app.waitFor(
        (f) => f.includes('Library Root & Workspace') && f.includes('Unconfirmed [c]') && f.includes('[c] Confirm place'),
        { label: 'WorkspaceTab shows Unconfirmed [c]' },
      );
      assert.ok(before.includes('custom'), `expected custom rootSource, got:\n${before}`);

      // [c] persists to desktop.json AND immediately converges UI to Confirmed
      app.send('c');
      const afterConfirm = await app.waitFor(
        (f) => f.includes('Place Status:') && f.includes('Confirmed') && !f.includes('Unconfirmed [c]') && !f.includes('[c] Confirm place'),
        { label: 'UI converged to Confirmed immediately after [c]' },
      );
      assert.ok(!afterConfirm.includes('Unconfirmed'));
      assert.equal(JSON.parse(await readFile(configPath, 'utf8')).libraryPlaceConfirmed, true);

      // [e] + Ctrl+U + Enter resets custom root back to default in desktop.json and UI
      app.send('e');
      await app.waitFor((f) => f.includes('Change Library Folder Path'), { label: 'root edit modal opened' });
      app.send('\x15');
      await app.waitFor((f) => f.includes(`> ${path.join(home, 'Documents', 'StudyHub')}`), {
        label: 'root input cleared by Ctrl+U (placeholder visible)',
      });
      app.send('\r');
      await app.waitFor(
        (f) =>
          !f.includes('Change Library Folder Path') &&
          useTuiStore.getState().binding?.rootSource === 'default' &&
          useTuiStore.getState().toasts.some((toast) => toast.text.includes('Library folder reset to default')),
        { label: 'empty input reset libraryRoot back to default' },
      );
      assert.equal(JSON.parse(await readFile(configPath, 'utf8')).libraryRoot, '');
      assert.equal(useTuiStore.getState().binding?.root, host.getLibraryRoot());
    } finally {
      app.cleanup();
      await host.dispose();
    }
  });

  test('3) WorkspaceTab expands quoted ~/path and works when desktopConfig omits libraryPlaceConfirmed (raw desktop-host)', async () => {
    const calls = [];
    let confirmedState = false;
    const defaultRoot = '/tmp/default-studyhub';
    const customRoot = '/tmp/custom-studyhub';
    const expectedHomeLib = path.join(os.homedir(), 'studyhub-2205-tilde');

    const host = {
      getLibraryRoot: () => customRoot,
      getConfig: () => null,
      subscribeEvents: () => () => {},
      dispose: async () => {},
      call: async (action, params = {}) => {
        calls.push({ action, params });
        if (action === 'desktop.library.confirm') {
          confirmedState = true;
          return { ok: true, value: { root: customRoot, defaultRoot, rootSource: 'custom', libraryPlace: { confirmed: true, onSystemDrive: false } } };
        }
        if (action === 'binding.set') {
          return { ok: true, value: { root: params.root || defaultRoot, defaultRoot, rootSource: params.root ? 'custom' : 'default', libraryPlace: { confirmed: true, onSystemDrive: false } } };
        }
        if (action === 'library.restorePoints.list') return { ok: true, value: { points: [] } };
        return { ok: true, value: {} };
      },
    };

    const initialBinding = { root: customRoot, defaultRoot, rootSource: 'custom', libraryPlace: { confirmed: false, onSystemDrive: false } };
    resetStore({ language: 'zh', asciiMode: false, binding: initialBinding, desktopConfig: null });

    function ReactiveWorkspace() {
      const binding = useTuiStore((s) => s.binding);
      return React.createElement(WorkspaceTab, {
        host, binding, width: 104, height: 28, isActive: true,
        onRefreshBinding: async () => {
          useTuiStore.getState().setBinding({ ...initialBinding, libraryPlace: { confirmed: confirmedState, onSystemDrive: false } });
        },
      });
    }

    const app = mountInk(React.createElement(ReactiveWorkspace));
    try {
      await app.waitFor((f) => f.includes('待确认 [c]') && f.includes('[c] 确认位置'), { label: 'shows 待确认 [c] with null desktopConfig' });
      app.send('c');
      await app.waitFor((f) => f.includes('已确认') && !f.includes('待确认 [c]'), { label: 'transitions to 已确认 after [c]' });

      app.send('e');
      await app.waitFor((f) => f.includes('更改学习库文件夹路径'), { label: 'root modal open' });
      app.send('\x15');
      await app.waitFor((f) => f.includes(`› ${defaultRoot}`), {
        label: 'root modal cleared by Ctrl+U (placeholder visible)',
      });
      app.send("'~/studyhub-2205-tilde'");
      await app.waitFor((f) => f.includes("'~/studyhub-2205-tilde'"), { label: 'typed quoted tilde path' });
      app.send('\r');
      await app.waitFor(
        () =>
          calls.some((c) => c.action === 'binding.set' && c.params?.root === expectedHomeLib) &&
          useTuiStore.getState().toasts.some((toast) => toast.text.includes(`学习库已切换到 ${expectedHomeLib}`)),
        { label: 'binding.set received expanded home path and showed toast' },
      );
      assert.ok(calls.some((c) => c.action === 'binding.set' && c.params?.root === expectedHomeLib));
    } finally {
      app.cleanup();
    }
  });

  test('4) createTuiHost expands leading ~/... and ~\\... in options.libraryRoot against home when cwd !== home', async () => {
    const sandbox = await makeTempDir('tui-host-tilde');
    const home = path.join(sandbox, 'home');
    const cwd = path.join(sandbox, 'unrelated-cwd');
    const dshHome = path.join(sandbox, 'dsh-home');
    const expectedLib = path.join(home, 'tui-tilde-lib');
    await Promise.all([
      mkdir(expectedLib, { recursive: true }),
      mkdir(cwd, { recursive: true }),
      mkdir(path.join(dshHome, 'study'), { recursive: true }),
    ]);

    const { existsSync } = await import('node:fs');
    const prevCwd = process.cwd();
    process.chdir(cwd);
    try {
      for (const raw of ['~/tui-tilde-lib', '~\\tui-tilde-lib']) {
        let host = null;
        try {
          host = await createTuiHost({
            libraryRoot: raw,
            env: { DSH_HOME: dshHome },
            home,
            documentsDir: path.join(home, 'Documents'),
            skipAutoProbe: true,
            injectedComplete: async () => 'ok',
          });
          assert.equal(path.resolve(host.getLibraryRoot()), path.resolve(expectedLib));
          assert.equal(path.resolve(host.getConfig()?.libraryRoot ?? ''), path.resolve(expectedLib));
          assert.equal(existsSync(path.join(cwd, '~')), false, `must not create literal cwd/~ for ${raw}`);
        } finally {
          await host?.dispose().catch(() => {});
        }
      }
    } finally {
      process.chdir(prevCwd);
    }
  });

  test('5) resolveBoardLibraryRoot and runBoardFastPath expand ~/... and ~\\... including .dsh-study unwrapping when cwd !== home', async () => {
    const sandbox = await makeTempDir('tui-board-tilde');
    const home = path.join(sandbox, 'home');
    const cwd = path.join(sandbox, 'unrelated-cwd');
    const directLib = path.join(home, 'board-tilde-lib');
    const dshWs = path.join(home, 'board-tilde-ws');
    const nestedLib = path.join(dshWs, '.dsh-study');
    await Promise.all([mkdir(directLib, { recursive: true }), mkdir(nestedLib, { recursive: true }), mkdir(cwd, { recursive: true })]);
    await Promise.all([
      writeFile(path.join(directLib, 'tui-board.json'), JSON.stringify({ version: 1, cards: [{ id: 'c1', title: 'Direct Task', column: 'todo' }] }), 'utf8'),
      writeFile(path.join(nestedLib, 'study-workspace.json'), '{}\n', 'utf8'),
      writeFile(path.join(nestedLib, 'tui-board.json'), JSON.stringify({ version: 1, cards: [{ id: 'c2', title: 'Nested Task', column: 'todo' }] }), 'utf8'),
    ]);

    const { existsSync } = await import('node:fs');
    const prevCwd = process.cwd();
    const prevHome = process.env.HOME;
    const prevUserProfile = process.env.USERPROFILE;
    const prevStdoutWrite = process.stdout.write.bind(process.stdout);
    process.chdir(cwd);
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    try {
      assert.equal(path.resolve(await resolveBoardLibraryRoot('~/board-tilde-lib', { home })), path.resolve(directLib));
      assert.equal(path.resolve(await resolveBoardLibraryRoot('~\\board-tilde-lib', { home })), path.resolve(directLib));
      assert.equal(path.resolve(await resolveBoardLibraryRoot('~/board-tilde-ws', { home })), path.resolve(nestedLib));

      for (const [raw, expectedRoot, expectedId] of [
        ['~/board-tilde-lib', directLib, 'c1'],
        ['~\\board-tilde-ws', nestedLib, 'c2'],
      ]) {
        let out = '';
        process.stdout.write = (chunk) => { out += String(chunk); return true; };
        await runBoardFastPath({
          help: false, version: false, altScreen: true, autoLaunchpad: true, skipAutoProbe: true,
          json: true, libraryRoot: raw,
        });
        process.stdout.write = prevStdoutWrite;
        const report = JSON.parse(out);
        assert.equal(report.existed, true, `existed for ${raw}`);
        assert.equal(report.counts.total, 1, `total for ${raw}`);
        assert.equal(path.resolve(report.libraryRoot), path.resolve(expectedRoot));
        assert.deepEqual(report.cards.map((c) => c.id), [expectedId]);
        assert.equal(existsSync(path.join(cwd, '~')), false, `must not create cwd/~ for ${raw}`);
      }
    } finally {
      process.stdout.write = prevStdoutWrite;
      process.chdir(prevCwd);
      if (prevHome === undefined) delete process.env.HOME; else process.env.HOME = prevHome;
      if (prevUserProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUserProfile;
    }
  });
});
