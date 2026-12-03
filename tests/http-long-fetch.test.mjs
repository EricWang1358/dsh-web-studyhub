import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { longFetch } from '../lib/http.js';

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    }),
  };
}

function trackSignalListeners(signal) {
  let added = 0;
  let removed = 0;
  const origAdd = signal.addEventListener.bind(signal);
  const origRemove = signal.removeEventListener.bind(signal);
  signal.addEventListener = (type, listener, options) => {
    added += 1;
    return origAdd(type, listener, options);
  };
  signal.removeEventListener = (type, listener, options) => {
    removed += 1;
    return origRemove(type, listener, options);
  };
  return () => ({ added, removed });
}

test('longFetch normalizes Headers, tuple arrays, plain objects, undefined values, and Content-Length casing', async (t) => {
  const observed = [];
  const local = await startServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const contentLengthNames = [];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      if (req.rawHeaders[i].toLowerCase() === 'content-length') {
        contentLengthNames.push(req.rawHeaders[i]);
      }
    }
    observed.push({
      headers: req.headers,
      contentLengthNames,
      body: Buffer.concat(chunks).toString('utf8'),
    });
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
  });
  t.after(local.close);

  const callerHeaders = new Headers([
    ['X-Multi', 'one'],
    ['x-multi', 'two'],
    ['X-Caller', 'kept'],
  ]);
  await longFetch(`${local.url}/headers-instance`, {
    method: 'POST',
    headers: callerHeaders,
    body: 'hello',
  });
  assert.equal(callerHeaders.has('content-length'), false, 'caller Headers instance must not be mutated');
  assert.equal(observed[0].headers['x-multi'], 'one, two');
  assert.equal(observed[0].headers['x-caller'], 'kept');
  assert.equal(observed[0].headers['content-length'], '5');
  assert.equal(observed[0].contentLengthNames.length, 1);

  await longFetch(`${local.url}/headers-tuples`, {
    method: 'POST',
    headers: [
      ['X-Tuple', 'alpha'],
      ['x-tuple', 'beta'],
      ['Content-Length', '999'],
    ],
    body: 'hello',
  });
  assert.equal(observed[1].headers['x-tuple'], 'alpha, beta');
  assert.equal(observed[1].headers['content-length'], '5');
  assert.equal(observed[1].contentLengthNames.length, 1);

  await longFetch(`${local.url}/headers-object`, {
    method: 'POST',
    headers: {
      'X-Keep': 'yes',
      'X-Omit': undefined,
      'Content-Length': '999',
      'x-case': 'a',
      'X-Case': 'b',
    },
    body: 'hello',
  });
  assert.equal(observed[2].headers['x-keep'], 'yes');
  assert.equal(Object.hasOwn(observed[2].headers, 'x-omit'), false);
  assert.equal(observed[2].headers['x-case'], 'a, b');
  assert.equal(observed[2].headers['content-length'], '5');
  assert.equal(observed[2].contentLengthNames.length, 1);
});

test('longFetch sends binary and Fetch BodyInit payloads losslessly without stringifying', async (t) => {
  const received = [];
  const local = await startServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    received.push({
      url: req.url,
      contentType: req.headers['content-type'] ?? null,
      contentLength: req.headers['content-length'] ?? null,
      bytes: [...body],
    });
    res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(body);
  });
  t.after(local.close);

  const backing = new Uint8Array([0x01, 0x02, 0xff, 0x00, 0x80, 0x09]);
  const subarray = backing.subarray(2, 5);
  const subRes = await longFetch(`${local.url}/u8-sub`, { method: 'POST', body: subarray });
  assert.deepEqual([...new Uint8Array(await subRes.arrayBuffer())], [0xff, 0x00, 0x80]);

  const ab = new Uint8Array([0x00, 0x7f, 0x80, 0xff]).buffer;
  await longFetch(`${local.url}/ab`, { method: 'POST', body: ab });

  const dvBacking = new Uint8Array([10, 20, 30, 40, 50]);
  await longFetch(`${local.url}/dv`, { method: 'POST', body: new DataView(dvBacking.buffer, 1, 3) });

  const buf = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
  await longFetch(`${local.url}/buf`, { method: 'POST', body: buf });

  const params = new URLSearchParams({ q: 'a b', k: '1&2' });
  await longFetch(`${local.url}/usp-default`, { method: 'POST', body: params });
  await longFetch(`${local.url}/usp-explicit`, {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: params,
  });

  const blob = new Blob([new Uint8Array([9, 8, 0, 7])], { type: 'application/x-custom-bin' });
  await longFetch(`${local.url}/blob-default`, { method: 'POST', body: blob });
  await longFetch(`${local.url}/blob-explicit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: blob,
  });

  await longFetch(`${local.url}/empty-string`, { method: 'POST', body: '' });

  assert.deepEqual(received[0].bytes, [0xff, 0x00, 0x80]);
  assert.deepEqual(received[1].bytes, [0x00, 0x7f, 0x80, 0xff]);
  assert.deepEqual(received[2].bytes, [20, 30, 40]);
  assert.deepEqual(received[3].bytes, [0xde, 0xad, 0xbe, 0xef]);
  assert.deepEqual(received[4].bytes, [...Buffer.from(params.toString(), 'utf8')]);
  assert.equal(received[4].contentType, 'application/x-www-form-urlencoded;charset=UTF-8');
  assert.equal(received[5].contentType, 'text/plain');
  assert.deepEqual(received[6].bytes, [9, 8, 0, 7]);
  assert.equal(received[6].contentType, 'application/x-custom-bin');
  assert.equal(received[7].contentType, 'application/octet-stream');
  assert.deepEqual(received[8].bytes, []);
  assert.equal(received[8].contentLength, '0');
});

test('longFetch supports URL and Request inputs with Fetch init override semantics', async (t) => {
  const requests = [];
  const local = await startServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: [...Buffer.concat(chunks)],
    });
    res.writeHead(200).end('ok');
  });
  t.after(local.close);

  const urlObj = new URL(`${local.url}/via-url?x=1`);
  const urlRes = await longFetch(urlObj);
  assert.equal(await urlRes.text(), 'ok');
  assert.deepEqual([requests[0].method, requests[0].url], ['GET', '/via-url?x=1']);

  const reqInput = new Request(`${local.url}/via-request`, {
    method: 'POST',
    headers: { 'x-from-request': 'yes', 'content-type': 'application/octet-stream' },
    body: new Uint8Array([1, 2, 3, 4]),
  });
  await longFetch(reqInput);
  assert.equal(requests[1].method, 'POST');
  assert.equal(requests[1].url, '/via-request');
  assert.equal(requests[1].headers['x-from-request'], 'yes');
  assert.deepEqual(requests[1].body, [1, 2, 3, 4]);

  const overrideReq = new Request(`${local.url}/override`, {
    method: 'POST',
    headers: { 'x-from-request': 'should-not-appear' },
    body: 'original-body',
  });
  await longFetch(overrideReq, {
    method: 'PUT',
    headers: { 'x-from-init': 'winner' },
    body: 'override-body',
  });
  assert.equal(requests[2].method, 'PUT');
  assert.equal(requests[2].headers['x-from-init'], 'winner');
  assert.equal(Object.hasOwn(requests[2].headers, 'x-from-request'), false);
  assert.deepEqual(requests[2].body, [...Buffer.from('override-body', 'utf8')]);

  const clearedBodyReq = new Request(`${local.url}/clear-body`, {
    method: 'POST',
    body: 'should-be-cleared',
  });
  await longFetch(clearedBodyReq, { body: null });
  assert.deepEqual(requests[3].body, []);
  assert.equal(requests[3].headers['content-length'], '0');
});

test('longFetch handles AbortSignal with undefined reason, mid-flight aborts, and balanced listener cleanup', async (t) => {
  let hitCount = 0;
  let onRequestArrived;
  const local = await startServer((req, res) => {
    hitCount += 1;
    if (req.url === '/hold') {
      onRequestArrived?.();
      return;
    }
    res.writeHead(200).end('done');
  });
  t.after(local.close);

  // 1. Pre-aborted signal with reason === undefined must reject with AbortError, not undefined
  let customAdds = 0;
  const undefinedReasonSignal = {
    aborted: true,
    reason: undefined,
    addEventListener() { customAdds += 1; },
    removeEventListener() {},
  };
  await assert.rejects(
    longFetch(`${local.url}/ok`, { signal: undefinedReasonSignal }),
    (error) => error instanceof DOMException && error.name === 'AbortError',
  );
  assert.equal(customAdds, 0);

  // 2. Normal completion removes abort listener
  const normalCtrl = new AbortController();
  const normalCounts = trackSignalListeners(normalCtrl.signal);
  assert.equal(await (await longFetch(`${local.url}/ok`, { signal: normalCtrl.signal })).text(), 'done');
  assert.deepEqual(normalCounts(), { added: 1, removed: 1 });

  // 3. Mid-flight abort removes abort listener and rejects with AbortError
  const midCtrl = new AbortController();
  const midCounts = trackSignalListeners(midCtrl.signal);
  const arrived = new Promise((resolve) => { onRequestArrived = resolve; });
  const midPending = longFetch(`${local.url}/hold`, { signal: midCtrl.signal });
  await arrived;
  midCtrl.abort();
  await assert.rejects(midPending, (error) => error instanceof DOMException && error.name === 'AbortError');
  assert.deepEqual(midCounts(), { added: 1, removed: 1 });

  // 4. Error path removes abort listener
  const errCtrl = new AbortController();
  const errCounts = trackSignalListeners(errCtrl.signal);
  await assert.rejects(longFetch('http://127.0.0.1:9/unreachable', { signal: errCtrl.signal }), (error) => error instanceof TypeError);
  assert.deepEqual(errCounts(), { added: 1, removed: 1 });

  // 5. Abort while async Blob body read is pending cancels before opening an HTTP request
  const hitsBefore = hitCount;
  const slowBlob = new Blob(['abc']);
  slowBlob.arrayBuffer = () => new Promise(() => {});
  const blobCtrl = new AbortController();
  const blobCounts = trackSignalListeners(blobCtrl.signal);
  const blobPending = longFetch(`${local.url}/never-reached`, { method: 'POST', body: slowBlob, signal: blobCtrl.signal });
  blobCtrl.abort(new Error('cancelled during body read'));
  await assert.rejects(blobPending, /cancelled during body read/);
  assert.equal(hitCount, hitsBefore);
  assert.deepEqual(blobCounts(), { added: 1, removed: 1 });
});

test('longFetch constructs valid Response for 204, 205, 304 and preserves multi-value response headers', async (t) => {
  const local = await startServer((req, res) => {
    if (req.url === '/204') {
      res.writeHead(204, { 'x-empty': 'yes' }).end();
      return;
    }
    if (req.url === '/205') {
      res.writeHead(205).end();
      return;
    }
    if (req.url === '/304') {
      res.writeHead(304).end();
      return;
    }
    res.setHeader('set-cookie', ['a=1; Path=/', 'b=2; Path=/']);
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
  });
  t.after(local.close);

  for (const [path, expectedStatus, expectedOk] of [['/204', 204, true], ['/205', 205, true], ['/304', 304, false]]) {
    const res = await longFetch(`${local.url}${path}`);
    assert.ok(res instanceof Response);
    assert.equal(res.status, expectedStatus);
    assert.equal(res.ok, expectedOk);
    assert.equal(await res.text(), '');
  }

  const multi = await longFetch(`${local.url}/cookies`);
  assert.ok(multi instanceof Response);
  assert.deepEqual(multi.headers.getSetCookie(), ['a=1; Path=/', 'b=2; Path=/']);
});

test('longFetch supports FormData and ReadableStream bodies losslessly', async (t) => {
  const seen = [];
  const local = await startServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    seen.push({
      contentType: req.headers['content-type'] ?? null,
      contentLength: req.headers['content-length'] ?? null,
      body,
    });
    res.writeHead(200).end('ok');
  });
  t.after(local.close);

  const form = new FormData();
  form.append('field', 'hello');
  form.append('bin', new Blob([new Uint8Array([0x00, 0xff, 0x10])], { type: 'application/octet-stream' }), 'data.bin');
  const formRes = await longFetch(`${local.url}/form`, { method: 'POST', body: form });
  assert.equal(formRes.status, 200);
  assert.match(seen[0].contentType, /^multipart\/form-data; boundary=/);
  const parsed = await new Response(seen[0].body, {
    headers: { 'content-type': seen[0].contentType },
  }).formData();
  assert.equal(parsed.get('field'), 'hello');
  const uploaded = parsed.get('bin');
  assert.ok(uploaded instanceof File);
  assert.equal(uploaded.name, 'data.bin');
  assert.deepEqual([...new Uint8Array(await uploaded.arrayBuffer())], [0x00, 0xff, 0x10]);

  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2]));
      controller.enqueue(new Uint8Array([0, 255, 42]));
      controller.close();
    },
  });
  const streamRes = await longFetch(`${local.url}/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: stream,
  });
  assert.equal(streamRes.status, 200);
  assert.deepEqual([...seen[1].body], [1, 2, 0, 255, 42]);
  assert.equal(seen[1].contentLength, '5');
});

test('longFetch enforces timeoutMs during stalled async body reads and deletes stale Content-Length when body is null', async (t) => {
  let serverHits = 0;
  const local = await startServer(async (req, res) => {
    serverHits += 1;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      bytes: chunks.reduce((sum, c) => sum + c.length, 0),
      contentLength: req.headers['content-length'] ?? null,
    }));
  });
  t.after(local.close);

  const stalledStream = new ReadableStream({
    start() {},
  });
  const hitsBeforeTimeout = serverHits;
  await assert.rejects(
    longFetch(`${local.url}/stalled-stream`, { method: 'POST', body: stalledStream, timeoutMs: 60 }),
    (error) => error instanceof TypeError && error.cause?.code === 'LONGFETCH_TIMEOUT' && error.cause?.timeoutMs === 60,
  );
  assert.equal(serverHits, hitsBeforeTimeout);

  const staleClRes = await longFetch(`${local.url}/stale-cl`, {
    method: 'POST',
    headers: { 'Content-Length': '999' },
    body: null,
    timeoutMs: 500,
  });
  assert.deepEqual(await staleClRes.json(), { bytes: 0, contentLength: '0' });
});

test('longFetch rejects GET/HEAD with body and supports Request init.signal: null, used-body error, HEAD Content-Length, premature close, and mid-response abort', async (t) => {
  let closeWaitResolve;
  let headChunkResolve;
  const local = await startServer((req, res) => {
    if (req.url === '/head') {
      res.writeHead(200, { 'content-length': '100' }).end();
      return;
    }
    if (req.url === '/drop') {
      res.writeHead(200, { 'content-length': '100' });
      res.write('partial');
      res.socket.destroy();
      return;
    }
    if (req.url === '/mid-response-abort') {
      res.on('close', () => closeWaitResolve?.());
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.write('first-chunk');
      headChunkResolve?.();
      return;
    }
    res.writeHead(200).end('ok');
  });
  t.after(local.close);

  await assert.rejects(
    longFetch(`${local.url}/ok`, { method: 'GET', body: 'abc' }),
    (error) => error instanceof TypeError && /GET\/HEAD/.test(error.message),
  );
  await assert.rejects(
    longFetch(`${local.url}/ok`, { method: 'HEAD', body: '' }),
    (error) => error instanceof TypeError && /GET\/HEAD/.test(error.message),
  );
  const postReq = new Request(`${local.url}/ok`, { method: 'POST', body: 'abc' });
  await assert.rejects(
    longFetch(postReq, { method: 'GET' }),
    (error) => error instanceof TypeError && /GET\/HEAD/.test(error.message),
  );

  // HEAD response with Content-Length: 100 and empty body
  const headRes = await longFetch(`${local.url}/head`, { method: 'HEAD' });
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('content-length'), '100');
  assert.equal(await headRes.text(), '');

  // Request with aborted signal cleared via init.signal: null
  const abortedCtrl = new AbortController();
  abortedCtrl.abort(new Error('should be ignored'));
  const reqWithSignal = new Request(`${local.url}/ok`, { signal: abortedCtrl.signal });
  const clearedSigRes = await longFetch(reqWithSignal, { signal: null });
  assert.equal(await clearedSigRes.text(), 'ok');

  // Request whose body was already consumed
  const usedReq = new Request(`${local.url}/ok`, { method: 'POST', body: 'consumed' });
  await usedReq.arrayBuffer();
  await assert.rejects(longFetch(usedReq), (error) => error instanceof TypeError);

  // Premature server close mid-response rejects with ECONNRESET
  await assert.rejects(
    longFetch(`${local.url}/drop`),
    (error) => error instanceof TypeError && error.cause?.code === 'ECONNRESET',
  );

  // Mid-response abort destroys socket cleanly and removes listener
  const midResCtrl = new AbortController();
  const midResCounts = trackSignalListeners(midResCtrl.signal);
  const firstChunkSeen = new Promise((resolve) => { headChunkResolve = resolve; });
  const serverSawClose = new Promise((resolve) => { closeWaitResolve = resolve; });
  const pendingMid = longFetch(`${local.url}/mid-response-abort`, { signal: midResCtrl.signal });
  await firstChunkSeen;
  midResCtrl.abort();
  await assert.rejects(pendingMid, (error) => error instanceof DOMException && error.name === 'AbortError');
  await serverSawClose;
  assert.deepEqual(midResCounts(), { added: 1, removed: 1 });
});
