import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { composeDesktopSidecar, resolveStudyCliPath } from '../packages/studyhub-desktop/entry/sidecar.mjs';
import {
  CORE_RUNTIME_MODULE_PATHS,
  LAZY_ADAPTER_SPECIFIERS,
  createLazyAgyWarm,
  createLazyModuleLoader,
  createLazyRetrievalRuntime,
  createSidecarAdapterPorts,
} from '../packages/studyhub-desktop/entry/sidecar-adapters.mjs';
import { agyWarmSpec } from '../packages/studyhub-desktop/domain/agy-warm-policy.js';
import { OPENAI_PRESETS, defaultDesktopConfig } from '../packages/studyhub-desktop/domain/config-policy.js';
import { createAgyWarm } from '../packages/studyhub-desktop/adapters/cli/agy-spare.mjs';
import { createOpenAiCompleteAdapter } from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';

const SIDECAR_BASE_URL = new URL('../packages/studyhub-desktop/entry/sidecar.mjs', import.meta.url);
const ALL_LAZY_SPECS = Object.values(LAZY_ADAPTER_SPECIFIERS);

function deferred() {
  let resolvePromise;
  let rejectPromise;
  const promise = new Promise((res, rej) => {
    resolvePromise = res;
    rejectPromise = rej;
  });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

test('composeDesktopSidecar cold boot loads only the 5 core runtime modules and defers all 10 action/retrieval adapters until used', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-lazy-sidecar-'));
  const dshHome = join(work, 'dsh');
  const library = join(work, 'library');
  await Promise.all([mkdir(dshHome, { recursive: true }), mkdir(library, { recursive: true })]);
  t.after(() => rm(work, { recursive: true, force: true }));

  const imported = [];
  const token = randomBytes(32).toString('hex');
  const sidecar = await composeDesktopSidecar({
    token,
    env: { ...process.env, DSH_HOME: dshHome, STUDYHUB_LIBRARY: library },
    importModule: (spec) => {
      imported.push(spec);
      return import(new URL(spec, SIDECAR_BASE_URL).href);
    },
  });
  t.after(() => sidecar.shutdown());

  const rpc = async (action, args = {}) => {
    const response = await fetch(`${sidecar.baseUrl}/api/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
      body: JSON.stringify({ action, args }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };

  assert.deepEqual([...imported].sort(), [...CORE_RUNTIME_MODULE_PATHS].sort());
  for (const lazySpec of ALL_LAZY_SPECS) {
    assert.equal(imported.includes(lazySpec), false, `cold boot must not eagerly import ${lazySpec}`);
  }

  // Ordinary cold-start RPCs must keep all 10 deferred modules unloaded.
  assert.equal((await rpc('desktop.boot')).ok, true);
  assert.equal((await rpc('desktop.config.get', { scan: false })).ok, true);
  assert.equal((await rpc('binding.get')).ok, true);
  assert.equal((await rpc('snapshot')).ok, true);
  assert.equal(imported.length, CORE_RUNTIME_MODULE_PATHS.length, 'boot/config/binding/snapshot must load zero deferred adapters');

  // Calling an action-only OS endpoint loads only open-external.mjs once, even on a rejected URL validation error.
  await rpc('app.open', { url: 'javascript:alert(1)' });
  assert.equal(imported.filter((spec) => spec === LAZY_ADAPTER_SPECIFIERS.openExternal).length, 1);
  await rpc('app.open', { url: 'file:///etc/passwd' });
  assert.equal(imported.filter((spec) => spec === LAZY_ADAPTER_SPECIFIERS.openExternal).length, 1, 'cached single-flight import is reused');
  assert.equal(imported.includes(LAZY_ADAPTER_SPECIFIERS.retrievalRuntime), false, 'unrelated retrieval runtime stays unloaded');
  assert.equal(imported.includes(LAZY_ADAPTER_SPECIFIERS.openaiAdapter), false, 'unrelated openai adapter stays unloaded');

  await sidecar.shutdown();
  assert.equal(imported.includes(LAZY_ADAPTER_SPECIFIERS.retrievalRuntime), false, 'shutdown without retrieval use never loads retrieval runtime');
  assert.equal(imported.includes(LAZY_ADAPTER_SPECIFIERS.agySpare), false, 'shutdown without agy use never loads agy-spare');
});

test('createLazyModuleLoader deduplicates concurrent loads and clears cache on transient rejection so retries succeed', async () => {
  const gate = deferred();
  let calls = 0;
  const load = createLazyModuleLoader(async (spec) => {
    calls += 1;
    if (calls === 1) {
      await gate.promise;
      throw new Error(`transient load failure: ${spec}`);
    }
    return { spec, attempt: calls };
  });

  const first = load('../adapters/os/open-external.mjs');
  const second = load('../adapters/os/open-external.mjs');
  await Promise.resolve();
  assert.equal(calls, 1, 'concurrent callers must share one in-flight import');
  gate.resolve();

  await assert.rejects(() => first, /transient load failure/);
  await assert.rejects(() => second, /transient load failure/);

  const recovered = await load('../adapters/os/open-external.mjs');
  assert.deepEqual(recovered, { spec: '../adapters/os/open-external.mjs', attempt: 2 });
  const cached = await load('../adapters/os/open-external.mjs');
  assert.equal(cached, recovered);
  assert.equal(calls, 2, 'resolved module stays cached after recovery');
});

test('createSidecarAdapterPorts preserves sync validation guards, capability declarations, lazy loading, and DI overrides', async () => {
  const imports = [];
  const calls = [];
  const fakeRunner = { kind: 'fake-runner' };
  const fakeWarm = { kind: 'fake-warm', sync() {}, dispose: async () => {} };

  const ports = createSidecarAdapterPorts({
    mods: {},
    env: { TEST_FLAG: '1' },
    dshHome: '/tmp/dsh-test',
    injectedComplete: null,
    getConfig: () => ({ mode: 'openai', agy: { prewarm: 'after-use' } }),
    getCustomPath: () => '',
    findReadyAgyPath: () => '',
    retrievalRuntime: null,
    importModule: async (spec) => {
      imports.push(spec);
      if (spec === LAZY_ADAPTER_SPECIFIERS.processRunner) return { createProcessRunner: () => fakeRunner };
      if (spec === LAZY_ADAPTER_SPECIFIERS.agySpare) return { createAgyWarm: () => fakeWarm };
      if (spec === LAZY_ADAPTER_SPECIFIERS.openaiAdapter) {
        return {
          createOpenAiCompleteAdapter: (cfg, opts) => async (sys, prompt) => {
            calls.push({ kind: 'openai', cfg, opts, sys, prompt });
            return 'OPENAI_OK';
          },
          listOpenAiModels: async (cfg) => [{ id: `model-from-${cfg.baseUrl}` }],
        };
      }
      if (spec === LAZY_ADAPTER_SPECIFIERS.agyAdapter) {
        return {
          createAgyCompleteAdapter: (cfg, opts) => async (sys, prompt) => {
            calls.push({ kind: 'agy', cfg, opts, sys, prompt });
            return 'AGY_OK';
          },
          probeCliVersion: async (runner, path) => ({ ok: true, runner, path }),
          probeAgyModels: async () => ({ ok: true, models: [] }),
        };
      }
      if (spec === LAZY_ADAPTER_SPECIFIERS.codexAdapter) {
        return {
          createCodexCompleteAdapter: (cfg, opts) => async (sys, prompt) => {
            calls.push({ kind: 'codex', cfg, opts, sys, prompt });
            return 'CODEX_OK';
          },
          probeCodexAuth: async () => ({ ok: true, authenticated: true }),
          probeCodexModels: async () => ({ ok: true, models: [] }),
        };
      }
      throw new Error(`unexpected import: ${spec}`);
    },
  });

  // 1. Sync validation guards return undefined with zero imports
  assert.equal(ports.actionAdapters.openaiComplete({ baseUrl: 'https://api.example.com', model: '', apiKey: 'sk-1' }), undefined);
  assert.equal(ports.actionAdapters.agyComplete({ executablePath: '   ' }), undefined);
  assert.equal(ports.actionAdapters.codexComplete({ executablePath: '' }), undefined);
  assert.deepEqual(imports, []);

  // 2. Sync capability declarations match adapters without triggering imports
  const agyFn = ports.actionAdapters.agyComplete({ executablePath: '/bin/agy' }, { fresh: true });
  const codexFn = ports.actionAdapters.codexComplete({ executablePath: '/bin/codex' }, { language: 'en' });
  const openaiFn = ports.actionAdapters.openaiComplete({ baseUrl: 'https://api.example.com', model: 'm1', apiKey: 'sk-1' }, { language: 'zh' });
  assert.equal(agyFn.supportsImages, false);
  assert.equal(agyFn.streamsOutput, undefined);
  assert.equal(codexFn.streamsOutput, false);
  assert.equal(codexFn.supportsImages, false);
  assert.equal(typeof openaiFn, 'function');
  assert.deepEqual(imports, [], 'building complete wrappers must stay lazy');

  // 3. Invoking fresh agyComplete skips agy-spare.mjs while loading agy-adapter + process-runner
  assert.equal(await agyFn('s', 'p'), 'AGY_OK');
  assert.equal(calls.at(-1).opts.warm, null, 'fresh agy call must not load or claim agyWarm');
  assert.equal(calls.at(-1).opts.runner, fakeRunner);
  assert.equal(imports.includes(LAZY_ADAPTER_SPECIFIERS.agySpare), false);

  // 4. Invoking non-fresh agyComplete loads agy-spare and passes warm handle
  const warmAgyFn = ports.actionAdapters.agyComplete({ executablePath: '/bin/agy' }, {});
  assert.equal(await warmAgyFn('s', 'p'), 'AGY_OK');
  assert.equal(calls.at(-1).opts.warm, fakeWarm);

  // 5. Invoking codexComplete and openaiComplete loads their respective adapters on demand
  assert.equal(await codexFn('s', 'p'), 'CODEX_OK');
  assert.equal(await openaiFn('s', 'p'), 'OPENAI_OK');
  assert.deepEqual(await ports.actionAdapters.openaiModels({ baseUrl: 'https://api.example.com' }), [{ id: 'model-from-https://api.example.com' }]);
  assert.equal(imports.filter((spec) => spec === LAZY_ADAPTER_SPECIFIERS.processRunner).length, 1, 'process-runner is shared singleton');

  // 6. DI overrides supplied in `mods` bypass dynamic imports completely
  let dynamicCalls = 0;
  const diPorts = createSidecarAdapterPorts({
    mods: {
      openExternalUrl: async (url) => ({ opened: url }),
      openCliTerminal: async (req, opts) => ({ launched: req, env: opts.env }),
    },
    env: { CUSTOM: 'yes' },
    dshHome: '/tmp/dsh-di',
    injectedComplete: async () => 'stub',
    getConfig: () => ({ mode: 'openai' }),
    getCustomPath: () => '',
    findReadyAgyPath: () => '',
    retrievalRuntime: null,
    importModule: async () => { dynamicCalls += 1; return {}; },
  });
  assert.equal(diPorts.agyWarm, null, 'injectedComplete disables agyWarm');
  assert.deepEqual(await diPorts.actionAdapters.openExternal('https://example.com'), { opened: 'https://example.com' });
  assert.deepEqual(await diPorts.actionAdapters.openCliTerminal({ provider: 'codex' }), { launched: { provider: 'codex' }, env: { CUSTOM: 'yes' } });
  assert.equal(dynamicCalls, 0);
});

test('createLazyAgyWarm and createLazyRetrievalRuntime stay unloaded until needed and dispose cleanly during mid-load races', async () => {
  // 1. agyWarm stays idle for openai / agy after-use, activates on always, and disposes cleanly if shutdown races import
  const agyGate = deferred();
  const agyEvents = [];
  let config = { mode: 'agy', agy: { prewarm: 'after-use' } };
  const lazyWarm = createLazyAgyWarm({
    mods: {},
    loadModule: async (spec) => {
      agyEvents.push(`load:${spec}`);
      await agyGate.promise;
      return {
        createAgyWarm: () => ({
          sync: () => agyEvents.push('warm:sync'),
          dispose: async () => agyEvents.push('warm:dispose'),
        }),
      };
    },
    getRunner: async () => ({ hold() {} }),
    getConfig: () => config,
    findExecutablePath: () => '/bin/agy',
    injectedComplete: null,
  });

  lazyWarm.sync();
  assert.deepEqual(agyEvents, [], 'after-use sync at boot must not import agy-spare');

  config = { mode: 'agy', agy: { prewarm: 'always' } };
  lazyWarm.sync();
  assert.deepEqual(agyEvents, [`load:${LAZY_ADAPTER_SPECIFIERS.agySpare}`]);

  const warmDisposing = lazyWarm.dispose();
  agyGate.resolve();
  await warmDisposing;
  assert.deepEqual(agyEvents, [`load:${LAZY_ADAPTER_SPECIFIERS.agySpare}`, 'warm:dispose'], 'mid-load dispose must dispose warm instance and never sync it');

  // 2. Lazy retrieval runtime handles sync reads before init, enrichStatus before ensureReady, and mid-load dispose
  const rtEvents = [];
  const rtLazy = createLazyRetrievalRuntime({
    mods: {},
    loadModule: async (spec) => {
      rtEvents.push(`load:${spec}`);
      if (spec === LAZY_ADAPTER_SPECIFIERS.retrievalRuntime) {
        return {
          createRetrievalRuntime: (ports) => ({
            ports,
            ensureReady: async () => ({ running: true }),
            ensureReadyIfConfigured: async () => ({ running: false }),
            asDshToolsService: () => ({ schemas: () => [{ name: 'rag_search' }], execute: async (i) => ({ ok: true, i }) }),
            enrichStatus: (raw) => ({ ...raw, enriched: true }),
            install: async () => ({ ok: true }),
            cancelInstall: () => ({ cancelled: true }),
            uninstall: async () => ({ ok: true }),
            restart: async () => ({ ok: true }),
            beforeRepair: async () => {},
            afterRepair: async () => ({ running: true }),
            stop: async () => {},
            dispose: async () => { rtEvents.push('rt:dispose'); },
            isRunning: () => true,
            getCandidate: () => ({ valid: true }),
          }),
        };
      }
      if (spec === LAZY_ADAPTER_SPECIFIERS.retrievalPorts) {
        return { createRetrievalRuntimePorts: (opts) => opts };
      }
      throw new Error(`unexpected spec: ${spec}`);
    },
    getRunner: async () => ({ kind: 'runner' }),
    env: {},
    dshHome: '/tmp/dsh',
  });

  const tools = rtLazy.asDshToolsService();
  assert.equal(rtLazy.isRunning(), false);
  assert.equal(rtLazy.getCandidate(), null);
  assert.deepEqual(rtLazy.cancelInstall(), { cancelled: false });
  assert.deepEqual(tools.schemas(), []);
  assert.deepEqual(rtEvents, [], 'sync reads before first retrieval action must trigger zero imports');

  // Calling enrichStatus before ensureReady (retrieval.endpoint.set path) loads lazily and returns enriched payload
  const enrichedFirst = await rtLazy.enrichStatus({ provider: 'builtin' });
  assert.deepEqual(enrichedFirst, { provider: 'builtin', enriched: true });
  assert.equal(rtLazy.isRunning(), true);
  assert.deepEqual(tools.schemas(), [{ name: 'rag_search' }]);
  assert.deepEqual(rtLazy.enrichStatus({ second: 1 }), { second: 1, enriched: true }, 'subsequent enrichStatus runs synchronously');
  await rtLazy.dispose();
  assert.ok(rtEvents.includes('rt:dispose'));

  // Mid-load disposal race for retrieval runtime
  const raceGate = deferred();
  const raceEvents = [];
  const racingRt = createLazyRetrievalRuntime({
    mods: {},
    loadModule: async (spec) => {
      raceEvents.push(`load:${spec}`);
      if (spec === LAZY_ADAPTER_SPECIFIERS.retrievalRuntime) {
        await raceGate.promise;
        return { createRetrievalRuntime: () => ({ dispose: async () => raceEvents.push('race:dispose') }) };
      }
      return { createRetrievalRuntimePorts: (opts) => opts };
    },
    getRunner: async () => ({}),
    env: {},
    dshHome: '/tmp/dsh',
  });
  const readyPromise = racingRt.ensureReady({ allowStart: true });
  const disposePromise = racingRt.dispose();
  raceGate.resolve();
  const [readyOutcome] = await Promise.all([readyPromise, disposePromise]);
  assert.deepEqual(readyOutcome, { running: false, candidate: null, notStarted: false });
  assert.ok(raceEvents.includes('race:dispose'), 'retrieval runtime created during shutdown must be disposed immediately');
});

test('resolveStudyCliPath probes candidate paths concurrently with Promise.all while preserving priority order', async () => {
  const runtimeRoot = join(tmpdir(), 'studyhub-runtime-root-test');
  const expectedRuntimeCli = join(resolve(runtimeRoot), 'scripts', 'study-cli.mjs');
  const firstGate = deferred();
  const secondGate = deferred();
  const started = [];

  const resolving = resolveStudyCliPath(
    { STUDYHUB_DESKTOP_RUNTIME_ROOT: runtimeRoot },
    async (candidate) => {
      started.push(candidate);
      if (started.length === 1) {
        await firstGate.promise;
        return;
      }
      await secondGate.promise;
    },
  );

  // Both access() probes MUST start concurrently before either resolves (would deadlock if sequential!)
  await Promise.resolve();
  assert.equal(started.length, 2, 'both candidate paths must be probed concurrently via Promise.all');
  assert.equal(started[0], expectedRuntimeCli);

  // Resolve the fallback (2nd) candidate FIRST, then runtime root (1st) -> runtime root must still win by priority!
  secondGate.resolve();
  await Promise.resolve();
  firstGate.resolve();
  assert.equal(await resolving, expectedRuntimeCli, 'STUDYHUB_DESKTOP_RUNTIME_ROOT must take priority regardless of resolution order');

  // Fallback wins when runtime root is missing
  const fallback = await resolveStudyCliPath(
    { STUDYHUB_DESKTOP_RUNTIME_ROOT: runtimeRoot },
    async (candidate) => {
      if (candidate === expectedRuntimeCli) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    },
  );
  assert.ok(fallback.endsWith(join('scripts', 'study-cli.mjs')));
  assert.notEqual(fallback, expectedRuntimeCli);

  // Empty string when no candidate exists
  const missing = await resolveStudyCliPath(
    { STUDYHUB_DESKTOP_RUNTIME_ROOT: runtimeRoot },
    async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
  );
  assert.equal(missing, '');
});

test('openaiComplete memoizes adapter creation per runner so OpenCode Go keeps one x-opencode-session across repeated calls', async () => {
  const goPreset = OPENAI_PRESETS.find((preset) => preset.id === 'opencode-go');
  assert.ok(goPreset?.baseUrl);
  const sessions = [];
  let adapterCreates = 0;

  const ports = createSidecarAdapterPorts({
    mods: {},
    env: {},
    dshHome: '/tmp/dsh-go',
    injectedComplete: null,
    getConfig: () => defaultDesktopConfig(),
    getCustomPath: () => '',
    findReadyAgyPath: () => '',
    retrievalRuntime: null,
    importModule: async (spec) => {
      assert.equal(spec, LAZY_ADAPTER_SPECIFIERS.openaiAdapter);
      return {
        createOpenAiCompleteAdapter: (cfg, opts) => {
          adapterCreates += 1;
          return createOpenAiCompleteAdapter(cfg, opts);
        },
      };
    },
  });

  const fakeFetch = async (_url, init) => {
    sessions.push(init.headers['x-opencode-session']);
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }),
    };
  };

  const runner = ports.actionAdapters.openaiComplete(
    { providerId: 'opencode-go', baseUrl: goPreset.baseUrl, model: 'glm-5', apiKey: 'oc-go-key-1234567890' },
    { fetch: fakeFetch, report: () => {} },
  );
  assert.equal(adapterCreates, 0, 'adapter stays unloaded until first invocation');

  assert.equal(await runner('sys', 'first', { stream: false }), 'OK');
  assert.equal(await runner('sys', 'second', { stream: false }), 'OK');
  assert.equal(adapterCreates, 1, 'same runner must instantiate createOpenAiCompleteAdapter only once');
  assert.equal(sessions.length, 2);
  assert.ok(sessions[0]?.startsWith('ses_'));
  assert.equal(sessions[0], sessions[1], 'x-opencode-session must stay identical across repeated calls on one runner');
});

test('after-use lazy agyWarm seeds config flags on first ensure() so subsequent model changes drop stale spares, and dispose() is strictly idempotent', async (t) => {
  const holds = [];
  const firstHold = deferred();
  const fakeRunner = {
    run: async () => { throw new Error('unused'); },
    hold: async (request) => {
      let resolveExit;
      const child = {
        request,
        ended: false,
        exited: new Promise((resolve) => { resolveExit = resolve; }),
        run: async () => ({}),
        terminate: async () => { child.ended = true; resolveExit(); },
      };
      holds.push(child);
      if (holds.length === 1) firstHold.resolve(child);
      return child;
    },
  };

  let agyImports = 0;
  let config = {
    ...defaultDesktopConfig(),
    mode: 'agy',
    agy: { executablePath: '/bin/agy', model: 'gemini-a', effort: 'low', prewarm: 'after-use' },
  };
  const lazyWarm = createLazyAgyWarm({
    mods: {},
    loadModule: async (spec) => {
      assert.equal(spec, LAZY_ADAPTER_SPECIFIERS.agySpare);
      agyImports += 1;
      return { createAgyWarm };
    },
    getRunner: async () => fakeRunner,
    getConfig: () => config,
    findExecutablePath: () => '',
    injectedComplete: null,
  });
  t.after(() => lazyWarm.dispose());

  // 1. Boot sync in after-use stays unloaded and spawns nothing.
  lazyWarm.sync();
  assert.equal(agyImports, 0);
  assert.equal(holds.length, 0);

  // 2. First call triggers ensure() -> seeds `seen` with model A (no extra spawn) -> claim() spawns spare for model A.
  const warm = await lazyWarm.ensure();
  assert.equal(agyImports, 1);
  assert.equal(holds.length, 0, 'seeding seen on after-use must not spawn a spare before claim()');
  assert.equal(warm.claim(agyWarmSpec({ executablePath: '/bin/agy', model: 'gemini-a', effort: 'low' }, 600_000)), null);
  await firstHold.promise;
  assert.equal(holds.length, 1, 'claim() starts one spare for model A');
  assert.equal(holds[0].ended, false);

  // 3. Changing model and running sync() immediately drops the stale spare instead of keeping it alive.
  config = { ...config, agy: { ...config.agy, model: 'gemini-b' } };
  lazyWarm.sync();
  await holds[0].exited;
  assert.equal(holds[0].ended, true, 'changing model in after-use mode must immediately drop the stale spare');

  // 4. Calling dispose() twice on both lazyWarm and lazyRetrieval invokes underlying dispose() exactly once.
  let warmDisposeCalls = 0;
  const idempotentWarm = createLazyAgyWarm({
    mods: { createAgyWarm: () => ({ sync() {}, dispose: async () => { warmDisposeCalls += 1; } }) },
    loadModule: async () => ({}),
    getRunner: async () => ({ hold() {} }),
    getConfig: () => ({ mode: 'agy', agy: { prewarm: 'after-use' } }),
    findExecutablePath: () => '',
    injectedComplete: null,
  });
  await idempotentWarm.ensure();
  await Promise.all([idempotentWarm.dispose(), idempotentWarm.dispose()]);
  await idempotentWarm.dispose();
  assert.equal(warmDisposeCalls, 1, 'createLazyAgyWarm.dispose() must be strictly idempotent');

  let rtDisposeCalls = 0;
  const idempotentRt = createLazyRetrievalRuntime({
    mods: {
      createRetrievalRuntime: () => ({
        ensureReady: async () => ({ running: true }),
        asDshToolsService: () => ({ schemas: () => [], execute: async () => ({}) }),
        dispose: async () => { rtDisposeCalls += 1; },
      }),
      createRetrievalRuntimePorts: () => ({}),
      createProcessRunner: () => ({}),
    },
    loadModule: async () => ({}),
    getRunner: async () => ({}),
    env: {},
    dshHome: '/tmp/dsh-idempotent',
  });
  await idempotentRt.ensureReady({ allowStart: true });
  await Promise.all([idempotentRt.dispose(), idempotentRt.dispose()]);
  await idempotentRt.dispose();
  assert.equal(rtDisposeCalls, 1, 'createLazyRetrievalRuntime.dispose() must be strictly idempotent');
});
