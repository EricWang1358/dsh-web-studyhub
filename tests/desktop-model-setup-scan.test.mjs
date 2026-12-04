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
import { loadInteractiveUi, click, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const changeValue = (node, value) => node.props.onChange(syntheticEvent({ target: { value }, currentTarget: { value } }));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = async (turns = 6) => {
  for (let i = 0; i < turns; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

const HAN_RE = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;

const uiBundle = await loadInteractiveUi(`
  export { default as DesktopModelSetup, DesktopSetupBody, createDesktopConfigActions } from './ui/desktop/DesktopModelSetup.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { getUiLanguage, setUiLanguage } from './ui/i18n.js';
  export { syncDesktopConcurrency } from './ui/desktop/ipc.js';
`);

async function createControllableDesktopHost(t, { initialConfig = null } = {}) {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-desktop-2116-'));
  t.after(async () => {
    registerHostConcurrencyCap(null);
    uiBundle.exports.syncDesktopConcurrency(null);
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });
  if (initialConfig) await configStore.save(initialConfig);

  let clock = 1_000_000;
  let gate = null;
  let hostRef = null;
  const probes = { agy: 0, codex: 0, paths: [] };

  const providerDiscovery = createProviderDiscovery({
    listCandidates: async (id, opts) => {
      if (id === 'agy') return [opts?.customPath || 'C:\\fake\\agy.exe'];
      if (id === 'codex') return [opts?.customPath || 'C:\\fake\\codex.cmd'];
      return [];
    },
    probeVersion: async (id, candidate) => {
      probes[id] = (probes[id] || 0) + 1;
      probes.paths.push({ id, candidate });
      if (gate) await gate.promise;
      if (id === 'agy') return { ok: true, version: '1.5.20', reason: '' };
      if (id === 'codex') return { ok: true, version: '0.172.0', reason: '' };
      return { ok: false, reasonCode: 'not-installed' };
    },
    listAgyModels: async () => ({ ok: true, unauthenticated: false, models: [{ id: 'gemini-4', name: 'Gemini 4' }], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: 'account', detail: 'Logged in' }),
    listCodexModels: async () => ({ ok: true, models: [{ id: 'gpt-5.4', name: 'GPT-5.4' }], reason: '' }),
    getCustomPath: (id) => hostRef?.config?.[id]?.executablePath || '',
    ttlMs: 30_000,
    now: () => clock,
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
    injectedComplete: async () => 'OK',
  });
  hostRef = host;
  t.after(() => host.dispose());

  return {
    host,
    providerDiscovery,
    probes,
    advance: (ms) => { clock += ms; },
    pauseProbes: () => {
      gate = deferred();
      return gate;
    },
    releaseProbes: () => {
      const current = gate;
      gate = null;
      current?.resolve();
    },
  };
}

function mountModelSetup(ui, { call, refresh = async () => {} }) {
  const h = ui.React.createElement;
  return ui.mount(() => h(ui.exports.AppContext.Provider, {
    value: { core: { call, refresh } },
  }, h(ui.exports.DesktopModelSetup, {})));
}

test('backend: desktop.config.get({ scan: false }) returns immediately on cold/stale cache, and saving auto-discovered executablePath does not invalidate scan cache', async (t) => {
  const env = await createControllableDesktopHost(t, {
    initialConfig: { mode: 'agy', agy: { executablePath: '', model: 'gemini-4', effort: '' } },
  });
  const gate = env.pauseProbes();

  // 1. Cold start: desktop.config.get({ scan: false }) resolves immediately without probing
  const cold = await env.host.call('desktop.config.get', { scan: false });
  assert.equal(cold.ok, true);
  assert.equal(cold.value.mode, 'agy');
  assert.deepEqual(cold.value.providers, []);
  assert.equal(cold.value.providersState, 'unscanned');
  assert.equal(env.probes.agy, 0, 'non-blocking config.get must not trigger CLI probes');
  assert.equal(env.probes.codex, 0);

  // 2. Concurrent non-force scans deduplicate onto one in-flight probe
  const scanA = env.host.call('desktop.providers.scan', { force: false });
  const scanB = env.host.call('desktop.providers.scan', { force: false });
  await tick();
  assert.equal(env.probes.agy, 1, 'concurrent scans must not duplicate agy probe');
  assert.equal(env.probes.codex, 1, 'concurrent scans must not duplicate codex probe');

  gate.resolve();
  env.releaseProbes();
  const [resA, resB] = await Promise.all([scanA, scanB]);
  assert.equal(resA.ok, true);
  assert.equal(resB.ok, true);
  assert.equal(resA.value.providers.filter((p) => p.status === 'ready').length, 2);

  // 3. Cache hit: desktop.config.get({ scan: false }) reports fresh
  const warm = await env.host.call('desktop.config.get', { scan: false });
  assert.equal(warm.value.providersState, 'fresh');
  assert.equal(warm.value.providers.filter((p) => p.status === 'ready').length, 2);

  // 4. One-click enable saves auto-discovered codex executablePath -> must NOT block on scan or invalidate TTL cache
  const saveGate = env.pauseProbes();
  const saved = await env.host.call('desktop.config.save', {
    mode: 'codex',
    codex: { executablePath: 'C:\\fake\\codex.cmd', model: 'gpt-5.4', effort: 'high' },
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.value.mode, 'codex');
  assert.equal(saved.value.effective.ready, true);
  assert.equal(saved.value.providersState, 'fresh', 'pinning the already-discovered executablePath must preserve cache freshness');
  assert.equal(env.probes.agy, 1, 'saving auto-discovered codex path must not re-probe agy');
  assert.equal(env.probes.codex, 1, 'saving auto-discovered codex path must not re-probe codex');

  // Subsequent non-force scan still hits cache (zero extra probes)
  const hitAfterSave = await env.host.call('desktop.providers.scan', { force: false });
  assert.equal(hitAfterSave.ok, true);
  assert.equal(env.probes.codex, 1, 'follow-up non-force scan after saving discovered path must hit cache');

  // 5. Saving a genuinely DIFFERENT custom executablePath still completes immediately without blocking,
  //    but marks providersState as stale so background scan picks up the new binary
  const savedCustom = await env.host.call('desktop.config.save', {
    mode: 'codex',
    codex: { executablePath: 'D:\\custom\\codex.exe', model: 'gpt-5.4', effort: '' },
  });
  assert.equal(savedCustom.ok, true);
  assert.equal(savedCustom.value.providersState, 'stale');
  assert.equal(env.probes.codex, 1, 'desktop.config.save must not wait on slow probe even when path changed');

  // Re-scanning now probes the new custom path
  const customScan = env.host.call('desktop.providers.scan', { force: false });
  await tick();
  saveGate.resolve();
  env.releaseProbes();
  await customScan;
  assert.equal(env.probes.codex, 2, 'background scan after genuinely new custom path probes the new binary');

  // 6. TTL expiry: config.get({ scan: false }) returns cached providers immediately with providersState='stale'
  env.advance(35_000);
  const stale = await env.host.call('desktop.config.get', { scan: false });
  assert.equal(stale.ok, true);
  assert.equal(stale.value.providersState, 'stale');
  assert.equal(stale.value.providers.filter((p) => p.status === 'ready').length, 2, 'stale read keeps cached providers');
  assert.equal(env.probes.codex, 2, 'stale config.get({ scan: false }) does not block on probing');
});

test('UI cold start: model section is visible immediately during slow scan, shows scanning status, and preserves OpenAI draft when scan finishes', async (t) => {
  await withBrowserGlobals(async () => {
    uiBundle.exports.setUiLanguage('zh');
    const env = await createControllableDesktopHost(t, {
      initialConfig: { mode: 'agy', agy: { executablePath: 'C:\\fake\\agy.exe', model: 'gemini-4', effort: '' } },
    });
    const gate = env.pauseProbes();
    const rpcCalls = [];
    const call = async (action, args) => {
      rpcCalls.push({ action, args });
      const res = await env.host.call(action, args);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    };

    const mounted = mountModelSetup(uiBundle, { call });
    t.after(() => mounted.unmount());
    await mounted.act(async () => { await tick(6); });

    // Model setup is NOT blank while slow scan is still running
    assert.ok(mounted.find((n) => n.props?.['data-desktop-model'] !== undefined), 'model setup container must be visible before scan finishes');
    assert.ok(mounted.find((n) => n.props?.['data-desktop-cli-card'] === 'scanning'), 'CLI card must show scanning state on cold start');
    assert.match(mounted.text(), /正在扫描本机 CLI/);
    assert.doesNotMatch(mounted.text(), /暂未检测到可直接使用的本机 CLI/, 'must not falsely claim no CLI found while initial scan is running');

    // OpenAI form is already visible; user types a draft model while scan is in progress
    const openAiCard = mounted.find((n) => n.props?.['data-desktop-openai-card'] !== undefined);
    assert.ok(openAiCard, 'OpenAI card must be visible while CLI scan is in progress');
    const textInputs = mounted.findAll((n) => n.type === 'input' && (!n.props?.type || n.props.type === 'text'));
    const modelInput = textInputs.find((n) => n.props?.value === 'glm-4-flash' || n.props?.value === 'deepseek-chat');
    assert.ok(modelInput, 'OpenAI model input should be editable during initial scan');
    await mounted.act(() => changeValue(modelInput, 'custom-draft-model'));

    // Release slow scan
    await mounted.act(async () => {
      gate.resolve();
      env.releaseProbes();
      await tick(10);
    });

    assert.ok(mounted.find((n) => n.props?.['data-desktop-cli-card'] === 'ready'), 'ready CLI card appears once scan completes');
    assert.ok(mounted.find((n) => n.props?.['data-desktop-scan-status'] === 'done'), 'scan completion shows explicit feedback');
    // Verify OpenAI draft survived readyCli reordering (keyed cards!)
    const afterInputs = mounted.findAll((n) => n.type === 'input' && (!n.props?.type || n.props.type === 'text'));
    assert.ok(afterInputs.some((n) => n.props?.value === 'custom-draft-model'), 'OpenAI draft must be preserved when ready CLI card moves above it');
    assert.equal(rpcCalls.filter((c) => c.action === 'desktop.config.get' && c.args?.scan === false).length, 1, 'initial load uses non-blocking desktop.config.get({ scan: false })');
    assert.equal(rpcCalls.filter((c) => c.action === 'desktop.providers.scan').length, 1, 'cold start triggers exactly one scan');
    assert.equal(env.probes.agy, 1);
  });
});

test('UI cache hit vs stale background refresh & explicit rescan deduplication preserve cards and drafts', async (t) => {
  await withBrowserGlobals(async () => {
    uiBundle.exports.setUiLanguage('zh');
    const env = await createControllableDesktopHost(t, {
      initialConfig: { mode: 'agy', agy: { executablePath: 'C:\\fake\\agy.exe', model: '', effort: '' } },
    });
    // Warm the cache once
    await env.host.call('desktop.providers.scan', { force: true });
    assert.equal(env.probes.agy, 1);

    const rpcCalls = [];
    const call = async (action, args) => {
      rpcCalls.push({ action, args });
      const res = await env.host.call(action, args);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    };

    // 1. Cache hit: zero extra desktop.providers.scan calls
    const warmMount = mountModelSetup(uiBundle, { call });
    await warmMount.act(async () => { await tick(6); });
    assert.ok(warmMount.find((n) => n.props?.['data-desktop-cli-card'] === 'ready'));
    assert.equal(rpcCalls.filter((c) => c.action === 'desktop.providers.scan').length, 0, 'fresh cache hit must not re-scan');
    warmMount.unmount();

    // 2. Stale cache re-entry: cached providers remain visible & unlocked during slow background refresh
    env.advance(35_000);
    const staleGate = env.pauseProbes();
    const staleMount = mountModelSetup(uiBundle, { call });
    t.after(() => staleMount.unmount());
    await staleMount.act(async () => { await tick(6); });

    assert.ok(staleMount.find((n) => n.props?.['data-desktop-cli-card'] === 'ready'), 'stale re-entry keeps cached CLI card visible immediately');
    assert.ok(staleMount.find((n) => n.props?.['data-desktop-scan-status'] === 'scanning'), 'background refresh shows readable status');

    // Switch to codex during background refresh (controls must NOT be locked!)
    const codexTab = staleMount.find((n) => n.type === 'button' && staleMount.text(n).includes('Codex'));
    assert.ok(codexTab, 'Codex tab should be rendered from cached providers');
    assert.notEqual(codexTab.props?.disabled, true, 'background refresh must not lock engine switcher');
    await staleMount.act(() => click(codexTab));
    assert.equal(staleMount.find((n) => n.props?.['data-desktop-cli-card'] === 'ready')?.props?.['data-desktop-cli-selected'], 'codex');

    await staleMount.act(async () => {
      staleGate.resolve();
      env.releaseProbes();
      await tick(10);
    });
    assert.equal(staleMount.find((n) => n.props?.['data-desktop-cli-card'] === 'ready')?.props?.['data-desktop-cli-selected'], 'codex', 'selection survives background refresh');
    assert.ok(staleMount.find((n) => n.props?.['data-desktop-scan-status'] === 'done'));
    assert.equal(env.probes.agy, 2, 'stale re-entry ran exactly one background scan');

    // 3. Explicit rescan deduplication: clicking 重新扫描 twice rapidly fires only 1 force scan
    const rescanGate = env.pauseProbes();
    const rescanBtn = staleMount.find((n) => n.type === 'button' && staleMount.text(n).includes('重新扫描'));
    assert.ok(rescanBtn);
    await staleMount.act(async () => {
      click(rescanBtn);
      click(rescanBtn);
      await tick(4);
    });
    const forceCalls = rpcCalls.filter((c) => c.action === 'desktop.providers.scan' && c.args?.force === true);
    assert.equal(forceCalls.length, 1, 'rapid double-click on 重新扫描 must not fire duplicate probes');
    assert.ok(staleMount.find((n) => n.props?.['data-desktop-cli-card'] === 'ready'), 'explicit rescan keeps form visible');
    await staleMount.act(async () => {
      rescanGate.resolve();
      env.releaseProbes();
      await tick(10);
    });
    assert.equal(env.probes.agy, 3);
  });
});

test('UI scan failure & timeout show explicit feedback with retry and never blank existing cards', async (t) => {
  await withBrowserGlobals(async () => {
    uiBundle.exports.setUiLanguage('zh');
    let scanBehavior = 'fail';
    let scanCalls = 0;
    const baseConfig = {
      mode: 'agy',
      openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
      agy: { executablePath: 'C:\\fake\\agy.exe', model: '', effort: '' },
      codex: { executablePath: '', model: '', effort: '' },
      providers: [
        { id: 'agy', name: 'Antigravity CLI (agy)', supported: true, status: 'ready', executablePath: 'C:\\fake\\agy.exe', version: '1.5.20', reason: '' },
      ],
      providersState: 'stale',
      effective: { ready: true, label: 'Antigravity CLI · 默认模型', reason: 'ok', maxConcurrency: 2, defaultConcurrency: 1 },
      configPath: 'C:\\desktop.json',
    };
    const call = async (action) => {
      if (action === 'desktop.config.get') return baseConfig;
      if (action === 'desktop.providers.scan') {
        scanCalls += 1;
        if (scanBehavior === 'fail') throw new Error('CLI scanner crashed');
        if (scanBehavior === 'timeout') {
          const err = new Error('The operation timed out');
          err.name = 'TimeoutError';
          throw err;
        }
        return {
          providers: [
            ...baseConfig.providers,
            { id: 'codex', name: 'Codex CLI', supported: true, status: 'broken-shim', executablePath: 'C:\\fake\\codex.cmd', version: null, reasonCode: 'probe-timeout', reason: '版本检测超时' },
          ],
          providersState: 'fresh',
        };
      }
      return {};
    };

    const mounted = mountModelSetup(uiBundle, { call });
    t.after(() => mounted.unmount());
    await mounted.act(async () => { await tick(8); });

    // 1. Scan failure: card stays visible + error status + retry button
    assert.ok(mounted.find((n) => n.props?.['data-desktop-cli-card'] === 'ready'), 'failed scan must keep existing CLI card visible');
    const failStatus = mounted.find((n) => n.props?.['data-desktop-scan-status'] === 'error');
    assert.ok(failStatus, 'scan failure must display explicit error feedback');
    assert.match(mounted.text(failStatus), /CLI scanner crashed/);

    // 2. Retry -> RPC TimeoutError shows timeout feedback
    scanBehavior = 'timeout';
    const retryBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('重新扫描'));
    await mounted.act(async () => { click(retryBtn); await tick(8); });
    const timeoutStatus = mounted.find((n) => n.props?.['data-desktop-scan-status'] === 'timeout');
    assert.ok(timeoutStatus, 'RPC timeout must display explicit timeout feedback');
    assert.match(mounted.text(timeoutStatus), /超时/);

    // 3. Retry -> per-provider probe-timeout also surfaces explicit timeout warning
    scanBehavior = 'provider-timeout';
    const retryBtn2 = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('重新扫描'));
    await mounted.act(async () => { click(retryBtn2); await tick(8); });
    const providerTimeoutStatus = mounted.find((n) => n.props?.['data-desktop-scan-status'] === 'timeout');
    assert.ok(providerTimeoutStatus, 'per-provider probe-timeout must surface explicit timeout feedback');
    assert.equal(scanCalls, 3);
  });
});

test('UI one-click enable separates save progress from slow background refresh, prevents duplicate writes, recovers on failure, and localizes cleanly in English', async (t) => {
  await withBrowserGlobals(async () => {
    uiBundle.exports.setUiLanguage('zh');
    const env = await createControllableDesktopHost(t, {
      initialConfig: { mode: 'agy', agy: { executablePath: 'C:\\fake\\agy.exe', model: '', effort: '' } },
    });
    // Warm scan so agy & codex are both ready (codex.executablePath is still '' in desktop.json!)
    await env.host.call('desktop.providers.scan', { force: true });
    assert.equal(env.probes.codex, 1);

    let saveGate = null;
    let failNextSave = false;
    let refreshGate = null;
    let failNextRefresh = false;
    let saveCalls = 0;
    let scanCalls = 0;
    let refreshCalls = 0;
    const savePayloads = [];
    let lastSavePromise = Promise.resolve();
    let lastRefreshPromise = Promise.resolve();

    const call = (action, args) => {
      if (action === 'desktop.providers.scan') scanCalls += 1;
      const run = (async () => {
        if (action === 'desktop.config.save') {
          saveCalls += 1;
          savePayloads.push(args);
          if (saveGate) await saveGate.promise;
          if (failNextSave) {
            failNextSave = false;
            throw new Error('disk write failed');
          }
        }
        const res = await env.host.call(action, { uiLanguage: uiBundle.exports.getUiLanguage(), ...(args || {}) });
        if (!res.ok) throw new Error(res.error);
        return res.value;
      })();
      if (action === 'desktop.config.save') lastSavePromise = run.catch(() => null);
      return run;
    };
    const refresh = () => {
      refreshCalls += 1;
      const run = (async () => {
        if (refreshGate) await refreshGate.promise;
        if (failNextRefresh) {
          failNextRefresh = false;
          throw new Error('snapshot timeout');
        }
      })();
      lastRefreshPromise = run.catch(() => null);
      return run;
    };

    const mounted = mountModelSetup(uiBundle, { call, refresh });
    t.after(() => mounted.unmount());
    await mounted.act(async () => { await tick(6); });

    // Switch to codex
    const codexTab = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('Codex'));
    await mounted.act(() => click(codexTab));
    assert.equal(mounted.find((n) => n.props?.['data-desktop-cli-card'] === 'ready')?.props?.['data-desktop-cli-selected'], 'codex');

    // 1. Save failure unlocks controls and keeps codex selected for immediate retry
    failNextSave = true;
    const enableBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('一键启用本机 codex'));
    assert.ok(enableBtn);
    await mounted.act(async () => { click(enableBtn); await tick(8); });
    assert.match(mounted.text(), /disk write failed/);
    assert.equal(refreshCalls, 0, 'failed save must not trigger background refresh');
    const retryEnableBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('一键启用本机 codex'));
    assert.ok(retryEnableBtn && !retryEnableBtn.props?.disabled && !retryEnableBtn.props?.lock, 'controls unlock immediately after save failure for retry');

    // 2. Retry enable with controlled saveGate + slow refreshGate + double-click dedup
    saveGate = deferred();
    refreshGate = deferred();
    await mounted.act(async () => {
      click(retryEnableBtn);
      click(retryEnableBtn);
      await tick(4);
    });
    assert.equal(saveCalls, 2, 'double-clicking 一键启用 must not issue a duplicate desktop.config.save write');
    assert.match(mounted.text(), /正在启用 codex/, 'button shows explicit saving label while config write is in flight');

    // Complete config write while refresh() is STILL pending!
    await mounted.act(async () => {
      saveGate.resolve();
      saveGate = null;
      await lastSavePromise;
      await tick(6);
    });

    // Save confirmed: active model shows codex immediately, controls are UNLOCKED, and refresh status is shown separately
    assert.match(mounted.text(), /已启用本机 codex/);
    assert.equal(savePayloads.at(-1)?.mode, 'codex');
    assert.equal(savePayloads.at(-1)?.codex?.executablePath, 'C:\\fake\\codex.cmd', 'one-click enable pins the discovered executablePath');
    assert.equal(scanCalls, 0, 'saving auto-discovered codex executablePath must not trigger another scan');
    assert.equal(env.probes.codex, 1, 'zero extra codex probes on one-click enable');
    const testBtnDuringRefresh = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('测试连通'));
    assert.ok(testBtnDuringRefresh && !testBtnDuringRefresh.props?.disabled && !testBtnDuringRefresh.props?.lock, 'other controls unlock as soon as config write succeeds, without waiting for slow refresh()');
    const refreshStatus = mounted.find((n) => n.props?.['data-desktop-refresh-status'] === 'refreshing');
    assert.ok(refreshStatus, 'background refresh shows its own non-blocking status');

    // Complete slow refresh -> refreshing notice clears/completes cleanly
    await mounted.act(async () => {
      refreshGate.resolve();
      refreshGate = null;
      await lastRefreshPromise;
      await tick(6);
    });
    assert.equal(mounted.find((n) => n.props?.['data-desktop-refresh-status'] === 'refreshing'), null);
    assert.equal(refreshCalls, 1);

    // 3. Background refresh failure surfaces non-destructive warning with retry without reverting saved state
    failNextRefresh = true;
    const agyTab = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('Antigravity'));
    await mounted.act(() => click(agyTab));
    const enableAgyBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('一键启用本机 agy'));
    await mounted.act(async () => {
      click(enableAgyBtn);
      await lastSavePromise;
      await lastRefreshPromise;
      await tick(6);
    });
    assert.match(mounted.text(), /已启用本机 agy/);
    const refreshErr = mounted.find((n) => n.props?.['data-desktop-refresh-status'] === 'error');
    assert.ok(refreshErr, 'failed background refresh shows non-destructive warning');
    assert.match(mounted.text(refreshErr), /snapshot timeout/);

    // Clicking 「重新刷新」 retries background refresh -> refreshing -> clears on success
    refreshGate = deferred();
    const retryRefreshBtn = mounted.find((n) => n.type === 'button' && mounted.text(n).includes('重新刷新'));
    assert.ok(retryRefreshBtn, 'refresh failure offers working 重新刷新 action');
    await mounted.act(async () => {
      click(retryRefreshBtn);
      await tick(4);
    });
    assert.ok(mounted.find((n) => n.props?.['data-desktop-refresh-status'] === 'refreshing'), 'clicking 重新刷新 enters refreshing state');
    await mounted.act(async () => {
      refreshGate.resolve();
      refreshGate = null;
      await lastRefreshPromise;
      await tick(6);
    });
    assert.equal(mounted.find((n) => n.props?.['data-desktop-refresh-status'] !== undefined), null, 'successful retry clears refresh warning');
    assert.equal(refreshCalls, 3);

    // 4. English localization check: zero untranslated Han characters or CJK punctuation across ALL states
    await mounted.act(async () => {
      uiBundle.exports.setUiLanguage('en');
      await tick(6);
    });
    try {
      const enText = mounted.text();
      assert.doesNotMatch(enText, HAN_RE, `English model setup leaked CJK: ${enText}`);
      const h = uiBundle.React.createElement;
      const baseBodyProps = {
        config: {
          mode: 'agy',
          openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
          agy: { executablePath: '', model: '', effort: '' },
          codex: { executablePath: '', model: '', effort: '' },
          providers: [],
          effective: { ready: false, label: 'Antigravity CLI · Default model', reason: 'no-route' },
          configPath: 'C:\\desktop.json',
        },
        actions: { saveCli: () => {}, testCli: () => {}, scan: () => {}, openCli: () => {} },
        working: '',
        error: '',
        onDismissError: () => {},
        onRetryRefresh: () => {},
      };
      const enStates = [
        { scanState: { status: 'scanning', kind: 'initial', readyCount: 0, providers: [], message: '' }, refreshState: { status: 'refreshing', label: 'Codex CLI · Default model', message: '' } },
        { scanState: { status: 'done', kind: 'manual', readyCount: 0, providers: [], message: '' }, refreshState: { status: 'error', label: '', message: 'refresh failed' } },
        { scanState: { status: 'timeout', kind: 'manual', readyCount: 0, providers: ['Antigravity CLI', 'Codex CLI'], message: '' }, refreshState: { status: 'idle', label: '', message: '' } },
        { scanState: { status: 'error', kind: 'manual', readyCount: 0, providers: [], message: 'scanner error' }, refreshState: { status: 'idle', label: '', message: '' } },
      ];
      for (const extra of enStates) {
        const view = uiBundle.mount(() => h(uiBundle.exports.DesktopSetupBody, { ...baseBodyProps, ...extra }));
        try {
          assert.doesNotMatch(view.text(), HAN_RE, `English state ${extra.scanState.status}/${extra.refreshState.status} leaked CJK: ${view.text()}`);
        } finally {
          view.unmount();
        }
      }
    } finally {
      uiBundle.exports.setUiLanguage('zh');
    }
  });
});

test('UI collapsed QuietCliStrip exposes cold-start scan error/timeout & retry outside <details>, and quick mode + OpenAI save failure + mid-scan stale save chaining work cleanly', async (t) => {
  await withBrowserGlobals(async () => {
    uiBundle.exports.setUiLanguage('zh');

    // 1. Cold-start QuietCliStrip error & timeout stay visible outside collapsed <details>
    let coldOutcome = 'error';
    let coldScans = 0;
    const coldCall = async (action) => {
      if (action === 'desktop.config.get') {
        return {
          mode: 'agy',
          openai: { providerId: 'deepseek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', hasKey: true, keyLast4: '9999' },
          agy: { executablePath: '', model: '', effort: '' },
          codex: { executablePath: '', model: '', effort: '' },
          providers: [],
          providersState: 'unscanned',
          effective: { ready: false, label: 'Antigravity CLI · 默认模型', reason: 'no-route' },
          configPath: 'C:\\desktop.json',
        };
      }
      if (action === 'desktop.providers.scan') {
        coldScans += 1;
        if (coldOutcome === 'error') throw new Error('cold scan boom');
        if (coldOutcome === 'timeout') {
          const err = new Error('probe timed out');
          err.name = 'TimeoutError';
          throw err;
        }
        return { providers: [], providersState: 'fresh' };
      }
      if (action === 'desktop.config.save') throw new Error('endpoint rejected');
      return {};
    };

    const coldMount = mountModelSetup(uiBundle, { call: coldCall });
    t.after(() => coldMount.unmount());
    await coldMount.act(async () => { await tick(8); });

    const detailsNode = coldMount.find((n) => n.type === 'details' && n.props?.['data-desktop-cli-card'] === 'quiet');
    assert.ok(detailsNode, 'collapsed QuietCliStrip renders after cold scan failure');
    assert.equal(detailsNode.props?.open, false, 'QuietCliStrip stays collapsed');
    assert.doesNotMatch(coldMount.text(detailsNode), /暂未检测到可直接使用的本机 CLI/, 'summary must not falsely say no CLI detected on scan error');
    const errOutside = coldMount.find((n) => n.props?.['data-desktop-scan-status'] === 'error');
    assert.ok(errOutside, 'scan error banner is rendered');
    assert.equal(coldMount.find((n) => n.props?.['data-desktop-scan-status'] === 'error', detailsNode), null, 'scan error banner must sit outside collapsed <details>');
    const retryOutside = coldMount.find((n) => n.type === 'button' && coldMount.text(n).includes('重新扫描'), errOutside);
    assert.ok(retryOutside, 'retry button is immediately reachable outside collapsed <details>');

    // Click retry -> TimeoutError also surfaces outside collapsed <details>
    coldOutcome = 'timeout';
    await coldMount.act(async () => { click(retryOutside); await tick(8); });
    const timeoutOutside = coldMount.find((n) => n.props?.['data-desktop-scan-status'] === 'timeout');
    assert.ok(timeoutOutside);
    assert.equal(coldMount.find((n) => n.props?.['data-desktop-scan-status'] === 'timeout', coldMount.find((n) => n.type === 'details')), null, 'timeout banner sits outside collapsed <details>');
    assert.equal(coldScans, 2);

    // 2. OpenAI endpoint save failure unlocks controls, shows error, and preserves typed draft
    const modelInput = coldMount.find((n) => n.type === 'input' && n.props?.value === 'deepseek-chat');
    assert.ok(modelInput);
    await coldMount.act(() => changeValue(modelInput, 'deepseek-reasoner-draft'));
    const openAiForm = coldMount.find((n) => n.type === 'form' && n.props?.className === 'desktop-model__endpoint');
    assert.ok(openAiForm);
    await coldMount.act(async () => {
      openAiForm.props.onSubmit(syntheticEvent());
      await tick(8);
    });
    assert.match(coldMount.text(), /endpoint rejected/);
    const afterModelInput = coldMount.find((n) => n.type === 'input' && n.props?.value === 'deepseek-reasoner-draft');
    assert.ok(afterModelInput, 'OpenAI draft survives failed saveOpenAiEndpoint');
    const submitBtn = coldMount.find((n) => n.type === 'button' && n.props?.type === 'submit');
    assert.ok(submitBtn && !submitBtn.props?.busy && !submitBtn.props?.disabled, 'OpenAI save button unlocks for retry');

    // 3. quick mode (ModelQuickEnable): stays hidden while scanning/failed, appears once ready
    const quickGate = deferred();
    const offered = [];
    const quickCall = async (action) => {
      if (action === 'desktop.config.get') {
        return {
          mode: 'openai',
          openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
          agy: {}, codex: {}, providers: [], providersState: 'unscanned',
          effective: { ready: false, label: '', reason: 'no-route' },
        };
      }
      if (action === 'desktop.providers.scan') {
        await quickGate.promise;
        return {
          providers: [{ id: 'agy', name: 'Antigravity CLI (agy)', supported: true, status: 'ready', executablePath: 'C:\\fake\\agy.exe', version: '1.5.20', reason: '' }],
          providersState: 'fresh',
        };
      }
      return {};
    };
    const h = uiBundle.React.createElement;
    const quickMount = uiBundle.mount(() => h(uiBundle.exports.AppContext.Provider, {
      value: { core: { call: quickCall, refresh: async () => {} } },
    }, h(uiBundle.exports.DesktopModelSetup, { quick: true, compact: true, onOffer: (v) => offered.push(v) })));
    t.after(() => quickMount.unmount());
    await quickMount.act(async () => { await tick(6); });
    assert.equal(quickMount.find((n) => n.props?.['data-desktop-model'] !== undefined), null, 'quick mode stays hidden while scanning with no ready CLI');
    assert.equal(offered.at(-1), false);
    await quickMount.act(async () => { quickGate.resolve(); await tick(8); });
    assert.ok(quickMount.find((n) => n.props?.['data-desktop-model'] === 'quick'), 'quick mode appears once ready CLI is discovered');
    assert.equal(offered.at(-1), true);

    // 4. Stale save mid-scan queues one follow-up background scan after the in-flight scan settles
    const firstScanGate = deferred();
    const chainedScanArgs = [];
    const chainCall = async (action, args) => {
      if (action === 'desktop.config.get') {
        return {
          mode: 'agy',
          openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
          agy: { executablePath: 'C:\\fake\\agy.exe', model: '', effort: '' },
          codex: { executablePath: '', model: '', effort: '' },
          providers: [
            { id: 'agy', name: 'Antigravity CLI (agy)', supported: true, status: 'ready', executablePath: 'C:\\fake\\agy.exe', version: '1.5.20', reason: '' },
            { id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', executablePath: 'C:\\fake\\codex.cmd', version: '0.172.0', reason: '' },
          ],
          providersState: 'stale',
          effective: { ready: true, label: 'Antigravity CLI · 默认模型', reason: 'ok' },
        };
      }
      if (action === 'desktop.providers.scan') {
        chainedScanArgs.push(args);
        if (chainedScanArgs.length === 1) await firstScanGate.promise;
        return {
          providers: [
            { id: 'agy', name: 'Antigravity CLI (agy)', supported: true, status: 'ready', executablePath: 'C:\\fake\\agy.exe', version: '1.5.20', reason: '' },
            { id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', executablePath: 'C:\\fake\\codex.cmd', version: '0.172.0', reason: '' },
          ],
          providersState: 'fresh',
        };
      }
      if (action === 'desktop.config.save') {
        return {
          mode: 'codex',
          openai: { providerId: 'deepseek', baseUrl: '', model: '', hasKey: false, keyLast4: '' },
          agy: { executablePath: 'C:\\fake\\agy.exe', model: '', effort: '' },
          codex: { executablePath: 'D:\\custom\\codex.exe', model: '', effort: '' },
          providers: [
            { id: 'agy', name: 'Antigravity CLI (agy)', supported: true, status: 'ready', executablePath: 'C:\\fake\\agy.exe', version: '1.5.20', reason: '' },
            { id: 'codex', name: 'Codex CLI', supported: true, status: 'ready', executablePath: 'C:\\fake\\codex.cmd', version: '0.172.0', reason: '' },
          ],
          providersState: 'stale',
          effective: { ready: true, label: 'Codex CLI · 默认模型', reason: 'ok' },
        };
      }
      return {};
    };
    const chainMount = mountModelSetup(uiBundle, { call: chainCall });
    t.after(() => chainMount.unmount());
    await chainMount.act(async () => { await tick(6); });
    assert.equal(chainedScanArgs.length, 1, 'initial stale load starts first background scan');
    const codexSwitch = chainMount.find((n) => n.type === 'button' && chainMount.text(n).includes('Codex'));
    await chainMount.act(() => click(codexSwitch));
    const enableCodex = chainMount.find((n) => n.type === 'button' && chainMount.text(n).includes('一键启用本机 codex'));
    await chainMount.act(async () => { click(enableCodex); await tick(6); });
    assert.equal(chainedScanArgs.length, 1, 'save mid-scan does not start overlapping second scan');
    await chainMount.act(async () => { firstScanGate.resolve(); await tick(10); });
    assert.equal(chainedScanArgs.length, 2, 'queued follow-up scan runs once the in-flight scan settles');
    assert.deepEqual(chainedScanArgs[1], { force: false }, 'queued follow-up scan uses non-force background scan');
  });
});

test('backend edge cases: force/path-change concurrency, rejection recovery, cold CLI save without path, and non-blocking recover', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-desktop-2116-edge-'));
  t.after(async () => {
    registerHostConcurrencyCap(null);
    await rm(work, { recursive: true, force: true });
  });
  const env = { ...process.env, DSH_HOME: join(work, 'dsh-home') };
  const configStore = createConfigStore({ env, home: join(work, 'home'), documentsDir: join(work, 'Documents') });

  let customCodex = '';
  let probeCalls = 0;
  let shouldThrow = true;
  let gateA = null;
  let gateB = null;
  const discovery = createProviderDiscovery({
    listCandidates: async (id, opts) => (id === 'codex' ? [opts?.customPath || 'C:\\auto\\codex.cmd'] : []),
    probeVersion: async (id, candidate) => {
      if (id !== 'codex') return { ok: false, reasonCode: 'not-installed' };
      probeCalls += 1;
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('transient probe failure');
      }
      if (candidate === 'C:\\auto\\codex.cmd' && gateA) await gateA.promise;
      if (candidate === 'D:\\new\\codex.exe' && gateB) await gateB.promise;
      return { ok: true, version: candidate.includes('new') ? '0.200.0' : '0.172.0', reason: '' };
    },
    listAgyModels: async () => ({ ok: false, models: [], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: 'account', detail: 'ok' }),
    listCodexModels: async () => ({ ok: true, models: [], reason: '' }),
    getCustomPath: (id) => (id === 'codex' ? customCodex : ''),
  });

  // 1. Rejection clears inFlight so subsequent scan succeeds
  await assert.rejects(() => discovery.scan(), /transient probe failure/);
  assert.equal(discovery.getCacheState().scanning, false, 'rejected scan clears inFlight');

  // 2. force:true with same key deduplicates onto in-flight scan; different key runs new scan & stale cannot overwrite newer cache
  gateA = deferred();
  const nonForce = discovery.scan({ force: false });
  const sameKeyForce = discovery.scan({ force: true });
  await tick(4);
  assert.equal(probeCalls, 2, 'force:true with same customKey deduplicates onto active in-flight scan');

  customCodex = 'D:\\new\\codex.exe';
  gateB = deferred();
  const newerScan = discovery.scan({ force: false });
  await tick(4);
  assert.equal(probeCalls, 3, 'different customKey starts a new probe');
  gateB.resolve();
  await newerScan;
  gateA.resolve();
  await Promise.all([nonForce, sameKeyForce]);
  assert.equal(discovery.getCached().find((p) => p.id === 'codex')?.version, '0.200.0', 'older slow scan must not overwrite newer custom-path cache');

  // 3. Cold desktop.config.save for codex without executablePath scans once so effective.ready is true
  const coldDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'codex' ? ['C:\\auto\\codex.cmd'] : []),
    probeVersion: async () => ({ ok: true, version: '0.172.0', reason: '' }),
    listAgyModels: async () => ({ ok: false, models: [], reason: '' }),
    checkCodexAuth: async () => ({ ok: true, authenticated: true, authMethod: 'account', detail: 'ok' }),
    listCodexModels: async () => ({ ok: true, models: [], reason: '' }),
  });
  const host = await createDesktopHost({
    configStore, providerDiscovery: coldDiscovery,
    openaiComplete: () => undefined, agyComplete: () => undefined, codexComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(), openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }), injectedComplete: async () => 'OK',
  });
  t.after(() => host.dispose());
  const coldSave = await host.call('desktop.config.save', { mode: 'codex', codex: { model: 'gpt-5.4' } });
  assert.equal(coldSave.ok, true);
  assert.equal(coldSave.value.effective.ready, true, 'cold CLI save without executablePath still resolves ready via fallback scan');

  // 4. desktop.config.recover does not block on slow probes
  const slowGate = deferred();
  let recoverProbes = 0;
  const slowDiscovery = createProviderDiscovery({
    listCandidates: async (id) => (id === 'agy' ? ['C:\\agy.exe'] : []),
    probeVersion: async () => { recoverProbes += 1; await slowGate.promise; return { ok: true, version: '1.0', reason: '' }; },
    listAgyModels: async () => ({ ok: true, models: [], reason: '' }),
  });
  const host2 = await createDesktopHost({
    configStore, providerDiscovery: slowDiscovery,
    openaiComplete: () => undefined, agyComplete: () => undefined, codexComplete: () => undefined,
    jobExecutor: createInProcessJobExecutor(), openExternal: async () => ({ ok: true }),
    ensureDir: (p) => mkdir(p, { recursive: true }), injectedComplete: async () => 'OK',
  });
  t.after(() => host2.dispose());
  const rec = await host2.call('desktop.config.recover', {});
  assert.equal(rec.ok, true);
  assert.equal(recoverProbes, 0, 'desktop.config.recover must not block on slow CLI probes');
  slowGate.resolve();
});
