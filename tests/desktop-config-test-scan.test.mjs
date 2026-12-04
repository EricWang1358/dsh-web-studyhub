import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createProviderDiscovery } from '../packages/studyhub-desktop/application/provider-discovery.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { ALL_CLI_PROVIDERS } from '../packages/studyhub-desktop/domain/contracts.js';
import { registerHostConcurrencyCap } from '../lib/generation-settings.js';

// 「测试连通」 on the local agy took 39 s, and the provider scan it ran first added more on top: a full scan runs every CLI's
// `--version`, `agy models`, `codex login status` and `codex debug models` (measured 5.9 s on the owner's machine). The scan
// cache lives 30 s and one agy test takes about 40 s, so every test after the first paid that scan again before the model was asked.
// The test only needs a scan to find a ready CLI's path when it has none; the last scan answers that however old it is.

async function hostWithCountingScan(t, { warm, installed = () => true, mode }) {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-desktop-test-scan-'));
  t.after(async () => {
    registerHostConcurrencyCap(null);
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  if (mode) await configStore.save({ mode });
  let clock = 1_000_000;
  const probes = { version: 0, agyModels: 0, codexModels: 0 };
  const inspected = [];
  const providerDiscovery = createProviderDiscovery({
    listCandidates: async (id) => {
      inspected.push(id);
      if (id === 'codex' && mode === 'codex') return ['C:\\fake\\codex.cmd'];
      return id === 'agy' && installed() ? ['C:\\fake\\agy.exe'] : [];
    },
    probeVersion: async () => { probes.version += 1; return { ok: true, version: '1.5.18', reason: '' }; },
    listAgyModels: async () => { probes.agyModels += 1; return { ok: true, unauthenticated: false, models: [], reason: '' }; },
    checkCodexAuth: async () => ({ authenticated: true, authMethod: 'account' }),
    listCodexModels: async () => {
      probes.codexModels += 1;
      return { ok: true, models: [{ id: 'fixture', name: 'Fixture' }] };
    },
    now: () => clock,
  });
  const asked = [];
  const host = await createDesktopHost({
    configStore,
    providerDiscovery,
    openaiComplete: () => undefined,
    agyComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }),
    injectedComplete: async (system, prompt) => { asked.push({ system, prompt }); return 'OK'; },
    studyCliPath: 'C:\\StudyHub\\scripts\\study-cli.mjs',
    studyNodePath: 'C:\\StudyHub\\node.exe',
  });
  t.after(() => host.dispose());
  if (warm) {
    const settings = await host.call('desktop.config.get', {});
    assert.equal(settings.ok, true);
  }
  return { host, probes, asked, inspected, advance: (ms) => { clock += ms; } };
}

test('desktop startup checks only the model in use, while Settings still discovers every CLI', async (t) => {
  for (const mode of ['openai', 'agy', 'codex']) {
    await t.test(mode, async (subtest) => {
      const { host, inspected, probes } = await hostWithCountingScan(subtest, { warm: false, mode });
      const boot = await host.call('desktop.config.get', { startup: true });
      const selected = mode === 'openai' ? [] : [mode];
      assert.equal(boot.ok, true);
      assert.deepEqual(inspected, selected);
      assert.equal(boot.value.effective.maxConcurrency, mode === 'openai' ? null : 2);
      assert.equal(boot.value.studyCliPath, 'C:\\StudyHub\\scripts\\study-cli.mjs');
      assert.equal(boot.value.studyNodePath, 'C:\\StudyHub\\node.exe');
      const binding = await host.call('binding.get');
      assert.equal(binding.ok, true);
      if (mode === 'codex') assert.equal(binding.value.modelVia.billing, 'account');
      assert.deepEqual(inspected, selected, 'opening the library does not repeat or broaden the scan');
      assert.equal(probes.codexModels, 0);

      inspected.length = 0;
      const settings = await host.call('desktop.config.get');
      assert.deepEqual(settings.value.providers.map(({ id }) => id), ALL_CLI_PROVIDERS);
      assert.deepEqual(inspected, ALL_CLI_PROVIDERS.filter(id => !selected.includes(id)));
      if (mode === 'codex') {
        assert.deepEqual(settings.value.providers.find(({ id }) => id === 'codex').models, [{ id: 'fixture', name: 'Fixture' }]);
        await host.call('desktop.config.get');
        assert.equal(probes.codexModels, 1, 'Settings reuses the catalog for the same probe');
      }
    });
  }
});

test('concurrent startup and Settings scans share the active probe even while another provider is held', async (t) => {
  const active = Promise.withResolvers();
  const other = Promise.withResolvers();
  t.after(() => { active.resolve([]); other.resolve([]); });
  const inspected = [];
  const discovery = createProviderDiscovery({
    listCandidates: (id) => {
      inspected.push(id);
      return id === 'codex' ? active.promise : other.promise;
    },
  });
  const startup = discovery.scan({ only: 'codex' });
  assert.deepEqual(inspected, ['codex']);
  const settings = discovery.scan();
  assert.equal(inspected.filter(id => id === 'codex').length, 1);
  active.resolve([]);
  assert.deepEqual((await startup).map(({ id }) => id), ['codex']);
  assert.deepEqual(discovery.getCached().map(({ id }) => id), ['codex']);
  other.resolve([]);
  assert.deepEqual((await settings).map(({ id }) => id), ALL_CLI_PROVIDERS);
});

test('desktop.config.test does not run the CLI scan again when an earlier scan is only older than its 30 s cache', async (t) => {
  const { host, probes, asked, advance } = await hostWithCountingScan(t, { warm: true });
  const before = { ...probes };
  assert.equal(before.agyModels, 1, 'opening Settings scanned once');

  advance(45_000); // a first agy test took ~40 s: the scan cache is stale by the time of the next click
  const tested = await host.call('desktop.config.test', { mode: 'agy', agy: { executablePath: 'C:\\fake\\agy.exe', model: '', effort: '' } });

  assert.equal(tested.ok, true);
  assert.equal(tested.value.ok, true);
  assert.equal(asked.length, 1, 'the model was asked once');
  assert.deepEqual(probes, before, 'no `--version` / `agy models` probe ran before the test');
});

test('desktop.config.test still scans once when nothing was scanned yet, so a draft with no path can find the ready CLI', async (t) => {
  const { host, probes, asked } = await hostWithCountingScan(t, { warm: false });

  const tested = await host.call('desktop.config.test', { mode: 'agy' });

  assert.equal(tested.ok, true);
  assert.equal(tested.value.ok, true);
  assert.equal(asked.length, 1);
  assert.equal(probes.agyModels, 1, 'exactly one scan, before the test');
});

test('desktop.config.test looks again when the earlier scan found no ready CLI: one installed since is picked up', async (t) => {
  let there = false;
  const { host, probes, asked, advance } = await hostWithCountingScan(t, { warm: true, installed: () => there });
  assert.equal(probes.agyModels, 0, 'nothing to probe while it was not installed');

  there = true;
  advance(45_000);
  const tested = await host.call('desktop.config.test', { mode: 'agy' });

  assert.equal(tested.value.ok, true);
  assert.equal(asked.length, 1);
  assert.equal(probes.agyModels, 1, 'the CLI installed after the first scan was found');
});
