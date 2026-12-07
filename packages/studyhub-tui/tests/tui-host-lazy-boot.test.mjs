// Regression & module-exclusion tests for TUI lazy cold-start boot (#2416):
// Run: node --test packages/studyhub-tui/tests/tui-host-lazy-boot.test.mjs
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { render } from 'ink';
import React from 'react';
import { register, tsImport } from 'tsx/esm/api';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const repoRoot = resolve(pkgRoot, '../..');
const tsxLoaderUrl = pathToFileURL(join(pkgRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const tuiHostUrl = pathToFileURL(join(pkgRoot, 'src', 'host', 'tui-host.ts')).href;

const ACTION_ONLY_DESKTOP_ADAPTERS = [
  'packages/studyhub-desktop/adapters/cli/agy-adapter.mjs',
  'packages/studyhub-desktop/adapters/cli/codex-adapter.mjs',
  'packages/studyhub-desktop/adapters/cli/candidate-paths.mjs',
  'packages/studyhub-desktop/adapters/cli/process-runner.mjs',
  'packages/studyhub-desktop/adapters/http/openai-adapter.mjs',
  'packages/studyhub-desktop/domain/shim-parser.js',
  'packages/studyhub-desktop/application/retrieval-runtime.js',
  'packages/studyhub-desktop/adapters/retrieval/runtime-ports.mjs',
];

const unregisterTsx = register();
after(() => unregisterTsx?.());

const { createTuiHost } = await tsImport('../src/host/tui-host.ts', import.meta.url);
const { StudyHubTuiApp } = await import('../src/App.tsx');
const { useTuiStore, DEFAULT_PREFERENCES } = await import('../src/state/store.ts');

function createLifoCleanup(t) {
  const cleanups = [];
  t.after(async () => {
    let firstError = null;
    for (const fn of [...cleanups].reverse()) {
      try {
        await fn();
      } catch (err) {
        firstError ??= err;
      }
    }
    if (firstError) throw firstError;
  });
  return (fn) => {
    cleanups.push(fn);
  };
}

async function createSandbox(onCleanup, label, desktopConfig = null) {
  const base = await mkdtemp(join(tmpdir(), `studyhub-tui-lazy-${label}-`));
  onCleanup(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const dshHome = join(base, 'dsh-home');
  const home = join(base, 'home');
  const libraryRoot = join(base, 'library');
  await Promise.all([
    mkdir(join(dshHome, 'study'), { recursive: true }),
    mkdir(home, { recursive: true }),
    mkdir(libraryRoot, { recursive: true }),
  ]);
  const configPath = join(dshHome, 'study', 'desktop.json');
  if (desktopConfig !== null) {
    await writeFile(configPath, JSON.stringify(desktopConfig, null, 2), 'utf8');
  }
  return { base, dshHome, home, libraryRoot, configPath };
}

function makeRecordingDiscovery({ agyReady = true, codexReady = true } = {}) {
  const byId = new Map();
  let fullCache = null;
  const probeFor = (id) => {
    if (id === 'agy') {
      return agyReady
        ? { id: 'agy', name: 'Antigravity CLI', supported: true, status: 'ready', executablePath: '/opt/fake/agy', version: '1.5.14', reasonCode: 'ready', reason: 'ready', models: [{ id: 'gemini-4-neon-high' }] }
        : { id: 'agy', name: 'Antigravity CLI', supported: true, status: 'not-installed', executablePath: null, version: null, reasonCode: 'not-installed', reason: '' };
    }
    if (id === 'codex') {
      return codexReady
        ? { id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', executablePath: '/opt/fake/codex', version: '0.170.0', authMethod: 'account', reasonCode: 'ready', reason: 'ready', models: [{ id: 'gpt-5' }] }
        : { id: 'codex', name: 'Codex CLI', supported: true, status: 'not-installed', executablePath: null, version: null, reasonCode: 'not-installed', reason: '' };
    }
    return { id: 'claude', supported: false, status: 'coming-soon', executablePath: null, version: null, reasonCode: 'coming-soon-not-installed', reason: '' };
  };
  const calls = { scan: 0, scanProvider: [] };
  const discovery = {
    calls,
    async scan() {
      calls.scan += 1;
      fullCache = ['agy', 'claude', 'codex'].map((id) => {
        const res = probeFor(id);
        byId.set(id, res);
        return res;
      });
      return fullCache;
    },
    async scanProvider(id) {
      calls.scanProvider.push(id);
      const res = probeFor(id);
      byId.set(id, res);
      return res;
    },
    getCached: () => fullCache || [...byId.values()],
    findReadyPath: (id) => {
      const hit = byId.get(id);
      return hit?.status === 'ready' ? (hit.executablePath || '') : '';
    },
    findReadyAgyPath: () => discovery.findReadyPath('agy'),
    findReadyCodexPath: () => discovery.findReadyPath('codex'),
  };
  return discovery;
}

function createPipeTty() {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = 100;
  stdout.rows = 30;
  stdout.getColorDepth = () => 1;
  return { stdin, stdout, dispose: () => { stdin.destroy(); stdout.destroy(); } };
}

async function waitUntil(predicate, label, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  assert.fail(`Timed out waiting for ${label}`);
}

describe('TUI lazy cold-start boot (#2416)', () => {
  test('1. isolated cold boot with configured OpenAI loads 0 action-only adapters, excludes courses context, and spawns 0 CLI probes', async (t) => {
    const onCleanup = createLifoCleanup(t);
    const sb = await createSandbox(onCleanup, 'module-exclusion', {
      mode: 'openai',
      openai: { providerId: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', apiKey: 'sk-configured-1234' },
    });

    // Place a fake `agy` on PATH that writes a sentinel file if ever spawned.
    const binDir = join(sb.base, 'bin');
    const sentinel = join(sb.base, 'cli-spawned.txt');
    await mkdir(binDir, { recursive: true });
    const fakeAgy = join(binDir, process.platform === 'win32' ? 'agy.cmd' : 'agy');
    await writeFile(
      fakeAgy,
      process.platform === 'win32'
        ? `@echo off\r\necho spawned>>"${sentinel}"\r\necho 1.5.14\r\n`
        : `#!/bin/sh\necho spawned >> ${JSON.stringify(sentinel)}\necho 1.5.14\n`,
      'utf8',
    );
    if (process.platform !== 'win32') await chmod(fakeAgy, 0o755);

    const script = `
      import module from 'node:module';
      import { fileURLToPath } from 'node:url';
      const repoRoot = ${JSON.stringify(repoRoot.replace(/\\/g, '/'))};
      const isWin = process.platform === 'win32';
      const prefix = (isWin ? repoRoot.toLowerCase() : repoRoot) + '/';
      const loaded = new Set();
      module.registerHooks({
        load(url, context, nextLoad) {
          if (url.startsWith('file://')) {
            try {
              const p = fileURLToPath(url).replace(/\\\\/g, '/');
              const cmp = isWin ? p.toLowerCase() : p;
              if (cmp.startsWith(prefix) && !cmp.includes('/node_modules/')) {
                loaded.add(p.slice(prefix.length));
              }
            } catch {}
          }
          return nextLoad(url, context);
        },
      });
      const { createTuiHost } = await import(${JSON.stringify(tuiHostUrl)});
      let host;
      try {
        host = await createTuiHost({
          env: { ...process.env, DSH_HOME: ${JSON.stringify(sb.dshHome)}, PATH: ${JSON.stringify(binDir)} },
          home: ${JSON.stringify(sb.home)},
          libraryRoot: ${JSON.stringify(sb.libraryRoot)},
          launchExternal: () => {},
        });
        const snap = await host.refreshSnapshot();
        const probe = await host.autoProbe;
        const loadedBeforeOpen = [...loaded];
        console.log(JSON.stringify({
          snapOk: Boolean(snap.snapshot) && snap.error === null,
          probeOutcome: probe.outcome,
          probedCount: probe.providers.length,
          loadedBeforeOpen,
        }));
      } finally {
        await host?.dispose?.();
      }
    `;

    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      ['--import', tsxLoaderUrl, '--input-type=module', '-e', script],
      { cwd: repoRoot, timeout: 30_000 },
    );
    assert.equal(stderr.includes('companion.roots.get'), false, `boot must not call companion.roots.get (stderr: ${stderr})`);
    const result = JSON.parse(stdout.trim().split('\n').at(-1));
    assert.equal(result.snapOk, true);
    assert.equal(result.probeOutcome, 'configured');
    assert.equal(result.probedCount, 0, 'configured OpenAI user must not probe CLI providers on boot');
    assert.equal(existsSync(sentinel), false, 'configured OpenAI boot must spawn 0 CLI subprocesses');

    const loadedSet = new Set(result.loadedBeforeOpen);
    assert.equal(
      loadedSet.has('packages/studyhub-desktop/application/desktop-host.js'),
      true,
      'module load hook must record core desktop-host.js so exclusion assertions cannot vacuously pass',
    );
    assert.equal(
      loadedSet.has('lib/contexts/courses/index.js'),
      false,
      'cold boot must not eagerly load lib/contexts/courses/index.js via companion.roots.get',
    );
    const leakedAdapters = ACTION_ONLY_DESKTOP_ADAPTERS.filter((rel) => loadedSet.has(rel));
    assert.deepEqual(leakedAdapters, [], `action-only Desktop adapters leaked into cold boot: ${leakedAdapters.join(', ')}`);
  });

  test('2. openExternal lazily loads shim-parser + companion.roots.get on first miss and caches authorized companion roots', async (t) => {
    const onCleanup = createLifoCleanup(t);
    const sb = await createSandbox(onCleanup, 'companion-open', {
      mode: 'openai',
      openai: { providerId: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', apiKey: 'sk-open-1234' },
    });
    const companionDir = join(sb.base, 'companions', 'week-1');
    await mkdir(companionDir, { recursive: true });
    const lesson1 = join(companionDir, 'lesson1.html');
    const lesson2 = join(companionDir, 'lesson2.html');
    await writeFile(lesson1, '<html><body>L1</body></html>', 'utf8');
    await writeFile(lesson2, '<html><body>L2</body></html>', 'utf8');

    const launched = [];
    const host = await createTuiHost({
      env: { DSH_HOME: sb.dshHome },
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      providerDiscovery: makeRecordingDiscovery(),
      platform: 'darwin',
      launchExternal: (url) => launched.push(url),
    });
    onCleanup(() => host.dispose());

    // HTTP URL lazily loads domain/shim-parser.js and validates cleanly; invalid schemes refused.
    const httpRes = await host.call('app.open', { url: 'https://example.com/guide' });
    assert.equal(httpRes.ok, true, httpRes.error?.message);
    assert.equal(launched.at(-1), 'https://example.com/guide');

    const badRes = await host.call('app.open', { url: 'javascript:alert(1)' });
    assert.equal(badRes.ok, false);
    assert.equal(badRes.error?.code, 'link-refused');

    // Authorize companion folder, then open first HTML file (lazy companion.roots.get refresh).
    const setRoots = await host.call('companion.roots.set', { roots: [companionDir] });
    assert.equal(setRoots.ok, true, setRoots.error?.message);

    const open1 = await host.call('app.open', { url: pathToFileURL(lesson1).href });
    assert.equal(open1.ok, true, open1.error?.message);
    assert.equal(launched.at(-1), pathToFileURL(realpathSync(lesson1)).href);

    // Clear stored roots on disk; second open in the same folder still hits cached trustedCompanionRoots without re-querying.
    const cleared = await host.call('companion.roots.set', { roots: [] });
    assert.equal(cleared.ok, true);
    const open2 = await host.call('app.open', { url: pathToFileURL(lesson2).href });
    assert.equal(open2.ok, true, 'cached trustedCompanionRoots allows subsequent opens without re-querying');
    assert.equal(launched.at(-1), pathToFileURL(realpathSync(lesson2)).href);
  });

  test('3. runAutoProbe skips probes for configured openai/path-pinned agy, warms single provider for codex/pathless agy, and keeps full scan on unconfigured first run', async (t) => {
    const onCleanup = createLifoCleanup(t);
    // 3a) Configured OpenAI -> 0 probes
    const sbOpenAi = await createSandbox(onCleanup, 'probe-openai', {
      mode: 'openai',
      openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', apiKey: 'sk-ds-1111' },
    });
    const dOpenAi = makeRecordingDiscovery();
    const hOpenAi = await createTuiHost({ env: { DSH_HOME: sbOpenAi.dshHome }, home: sbOpenAi.home, libraryRoot: sbOpenAi.libraryRoot, providerDiscovery: dOpenAi, awaitAutoProbe: true, launchExternal: () => {} });
    onCleanup(() => hOpenAi.dispose());
    assert.equal((await hOpenAi.autoProbe).outcome, 'configured');
    assert.equal(dOpenAi.calls.scan, 0);
    assert.deepEqual(dOpenAi.calls.scanProvider, []);

    // 3b) Configured path-pinned agy -> 0 probes
    const sbPinnedAgy = await createSandbox(onCleanup, 'probe-agy-pinned', {
      mode: 'agy',
      agy: { executablePath: '/opt/pinned/agy', model: 'gemini-4-neon-high' },
    });
    const dPinned = makeRecordingDiscovery();
    const hPinned = await createTuiHost({ env: { DSH_HOME: sbPinnedAgy.dshHome }, home: sbPinnedAgy.home, libraryRoot: sbPinnedAgy.libraryRoot, providerDiscovery: dPinned, awaitAutoProbe: true, launchExternal: () => {} });
    onCleanup(() => hPinned.dispose());
    assert.equal((await hPinned.autoProbe).outcome, 'configured');
    assert.equal(dPinned.calls.scan, 0);
    assert.deepEqual(dPinned.calls.scanProvider, []);

    // 3c) Configured pathless agy -> ONLY scanProvider('agy')
    const sbPathlessAgy = await createSandbox(onCleanup, 'probe-agy-pathless', {
      mode: 'agy',
      agy: { executablePath: '', model: 'gemini-4-neon-high' },
    });
    const dPathless = makeRecordingDiscovery();
    const hPathless = await createTuiHost({ env: { DSH_HOME: sbPathlessAgy.dshHome }, home: sbPathlessAgy.home, libraryRoot: sbPathlessAgy.libraryRoot, providerDiscovery: dPathless, awaitAutoProbe: true, launchExternal: () => {} });
    onCleanup(() => hPathless.dispose());
    assert.equal((await hPathless.autoProbe).outcome, 'configured');
    assert.equal(dPathless.calls.scan, 0, 'pathless agy must not trigger full 3-provider scan');
    assert.deepEqual(dPathless.calls.scanProvider, ['agy']);

    // 3d) Configured codex -> ONLY scanProvider('codex')
    const sbCodex = await createSandbox(onCleanup, 'probe-codex', {
      mode: 'codex',
      codex: { executablePath: '/opt/fake/codex', model: 'gpt-5' },
    });
    const dCodex = makeRecordingDiscovery();
    const hCodex = await createTuiHost({ env: { DSH_HOME: sbCodex.dshHome }, home: sbCodex.home, libraryRoot: sbCodex.libraryRoot, providerDiscovery: dCodex, awaitAutoProbe: true, launchExternal: () => {} });
    onCleanup(() => hCodex.dispose());
    assert.equal((await hCodex.autoProbe).outcome, 'configured');
    assert.equal(dCodex.calls.scan, 0, 'configured codex must not trigger full 3-provider scan');
    assert.deepEqual(dCodex.calls.scanProvider, ['codex']);

    // 3e) Unconfigured first run -> full scan auto-selects ready agy, or falls back to openai-env when agy missing
    const sbFreshAgy = await createSandbox(onCleanup, 'probe-fresh-agy');
    const dFreshAgy = makeRecordingDiscovery({ agyReady: true });
    const hFreshAgy = await createTuiHost({ env: { DSH_HOME: sbFreshAgy.dshHome }, home: sbFreshAgy.home, libraryRoot: sbFreshAgy.libraryRoot, providerDiscovery: dFreshAgy, awaitAutoProbe: true, launchExternal: () => {} });
    onCleanup(() => hFreshAgy.dispose());
    assert.equal((await hFreshAgy.autoProbe).outcome, 'agy-selected');
    assert.equal(dFreshAgy.calls.scan, 1);

    const sbFreshEnv = await createSandbox(onCleanup, 'probe-fresh-env');
    const dFreshEnv = makeRecordingDiscovery({ agyReady: false });
    const hFreshEnv = await createTuiHost({ env: { DSH_HOME: sbFreshEnv.dshHome, DEEPSEEK_API_KEY: 'sk-ds-env-9876' }, home: sbFreshEnv.home, libraryRoot: sbFreshEnv.libraryRoot, providerDiscovery: dFreshEnv, awaitAutoProbe: true, launchExternal: () => {} });
    onCleanup(() => hFreshEnv.dispose());
    assert.equal((await hFreshEnv.autoProbe).outcome, 'openai-env');
    assert.equal(dFreshEnv.calls.scan, 1);
  });

  test('4. on-demand OpenAI models, streamComplete, provider rescan, and retrieval runtime load lazily and dispose cleanly', async (t) => {
    const onCleanup = createLifoCleanup(t);
    const sb = await createSandbox(onCleanup, 'on-demand', {
      mode: 'openai',
      openai: { providerId: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', apiKey: 'sk-lazy-5678' },
    });
    const fetchCalls = [];
    const fakeFetch = async (url, init) => {
      fetchCalls.push({ url, method: init?.method || 'GET' });
      if ((init?.method || 'GET') === 'GET') {
        return Response.json({ data: [{ id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' }] });
      }
      return Response.json({ choices: [{ message: { content: 'LAZY_OK' }, finish_reason: 'stop' }] });
    };

    // 4a) Dispose before any lazy retrieval / OpenAI call works cleanly
    const earlyHost = await createTuiHost({
      env: { DSH_HOME: sb.dshHome },
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      fetch: fakeFetch,
      launchExternal: () => {},
    });
    onCleanup(() => earlyHost.dispose());
    assert.equal((await earlyHost.autoProbe).outcome, 'configured');
    await earlyHost.dispose();
    assert.equal(earlyHost.disposed, true);

    // 4b) On-demand OpenAI models, streamComplete, rescanProviders, and retrieval.status all work identically
    const host = await createTuiHost({
      env: { DSH_HOME: sb.dshHome, PATH: '' },
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      fetch: fakeFetch,
      launchExternal: () => {},
    });
    onCleanup(() => host.dispose());

    const models = await host.call('desktop.openai.models', { openai: { baseUrl: 'https://api.openai.com/v1' } });
    assert.equal(models.ok, true, models.error?.message);
    assert.deepEqual(models.value.models, [{ id: 'gpt-4.1-mini', name: 'GPT-4.1 Mini' }]);

    const reply = await host.streamComplete({ system: 'Be brief', prompt: 'Say hi' });
    assert.equal(reply, 'LAZY_OK');
    assert.equal(fetchCalls.length, 2);

    const scanned = await host.rescanProviders(true);
    assert.ok(Array.isArray(scanned) && scanned.length >= 1, 'rescanProviders lazily loads discovery adapters');

    const retrieval = await host.call('retrieval.status', {});
    assert.equal(retrieval.ok, true, retrieval.error?.message);
    assert.equal(retrieval.value.effective, 'builtin');

    await host.dispose();
    assert.equal(host.disposed, true);

    // 4c) Disposing while lazy retrieval load is in flight settles cleanly without unhandled rejections
    const raceHost = await createTuiHost({
      env: { DSH_HOME: sb.dshHome, PATH: '' },
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      launchExternal: () => {},
    });
    onCleanup(() => raceHost.dispose());
    const inFlight = raceHost.call('retrieval.status', {});
    await raceHost.dispose();
    await inFlight;
    assert.equal(raceHost.disposed, true);
  });

  test('5. StudyHubTuiApp starts refreshSnapshot concurrently before prefs load, refreshes localized config on language change, and guards unmount', async (t) => {
    const onCleanup = createLifoCleanup(t);
    const prevState = useTuiStore.getState();
    onCleanup(() => useTuiStore.setState(prevState));

    // 5a) Saved language differs ('en' vs default 'zh'): refreshSnapshot starts BEFORE setLanguage('en'), then localized config & silent sync refresh
    const sbEn = await createSandbox(onCleanup, 'app-concurrent-en');
    await writeFile(join(sbEn.dshHome, 'study', 'tui.json'), JSON.stringify({ theme: 'nord', language: 'en', asciiMode: true }), 'utf8');

    const events = [];
    let currentLang = 'zh';
    const firstSnapGate = Promise.withResolvers();
    onCleanup(() => firstSnapGate.resolve());
    let snapCalls = 0;
    const fakeHostEn = {
      dshHome: sbEn.dshHome,
      autoProbe: Promise.resolve({ outcome: 'configured', providers: [] }),
      setLanguage(l) {
        currentLang = l;
        events.push(`setLanguage:${l}`);
      },
      getConfig: () => ({
        mode: 'openai',
        openai: { providerId: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini', hasKey: true, keyLast4: '1234' },
        agy: { executablePath: '', model: '', effort: '' },
        codex: { executablePath: '', model: '', effort: '' },
        libraryRoot: sbEn.libraryRoot,
        libraryPlaceConfirmed: true,
        reasoningEffort: '',
        providers: [],
        effective: { ready: true, label: currentLang === 'en' ? 'OpenAI · gpt-4.1-mini' : '默认模型 · gpt-4.1-mini', reason: 'ok', provider: 'openai', model: 'gpt-4.1-mini', maxConcurrency: null, defaultConcurrency: null },
        configPath: sbEn.configPath,
        presets: [],
      }),
      async refreshSnapshot() {
        snapCalls += 1;
        events.push(`refreshSnapshot:start:${snapCalls}:${currentLang}`);
        if (snapCalls === 1) await firstSnapGate.promise;
        return {
          snapshot: { decks: [], sources: [], jobs: [], archivedJobs: [], focus: { courses: [] }, inbox: { items: [] } },
          binding: null,
          config: fakeHostEn.getConfig(),
          error: null,
        };
      },
      subscribeEvents: () => () => {},
      call: async () => ({ ok: true, value: {} }),
      rescanProviders: async () => [],
    };

    const ttyEn = createPipeTty();
    onCleanup(() => ttyEn.dispose());
    useTuiStore.setState({
      page: 'library', loading: true, snapshot: null, desktopConfig: null, showLaunchpad: false, commandPaletteOpen: false, toasts: [],
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: true },
    });

    const instEn = render(
      React.createElement(StudyHubTuiApp, { host: fakeHostEn, initialPage: 'library', autoLaunchpad: false }),
      { stdout: ttyEn.stdout, stdin: ttyEn.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
    );
    onCleanup(() => instEn.unmount());

    // Causally prove concurrency: refreshSnapshot:start:1 fires AND prefs hydrate setLanguage('en') while first snapshot is still gated!
    await waitUntil(
      () => events.some((e) => e.startsWith('refreshSnapshot:start:1:')) && events.includes('setLanguage:en'),
      'concurrent initial refreshSnapshot and prefs hydration',
    );
    assert.equal(
      events[0],
      'refreshSnapshot:start:1:zh',
      `syncFromHost must start before async prefs load settles (got order: ${events.join(' -> ')})`,
    );

    firstSnapGate.resolve();
    await waitUntil(
      () => snapCalls >= 2 && useTuiStore.getState().desktopConfig?.effective?.label === 'OpenAI · gpt-4.1-mini',
      'localized config & follow-up snapshot refresh after language change',
    );
    assert.equal(useTuiStore.getState().preferences.language, 'en');
    assert.equal(useTuiStore.getState().preferences.theme, 'nord');
    instEn.unmount();

    // 5b) Saved language matches default ('zh'): refreshSnapshot runs ONCE concurrently, no redundant second call
    const sbZh = await createSandbox(onCleanup, 'app-concurrent-zh');
    await writeFile(join(sbZh.dshHome, 'study', 'tui.json'), JSON.stringify({ theme: 'nord', language: 'zh', asciiMode: true }), 'utf8');
    let zhSnapCalls = 0;
    const zhEvents = [];
    const fakeHostZh = {
      dshHome: sbZh.dshHome,
      autoProbe: Promise.resolve({ outcome: 'configured', providers: [] }),
      setLanguage: (l) => zhEvents.push(`setLanguage:${l}`),
      getConfig: () => null,
      async refreshSnapshot() {
        zhSnapCalls += 1;
        zhEvents.push(`refreshSnapshot:start:${zhSnapCalls}`);
        return {
          snapshot: { decks: [], sources: [], jobs: [], archivedJobs: [], focus: { courses: [] }, inbox: { items: [] } },
          binding: null, config: null, error: null,
        };
      },
      subscribeEvents: () => () => {},
      call: async () => ({ ok: true, value: {} }),
      rescanProviders: async () => [],
    };
    const ttyZh = createPipeTty();
    onCleanup(() => ttyZh.dispose());
    useTuiStore.setState({
      page: 'library', loading: true, snapshot: null, desktopConfig: null, showLaunchpad: false, commandPaletteOpen: false, toasts: [],
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: true },
    });
    const instZh = render(
      React.createElement(StudyHubTuiApp, { host: fakeHostZh, initialPage: 'library', autoLaunchpad: false }),
      { stdout: ttyZh.stdout, stdin: ttyZh.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
    );
    onCleanup(() => instZh.unmount());

    await waitUntil(() => useTuiStore.getState().preferences.theme === 'nord' && !useTuiStore.getState().loading, 'zh concurrent boot');
    assert.equal(zhEvents[0], 'refreshSnapshot:start:1');
    assert.equal(zhSnapCalls, 1, 'same-language boot must not trigger a redundant second refreshSnapshot');
    instZh.unmount();

    // 5c) Unmounting mid-boot cancels post-unmount follow-up refresh & autoProbe side effects
    const gateUnmount = Promise.withResolvers();
    const probeGate = Promise.withResolvers();
    onCleanup(() => {
      gateUnmount.resolve();
      probeGate.resolve({ outcome: 'skipped', providers: [] });
    });
    let unmountSnapCalls = 0;
    const fakeHostUnmount = {
      dshHome: sbEn.dshHome,
      autoProbe: probeGate.promise,
      setLanguage: () => {},
      getConfig: () => null,
      async refreshSnapshot() {
        unmountSnapCalls += 1;
        await gateUnmount.promise;
        return { snapshot: null, binding: null, config: null, error: null };
      },
      subscribeEvents: () => () => {},
      call: async () => ({ ok: true, value: {} }),
      rescanProviders: async () => [],
    };
    const ttyUnmount = createPipeTty();
    onCleanup(() => ttyUnmount.dispose());
    useTuiStore.setState({
      page: 'library', loading: true, snapshot: null, desktopConfig: null, showLaunchpad: false, commandPaletteOpen: false, toasts: [],
      preferences: { ...DEFAULT_PREFERENCES, theme: 'dsh-dark', language: 'zh', asciiMode: true },
    });
    const instUnmount = render(
      React.createElement(StudyHubTuiApp, { host: fakeHostUnmount, initialPage: 'library', autoLaunchpad: false }),
      { stdout: ttyUnmount.stdout, stdin: ttyUnmount.stdin, debug: true, exitOnCtrlC: false, patchConsole: false },
    );
    onCleanup(() => instUnmount.unmount());
    await waitUntil(() => unmountSnapCalls === 1, 'unmount test initial sync start');
    instUnmount.unmount();
    gateUnmount.resolve();
    probeGate.resolve({ outcome: 'agy-selected', agy: { executablePath: '/opt/agy', model: 'm', version: '1.0' }, providers: [] });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    assert.equal(unmountSnapCalls, 1, 'unmounted boot must not trigger follow-up refreshSnapshot');
    assert.equal(useTuiStore.getState().toasts.length, 0, 'unmounted boot must not emit autoProbe toast');
  });
});
