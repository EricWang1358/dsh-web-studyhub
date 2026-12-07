import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { assertCpuBudget } from './helpers/perf-gate.mjs';

import {
  clipDetail,
  keyLast4,
  redactErrorForLog,
  redactSecret,
} from '../packages/studyhub-desktop/domain/redact.js';
import {
  isAgyInvalidModelSelection,
  parseAgyJsonResult,
  parseAgyStreamOutput,
} from '../packages/studyhub-desktop/domain/agy-protocol.js';
import {
  extractCodexJsonlError,
  parseCodexJsonlOutput,
} from '../packages/studyhub-desktop/domain/codex-protocol.js';
import {
  createAgyCompleteAdapter,
  probeAgyModels,
  probeCliVersion,
} from '../packages/studyhub-desktop/adapters/cli/agy-adapter.mjs';
import { createOpenAiCompleteAdapter } from '../packages/studyhub-desktop/adapters/http/openai-adapter.mjs';
import { startLocalServer } from '../packages/studyhub-desktop/adapters/http/local-server.mjs';
import { createMcpStdioClient } from '../packages/studyhub-desktop/adapters/retrieval/mcp-stdio-client.mjs';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { ensureCandidateRunning } from '../packages/studyhub-desktop/application/retrieval-lifecycle.js';

const SECRETS = Object.freeze({
  proxyCreds: 'alice:ProxyPass99',
  googleKey: 'AIzaSyAb-cdEf0123456789_xyzABCDEF01234',
  anthropicKey: 'sk-ant-api03-SecretKey1234567890abcdef',
  openaiKey: 'sk-proj-LiveSecret1234567890abcdef',
  githubPat: 'github_pat_11ABCDEFG0123456789_aBcDeFgHiJkLmNoPqRsTuVwXyZ',
  githubClassic: 'ghp_0123456789abcdefABCDEF0123456789abcd',
  groqKey: 'gsk_1234567890abcdef123456',
  hfToken: 'hf_AbCdEfGhIjKlMnOpQrStUvWxYz012345',
  basicB64: 'dXNlcjpwYXNz',
  bearerTok: 'tok_bearer_secret_987654321',
  jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.sig1234567890',
  accessTok: 'at_secret_999',
  clientSecret: 'cs_secret_888',
  sigVal: 'signed_secret_777',
});

function assertNoSecrets(text, secretList, label) {
  for (const secret of secretList) {
    assert.ok(!text.includes(secret), `${label} leaked secret "${secret}" in: ${text}`);
  }
}

test('domain/redact redacts all 7 credential classes while preserving non-secret text and exact-secret stripping', () => {
  const cases = [
    ['URL userinfo', `connect ECONNREFUSED https://${SECRETS.proxyCreds}@proxy.corp:8080/v1`, [SECRETS.proxyCreds]],
    ['URL secret query params', `GET https://generativelanguage.googleapis.com/v1/models?key=${SECRETS.googleKey}&sig=${SECRETS.sigVal}&page=2`, [SECRETS.googleKey, SECRETS.sigVal]],
    ['Authorization Basic header', `Authorization: Basic ${SECRETS.basicB64}`, [SECRETS.basicB64]],
    ['Proxy-Authorization header', `Proxy-Authorization: Basic ${SECRETS.basicB64}`, [SECRETS.basicB64]],
    ['Standalone Basic base64 token', `upstream refused Basic ${SECRETS.basicB64} credential`, [SECRETS.basicB64]],
    ['Bearer token', `Authorization: Bearer ${SECRETS.bearerTok}`, [SECRETS.bearerTok]],
    ['x-api-key header', `x-api-key: ${SECRETS.anthropicKey}`, [SECRETS.anthropicKey]],
    ['JSON secret fields', `{"access_token":"${SECRETS.accessTok}","client_secret":"${SECRETS.clientSecret}","model":"gpt-4o"}`, [SECRETS.accessTok, SECRETS.clientSecret]],
    ['JSON escaped-quote secret', '{"password":"abc\\"defSecret99"}', ['defSecret99', 'abc\\"defSecret99']],
    ['KV / env secrets', `HF_TOKEN=${SECRETS.hfToken} password=hunter2 access_token=${SECRETS.accessTok} clientSecret=${SECRETS.clientSecret}`, [SECRETS.hfToken, 'hunter2', SECRETS.accessTok, SECRETS.clientSecret]],
    ['JWT token', `expired jwt ${SECRETS.jwt} rejected`, [SECRETS.jwt]],
    ['Prefixed provider keys', `${SECRETS.anthropicKey} ${SECRETS.openaiKey} ${SECRETS.githubPat} ${SECRETS.githubClassic} ${SECRETS.groqKey}`, [SECRETS.anthropicKey, SECRETS.openaiKey, SECRETS.githubPat, SECRETS.githubClassic, SECRETS.groqKey]],
    ['Google AIza key with dash/underscore', `rejected key ${SECRETS.googleKey}`, [SECRETS.googleKey]],
  ];

  for (const [name, input, forbidden] of cases) {
    const out = redactSecret(input, 'sk-unrelated-stored-key-1234567890');
    assertNoSecrets(out, forbidden, name);
    assert.ok(out.includes('••••'), `${name} must insert •••• mask: ${out}`);
  }

  // Exact key and 12-char prefix stripping still work for arbitrary custom keys
  const customKey = 'custom-provider-secret-value-999';
  const customOut = redactSecret(`bad ${customKey} prefix ${customKey.slice(0, 12)}`, customKey);
  assertNoSecrets(customOut, [customKey, customKey.slice(0, 12)], 'custom exact+prefix');
  assert.equal(keyLast4(customKey), '-999');

  // Non-secret text must survive intact
  const safeInputs = [
    'model gpt-4o is not desk-foo, task-list, or sk-ill',
    'max_tokens=4096 tokenizer: bert-base',
    'Basic setup complete; Basic Authentication required',
    'https://cdn.example.com/pkg/@scope/file.js?api-version=2024-06-01&page=2',
    '{"model":"gpt-4o","max_tokens":4096}',
  ];
  for (const safe of safeInputs) {
    assert.equal(redactSecret(safe), safe, `must not alter non-secret text: ${safe}`);
  }

  // Unprintable objects never throw
  const hostile = { toString() { throw new Error('boom'); } };
  assert.equal(redactSecret(hostile), '[Unprintable]');
  assert.equal(clipDetail('  a \n b  ', 5), 'a b');

  // Adversarial long lines stay linear with zero ReDoS backtracking
  for (const [label, adversarial, expectUnchanged] of [
    ['repeated hyphenated tokens', 'a-'.repeat(30_000), true],
    ['repeated double-slash segments', '//a'.repeat(20_000), true],
    ['long unmatched double-slash prefix', `//${'a'.repeat(60_000)}`, true],
    ['unclosed JSON secret with escaped quotes', `{"password":"${'\\"'.repeat(15_000)}`, false],
  ]) {
    const { value } = assertCpuBudget(() => redactSecret(adversarial), {
      maxMedianMs: 200,
      label: `redactSecret on 60 KB ${label}`,
    });
    if (expectUnchanged) assert.equal(value, adversarial);
    else assert.ok(typeof value === 'string' && value.startsWith('{"password":"'));
  }
});

test('domain/redact redactErrorForLog preserves name, code, and nested cause while redacting secrets and surviving hostile errors', () => {
  const rootCause = new Error(`ECONNREFUSED https://${SECRETS.proxyCreds}@proxy:8080 with ${SECRETS.githubPat}`);
  const outer = Object.assign(new TypeError(`fetch failed using Bearer ${SECRETS.bearerTok}`), {
    code: 'ECONNREFUSED',
    cause: rootCause,
  });

  const redacted = redactErrorForLog(outer);
  assert.equal(redacted.name, 'TypeError');
  assert.equal(redacted.code, 'ECONNREFUSED');
  assert.match(redacted.message, /fetch failed/);
  assert.match(redacted.message, /cause:.*ECONNREFUSED/);
  assertNoSecrets(redacted.message, [SECRETS.proxyCreds, SECRETS.githubPat, SECRETS.bearerTok], 'redactErrorForLog');

  // Circular cause & throwing getter never throw
  const circular = new Error('loop');
  circular.cause = circular;
  assert.equal(redactErrorForLog(circular).message, 'loop');

  const hostile = {};
  Object.defineProperty(hostile, 'message', { get() { throw new Error('getter boom'); } });
  Object.defineProperty(hostile, 'code', { get() { throw new Error('code boom'); } });
  assert.doesNotThrow(() => redactErrorForLog(hostile));

  // Plain objects without name/code/message are serialized & redacted (never returned raw)
  const plainObj = { detail: `Basic ${SECRETS.basicB64} ${SECRETS.githubPat}` };
  const plainRedacted = redactErrorForLog(plainObj);
  assert.notEqual(plainRedacted, plainObj);
  assert.equal(typeof plainRedacted.message, 'string');
  assertNoSecrets(plainRedacted.message, [SECRETS.basicB64, SECRETS.githubPat], 'redactErrorForLog plain object');

  const explicitSecret = 'explicit-custom-secret-value-12345';
  const plainWithSecret = redactErrorForLog({ foo: explicitSecret }, explicitSecret);
  assertNoSecrets(plainWithSecret.message, [explicitSecret, explicitSecret.slice(0, 12)], 'redactErrorForLog plain object explicit secret');
});

test('openai-adapter redacts proxy credentials, query keys, Basic auth, and secondary tokens in HTTP and transport errors', async () => {
  const endpoint = { baseUrl: 'https://api.example.com/v1', model: 'gpt-test', apiKey: 'sk-primary-key-0000000000000000' };

  const httpAdapter = createOpenAiCompleteAdapter(endpoint, {
    language: 'en',
    report: null,
    fetch: async () => new Response(
      `Upstream failed via https://${SECRETS.proxyCreds}@proxy:8080/v1?key=${SECRETS.googleKey} Authorization: Basic ${SECRETS.basicB64} {"access_token":"${SECRETS.accessTok}"}`,
      { status: 502 },
    ),
  });
  await assert.rejects(() => httpAdapter('sys', 'prompt', { stream: false }), (err) => {
    assert.equal(err.status, 502);
    assertNoSecrets(err.message, [SECRETS.proxyCreds, SECRETS.googleKey, SECRETS.basicB64, SECRETS.accessTok], 'openai http 502');
    return true;
  });

  const transportAdapter = createOpenAiCompleteAdapter(endpoint, {
    language: 'en',
    report: null,
    fetch: async () => {
      throw new Error(`connect ECONNREFUSED https://${SECRETS.proxyCreds}@proxy.corp:8080 with ${SECRETS.githubPat}`);
    },
  });
  await assert.rejects(() => transportAdapter('sys', 'prompt', { stream: false }), (err) => {
    assert.equal(err.code, 'TRANSPORT');
    assertNoSecrets(err.message, [SECRETS.proxyCreds, SECRETS.githubPat], 'openai transport');
    return true;
  });
});

test('agy-protocol and codex-protocol redact secrets, bound agy data.error, and preserve multiline invalid-model classification', () => {
  const dirtyAgy = `Upstream rejected Authorization: Bearer ${SECRETS.anthropicKey} via https://${SECRETS.proxyCreds}@proxy:8080 ${'x'.repeat(500)}`;
  assert.throws(() => parseAgyJsonResult({ status: 'ERROR', error: dirtyAgy }, { language: 'en' }), (err) => {
    assertNoSecrets(err.message, [SECRETS.anthropicKey, SECRETS.proxyCreds], 'parseAgyJsonResult message');
    assertNoSecrets(err.agyDetail, [SECRETS.anthropicKey, SECRETS.proxyCreds], 'parseAgyJsonResult agyDetail');
    assert.ok(err.agyDetail.length <= 300, `agyDetail must be bounded, got ${err.agyDetail.length}`);
    return true;
  });

  const multilineInvalid = `proxy https://${SECRETS.proxyCreds}@proxy:8080\nError: invalid model selection: retired-model`;
  assert.throws(() => parseAgyStreamOutput(JSON.stringify({ status: 'ERROR', error: multilineInvalid }), { language: 'en' }), (err) => {
    assertNoSecrets(err.message, [SECRETS.proxyCreds], 'multiline agy message');
    assertNoSecrets(err.agyDetail, [SECRETS.proxyCreds], 'multiline agyDetail');
    assert.equal(isAgyInvalidModelSelection(err.agyDetail), true, 'multiline invalid model selection must still classify');
    return true;
  });

  const codexFatal = JSON.stringify({
    type: 'turn.failed',
    message: `HTTP 401 Bearer ${SECRETS.openaiKey} at https://${SECRETS.proxyCreds}@proxy:8080 ?key=${SECRETS.googleKey}`,
  });
  assert.throws(() => parseCodexJsonlOutput(codexFatal, { language: 'en' }), (err) => {
    assertNoSecrets(err.message, [SECRETS.openaiKey, SECRETS.proxyCreds, SECRETS.googleKey], 'parseCodexJsonlOutput fatal');
    return true;
  });

  const extracted = extractCodexJsonlError(codexFatal);
  assertNoSecrets(extracted, [SECRETS.openaiKey, SECRETS.proxyCreds, SECRETS.googleKey], 'extractCodexJsonlError');

  const codexItemErr = JSON.stringify({
    type: 'item.completed',
    item: { type: 'error', message: `x-api-key: ${SECRETS.anthropicKey} jwt ${SECRETS.jwt}` },
  });
  assert.throws(() => parseCodexJsonlOutput(codexItemErr, { language: 'en' }), (err) => {
    assertNoSecrets(err.message, [SECRETS.anthropicKey, SECRETS.jwt], 'parseCodexJsonlOutput item error');
    return true;
  });
});

test('agy-adapter redacts credentials across version probe, models probe, spawn error, and non-zero exit while preserving model rejection', async () => {
  const dirtyStderr = `Failed via https://${SECRETS.proxyCreds}@proxy:8080 Authorization: Bearer ${SECRETS.bearerTok} ${SECRETS.googleKey}`;
  const baseRun = (overrides = {}) => ({
    code: 1,
    stdout: '',
    stderr: '',
    timedOut: false,
    aborted: false,
    truncated: false,
    ...overrides,
  });

  const versionProbe = await probeCliVersion({ run: async () => baseRun({ stderr: dirtyStderr }) }, 'agy', { language: 'en' });
  assert.equal(versionProbe.ok, false);
  assertNoSecrets(versionProbe.reason, [SECRETS.proxyCreds, SECRETS.bearerTok, SECRETS.googleKey], 'probeCliVersion');

  const brokenShimProbe = await probeCliVersion(
    { run: async () => baseRun({ code: null, errorCode: 'BROKEN_SHIM', errorMessage: `bad shim https://${SECRETS.proxyCreds}@proxy ${SECRETS.githubPat}` }) },
    'agy',
    { language: 'en' },
  );
  assert.equal(brokenShimProbe.ok, false);
  assert.equal(brokenShimProbe.reasonCode, 'broken-shim');
  assertNoSecrets(brokenShimProbe.reason, [SECRETS.proxyCreds, SECRETS.githubPat], 'probeCliVersion BROKEN_SHIM');

  const modelsProbe = await probeAgyModels({ run: async () => baseRun({ stderr: dirtyStderr }) }, 'agy', { language: 'en' });
  assert.equal(modelsProbe.ok, false);
  assertNoSecrets(modelsProbe.reason, [SECRETS.proxyCreds, SECRETS.bearerTok, SECRETS.googleKey], 'probeAgyModels');

  const exitAdapter = createAgyCompleteAdapter(
    { executablePath: 'fake-agy', model: 'm1', effort: 'medium' },
    { runner: { run: async () => baseRun({ code: 2, stderr: dirtyStderr }) }, report: null, language: 'en' },
  );
  await assert.rejects(() => exitAdapter('sys', 'prompt'), (err) => {
    assert.match(err.message, /exit code 2/);
    assertNoSecrets(err.message, [SECRETS.proxyCreds, SECRETS.bearerTok, SECRETS.googleKey], 'agy exit error');
    return true;
  });

  const spawnAdapter = createAgyCompleteAdapter(
    { executablePath: 'fake-agy', model: 'm1', effort: 'medium' },
    {
      runner: {
        run: async () => baseRun({
          code: null,
          errorCode: 'EACCES',
          errorMessage: `spawn failed with HF_TOKEN=${SECRETS.hfToken} https://${SECRETS.proxyCreds}@proxy:8080`,
        }),
      },
      report: null,
      language: 'en',
    },
  );
  await assert.rejects(() => spawnAdapter('sys', 'prompt'), (err) => {
    assertNoSecrets(err.message, [SECRETS.hfToken, SECRETS.proxyCreds], 'agy spawn error');
    return true;
  });

  // Model rejection classification still works even when stderr also carries credentials
  const rejectionAdapter = createAgyCompleteAdapter(
    { executablePath: 'fake-agy', model: 'retired-model', effort: 'medium' },
    {
      runner: {
        run: async (req) => (req.args[0] === 'models'
          ? baseRun({ code: 0, stdout: 'active-model\tActive Model\n' })
          : baseRun({ code: 1, stderr: `Authorization: Bearer ${SECRETS.bearerTok}\nError: invalid model selection` })),
      },
      report: null,
      language: 'en',
    },
  );
  await assert.rejects(() => rejectionAdapter('sys', 'prompt'), (err) => {
    assert.equal(err.code, 'AGY_INVALID_MODEL_SELECTION');
    assert.equal(err.modelCatalog, 'missing');
    assertNoSecrets(err.message, [SECRETS.bearerTok], 'agy rejection error');
    return true;
  });
});

test('mcp-stdio-client and retrieval-lifecycle redact secrets from child stderr and startup failures', async () => {
  const dirtyStderr = `Downloading via https://${SECRETS.proxyCreds}@mirror.corp with HF_TOKEN=${SECRETS.hfToken} Authorization: Bearer ${SECRETS.bearerTok}\n`;

  const makeFakeProc = () => {
    const stdout = new EventEmitter();
    const stderr = new EventEmitter();
    let resolveExit;
    const exited = new Promise((resolve) => { resolveExit = resolve; });
    const stdin = {
      destroyed: false,
      writable: true,
      writableLength: 0,
      write() {
        stderr.emit('data', Buffer.from(dirtyStderr, 'utf8'));
        resolveExit({ code: 1, signal: null, error: null });
        return true;
      },
      end() {},
    };
    return {
      pid: 4242,
      stdin,
      stdout,
      stderr,
      exited,
      terminate: async () => ({ code: 1, signal: null, error: null }),
    };
  };

  let exitPayload = null;
  const client = createMcpStdioClient({
    command: 'fake-mcp',
    spawnPersistent: () => makeFakeProc(),
    onExit: (payload) => { exitPayload = payload; },
  });

  await assert.rejects(() => client.start(), (err) => {
    assert.equal(err.code, 'retrieval-start-failed');
    assert.match(err.message, /stderr:/);
    assertNoSecrets(err.message, [SECRETS.proxyCreds, SECRETS.hfToken, SECRETS.bearerTok], 'mcp start error');
    return true;
  });

  assertNoSecrets(client.getStderr(), [SECRETS.proxyCreds, SECRETS.hfToken, SECRETS.bearerTok], 'mcp getStderr');
  assert.ok(exitPayload?.stderr, 'onExit must receive stderr payload');
  assertNoSecrets(exitPayload.stderr, [SECRETS.proxyCreds, SECRETS.hfToken, SECRETS.bearerTok], 'mcp onExit stderr');

  // retrieval-lifecycle start failure redacts lastStartError
  const candidate = { valid: true, dir: '/fake/retrieval', version: '1.0.0' };
  const state = {
    epoch: 0,
    disposed: false,
    candidate: null,
    client: null,
    clientEpoch: -1,
    runningKey: '',
    tools: [],
    lastStartError: null,
    failedKey: '',
    closePromise: null,
    closeEpoch: -1,
  };
  const failedStart = await ensureCandidateRunning(
    state,
    {
      discover: async () => ({ selected: candidate }),
      readSettings: async () => ({ provider: 'builtin', hfEndpoint: '' }),
      startClient: async () => {
        throw new Error(`spawn failed https://${SECRETS.proxyCreds}@proxy HF_TOKEN=${SECRETS.hfToken}`);
      },
    },
    { allowStart: true, forceRediscover: true, epoch: 0 },
  );
  assert.equal(failedStart.running, false);
  assert.equal(failedStart.notStarted, true);
  assertNoSecrets(failedStart.error, [SECRETS.proxyCreds, SECRETS.hfToken], 'retrieval-lifecycle start error');
  assertNoSecrets(state.lastStartError, [SECRETS.proxyCreds, SECRETS.hfToken], 'retrieval-lifecycle state.lastStartError');

  // retrieval-lifecycle post-start unexpected exit redacts lastStartError
  let triggerExit = null;
  const liveState = { ...state, lastStartError: null, failedKey: '' };
  const started = await ensureCandidateRunning(
    liveState,
    {
      discover: async () => ({ selected: candidate }),
      readSettings: async () => ({ provider: 'builtin', hfEndpoint: '' }),
      startClient: async (_selected, { onExit }) => {
        triggerExit = onExit;
        return {
          isRunning: () => true,
          listTools: () => [],
          close: async () => {},
        };
      },
    },
    { allowStart: true, forceRediscover: true, epoch: 0 },
  );
  assert.equal(started.running, true);
  triggerExit({ code: 1, stderr: dirtyStderr });
  assertNoSecrets(liveState.lastStartError, [SECRETS.proxyCreds, SECRETS.hfToken, SECRETS.bearerTok], 'retrieval-lifecycle exit lastStartError');
});

test('job-executor emits structured redacted diagnostic logs for sync throws and async rejections without throwing on failing logger', async () => {
  const captured = [];
  let settleAsyncLogs;
  const asyncLogged = new Promise((resolve) => { settleAsyncLogs = resolve; });

  const executor = createInProcessJobExecutor({
    log: (line, record) => {
      captured.push({ line, record });
      if (captured.length >= 3) settleAsyncLogs();
    },
  });
  const dshJobs = executor.asDshJobsService();

  // 1. Synchronous throw
  assert.throws(() => {
    dshJobs.start({
      owner: 'desktop',
      kind: 'sync-job',
      label: 'sync',
      run: () => {
        throw Object.assign(
          new Error(`sync crash https://${SECRETS.proxyCreds}@proxy Bearer ${SECRETS.bearerTok} ${SECRETS.anthropicKey}`),
          { code: 'ESYNC', cause: new Error(`inner ${SECRETS.githubPat}`) },
        );
      },
    });
  }, /sync crash/);

  assert.equal(captured.length, 1);
  assert.match(captured[0].line, /^\[studyhub:desktop\/job-executor\] requestId=none action=sync-job jobId=desktop-/);
  assert.match(captured[0].line, /code=ESYNC/);
  assert.equal(captured[0].record.module, 'desktop/job-executor');
  assert.equal(captured[0].record.action, 'sync-job');
  assert.equal(captured[0].record.code, 'ESYNC');
  assertNoSecrets(
    `${captured[0].line} ${JSON.stringify(captured[0].record)}`,
    [SECRETS.proxyCreds, SECRETS.bearerTok, SECRETS.anthropicKey, SECRETS.githubPat],
    'job-executor sync log',
  );

  // 2. Async rejection (Error + plain object without name/code/message)
  const handle = executor.start({
    kind: 'async-job',
    title: 'async',
    run: async () => {
      throw Object.assign(
        new Error(`async crash ?key=${SECRETS.googleKey} HF_TOKEN=${SECRETS.hfToken}`),
        { code: 'EASYNC' },
      );
    },
  });
  executor.start({
    kind: 'plain-obj-job',
    title: 'plain-obj',
    run: async () => {
      throw { detail: `Basic ${SECRETS.basicB64} ${SECRETS.githubPat}` };
    },
  });
  await asyncLogged;

  assert.equal(captured.length, 3);
  const asyncLog = captured.find((c) => c.record.action === 'async-job');
  assert.ok(asyncLog, 'expected async-job log');
  assert.match(asyncLog.line, /^\[studyhub:desktop\/job-executor\] requestId=none action=async-job jobId=/);
  assert.ok(asyncLog.line.includes(`jobId=${handle.id}`), `expected jobId=${handle.id} in ${asyncLog.line}`);
  assert.equal(asyncLog.record.code, 'EASYNC');
  assertNoSecrets(
    `${asyncLog.line} ${JSON.stringify(asyncLog.record)}`,
    [SECRETS.googleKey, SECRETS.hfToken],
    'job-executor async log',
  );

  const plainJobLog = captured.find((c) => c.record.action === 'plain-obj-job');
  assert.ok(plainJobLog, 'expected plain-obj-job log');
  assertNoSecrets(
    `${plainJobLog.line} ${JSON.stringify(plainJobLog.record)}`,
    [SECRETS.basicB64, SECRETS.githubPat],
    'job-executor plain-object log',
  );

  // 3. Throwing log sink never crashes executor
  const fragile = createInProcessJobExecutor({
    log: () => { throw new Error('sink exploded'); },
  });
  assert.throws(() => {
    fragile.asDshJobsService().start({
      owner: 'desktop',
      kind: 'fragile',
      run: () => { throw new Error('original boom'); },
    });
  }, /original boom/);
});

test('local-server emits structured redacted logs on unexpected HTTP 500 errors, keeps response opaque, and skips expected 503', async (t) => {
  const token = 't'.repeat(32);
  const logs = [];
  let mode = '500';

  const srv = await startLocalServer({
    token,
    logger: (line, record) => logs.push({ line, record }),
    onCall: async () => {
      if (mode === '503') {
        throw Object.assign(new Error('Sidecar shutting down'), { statusCode: 503, code: 'sidecar-stopping' });
      }
      if (mode === 'plain-obj') {
        throw { detail: `Basic ${SECRETS.basicB64} ${SECRETS.githubPat}` };
      }
      if (mode === 'secret-code') {
        throw Object.assign(new Error('failed'), { code: SECRETS.githubPat });
      }
      if (mode === 'hostile-getter') {
        const hostile = new Error('hostile error');
        Object.defineProperty(hostile, 'code', { get() { throw new Error('code getter boom'); } });
        Object.defineProperty(hostile, 'statusCode', { get() { throw new Error('statusCode getter boom'); } });
        throw hostile;
      }
      throw Object.assign(
        new Error(`DB failed via https://${SECRETS.proxyCreds}@proxy Bearer ${SECRETS.bearerTok} ${SECRETS.githubPat}`),
        { code: 'E_DB_FAIL', cause: new Error(`socket ?key=${SECRETS.googleKey}`) },
      );
    },
  });
  t.after(() => srv.close());

  // 1. Unexpected 500 logs structured redacted diagnostics while keeping HTTP body opaque
  const res500 = await fetch(`${srv.baseUrl}/api/call?token=${SECRETS.bearerTok}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'snapshot', args: {} }),
  });
  assert.equal(res500.status, 500);
  assert.deepEqual(await res500.json(), {
    ok: false,
    error: 'Internal server error',
    code: 'internal-error',
  });
  assert.equal(logs.length, 1, 'unexpected 500 must emit exactly one structured error log');
  assert.match(logs[0].line, /^\[studyhub:desktop\/local-server\] requestId=none action=POST:\/api\/call code=E_DB_FAIL/);
  assert.equal(logs[0].record.module, 'desktop/local-server');
  assert.equal(logs[0].record.action, 'POST:/api/call');
  assert.equal(logs[0].record.code, 'E_DB_FAIL');
  assert.equal(logs[0].record.status, 500);
  assert.equal(logs[0].record.headersSent, false);
  assertNoSecrets(
    `${logs[0].line} ${JSON.stringify(logs[0].record)}`,
    [SECRETS.proxyCreds, SECRETS.bearerTok, SECRETS.githubPat, SECRETS.googleKey],
    'local-server 500 log',
  );

  // 2. Expected 503 does not emit spurious 500 error log
  mode = '503';
  const res503 = await fetch(`${srv.baseUrl}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'snapshot', args: {} }),
  });
  assert.equal(res503.status, 503);
  assert.deepEqual(await res503.json(), {
    ok: false,
    error: 'Sidecar shutting down',
    code: 'sidecar-stopping',
  });
  assert.equal(logs.length, 1, 'expected 503 must not emit unexpected-500 log');

  // 2b. Plain-object rejection, secret in error.code, and hostile throwing getters are redacted and never crash
  for (const [nextMode, label, forbidden] of [
    ['plain-obj', 'local-server plain-object log', [SECRETS.basicB64, SECRETS.githubPat]],
    ['secret-code', 'local-server secret-code log', [SECRETS.githubPat]],
    ['hostile-getter', 'local-server hostile-getter log', []],
  ]) {
    mode = nextMode;
    const beforeCount = logs.length;
    const res = await fetch(`${srv.baseUrl}/api/call`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
      body: JSON.stringify({ action: 'snapshot', args: {} }),
    });
    assert.equal(res.status, 500, `${nextMode} must return HTTP 500`);
    assert.deepEqual(await res.json(), {
      ok: false,
      error: 'Internal server error',
      code: 'internal-error',
    });
    assert.equal(logs.length, beforeCount + 1, `${nextMode} must emit one structured error log`);
    const latest = logs[logs.length - 1];
    assertNoSecrets(`${latest.line} ${JSON.stringify(latest.record)}`, forbidden, label);
  }

  // 3. Omitting logger falls back to console.error with redacted structured output
  const consoleCalls = [];
  const origConsoleError = console.error;
  console.error = (...args) => consoleCalls.push(args);
  t.after(() => { console.error = origConsoleError; });
  const defaultSrv = await startLocalServer({
    token,
    onCall: async () => { throw new Error(`default console boom Bearer ${SECRETS.bearerTok}`); },
  });
  t.after(() => defaultSrv.close());

  const resDefault = await fetch(`${defaultSrv.baseUrl}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'snapshot', args: {} }),
  });
  assert.equal(resDefault.status, 500);
  assert.equal(consoleCalls.length, 1, 'default console.error fallback must emit one structured log');
  assert.match(String(consoleCalls[0][0]), /^\[studyhub:desktop\/local-server\] requestId=none action=POST:\/api\/call code=internal-error/);
  assertNoSecrets(String(consoleCalls[0][0]), [SECRETS.bearerTok], 'local-server default console.error');

  // 4. Throwing logger never breaks HTTP 500 response delivery
  const fragileSrv = await startLocalServer({
    token,
    logger: () => { throw new Error('logger boom'); },
    onCall: async () => { throw new Error('handler boom'); },
  });
  t.after(() => fragileSrv.close());

  const resFragile = await fetch(`${fragileSrv.baseUrl}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
    body: JSON.stringify({ action: 'snapshot', args: {} }),
  });
  assert.equal(resFragile.status, 500);
  assert.deepEqual(await resFragile.json(), {
    ok: false,
    error: 'Internal server error',
    code: 'internal-error',
  });
});
