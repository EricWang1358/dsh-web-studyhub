import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeDesktopSidecar } from '../packages/studyhub-desktop/entry/sidecar.mjs';
import { createProcessRunner } from '../packages/studyhub-desktop/adapters/cli/process-runner.mjs';
import { createRetrievalRuntimePorts } from '../packages/studyhub-desktop/adapters/retrieval/runtime-ports.mjs';
import { createRetrievalRuntime } from '../packages/studyhub-desktop/application/retrieval-runtime.js';
import { retrievalAssetName, retrievalChecksumsName } from '../packages/studyhub-desktop/domain/retrieval-policy.js';
import { createZipBuffer } from '../packages/studyhub-desktop/scripts/zip-utils.mjs';
import { currentVersion } from '../lib/update-check.js';
import { loadUi } from './helpers/ui-module.mjs';
import { until } from './helpers/wait.mjs';

/* How long the desktop page waits for one answer of its sidecar. The 一键安装 of the search extension downloads a large bundle, each download
   with minutes of its own; the page must not call it failed while the sidecar is still at it. */

const ui = await loadUi(`
  export { runInstall, cancelInstall } from './ui/retrieval-extension-flow.js';
  export { createDesktopCall } from './ui/desktop/ipc.js';
`);
const SECOND = 1000;

/** Deadlines made with AbortSignal.timeout (the page's per-request one, and each download's) run on a clock the test moves by hand. */
function handClock(t) {
  const real = AbortSignal.timeout, waiting = [];
  let now = 0;
  AbortSignal.timeout = ms => {
    const controller = new AbortController();
    waiting.push({ due: now + ms, controller });
    return controller.signal;
  };
  t.after(() => { AbortSignal.timeout = real; });
  return {
    pass(ms) {
      now += ms;
      for (const entry of waiting) if (entry.due <= now) entry.controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    },
  };
}

/** A search server that only answers the handshake and lists no tools. */
const QUIET_SERVER = `
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    const result = message.method === 'initialize' ? { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'quiet', version: '1.0.0' } }
      : message.method === 'tools/list' ? { tools: [] } : null;
    if (result) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result }) + '\\n');
  }
});
`;

test('一键安装 of the search extension on a slow connection ends as installed, not as a failure while the sidecar is still downloading', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-desktop-long-install-'));
  const priorHome = process.env.DSH_HOME;
  const undo = [async () => {
    if (priorHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = priorHome;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }];
  t.after(async () => { for (const step of undo.reverse()) await step(); });

  const version = currentVersion(), asset = retrievalAssetName(version);
  const zip = createZipBuffer([
    { name: 'package.json', data: Buffer.from(JSON.stringify({ name: '@ericwang1358/studyhub-retrieval', version, type: 'module' })) },
    { name: 'server.mjs', data: Buffer.from(QUIET_SERVER) },
    { name: 'node_modules/mcp-local-rag/package.json', data: Buffer.from('{"name":"mcp-local-rag","version":"0.20.0","main":"./index.js"}') },
    { name: 'node_modules/mcp-local-rag/index.js', data: Buffer.from('module.exports = {};\n') },
  ]);
  const files = { [retrievalChecksumsName(version)]: Buffer.from(`${createHash('sha256').update(zip).digest('hex')}  ${asset}\n`), [asset]: zip };
  // The release host: each file is handed over only when the test lets it, and a download whose own deadline passed fails as a real one would.
  const asked = [];
  const releaseHost = (url, { signal } = {}) => new Promise((resolve, reject) => {
    const name = decodeURIComponent(String(url).split('/').at(-1));
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    asked.push({ name, send: () => resolve(new Response(files[name], { status: 200 })) });
  });

  const env = { ...process.env, DSH_HOME: join(root, 'dsh-home'), STUDYHUB_LIBRARY: join(root, 'library'), STUDYHUB_DESKTOP_RETRIEVAL_DIR: join(root, 'extension') };
  const retrievalRuntime = createRetrievalRuntime(createRetrievalRuntimePorts({
    env, dshHome: env.DSH_HOME, runner: createProcessRunner(), httpFetch: releaseHost, downloadPrefix: 'https://release.invalid/', canInstallPlatform: true,
  }));
  const token = 'a'.repeat(32);
  const clock = handClock(t);
  const sidecar = await composeDesktopSidecar({ token, env, retrievalRuntime, injectedComplete: async () => '' });
  undo.push(() => sidecar.shutdown());

  const call = ui.createDesktopCall({ baseUrl: sidecar.baseUrl, token });
  let outcome = null;
  const installing = ui.runInstall(call).then(result => { outcome = result; });
  // Two downloads, each within its own five minutes, and together well past three minutes twenty.
  for (const [at, seconds] of [[0, 120], [1, 240]]) {
    await until(() => asked.length > at, `download ${at + 1} to start`);
    clock.pass(seconds * SECOND);
    // Whatever the page makes of the wait so far has had its turn before the file arrives.
    await new Promise(done => setTimeout(done, 100));
    assert.equal(outcome, null, `after ${at ? 6 : 2} minutes the page still waits; it said ${JSON.stringify(outcome)}`);
    asked[at].send();
  }
  await installing;
  assert.equal(outcome.phase, 'installed', JSON.stringify(outcome));
  assert.equal(outcome.status.extension.installed, true);
});

test('every other request keeps its deadline: a sidecar that never answers is reported after 200 seconds', async t => {
  const silent = http.createServer(() => {});
  silent.listen(0, '127.0.0.1');
  await once(silent, 'listening');
  t.after(() => new Promise(done => { silent.closeAllConnections(); silent.close(done); }));
  const clock = handClock(t);
  const call = ui.createDesktopCall({ baseUrl: `http://127.0.0.1:${silent.address().port}`, token: 'a'.repeat(32) });
  const ended = [];
  for (const action of ['snapshot', 'retrieval.extension.uninstall', 'toString']) {
    call(action).then(() => ended.push([action, 'answered']), error => ended.push([action, error.name]));
  }
  clock.pass(199 * SECOND);
  await new Promise(done => setTimeout(done, 100));
  assert.deepEqual(ended, []);
  clock.pass(2 * SECOND);
  await until(() => ended.length === 3, 'the three requests to give up');
  assert.deepEqual(ended.map(([, name]) => name), ['TimeoutError', 'TimeoutError', 'TimeoutError']);
});

test('cancelling a stuck search extension install aborts download or extraction and leaves clean state for retry', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-desktop-cancel-install-'));
  const priorHome = process.env.DSH_HOME;
  const undo = [async () => {
    if (priorHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = priorHome;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }];
  t.after(async () => { for (const step of undo.reverse()) await step(); });

  const version = currentVersion(), asset = retrievalAssetName(version);
  const zip = createZipBuffer([
    { name: 'package.json', data: Buffer.from(JSON.stringify({ name: '@ericwang1358/studyhub-retrieval', version, type: 'module' })) },
    { name: 'server.mjs', data: Buffer.from(QUIET_SERVER) },
    { name: 'node_modules/mcp-local-rag/package.json', data: Buffer.from('{"name":"mcp-local-rag","version":"0.20.0","main":"./index.js"}') },
    { name: 'node_modules/mcp-local-rag/index.js', data: Buffer.from('module.exports = {};\n') },
  ]);
  const files = { [retrievalChecksumsName(version)]: Buffer.from(`${createHash('sha256').update(zip).digest('hex')}  ${asset}\n`), [asset]: zip };

  let hangDownload = true;
  let hangExtract = false;
  let downloadStarted = false;
  let downloadAborted = false;
  let extractAborted = false;
  let extractStarted = false;
  const releaseHost = (url, { signal } = {}) => new Promise((resolve, reject) => {
    const name = decodeURIComponent(String(url).split('/').at(-1));
    if (hangDownload && name === asset) {
      downloadStarted = true;
      signal?.addEventListener('abort', () => {
        downloadAborted = true;
        reject(signal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
      }, { once: true });
      return;
    }
    resolve(new Response(files[name], { status: 200 }));
  });
  const extractZip = (zipPath, destDir, opts = {}) => {
    if (!hangExtract) {
      return import('../packages/studyhub-desktop/adapters/retrieval/zip-extract.mjs')
        .then(mod => mod.extractZipArchive(zipPath, destDir, opts));
    }
    extractStarted = true;
    return new Promise((_resolve, reject) => {
      opts.signal?.addEventListener('abort', () => {
        extractAborted = true;
        reject(Object.assign(new Error('extract cancelled'), { code: 'extension-install-cancelled' }));
      }, { once: true });
    });
  };

  const env = { ...process.env, DSH_HOME: join(root, 'dsh-home'), STUDYHUB_LIBRARY: join(root, 'library'), STUDYHUB_DESKTOP_RETRIEVAL_DIR: join(root, 'extension') };
  const retrievalRuntime = createRetrievalRuntime(createRetrievalRuntimePorts({
    env, dshHome: env.DSH_HOME, runner: createProcessRunner(), httpFetch: releaseHost, extractZip, downloadPrefix: 'https://release.invalid/', canInstallPlatform: true,
  }));
  const token = 'b'.repeat(32);
  const sidecar = await composeDesktopSidecar({ token, env, retrievalRuntime, injectedComplete: async () => '' });
  undo.push(() => sidecar.shutdown());

  const call = ui.createDesktopCall({ baseUrl: sidecar.baseUrl, token });

  // Idle cancel returns cancelled: false.
  assert.deepEqual(await ui.cancelInstall(call), { cancelled: false });

  // 1. Cancel while download is hung.
  const firstInstall = ui.runInstall(call);
  await until(() => downloadStarted, 'bundle download to start');
  assert.deepEqual(await ui.cancelInstall(call), { cancelled: true });
  assert.deepEqual(await firstInstall, { phase: 'cancelled' });
  assert.equal(downloadAborted, true);

  // 2. Cancel while extraction is hung.
  hangDownload = false;
  hangExtract = true;
  const secondInstall = ui.runInstall(call);
  await until(() => extractStarted, 'extraction to start');
  assert.deepEqual(await ui.cancelInstall(call), { cancelled: true });
  assert.deepEqual(await secondInstall, { phase: 'cancelled' });
  assert.equal(extractAborted, true);

  // 3. Subsequent normal install still succeeds cleanly.
  hangExtract = false;
  const thirdInstall = await ui.runInstall(call);
  assert.equal(thirdInstall.phase, 'installed', JSON.stringify(thirdInstall));
  assert.equal(thirdInstall.status.extension.installed, true);
});
