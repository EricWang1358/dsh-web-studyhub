// Behavioral, call-count, and timing regression tests for startup snapshot deduplication (#2468):
// `node --test packages/studyhub-tui/tests/tui-startup-snapshot-dedup.test.mjs`
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';
import { createTempTracker } from './helpers/virtual-tty.mjs';

const temps = createTempTracker('studyhub-tui-startup-dedup-');
const unregisterTsx = register();

// Pre-warm lazy App chunks using the exact `.js` specifiers App.tsx imports so tsx does not
// block the event loop mid-RPC during timing checks.
const [{ StudyHubTuiApp }, { useTuiStore, DEFAULT_PREFERENCES }] = await Promise.all([
  import('../src/App.tsx'),
  import('../src/state/store.ts'),
  import('../src/host/tui-prefs.js'),
  import('../src/host/tui-usage.js'),
  import('../src/views/library/LibraryView.js'),
]);

after(async () => {
  unregisterTsx?.();
  await temps.cleanup();
});

function createPipeTty(cols = 100, rows = 30) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;

  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 1;

  return {
    stdin,
    stdout,
    dispose: () => {
      stdin.destroy();
      stdout.destroy();
    },
  };
}

async function waitForCondition(predicate, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

function makeSnapshot(deckTitle = 'Algorithms', extra = {}) {
  return {
    decks: [{ id: 'd1', name: deckTitle, course: 'CS', cards: [] }],
    sources: [],
    jobs: [],
    archivedJobs: [],
    focus: { courses: [] },
    inbox: { items: [] },
    ...extra,
  };
}

function createHarnessHost({
  dshHome,
  snapshotDelayMs = 0,
  bindingDelayMs = 2,
  initialLibraryRoot = '/tmp/lib-one',
}) {
  let language = 'zh';
  let currentConfig = {
    mode: 'openai',
    openai: { providerId: 'custom', baseUrl: 'https://api.example.com/v1', model: 'gpt-4o-mini', hasKey: false },
    agy: { executablePath: '', model: '', effort: '' },
    codex: { executablePath: '', model: '', effort: '' },
    libraryRoot: initialLibraryRoot,
    libraryPlaceConfirmed: true,
    reasoningEffort: 'medium',
    effective: { ready: false, label: 'Unconfigured (zh)', reason: 'missing-key' },
  };
  let currentBinding = {
    root: initialLibraryRoot,
    modelStatus: { ready: false, label: 'Unconfigured', reason: 'missing-key' },
  };
  let currentSnapshot = makeSnapshot('Initial Deck');

  const listeners = new Set();
  const counts = {
    refreshSnapshot: 0,
    bindingGet: 0,
    getConfig: 0,
    totalRpcMs: 0,
  };
  const setLanguageCalls = [];
  let bindingGetHandler = null;
  let getConfigHandler = null;

  const host = {
    dshHome,
    autoProbe: Promise.resolve({ outcome: 'skipped', providers: [] }),
    setLanguage(next) {
      language = next === 'en' ? 'en' : 'zh';
      setLanguageCalls.push(language);
      currentConfig = {
        ...currentConfig,
        effective: {
          ...currentConfig.effective,
          label: `${currentConfig.mode === 'agy' ? 'agy CLI' : 'OpenAI'} (${language})`,
        },
      };
    },
    getLanguage: () => language,
    getConfig() {
      counts.getConfig += 1;
      if (getConfigHandler) return getConfigHandler();
      return currentConfig;
    },
    getLibraryRoot: () => currentConfig.libraryRoot,
    async refreshSnapshot() {
      const t0 = performance.now();
      counts.refreshSnapshot += 1;
      if (snapshotDelayMs > 0) {
        await new Promise((r) => setTimeout(r, snapshotDelayMs));
      }
      counts.totalRpcMs += performance.now() - t0;
      return {
        snapshot: currentSnapshot,
        binding: currentBinding,
        config: currentConfig,
        error: null,
      };
    },
    subscribeEvents(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async call(action, args = {}) {
      if (action === 'binding.get') {
        const t0 = performance.now();
        counts.bindingGet += 1;
        try {
          if (bindingGetHandler) return await bindingGetHandler(args);
          if (bindingDelayMs > 0) {
            await new Promise((r) => setTimeout(r, bindingDelayMs));
          }
          return { ok: true, value: currentBinding };
        } finally {
          counts.totalRpcMs += performance.now() - t0;
        }
      }
      return { ok: true, value: {} };
    },
    rescanProviders: async () => [],
    dispose: async () => {},
  };

  return {
    host,
    counts,
    setLanguageCalls,
    emit(event) {
      for (const listener of [...listeners]) listener(event);
    },
    setConfig(patch) {
      currentConfig = { ...currentConfig, ...patch };
    },
    setBinding(patch) {
      currentBinding = { ...currentBinding, ...patch };
    },
    setSnapshot(next) {
      currentSnapshot = next;
    },
    setBindingGetHandler(fn) {
      bindingGetHandler = fn;
    },
    setGetConfigHandler(fn) {
      getConfigHandler = fn;
    },
  };
}

describe('StudyHubTuiApp startup snapshot deduplication (#2468)', () => {
  test('1. saved language mismatch + non-library config events trigger exactly 1 refreshSnapshot and finish < 2x snapshot latency', async () => {
    const prevState = useTuiStore.getState();
    const dir = await temps.make('dedup-boot');
    const studyDir = path.join(dir, 'study');
    await mkdir(studyDir, { recursive: true });
    await writeFile(path.join(studyDir, 'tui.json'), JSON.stringify({ theme: 'nord', language: 'en', asciiMode: true }), 'utf8');

    const snapshotMs = 100;
    const harness = createHarnessHost({ dshHome: dir, snapshotDelayMs: snapshotMs, bindingDelayMs: 0 });
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    const tty = createPipeTty();
    let inst = null;

    try {
      useTuiStore.setState({
        page: 'library',
        loading: true,
        snapshot: null,
        binding: null,
        desktopConfig: null,
        lastError: null,
        showLaunchpad: false,
        commandPaletteOpen: false,
        toasts: [],
        preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: false },
      });

      inst = render(
        React.createElement(StudyHubTuiApp, { host: harness.host, initialPage: 'library', autoLaunchpad: false }),
        { stdout: tty.stdout, stdin: tty.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
      );

      // Wait for boot + saved-language hydration + initial snapshot + post-hydration sync to settle.
      await waitForCondition(
        () => {
          const st = useTuiStore.getState();
          return (
            !st.loading &&
            st.preferences.language === 'en' &&
            st.desktopConfig?.effective?.label === 'OpenAI (en)' &&
            (harness.counts.bindingGet >= 1 || harness.counts.refreshSnapshot >= 2)
          );
        },
        'initial boot + language hydration',
      );

      // Emit auto-probe:agy-selected (same libraryRoot)
      harness.setConfig({
        mode: 'agy',
        agy: { executablePath: '/usr/bin/agy', model: 'gemini-2.5-pro', effort: 'medium' },
        effective: { ready: true, label: 'agy CLI (en)', reason: 'ok', provider: 'agy', model: 'gemini-2.5-pro' },
      });
      harness.setBinding({
        modelStatus: { ready: true, label: 'agy CLI', reason: 'ok' },
        route: { provider: 'agy', model: 'gemini-2.5-pro' },
      });
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'auto-probe:agy-selected' });

      await waitForCondition(
        () =>
          useTuiStore.getState().desktopConfig?.mode === 'agy' &&
          useTuiStore.getState().binding?.route?.model === 'gemini-2.5-pro',
        'auto-probe:agy-selected sync',
      );

      // Emit desktop.config.save with unchanged libraryRoot (model change only)
      harness.setConfig({
        agy: { executablePath: '/usr/bin/agy', model: 'gemini-2.5-flash', effort: 'high' },
      });
      harness.setBinding({
        route: { provider: 'agy', model: 'gemini-2.5-flash' },
      });
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'desktop.config.save' });

      await waitForCondition(
        () =>
          useTuiStore.getState().desktopConfig?.agy?.model === 'gemini-2.5-flash' &&
          useTuiStore.getState().binding?.route?.model === 'gemini-2.5-flash',
        'desktop.config.save sync',
      );

      const rpcMs = harness.counts.totalRpcMs;

      assert.equal(
        harness.counts.refreshSnapshot,
        1,
        `expected exactly 1 refreshSnapshot call on saved-language boot + non-library config events, got ${harness.counts.refreshSnapshot}`,
      );
      assert.ok(
        harness.counts.bindingGet >= 3,
        `expected binding.get to refresh on language mismatch and both config events, got ${harness.counts.bindingGet}`,
      );
      assert.ok(harness.setLanguageCalls.includes('en'), 'host.setLanguage must be updated to en');
      assert.equal(useTuiStore.getState().preferences.language, 'en');
      assert.equal(useTuiStore.getState().desktopConfig?.agy?.model, 'gemini-2.5-flash');
      assert.equal(useTuiStore.getState().binding?.route?.model, 'gemini-2.5-flash');
      assert.ok(
        rpcMs < 2 * snapshotMs,
        `expected boot + non-library config RPC latency (${rpcMs.toFixed(1)} ms) to finish in < ${2 * snapshotMs} ms (1x snapshot cost vs 3x+)`,
      );
      assert.deepEqual(unhandled, [], 'must not emit unhandled rejections');
    } finally {
      process.off('unhandledRejection', onUnhandled);
      inst?.unmount();
      tty.dispose();
      useTuiStore.setState(prevState);
    }
  });

  test('2. binding.set, desktop.library.confirm, and libraryRoot-changing config events DO call refreshSnapshot', async () => {
    const prevState = useTuiStore.getState();
    const dir = await temps.make('dedup-library-change');
    const harness = createHarnessHost({ dshHome: dir, snapshotDelayMs: 5, bindingDelayMs: 1, initialLibraryRoot: '/tmp/lib-a' });
    const tty = createPipeTty();
    let inst = null;

    try {
      useTuiStore.setState({
        page: 'library',
        loading: true,
        snapshot: null,
        binding: null,
        desktopConfig: null,
        lastError: null,
        showLaunchpad: false,
        commandPaletteOpen: false,
        toasts: [],
        preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: true },
      });

      inst = render(
        React.createElement(StudyHubTuiApp, { host: harness.host, initialPage: 'library', autoLaunchpad: false }),
        { stdout: tty.stdout, stdin: tty.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
      );

      await waitForCondition(() => !useTuiStore.getState().loading && harness.counts.refreshSnapshot === 1, 'initial boot');

      // (1) binding.set triggers refreshSnapshot
      harness.setSnapshot(makeSnapshot('Deck After binding.set'));
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'binding.set' });
      await waitForCondition(
        () => harness.counts.refreshSnapshot === 2 && useTuiStore.getState().snapshot?.decks?.[0]?.name === 'Deck After binding.set',
        'binding.set snapshot reload',
      );

      // (2) desktop.library.confirm triggers refreshSnapshot
      harness.setSnapshot(makeSnapshot('Deck After confirm'));
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'desktop.library.confirm' });
      await waitForCondition(
        () => harness.counts.refreshSnapshot === 3 && useTuiStore.getState().snapshot?.decks?.[0]?.name === 'Deck After confirm',
        'desktop.library.confirm snapshot reload',
      );

      // (3) desktop.config.save with changed libraryRoot escalates to refreshSnapshot
      harness.setConfig({ libraryRoot: '/tmp/lib-b' });
      harness.setBinding({ root: '/tmp/lib-b' });
      harness.setSnapshot(makeSnapshot('Deck After lib-b'));
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'desktop.config.save' });
      await waitForCondition(
        () =>
          harness.counts.refreshSnapshot === 4 &&
          useTuiStore.getState().snapshot?.decks?.[0]?.name === 'Deck After lib-b' &&
          useTuiStore.getState().desktopConfig?.libraryRoot === '/tmp/lib-b',
        'libraryRoot change snapshot reload',
      );
    } finally {
      inst?.unmount();
      tty.dispose();
      useTuiStore.setState(prevState);
    }
  });

  test('3. error resilience and mid-flight unmount ignore stale results with zero unhandled rejections', async () => {
    const prevState = useTuiStore.getState();
    const dir = await temps.make('dedup-resilience');
    const harness = createHarnessHost({ dshHome: dir, snapshotDelayMs: 5, bindingDelayMs: 1 });
    const unhandled = [];
    const onUnhandled = (err) => unhandled.push(err);
    process.on('unhandledRejection', onUnhandled);
    const tty = createPipeTty();
    let inst = null;

    try {
      useTuiStore.setState({
        page: 'library',
        loading: true,
        snapshot: null,
        binding: null,
        desktopConfig: null,
        lastError: null,
        showLaunchpad: false,
        commandPaletteOpen: false,
        toasts: [],
        preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: true },
      });

      inst = render(
        React.createElement(StudyHubTuiApp, { host: harness.host, initialPage: 'library', autoLaunchpad: false }),
        { stdout: tty.stdout, stdin: tty.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
      );

      await waitForCondition(() => !useTuiStore.getState().loading && harness.counts.refreshSnapshot === 1, 'initial boot');

      // (1) binding.get rejection does not crash or emit unhandledRejection; config still updates
      harness.setConfig({ reasoningEffort: 'high' });
      harness.setBindingGetHandler(async () => {
        throw new Error('transient binding failure');
      });
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'desktop.config.save' });

      await waitForCondition(
        () =>
          useTuiStore.getState().desktopConfig?.reasoningEffort === 'high' &&
          String(useTuiStore.getState().lastError ?? '').includes('transient binding failure'),
        'binding.get rejection handled',
      );

      // (2) getConfig throwing does not crash or emit unhandledRejection
      harness.setGetConfigHandler(() => {
        throw new Error('config read boom');
      });
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'desktop.config.save' });
      await waitForCondition(
        () => String(useTuiStore.getState().lastError ?? '').includes('config read boom'),
        'getConfig throw handled',
      );

      // (3) Unmount mid-flight ignores stale binding.get result
      harness.setGetConfigHandler(null);
      useTuiStore.setState({ lastError: null });
      let resolveStaleBinding = null;
      harness.setBindingGetHandler(
        () =>
          new Promise((resolve) => {
            resolveStaleBinding = resolve;
          }),
      );
      harness.emit({ type: 'tui:config-changed', source: 'tui-host', reason: 'desktop.config.save' });
      await waitForCondition(() => typeof resolveStaleBinding === 'function', 'in-flight binding.get started');

      inst.unmount();
      inst = null;
      resolveStaleBinding({
        ok: true,
        value: { root: '/tmp/stale-root', modelStatus: { ready: true, label: 'Stale' } },
      });
      await new Promise((r) => setTimeout(r, 30));

      assert.notEqual(
        useTuiStore.getState().binding?.root,
        '/tmp/stale-root',
        'stale binding.get result resolving after unmount must be ignored',
      );
      assert.deepEqual(unhandled, [], 'must not emit unhandled rejections');
    } finally {
      process.off('unhandledRejection', onUnhandled);
      inst?.unmount();
      tty.dispose();
      useTuiStore.setState(prevState);
    }
  });
});
