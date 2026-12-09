import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRetrievalInstaller } from '../packages/studyhub-desktop/adapters/retrieval/installer.mjs';
import { downloadAssetToFile } from '../packages/studyhub-desktop/adapters/retrieval/download-stream.mjs';
import { retrievalAssetName, retrievalChecksumsName } from '../packages/studyhub-desktop/domain/retrieval-policy.js';
import { writeZipFile } from '../packages/studyhub-desktop/scripts/zip-stream.mjs';
import { downloadReleaseBytes } from '../lib/update-install.js';

const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function buildValidBundleFixture(t, version = '4.99.0') {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-dl-resilience-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dshHome = join(root, 'dsh-home');
  const targetDir = join(root, 'desktop', 'retrieval');
  const tempDir = join(root, 'tmp');
  await mkdir(dshHome, { recursive: true });
  await mkdir(tempDir, { recursive: true });

  const fixtureZipPath = join(root, 'fixture.zip');
  await writeZipFile(fixtureZipPath, [
    { name: 'package.json', data: JSON.stringify({ name: '@ericwang1358/studyhub-retrieval', version, type: 'module' }) },
    { name: 'server.mjs', data: 'export {};\n' },
    { name: 'heal.js', data: 'export async function healIndex() { return {}; }\n' },
    { name: 'node_modules/mcp-local-rag/package.json', data: '{"name":"mcp-local-rag","version":"0.20.0","main":"./index.js"}' },
    { name: 'node_modules/mcp-local-rag/index.js', data: 'module.exports = {};\n' },
  ]);
  const validZip = await readFile(fixtureZipPath);
  const validSha = sha256Hex(validZip);
  const assetName = retrievalAssetName(version);
  const sumsName = retrievalChecksumsName(version);
  const sumsText = `${validSha}  ${assetName}\n`;
  return { root, dshHome, targetDir, tempDir, version, validZip, validSha, assetName, sumsName, sumsText };
}

function trackedBody(chunks = [], { stall = false, errorAfter = false, onStalledRead } = {}) {
  let index = 0;
  let cancelCount = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
        return;
      }
      if (errorAfter) {
        controller.error(Object.assign(new TypeError('terminated'), { code: 'ECONNRESET' }));
        return;
      }
      if (stall) onStalledRead?.();
      else controller.close();
    },
    cancel() {
      cancelCount += 1;
    },
  }, { highWaterMark: onStalledRead ? 0 : 1 });
  return { body, get cancelCount() { return cancelCount; } };
}

function makeInstaller(fx, overrides = {}) {
  return createRetrievalInstaller({
    env: { DSH_HOME: fx.dshHome },
    desktopDir: fx.targetDir,
    dshHome: fx.dshHome,
    tempDir: fx.tempDir,
    downloadPrefix: 'http://127.0.0.1:1/',
    attempts: 4,
    sleep: async () => {},
    ...overrides,
  });
}

test('206 missing or mismatched Content-Range cancels body, resets partial file, and retries cleanly without zip corruption', async (t) => {
  const fx = await buildValidBundleFixture(t, '4.99.1');
  const splitAt = Math.floor(fx.validZip.length / 2);

  // 1. 206 WITHOUT Content-Range
  const seenRangesMissing = [];
  const missingRangeStream = trackedBody([fx.validZip]);
  let assetCalls = 0;
  const installerMissing = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenRangesMissing.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, splitAt)], { errorAfter: true });
        return new Response(dropped.body, { status: 200, headers: { etag: '"v1"' } });
      }
      if (assetCalls === 2) {
        return new Response(missingRangeStream.body, { status: 206 });
      }
      return new Response(fx.validZip, { status: 200, headers: { 'content-length': String(fx.validZip.length) } });
    },
  });
  const resMissing = await installerMissing.install({ version: fx.version });
  assert.equal(missingRangeStream.cancelCount, 1, '206 without Content-Range must cancel response body');
  assert.deepEqual(seenRangesMissing, [null, `bytes=${splitAt}-`, null], 'must reset state.size and omit Range on retry');
  assert.equal(resMissing.sha256, fx.validSha);
  assert.equal(resMissing.bytes, fx.validZip.length);
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 2. 206 WITH mismatched Content-Range start offset
  const seenRangesMismatch = [];
  const mismatchedStream = trackedBody([fx.validZip]);
  assetCalls = 0;
  const installerMismatch = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenRangesMismatch.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, splitAt)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      if (assetCalls === 2) {
        return new Response(mismatchedStream.body, {
          status: 206,
          headers: { 'content-range': `bytes 0-${fx.validZip.length - 1}/${fx.validZip.length}` },
        });
      }
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const resMismatch = await installerMismatch.install({ version: fx.version });
  assert.equal(mismatchedStream.cancelCount, 1, '206 with mismatched Content-Range must cancel response body');
  assert.deepEqual(seenRangesMismatch, [null, `bytes=${splitAt}-`, null]);
  assert.equal(resMismatch.sha256, fx.validSha);

  // 2b. 206 trailing-digits delimiter trap (`state.size = 10` vs `Content-Range: bytes 100-...`)
  const seenRangesPrefixTrap = [];
  const prefixTrapStream = trackedBody([fx.validZip.subarray(100)]);
  assetCalls = 0;
  const installerPrefixTrap = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenRangesPrefixTrap.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, 10)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      if (assetCalls === 2) {
        return new Response(prefixTrapStream.body, {
          status: 206,
          headers: { 'content-range': `bytes 100-${fx.validZip.length - 1}/${fx.validZip.length}` },
        });
      }
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const resPrefixTrap = await installerPrefixTrap.install({ version: fx.version });
  assert.equal(prefixTrapStream.cancelCount, 1, '206 bytes 100- must not match state.size=10 and must cancel body');
  assert.deepEqual(seenRangesPrefixTrap, [null, 'bytes=10-', null]);
  assert.equal(resPrefixTrap.sha256, fx.validSha);

  // 3. 200 Full response when state.size > 0 truncates partial file cleanly
  const seenRanges200 = [];
  assetCalls = 0;
  const installer200 = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenRanges200.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, splitAt)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      return new Response(fx.validZip, { status: 200, headers: { 'content-length': String(fx.validZip.length) } });
    },
  });
  const res200 = await installer200.install({ version: fx.version });
  assert.deepEqual(seenRanges200, [null, `bytes=${splitAt}-`]);
  assert.equal(res200.sha256, fx.validSha);
  assert.equal(res200.bytes, fx.validZip.length);
});

test('416 validates Content-Range bytes */<total>: mismatched or unknown resets & retries, matching succeeds, body always cancelled', async (t) => {
  const fx = await buildValidBundleFixture(t, '4.99.2');
  const splitAt = Math.floor(fx.validZip.length / 2);

  // 1. 416 with mismatched total (`bytes */<full>` when state.size === splitAt) resets partial file and retries cleanly
  const body416Mismatch = trackedBody([Buffer.from('range not satisfiable')]);
  const seenMismatch = [];
  let assetCalls = 0;
  const installerMismatch = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenMismatch.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, splitAt)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      if (assetCalls === 2) {
        return new Response(body416Mismatch.body, {
          status: 416,
          headers: { 'content-range': `bytes */${fx.validZip.length}` },
        });
      }
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const resMismatch = await installerMismatch.install({ version: fx.version });
  assert.equal(body416Mismatch.cancelCount, 1, '416 mismatch response body must be cancelled');
  assert.deepEqual(seenMismatch, [null, `bytes=${splitAt}-`, null], 'mismatched 416 must reset partial state and retry without Range');
  assert.equal(resMismatch.sha256, fx.validSha);

  // 2. 416 with unknown length (`bytes */*`) resets and retries cleanly
  const body416Unknown = trackedBody([Buffer.from('unknown length')]);
  const seenUnknown = [];
  assetCalls = 0;
  const installerUnknown = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenUnknown.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, splitAt)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      if (assetCalls === 2) {
        return new Response(body416Unknown.body, {
          status: 416,
          headers: { 'content-range': 'bytes */*' },
        });
      }
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const resUnknown = await installerUnknown.install({ version: fx.version });
  assert.equal(body416Unknown.cancelCount, 1, '416 bytes */* response body must be cancelled');
  assert.deepEqual(seenUnknown, [null, `bytes=${splitAt}-`, null]);
  assert.equal(resUnknown.sha256, fx.validSha);

  // 2b. 416 with MISSING Content-Range on truncated partial file resets and retries from byte 0 (no blind done:true)
  const body416Missing = trackedBody([Buffer.from('no range header')]);
  const seenMissing416 = [];
  assetCalls = 0;
  const installerMissing416 = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenMissing416.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, splitAt)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      if (assetCalls === 2) {
        return new Response(body416Missing.body, { status: 416 });
      }
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const resMissing416 = await installerMissing416.install({ version: fx.version });
  assert.equal(body416Missing.cancelCount, 1, '416 missing Content-Range body must be cancelled');
  assert.deepEqual(seenMissing416, [null, `bytes=${splitAt}-`, null], 'missing Content-Range 416 must reset and retry without Range');
  assert.equal(resMissing416.sha256, fx.validSha);

  // 2c. 416 when state.size === 0 cancels body and fails immediately without looping
  const body416AtZero = trackedBody([Buffer.from('bad 416 at zero')]);
  let zero416Calls = 0;
  const installerZero416 = makeInstaller(fx, {
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      zero416Calls += 1;
      return new Response(body416AtZero.body, { status: 416 });
    },
  });
  await assert.rejects(
    installerZero416.install({ version: fx.version }),
    (err) => err?.code === 'extension-download' && /HTTP 416/.test(err.message),
  );
  assert.equal(zero416Calls, 1, '416 with state.size === 0 must not retry-loop');
  assert.equal(body416AtZero.cancelCount, 1, '416 with state.size === 0 must cancel body');

  // 3. 416 with matching total (`bytes */<state.size>`) cancels body and succeeds without extra fetch
  const body416Match = trackedBody([Buffer.from('already complete')]);
  const seenMatch = [];
  assetCalls = 0;
  const installerMatch = makeInstaller(fx, {
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenMatch.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) {
        const droppedAtEof = trackedBody([fx.validZip], { errorAfter: true });
        return new Response(droppedAtEof.body, { status: 200 });
      }
      return new Response(body416Match.body, {
        status: 416,
        headers: { 'content-range': `bytes */${fx.validZip.length}` },
      });
    },
  });
  const resMatch = await installerMatch.install({ version: fx.version });
  assert.equal(body416Match.cancelCount, 1, 'matching 416 response body must be cancelled');
  assert.deepEqual(seenMatch, [null, `bytes=${fx.validZip.length}-`]);
  assert.equal(resMatch.sha256, fx.validSha);
  assert.equal(resMatch.bytes, fx.validZip.length);

  // 4. Shared lib/update-install.js also rejects mismatched 416 bytes */<other> and retries cleanly
  const bodyUpdate416 = trackedBody([Buffer.from('stale')]);
  const updateRanges = [];
  let updateCalls = 0;
  const updateBytes = await downloadReleaseBytes(
    async (_url, init = {}) => {
      updateRanges.push(new Headers(init.headers).get('range'));
      updateCalls += 1;
      if (updateCalls === 1) {
        return new Response(bodyUpdate416.body, { status: 416, headers: { 'content-range': 'bytes */10' } });
      }
      return new Response(Buffer.from('0123456789'), { status: 200 });
    },
    'https://example.invalid/pkg.tgz',
    1024,
    { initialBytes: Buffer.from('0123'), sleep: async () => {} },
  );
  assert.equal(bodyUpdate416.cancelCount, 1);
  assert.deepEqual(updateRanges, ['bytes=4-', null]);
  assert.deepEqual(updateBytes, Buffer.from('0123456789'));
});

test('429/503 Retry-After (delta-seconds, HTTP-date, clamped, base floor) is honored and all non-OK bodies are cancelled', async (t) => {
  const fx = await buildValidBundleFixture(t, '4.99.3');

  // 1. Delta-seconds Retry-After on 429
  const slept = [];
  const sleep = async (ms) => { slept.push(ms); };
  const body429 = trackedBody([Buffer.from('slow down')]);
  let assetCalls = 0;
  const inst1 = makeInstaller(fx, {
    retryDelaysMs: [200, 600],
    maxRetryAfterMs: 15_000,
    sleep,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      assetCalls += 1;
      if (assetCalls === 1) return new Response(body429.body, { status: 429, headers: { 'retry-after': '3' } });
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const res1 = await inst1.install({ version: fx.version });
  assert.equal(res1.sha256, fx.validSha);
  assert.deepEqual(slept, [3000], 'delta-seconds Retry-After overrides shorter base delay');
  assert.equal(body429.cancelCount, 1, '429 response body must be cancelled');

  // 2. HTTP-date Retry-After on 503
  slept.length = 0;
  assetCalls = 0;
  const fixedNow = Date.UTC(2026, 11, 6, 12, 0, 0);
  const futureDate = new Date(fixedNow + 4000).toUTCString();
  const body503 = trackedBody([Buffer.from('busy')]);
  const inst2 = makeInstaller(fx, {
    retryDelaysMs: [200],
    maxRetryAfterMs: 15_000,
    now: () => fixedNow,
    sleep,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      assetCalls += 1;
      if (assetCalls === 1) return new Response(body503.body, { status: 503, headers: { 'retry-after': futureDate } });
      return new Response(fx.validZip, { status: 200 });
    },
  });
  const res2 = await inst2.install({ version: fx.version });
  assert.equal(res2.sha256, fx.validSha);
  assert.deepEqual(slept, [4000], 'RFC 9110 HTTP-date Retry-After is parsed relative to now');
  assert.equal(body503.cancelCount, 1, '503 response body must be cancelled');

  // 3. Huge Retry-After clamped to maxRetryAfterMs
  slept.length = 0;
  assetCalls = 0;
  const bodyHuge = trackedBody([Buffer.from('wait forever')]);
  const inst3 = makeInstaller(fx, {
    retryDelaysMs: [200],
    maxRetryAfterMs: 5000,
    sleep,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      assetCalls += 1;
      if (assetCalls === 1) return new Response(bodyHuge.body, { status: 429, headers: { 'retry-after': '99999' } });
      return new Response(fx.validZip, { status: 200 });
    },
  });
  await inst3.install({ version: fx.version });
  assert.deepEqual(slept, [5000], 'huge Retry-After is clamped to maxRetryAfterMs');
  assert.equal(bodyHuge.cancelCount, 1);

  // 4. Tiny Retry-After keeps base delay
  slept.length = 0;
  assetCalls = 0;
  const bodySmall = trackedBody([Buffer.from('tiny')]);
  const inst4 = makeInstaller(fx, {
    retryDelaysMs: [250],
    maxRetryAfterMs: 5000,
    sleep,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      assetCalls += 1;
      if (assetCalls === 1) return new Response(bodySmall.body, { status: 429, headers: { 'retry-after': '0' } });
      return new Response(fx.validZip, { status: 200 });
    },
  });
  await inst4.install({ version: fx.version });
  assert.deepEqual(slept, [250], 'Retry-After shorter than base delay keeps base delay');
  assert.equal(bodySmall.cancelCount, 1);

  // 4b. Negative, non-numeric, and past HTTP-date Retry-After fall back to base delay and still cancel bodies
  const pastDate = new Date(fixedNow - 10_000).toUTCString();
  for (const invalidHeader of ['-5', 'not-a-number', pastDate]) {
    slept.length = 0;
    assetCalls = 0;
    const bodyInvalid = trackedBody([Buffer.from('invalid retry-after')]);
    const instInvalid = makeInstaller(fx, {
      retryDelaysMs: [250],
      maxRetryAfterMs: 5000,
      now: () => fixedNow,
      sleep,
      httpFetch: async (url) => {
        if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
        assetCalls += 1;
        if (assetCalls === 1) return new Response(bodyInvalid.body, { status: 503, headers: { 'retry-after': invalidHeader } });
        return new Response(fx.validZip, { status: 200 });
      },
    });
    await instInvalid.install({ version: fx.version });
    assert.deepEqual(slept, [250], `invalid Retry-After (${invalidHeader}) must fall back to base delay`);
    assert.equal(bodyInvalid.cancelCount, 1, `invalid Retry-After (${invalidHeader}) response body must be cancelled`);
  }

  // 5. Fatal 404 still cancels body and cleans up temp dir
  const body404 = trackedBody([Buffer.from('missing')]);
  const inst404 = makeInstaller(fx, {
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      return new Response(body404.body, { status: 404 });
    },
  });
  await assert.rejects(inst404.install({ version: fx.version }), (err) => err?.code === 'extension-download');
  assert.equal(body404.cancelCount, 1, 'fatal 404 response body must be cancelled');
  assert.deepEqual(await readdir(fx.tempDir), []);
});

test('stalled stream triggers idleTimeoutMs cancel, resumes via Range, aborts promptly, and leaks zero timers', { timeout: 5000 }, async (t) => {
  const fx = await buildValidBundleFixture(t, '4.99.4');
  const splitAt = Math.floor(fx.validZip.length / 2);

  // 1. Stall triggers idleTimeoutMs, cancels reader, resumes via Range and succeeds
  const stalled1 = trackedBody([fx.validZip.subarray(0, splitAt)], { stall: true });
  const seenRanges = [];
  let assetCalls = 0;
  const inst1 = makeInstaller(fx, {
    idleTimeoutMs: 40,
    timeoutMs: 10_000,
    httpFetch: async (url, init = {}) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      seenRanges.push(new Headers(init.headers).get('range'));
      assetCalls += 1;
      if (assetCalls === 1) return new Response(stalled1.body, { status: 200 });
      return new Response(fx.validZip.subarray(splitAt), {
        status: 206,
        headers: { 'content-range': `bytes ${splitAt}-${fx.validZip.length - 1}/${fx.validZip.length}` },
      });
    },
  });
  const t0 = Date.now();
  const res = await inst1.install({ version: fx.version });
  assert.ok(Date.now() - t0 < 2500, 'stalled stream must time out at idleTimeoutMs, not timeoutMs');
  assert.equal(stalled1.cancelCount, 1, 'stalled stream must be cancelled');
  assert.deepEqual(seenRanges, [null, `bytes=${splitAt}-`]);
  assert.equal(res.sha256, fx.validSha);
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 2. Exhausted stall rejects promptly with timeout detail, cancels stream, removes partial zip
  const stalled2 = trackedBody([fx.validZip.subarray(0, splitAt)], { stall: true });
  const inst2 = makeInstaller(fx, {
    attempts: 1,
    idleTimeoutMs: 40,
    timeoutMs: 10_000,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      return new Response(stalled2.body, { status: 200 });
    },
  });
  const t1 = Date.now();
  await assert.rejects(
    inst2.install({ version: fx.version }),
    (err) => err?.code === 'extension-download' && /timeout/i.test(err.message),
  );
  assert.ok(Date.now() - t1 < 2500, 'exhausted stall must reject promptly at idleTimeoutMs');
  assert.equal(stalled2.cancelCount, 1);
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 3. Mid-stream abort cancels immediately without waiting for idleTimeoutMs and leaves zero leaked timers
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const activeTimers = new Set();
  const retryDelayMs = 60_000;
  const backoffArmed = Promise.withResolvers();
  globalThis.setTimeout = (fn, ms, ...args) => {
    const id = realSetTimeout((...cbArgs) => {
      activeTimers.delete(id);
      fn(...cbArgs);
    }, ms, ...args);
    activeTimers.add(id);
    if (ms === retryDelayMs) backoffArmed.resolve(id);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    activeTimers.delete(id);
    return realClearTimeout(id);
  };

  async function cancelAtStage(ready, controller, install) {
    const cancelled = assert.rejects(install, (err) => err?.code === 'extension-install-cancelled');
    try {
      await Promise.race([ready, cancelled.then(() => assert.fail('install ended before reaching the cancellation stage'))]);
    } finally {
      controller.abort();
      await cancelled;
    }
  }

  try {
    const ac1 = new AbortController();
    const stalledRead = Promise.withResolvers();
    // Disable prefetch for this fixture. The stall starts when the downloader asks for the second chunk.
    const stalled3 = trackedBody([fx.validZip.subarray(0, splitAt)], {
      stall: true,
      onStalledRead: stalledRead.resolve,
    });
    const inst3 = makeInstaller(fx, {
      attempts: 2,
      idleTimeoutMs: 30_000,
      timeoutMs: 30_000,
      httpFetch: async (url) => {
        if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
        return new Response(stalled3.body, { status: 200 });
      },
    });
    const t2 = Date.now();
    await cancelAtStage(stalledRead.promise, ac1,
      inst3.install({ version: fx.version, signal: AbortSignal.any([ac1.signal, t.signal]) }));
    assert.ok(Date.now() - t2 < 2500, 'aborting mid-stream must cancel immediately');
    assert.equal(stalled3.cancelCount, 1, 'aborted mid-stream body must be cancelled');
    assert.equal(activeTimers.size, 0, 'aborting mid-stream must leave zero leaked timers');

    // 4. Aborting during default retry backoff leaves zero leaked timers
    const ac2 = new AbortController();
    const inst4 = createRetrievalInstaller({
      env: { DSH_HOME: fx.dshHome },
      desktopDir: fx.targetDir,
      dshHome: fx.dshHome,
      tempDir: fx.tempDir,
      downloadPrefix: 'http://127.0.0.1:1/',
      attempts: 3,
      retryDelaysMs: [retryDelayMs],
      httpFetch: async (url) => {
        if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
        throw new TypeError('network down');
      },
    });
    await cancelAtStage(backoffArmed.promise.then(timer => assert.ok(activeTimers.has(timer))), ac2,
      inst4.install({ version: fx.version, signal: AbortSignal.any([ac2.signal, t.signal]) }));
    assert.equal(activeTimers.size, 0, 'aborting during backoff must clear the pending timer');

    // 5. Aborting while openTargetHandle is in flight (before first chunk read) still cancels response.body
    const ac3 = new AbortController();
    const openRaceBody = trackedBody([fx.validZip], { stall: true });
    const instOpenAbort = makeInstaller(fx, {
      attempts: 1,
      httpFetch: async (url) => {
        if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
        queueMicrotask(() => queueMicrotask(() => ac3.abort()));
        return new Response(openRaceBody.body, { status: 200 });
      },
    });
    await assert.rejects(
      instOpenAbort.install({ version: fx.version, signal: ac3.signal }),
      (err) => err?.code === 'extension-install-cancelled',
    );
    assert.equal(openRaceBody.cancelCount, 1, 'aborting during openTargetHandle must cancel response body');
    assert.deepEqual(await readdir(fx.tempDir), []);
  } finally {
    for (const id of activeTimers) realClearTimeout(id);
    globalThis.setTimeout = realSetTimeout;
    globalThis.clearTimeout = realClearTimeout;
  }
});

test('mid-stream error and size-limit overflow cancel response body cleanly', async (t) => {
  const fx = await buildValidBundleFixture(t, '4.99.5');

  // 1. Streaming oversize exceeding maxZipBytes cancels locked Web ReadableStream body
  const oversizeStream = trackedBody([
    fx.validZip.subarray(0, 40),
    fx.validZip.subarray(40, 120),
    fx.validZip.subarray(120, 200),
  ]);
  const instOversize = makeInstaller(fx, {
    maxZipBytes: 64,
    attempts: 1,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      return new Response(oversizeStream.body, { status: 200 });
    },
  });
  await assert.rejects(instOversize.install({ version: fx.version }), (err) => err?.code === 'extension-download');
  assert.equal(oversizeStream.cancelCount, 1, 'oversize stream must cancel locked reader/body');
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 2. Declared Content-Length exceeding maxZipBytes cancels body immediately
  const declaredOversize = trackedBody([fx.validZip]);
  const instDeclared = makeInstaller(fx, {
    maxZipBytes: 64,
    attempts: 1,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      return new Response(declaredOversize.body, {
        status: 200,
        headers: { 'content-length': String(fx.validZip.length) },
      });
    },
  });
  await assert.rejects(instDeclared.install({ version: fx.version }), (err) => err?.code === 'extension-download');
  assert.equal(declaredOversize.cancelCount, 1, 'declared oversize response body must be cancelled');
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 2b. 206 Content-Range total exceeding maxZipBytes (even without Content-Length) cancels body and rejects
  const rangeTotalOversize = trackedBody([fx.validZip.subarray(20, 40)]);
  let rangeOversizeCalls = 0;
  const instRangeOversize = makeInstaller(fx, {
    maxZipBytes: 64,
    attempts: 2,
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      rangeOversizeCalls += 1;
      if (rangeOversizeCalls === 1) {
        const dropped = trackedBody([fx.validZip.subarray(0, 20)], { errorAfter: true });
        return new Response(dropped.body, { status: 200 });
      }
      return new Response(rangeTotalOversize.body, {
        status: 206,
        headers: { 'content-range': 'bytes 20-39/9999' },
      });
    },
  });
  await assert.rejects(instRangeOversize.install({ version: fx.version }), (err) => err?.code === 'extension-download');
  assert.equal(rangeTotalOversize.cancelCount, 1, '206 Content-Range total overflow must cancel body');
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 3. Mid-stream custom async-iterable error cancels body and retries cleanly
  let errCancelCount = 0;
  let assetCalls = 0;
  const splitAt = 48;
  const instIterErr = makeInstaller(fx, {
    httpFetch: async (url) => {
      if (String(url).endsWith(fx.sumsName)) return new Response(fx.sumsText, { status: 200 });
      assetCalls += 1;
      if (assetCalls === 1) {
        return {
          ok: true,
          status: 200,
          headers: new Headers({ 'content-length': String(fx.validZip.length) }),
          body: {
            async *[Symbol.asyncIterator]() {
              yield fx.validZip.subarray(0, splitAt);
              throw new Error('socket hang up');
            },
            cancel: async () => { errCancelCount += 1; },
          },
        };
      }
      return new Response(fx.validZip.subarray(splitAt), {
        status: 206,
        headers: { 'content-range': `bytes ${splitAt}-${fx.validZip.length - 1}/${fx.validZip.length}` },
      });
    },
  });
  const resRecovered = await instIterErr.install({ version: fx.version });
  assert.equal(errCancelCount, 1, 'mid-stream error must cancel response body before retry');
  assert.equal(resRecovered.sha256, fx.validSha);
  assert.deepEqual(await readdir(fx.tempDir), []);

  // 4. Direct standalone call to exported downloadAssetToFile works with omitted optional net params
  const standaloneDest = join(fx.root, 'standalone.zip');
  const standaloneSize = await downloadAssetToFile({
    url: 'http://127.0.0.1:1/asset.zip',
    destPath: standaloneDest,
    limit: fx.validZip.length + 1024,
    httpFetch: async () => new Response(fx.validZip, { status: 200 }),
  });
  assert.equal(standaloneSize, fx.validZip.length);
  assert.deepEqual(await readFile(standaloneDest), fx.validZip);
});
