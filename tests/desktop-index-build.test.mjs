import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import lockfile from 'proper-lockfile';
import { createProcessRunner } from '../packages/studyhub-desktop/adapters/cli/process-runner.mjs';
import { RETRIEVAL_START_TIMEOUT_MS, createRetrievalRuntimePorts } from '../packages/studyhub-desktop/adapters/retrieval/runtime-ports.mjs';
import { createRetrievalRuntime } from '../packages/studyhub-desktop/application/retrieval-runtime.js';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { INDEX_TEXT } from '../lib/retrieval-messages.js';
import { until } from './helpers/wait.mjs';

/* A search-index build of StudyHub Desktop, end to end: the real desktop host, job runtime, index lock and MCP stdio client; only the search
   server is a stand-in process. The desktop edition once took `<home>/study/retrieval/.index.lock` for the whole build and again around every
   write, so a build waited for itself and stayed at 0 pages (2026-11-29). A test that swaps in its own lock cannot see that. */

const PAGES = 12, KIND = 'retrieval-index';
/** A build of a dozen pages against a server that answers at once. A build that waits for itself never gets there. */
const SOON = { timeoutMs: 60_000, intervalMs: 50 };

/** The stand-in search server: the real tool names, batch receipts as the extension answers them, and one line per write in `writes.jsonl` saying whether the index lock was held. */
const FAKE_SERVER = `
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
const home = dirname(process.env.DB_PATH);
mkdirSync(home, { recursive: true });
const note = sources => appendFileSync(join(home, 'writes.jsonl'), JSON.stringify({ sources, locked: existsSync(join(home, '.index.lock')) }) + '\\n');
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
// How long this server takes to come up, as a real one does while it loads on a busy computer.
const slowStart = Number(process.env.FAKE_START_DELAY_MS) || 0, slowList = Number(process.env.FAKE_LIST_DELAY_MS) || 0;
const tools = ['query_documents', 'ingest_data', 'ingest_data_batch', 'delete_file'].map(name => ({ name, description: name, inputSchema: { type: 'object', properties: {} } }));
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buffer += chunk;
  const lines = buffer.split('\\n');
  buffer = lines.pop() || '';
  for (const line of lines) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.method === 'initialize') setTimeout(() => send({ id: message.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } } }), slowStart);
    else if (message.method === 'tools/list') setTimeout(() => send({ id: message.id, result: { tools } }), slowList);
    else if (message.method === 'tools/call') {
      const { name, arguments: args } = message.params;
      const sources = name === 'ingest_data_batch' ? args.items.map(item => item.metadata.source) : [args.metadata?.source ?? args.source];
      note(sources);
      const results = sources.map(source => ({ source, status: 'indexed' }));
      send({ id: message.id, result: { content: [{ type: 'text', text: JSON.stringify({ results }) }], structuredContent: { results } } });
    }
  }
});
`;

/** A desktop host over a throwaway home with the stand-in search server installed and a book of PAGES pages in the library. */
async function openDesktop(t, { startDelayMs = 0, listDelayMs = 0, startTimeoutMs } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-desktop-index-build-'));
  const priorHome = process.env.DSH_HOME;
  // Undone in reverse: a held lock is given back before the host stops its search server, which leaves the folder before it is removed.
  const undo = [async () => {
    if (priorHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = priorHome;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }];
  t.after(async () => { for (const step of undo.reverse()) await step(); });
  const dshHome = join(root, 'dsh-home'), extension = join(root, 'extension');
  await mkdir(join(extension, 'node_modules', 'mcp-local-rag'), { recursive: true });
  await writeFile(join(extension, 'package.json'), JSON.stringify({ name: '@ericwang1358/studyhub-retrieval', version: '5.5.0', type: 'module' }));
  await writeFile(join(extension, 'node_modules', 'mcp-local-rag', 'package.json'), JSON.stringify({ name: 'mcp-local-rag', version: '0.20.0', main: './index.js' }));
  await writeFile(join(extension, 'node_modules', 'mcp-local-rag', 'index.js'), 'module.exports = {};\n');
  await writeFile(join(extension, 'server.mjs'), FAKE_SERVER);

  const env = { ...process.env, DSH_HOME: dshHome, STUDYHUB_LIBRARY: join(root, 'library'), STUDYHUB_DESKTOP_RETRIEVAL_DIR: extension, FAKE_START_DELAY_MS: String(startDelayMs), FAKE_LIST_DELAY_MS: String(listDelayMs) };
  const configStore = createConfigStore({ env, home: root, documentsDir: join(root, 'Documents') });
  const retrievalRuntime = createRetrievalRuntime(createRetrievalRuntimePorts({ env, dshHome, runner: createProcessRunner(), ...(startTimeoutMs ? { startTimeoutMs } : {}) }));
  const host = await createDesktopHost({
    configStore,
    providerDiscovery: { scan: async () => [], getCached: () => [], findReadyAgyPath: () => '', findReadyCodexPath: () => '' },
    openaiComplete: () => async () => '',
    agyComplete: () => async () => '',
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => {},
    ensureDir: path => mkdir(path, { recursive: true }),
    retrievalRuntime,
  });
  undo.push(() => host.dispose());
  const call = async (action, args = {}) => {
    const answer = await host.call(action, args);
    assert.equal(answer.ok ?? true, true, `${action} failed: ${JSON.stringify(answer.error)}`);
    return answer.ok === undefined ? answer : answer.value;
  };
  const book = Array.from({ length: PAGES }, (_, index) => `<!-- page: ${index + 1} -->\n操作系统第 ${index + 1} 页讲进程调度与同步。`).join('\n\n');
  await call('materials.document.import', { dataBase64: Buffer.from(book, 'utf8').toString('base64'), filename: 'OS.md', courses: ['OS'] });

  const retrievalDir = join(dshHome, 'study', 'retrieval');
  const writes = async () => {
    try { return (await readFile(join(retrievalDir, 'writes.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line)); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  };
  const job = async () => (await call('snapshot')).jobs.find(item => item.type === KIND);
  /** Wait for `wanted(status)`; a build that never gets there is stopped, so the test ends with where it stood instead of hanging. */
  const reaches = async (wanted, what) => {
    let last;
    try { return await until(async () => { last = await call('retrieval.index.status'); return wanted(last) ? last : null; }, what, SOON); }
    catch (error) {
      await call('retrieval.index.cancel');
      throw new Error(`${error.message}; the build stood at stage "${last?.stage}", ${last?.done} / ${last?.total} pages, ${(await writes()).length} writes had reached the search server`);
    }
  };
  /** What another process writing the index does (DSH building, say): it holds the same lock file. */
  const holdLockElsewhere = async () => {
    await mkdir(retrievalDir, { recursive: true });
    const release = await lockfile.lock(retrievalDir, { lockfilePath: join(retrievalDir, '.index.lock'), realpath: false, stale: 30_000, update: 10_000, retries: 0 });
    let held = true;
    const free = async () => { if (held) { held = false; await release(); } };
    undo.push(free);
    return free;
  };
  return { call, host, writes, job, reaches, holdLockElsewhere, retrievalDir, retrievalRuntime };
}

const ended = run => !['running', 'idle'].includes(run.status);

/* The installed server took 29.1 s to answer `initialize` on a PC at 87 % CPU (2026-11-29); the desktop gave it 30 s and then said the extension
   was not running. */
test('the search server is given long enough to start on a busy computer, and the limit is the one the desktop passes on', async t => {
  assert.ok(RETRIEVAL_START_TIMEOUT_MS >= 90_000, `${RETRIEVAL_START_TIMEOUT_MS} ms`);
  const hurried = await openDesktop(t, { startDelayMs: 1500, startTimeoutMs: 200 });
  const refused = await hurried.host.call('retrieval.index.start', { course: 'OS' });
  assert.equal(refused.ok, false);
  assert.match(String(refused.error?.message ?? refused.error), /检索扩展还没有运行/);
  // The extension is installed: the sentence must not tell the learner only to install it.
  assert.match(String(refused.error?.message ?? refused.error), /装好了但没启动/);
});

test('the start limit covers the whole start, not each of its steps: a page waiting on it is not left past its own limit', async t => {
  // Each step is inside the limit on its own; the two together are not.
  const desktop = await openDesktop(t, { startDelayMs: 900, listDelayMs: 900, startTimeoutMs: 1500 });
  const refused = await desktop.host.call('retrieval.index.start', { course: 'OS' });
  assert.equal(refused.ok, false);
  // The page gives a request 200 s (ui/desktop/ipc.js) and a tool call may take 90 s after the start.
  assert.ok(RETRIEVAL_START_TIMEOUT_MS + 90_000 < 200_000, `${RETRIEVAL_START_TIMEOUT_MS} ms`);
});

test('a server that is slow to start but inside the limit builds the index', async t => {
  const desktop = await openDesktop(t, { startDelayMs: 1500 });
  await desktop.call('retrieval.index.start', { course: 'OS' });
  const done = await desktop.reaches(ended, 'the build after a slow start');
  assert.equal(done.status, 'complete', done.error);
});

test('a desktop index build writes every page, each write under the index lock, and does not wait for itself', async t => {
  const desktop = await openDesktop(t);
  await desktop.call('retrieval.index.start', { course: 'OS' });
  const done = await desktop.reaches(ended, 'the desktop build to end');
  assert.equal(done.status, 'complete', done.error);
  assert.deepEqual([done.done, done.total, done.added], [PAGES, PAGES, PAGES]);
  const writes = await desktop.writes();
  assert.equal(writes.flatMap(write => write.sources).length, PAGES);
  assert.deepEqual(writes.filter(write => !write.locked), [], 'no write reaches the search server without the lock');
  // The lock is free again: another process can take it at once.
  await (await desktop.holdLockElsewhere())();
});

test('while another process holds the index, the desktop build says it is waiting, logs it, and goes on once the lock is free', async t => {
  const desktop = await openDesktop(t);
  const release = await desktop.holdLockElsewhere();
  await desktop.call('retrieval.index.start', { course: 'OS' });
  const waiting = await desktop.reaches(run => run.stage === 'waiting', 'the build to say it waits');
  assert.equal(waiting.status, 'running');
  assert.equal((await desktop.job()).contract.stage.text, INDEX_TEXT.stage('waiting'));
  assert.deepEqual((await desktop.job()).contract.events.filter(event => event.type === 'log').map(event => [event.code, event.level]),
    [['index-start', 'step'], ['index-lock-wait', 'info']]);
  assert.deepEqual(await desktop.writes(), [], 'nothing is written while someone else holds the index');

  await release();
  const done = await desktop.reaches(ended, 'the build to end once the lock is free');
  assert.equal(done.status, 'complete', done.error);
  assert.deepEqual([done.done, done.total], [PAGES, PAGES]);
  assert.deepEqual((await desktop.job()).contract.events.filter(event => event.type === 'log').map(event => event.code),
    ['index-start', 'index-lock-wait', 'index-lock-acquired']);
});

test('停止 ends a desktop build that is waiting for the index at once, with nothing written', async t => {
  const desktop = await openDesktop(t);
  await desktop.holdLockElsewhere();
  await desktop.call('retrieval.index.start', { course: 'OS' });
  await desktop.reaches(run => run.stage === 'waiting', 'the build to say it waits');
  await desktop.call('retrieval.index.cancel');
  const stopped = await desktop.reaches(ended, 'the waiting build to stop');
  assert.equal(stopped.status, 'cancelled');
  assert.deepEqual(await desktop.writes(), []);
});
