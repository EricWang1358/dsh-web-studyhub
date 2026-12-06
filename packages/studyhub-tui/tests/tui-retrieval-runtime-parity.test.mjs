// Parity & lifecycle tests for TUI host retrievalRuntime wiring (#2262).
// Run: node --test packages/studyhub-tui/tests/tui-retrieval-runtime-parity.test.mjs
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { tsImport } from 'tsx/esm/api';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../../..');

const { createTuiHost } = await tsImport('../src/host/tui-host.ts', import.meta.url);
const { describeRetrievalBadge, buildRetrievalProviderChoices } = await tsImport(
  '../src/views/settings/workspace-model.ts',
  import.meta.url,
);
const { composeDesktopSidecar } = await import('../../studyhub-desktop/entry/sidecar.mjs');
const { createProcessRunner } = await import('../../studyhub-desktop/adapters/cli/process-runner.mjs');
const { createConfigStore } = await import('../../studyhub-desktop/adapters/storage/config-store.mjs');

const COMPANION_PROVIDER = 'mcp:mcp__studyhub__query_documents';
const PREV_DSH_HOME = process.env.DSH_HOME;
const tempDirs = [];

async function makeTempDir(label) {
  const dir = await mkdtemp(join(tmpdir(), `tui-retrieval-2262-${label}-`));
  tempDirs.push(dir);
  return dir;
}

after(async () => {
  if (PREV_DSH_HOME === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = PREV_DSH_HOME;
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })));
});

function pidExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function fakeMcpServerSource(spawnLogPath) {
  return `
import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(spawnLogPath)}, JSON.stringify({
  pid: process.pid,
  hfEndpoint: process.env.HF_ENDPOINT || '',
}) + '\\n');

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  const lines = buf.split('\\n');
  buf = lines.pop() || '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.method === 'initialize') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'studyhub-fake-retrieval', version: '1.0.0' },
        },
      }) + '\\n');
    } else if (msg.method === 'tools/list') {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          tools: [
            {
              name: 'query_documents',
              description: 'Search indexed pages',
              inputSchema: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'integer' } }, required: ['query'] },
            },
            {
              name: 'ingest_data',
              description: 'Ingest a page',
              inputSchema: { type: 'object', properties: { content: { type: 'string' }, metadata: { type: 'object' } }, required: ['content', 'metadata'] },
            },
            {
              name: 'delete_file',
              description: 'Delete a source',
              inputSchema: { type: 'object', properties: { source: { type: 'string' } }, required: ['source'] },
            },
          ],
        },
      }) + '\\n');
    } else if (msg.method === 'tools/call') {
      const name = msg.params?.name || '';
      const args = msg.params?.arguments || {};
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify([{ text: 'hit:' + (args.query || name), sourceId: 'p1', score: 0.9 }]) }],
        },
      }) + '\\n');
    }
  }
});
`;
}

async function createRetrievalFixture(dir, spawnLogPath, version = '5.5.0') {
  await mkdir(join(dir, 'node_modules', 'mcp-local-rag'), { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({ name: '@ericwang1358/studyhub-retrieval', version, type: 'module' }, null, 2),
    'utf8',
  );
  await writeFile(
    join(dir, 'node_modules', 'mcp-local-rag', 'package.json'),
    JSON.stringify({ name: 'mcp-local-rag', version: '0.20.0', main: './index.js' }),
    'utf8',
  );
  await writeFile(join(dir, 'node_modules', 'mcp-local-rag', 'index.js'), 'module.exports = {};\n', 'utf8');
  await writeFile(join(dir, 'server.mjs'), fakeMcpServerSource(spawnLogPath), 'utf8');
  await writeFile(join(dir, 'heal.js'), 'export async function healIndex() { return {}; }\n', 'utf8');
}

async function readSpawnLog(spawnLogPath) {
  try {
    const raw = await readFile(spawnLogPath, 'utf8');
    return raw.trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

async function createSandbox(label, { seedCompanion = true } = {}) {
  const box = await makeTempDir(label);
  const dshHome = join(box, 'dsh-home');
  const home = join(box, 'home');
  const libraryRoot = join(box, 'library');
  const spawnLogPath = join(box, 'spawns.jsonl');
  await mkdir(join(dshHome, 'study'), { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(libraryRoot, { recursive: true });
  let initialSettingsText = '';
  const settingsPath = join(dshHome, 'study', 'retrieval.json');
  if (seedCompanion) {
    initialSettingsText = `${JSON.stringify({ provider: COMPANION_PROVIDER, explicit: true }, null, 2)}\n`;
    await writeFile(settingsPath, initialSettingsText, 'utf8');
  }
  process.env.DSH_HOME = dshHome;
  return { box, dshHome, home, libraryRoot, spawnLogPath, settingsPath, initialSettingsText };
}

describe('TUI host retrievalRuntime parity (#2262)', () => {
  test('1) cold boot stays strictly lazy (0 child processes spawned) and disposes cleanly', async () => {
    const sb = await createSandbox('cold-lazy');
    const retrievalDir = join(sb.box, 'tools', 'retrieval');
    await createRetrievalFixture(retrievalDir, sb.spawnLogPath);

    const baseRunner = createProcessRunner();
    let spawnPersistentCalls = 0;
    const runner = {
      ...baseRunner,
      spawnPersistent(req) {
        spawnPersistentCalls += 1;
        appendFileSync(sb.spawnLogPath, '');
        return baseRunner.spawnPersistent(req);
      },
    };

    const env = { ...process.env, DSH_HOME: sb.dshHome, STUDYHUB_LIBRARY: sb.libraryRoot, STUDYHUB_DESKTOP_RETRIEVAL_DIR: retrievalDir };
    const host = await createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      runner,
      injectedComplete: async () => 'ok',
    });
    try {
      assert.equal(spawnPersistentCalls, 0, 'createTuiHost cold boot must not spawn retrieval child');
      assert.deepEqual(await readSpawnLog(sb.spawnLogPath), []);
    } finally {
      await host.dispose();
    }
    assert.equal(host.disposed, true);
  });

  test('2) desktop-installed extension parity with composeDesktopSidecar, restart, hot endpoint reload, and clean dispose', async (t) => {
    const sb = await createSandbox('desktop-parity');
    const retrievalDir = join(sb.box, 'tools', 'retrieval');
    await createRetrievalFixture(retrievalDir, sb.spawnLogPath);

    const env = { ...process.env, DSH_HOME: sb.dshHome, STUDYHUB_LIBRARY: sb.libraryRoot, STUDYHUB_DESKTOP_RETRIEVAL_DIR: retrievalDir };

    // Desktop baseline
    const sidecar = await composeDesktopSidecar({ token: 'a'.repeat(32), env, injectedComplete: async () => 'ok' });
    let deskStatus;
    let deskCov;
    let deskTest;
    try {
      deskStatus = await sidecar.host.call('retrieval.status', {});
      deskCov = await sidecar.host.call('retrieval.index.coverage', {});
      deskTest = await sidecar.host.call('retrieval.test', {});
    } finally {
      await sidecar.shutdown();
    }
    assert.equal(deskStatus.ok, true);
    assert.equal(deskStatus.value.effective, COMPANION_PROVIDER);
    assert.equal(deskCov.value.canIndex, true);
    assert.equal(deskTest.value.ok, true);

    const desktopSpawns = await readSpawnLog(sb.spawnLogPath);
    assert.equal(desktopSpawns.length, 1);
    assert.equal(pidExists(desktopSpawns[0].pid), false, 'sidecar.shutdown() must terminate retrieval child');

    // TUI host on exact same DSH_HOME + libraryRoot + STUDYHUB_DESKTOP_RETRIEVAL_DIR
    const tuiHost = await createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      injectedComplete: async () => 'ok',
    });
    t.after(() => tuiHost.dispose());

    // Still lazy before any retrieval action
    assert.equal((await readSpawnLog(sb.spawnLogPath)).length, 1);

    const tuiStatus = await tuiHost.call('retrieval.status', {});
    assert.equal(tuiStatus.ok, true, tuiStatus.error?.message);
    assert.equal(tuiStatus.value.effective, COMPANION_PROVIDER);
    assert.equal(tuiStatus.value.missing, undefined);
    assert.equal(tuiStatus.value.companion?.running, true);
    assert.equal(tuiStatus.value.extension?.installed, true);
    assert.equal(tuiStatus.value.extension?.source, 'desktop');
    assert.equal(tuiStatus.value.hostCanSearch, true);
    assert.ok(tuiStatus.value.providers.some((p) => p.id === COMPANION_PROVIDER));
    assert.deepEqual(describeRetrievalBadge(tuiStatus.value, true, 'zh', false), { label: '已就绪 ✓', tone: 'success' });
    assert.ok(buildRetrievalProviderChoices(tuiStatus.value).includes(COMPANION_PROVIDER));

    const tuiCov = await tuiHost.call('retrieval.index.coverage', {});
    assert.equal(tuiCov.ok, true, tuiCov.error?.message);
    assert.equal(tuiCov.value.canIndex, true);

    const tuiTest = await tuiHost.call('retrieval.test', {});
    assert.equal(tuiTest.ok, true, tuiTest.error?.message);
    assert.equal(tuiTest.value.ok, true);
    assert.ok(tuiTest.value.hits >= 1);

    // Provider switching: builtin -> mcp -> check
    const setBuiltin = await tuiHost.call('retrieval.set', { provider: 'builtin' });
    assert.equal(setBuiltin.ok, true, setBuiltin.error?.message);
    assert.equal(setBuiltin.value.effective, 'builtin');
    assert.equal(setBuiltin.value.selected, 'builtin');

    const setMcp = await tuiHost.call('retrieval.set', { provider: COMPANION_PROVIDER });
    assert.equal(setMcp.ok, true, setMcp.error?.message);
    assert.equal(setMcp.value.effective, COMPANION_PROVIDER);
    assert.equal(setMcp.value.selected, COMPANION_PROVIDER);

    // Extension restart spawns a fresh child and kills the prior one
    const beforeRestartSpawns = await readSpawnLog(sb.spawnLogPath);
    const firstTuiPid = beforeRestartSpawns[1].pid;
    const restartRes = await tuiHost.call('retrieval.extension.restart', {});
    assert.equal(restartRes.ok, true, restartRes.error?.message);
    assert.equal(restartRes.value.companion?.running, true);
    const afterRestartSpawns = await readSpawnLog(sb.spawnLogPath);
    assert.equal(afterRestartSpawns.length, 3);
    const secondTuiPid = afterRestartSpawns[2].pid;
    assert.notEqual(secondTuiPid, firstTuiPid);
    assert.equal(pidExists(firstTuiPid), false);

    // Endpoint update hot-restarts companion with new HF_ENDPOINT
    const endpointRes = await tuiHost.call('retrieval.endpoint.set', { endpoint: 'https://hf-mirror.example' });
    assert.equal(endpointRes.ok, true, endpointRes.error?.message);
    assert.equal(endpointRes.value.hfEndpoint, 'https://hf-mirror.example');
    assert.equal(endpointRes.value.companion?.running, true);
    const afterEndpointSpawns = await readSpawnLog(sb.spawnLogPath);
    assert.equal(afterEndpointSpawns.length, 4);
    const thirdTuiPid = afterEndpointSpawns[3].pid;
    assert.notEqual(thirdTuiPid, secondTuiPid);
    assert.equal(afterEndpointSpawns[3].hfEndpoint, 'https://hf-mirror.example');
    assert.equal(pidExists(secondTuiPid), false);

    // host.dispose() cleanly terminates the active MCP child
    await tuiHost.dispose();
    assert.equal(pidExists(thirdTuiPid), false, 'host.dispose() must terminate the retrieval child process');
  });

  test('3) discovers and lazy-starts DSH-profile retrieval extension when STUDYHUB_DESKTOP_RETRIEVAL_DIR is unset', async (t) => {
    const sb = await createSandbox('dsh-profile');
    const dshRetrievalDir = join(sb.dshHome, 'profiles', 'desktop', 'node_modules', '@ericwang1358', 'studyhub-retrieval');
    await createRetrievalFixture(dshRetrievalDir, sb.spawnLogPath, '4.9.0');

    const env = { ...process.env, DSH_HOME: sb.dshHome, STUDYHUB_LIBRARY: sb.libraryRoot };
    delete env.STUDYHUB_DESKTOP_RETRIEVAL_DIR;
    delete env.XDG_DATA_HOME;
    delete env.LOCALAPPDATA;

    const tuiHost = await createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      injectedComplete: async () => 'ok',
    });
    t.after(() => tuiHost.dispose());

    const statusRes = await tuiHost.call('retrieval.status', {});
    assert.equal(statusRes.ok, true, statusRes.error?.message);
    assert.equal(statusRes.value.extension?.installed, true);
    assert.equal(statusRes.value.extension?.source, 'dsh');
    assert.equal(statusRes.value.extension?.canUninstall, false);
    assert.equal(statusRes.value.companion?.running, true);
    assert.equal(statusRes.value.effective, COMPANION_PROVIDER);

    const spawns = await readSpawnLog(sb.spawnLogPath);
    assert.equal(spawns.length, 1);
    await tuiHost.dispose();
    assert.equal(pidExists(spawns[0].pid), false);
  });

  test('4) uninstalled state reports builtin without clobbering retrieval.json', async (t) => {
    const sb = await createSandbox('uninstalled');
    const env = { ...process.env, DSH_HOME: sb.dshHome, STUDYHUB_LIBRARY: sb.libraryRoot };
    delete env.STUDYHUB_DESKTOP_RETRIEVAL_DIR;
    delete env.XDG_DATA_HOME;
    delete env.LOCALAPPDATA;

    const tuiHost = await createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      injectedComplete: async () => 'ok',
    });
    t.after(() => tuiHost.dispose());

    const statusRes = await tuiHost.call('retrieval.status', {});
    assert.equal(statusRes.ok, true, statusRes.error?.message);
    assert.equal(statusRes.value.effective, 'builtin');
    assert.equal(statusRes.value.selected, 'builtin');
    assert.equal(statusRes.value.missing, undefined);
    assert.equal(statusRes.value.extension?.installed, false);
    assert.equal(statusRes.value.extension?.source, 'none');
    assert.equal(await readFile(sb.settingsPath, 'utf8'), sb.initialSettingsText, 'retrieval.json must not be clobbered');
  });

  test('5) backward-compatible stubbed deps seam and options.retrievalRuntime override', async (t) => {
    const sb = await createSandbox('seam', { seedCompanion: false });
    const env = { ...process.env, DSH_HOME: sb.dshHome, STUDYHUB_LIBRARY: sb.libraryRoot };

    // 5a) Stubbed desktop-deps without createRetrievalRuntime / createRetrievalRuntimePorts
    const stubKey = '__studyhub_tui_retrieval_stub_2262__';
    const { createDesktopHost } = await import('../../studyhub-desktop/application/desktop-host.js');
    const { createInProcessJobExecutor } = await import('../../studyhub-desktop/adapters/runtime/job-executor.mjs');
    globalThis[stubKey] = {
      loadDesktopDeps: async () => ({
        desktopRoot: resolve(repoRoot, 'packages', 'studyhub-desktop'),
        createDesktopHost,
        createProviderDiscovery: () => ({ scan: async () => [], getCached: () => [], findReadyPath: () => '', findReadyAgyPath: () => '', findReadyCodexPath: () => '' }),
        createConfigStore: (opts) => createConfigStore(opts),
        createProcessRunner: () => ({ run: async () => ({ code: 0, stdout: '', stderr: '' }) }),
        createDesktopLibraryEvents: () => null,
        createInProcessJobExecutor: () => createInProcessJobExecutor(),
        createOpenAiCompleteAdapter: () => undefined,
        createAgyCompleteAdapter: () => undefined,
        createCodexCompleteAdapter: () => undefined,
        openableExternalUrl: () => null,
        localizeProviders: (providers) => providers,
        resolveEffectiveModel: () => ({ ready: false, label: '', reason: '', provider: '', model: '', maxConcurrency: null, defaultConcurrency: null }),
        redactDesktopConfig: (config) => config,
        normalizeDesktopConfig: (config) => config,
        OPENAI_PRESETS: [],
        spawnDetached: () => {},
      }),
    };
    t.after(() => { delete globalThis[stubKey]; });

    const compiled = await build({
      entryPoints: [resolve(repoRoot, 'packages/studyhub-tui/src/host/tui-host.ts')],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      plugins: [{
        name: 'tui-host-retrieval-stub',
        setup(builder) {
          builder.onResolve({ filter: /^signal-exit$/ }, () => ({ path: 'signal-exit', namespace: 'tui-stub' }));
          builder.onLoad({ filter: /^signal-exit$/, namespace: 'tui-stub' }, () => ({ contents: 'export const onExit = () => () => {};', loader: 'js' }));
          builder.onResolve({ filter: /^\.\/desktop-deps\.js$/ }, () => ({ path: 'desktop-deps', namespace: 'tui-stub' }));
          builder.onLoad({ filter: /^desktop-deps$/, namespace: 'tui-stub' }, () => ({
            contents: `export const loadDesktopDeps = () => globalThis[${JSON.stringify(stubKey)}].loadDesktopDeps();`,
            loader: 'js',
          }));
        },
      }],
      logLevel: 'silent',
    });

    const tuiMod = { exports: {} };
    const { createRequire } = await import('node:module');
    const localRequire = createRequire(import.meta.url);
    new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(localRequire, tuiMod, tuiMod.exports);

    const stubbedHost = await tuiMod.exports.createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      injectedComplete: async () => 'ok',
    });
    t.after(() => stubbedHost.dispose());
    const stubbedStatus = await stubbedHost.call('retrieval.status', {});
    assert.equal(stubbedStatus.ok, true);
    await stubbedHost.dispose();

    // 5b) Explicit options.retrievalRuntime override is forwarded and disposed
    let customReadyCalls = 0;
    let customDisposeCalls = 0;
    const customRuntime = {
      ensureReady: async () => { customReadyCalls += 1; return { running: false }; },
      ensureReadyIfConfigured: async () => ({ running: false }),
      asDshToolsService: () => ({ schemas: () => [], execute: async () => ({}) }),
      enrichStatus: (raw) => ({ ...(raw || {}), customInjected: true }),
      restart: async () => ({ running: false }),
      isRunning: () => false,
      getCandidate: () => null,
      dispose: async () => { customDisposeCalls += 1; },
    };
    const overrideHost = await createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      injectedComplete: async () => 'ok',
      retrievalRuntime: customRuntime,
    });
    t.after(() => overrideHost.dispose());
    const customStatus = await overrideHost.call('retrieval.status', {});
    assert.equal(customStatus.ok, true, customStatus.error?.message);
    assert.equal(customReadyCalls, 1);
    assert.equal(customStatus.value.customInjected, true);
    await overrideHost.dispose();
    assert.equal(customDisposeCalls, 1);

    // 5c) Explicit null disables retrievalRuntime cleanly
    const disabledHost = await createTuiHost({
      env,
      home: sb.home,
      libraryRoot: sb.libraryRoot,
      skipAutoProbe: true,
      injectedComplete: async () => 'ok',
      retrievalRuntime: null,
    });
    t.after(() => disabledHost.dispose());
    const disabledRestart = await disabledHost.call('retrieval.extension.restart', {});
    assert.equal(disabledRestart.ok, false);
    assert.match(disabledRestart.error?.message || '', /Unknown study action/);
  });
});
