import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadResumable, findWheel } from '../lib/uv-bootstrap.js';

/* Deterministic behavioral tests for weak-network resilience in lib/uv-bootstrap.js:
   uses local HTTP servers and transport seams with millisecond timeouts/delays so every path runs fast and fails on regression. */

const sha256Hex = buf => createHash('sha256').update(buf).digest('hex');
const exists = file => stat(file).then(() => true, () => false);

async function makeTempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'uv-resilience-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return dir;
}

async function startServer(t, handler) {
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections?.(); server.close(resolve); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('findWheel retries 503/429 (honoring Retry-After), cancels non-ok bodies, and times out stalled responses', async t => {
  const wheelName = 'uv-0.13.1-py3-none-win_amd64.whl';
  const expectedSha = 'a'.repeat(64);
  const html = `<a href="https://files.test/${wheelName}#sha256=${expectedSha}">${wheelName}</a>`;
  const sleeps = [];
  let calls = 0, cancelled = 0;

  const trackCancel = (res) => {
    const origCancel = res.body?.cancel?.bind(res.body);
    if (res.body) res.body.cancel = async () => { cancelled += 1; return origCancel?.(); };
    return res;
  };

  const retryFetch = async () => {
    calls += 1;
    if (calls === 1) return trackCancel(new Response('busy', { status: 503 }));
    if (calls === 2) return trackCancel(new Response('rate limited', { status: 429, headers: { 'retry-after': '0.02' } }));
    if (calls === 3) throw new TypeError('fetch failed');
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
  };

  const wheel = await findWheel('https://index.test/simple/uv/', '0.13.1', 'win_amd64', {
    httpFetch: retryFetch,
    attempts: 4,
    retryDelaysMs: [2, 2, 2],
    maxRetryAfterMs: 100,
    sleep: async (ms) => { sleeps.push(ms); },
  });
  assert.equal(wheel.url, `https://files.test/${wheelName}`);
  assert.equal(wheel.sha256, expectedSha);
  assert.equal(calls, 4);
  assert.equal(cancelled, 2, 'non-ok bodies were cancelled before retry');
  assert.deepEqual(sleeps, [2, 20, 2], 'Retry-After of 0.02s overrides base delay of 2ms');

  // Stalled index response (flushed headers + stalled body) on attempt 1 times out, then succeeds on attempt 2 against a real local HTTP server.
  let serverCalls = 0;
  const base = await startServer(t, (_req, res) => {
    serverCalls += 1;
    if (serverCalls === 1) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.flushHeaders();
      return; // Stall body after flushing headers.
    }
    res.writeHead(200, { 'content-type': 'text/html' }).end(html);
  });
  const recovered = await findWheel(`${base}/simple/uv/`, '0.13.1', 'win_amd64', {
    attempts: 2,
    timeoutMs: 350,
    retryDelaysMs: [1],
  });
  assert.equal(recovered.sha256, expectedSha);
  assert.equal(serverCalls, 2);

  // Even when a transport returns a stalled ReadableStream that ignores fetch signal, readStreamChunks cancels the reader cleanly.
  let streamCalls = 0, streamCancelled = 0;
  const streamRecovered = await findWheel('https://index.test/simple/uv/', '0.13.1', 'win_amd64', {
    attempts: 2,
    timeoutMs: 40,
    retryDelaysMs: [1],
    httpFetch: async () => {
      streamCalls += 1;
      if (streamCalls === 1) {
        const stalled = new ReadableStream({
          pull() { /* never enqueues or closes */ },
          cancel() { streamCancelled += 1; },
        });
        return new Response(stalled, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });
  assert.equal(streamRecovered.sha256, expectedSha);
  assert.equal(streamCalls, 2);
  assert.equal(streamCancelled, 1);

  // Non-retryable 404 and caller abort fail fast without retrying.
  let fourOhFourCalls = 0;
  await assert.rejects(
    findWheel('https://index.test/simple/uv/', '0.13.1', 'win_amd64', {
      httpFetch: async () => { fourOhFourCalls += 1; return trackCancel(new Response('nope', { status: 404 })); },
      attempts: 4,
      sleep: async () => { throw new Error('must not sleep on 404'); },
    }),
    err => err.code === 'network',
  );
  assert.equal(fourOhFourCalls, 1);

  const ac = new AbortController();
  ac.abort(new Error('caller-stop'));
  let abortedCalls = 0;
  await assert.rejects(
    findWheel('https://index.test/simple/uv/', '0.13.1', 'win_amd64', {
      httpFetch: async () => { abortedCalls += 1; return new Response(html, { status: 200 }); },
      signal: ac.signal,
    }),
    /caller-stop/,
  );
  assert.equal(abortedCalls, 0);
});

test('downloadResumable recovers from mid-stream disconnect via Range 206 + If-Range and restarts cleanly on 200', async t => {
  const dir = await makeTempDir(t);
  const payload = Buffer.alloc(64_000, 0x5a);
  payload.write('uv-wheel-payload-header', 0);
  const sha256 = sha256Hex(payload);
  const cut = 20_000;
  const seenRequests = [];

  let markPrefixWritten;
  const prefixWritten = new Promise(resolve => { markPrefixWritten = resolve; });
  t.after(() => markPrefixWritten());

  const base = await startServer(t, (req, res) => {
    seenRequests.push({ range: req.headers.range || null, ifRange: req.headers['if-range'] || null });
    if (seenRequests.length === 1) {
      res.writeHead(200, { 'content-length': payload.length, etag: '"uv-v1"' });
      res.flushHeaders();
      res.write(payload.subarray(0, cut), () => {
        prefixWritten.then(() => { if (!res.destroyed) res.destroy(); });
      });
      return;
    }
    assert.equal(req.headers.range, `bytes=${cut}-`);
    assert.equal(req.headers['if-range'], '"uv-v1"');
    res.writeHead(206, {
      'content-length': payload.length - cut,
      'content-range': `bytes ${cut}-${payload.length - 1}/${payload.length}`,
      etag: '"uv-v1"',
    });
    res.end(payload.subarray(cut));
  });

  const part = join(dir, 'uv.whl.part');
  const progress = [];
  const res = await downloadResumable(`${base}/uv.whl`, part, {
    sha256,
    attempts: 3,
    retryDelaysMs: [2],
    onProgress: p => {
      progress.push(p);
      if (p.done >= cut) markPrefixWritten();
    },
  });
  assert.equal(res.bytes, payload.length);
  assert.equal(res.resumedFrom, cut);
  assert.deepEqual(await readFile(part), payload);
  assert.equal(seenRequests.length, 2);
  assert.ok(progress.length >= 2);
  assert.equal(progress.at(-1).done, payload.length);
  assert.equal(progress.at(-1).total, payload.length);
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i].done >= progress[i - 1].done);

  // If server responds 200 (e.g. If-Range mismatch for a rotated asset), existing partial is truncated cleanly ('w').
  const newPayload = Buffer.alloc(16_000, 0x7b);
  const part2 = join(dir, 'rotated.whl.part');
  let reqs2 = 0;
  let markRotatedPrefixWritten;
  const rotatedPrefixWritten = new Promise(resolve => { markRotatedPrefixWritten = resolve; });
  t.after(() => markRotatedPrefixWritten());
  const base2 = await startServer(t, (req, res) => {
    reqs2 += 1;
    if (reqs2 === 1) {
      res.writeHead(200, { 'content-length': payload.length, etag: '"v1"' });
      res.flushHeaders();
      res.write(payload.subarray(0, 4000), () => {
        rotatedPrefixWritten.then(() => { if (!res.destroyed) res.destroy(); });
      });
      return;
    }
    assert.equal(req.headers['if-range'], '"v1"');
    res.writeHead(200, { 'content-length': newPayload.length, etag: '"v2"' });
    res.end(newPayload);
  });
  const res2 = await downloadResumable(`${base2}/uv.whl`, part2, {
    sha256: sha256Hex(newPayload),
    attempts: 2,
    retryDelaysMs: [2],
    onProgress: p => { if (p.done >= 4000) markRotatedPrefixWritten(); },
  });
  assert.equal(res2.bytes, newPayload.length);
  assert.equal(res2.resumedFrom, 0);
  assert.deepEqual(await readFile(part2), newPayload);
});

test('downloadResumable rejects misaligned/malformed 206 Content-Range without corrupting output and recovers from byte 0', async t => {
  const dir = await makeTempDir(t);
  const payload = Buffer.from('good-wheel-content-0123456789abcdef'.repeat(200));
  const sha256 = sha256Hex(payload);
  const part = join(dir, 'bad206.whl.part');
  await writeFile(part, payload.subarray(0, 500));

  let calls = 0, cancelled = 0;
  const corruptTransport = async (_url, { headers = {} } = {}) => {
    calls += 1;
    if (calls === 1) {
      assert.equal(headers.range, 'bytes=500-');
      const res = new Response(Buffer.from('CORRUPT'), {
        status: 206,
        headers: { 'content-length': '7', 'content-range': `bytes 0-6/${payload.length}` },
      });
      const origCancel = res.body.cancel.bind(res.body);
      res.body.cancel = async () => { cancelled += 1; return origCancel(); };
      return res;
    }
    assert.equal(headers.range, undefined, 'bad partial was removed so retry starts from byte 0');
    return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
  };

  const got = await downloadResumable('https://files.test/uv.whl', part, {
    sha256,
    httpFetch: corruptTransport,
    attempts: 2,
    retryDelaysMs: [1],
  });
  assert.equal(cancelled, 1);
  assert.equal(got.bytes, payload.length);
  assert.equal(got.resumedFrom, 0);
  assert.deepEqual(await readFile(part), payload);

  // With attempts=1, misaligned 206 deletes the bad partial and rejects with network error.
  await writeFile(part, payload.subarray(0, 500));
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', part, {
      sha256,
      attempts: 1,
      httpFetch: async () => new Response('CORRUPT', {
        status: 206,
        headers: { 'content-length': '7', 'content-range': 'bytes malformed' },
      }),
    }),
    err => err.code === 'network',
  );
  assert.equal(await exists(part), false);
});

test('downloadResumable times out stalled body stream via idleTimeoutMs and resumes on retry or fails with network', async t => {
  const dir = await makeTempDir(t);
  const payload = Buffer.alloc(32_000, 0x33);
  const sha256 = sha256Hex(payload);
  const firstChunk = 8_000;
  let calls = 0;

  const base = await startServer(t, (req, res) => {
    calls += 1;
    if (calls === 1) {
      res.writeHead(200, { 'content-length': payload.length });
      res.write(payload.subarray(0, firstChunk));
      return; // Stall before sending the rest.
    }
    assert.equal(req.headers.range, `bytes=${firstChunk}-`);
    res.writeHead(206, {
      'content-length': payload.length - firstChunk,
      'content-range': `bytes ${firstChunk}-${payload.length - 1}/${payload.length}`,
    });
    res.end(payload.subarray(firstChunk));
  });

  const part = join(dir, 'stalled.whl.part');
  const recovered = await downloadResumable(`${base}/uv.whl`, part, {
    sha256,
    attempts: 2,
    idleTimeoutMs: 250,
    retryDelaysMs: [1],
  });
  assert.equal(recovered.bytes, payload.length);
  assert.equal(recovered.resumedFrom, firstChunk);
  assert.deepEqual(await readFile(part), payload);

  // Exhausted attempts on a stalled stream fail with InstallError('network').
  const stallAlways = await startServer(t, (_req, res) => {
    res.writeHead(200, { 'content-length': payload.length });
    res.write(payload.subarray(0, 1000));
  });
  const part2 = join(dir, 'stalled-fail.whl.part');
  await assert.rejects(
    downloadResumable(`${stallAlways}/uv.whl`, part2, {
      sha256,
      attempts: 1,
      idleTimeoutMs: 250,
    }),
    err => err.code === 'network',
  );
  assert.equal((await stat(part2)).size, 1000, 'partial bytes remain for outer resume');
});

test('downloadResumable bounds header timeout without aborting healthy slow streams and retries 503/429 with Retry-After', async t => {
  const dir = await makeTempDir(t);
  const payload = Buffer.alloc(16_000, 0x42);
  const sha256 = sha256Hex(payload);

  // (a) Healthy streaming download taking longer than timeoutMs (4 chunks x 90ms = ~360ms > 220ms) succeeds when each gap < idleTimeoutMs.
  const slowHealthy = await startServer(t, (_req, res) => {
    res.writeHead(200, { 'content-length': payload.length });
    res.flushHeaders();
    const step = payload.length / 4;
    let idx = 0;
    const sendNext = () => {
      if (idx >= 4) { res.end(); return; }
      res.write(payload.subarray(idx * step, (idx + 1) * step));
      idx += 1;
      setTimeout(sendNext, 90);
    };
    setTimeout(sendNext, 90);
  });
  const slowPart = join(dir, 'slow-healthy.whl.part');
  const slowDone = await downloadResumable(`${slowHealthy}/uv.whl`, slowPart, {
    sha256,
    attempts: 1,
    timeoutMs: 220,
    idleTimeoutMs: 600,
  });
  assert.equal(slowDone.bytes, payload.length);
  assert.deepEqual(await readFile(slowPart), payload);

  // (b) Server hanging before sending headers times out at timeoutMs and recovers on retry.
  let headerCalls = 0;
  const stalledHeaders = await startServer(t, (_req, res) => {
    headerCalls += 1;
    if (headerCalls === 1) return; // Never send headers.
    res.writeHead(200, { 'content-length': payload.length }).end(payload);
  });
  const headerPart = join(dir, 'header-timeout.whl.part');
  const headerDone = await downloadResumable(`${stalledHeaders}/uv.whl`, headerPart, {
    sha256,
    attempts: 2,
    timeoutMs: 250,
    retryDelaysMs: [1],
  });
  assert.equal(headerDone.bytes, payload.length);
  assert.equal(headerCalls, 2);

  // (c) Retries 503/429 honoring Retry-After and cancels non-ok response bodies; 206 without Content-Range & Content-Length uses total=0.
  const sleeps = [], seenTotals = [];
  let retryCalls = 0, cancelled = 0;
  const trackCancel = (res) => {
    const origCancel = res.body?.cancel?.bind(res.body);
    if (res.body) res.body.cancel = async () => { cancelled += 1; return origCancel?.(); };
    return res;
  };
  const retryPart = join(dir, 'retry-after.whl.part');
  await writeFile(retryPart, payload.subarray(0, 4000));
  const retryDone = await downloadResumable('https://files.test/uv.whl', retryPart, {
    sha256,
    attempts: 3,
    retryDelaysMs: [2, 2],
    maxRetryAfterMs: 100,
    sleep: async (ms) => { sleeps.push(ms); },
    onProgress: ({ done, total }) => seenTotals.push({ done, total }),
    httpFetch: async () => {
      retryCalls += 1;
      if (retryCalls === 1) return trackCancel(new Response('busy', { status: 503 }));
      if (retryCalls === 2) return trackCancel(new Response('slow down', { status: 429, headers: { 'retry-after': '0.02' } }));
      return new Response(payload.subarray(4000), { status: 206 });
    },
  });
  assert.equal(retryDone.bytes, payload.length);
  assert.equal(retryDone.resumedFrom, 4000);
  assert.equal(cancelled, 2);
  assert.deepEqual(sleeps, [2, 20]);
  assert.deepEqual(seenTotals, [{ done: payload.length, total: 0 }]);
});

test('downloadResumable recovers from mismatched 416 by deleting stale partial file and downloading cleanly from 0', async t => {
  const dir = await makeTempDir(t);
  const payload = Buffer.from('fresh-uv-wheel-bytes-1234567890'.repeat(100));
  const sha256 = sha256Hex(payload);
  const part = join(dir, 'stale416.whl.part');
  await writeFile(part, Buffer.alloc(payload.length + 512, 0xee));

  const seenRanges = [];
  const base = await startServer(t, (req, res) => {
    seenRanges.push(req.headers.range || null);
    if (req.headers.range) {
      res.writeHead(416, { 'content-range': `bytes */${payload.length}` }).end();
      return;
    }
    res.writeHead(200, { 'content-length': payload.length }).end(payload);
  });

  // Even with default attempts=1, a mismatched 416 (total !== have) cleans the stale file and recovers from byte 0.
  const got = await downloadResumable(`${base}/uv.whl`, part, { sha256 });
  assert.equal(got.bytes, payload.length);
  assert.equal(got.resumedFrom, 0);
  assert.deepEqual(await readFile(part), payload);
  assert.deepEqual(seenRanges, [`bytes=${payload.length + 512}-`, null]);

  // Missing Content-Range on 416 without checksum also deletes stale file and re-downloads from 0.
  const partNoCheck = join(dir, 'nocheck416.whl.part');
  await writeFile(partNoCheck, Buffer.from('stale'));
  let calls = 0;
  const gotNoCheck = await downloadResumable('https://files.test/uv.whl', partNoCheck, {
    httpFetch: async (_url, { headers = {} } = {}) => {
      calls += 1;
      if (calls === 1) {
        assert.equal(headers.range, 'bytes=5-');
        return new Response(null, { status: 416 });
      }
      assert.equal(headers.range, undefined);
      return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
    },
  });
  assert.equal(gotNoCheck.bytes, payload.length);
  assert.deepEqual(await readFile(partNoCheck), payload);
});

test('downloadResumable fails fast without retrying on caller AbortSignal, ENOSPC, and maxBytes overflow', async t => {
  const dir = await makeTempDir(t);
  const payload = Buffer.alloc(4096, 0x11);

  // 1. Mid-stream caller AbortSignal does not retry.
  const ac = new AbortController();
  let abortCalls = 0;
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', join(dir, 'abort.part'), {
      signal: ac.signal,
      attempts: 4,
      sleep: async () => { throw new Error('must not retry on caller abort'); },
      httpFetch: async () => {
        abortCalls += 1;
        let pulled = 0;
        const abortStream = new ReadableStream({
          pull(controller) {
            if (pulled++ === 0) {
              controller.enqueue(new Uint8Array(payload.subarray(0, 512)));
              return;
            }
            ac.abort(new Error('user-cancel'));
          },
        });
        return new Response(abortStream, { status: 200, headers: { 'content-length': String(payload.length) } });
      },
    }),
    /user-cancel/,
  );
  assert.equal(abortCalls, 1);

  // 2. ENOSPC fails fast as no-space without retrying.
  let enospcCalls = 0;
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', join(dir, 'nospace.part'), {
      attempts: 4,
      sleep: async () => { throw new Error('must not retry on ENOSPC'); },
      httpFetch: async () => {
        enospcCalls += 1;
        const stream = new ReadableStream({
          pull(controller) { controller.error(Object.assign(new Error('disk full'), { code: 'ENOSPC' })); },
        });
        return new Response(stream, { status: 200, headers: { 'content-length': '1024' } });
      },
    }),
    err => err.code === 'no-space',
  );
  assert.equal(enospcCalls, 1);

  // 3. maxBytes overflow mid-stream closes handle, deletes file, cancels stream, and throws checksum without retrying.
  let maxBytesCalls = 0, cancelled = 0;
  const overPart = join(dir, 'over.part');
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', overPart, {
      maxBytes: 1000,
      attempts: 4,
      sleep: async () => { throw new Error('must not retry on maxBytes'); },
      httpFetch: async () => {
        maxBytesCalls += 1;
        const stream = new ReadableStream({
          pull(controller) { controller.enqueue(new Uint8Array(1500)); },
          cancel() { cancelled += 1; },
        });
        return new Response(stream, { status: 200, headers: { 'content-length': '500' } });
      },
    }),
    err => err.code === 'checksum',
  );
  assert.equal(maxBytesCalls, 1);
  assert.equal(cancelled, 1);
  assert.equal(await exists(overPart), false);

  // 4. Caller abort during backoff sleep rejects immediately with signal.reason without waiting out the delay.
  const sleepAbort = new AbortController();
  let sleepFetchCalls = 0;
  const t0 = Date.now();
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', join(dir, 'sleep-abort.part'), {
      signal: sleepAbort.signal,
      attempts: 3,
      retryDelaysMs: [10_000],
      httpFetch: async () => {
        sleepFetchCalls += 1;
        setTimeout(() => sleepAbort.abort(new Error('sleep-cancelled')), 15);
        return new Response('busy', { status: 503 });
      },
    }),
    /sleep-cancelled/,
  );
  assert.equal(sleepFetchCalls, 1);
  assert.ok(Date.now() - t0 < 2000, 'aborted sleep immediately without waiting 10s');

  // 5. 206 Content-Range declared total > maxBytes cancels body, deletes partial file, and fails fast as checksum.
  const rangeOverPart = join(dir, 'range-over.part');
  await writeFile(rangeOverPart, Buffer.alloc(100, 0xaa));
  let rangeOverCancelled = 0, rangeOverCalls = 0;
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', rangeOverPart, {
      maxBytes: 500,
      attempts: 3,
      httpFetch: async () => {
        rangeOverCalls += 1;
        const res = new Response(Buffer.alloc(100), {
          status: 206,
          headers: { 'content-length': '100', 'content-range': 'bytes 100-199/600' },
        });
        const origCancel = res.body.cancel.bind(res.body);
        res.body.cancel = async () => { rangeOverCancelled += 1; return origCancel(); };
        return res;
      },
    }),
    err => err.code === 'checksum',
  );
  assert.equal(rangeOverCalls, 1);
  assert.equal(rangeOverCancelled, 1);
  assert.equal(await exists(rangeOverPart), false);

  // 6. Raw filesystem error from open() (e.g. target path is an existing directory -> EISDIR) fails fast without retrying.
  const dirAsFile = join(dir, 'already-a-dir');
  await mkdir(dirAsFile);
  let fsErrCalls = 0;
  await assert.rejects(
    downloadResumable('https://files.test/uv.whl', dirAsFile, {
      attempts: 4,
      sleep: async () => { throw new Error('must not retry on raw fs error'); },
      httpFetch: async () => {
        fsErrCalls += 1;
        return new Response(payload, { status: 200, headers: { 'content-length': String(payload.length) } });
      },
    }),
    err => err.code === 'EISDIR',
  );
  assert.equal(fsErrCalls, 1);
});
