import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';

async function createRefreshFixture(t, {
  initialConfig = null,
  codexState = () => ({ installed: false, authenticated: false, authMethod: 'account' }),
  agyState = () => ({ installed: false, authenticated: false }),
  customDiscovery = null,
} = {}) {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-provider-refresh-'));
  t.after(async () => {
    registerHostConcurrencyCap(null);
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  if (initialConfig) {
    const loaded = await configStore.load();
    await configStore.save({
      ...loaded.config,
      ...initialConfig,
      agy: { ...loaded.config.agy, ...(initialConfig.agy || {}) },
      codex: { ...loaded.config.codex, ...(initialConfig.codex || {}) },
    });
  }

  let clock = 1_000_000;
  let hostRef = null;
  const counts = { fullScans: 0, scanProviderIds: [], probes: { codex: 0, agy: 0 } };

  const baseDiscovery = customDiscovery || createProviderDiscovery({
    listCandidates: async (id, opts) => {
      if (id === 'codex') {
        const st = codexState(opts?.customPath || '');
        if (!st.installed) return [];
        return [opts?.customPath || 'C:\\auto\\codex.cmd'];
      }
      if (id === 'agy') {
        const st = agyState(opts?.customPath || '');
        if (!st.installed) return [];
        return [opts?.customPath || 'C:\\auto\\agy.exe'];
      }
      return [];
    },
    probeVersion: async (id, candidate) => {
      counts.probes[id] = (counts.probes[id] || 0) + 1;
      if (id === 'codex') {
        const st = codexState(candidate);
        return st.installed ? { ok: true, version: '0.180.0', reason: '' } : { ok: false, reasonCode: 'not-installed' };
      }
      if (id === 'agy') {
        const st = agyState(candidate);
        return st.installed ? { ok: true, version: '1.6.0', reason: '' } : { ok: false, reasonCode: 'not-installed' };
      }
      return { ok: false, reasonCode: 'not-installed' };
    },
    listAgyModels: async (candidate) => {
      const st = agyState(candidate);
      if (!st.authenticated) return { ok: false, unauthenticated: true, models: [], reason: 'login required' };
      return { ok: true, unauthenticated: false, models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }], reason: '' };
    },
    checkCodexAuth: async (candidate) => {
      const st = codexState(candidate);
      return { ok: true, authenticated: Boolean(st.authenticated), authMethod: st.authMethod || 'account', detail: '' };
    },
    listCodexModels: async () => ({ ok: true, models: [{ id: 'gpt-5-codex', name: 'GPT-5 Codex' }], reason: '' }),
    getCustomPath: (id) => hostRef?.config?.[id]?.executablePath || '',
    ttlMs: 30_000,
    now: () => clock,
  });

  const providerDiscovery = customDiscovery || Object.freeze({
    ...baseDiscovery,
    scan: async (opts) => {
      counts.fullScans += 1;
      return baseDiscovery.scan(opts);
    },
    scanProvider: async (id, opts) => {
      counts.scanProviderIds.push(id);
      return baseDiscovery.scanProvider(id, opts);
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
  });
  hostRef = host;
  t.after(() => host.dispose());

  return { host, counts, advance: (ms) => { clock += ms; } };
}

test('binding.get and binding.set refresh stale non-ready codex after TTL expiry via scanProvider and reuse ready unchanged cache', async (t) => {
  // 1. Chain: not-installed -> (TTL) -> unauthenticated -> (TTL) -> ready (api-key), then ready stays cached past TTL.
  let state = { installed: false, authenticated: false, authMethod: 'account' };
  const fx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    codexState: () => state,
    agyState: () => ({ installed: true, authenticated: true }),
  });

  const initial = await fx.host.call('desktop.config.get', {});
  assert.equal(initial.ok, true);
  assert.equal(fx.counts.fullScans, 1);
  assert.equal(fx.counts.probes.agy, 1);
  assert.equal(fx.counts.probes.codex, 0);

  // Within TTL, binding.get reuses fresh not-installed cache without probing.
  const freshMissing = await fx.host.call('binding.get', {});
  assert.equal(freshMissing.ok, true);
  assert.equal(freshMissing.value.modelStatus.ready, false);
  assert.equal(freshMissing.value.modelVia.billing, 'unknown');
  assert.equal(fx.counts.probes.codex, 0);
  assert.equal(fx.counts.probes.agy, 1);

  // User installs codex (not yet signed in) and TTL expires -> binding.get probes only codex once.
  state = { installed: true, authenticated: false, authMethod: 'account' };
  fx.advance(60_000);
  const unauthGet = await fx.host.call('binding.get', {});
  assert.equal(unauthGet.ok, true);
  assert.equal(unauthGet.value.modelStatus.ready, false);
  assert.equal(unauthGet.value.modelVia.billing, 'unknown');
  assert.equal(fx.counts.probes.codex, 1, 'stale not-installed codex refreshes on binding.get');
  assert.equal(fx.counts.probes.agy, 1, 'agy must not be re-probed for codex refresh');
  assert.equal(fx.counts.fullScans, 1);

  // Within TTL after unauthenticated probe -> binding.get does not re-probe.
  fx.advance(5_000);
  const freshUnauth = await fx.host.call('binding.get', {});
  assert.equal(freshUnauth.value.modelStatus.ready, false);
  assert.equal(fx.counts.probes.codex, 1);

  // User authenticates codex with api-key and TTL expires -> binding.set probes only codex once and becomes ready.
  state = { installed: true, authenticated: true, authMethod: 'api-key' };
  fx.advance(60_000);
  const readySet = await fx.host.call('binding.set', { reasoningEffort: '' });
  assert.equal(readySet.ok, true);
  assert.equal(readySet.value.modelStatus.ready, true, 'binding.set must refresh stale unauthenticated codex');
  assert.equal(readySet.value.route?.provider, 'codex');
  assert.equal(readySet.value.modelVia.billing, 'per-use');
  assert.equal(fx.counts.probes.codex, 2);
  assert.equal(fx.counts.probes.agy, 1);
  assert.equal(fx.counts.fullScans, 1);

  // Once ready with unchanged executablePath, routine binding.get / binding.set must NOT re-probe even past TTL.
  fx.advance(60_000);
  const afterReadyGet = await fx.host.call('binding.get', {});
  const afterReadySet = await fx.host.call('binding.set', { reasoningEffort: '' });
  assert.equal(afterReadyGet.value.modelStatus.ready, true);
  assert.equal(afterReadySet.value.modelStatus.ready, true);
  assert.equal(fx.counts.probes.codex, 2, 'already-ready unchanged codex must not be re-probed on routine binding reads');
  assert.equal(fx.counts.probes.agy, 1);
  assert.equal(fx.counts.fullScans, 1);

  // 2. Direct not-installed -> ready (account) transition on binding.get after TTL expiry.
  let acctState = { installed: false, authenticated: false, authMethod: 'account' };
  const acctFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    codexState: () => acctState,
    agyState: () => ({ installed: true, authenticated: true }),
  });
  await acctFx.host.call('desktop.config.get', {});
  acctState = { installed: true, authenticated: true, authMethod: 'account' };
  acctFx.advance(60_000);
  const acctBinding = await acctFx.host.call('binding.get', {});
  assert.equal(acctBinding.ok, true);
  assert.equal(acctBinding.value.modelStatus.ready, true, 'binding.get must refresh stale codex cache to ready');
  assert.equal(acctBinding.value.modelVia.billing, 'account');
  assert.equal(acctFx.counts.probes.codex, 1);
  assert.equal(acctFx.counts.probes.agy, 1);
  assert.equal(acctFx.counts.fullScans, 1);
});

test('desktop.config.save updating codex or agy executablePath refreshes immediately on binding.get/binding.set for both non-ready and ready caches', async (t) => {
  const customCodexPath = 'D:\\custom\\codex.exe';
  const apiKeyCodexPath = 'D:\\apikey\\codex.exe';
  const customAgyPath = 'D:\\custom\\agy.exe';
  const badAgyPath = 'D:\\bad\\agy.exe';

  // 1. Codex: not-installed -> custom path (account) -> second custom path (api-key), all within TTL without probing agy.
  const codexFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    codexState: (candidate) => {
      if (candidate === customCodexPath) return { installed: true, authenticated: true, authMethod: 'account' };
      if (candidate === apiKeyCodexPath) return { installed: true, authenticated: true, authMethod: 'api-key' };
      return { installed: false, authenticated: false, authMethod: 'account' };
    },
    agyState: () => ({ installed: true, authenticated: true }),
  });

  await codexFx.host.call('desktop.config.get', {});
  assert.equal(codexFx.counts.probes.codex, 0);
  assert.equal(codexFx.counts.probes.agy, 1);

  const savedCodex = await codexFx.host.call('desktop.config.save', {
    mode: 'codex',
    codex: { executablePath: customCodexPath },
  });
  assert.equal(savedCodex.ok, true);
  assert.equal(savedCodex.value.providersState, 'stale', 'desktop.config.save stays non-blocking and marks cache stale');
  assert.equal(codexFx.counts.probes.codex, 0, 'desktop.config.save does not block on probing');

  const codexBinding = await codexFx.host.call('binding.get', {});
  assert.equal(codexBinding.ok, true);
  assert.equal(codexBinding.value.modelStatus.ready, true, 'binding.get picks up newly saved codex.executablePath');
  assert.equal(codexBinding.value.route?.provider, 'codex');
  assert.equal(codexBinding.value.modelVia.billing, 'account');
  assert.equal(codexFx.counts.probes.codex, 1, 'codex re-probed at custom path');
  assert.equal(codexFx.counts.probes.agy, 1, 'agy not re-probed');

  // Changing executablePath from one ready codex binary to another immediately re-probes codex on binding.set.
  const savedSecondCodex = await codexFx.host.call('desktop.config.save', {
    mode: 'codex',
    codex: { executablePath: apiKeyCodexPath },
  });
  assert.equal(savedSecondCodex.ok, true);
  assert.equal(savedSecondCodex.value.providersState, 'stale');
  const secondCodexBinding = await codexFx.host.call('binding.set', { reasoningEffort: '' });
  assert.equal(secondCodexBinding.ok, true);
  assert.equal(secondCodexBinding.value.modelStatus.ready, true);
  assert.equal(secondCodexBinding.value.modelVia.billing, 'per-use', 'ready codex refreshes billing when executablePath changes');
  assert.equal(codexFx.counts.probes.codex, 2);
  assert.equal(codexFx.counts.probes.agy, 1);
  assert.equal(codexFx.counts.fullScans, 1);

  // 2. Agy: unauthenticated -> custom ready path -> bad custom unauthenticated path, all within TTL without probing codex.
  const agyFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'agy' },
    agyState: (candidate) => ({
      installed: true,
      authenticated: candidate === customAgyPath,
    }),
    codexState: () => ({ installed: true, authenticated: true, authMethod: 'account' }),
  });

  await agyFx.host.call('desktop.config.get', {});
  assert.equal(agyFx.counts.probes.agy, 1);
  assert.equal(agyFx.counts.probes.codex, 1);

  const staleAgyBinding = await agyFx.host.call('binding.get', {});
  assert.equal(staleAgyBinding.value.modelStatus.ready, false, 'unauthenticated agy is not ready');
  assert.equal(agyFx.counts.probes.agy, 1, 'fresh unauthenticated agy cache does not re-probe within TTL');

  const savedAgy = await agyFx.host.call('desktop.config.save', {
    mode: 'agy',
    agy: { executablePath: customAgyPath },
  });
  assert.equal(savedAgy.ok, true);
  assert.equal(savedAgy.value.providersState, 'stale');
  assert.equal(agyFx.counts.probes.agy, 1, 'desktop.config.save does not block on probing agy');

  const readyAgyBinding = await agyFx.host.call('binding.set', { reasoningEffort: '' });
  assert.equal(readyAgyBinding.ok, true);
  assert.equal(readyAgyBinding.value.modelStatus.ready, true, 'binding.set refreshes stale non-ready agy after custom executablePath save');
  assert.equal(readyAgyBinding.value.route?.provider, 'agy');
  assert.equal(agyFx.counts.probes.agy, 2, 'agy re-probed once at new custom path');
  assert.equal(agyFx.counts.probes.codex, 1, 'codex not re-probed');

  // Changing executablePath from ready agy to an unauthenticated/broken binary immediately re-probes agy on binding.get.
  const savedBadAgy = await agyFx.host.call('desktop.config.save', {
    mode: 'agy',
    agy: { executablePath: badAgyPath },
  });
  assert.equal(savedBadAgy.ok, true);
  assert.equal(savedBadAgy.value.providersState, 'stale');
  const badAgyBinding = await agyFx.host.call('binding.get', {});
  assert.equal(badAgyBinding.ok, true);
  assert.equal(badAgyBinding.value.modelStatus.ready, false, 'ready agy refreshes to non-ready when custom executablePath changes to unauthenticated binary');
  assert.equal(agyFx.counts.probes.agy, 3);
  assert.equal(agyFx.counts.probes.codex, 1);
  assert.equal(agyFx.counts.fullScans, 1);

  // 3. Cold-start agy with saved executablePath skips CLI probes completely.
  const coldSavedAgyFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'agy', agy: { executablePath: customAgyPath } },
    agyState: () => ({ installed: true, authenticated: true }),
  });
  const coldSavedBinding = await coldSavedAgyFx.host.call('binding.get', {});
  assert.equal(coldSavedBinding.ok, true);
  assert.equal(coldSavedBinding.value.modelStatus.ready, true);
  assert.equal(coldSavedAgyFx.counts.probes.agy, 0, 'cold-start saved-path agy needs zero CLI probes');
  assert.equal(coldSavedAgyFx.counts.fullScans, 0);
});

test('fresh cache within TTL and unchanged customPath triggers zero redundant probes on repeated binding.get/binding.set', async (t) => {
  const fx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    codexState: () => ({ installed: true, authenticated: true, authMethod: 'account' }),
    agyState: () => ({ installed: true, authenticated: true }),
  });

  const first = await fx.host.call('binding.get', {});
  assert.equal(first.ok, true);
  assert.equal(first.value.modelStatus.ready, true);
  assert.equal(fx.counts.probes.codex, 1);
  assert.equal(fx.counts.probes.agy, 0);
  assert.equal(fx.counts.fullScans, 0);

  fx.advance(10_000); // still within 30s TTL
  const second = await fx.host.call('binding.get', {});
  const third = await fx.host.call('binding.set', { reasoningEffort: '' });
  assert.equal(second.ok, true);
  assert.equal(third.ok, true);
  assert.equal(second.value.modelStatus.ready, true);
  assert.equal(third.value.modelStatus.ready, true);
  assert.equal(fx.counts.probes.codex, 1, 'fresh cache must not spawn redundant codex probes');
  assert.equal(fx.counts.probes.agy, 0);
  assert.equal(fx.counts.fullScans, 0);
});

test('graceful fallback for legacy providerDiscovery without scanProvider and when scanProvider rejects or returns null', async (t) => {
  const readyCodex = {
    id: 'codex', name: 'Codex CLI', supported: true, status: 'ready',
    authMethod: 'account', executablePath: 'C:\\codex.cmd', version: '0.180.0', reasonCode: 'ready', reason: '已就绪',
  };
  const unauthCodex = {
    id: 'codex', name: 'Codex CLI', supported: true, status: 'unauthenticated',
    executablePath: 'C:\\codex.cmd', version: '0.180.0', reasonCode: 'unauthenticated', reason: '未登录',
  };

  // 1. Legacy mock without scanProvider: cached entry (ready or non-ready) hits known without full scan(); missing entry falls back to scan().
  let legacyScanCalls = 0;
  let legacyCached = [readyCodex];
  const legacyFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    customDiscovery: {
      getCached: () => legacyCached,
      scan: async () => { legacyScanCalls += 1; legacyCached = [readyCodex]; return legacyCached; },
      findReadyAgyPath: () => '',
      findReadyCodexPath: () => readyCodex.executablePath,
    },
  });
  const legacyHit = await legacyFx.host.call('binding.get', {});
  assert.equal(legacyHit.ok, true);
  assert.equal(legacyHit.value.modelStatus.ready, true);
  assert.equal(legacyHit.value.modelVia.billing, 'account');
  assert.equal(legacyScanCalls, 0, 'legacy mock with cached ready codex must not invoke scan()');

  legacyCached = [unauthCodex];
  const legacyUnauthHit = await legacyFx.host.call('binding.get', {});
  assert.equal(legacyUnauthHit.ok, true);
  assert.equal(legacyUnauthHit.value.modelStatus.ready, false);
  assert.equal(legacyScanCalls, 0, 'legacy mock with cached non-ready codex falls back to known without full scan()');

  legacyCached = [];
  const legacyMiss = await legacyFx.host.call('binding.get', {});
  assert.equal(legacyMiss.ok, true);
  assert.equal(legacyMiss.value.modelStatus.ready, true);
  assert.equal(legacyScanCalls, 1, 'legacy mock without cached codex falls back to scan()');

  // 2. scanProvider rejects while cached non-ready entry exists (or ready entry has changed path): attempts scanProvider, falls back to known without full scan().
  let rejectScanCalls = 0;
  let rejectProviderCalls = 0;
  let rejectCached = [unauthCodex];
  const rejectFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    customDiscovery: {
      getCached: () => rejectCached,
      scanProvider: async () => { rejectProviderCalls += 1; throw new Error('probe crashed'); },
      scan: async () => { rejectScanCalls += 1; return [readyCodex]; },
      findReadyAgyPath: () => '',
      findReadyCodexPath: () => readyCodex.executablePath,
    },
  });
  const rejectUnauthRes = await rejectFx.host.call('binding.get', {});
  assert.equal(rejectUnauthRes.ok, true);
  assert.equal(rejectUnauthRes.value.modelStatus.ready, false);
  assert.equal(rejectProviderCalls, 1, 'scanProvider was attempted first for non-ready cached codex');
  assert.equal(rejectScanCalls, 0, 'rejected scanProvider with known cache must not trigger slow full scan()');

  rejectCached = [readyCodex];
  await rejectFx.host.call('desktop.config.save', { mode: 'codex', codex: { executablePath: 'D:\\other\\codex.exe' } });
  const rejectChangedPathRes = await rejectFx.host.call('binding.get', {});
  assert.equal(rejectChangedPathRes.ok, true);
  assert.equal(rejectChangedPathRes.value.modelStatus.ready, true);
  assert.equal(rejectProviderCalls, 2, 'scanProvider was attempted first when configured executablePath differed from ready cache');
  assert.equal(rejectScanCalls, 0, 'rejected scanProvider with known cache still skips slow full scan()');

  // 3. scanProvider returns null: attempts scanProvider, falls back to known when cached, or scan() when uncached.
  let nullScanCalls = 0;
  let nullProviderCalls = 0;
  let nullCached = [unauthCodex];
  const nullFx = await createRefreshFixture(t, {
    initialConfig: { mode: 'codex' },
    customDiscovery: {
      getCached: () => nullCached,
      scanProvider: async () => { nullProviderCalls += 1; return null; },
      scan: async () => { nullScanCalls += 1; nullCached = [readyCodex]; return nullCached; },
      findReadyAgyPath: () => '',
      findReadyCodexPath: () => readyCodex.executablePath,
    },
  });
  const nullHit = await nullFx.host.call('binding.get', {});
  assert.equal(nullHit.ok, true);
  assert.equal(nullHit.value.modelStatus.ready, false);
  assert.equal(nullProviderCalls, 1, 'scanProvider was attempted first');
  assert.equal(nullScanCalls, 0, 'null scanProvider with known cache must not trigger full scan()');

  nullCached = [];
  const nullMiss = await nullFx.host.call('binding.get', {});
  assert.equal(nullMiss.ok, true);
  assert.equal(nullMiss.value.modelStatus.ready, true);
  assert.equal(nullProviderCalls, 2);
  assert.equal(nullScanCalls, 1, 'null scanProvider without cached entry falls back to scan()');
});
