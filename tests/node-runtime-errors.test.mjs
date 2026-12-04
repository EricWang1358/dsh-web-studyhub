import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createServer as createNetServer } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { Worker } from 'node:worker_threads';
import { createPreviewServer, previewOptions } from '../scripts/preview-server.mjs';
import { serveSseEvents } from '../packages/studyhub-desktop/adapters/http/sse-events.mjs';
import { startLocalServer } from '../packages/studyhub-desktop/adapters/http/local-server.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const FAKE_SHERPA = fileURLToPath(new URL('./fixtures/live-local/fake-sherpa.cjs', import.meta.url));
const WORKER_URL = new URL('../lib/live-local-worker.mjs', import.meta.url);
const DEV_SCRIPT = join(REPO_ROOT, 'scripts', 'dev.mjs');
const STUDY_CLI = join(REPO_ROOT, 'scripts', 'study-cli.mjs');
const PROCESS_ERRORS_URL = pathToFileURL(join(REPO_ROOT, 'lib', 'runtime', 'process-errors.js')).href;
const STUDY_CLI_URL = pathToFileURL(STUDY_CLI).href;

const RM_OPTS = { recursive: true, force: true, maxRetries: 6, retryDelay: 50 };

async function makeTempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, RM_OPTS));
  return dir;
}

async function runNodeScript(scriptPath, args = [], { env = process.env, cwd = REPO_ROOT, timeout = 15_000 } = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [scriptPath, ...args], { env, cwd, timeout });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: String(error.stdout || ''),
      stderr: String(error.stderr || ''),
    };
  }
}

async function createFakeModelDir(t) {
  const dir = await makeTempDir(t, 'live-worker-err-');
  for (const name of ['model.int8.onnx', 'tokens.txt', 'silero_vad.onnx']) {
    await writeFile(join(dir, name), 'fake', 'utf8');
  }
  return dir;
}

function runWorkerSession(workerData, onReady) {
  return new Promise((resolveRun, rejectRun) => {
    const worker = new Worker(WORKER_URL, { workerData, stdout: true, stderr: true });
    worker.stdout?.resume();
    worker.stderr?.resume();
    const messages = [];
    const uncaughtErrors = [];
    const timer = setTimeout(() => {
      worker.terminate();
      rejectRun(new Error(`Worker timed out; messages=${JSON.stringify(messages)}`));
    }, 10_000);
    timer.unref?.();

    worker.on('message', (msg) => {
      messages.push(msg);
      if (msg?.type === 'ready' && typeof onReady === 'function') {
        try {
          onReady(worker);
        } catch (err) {
          clearTimeout(timer);
          worker.terminate();
          rejectRun(err);
        }
      }
    });
    worker.on('error', (err) => {
      uncaughtErrors.push(err);
    });
    worker.on('exit', (code) => {
      clearTimeout(timer);
      resolveRun({ code, messages, uncaughtErrors });
    });
  });
}

/* ============================================================================
 * 1. lib/runtime/process-errors.js
 * ============================================================================ */

test('formatRuntimeError handles pathological inputs, cyclic causes, AggregateError, and stack stripping safely', async () => {
  const { formatRuntimeError } = await import(PROCESS_ERRORS_URL);

  assert.equal(formatRuntimeError(null, { fallback: 'fallback msg' }), 'fallback msg');
  assert.equal(formatRuntimeError(undefined, { fallback: 'fallback msg' }), 'fallback msg');
  assert.equal(formatRuntimeError('', { fallback: 'fallback msg' }), 'fallback msg');
  assert.equal(formatRuntimeError(42), '42');
  assert.equal(formatRuntimeError(true), 'true');

  // Object.create(null) has no toString prototype method
  const nullProto = Object.create(null);
  nullProto.message = 'null-proto failure';
  assert.match(formatRuntimeError(nullProto), /null-proto failure/);
  const emptyNullProto = Object.create(null);
  assert.equal(formatRuntimeError(emptyNullProto, { fallback: 'empty-null' }), 'empty-null');

  // Object whose .message getter and .toString() both throw
  const hostile = {
    get message() { throw new Error('getter exploded'); },
    toString() { throw new Error('toString exploded'); },
  };
  assert.equal(formatRuntimeError(hostile, { fallback: 'safe-fallback' }), 'safe-fallback');

  // Cyclic cause chain (must not overflow call stack)
  const root = new Error('outer failure');
  const inner = new Error('inner cause');
  root.cause = inner;
  inner.cause = root;
  const cyclicFormatted = formatRuntimeError(root);
  assert.match(cyclicFormatted, /outer failure/);
  assert.match(cyclicFormatted, /inner cause/);

  // AggregateError formatting
  const agg = new AggregateError([new Error('first boom'), new Error('second boom')], 'multi failure');
  const aggFormatted = formatRuntimeError(agg);
  assert.match(aggFormatted, /multi failure/);
  assert.match(aggFormatted, /first boom/);

  // Error code inclusion / exclusion
  const coded = Object.assign(new Error('port busy'), { code: 'EADDRINUSE' });
  assert.match(formatRuntimeError(coded, { includeCode: true }), /EADDRINUSE/);
  assert.doesNotMatch(formatRuntimeError(coded, { includeCode: false }), /EADDRINUSE/);

  // Multi-line stack trace stripping + maxLength bound
  const withStack = new Error('boom line\n    at Object.run (/secret/path/file.js:10:2)\n    at main (/secret/path/index.js:1:1)');
  const stripped = formatRuntimeError(withStack, { maxLength: 60 });
  assert.equal(stripped.includes('\n'), false);
  assert.doesNotMatch(stripped, /at Object\.run/);
  assert.ok(stripped.length <= 60);
});

test('formatRuntimeError redacts Bearer tokens, API keys, query secrets, Authorization headers, and URL credentials', async () => {
  const { formatRuntimeError } = await import(PROCESS_ERRORS_URL);

  const leaky = new Error(
    'Failed: Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload, '
    + 'key=sk-live-9876543210abcdef1234, '
    + 'url=https://alice:superSecretPass@proxy.example.com/v1?api_key=myTopSecretKey99',
  );
  const formatted = formatRuntimeError(leaky);
  assert.doesNotMatch(formatted, /eyJhbGciOiJIUzI1NiJ9/);
  assert.doesNotMatch(formatted, /sk-live-9876543210/);
  assert.doesNotMatch(formatted, /superSecretPass/);
  assert.doesNotMatch(formatted, /myTopSecretKey99/);
  assert.match(formatted, /proxy\.example\.com/);
});

test('isValidPort accepts integer ports 0..65535 and rejects invalid strings, floats, and out-of-range values', async () => {
  const { isValidPort } = await import(PROCESS_ERRORS_URL);

  for (const ok of [0, 80, 4178, 65535, '0', '4321', ' 4178 ', '65535']) {
    assert.equal(isValidPort(ok), true, `expected valid port: ${JSON.stringify(ok)}`);
  }
  for (const bad of ['abc', '', '   ', '12abc', '80.5', '-1', '65536', '99999', Number.NaN, Infinity, -1, 65536, 99999, 80.5, null, undefined, true, {}]) {
    assert.equal(isValidPort(bad), false, `expected invalid port: ${JSON.stringify(bad)}`);
  }
});

test('installProcessErrorGuards is idempotent, non-reentrant, bounded on hanging cleanup, and disposes cleanly', async () => {
  const { installProcessErrorGuards, formatRuntimeError } = await import(PROCESS_ERRORS_URL);

  // 1. Idempotent install & clean dispose
  const target = new EventEmitter();
  const writes = [];
  const exits = [];
  const fatalCalls = [];
  const stderr = { write: (chunk) => { writes.push(String(chunk)); return true; } };

  const dispose1 = installProcessErrorGuards({
    name: 'test-svc',
    target,
    stderr,
    exitCode: 7,
    exit: (code) => exits.push(code),
    onFatal: async (err, kind) => {
      fatalCalls.push({ err, kind });
      await new Promise((r) => setTimeout(r, 30));
    },
    cleanupTimeoutMs: 500,
  });
  const dispose2 = installProcessErrorGuards({
    name: 'test-svc',
    target,
    stderr,
    exitCode: 7,
    exit: (code) => exits.push(code),
  });
  assert.equal(target.listenerCount('uncaughtException'), 1);
  assert.equal(target.listenerCount('unhandledRejection'), 1);

  // 2. Non-reentrant: second fatal event while first cleanup is in flight is ignored
  target.emit('uncaughtException', new Error('boom Bearer secret-tok-12345'));
  target.emit('unhandledRejection', new Error('second boom ignored'));

  await new Promise((r) => setTimeout(r, 60));
  assert.equal(writes.length, 1);
  assert.match(writes[0], /test-svc/);
  assert.doesNotMatch(writes[0], /secret-tok-12345/);
  assert.equal(fatalCalls.length, 1);
  assert.equal(fatalCalls[0].kind, 'uncaughtException');
  assert.deepEqual(exits, [7]);

  dispose1();
  dispose2();
  assert.equal(target.listenerCount('uncaughtException'), 0);
  assert.equal(target.listenerCount('unhandledRejection'), 0);

  // 3. Hanging onFatal is bounded by cleanupTimeoutMs, and secondary errors in onFatal are swallowed
  const target2 = new EventEmitter();
  const exits2 = [];
  const disposeHang = installProcessErrorGuards({
    name: 'hang-svc',
    target: target2,
    stderr: { write: () => true },
    exitCode: 2,
    exit: (code) => exits2.push(code),
    onFatal: () => new Promise(() => {}),
    cleanupTimeoutMs: 40,
  });
  target2.emit('unhandledRejection', new Error('rejected'));
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(exits2, [2]);
  disposeHang();

  const target3 = new EventEmitter();
  const exits3 = [];
  const disposeThrow = installProcessErrorGuards({
    name: 'throw-svc',
    target: target3,
    stderr: { write: () => true },
    exitCode: 3,
    exit: (code) => exits3.push(code),
    onFatal: () => { throw new Error('cleanup crashed'); },
    cleanupTimeoutMs: 50,
  });
  target3.emit('uncaughtException', new Error('primary'));
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(exits3, [3]);
  disposeThrow();

  // Real subprocess check: hanging onFatal promise must keep timer ref'd and exit with non-zero code (not 0)
  const sub = await execFileAsync(process.execPath, [
    '--input-type=module',
    '-e',
    `import { installProcessErrorGuards } from ${JSON.stringify(PROCESS_ERRORS_URL)};
     installProcessErrorGuards({ name: 'sub-hang', exitCode: 7, cleanupTimeoutMs: 40, onFatal: () => new Promise(() => {}) });
     Promise.reject(new Error('fatal boom'));`,
  ], { cwd: REPO_ROOT, timeout: 10000 }).then(
    (out) => ({ code: 0, stdout: out.stdout, stderr: out.stderr }),
    (err) => ({ code: err.code ?? 1, stdout: err.stdout || '', stderr: err.stderr || '' }),
  );
  assert.equal(sub.code, 7, 'hanging onFatal must still exit with configured non-zero exitCode');
  assert.match(sub.stderr, /\[sub-hang\] Fatal unhandledRejection: fatal boom/);

  // Redaction catches prefixed env/header keys, quoted values, and token-only URL creds; preserves ': (' inside message
  const secretMsg = formatRuntimeError(new Error(
    'Failed: (see log) STUDY_API_KEY=abc123 client_secret=shh1 refresh_token=rt99 x-api-key: hdr7 token: "quoted sec" password=\'a b\' https://TOK123@example.com/v1',
  ));
  assert.match(secretMsg, /Failed: \(see log\)/, 'must not rewrite ": (" inside message text');
  for (const leaked of ['abc123', 'shh1', 'rt99', 'hdr7', 'quoted sec', 'a b', 'TOK123']) {
    assert.equal(secretMsg.includes(leaked), false, `must redact secret value ${leaked}: ${secretMsg}`);
  }

  // Second install on same target returns a no-op dispose that does not tear down the first caller's guards
  const target4 = new EventEmitter();
  const exits4 = [];
  const d1 = installProcessErrorGuards({ name: 'first', target: target4, stderr: { write: () => true }, exitCode: 4, exit: (c) => exits4.push(c) });
  const d2 = installProcessErrorGuards({ name: 'second', target: target4, stderr: { write: () => true }, exitCode: 5, exit: (c) => exits4.push(c) });
  d2();
  target4.emit('uncaughtException', new Error('still guarded'));
  assert.deepEqual(exits4, [4], 'disposing second no-op handle must not remove first guard');
  d1();
});

/* ============================================================================
 * 2. scripts/preview-server.mjs & scripts/dev.mjs
 * ============================================================================ */

test('preview-server returns clean 404 on missing /app.js without ERR_HTTP_HEADERS_SENT or path leak, and guards invalid /api/call payloads', async (t) => {
  const libDir = await makeTempDir(t, 'preview-lib-');
  const homeDir = await makeTempDir(t, 'preview-home-');
  const emptyDist = await makeTempDir(t, 'preview-empty-dist-');

  const preview = await createPreviewServer({ libraryRoot: libDir, home: homeDir, distDir: emptyDist, port: 0 });
  t.after(() => preview.close());

  // Missing /app.js and /app.css return 404 without crashing server or leaking emptyDist path
  for (const asset of ['/app.js', '/app.css']) {
    const res = await fetch(preview.url + asset);
    const text = await res.text();
    assert.equal(res.status, 404, `${asset} should return 404 when missing`);
    assert.equal(text.includes(emptyDist), false, `${asset} error must not leak filesystem path`);
  }

  // Shell HTML contains a syntactically valid, safe boot-failure fallback (textContent, no innerHTML)
  const htmlRes = await fetch(preview.url + '/');
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.match(html, /onerror=/i);
  assert.match(html, /unhandledrejection/);
  assert.match(html, /textContent/);
  assert.doesNotMatch(html, /innerHTML/);
  const inlineScriptMatch = html.match(/<script>(window\.STUDY_TOKEN=[\s\S]*?)<\/script>/);
  assert.ok(inlineScriptMatch, 'inline boot fallback script must be present');
  assert.doesNotThrow(() => new vm.Script(inlineScriptMatch[1]), 'inline boot fallback script must parse cleanly');

  // Binding errors return clean messages without an injected [CODE] prefix
  const bindErrRes = await fetch(preview.url + '/api/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': preview.token },
    body: JSON.stringify({ action: 'binding.set', args: { root: 'relative/path', uiLanguage: 'en' } }),
  });
  assert.equal(bindErrRes.status, 400);
  const bindErrBody = await bindErrRes.json();
  assert.equal(bindErrBody.ok, false);
  assert.equal(bindErrBody.error, 'Choose an absolute library directory');

  // Non-object JSON & malformed JSON on /api/call return 400 cleanly instead of TypeError crash
  for (const body of ['null', '123', '[]', '"str"', '{bad json']) {
    const res = await fetch(preview.url + '/api/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Study-Token': preview.token },
      body,
    });
    assert.equal(res.status, 400, `body ${body} should return 400`);
    const parsed = await res.json();
    assert.equal(parsed.ok, false);
    assert.equal(typeof parsed.error, 'string');
    assert.ok(parsed.error.length > 0);
  }

  // Server remains healthy after all error paths
  const okRes = await fetch(preview.url + '/api/call', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': preview.token },
    body: JSON.stringify({ action: 'binding.get', args: {} }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
});

test('preview-server restores DSH_HOME when server.listen fails on an occupied port', async (t) => {
  const libDir = await makeTempDir(t, 'preview-busy-lib-');
  const homeDir = await makeTempDir(t, 'preview-busy-home-');

  const blocker = createNetServer();
  await new Promise((resolveListen) => blocker.listen(0, '127.0.0.1', resolveListen));
  t.after(() => new Promise((done) => blocker.close(() => done())));
  const busyPort = blocker.address().port;

  const originalHome = process.env.DSH_HOME;
  const sentinelHome = join(tmpdir(), 'sentinel-dsh-home-before-preview');
  process.env.DSH_HOME = sentinelHome;
  t.after(() => {
    if (originalHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = originalHome;
  });

  await assert.rejects(
    createPreviewServer({ libraryRoot: libDir, home: homeDir, port: busyPort }),
    (err) => err?.code === 'EADDRINUSE',
  );
  assert.equal(process.env.DSH_HOME, sentinelHome, 'DSH_HOME must be restored when listen fails');
});

test('scripts/dev.mjs rejects invalid PORT values cleanly with exit code 1 and no raw stack trace', async () => {
  assert.equal(previewOptions([], { PORT: '' }).port, 4178, 'empty PORT falls back to default 4178');
  assert.equal(Number.isNaN(previewOptions([], { PORT: 'abc' }).port), true);
  for (const badPort of ['abc', '99999', '-1']) {
    const result = await runNodeScript(DEV_SCRIPT, [], {
      env: { ...process.env, PORT: badPort },
    });
    assert.equal(result.code, 1, `PORT=${JSON.stringify(badPort)} should exit 1`);
    assert.match(result.stderr, /PORT/i);
    assert.doesNotMatch(result.stderr, /^\s+at\s+/m, 'stderr must not dump raw stack trace');
  }
});

/* ============================================================================
 * 3. lib/live-local-worker.mjs
 * ============================================================================ */

test('live-local-worker catches check-mode decode failure and posts structured error instead of raw crash', async (t) => {
  const modelDir = await createFakeModelDir(t);
  const brokenEngine = join(modelDir, 'broken-decode.cjs');
  const baseEngine = await readFile(FAKE_SHERPA, 'utf8');
  await writeFile(
    brokenEngine,
    baseEngine.replace('decode() {}', "decode() { throw new Error('check decode failed Bearer secret-xyz'); }"),
    'utf8',
  );

  const run = await runWorkerSession({ modelDir, enginePath: brokenEngine, check: true });
  assert.equal(run.code, 1);
  assert.equal(run.uncaughtErrors.length, 0, 'worker must not crash with uncaught error event');
  const errMsg = run.messages.find((m) => m?.type === 'error');
  assert.ok(errMsg, 'worker must post { type: "error", message }');
  assert.match(errMsg.message, /check decode failed/);
  assert.doesNotMatch(errMsg.message, /secret-xyz/);
});

test('live-local-worker catches odd-byte ArrayBuffer audio frame cleanly without uncaught RangeError', async (t) => {
  const modelDir = await createFakeModelDir(t);
  const run = await runWorkerSession(
    { modelDir, enginePath: FAKE_SHERPA, timing: { disableInterim: true } },
    (worker) => {
      const odd = new ArrayBuffer(3);
      worker.postMessage({ type: 'audio', buffer: odd }, [odd]);
    },
  );
  assert.equal(run.code, 1);
  assert.equal(run.uncaughtErrors.length, 0, 'odd-byte buffer must not crash worker uncaught');
  const errMsg = run.messages.find((m) => m?.type === 'error');
  assert.ok(errMsg, 'worker must post structured error for odd-byte buffer');
  assert.match(errMsg.message, /multiple of 2/);
});

test('live-local-worker catches interimTimer decode throws including null-prototype objects cleanly', async (t) => {
  const modelDir = await createFakeModelDir(t);
  const hostileEngine = join(modelDir, 'hostile-interim.cjs');
  const baseEngine = await readFile(FAKE_SHERPA, 'utf8');
  await writeFile(
    hostileEngine,
    baseEngine.replace(
      'decode() {}',
      'decode() { const e = Object.create(null); Object.defineProperty(e, "message", { get() { throw new Error("boom"); } }); throw e; }',
    ),
    'utf8',
  );

  const run = await runWorkerSession(
    { modelDir, enginePath: hostileEngine, timing: { interimEveryMs: 30 } },
    (worker) => {
      // Send 0.6s of loud PCM (no silence tail so VAD does not flush; interimTimer triggers decode)
      const samples = Math.round(0.6 * 16000);
      const buf = Buffer.alloc(samples * 2);
      for (let i = 0; i < samples; i++) buf.writeInt16LE(i % 32 < 16 ? 8000 : -8000, i * 2);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      worker.postMessage({ type: 'audio', buffer: ab }, [ab]);
    },
  );
  assert.equal(run.code, 1);
  assert.equal(run.uncaughtErrors.length, 0, 'hostile throw in interimTimer must not crash worker uncaught');
  const errMsg = run.messages.find((m) => m?.type === 'error');
  assert.ok(errMsg, 'worker must post structured error from interimTimer');
  assert.match(errMsg.message, /实时转写失败/);
});

/* ============================================================================
 * 4. scripts/study-cli.mjs
 * ============================================================================ */

test('study-cli reports filename context for malformed .dsh-study-binding.json and --file payloads without stack dumps', async (t) => {
  const workDir = await makeTempDir(t, 'study-cli-err-');
  await writeFile(join(workDir, '.dsh-study-binding.json'), '{ broken json', 'utf8');

  const bindingRun = await runNodeScript(STUDY_CLI, ['root', '--cwd', workDir]);
  assert.equal(bindingRun.code, 1);
  assert.match(bindingRun.stderr, /\.dsh-study-binding\.json/);
  assert.doesNotMatch(bindingRun.stderr, /^\s+at\s+/m);

  const badPayloadPath = join(workDir, 'bad-payload.json');
  await writeFile(badPayloadPath, '{ not valid json', 'utf8');
  const payloadRun = await runNodeScript(STUDY_CLI, ['call', 'snapshot', '--root', workDir, '--file', badPayloadPath]);
  assert.equal(payloadRun.code, 1);
  assert.match(payloadRun.stderr, /bad-payload\.json/);

  // Unknown command preserves multi-line usage output (not flattened onto one line)
  const unknownRun = await runNodeScript(STUDY_CLI, ['no-such-cmd', '--root', workDir]);
  assert.equal(unknownRun.code, 1);
  assert.match(unknownRun.stderr, /Unknown command: no-such-cmd/);
  assert.ok(unknownRun.stderr.trim().split(/\r?\n/).length >= 3, 'unknown command stderr must preserve multi-line usage');
  assert.doesNotMatch(payloadRun.stderr, /^\s+at\s+/m);
});

test('study-cli preserves primary service.call error even when service.dispose also throws', async () => {
  const cliMod = await import(STUDY_CLI_URL);
  assert.equal(typeof cliMod.runWithService, 'function', 'study-cli should export runWithService for lifecycle error preservation');

  const warnings = [];
  const fakeService = {
    async call() { throw new Error('primary call failure sk-live-secret9999999999'); },
    async dispose() { throw new Error('secondary dispose failure'); },
  };

  await assert.rejects(
    cliMod.runWithService(fakeService, () => fakeService.call('snapshot', {}), {
      onDisposeError: (msg) => warnings.push(msg),
    }),
    (err) => err instanceof Error && /primary call failure/.test(err.message),
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /secondary dispose failure/);
});

test('study-cli isDirectEntry handles win32 casing and 8.3 short paths cleanly while staying case-sensitive on POSIX', async () => {
  const cliMod = await import(STUDY_CLI_URL);
  assert.equal(typeof cliMod.isDirectEntry, 'function');

  const baseDir = join(tmpdir(), 'study-cli-entry-test');
  const canonPath = join(baseDir, 'scripts', 'study-cli.mjs');
  const shortPath = join(baseDir, 'SCRIPTS~1', 'study-cli.mjs');
  const mixedCasePath = join(baseDir, 'SCRIPTS', 'Study-CLI.mjs');

  // Windows: 8.3 short-path expansion via native realpath + case-insensitive URL comparison
  const winMap = new Map([
    [shortPath, canonPath],
    [canonPath, canonPath],
  ]);
  assert.equal(
    cliMod.isDirectEntry({
      argv1: shortPath,
      moduleUrl: pathToFileURL(canonPath).href,
      platform: 'win32',
      realpath: (p) => winMap.get(p) ?? p,
    }),
    true,
  );
  // Windows fallback when realpath throws: case-insensitive href comparison
  assert.equal(
    cliMod.isDirectEntry({
      argv1: mixedCasePath,
      moduleUrl: pathToFileURL(canonPath).href,
      platform: 'win32',
      realpath: () => { throw new Error('ENOENT'); },
    }),
    true,
  );
  // POSIX: distinct casing does not falsely match
  assert.equal(
    cliMod.isDirectEntry({
      argv1: mixedCasePath,
      moduleUrl: pathToFileURL(canonPath).href,
      platform: 'linux',
      realpath: (p) => p,
    }),
    false,
  );
  // Empty argv1 returns false
  assert.equal(cliMod.isDirectEntry({ argv1: '' }), false);
});

/* ============================================================================
 * 5. packages/studyhub-desktop/adapters/http/sse-events.mjs
 * ============================================================================ */

test('serveSseEvents cleans up timers, activeStreams, and ends response when onSubscribeEvents throws', async (t) => {
  // Direct unit check
  const req = new EventEmitter();
  const res = new EventEmitter();
  let ended = false;
  let headStatus = null;
  res.destroyed = false;
  res.writableEnded = false;
  res.setHeader = () => {};
  res.writeHead = (status) => { headStatus = status; };
  res.write = () => true;
  res.end = () => { ended = true; res.writableEnded = true; };

  const activeStreams = new Set();
  serveSseEvents({
    req,
    res,
    origin: '',
    applyCorsHeaders: () => {},
    onSubscribeEvents: () => { throw new Error('subscribe exploded'); },
    activeStreams,
  });

  assert.equal(headStatus, 200);
  assert.equal(ended, true, 'response must end cleanly instead of hanging');
  assert.equal(activeStreams.size, 0, 'activeStreams must not retain leaked closer');

  // End-to-end loopback HTTP check via startLocalServer
  const token = '0123456789abcdef0123456789abcdef';
  const server = await startLocalServer({
    token,
    port: 0,
    onCall: async () => ({ ok: true }),
    onSubscribeEvents: () => { throw new Error('event bus down'); },
  });
  t.after(() => server.close());

  const httpRes = await fetch(`${server.baseUrl}/api/events`, {
    headers: { 'X-Study-Token': token },
    signal: AbortSignal.timeout(3000),
  });
  // Must resolve and finish reading body promptly (no hang!)
  const body = await httpRes.text();
  assert.equal(httpRes.status, 200);
  assert.match(body, /event: ready/);
  assert.match(body, /event: error/);
});

test('serveSseEvents survives circular/unserializable event payloads without throwing inside the event bus', () => {
  const req = new EventEmitter();
  const res = new EventEmitter();
  const chunks = [];
  res.destroyed = false;
  res.writableEnded = false;
  res.setHeader = () => {};
  res.writeHead = () => {};
  res.write = (chunk) => { chunks.push(String(chunk)); return true; };
  res.end = () => { res.writableEnded = true; };

  let emitEvent = null;
  const activeStreams = new Set();
  serveSseEvents({
    req,
    res,
    origin: '',
    applyCorsHeaders: () => {},
    onSubscribeEvents: (listener) => {
      emitEvent = listener;
      return () => {};
    },
    activeStreams,
  });

  assert.equal(typeof emitEvent, 'function');
  const circular = { type: 'study:library-changed' };
  circular.self = circular;

  // Must NOT throw inside the event bus callback
  assert.doesNotThrow(() => emitEvent(circular));

  // Stream stays open and delivers subsequent valid events
  emitEvent({ type: 'study:library-changed', revision: 42 });
  assert.ok(chunks.some((c) => c.includes('"revision":42')), 'subsequent valid event must still be streamed');

  // Clean up
  for (const closeStream of [...activeStreams]) closeStream();
  assert.equal(activeStreams.size, 0);
});
