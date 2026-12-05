import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';

import { MAX_REQUEST_BYTES as DOC_MAX_REQUEST_BYTES } from '../lib/documents.js';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';
import { MAX_REQUEST_BYTES as SERVER_MAX_REQUEST_BYTES } from '../packages/studyhub-desktop/adapters/http/local-server.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import {
  BOOT_METRIC_KEYS,
  createBootTimer,
  formatBootProfileLine,
  summarizeBootTimings,
} from '../packages/studyhub-desktop/domain/boot-timing.js';
import { composeDesktopSidecar, runSidecarMain } from '../packages/studyhub-desktop/entry/sidecar.mjs';
import { diagnosticText } from '../ui/diagnostics.js';
import { BOOT_PERFORMANCE_KEYS, createPerformanceLog } from '../ui/session-performance.js';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';
import { until } from './helpers/wait.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function createHostFixture(t, { mode = 'openai', agyExecutablePath = '', agyDelayMs = 0, getBootTimings = null } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-boot-timing-'));
  t.after(async () => {
    registerHostConcurrencyCap(null);
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  if (mode !== 'openai' || agyExecutablePath) {
    const loaded = await configStore.load();
    await configStore.save({
      ...loaded.config,
      mode,
      agy: { ...loaded.config.agy, ...(agyExecutablePath ? { executablePath: agyExecutablePath } : {}) },
    });
  }
  const counts = { scanCalls: 0, candidateIds: [], versionIds: [], agyModels: 0, codexAuth: 0, codexModels: 0 };
  const baseDiscovery = createProviderDiscovery({
    listCandidates: async (id) => {
      counts.candidateIds.push(id);
      if (id === 'agy') return ['C:\\fake\\agy.exe'];
      if (id === 'codex') return ['C:\\fake\\codex.cmd'];
      return [];
    },
    probeVersion: async (id) => {
      counts.versionIds.push(id);
      if (id === 'agy' && agyDelayMs > 0) await new Promise((r) => setTimeout(r, agyDelayMs));
      return { ok: true, version: id === 'codex' ? '0.170.0' : '1.5.18', reason: '' };
    },
    listAgyModels: async () => {
      counts.agyModels += 1;
      return { ok: true, unauthenticated: false, models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }], reason: '' };
    },
    checkCodexAuth: async () => {
      counts.codexAuth += 1;
      return { ok: true, authenticated: true, authMethod: 'account', detail: '' };
    },
    listCodexModels: async () => {
      counts.codexModels += 1;
      return { ok: true, models: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }], reason: '' };
    },
  });
  const providerDiscovery = Object.freeze({
    ...baseDiscovery,
    scan: async (opts) => {
      counts.scanCalls += 1;
      return baseDiscovery.scan(opts);
    },
  });
  const host = await createDesktopHost({
    configStore,
    providerDiscovery,
    openaiComplete: () => undefined,
    agyComplete: () => undefined,
    codexComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }),
    studyCliPath: join(work, 'study-cli.mjs'),
    studyNodePath: process.execPath,
    getBootTimings,
  });
  t.after(() => host.dispose());
  return { host, counts, work, providerDiscovery };
}

test('domain boot-timing enforces whitelisted monotonic deltas, retry reset, stale-attempt guard, key parity, and zero PII', () => {
  assert.deepEqual(BOOT_PERFORMANCE_KEYS, BOOT_METRIC_KEYS, 'session-performance whitelist must match domain boot-timing keys');

  let clock = 1000;
  const timer = createBootTimer({ now: () => clock, attempt: 0 });
  clock = 1012.4;
  timer.mark('bootstrapReadyMs', { attempt: 0 });
  clock = 950; // negative clock skew must be dropped
  timer.mark('bootMetaReadyMs', { attempt: 0 });
  clock = 1045.6;
  timer.mark('bootMetaReadyMs', { attempt: 0 });
  timer.mark('secretPathLeak', { attempt: 0 });
  timer.merge({
    serverListeningMs: 14.2,
    hostReadyMs: 210.7,
    evilPath: '/home/student/secret.pdf',
    negativeMs: -5,
    appMountedMs: Number.NaN,
  }, { attempt: 0 });

  assert.deepEqual(timer.snapshot(), {
    bootstrapReadyMs: 12,
    bootMetaReadyMs: 46,
    serverListeningMs: 14,
    hostReadyMs: 211,
  });

  clock = 2000;
  timer.reset(1);
  assert.deepEqual(timer.snapshot(), {});

  clock = 2050;
  timer.mark('appMountedMs', { attempt: 0 });
  timer.merge({ hostReadyMs: 999 }, { attempt: 0 });
  assert.deepEqual(timer.snapshot(), {});

  timer.mark('bootstrapReadyMs', { attempt: 1 });
  clock = 2080;
  timer.mark('appMountedMs', { attempt: 1 });
  assert.deepEqual(timer.snapshot(), { bootstrapReadyMs: 50, appMountedMs: 80 });

  const sanitized = summarizeBootTimings({
    serverListeningMs: 18.8,
    firstInteractiveMs: 320,
    hostReadyMs: -1,
    importsLoadedMs: Infinity,
    token: 'sk-secret-123',
    path: 'C:\\Users\\student\\notes.pdf',
  });
  assert.deepEqual(sanitized, { serverListeningMs: 19, firstInteractiveMs: 320 });

  const line = formatBootProfileLine(sanitized);
  assert.match(line, /serverListeningMs=19/);
  assert.match(line, /firstInteractiveMs=320/);
  assert.doesNotMatch(line, /sk-secret|student|notes\.pdf/);
});

test('desktop.boot and desktop.config.get({ scan: false }) return boot metadata immediately with zero CLI scans while default desktop.config.get({}) keeps scanning', async (t) => {
  const { host, counts, work } = await createHostFixture(t, {
    mode: 'agy',
    agyDelayMs: 400,
    getBootTimings: () => ({ serverListeningMs: 11, importsLoadedMs: 120, hostReadyMs: 145, sidecarReadyMs: 145, leak: '/tmp/secret' }),
  });

  const t0 = performance.now();
  const bootRes = await host.call('desktop.boot', { uiLanguage: 'zh' });
  const bootElapsedMs = performance.now() - t0;

  assert.equal(bootRes.ok, true);
  assert.equal(counts.scanCalls, 0, 'desktop.boot must never trigger providerDiscovery.scan');
  assert.equal(counts.versionIds.length, 0, 'desktop.boot must never spawn CLI probes');
  assert.ok(bootElapsedMs < 250, `desktop.boot should bypass the 400ms CLI probe, took ${bootElapsedMs.toFixed(1)}ms`);
  assert.equal(bootRes.value.effective.maxConcurrency, 2);
  assert.equal(bootRes.value.effective.defaultConcurrency, 1);
  assert.equal(bootRes.value.studyCliPath, join(work, 'study-cli.mjs'));
  assert.equal(bootRes.value.studyNodePath, process.execPath);
  assert.deepEqual(bootRes.value.bootTimings, {
    serverListeningMs: 11,
    importsLoadedMs: 120,
    hostReadyMs: 145,
    sidecarReadyMs: 145,
  });

  const fastCfg = await host.call('desktop.config.get', { scan: false });
  assert.equal(fastCfg.ok, true);
  assert.equal(counts.scanCalls, 0, 'desktop.config.get({ scan: false }) must not scan');
  assert.equal(fastCfg.value.effective.maxConcurrency, 2);

  const fullCfg = await host.call('desktop.config.get', {});
  assert.equal(fullCfg.ok, true);
  assert.equal(counts.scanCalls, 1, 'default desktop.config.get({}) still runs providerDiscovery.scan for Settings');
  assert.ok(fullCfg.value.providers.some((p) => p.id === 'agy' && p.status === 'ready'));
});

test('cold-start binding.get warms only the configured CLI before computing route/modelStatus and skips scans when agy path is saved', async (t) => {
  // 1. Codex mode with empty executablePath: probes only codex (never agy), returns ready route + modelStatus
  const codexFx = await createHostFixture(t, { mode: 'codex', agyDelayMs: 600 });
  assert.equal(typeof codexFx.providerDiscovery.scanProvider, 'function');
  const t0 = performance.now();
  const codexBinding = await codexFx.host.call('binding.get', {});
  const elapsedMs = performance.now() - t0;

  assert.equal(codexBinding.ok, true);
  assert.equal(codexFx.counts.scanCalls, 0, 'codex binding.get must use targeted scanProvider instead of full scan');
  assert.deepEqual(codexFx.counts.versionIds, ['codex'], 'only codex CLI should be probed');
  assert.equal(codexFx.counts.agyModels, 0, 'agy must never be probed for codex binding.get');
  assert.ok(elapsedMs < 350, `codex binding.get should skip 600ms agy probe, took ${elapsedMs.toFixed(1)}ms`);
  assert.equal(codexBinding.value.modelVia.kind, 'cli');
  assert.equal(codexBinding.value.modelVia.billing, 'account');
  assert.equal(codexBinding.value.route?.provider, 'codex');
  assert.equal(codexBinding.value.modelStatus.ready, true, 'codex binding.get computes modelStatus after warming codex');

  // 2. Agy mode with empty executablePath: probes only agy (never codex), returns ready route + modelStatus
  const agyEmptyFx = await createHostFixture(t, { mode: 'agy' });
  const agyEmptyBinding = await agyEmptyFx.host.call('binding.get', {});
  assert.equal(agyEmptyBinding.ok, true);
  assert.deepEqual(agyEmptyFx.counts.versionIds, ['agy'], 'empty-path agy binding.get probes agy alone');
  assert.equal(agyEmptyBinding.value.route?.provider, 'agy');
  assert.equal(agyEmptyBinding.value.modelStatus.ready, true);

  // 3. Agy mode with explicit saved executablePath: zero CLI scans on binding.get
  const agySavedFx = await createHostFixture(t, { mode: 'agy', agyExecutablePath: 'C:\\custom\\agy.exe' });
  const agySavedBinding = await agySavedFx.host.call('binding.get', {});
  assert.equal(agySavedBinding.ok, true);
  assert.deepEqual(agySavedFx.counts.versionIds, [], 'saved-path agy binding.get needs zero CLI probes');
  assert.equal(agySavedBinding.value.route?.provider, 'agy');
  assert.equal(agySavedBinding.value.modelStatus.ready, true);
});

test('DesktopRoot runs Tauri bootstrap + event listeners in parallel, uses zero-scan desktop.boot, handles fallback & retry, and records boot telemetry', async () => {
  const origFetch = globalThis.fetch;
  const origTauri = globalThis.__TAURI_INTERNALS__;
  const desktopStubPlugin = {
    name: 'boot-timing-desktop-stub',
    setup(builder) {
      builder.onResolve({ filter: /^react-dom\/client$/ }, () => ({ path: 'react-dom/client', namespace: 'boot-stub' }));
      builder.onLoad({ filter: /^react-dom\/client$/, namespace: 'boot-stub' }, () => ({
        contents: 'export const createRoot = () => ({ render() {} });',
        loader: 'js',
      }));
      builder.onResolve({ filter: /^\.\/App\.jsx$/ }, (args) => (
        args.importer.endsWith('desktop.jsx') ? { path: 'App.jsx', namespace: 'boot-stub' } : null
      ));
      builder.onLoad({ filter: /^App\.jsx$/, namespace: 'boot-stub' }, () => ({
        contents: 'export default function StubApp() { return null; }',
        loader: 'js',
      }));
    },
  };

  try {
    await withBrowserGlobals(async () => {
      const ui = await loadInteractiveUi(`
        export { DesktopRoot } from './ui/desktop.jsx';
        export { loadBootstrapInfo, syncDesktopConcurrency } from './ui/desktop/ipc.js';
        export { sessionPerformance } from './ui/session-performance.js';
      `, { plugins: [desktopStubPlugin] });

      const bootDeferred = deferred();
      const restartDeferred = deferred();
      const crashDeferred = deferred();
      const startedCalls = [];
      let nextCbId = 1;
      globalThis.__TAURI_INTERNALS__ = {
        transformCallback: () => nextCbId++,
        unregisterCallback: () => {},
        invoke: (cmd, args) => {
          const tag = cmd === 'plugin:event|listen' ? `listen:${args.event}` : cmd;
          startedCalls.push(tag);
          if (cmd === 'get_bootstrap_info') return bootDeferred.promise;
          if (cmd === 'plugin:event|listen' && args.event === 'desktop-sidecar-restarted') return restartDeferred.promise;
          if (cmd === 'plugin:event|listen' && args.event === 'desktop-sidecar-crashed') return crashDeferred.promise;
          return Promise.resolve();
        },
      };

      const rpcActions = [];
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        rpcActions.push(body);
        if (body.action === 'desktop.boot') {
          return new Response(JSON.stringify({
            ok: true,
            value: {
              effective: { ready: true, label: 'agy', reason: 'ok', maxConcurrency: 2, defaultConcurrency: 1 },
              studyCliPath: '/opt/studyhub/study-cli.mjs',
              studyNodePath: '/opt/studyhub/node',
              bootTimings: { serverListeningMs: 12, importsLoadedMs: 110, hostReadyMs: 140, sidecarReadyMs: 140 },
            },
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (body.action === 'snapshot') {
          return new Response(JSON.stringify({ ok: true, value: { decks: [], sources: [] } }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
      };

      let capturedHost = null;
      let settledSnapshots = 0;
      let snapshotError;
      function FakeApp({ call, host }) {
        capturedHost = host;
        ui.React.useEffect(() => {
          void call('snapshot', {}).then(() => { settledSnapshots += 1; }, (error) => { snapshotError = error; });
        }, [call]);
        return ui.React.createElement('div', { 'data-ready-app': '1' }, 'App Ready');
      }
      const waitForSnapshot = (mounted, count) => until(async () => {
        await mounted.flush();
        if (snapshotError) throw snapshotError;
        return settledSnapshots >= count;
      }, `desktop snapshot ${count} after mounting`, { timeoutMs: 10_000 });

      const mounted = ui.mount(() => ui.React.createElement(ui.exports.DesktopRoot, { AppComponent: FakeApp }));
      try {
        await mounted.flush(4);
        assert.deepEqual(
          new Set(startedCalls),
          new Set(['get_bootstrap_info', 'listen:desktop-sidecar-restarted', 'listen:desktop-sidecar-crashed']),
          'loadBootstrapInfo and both listenTauriEvent calls must start concurrently before any resolves',
        );

        bootDeferred.resolve({
          baseUrl: 'http://127.0.0.1:4567',
          token: 'token-0123456789abcdef',
          installFlavor: 'nsis',
          windowReadyMs: 95,
        });
        restartDeferred.resolve(1);
        crashDeferred.resolve(2);
        await waitForSnapshot(mounted, 1);

        assert.match(mounted.text(), /App Ready/);
        const bootCall = rpcActions.find((a) => a.action === 'desktop.boot');
        assert.ok(bootCall, 'DesktopRoot calls fast desktop.boot');
        assert.ok(bootCall.args?.uiLanguage === 'zh' || bootCall.args?.uiLanguage === 'en', 'desktop.boot forwards uiLanguage');
        assert.ok(!rpcActions.some((a) => a.action === 'desktop.config.get'), 'DesktopRoot must never call blocking desktop.config.get({})');
        assert.equal(capturedHost.maxConcurrency, 2);
        assert.equal(capturedHost.defaultConcurrency, 1);
        assert.equal(capturedHost.studyCliPath, '/opt/studyhub/study-cli.mjs');
        assert.equal(capturedHost.studyNodePath, '/opt/studyhub/node');

        const bootSummary = ui.exports.sessionPerformance.summary().boot;
        assert.equal(bootSummary.windowReadyMs, 95);
        assert.equal(bootSummary.serverListeningMs, 12);
        assert.equal(bootSummary.hostReadyMs, 140);
        assert.equal(typeof bootSummary.bootstrapReadyMs, 'number');
        assert.equal(typeof bootSummary.bootMetaReadyMs, 'number');
        assert.equal(typeof bootSummary.appMountedMs, 'number');
        assert.equal(typeof bootSummary.firstInteractiveMs, 'number');
      } finally {
        mounted.unmount();
        ui.exports.syncDesktopConcurrency(null);
      }

      let bootTries = 0;
      const fallbackRpcActions = [];
      globalThis.__TAURI_INTERNALS__ = {
        transformCallback: () => nextCbId++,
        unregisterCallback: () => {},
        invoke: async (cmd) => {
          if (cmd === 'get_bootstrap_info') {
            bootTries += 1;
            if (bootTries === 1) throw new Error('sidecar restarting');
            return { baseUrl: 'http://127.0.0.1:4568', token: 'token-0123456789abcdef' };
          }
          return 1;
        },
      };
      globalThis.fetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        fallbackRpcActions.push(body);
        if (body.action === 'desktop.boot') {
          return new Response(JSON.stringify({ ok: false, error: 'transient boot meta failure', code: 'internal' }), { status: 500 });
        }
        return new Response(JSON.stringify({ ok: true, value: {} }), { status: 200 });
      };

      const mountedRetry = ui.mount(() => ui.React.createElement(ui.exports.DesktopRoot, { AppComponent: FakeApp }));
      try {
        await mountedRetry.flush(8);
        assert.match(mountedRetry.text(), /桌面版启动失败|Desktop startup failed/);
        const retryBtn = mountedRetry.findAll((node) => node.type === 'button' && /重试|Retry/.test(textOf(node)))[0];
        assert.ok(retryBtn, 'retry button shown after bootstrap error');
        click(retryBtn);
        await waitForSnapshot(mountedRetry, 2);

        assert.match(mountedRetry.text(), /App Ready/, 'App still mounts when desktop.boot degrades gracefully');
        assert.ok(!fallbackRpcActions.some((a) => a.action === 'desktop.config.get'), 'fallback must never fall back to blocking desktop.config.get({})');
        const retryBoot = ui.exports.sessionPerformance.summary().boot;
        assert.equal(retryBoot.windowReadyMs, undefined, 'retry clears stale metrics from earlier session');
        assert.equal(typeof retryBoot.appMountedMs, 'number');
      } finally {
        mountedRetry.unmount();
        ui.exports.syncDesktopConcurrency(null);
      }
    }, {
      document: { getElementById: () => null },
    });
  } finally {
    globalThis.fetch = origFetch;
    if (origTauri === undefined) delete globalThis.__TAURI_INTERNALS__;
    else globalThis.__TAURI_INTERNALS__ = origTauri;
  }
});

test('local-server MAX_REQUEST_BYTES stays synchronized with lib/documents.js without pulling lib/documents.js', () => {
  assert.equal(SERVER_MAX_REQUEST_BYTES, DOC_MAX_REQUEST_BYTES);
});

async function makeFakeRuntimeModules(counts) {
  return {
    createConfigStore: () => ({ dshHome: '', configPath: '', load: async () => ({ config: { mode: 'openai', agy: { executablePath: '' }, codex: { executablePath: '' } } }) }),
    createProcessRunner: () => ({}),
    createInProcessJobExecutor: () => ({}),
    createRetrievalRuntime: () => ({ dispose: async () => {} }),
    createRetrievalRuntimePorts: () => ({}),
    createDesktopLibraryEvents: () => ({}),
    createProviderDiscovery: () => ({
      scan: async () => { counts.cliScans += 1; return []; },
      scanProvider: async () => { counts.cliScans += 1; return null; },
      findReadyAgyPath: () => '',
    }),
    createAgyWarm: () => ({ sync() {}, dispose: async () => {} }),
    createDesktopHost: async ({ getBootTimings }) => {
      counts.hostCreates += 1;
      return {
        config: { mode: 'openai', agy: { executablePath: '' }, codex: { executablePath: '' } },
        call: async (action) => ({
          ok: true,
          value: action === 'desktop.boot' ? { bootTimings: getBootTimings() } : { ok: true, action },
        }),
        subscribeEvents: () => () => {},
        dispose: async () => { counts.hostDisposes += 1; },
      };
    },
  };
}

function readFirstLine(stream) {
  return new Promise((resolveLine) => {
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      stream.off('data', onData);
      resolveLine(buf.slice(0, nl));
    };
    stream.on('data', onData);
  });
}

test('runSidecarMain emits {"port":N} while deferred imports are still blocked, queues 0ms RPC/SSE cleanly, and handles mid-import EOF, early EOF, default runtime, and HTTP 503 failure', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-sidecar-boot-'));
  const home = join(work, 'home');
  const library = join(work, 'library');
  await Promise.all([mkdir(home, { recursive: true }), mkdir(library, { recursive: true })]);
  t.after(() => rm(work, { recursive: true, force: true }));
  const token = randomBytes(32).toString('hex');

  // 1. Barrier-controlled deferred load: handshake emits BEFORE barrier releases; 0ms /api/call + /api/events resolve HTTP 200
  const gate = deferred();
  const counts = { hostCreates: 0, hostDisposes: 0, cliScans: 0 };
  const stdin1 = new PassThrough();
  const stdout1 = new PassThrough();
  const stderr1 = new PassThrough();
  let stderr1Text = '';
  stderr1.on('data', (chunk) => { stderr1Text += chunk.toString('utf8'); });
  const exit1 = deferred();
  const linePromise = readFirstLine(stdout1);

  const main1Promise = runSidecarMain({
    argv: [],
    env: { ...process.env, DSH_HOME: home, STUDYHUB_LIBRARY: library, STUDYHUB_BOOT_PROFILE: '1' },
    stdin: stdin1,
    stdout: stdout1,
    stderr: stderr1,
    onExit: (code) => exit1.resolve(code),
    loadRuntimeModules: async () => {
      await gate.promise;
      return makeFakeRuntimeModules(counts);
    },
  });
  stdin1.write(`${JSON.stringify({ token })}\n`);
  const sidecar1 = await main1Promise;
  t.after(() => sidecar1.shutdown());

  const handshake1 = JSON.parse(await linePromise);
  assert.ok(Number.isInteger(handshake1.port) && handshake1.port > 0);
  assert.equal(counts.hostCreates, 0, '{"port":N} must emit while loadRuntimeModules is still blocked on the barrier');

  const baseUrl1 = `http://127.0.0.1:${handshake1.port}`;
  const sseAbort = new AbortController();
  const callBootPromise = fetch(`${baseUrl1}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'desktop.boot', args: {} }),
  });
  const callBindingPromise = fetch(`${baseUrl1}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'binding.get', args: {} }),
  });
  const ssePromise = fetch(`${baseUrl1}/api/events`, {
    headers: { 'X-Study-Token': token },
    signal: sseAbort.signal,
  });

  gate.resolve();
  const [bootRes, bindingRes, sseRes] = await Promise.all([callBootPromise, callBindingPromise, ssePromise]);
  assert.equal(bootRes.status, 200);
  const bootJson = await bootRes.json();
  assert.equal(bootJson.ok, true);
  assert.ok(bootJson.value.bootTimings.serverListeningMs <= bootJson.value.bootTimings.hostReadyMs);
  assert.equal(bindingRes.status, 200);
  assert.equal((await bindingRes.json()).ok, true);
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body.getReader();
  const firstChunk = new TextDecoder().decode((await reader.read()).value);
  assert.match(firstChunk, /event: ready/);
  sseAbort.abort();
  await reader.cancel().catch(() => {});

  stdin1.end();
  assert.equal(await exit1.promise, 0);
  assert.equal(counts.hostDisposes, 1);
  assert.match(stderr1Text, /\[studyhub-desktop\] boot-profile .*serverListeningMs=/);

  // 2. Mid-import stdin EOF shuts down cleanly without running createDesktopHost or spawning CLI warmup
  const midGate = deferred();
  const midCounts = { hostCreates: 0, hostDisposes: 0, cliScans: 0 };
  const stdin2 = new PassThrough();
  const stdout2 = new PassThrough();
  const stderr2 = new PassThrough();
  const exit2 = deferred();
  const line2 = readFirstLine(stdout2);
  const main2Promise = runSidecarMain({
    argv: [],
    env: { ...process.env, DSH_HOME: home, STUDYHUB_LIBRARY: library },
    stdin: stdin2,
    stdout: stdout2,
    stderr: stderr2,
    onExit: (code) => exit2.resolve(code),
    loadRuntimeModules: async () => {
      await midGate.promise;
      return makeFakeRuntimeModules(midCounts);
    },
  });
  stdin2.write(`${JSON.stringify({ token })}\n`);
  await main2Promise;
  await line2;
  await new Promise((r) => setImmediate(r)); // kickstart starts loadRuntimeModules
  stdin2.end();
  midGate.resolve();
  assert.equal(await exit2.promise, 0);
  assert.equal(midCounts.hostCreates, 0, 'mid-import shutdown must skip createDesktopHost');
  assert.equal(midCounts.cliScans, 0, 'mid-import shutdown must never trigger CLI warmup');

  // 3. Early EOF delivered in the same tick as the handshake line exits cleanly instead of orphaning
  const stdin3 = new PassThrough();
  const stdout3 = new PassThrough();
  const stderr3 = new PassThrough();
  const exit3 = deferred();
  const main3Promise = runSidecarMain({
    argv: [],
    env: { ...process.env, DSH_HOME: home, STUDYHUB_LIBRARY: library },
    stdin: stdin3,
    stdout: stdout3,
    stderr: stderr3,
    onExit: (code) => exit3.resolve(code),
    loadRuntimeModules: async () => makeFakeRuntimeModules({ hostCreates: 0, hostDisposes: 0, cliScans: 0 }),
  });
  stdin3.end(`${JSON.stringify({ token })}\n`);
  await main3Promise;
  assert.equal(await exit3.promise, 0, 'early EOF right after handshake line must trigger clean shutdown');

  // 4. Real composeDesktopSidecar({ deferHost: true }) exercising default loadDefaultRuntimeModules + STUDYHUB_BOOT_PROFILE=1
  const realStderr = new PassThrough();
  let realStderrText = '';
  realStderr.on('data', (chunk) => { realStderrText += chunk.toString('utf8'); });
  const realSidecar = await composeDesktopSidecar({
    token,
    deferHost: true,
    stderr: realStderr,
    env: { ...process.env, DSH_HOME: home, STUDYHUB_LIBRARY: library, STUDYHUB_BOOT_PROFILE: '1' },
  });
  t.after(() => realSidecar.shutdown());
  realSidecar.kickstart();
  const realBoot = await fetch(`${realSidecar.baseUrl}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'desktop.boot', args: {} }),
  });
  assert.equal(realBoot.status, 200);
  const realBootJson = await realBoot.json();
  assert.equal(realBootJson.ok, true);
  assert.ok(realBootJson.value.bootTimings.serverListeningMs <= realBootJson.value.bootTimings.hostReadyMs);
  assert.match(realStderrText, /\[studyhub-desktop\] boot-profile .*serverListeningMs=/);
  await realSidecar.shutdown();

  // 5. Failure path: if deferred host init rejects, /api/call and /api/events return HTTP 503 host-init-failed
  const failStderr = new PassThrough();
  const failing = await composeDesktopSidecar({
    token,
    deferHost: true,
    stderr: failStderr,
    env: { ...process.env, DSH_HOME: home, STUDYHUB_LIBRARY: library },
    loadRuntimeModules: async () => { throw new Error('simulated runtime load failure'); },
  });
  t.after(() => failing.shutdown());
  const failCall = await fetch(`${failing.baseUrl}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'desktop.boot', args: {} }),
  });
  assert.equal(failCall.status, 503);
  const failJson = await failCall.json();
  assert.equal(failJson.ok, false);
  assert.equal(failJson.code, 'host-init-failed');
  const failEvents = await fetch(`${failing.baseUrl}/api/events`, { headers: { 'X-Study-Token': token } });
  assert.equal(failEvents.status, 503);
  await failing.shutdown();
});

test('sessionPerformance.recordBoot and diagnosticText render a compact PII-free Boot timing line only when present', () => {
  const log = createPerformanceLog();
  assert.equal(log.summary().boot, null);

  const withoutBoot = diagnosticText({ edition: 'desktop', language: 'en', page: 'library', session: log.summary() });
  assert.doesNotMatch(withoutBoot, /Boot timing/);

  log.recordBoot({
    windowReadyMs: 120.4,
    serverListeningMs: 18,
    importsLoadedMs: 240,
    hostReadyMs: 270,
    sidecarReadyMs: 270,
    bootstrapReadyMs: 14,
    bootMetaReadyMs: 28,
    appMountedMs: 31,
    firstInteractiveMs: 165,
    userPath: 'C:\\Users\\student\\Desktop\\midterm.pdf',
    secretToken: 'sk-proj-secret123456',
    negativeMs: -42,
  });

  const summary = log.summary();
  assert.equal(summary.boot.serverListeningMs, 18);
  assert.equal(summary.boot.firstInteractiveMs, 165);
  assert.equal(summary.boot.userPath, undefined);
  assert.equal(summary.boot.secretToken, undefined);

  const zhText = diagnosticText({ edition: 'desktop', language: 'zh', page: 'library', session: summary });
  assert.match(zhText, /Boot timing 启动耗时 \(ms\):/);
  assert.match(zhText, /server 18/);
  assert.match(zhText, /interactive 165/);
  assert.doesNotMatch(zhText, /midterm\.pdf|student|sk-proj|negativeMs/);

  const enText = diagnosticText({
    edition: 'desktop',
    language: 'en',
    page: 'library',
    session: {
      ...summary,
      boot: { ...summary.boot, forgedPath: '/home/student/private.docx', hostReadyMs: -99 },
    },
  });
  assert.match(enText, /Boot timing \(ms\):/);
  assert.doesNotMatch(enText, /[\u3400-\u9fff]/, 'English diagnosticText has zero Chinese characters');
  assert.doesNotMatch(enText, /private\.docx|student|forgedPath|-99/);
});
