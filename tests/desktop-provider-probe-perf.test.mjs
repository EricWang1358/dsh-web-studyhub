import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { probeCodex, probeCodexAuth } from '../packages/studyhub-desktop/adapters/cli/codex-adapter.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { composeDesktopSidecar } from '../packages/studyhub-desktop/entry/sidecar.mjs';
import { LAZY_ADAPTER_SPECIFIERS, createSidecarAdapterPorts } from '../packages/studyhub-desktop/entry/sidecar-adapters.mjs';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flushMacro = () => new Promise((resolve) => setImmediate(resolve));

async function createCodexHostFixture(t, { versionBarrier = null, authBarrier = null } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-probe-perf-'));
  let hostRef = null;
  // Single teardown hook guarantees host.dispose() releases file watchers before rm(work) runs (node:test t.after is FIFO).
  t.after(async () => {
    await hostRef?.dispose();
    registerHostConcurrencyCap(null);
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  const loaded = await configStore.load();
  await configStore.save({ ...loaded.config, mode: 'codex' });

  let clock = 1_000_000;
  const counts = { version: 0, auth: 0, models: 0 };
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async (id, opts) => (id === 'codex' ? [opts?.customPath || 'C:\\auto\\codex.cmd'] : id === 'agy' ? ['C:\\auto\\agy.exe'] : []),
    probeVersion: async (id) => {
      if (id === 'codex') {
        counts.version += 1;
        if (versionBarrier) { versionBarrier.entered.resolve(); await versionBarrier.release.promise; }
        return { ok: true, version: '0.180.0', reason: '' };
      }
      if (id === 'agy') return { ok: true, version: '1.6.0', reason: '' };
      return { ok: false, reasonCode: 'not-installed' };
    },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }], reason: '' }),
    checkCodexAuth: async () => {
      counts.auth += 1;
      if (authBarrier) { authBarrier.entered.resolve(); await authBarrier.release.promise; }
      return { ok: true, authenticated: true, authMethod: 'account', detail: 'Logged in using ChatGPT' };
    },
    listCodexModels: async () => {
      counts.models += 1;
      return { ok: true, models: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }], reason: '' };
    },
    getCustomPath: (id) => hostRef?.config?.[id]?.executablePath || '',
    ttlMs: 30_000,
    now: () => clock,
    abortableProbes: true,
  });

  const host = await createDesktopHost({
    configStore, providerDiscovery,
    openaiComplete: () => undefined, agyComplete: () => undefined, codexComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(), openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }),
  });
  hostRef = host;
  return { host, providerDiscovery, counts, advance: (ms) => { clock += ms; } };
}

test('provider-discovery and cold-boot binding.get overlap version||auth and version||models deterministically while skipping codex models', async (t) => {
  // 1. Barrier proof on providerDiscovery: Codex (version||auth) and Agy (version||models) launch before either resolves.
  const gates = {
    codexVer: { entered: deferred(), release: deferred() },
    codexAuth: { entered: deferred(), release: deferred() },
    agyVer: { entered: deferred(), release: deferred() },
    agyModels: { entered: deferred(), release: deferred() },
  };
  const started = [];

  const barrierDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['/bin/codex'] : id === 'agy' ? ['/bin/agy'] : []),
    probeVersion: async (id) => {
      started.push(`${id}:version`);
      const gate = id === 'codex' ? gates.codexVer : gates.agyVer;
      gate.entered.resolve();
      await gate.release.promise;
      return { ok: true, version: id === 'codex' ? '0.180.0' : '1.6.0', reason: '' };
    },
    checkCodexAuth: async (_path, opts) => {
      assert.ok(opts?.signal instanceof AbortSignal, 'checkCodexAuth receives AbortSignal');
      started.push('codex:auth');
      gates.codexAuth.entered.resolve();
      await gates.codexAuth.release.promise;
      return { ok: true, authenticated: true, authMethod: 'account', detail: '' };
    },
    listAgyModels: async (_path, opts) => {
      assert.ok(opts?.signal instanceof AbortSignal, 'listAgyModels receives AbortSignal');
      started.push('agy:models');
      gates.agyModels.entered.resolve();
      await gates.agyModels.release.promise;
      return { ok: true, unauthenticated: false, models: [{ id: 'gemini-4', name: 'Gemini 4' }], reason: '' };
    },
    listCodexModels: async () => { started.push('codex:models'); return { ok: true, models: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }], reason: '' }; },
    abortableProbes: true,
  });

  const codexRun = barrierDiscovery.scanProvider('codex', { force: false, includeModels: false });
  const agyRun = barrierDiscovery.scanProvider('agy', { force: false, includeModels: false });
  await Promise.all([gates.codexVer.entered.promise, gates.codexAuth.entered.promise, gates.agyVer.entered.promise, gates.agyModels.entered.promise]);
  assert.deepEqual(
    new Set(started),
    new Set(['codex:version', 'codex:auth', 'agy:version', 'agy:models']),
    'version and auth/models probes must overlap concurrently without waiting sequentially',
  );
  gates.codexAuth.release.resolve();
  gates.codexVer.release.resolve();
  gates.agyModels.release.resolve();
  gates.agyVer.release.resolve();
  const [codexRes, agyRes] = await Promise.all([codexRun, agyRun]);
  assert.equal(codexRes.status, 'ready');
  assert.deepEqual(codexRes.models, []);
  assert.equal(started.includes('codex:models'), false, 'includeModels: false must never call listCodexModels');
  assert.equal(agyRes.status, 'ready');
  assert.equal(agyRes.models.length, 1);

  // 2. Deterministic barrier proof on cold-boot host.call('binding.get'): version && auth overlap before either resolves, models === 0.
  const versionBarrier = { entered: deferred(), release: deferred() };
  const authBarrier = { entered: deferred(), release: deferred() };
  const fx = await createCodexHostFixture(t, { versionBarrier, authBarrier });
  const bindingPromise = fx.host.call('binding.get', {});
  await Promise.all([versionBarrier.entered.promise, authBarrier.entered.promise]);
  assert.deepEqual(fx.counts, { version: 1, auth: 1, models: 0 }, 'binding.get must overlap version||auth and skip listCodexModels');
  authBarrier.release.resolve();
  versionBarrier.release.resolve();
  const binding = await bindingPromise;
  assert.equal(binding.ok, true);
  assert.equal(binding.value.modelStatus.ready, true);
  assert.equal(binding.value.modelVia.billing, 'account');
  assert.deepEqual(fx.counts, { version: 1, auth: 1, models: 0 });

  // 3. Sidecar maybeWarmConfiguredCli passes includeModels: false on codex cold boot (teardown shuts down before rm).
  const work = await mkdtemp(join(tmpdir(), 'studyhub-sidecar-warm-'));
  let sidecar = null;
  t.after(async () => {
    await sidecar?.shutdown();
    await rm(work, { recursive: true, force: true });
  });
  const warmCalls = [];
  sidecar = await composeDesktopSidecar({
    token: randomBytes(32).toString('hex'),
    env: { ...process.env, DSH_HOME: join(work, 'dsh'), STUDYHUB_LIBRARY: join(work, 'lib') },
    loadRuntimeModules: async () => ({
      createConfigStore: () => ({ dshHome: join(work, 'dsh'), configPath: '', load: async () => ({ config: { mode: 'codex', agy: { executablePath: '' }, codex: { executablePath: '' } } }) }),
      createInProcessJobExecutor: () => ({}),
      createDesktopLibraryEvents: () => ({}),
      createProviderDiscovery: () => ({
        scan: async () => [],
        scanProvider: async (id, opts) => { warmCalls.push({ id, opts }); return null; },
        findReadyAgyPath: () => '',
      }),
      createDesktopHost: async () => ({
        config: { mode: 'codex', agy: { executablePath: '' }, codex: { executablePath: '' } },
        call: async () => ({ ok: true, value: {} }),
        subscribeEvents: () => () => {},
        dispose: async () => {},
      }),
    }),
  });
  assert.deepEqual(warmCalls, [{ id: 'codex', opts: { force: false, includeModels: false } }]);
});

test('follow-up Settings scan hydrates Codex models within TTL with 0 extra version/auth spawns, and re-probes on customPath change/clear (#2387), TTL expiry, or force', async (t) => {
  const customCodex = 'D:\\custom\\codex.exe';
  const fx = await createCodexHostFixture(t);

  // Cold boot via binding.get -> 1 version, 1 auth, 0 models
  const coldBinding = await fx.host.call('binding.get', {});
  assert.equal(coldBinding.ok, true);
  assert.equal(coldBinding.value.modelStatus.ready, true);
  assert.deepEqual(fx.counts, { version: 1, auth: 1, models: 0 });
  const unhydratedSnapshot = fx.providerDiscovery.getCached().find((p) => p.id === 'codex');
  assert.deepEqual(unhydratedSnapshot.models, []);

  // Follow-up Settings desktop.config.get({}) within TTL -> hydrates models ONLY (0 extra version/auth, 1 models)
  fx.advance(5_000);
  const settingsCfg = await fx.host.call('desktop.config.get', {});
  assert.equal(settingsCfg.ok, true);
  assert.deepEqual(settingsCfg.value.providers.find((p) => p.id === 'codex').models, [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }]);
  assert.deepEqual(unhydratedSnapshot.models, [], 'hydration must merge models immutably without mutating earlier snapshot');
  assert.deepEqual(fx.counts, { version: 1, auth: 1, models: 1 });

  // Repeated Settings scan within TTL -> 0 extra probes
  const cachedScan = await fx.host.call('desktop.providers.scan', {});
  assert.equal(cachedScan.ok, true);
  assert.equal(cachedScan.value.providers.find((p) => p.id === 'codex').models.length, 1);
  assert.deepEqual(fx.counts, { version: 1, auth: 1, models: 1 });

  // Changing customPath (#2387) within TTL -> binding.get probes without models, then Settings hydrates only models even with warm cached
  await fx.host.call('desktop.config.save', { mode: 'codex', codex: { executablePath: customCodex } });
  assert.equal((await fx.host.call('binding.get', {})).ok, true);
  assert.deepEqual(fx.counts, { version: 2, auth: 2, models: 1 });
  const customSettings = await fx.host.call('desktop.config.get', {});
  assert.equal(customSettings.ok, true);
  assert.equal(customSettings.value.providers.find((p) => p.id === 'codex').executablePath, customCodex);
  assert.equal(customSettings.value.providers.find((p) => p.id === 'codex').models.length, 1);
  assert.deepEqual(fx.counts, { version: 2, auth: 2, models: 2 });

  // Clearing explicit customPath back to '' within TTL (#2387) -> invalidates cache and re-probes auto path
  await fx.host.call('desktop.config.save', { mode: 'codex', codex: { executablePath: '' } });
  const clearedScan = await fx.host.call('desktop.providers.scan', {});
  assert.equal(clearedScan.ok, true);
  assert.equal(clearedScan.value.providers.find((p) => p.id === 'codex').executablePath, 'C:\\auto\\codex.cmd');
  assert.deepEqual(fx.counts, { version: 3, auth: 3, models: 3 });

  // TTL expiry -> full re-probe
  fx.advance(35_000);
  assert.equal((await fx.host.call('desktop.providers.scan', {})).ok, true);
  assert.deepEqual(fx.counts, { version: 4, auth: 4, models: 4 });

  // force: true -> full re-probe even within TTL
  fx.advance(1_000);
  assert.equal((await fx.host.call('desktop.providers.scan', { force: true })).ok, true);
  assert.deepEqual(fx.counts, { version: 5, auth: 5, models: 5 });
});

test('concurrent upgrade, reverse, force-during-hydration, hydration-throw, and unauthenticated races maintain exact spawn counts and cache integrity', async () => {
  // 1. Upgrade race: includeModels: false in flight + concurrent includeModels: true & scan()
  const verGate = deferred();
  const authGate = deferred();
  const modelsGate = deferred();
  const counts = { version: 0, auth: 0, models: 0 };
  const discovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['/bin/codex'] : []),
    probeVersion: async () => { counts.version += 1; await verGate.promise; return { ok: true, version: '0.180.0', reason: '' }; },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => { counts.auth += 1; await authGate.promise; return { ok: true, authenticated: true, authMethod: 'account', detail: '' }; },
    listCodexModels: async () => { counts.models += 1; await modelsGate.promise; return { ok: true, models: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }], reason: '' }; },
    abortableProbes: true,
  });

  const fastPromise = discovery.scanProvider('codex', { force: false, includeModels: false });
  const upgradeProviderPromise = discovery.scanProvider('codex', { force: false, includeModels: true });
  const upgradeScanPromise = discovery.scan({ force: false });
  await flushMacro();
  assert.deepEqual(counts, { version: 1, auth: 1, models: 0 }, 'concurrent upgrade must wait for in-flight probe instead of re-spawning');

  verGate.resolve();
  authGate.resolve();
  assert.deepEqual((await fastPromise).models, []);
  modelsGate.resolve();
  const [upgradedRes, fullProviders] = await Promise.all([upgradeProviderPromise, upgradeScanPromise]);
  assert.deepEqual(upgradedRes.models, [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }]);
  assert.deepEqual(fullProviders.find((p) => p.id === 'codex').models, [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }]);
  assert.deepEqual(counts, { version: 1, auth: 1, models: 1 }, 'exact spawn counts across concurrent upgrade race');

  // 2. Reverse race: includeModels: true in flight + concurrent includeModels: false coalesces
  const revGate = deferred();
  const revCounts = { version: 0, auth: 0, models: 0 };
  const revDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['/bin/codex'] : []),
    probeVersion: async () => { revCounts.version += 1; await revGate.promise; return { ok: true, version: '0.180.0', reason: '' }; },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => { revCounts.auth += 1; return { ok: true, authenticated: true, authMethod: 'account', detail: '' }; },
    listCodexModels: async () => { revCounts.models += 1; return { ok: true, models: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }], reason: '' }; },
  });
  const pFull = revDiscovery.scanProvider('codex', { force: false, includeModels: true });
  const pFast = revDiscovery.scanProvider('codex', { force: false, includeModels: false });
  revGate.resolve();
  const [rFull, rFast] = await Promise.all([pFull, pFast]);
  assert.equal(rFull.models.length, 1);
  assert.equal(rFast.models.length, 1);
  assert.deepEqual(revCounts, { version: 1, auth: 1, models: 1 });

  // 3. force: true arriving during in-flight hydration must NOT coalesce, and seqById prevents stale hydration overwrite
  const staleHydrateEntered = deferred();
  const staleHydrateRelease = deferred();
  const forceCounts = { version: 0, auth: 0, models: 0 };
  const forceDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['/bin/codex'] : []),
    probeVersion: async () => { forceCounts.version += 1; return { ok: true, version: forceCounts.version === 1 ? '0.180.0' : '0.181.0', reason: '' }; },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => { forceCounts.auth += 1; return { ok: true, authenticated: true, authMethod: 'account', detail: '' }; },
    listCodexModels: async () => {
      forceCounts.models += 1;
      if (forceCounts.models === 1) {
        staleHydrateEntered.resolve();
        await staleHydrateRelease.promise;
        return { ok: true, models: [{ id: 'stale-hydrated', name: 'Stale' }], reason: '' };
      }
      return { ok: true, models: [{ id: 'fresh-forced', name: 'Fresh' }], reason: '' };
    },
  });
  await forceDiscovery.scanProvider('codex', { force: false, includeModels: false });
  const staleHydratePromise = forceDiscovery.scanProvider('codex', { force: false, includeModels: true });
  await staleHydrateEntered.promise;
  const forcedRes = await forceDiscovery.scanProvider('codex', { force: true, includeModels: true });
  assert.equal(forcedRes.version, '0.181.0');
  assert.deepEqual(forcedRes.models, [{ id: 'fresh-forced', name: 'Fresh' }]);
  assert.deepEqual(forceCounts, { version: 2, auth: 2, models: 2 });
  staleHydrateRelease.resolve();
  await staleHydratePromise;
  const finalCached = forceDiscovery.getCached().find((p) => p.id === 'codex');
  assert.equal(finalCached.version, '0.181.0', 'stale hydration completion must not overwrite newer forced probe');
  assert.deepEqual(finalCached.models, [{ id: 'fresh-forced', name: 'Fresh' }]);

  // 4. listCodexModels throwing during hydration degrades to ready/empty, cleans up inFlightById, and allows retry
  let throwOnHydrate = true;
  const errDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['/bin/codex'] : []),
    probeVersion: async () => ({ ok: true, version: '0.180.0', reason: '' }),
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: 'account', detail: '' }),
    listCodexModels: async () => {
      if (throwOnHydrate) throw new Error('codex debug models crashed');
      return { ok: true, models: [{ id: 'recovered', name: 'Recovered' }], reason: '' };
    },
  });
  await errDiscovery.scanProvider('codex', { force: false, includeModels: false });
  const degraded = await errDiscovery.scanProvider('codex', { force: false, includeModels: true });
  assert.deepEqual({ status: degraded.status, models: degraded.models }, { status: 'ready', models: [] });
  throwOnHydrate = false;
  const recovered = await errDiscovery.scanProvider('codex', { force: true, includeModels: true });
  assert.deepEqual(recovered.models, [{ id: 'recovered', name: 'Recovered' }]);

  // 5. Unauthenticated Codex never calls listCodexModels regardless of includeModels
  const unauthCounts = { version: 0, auth: 0, models: 0 };
  const unauthDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['/bin/codex'] : []),
    probeVersion: async () => { unauthCounts.version += 1; return { ok: true, version: '0.180.0', reason: '' }; },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [], reason: '' }),
    checkCodexAuth: async () => { unauthCounts.auth += 1; return { ok: false, authenticated: false, detail: 'Not logged in' }; },
    listCodexModels: async () => { unauthCounts.models += 1; return { ok: true, models: [{ id: 'never', name: 'X' }], reason: '' }; },
  });
  assert.equal((await unauthDiscovery.scanProvider('codex', { force: false, includeModels: false })).status, 'unauthenticated');
  assert.equal((await unauthDiscovery.scan({ force: false })).find((p) => p.id === 'codex').status, 'unauthenticated');
  assert.equal((await unauthDiscovery.scanProvider('codex', { force: true, includeModels: true })).status, 'unauthenticated');
  assert.equal(unauthCounts.models, 0, 'unauthenticated Codex must never invoke listCodexModels');
  assert.equal(unauthCounts.version, 2, 'fresh unauthenticated entry within TTL is reused by follow-up scan without re-probing');
});

test('broken-shim or throwing probeVersion aborts secondary probes immediately with 0 unhandled rejections and sidecar-adapters forwards signal', async (t) => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const rejectOnAbort = (signal, msg) => new Promise((_res, rej) => {
    signal.addEventListener('abort', () => rej(new Error(msg)), { once: true });
  });

  // 1. Broken-shim candidate #1 aborts secondary probe and falls through to candidate #2
  const agySignals = new Map();
  const codexSignals = new Map();
  const discovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'agy' ? ['/broken/agy', '/good/agy'] : id === 'codex' ? ['/broken/codex', '/good/codex'] : []),
    probeVersion: async (_id, candidate) => (
      candidate.startsWith('/broken/')
        ? { ok: false, version: null, reasonCode: 'broken-shim', reason: 'broken' }
        : { ok: true, version: '1.9.0', reason: '' }
    ),
    listAgyModels: async (candidate, { signal }) => {
      agySignals.set(candidate, signal);
      if (candidate === '/broken/agy') return rejectOnAbort(signal, 'aborted broken agy models');
      return { ok: true, unauthenticated: false, models: [{ id: 'gemini-good', name: 'Gemini Good' }], reason: '' };
    },
    checkCodexAuth: async (candidate, { signal }) => {
      codexSignals.set(candidate, signal);
      if (candidate === '/broken/codex') return rejectOnAbort(signal, 'aborted broken codex auth');
      return { ok: true, authenticated: true, authMethod: 'account', detail: '' };
    },
    listCodexModels: async () => ({ ok: true, models: [{ id: 'gpt-good', name: 'GPT Good' }], reason: '' }),
    abortableProbes: true,
  });

  const [agy, codex] = await Promise.all([discovery.scanProvider('agy'), discovery.scanProvider('codex')]);
  await flushMacro();
  assert.equal(agy.status, 'ready');
  assert.equal(agy.executablePath, '/good/agy');
  assert.equal(agySignals.get('/broken/agy')?.aborted, true, 'broken agy candidate #1 signal must abort immediately');
  assert.equal(codex.status, 'ready');
  assert.equal(codex.executablePath, '/good/codex');
  assert.equal(codexSignals.get('/broken/codex')?.aborted, true, 'broken codex candidate #1 signal must abort immediately');
  assert.deepEqual(unhandled, []);

  // 2. probeVersion throwing unexpectedly in probeCandidatePair aborts secondary probe cleanly with 0 unhandled rejections
  let thrownSecondarySignal = null;
  const throwingDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'agy' ? ['/crash/agy'] : []),
    probeVersion: async () => { throw new Error('unexpected version crash'); },
    listAgyModels: async (_candidate, { signal }) => {
      thrownSecondarySignal = signal;
      return rejectOnAbort(signal, 'aborted after version throw');
    },
    abortableProbes: true,
  });
  await assert.rejects(() => throwingDiscovery.scanProvider('agy'), /unexpected version crash/);
  await flushMacro();
  assert.equal(thrownSecondarySignal?.aborted, true, 'throwing probeVersion must abort secondary probe');
  assert.deepEqual(unhandled, []);

  // 3. sidecar-adapters forwards optional { signal } through discoveryPorts
  const forwarded = [];
  const ports = createSidecarAdapterPorts({
    mods: {}, env: {}, dshHome: '/tmp/dsh-signal', injectedComplete: null,
    getConfig: () => ({ mode: 'codex' }), getCustomPath: () => '', findReadyAgyPath: () => '', retrievalRuntime: null,
    importModule: async (spec) => {
      if (spec === LAZY_ADAPTER_SPECIFIERS.processRunner) return { createProcessRunner: () => ({ kind: 'runner' }) };
      if (spec === LAZY_ADAPTER_SPECIFIERS.agyAdapter) return { probeAgyModels: async (_r, p, opts) => { forwarded.push(['agy', p, opts?.signal]); return { ok: true, models: [] }; } };
      if (spec === LAZY_ADAPTER_SPECIFIERS.codexAdapter) return { probeCodexAuth: async (_r, p, opts) => { forwarded.push(['codex', p, opts?.signal]); return { ok: true, authenticated: true }; } };
      throw new Error(`unexpected import ${spec}`);
    },
  });
  const sigAgy = new AbortController().signal;
  const sigCodex = new AbortController().signal;
  assert.equal(ports.discoveryPorts.abortableProbes, true, 'sidecar discoveryPorts must opt into abortable parallel probes');
  await ports.discoveryPorts.listAgyModels('/bin/agy', { signal: sigAgy });
  await ports.discoveryPorts.checkCodexAuth('/bin/codex', { signal: sigCodex });
  assert.deepEqual(forwarded, [['agy', '/bin/agy', sigAgy], ['codex', '/bin/codex', sigCodex]]);
});

test('non-abortable callers (default abortableProbes: false) run probeVersion before secondary probes and never launch secondary probes on !ver.ok', async () => {
  const order = [];
  const agyModelsArgs = [];
  const codexAuthArgs = [];
  const verGates = { agy: deferred(), codex: deferred() };

  const discovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'agy' ? ['/broken/agy', '/good/agy'] : id === 'codex' ? ['/broken/codex', '/good/codex'] : []),
    probeVersion: async (id, candidate) => {
      order.push(`${id}:version:${candidate}`);
      if (candidate.startsWith('/broken/')) {
        return { ok: false, version: null, reasonCode: 'broken-shim', reason: 'broken' };
      }
      await verGates[id].promise;
      return { ok: true, version: id === 'agy' ? '1.6.0' : '0.180.0', reason: '' };
    },
    listAgyModels: async (...args) => {
      order.push(`agy:models:${args[0]}`);
      agyModelsArgs.push(args);
      return { ok: true, unauthenticated: false, models: [{ id: 'gemini-4', name: 'Gemini 4' }], reason: '' };
    },
    checkCodexAuth: async (...args) => {
      order.push(`codex:auth:${args[0]}`);
      codexAuthArgs.push(args);
      return { ok: true, authenticated: true, authMethod: 'account', detail: '' };
    },
    listCodexModels: async () => ({ ok: true, models: [], reason: '' }),
  });

  const agyRun = discovery.scanProvider('agy');
  const codexRun = discovery.scanProvider('codex', { includeModels: false });
  await flushMacro();

  assert.deepEqual(agyModelsArgs, [], 'listAgyModels must not start for broken candidate or while probeVersion is in flight');
  assert.deepEqual(codexAuthArgs, [], 'checkCodexAuth must not start for broken candidate or while probeVersion is in flight');

  verGates.agy.resolve();
  verGates.codex.resolve();
  const [agyRes, codexRes] = await Promise.all([agyRun, codexRun]);
  assert.equal(agyRes.status, 'ready');
  assert.equal(agyRes.executablePath, '/good/agy');
  assert.equal(codexRes.status, 'ready');
  assert.equal(codexRes.executablePath, '/good/codex');
  assert.deepEqual(agyModelsArgs, [['/good/agy']], 'listAgyModels runs only for passing candidate without synthetic signal arg');
  assert.deepEqual(codexAuthArgs, [['/good/codex']], 'checkCodexAuth runs only for passing candidate without synthetic signal arg');
  assert.ok(order.indexOf('agy:version:/good/agy') < order.indexOf('agy:models:/good/agy'));
  assert.ok(order.indexOf('codex:version:/good/codex') < order.indexOf('codex:auth:/good/codex'));
});

test('codex-adapter probeCodex overlaps version||auth, aborts auth on !ver.ok or version throw, and probeCodexAuth forwards signal', async (t) => {
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  // 1. Barrier-verified concurrency for probeCodex
  const verEntered = deferred(), verRelease = deferred();
  const authEntered = deferred(), authRelease = deferred();
  const cmds = [];
  const readyRun = probeCodex({
    run: async (req) => {
      const key = req.args.join(' ');
      cmds.push(key);
      if (key === '--version') {
        verEntered.resolve();
        await verRelease.promise;
        return { code: 0, stdout: 'codex-cli 0.180.0\n', stderr: '', timedOut: false, aborted: false, errorCode: null };
      }
      assert.ok(req.signal instanceof AbortSignal, 'probeCodex must pass AbortSignal to probeCodexAuth');
      authEntered.resolve();
      await authRelease.promise;
      return { code: 0, stdout: '', stderr: 'Logged in using ChatGPT', timedOut: false, aborted: false, errorCode: null };
    },
  }, '/bin/codex');
  await Promise.all([verEntered.promise, authEntered.promise]);
  assert.deepEqual(new Set(cmds), new Set(['--version', 'login status']), 'probeCodex must start version and auth concurrently');
  authRelease.resolve();
  verRelease.resolve();
  const ready = await readyRun;
  assert.deepEqual({ ok: ready.ok, status: ready.status, version: ready.version }, { ok: true, status: 'ready', version: '0.180.0' });

  // 2. On !ver.ok, probeCodex aborts auth immediately without awaiting hung auth or leaking unhandled rejections
  let capturedAuthSignal = null;
  const broken = await probeCodex({
    run: async (req) => {
      if (req.args[0] === '--version') {
        return { code: null, stdout: '', stderr: '', timedOut: false, aborted: false, errorCode: 'BROKEN_SHIM', errorMessage: 'missing target' };
      }
      capturedAuthSignal = req.signal;
      return new Promise((_res, rej) => { req.signal.addEventListener('abort', () => rej(new Error('auth aborted')), { once: true }); });
    },
  }, '/broken/codex');
  await flushMacro();
  assert.equal(broken.ok, false);
  assert.equal(broken.status, 'broken-shim');
  assert.equal(capturedAuthSignal?.aborted, true, 'probeCodex must abort login status when --version fails');
  assert.deepEqual(unhandled, []);

  // 3. On unexpected runner throw from --version, probeCodex aborts auth with 0 unhandled rejections
  let thrownAuthSignal = null;
  await assert.rejects(() => probeCodex({
    run: async (req) => {
      if (req.args[0] === '--version') throw new Error('runner boom');
      thrownAuthSignal = req.signal;
      return new Promise((_res, rej) => { req.signal.addEventListener('abort', () => rej(new Error('auth aborted on throw')), { once: true }); });
    },
  }, '/crash/codex'), /runner boom/);
  await flushMacro();
  assert.equal(thrownAuthSignal?.aborted, true, 'probeCodex must abort login status when --version throws');
  assert.deepEqual(unhandled, []);

  // 4. probeCodexAuth forwards caller AbortSignal and treats aborted run as unauthenticated
  const ctrl = new AbortController();
  let seenSignal = null;
  const abortedAuth = await probeCodexAuth({
    run: async (req) => { seenSignal = req.signal; return { code: null, stdout: '', stderr: '', timedOut: false, aborted: true, errorCode: null }; },
  }, '/bin/codex', { signal: ctrl.signal });
  assert.equal(seenSignal, ctrl.signal);
  assert.deepEqual({ ok: abortedAuth.ok, authenticated: abortedAuth.authenticated }, { ok: false, authenticated: false });
});
