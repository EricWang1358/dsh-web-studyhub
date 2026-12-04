import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inspectWithLanceDB } from '../packages/studyhub-retrieval/heal.js';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const serverEntry = join(repoRoot, 'packages', 'studyhub-retrieval', 'server.mjs');
const checkIndexEntry = join(repoRoot, 'packages', 'studyhub-retrieval', 'check-index.mjs');

function runNode(scriptPath, args = [], { stdinText, timeoutMs = 15_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`Subprocess timed out after ${timeoutMs}ms: ${scriptPath}`));
    }, timeoutMs);
    timer.unref?.();

    child.stdout.on('data', (chunk) => stdoutChunks.push(Buffer.from(chunk)));
    child.stderr.on('data', (chunk) => stderrChunks.push(Buffer.from(chunk)));
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });

    if (stdinText !== undefined) {
      child.stdin.end(stdinText, 'utf8');
    } else {
      child.stdin.end();
    }
  });
}

async function createTempFixtureDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  return dir;
}

/**
 * Create a minimal isolated mock `mcp-local-rag` entry directory for `server.mjs`.
 * @param {string} root
 * @param {{ initializeBody?: string, runBody?: string, warnings?: string[] }} options
 */
async function writeMockRagEntry(root, { initializeBody = '', runBody = '', warnings = [] } = {}) {
  await mkdir(join(root, 'server'), { recursive: true });
  await mkdir(join(root, 'node_modules', '@modelcontextprotocol', 'sdk'), { recursive: true });

  await writeFile(join(root, 'package.json'), JSON.stringify({ name: 'mock-rag', type: 'module' }));
  await writeFile(join(root, 'entry.js'), '// mock entry\n');

  await writeFile(
    join(root, 'node_modules', '@modelcontextprotocol', 'sdk', 'package.json'),
    JSON.stringify({ name: '@modelcontextprotocol/sdk', type: 'module' })
  );
  await writeFile(
    join(root, 'node_modules', '@modelcontextprotocol', 'sdk', 'types.js'),
    [
      'export const ErrorCode = { InvalidParams: -32602 };',
      'export class McpError extends Error {',
      '  constructor(code, message) { super(message); this.code = code; }',
      '}',
    ].join('\n')
  );

  await writeFile(
    join(root, 'server-main.js'),
    `export async function resolveServerConfig() { return { configWarnings: ${JSON.stringify(warnings)} }; }\n`
  );
  await writeFile(
    join(root, 'server', 'tool-input.js'),
    'export function parseIngestDataInput(value) { return value; }\n'
  );
  await writeFile(
    join(root, 'server', 'index.js'),
    [
      'export class RAGServer {',
      '  constructor(config) {',
      '    this.config = config;',
      '    this.server = { setRequestHandler() {} };',
      '    this.vectorStore = { async optimize() {} };',
      '  }',
      '  async initialize() {',
      initializeBody,
      '  }',
      '  async run() {',
      runBody,
      '  }',
      '}',
    ].join('\n')
  );

  return join(root, 'entry.js');
}

function parseSingleJsonLine(stdout) {
  const trimmed = stdout.trim();
  assert.ok(trimmed.length > 0, `Expected non-empty JSON stdout, got: ${JSON.stringify(stdout)}`);
  const lines = trimmed.split(/\r?\n/);
  assert.equal(lines.length, 1, `Expected exactly 1 JSON line on stdout, got ${lines.length}: ${stdout}`);
  return JSON.parse(lines[0]);
}

test('server.mjs exits 1 with clean redacted stderr and empty stdout when entry path is missing', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-srv-missing-');
  const missingEntry = join(dir, 'nonexistent', 'mcp-entry.js');

  const res = await runNode(serverEntry, [missingEntry]);
  assert.equal(res.code, 1);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /Failed to start StudyHub search server/);
  assert.ok(!res.stderr.includes('Require stack'), `stderr leaked Require stack: ${res.stderr}`);
  assert.ok(!/^\s+at\s+/m.test(res.stderr), `stderr leaked raw stack frames: ${res.stderr}`);
});

test('server.mjs redacts secrets and strips raw stack frames on startup failure', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-srv-startup-');
  const entryPath = await writeMockRagEntry(dir, {
    initializeBody: [
      'const cause = new Error("upstream api_key=super_secret_key_42 https://admin:hunter2@db.internal:5432/rag");',
      'throw new Error("startup auth failed Bearer sk-secret-startup-999\\n    at leakedStartup (/secret/file.js:12:5)", { cause });',
    ].join('\n'),
  });

  const res = await runNode(serverEntry, [entryPath]);
  assert.equal(res.code, 1);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /Failed to start StudyHub search server/);
  assert.match(res.stderr, /\[REDACTED\]/);
  assert.ok(!res.stderr.includes('sk-secret-startup-999'), `secret leaked: ${res.stderr}`);
  assert.ok(!res.stderr.includes('super_secret_key_42'), `api_key leaked: ${res.stderr}`);
  assert.ok(!res.stderr.includes('admin:hunter2'), `credentials leaked: ${res.stderr}`);
  assert.ok(!res.stderr.includes('at leakedStartup'), `stack leaked: ${res.stderr}`);
});

test('server.mjs catches post-startup async unhandledRejection with redacted stderr, exit 1, and empty stdout', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-srv-post-reject-');
  const entryPath = await writeMockRagEntry(dir, {
    runBody: [
      'const keepAlive = setTimeout(() => {}, 3000);',
      'setTimeout(() => {',
      '  void Promise.reject(new Error("lancedb transport error Bearer sk-secret-post-123456\\n    at postStartupFrame (/internal/native.js:8:4)"));',
      '  setTimeout(() => clearTimeout(keepAlive), 200);',
      '}, 10);',
    ].join('\n'),
  });

  const res = await runNode(serverEntry, [entryPath]);
  assert.equal(res.code, 1);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /StudyHub search server unhandled rejection/);
  assert.match(res.stderr, /\[REDACTED\]/);
  assert.ok(!res.stderr.includes('sk-secret-post-123456'), `secret leaked: ${res.stderr}`);
  assert.ok(!res.stderr.includes('at postStartupFrame'), `stack leaked: ${res.stderr}`);
});

test('server.mjs catches post-startup uncaughtException with redacted stderr and exit 1', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-srv-post-uncaught-');
  const entryPath = await writeMockRagEntry(dir, {
    runBody: [
      'const keepAlive = setTimeout(() => {}, 3000);',
      'setTimeout(() => {',
      '  clearTimeout(keepAlive);',
      '  throw new Error("native crash api_key=leak999 postgres://bob:pw99@host.internal/db");',
      '}, 10);',
    ].join('\n'),
  });

  const res = await runNode(serverEntry, [entryPath]);
  assert.equal(res.code, 1);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /StudyHub search server uncaught error/);
  assert.match(res.stderr, /\[REDACTED\]/);
  assert.ok(!res.stderr.includes('leak999'), `api_key leaked: ${res.stderr}`);
  assert.ok(!res.stderr.includes('bob:pw99'), `credentials leaked: ${res.stderr}`);
});

test('server.mjs safely formats Object.create(null) post-startup rejection and exits 1', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-srv-nullproto-');
  const entryPath = await writeMockRagEntry(dir, {
    runBody: [
      'const keepAlive = setTimeout(() => {}, 3000);',
      'setTimeout(() => {',
      '  const err = Object.create(null);',
      '  void Promise.reject(err);',
      '  setTimeout(() => clearTimeout(keepAlive), 200);',
      '}, 10);',
    ].join('\n'),
  });

  const res = await runNode(serverEntry, [entryPath]);
  assert.equal(res.code, 1);
  assert.equal(res.stdout, '');
  assert.match(res.stderr, /StudyHub search server unhandled rejection/);
  assert.ok(!res.stderr.includes('UnhandledPromiseRejection'), `raw Node crash banner leaked: ${res.stderr}`);
  assert.ok(!res.stderr.includes('Cannot convert object to primitive value'), `formatter crashed: ${res.stderr}`);
});

test('server.mjs preserves normal stdio MCP output without writing non-MCP bytes to stdout', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-srv-normal-');
  const entryPath = await writeMockRagEntry(dir, {
    warnings: ['using fallback cache directory'],
    runBody: [
      'process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true } }) + "\\n");',
    ].join('\n'),
  });

  const res = await runNode(serverEntry, [entryPath]);
  assert.equal(res.code, 0);
  const msg = parseSingleJsonLine(res.stdout);
  assert.deepEqual(msg, { jsonrpc: '2.0', id: 1, result: { ok: true } });
  assert.match(res.stderr, /Configuration warnings: using fallback cache directory/);
});

test('check-index.mjs emits single valid JSON verdict when CLI args are missing', async () => {
  const res = await runNode(checkIndexEntry, []);
  assert.notEqual(res.code, 0);
  const verdict = parseSingleJsonLine(res.stdout);
  assert.equal(verdict.verdict, 'unknown');
  assert.equal(typeof verdict.detail, 'string');
  assert.ok(verdict.detail.length > 0);
});

test('check-index.mjs emits single valid JSON verdict when dynamic import() throws Object.create(null)', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-chk-nullproto-');
  const modPath = join(dir, 'lancedb-throw-null.mjs');
  await writeFile(modPath, 'throw Object.create(null);\n');

  const res = await runNode(checkIndexEntry, [pathToFileURL(modPath).href, join(dir, 'db'), 'chunks']);
  const verdict = parseSingleJsonLine(res.stdout);
  assert.equal(verdict.verdict, 'unknown');
  assert.equal(typeof verdict.detail, 'string');
  assert.ok(verdict.detail.length > 0);
});

test('check-index.mjs formatError survives throwing getters/toString and redacts secrets', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-chk-trap-');
  const trapMod = join(dir, 'lancedb-trap.mjs');
  await writeFile(
    trapMod,
    [
      'const trap = {',
      '  get message() { throw new Error("trap message getter"); },',
      '  toString() { throw new Error("trap toString"); },',
      '};',
      'throw trap;',
    ].join('\n')
  );
  const trapRes = await runNode(checkIndexEntry, [pathToFileURL(trapMod).href, join(dir, 'db'), 'chunks']);
  const trapVerdict = parseSingleJsonLine(trapRes.stdout);
  assert.equal(trapVerdict.verdict, 'unknown');
  assert.ok(trapVerdict.detail.length > 0);

  const secretMod = join(dir, 'lancedb-secret.mjs');
  await writeFile(
    secretMod,
    [
      'const err = new Error("connect failed Bearer sk-secret-chk-777 api_key=chk_key_99 https://user1:pass1@host.local/db");',
      'err.cause = err;',
      'throw err;',
    ].join('\n')
  );
  const secretRes = await runNode(checkIndexEntry, [pathToFileURL(secretMod).href, join(dir, 'db'), 'chunks']);
  const secretVerdict = parseSingleJsonLine(secretRes.stdout);
  assert.equal(secretVerdict.verdict, 'unknown');
  assert.match(secretVerdict.detail, /\[REDACTED\]/);
  assert.ok(!secretVerdict.detail.includes('sk-secret-chk-777'));
  assert.ok(!secretVerdict.detail.includes('chk_key_99'));
  assert.ok(!secretVerdict.detail.includes('user1:pass1'));
});

test('check-index.mjs preserves already-computed verdict when db.close() and opened.close() throw or reject in finally', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-chk-close-throw-');
  const modPath = join(dir, 'lancedb-close-throw.mjs');
  await writeFile(
    modPath,
    [
      'export async function connect() {',
      '  return {',
      '    async tableNames() { return ["chunks"]; },',
      '    async openTable() {',
      '      return {',
      '        async schema() { return { fields: [{ name: "id" }, { name: "text" }] }; },',
      '        async close() { throw new Error("opened handle close failed"); },',
      '      };',
      '    },',
      '    close() { throw new Error("native handle close failed"); },',
      '  };',
      '}',
    ].join('\n')
  );

  const res = await runNode(checkIndexEntry, [pathToFileURL(modPath).href, join(dir, 'db'), 'chunks']);
  assert.equal(res.code, 0);
  const verdict = parseSingleJsonLine(res.stdout);
  assert.deepEqual(verdict, { verdict: 'ok', detail: 'id,text' });

  const healed = await inspectWithLanceDB({ dbPath: join(dir, 'db'), lancedb: pathToFileURL(modPath).href });
  assert.deepEqual(healed, { verdict: 'ok', detail: 'id,text' });
});

test('check-index.mjs emits single redacted JSON verdict on async unhandledRejection without duplicate lines', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-chk-async-reject-');
  const modPath = join(dir, 'lancedb-async-reject.mjs');
  await writeFile(
    modPath,
    [
      'export async function connect() {',
      '  void Promise.reject(new Error("native async failure Bearer sk-secret-native-555"));',
      '  await new Promise((resolve) => setTimeout(resolve, 80));',
      '  return { async tableNames() { return ["chunks"]; }, async openTable() { throw new Error("late"); } };',
      '}',
    ].join('\n')
  );

  const res = await runNode(checkIndexEntry, [pathToFileURL(modPath).href, join(dir, 'db'), 'chunks']);
  assert.notEqual(res.code, 0);
  const verdict = parseSingleJsonLine(res.stdout);
  assert.equal(verdict.verdict, 'unknown');
  assert.match(verdict.detail, /Bearer \[REDACTED\]/);
  assert.ok(!verdict.detail.includes('sk-secret-native-555'));

  const healed = await inspectWithLanceDB({ dbPath: join(dir, 'db'), lancedb: pathToFileURL(modPath).href });
  assert.equal(healed.verdict, 'unknown');
  assert.match(healed.detail, /Bearer \[REDACTED\]/);
  assert.notEqual(healed.detail, 'no answer');
});

test('check-index.mjs emits single JSON verdict on async uncaughtException without duplicate lines', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-chk-uncaught-');
  const modPath = join(dir, 'lancedb-uncaught.mjs');
  await writeFile(
    modPath,
    [
      'export async function connect() {',
      '  setTimeout(() => { throw new Error("native timer crash STUDY_API_KEY=envsec99 client_secret=csec88 https://TOK77@db.example/v1 https://alice:secretpw@db.example/v1"); }, 5);',
      '  await new Promise((resolve) => setTimeout(resolve, 80));',
      '  return { async tableNames() { return []; } };',
      '}',
    ].join('\n')
  );

  const res = await runNode(checkIndexEntry, [pathToFileURL(modPath).href, join(dir, 'db'), 'chunks']);
  assert.notEqual(res.code, 0);
  const verdict = parseSingleJsonLine(res.stdout);
  assert.equal(verdict.verdict, 'unknown');
  assert.match(verdict.detail, /\[REDACTED\]/);
  for (const leaked of ['envsec99', 'csec88', 'TOK77', 'alice:secretpw']) {
    assert.ok(!verdict.detail.includes(leaked), `must redact ${leaked}: ${verdict.detail}`);
  }
});

test('check-index.mjs never emits duplicate JSON lines when normal completion overlaps with a late rejection', async (t) => {
  const dir = await createTempFixtureDir(t, 'studyhub-chk-single-line-');
  const modPath = join(dir, 'lancedb-late-reject.mjs');
  await writeFile(
    modPath,
    [
      'export async function connect() {',
      '  return {',
      '    async tableNames() { return ["chunks"]; },',
      '    async openTable() {',
      '      queueMicrotask(() => { void Promise.reject(new Error("late background rejection")); });',
      '      return { async schema() { return { fields: [{ name: "text" }] }; } };',
      '    },',
      '  };',
      '}',
    ].join('\n')
  );

  const res = await runNode(checkIndexEntry, [pathToFileURL(modPath).href, join(dir, 'db'), 'chunks']);
  assert.equal(res.code, 0);
  const verdict = parseSingleJsonLine(res.stdout);
  assert.equal(verdict.verdict, 'ok');
});
