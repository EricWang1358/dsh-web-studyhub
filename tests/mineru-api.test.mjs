import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { MINERU, MineruError, createMineruClient, endpointHost, mapMineruFailure, normalizeBaseUrl } from '../lib/contexts/audio/mineru-api.js';

/* The MinerU cloud / third-party compatible API client: URL normalization & scheme safety, Authorization header hygiene,
   custom baseUrl + Key support, upload/poll/download flow, and error mapping without ever leaking the Key. */

test('normalizeBaseUrl accepts blank (default), strips trailing slashes, and rejects unsafe schemes or credentials', () => {
  assert.equal(normalizeBaseUrl(''), '');
  assert.equal(normalizeBaseUrl('   '), '');
  assert.equal(normalizeBaseUrl(undefined), '');
  assert.equal(normalizeBaseUrl('https://mineru.net/api/v4/'), 'https://mineru.net/api/v4');
  assert.equal(normalizeBaseUrl('https://parser.example.com/custom/v4///'), 'https://parser.example.com/custom/v4');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:8080/api/v4/'), 'http://127.0.0.1:8080/api/v4');
  // Plain http only to this computer (a local test or proxy service): anywhere else the key and the PDF would cross the network unencrypted.
  assert.equal(normalizeBaseUrl('http://localhost:9000/v4'), 'http://localhost:9000/v4');
  assert.equal(normalizeBaseUrl('http://[::1]:9000/v4'), 'http://[::1]:9000/v4');
  assert.equal(endpointHost(''), 'mineru.net');
  assert.equal(endpointHost('https://parser.example.com/api/v4'), 'parser.example.com');
  assert.equal(endpointHost('http://127.0.0.1:8080/api/v4'), '127.0.0.1:8080');

  for (const bad of [
    'ftp://files.example.com/api',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/plain,hello',
    'not-a-url',
    'https://user:pass@example.com/api/v4',
    'https://example.com/api/v4?token=secret',
    'https://example.com/api/v4#frag',
    'http://parser.example.com/api/v4',
    'http://mineru.net/api/v4',
    'http://192.168.1.20:8080/api/v4',
    'http://127.0.0.1.example.com/api/v4',
    'http://localhost.example.com/api/v4',
  ]) {
    assert.throws(() => normalizeBaseUrl(bad), error => error instanceof MineruError && error.code === 'invalid-base-url', `rejected: ${bad}`);
  }
});

test('createMineruClient routes requests to custom baseUrl with Bearer Key, and never sends Key to pre-signed URLs', async t => {
  const seen = [];
  const secret = 'sk-third-party-super-secret-9999';
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const part of req) chunks.push(part);
    const body = Buffer.concat(chunks);
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', contentType: req.headers['content-type'] || '', body });
    if (req.method === 'POST' && req.url === '/custom/v4/file-urls/batch') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 0, data: { batch_id: 'b-42', file_urls: [`http://127.0.0.1:${port}/presigned-put`] } }));
      return;
    }
    if (req.method === 'PUT' && req.url === '/presigned-put') {
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === 'GET' && req.url === '/custom/v4/extract-results/batch/b-42') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 0, data: { extract_result: [{ file_name: 'book.pdf', data_id: 'd1', state: 'done', full_zip_url: `http://127.0.0.1:${port}/presigned-zip` }] } }));
      return;
    }
    if (req.method === 'GET' && req.url === '/presigned-zip') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(Buffer.from('PK-fake-zip'));
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/custom/v4/extract-results/batch/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: -60012, msg: 'task not found' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => server.close());

  const client = createMineruClient({ token: secret, baseUrl: `http://127.0.0.1:${port}/custom/v4/` });
  assert.deepEqual(await client.check(), { ok: true });
  const { batchId, urls } = await client.requestUploads([{ name: 'book.pdf', dataId: 'd1' }]);
  assert.equal(batchId, 'b-42');
  await client.upload(urls[0], Buffer.from('%PDF-1.7'));
  const items = await client.status(batchId);
  assert.equal(items[0].state, 'done');
  const downloaded = await client.download(items[0].zipUrl);
  assert.equal(downloaded.toString('utf8'), 'PK-fake-zip');

  const apiCalls = seen.filter(entry => entry.url.startsWith('/custom/v4/'));
  const presignedCalls = seen.filter(entry => entry.url.startsWith('/presigned-'));
  assert.equal(apiCalls.length, 3);
  assert.ok(apiCalls.every(entry => entry.auth === `Bearer ${secret}`), 'Bearer Key sent to API endpoint');
  assert.equal(presignedCalls.length, 2);
  assert.ok(presignedCalls.every(entry => entry.auth === ''), 'Key NEVER sent to pre-signed upload/download URLs');
  // The official pre-signed OSS address refuses a PUT with any Content-Type (403 signature mismatch): Node's own fetch must send none.
  const put = seen.find(entry => entry.method === 'PUT');
  assert.equal(put.contentType, '', 'the PUT of the raw bytes carries no Content-Type header');
  assert.equal(put.body.toString('utf8'), '%PDF-1.7', 'the raw bytes, unchanged');
  const post = seen.find(entry => entry.method === 'POST');
  assert.equal(post.contentType, 'application/json');
  assert.deepEqual(Object.keys(JSON.parse(post.body.toString('utf8')).files[0]).slice(0, 2), ['name', 'data_id']);
  assert.equal(JSON.parse(post.body.toString('utf8')).model_version, 'vlm');
});

test('the result states of the real API map one to one, with live page progress while running', async () => {
  const answer = items => new Response(JSON.stringify({ code: 0, data: { batch_id: 'b', extract_result: items } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const replies = [
    [{ file_name: 'a.pdf', data_id: 'd', state: 'waiting-file', err_msg: '' }],
    [{ file_name: 'a.pdf', data_id: 'd', state: 'pending', err_msg: '' }],
    [{ file_name: 'a.pdf', data_id: 'd', state: 'running', err_msg: '', extract_progress: { extracted_pages: 7, total_pages: 12, start_time: '2026-11-28 21:00:00' } }],
    [{ file_name: 'a.pdf', data_id: 'd', state: 'converting', err_msg: '' }],
    [{ file_name: 'a.pdf', data_id: 'd', state: 'done', err_msg: '', full_zip_url: 'https://cdn-mineru.openxlab.org.cn/pdf/x/y.zip' }],
    [{ file_name: 'a.pdf', data_id: 'd', state: 'failed', err_msg: 'file is encrypted' }],
  ];
  const client = createMineruClient({ token: 'eyJ0eXBlIjoiSldUIiwiYWxnIjoiSFM1MTIifQ.state-test', fetch: async () => answer(replies.shift()) });
  const seen = [];
  for (let i = 0; i < 6; i++) seen.push((await client.status('b'))[0]);
  assert.deepEqual(seen.map(item => item.state), ['waiting', 'pending', 'running', 'running', 'done', 'failed']);
  assert.deepEqual([seen[2].extractedPages, seen[2].totalPages], [7, 12]);
  assert.equal(seen[4].zipUrl, 'https://cdn-mineru.openxlab.org.cn/pdf/x/y.zip');
  assert.equal(seen[5].errMsg, 'file is encrypted');
});

test('createMineruClient falls back to MINERU.baseUrl when baseUrl is blank and never leaks Key in errors', async () => {
  const secret = 'sk-leak-check-secret-token-12345';
  const requestedUrls = [];
  const fakeFetch = async (url) => {
    requestedUrls.push(url);
    return new Response(JSON.stringify({ code: 9999, msg: `echoed ${secret}` }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  };
  const client = createMineruClient({ token: secret, baseUrl: '', fetch: fakeFetch });
  await assert.rejects(
    client.requestUploads([{ name: 'a.pdf', dataId: '1' }]),
    error => error instanceof MineruError && !error.message.includes(secret),
    'secret token must never appear in thrown error messages',
  );
  assert.equal(requestedUrls[0], `${MINERU.baseUrl}/file-urls/batch`);
});

test('mapMineruFailure classifies auth, rate limit, server errors and API error codes cleanly', () => {
  assert.equal(mapMineruFailure({ code: 'A0202' }).code, 'invalid-token');
  assert.equal(mapMineruFailure({ code: 'A0211' }).code, 'expired');
  assert.equal(mapMineruFailure({ httpStatus: 401 }).code, 'invalid-token');
  assert.equal(mapMineruFailure({ httpStatus: 403 }).code, 'invalid-token');
  assert.equal(mapMineruFailure({ httpStatus: 429, retryAfter: '12' }).retryAfterMs, 12000);
  assert.equal(mapMineruFailure({ httpStatus: 503 }).code, 'unavailable');
  assert.equal(mapMineruFailure({ httpStatus: 503 }).retryable, true);
  assert.equal(mapMineruFailure({ code: -60005 }).code, 'too-large');
  assert.equal(mapMineruFailure({ code: -60006 }).code, 'too-many-pages');
});

/* check() is the Settings 测试连接: only the service's own "no such task" (-60012) proves the key; any other answer is not a pass. */
test('check() passes only on the service\'s "task not found" and refuses any other answer, a JSON 404 included', async t => {
  let answer = { status: 200, body: { code: -60012, msg: 'task not found' } };
  const server = createServer((req, res) => {
    res.writeHead(answer.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(answer.body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const client = createMineruClient({ token: 'sk-check-key-123456', baseUrl: `http://127.0.0.1:${server.address().port}/v4` });
  assert.deepEqual(await client.check(), { ok: true });
  for (const [status, body] of [[404, { code: 404, msg: 'Not Found' }], [200, { code: -60015, msg: 'failed' }], [200, { code: -60005, msg: 'too large' }], [200, { code: 12345, msg: 'what' }]]) {
    answer = { status, body };
    await assert.rejects(client.check(), error => error instanceof MineruError && error.code !== 'task-not-found', `refused: HTTP ${status} ${JSON.stringify(body)}`);
  }
});

test('all MinerU requests refuse HTTP 307 redirects without following them or leaking credentials', async t => {
  const targetHits = [];
  const targetServer = createServer((req, res) => {
    targetHits.push({ method: req.method, url: req.url, auth: req.headers.authorization || '' });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 0, data: {} }));
  });
  await new Promise(resolve => targetServer.listen(0, '127.0.0.1', resolve));
  const targetPort = targetServer.address().port;
  t.after(() => { targetServer.closeAllConnections?.(); return new Promise(resolve => targetServer.close(resolve)); });

  const redirectHits = [];
  const redirectServer = createServer((req, res) => {
    redirectHits.push({ method: req.method, url: req.url });
    res.writeHead(307, { Location: `http://127.0.0.1:${targetPort}/hit` });
    res.end();
  });
  await new Promise(resolve => redirectServer.listen(0, '127.0.0.1', resolve));
  const redirectPort = redirectServer.address().port;
  t.after(() => { redirectServer.closeAllConnections?.(); return new Promise(resolve => redirectServer.close(resolve)); });

  const client = createMineruClient({ token: 'sk-redirect-secret-token-777', baseUrl: `http://127.0.0.1:${redirectPort}/api/v4` });
  await assert.rejects(client.check(), error => error instanceof MineruError && error.code === 'bad-response' && error.retryable === false);
  await assert.rejects(client.requestUploads([{ name: 'a.pdf', dataId: 'd1' }]), error => error instanceof MineruError && error.code === 'bad-response' && error.retryable === false);
  await assert.rejects(client.status('batch-1'), error => error instanceof MineruError && error.code === 'bad-response' && error.retryable === false);
  await assert.rejects(client.upload(`http://127.0.0.1:${redirectPort}/put`, Buffer.from('%PDF-1.7')), error => error instanceof MineruError && error.code === 'upload-failed' && error.retryable === false);
  await assert.rejects(client.download(`http://127.0.0.1:${redirectPort}/zip`), error => error instanceof MineruError && error.code === 'download-failed' && error.retryable === false);

  assert.equal(redirectHits.length, 5, 'every method reached the redirecting endpoint directly');
  assert.equal(targetHits.length, 0, 'zero requests followed the 307 redirect to the target server');
});

test('non-loopback MinerU client rejects cleartext, loopback, private/metadata IPs, credentials, and non-HTTP schemes on upload and download before fetch', async () => {
  let fetchCalls = 0;
  const spyFetch = async (url, init) => {
    fetchCalls += 1;
    assert.equal(init.redirect, 'error');
    return new Response(Buffer.from('ok'), { status: 200 });
  };
  const client = createMineruClient({ token: 'sk-prod-token-1234', baseUrl: 'https://parser.example.com/api/v4', fetch: spyFetch });

  const forbidden = [
    'http://storage.example.com/put',
    'https://127.0.0.1/put',
    'https://127.1.2.3/put',
    'https://[::1]/put',
    'https://localhost/put',
    'https://sub.localhost/put',
    'https://[::ffff:127.0.0.1]/put',
    'https://0.0.0.0/put',
    'https://[::]/put',
    'https://[::ffff:0.0.0.0]/put',
    'https://169.254.169.254/latest',
    'https://192.168.1.5/zip',
    'https://10.0.0.1/zip',
    'https://172.16.0.1/zip',
    'https://100.64.0.1/zip',
    'https://[fe80::1]/zip',
    'https://[fc00::1]/zip',
    'https://[::ffff:169.254.169.254]/zip',
    'https://[::ffff:10.0.0.1]/zip',
    'https://[::ffff:192.168.1.5]/zip',
    'https://[::ffff:172.16.0.1]/zip',
    'https://user:pass@cdn.example.com/zip',
    'data:application/zip;base64,UEs=',
    'file:///etc/passwd',
    'ftp://files.example.com/archive.zip',
    'not-a-url',
    '',
  ];

  for (const badUrl of forbidden) {
    await assert.rejects(
      client.upload(badUrl, Buffer.from('%PDF-1.7')),
      error => error instanceof MineruError && error.code === 'upload-failed' && error.retryable === false,
      `upload rejected: ${badUrl}`,
    );
    await assert.rejects(
      client.download(badUrl),
      error => error instanceof MineruError && error.code === 'download-failed' && error.retryable === false,
      `download rejected: ${badUrl}`,
    );
  }
  assert.equal(fetchCalls, 0, 'zero fetch calls made for any forbidden transfer URL');

  // Public HTTPS transfer URLs are accepted and pass redirect: "error".
  await client.upload('https://cdn-mineru.openxlab.org.cn/put/1?sig=abc', Buffer.from('%PDF-1.7'));
  const downloaded = await client.download('https://cdn-mineru.openxlab.org.cn/pdf/x/y.zip?sig=abc');
  assert.equal(downloaded.toString('utf8'), 'ok');
  assert.equal(fetchCalls, 2);

  // Loopback client still rejects credentials, non-HTTP(S) schemes, remote cleartext, and link-local/private targets.
  let localFetchCalls = 0;
  const localClient = createMineruClient({ token: 'sk-local', baseUrl: 'http://127.0.0.1:9999/v4', fetch: async () => { localFetchCalls += 1; return new Response('ok'); } });
  for (const badUrl of ['https://user:pass@127.0.0.1/put', 'data:application/zip;base64,UEs=', 'http://storage.example.com/put', 'https://169.254.169.254/latest']) {
    await assert.rejects(localClient.upload(badUrl, Buffer.from('%PDF-1.7')), error => error instanceof MineruError && error.code === 'upload-failed' && error.retryable === false);
    await assert.rejects(localClient.download(badUrl), error => error instanceof MineruError && error.code === 'download-failed' && error.retryable === false);
  }
  assert.equal(localFetchCalls, 0);
});

test('download enforces maxBytes while streaming chunked responses without Content-Length and accepts responses within the cap', async t => {
  const partA = Buffer.alloc(256, 0x41);
  const partB = Buffer.alloc(256, 0x42);
  const partC = Buffer.alloc(256, 0x43);
  const server = createServer((req, res) => {
    if (req.url === '/chunked-over') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.flushHeaders();
      const chunk = Buffer.alloc(768, 0x58);
      let remaining = 3;
      const push = () => {
        if (res.destroyed || res.writableEnded) return;
        res.write(chunk);
        remaining -= 1;
        if (remaining > 0) setImmediate(push);
        else res.end();
      };
      push();
      return;
    }
    if (req.url === '/chunked-ok') {
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.flushHeaders();
      res.write(partA);
      setImmediate(() => {
        if (res.destroyed) return;
        res.write(partB);
        setImmediate(() => {
          if (res.destroyed) return;
          res.end(partC);
        });
      });
      return;
    }
    if (req.url === '/declared-over') {
      const payload = Buffer.alloc(2048, 0x5a);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(payload.length) });
      res.end(payload);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => { server.closeAllConnections?.(); return new Promise(resolve => server.close(resolve)); });

  const client = createMineruClient({ token: 'sk-stream-test', baseUrl: `http://127.0.0.1:${port}/v4` });
  await assert.rejects(
    client.download(`http://127.0.0.1:${port}/chunked-over`, { maxBytes: 1024 }),
    error => error instanceof MineruError && error.code === 'download-failed' && error.retryable === false,
  );
  await assert.rejects(
    client.download(`http://127.0.0.1:${port}/declared-over`, { maxBytes: 1024 }),
    error => error instanceof MineruError && error.code === 'download-failed' && error.retryable === false,
  );
  const ok = await client.download(`http://127.0.0.1:${port}/chunked-ok`, { maxBytes: 1024 });
  assert.deepEqual(ok, Buffer.concat([partA, partB, partC]));
});

test('mapMineruFailure redacts proxy credentials, Bearer, x-api-key, JWT, sk- keys, and exact secret while keeping diagnostic text', () => {
  const exactSecret = 'exact-mineru-token-7788';
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.sig_secret_999';
  const payloads = [
    {
      msg: 'upstream gateway timeout via https://alice:s3cret@proxy.local/v1?api_key=abc123',
      forbidden: ['alice', 's3cret', 'abc123'],
      keep: 'upstream gateway timeout',
    },
    {
      msg: `upstream gateway timeout auth Bearer tok_xyz123456 x-api-key: raw_key_999 token=${exactSecret}`,
      forbidden: ['tok_xyz123456', 'raw_key_999', exactSecret],
      keep: 'upstream gateway timeout',
    },
    {
      msg: `upstream gateway timeout ${jwt} sk-proj-1234567890abcdef`,
      forbidden: [jwt, 'sig_secret_999', 'sk-proj-1234567890abcdef'],
      keep: 'upstream gateway timeout',
    },
    {
      msg: `upstream gateway timeout ${'x'.repeat(165)} sk-proj-1234567890abcdef`,
      forbidden: ['sk-proj'],
      keep: 'upstream gateway timeout',
    },
  ];

  for (const secret of [undefined, exactSecret]) {
    for (const sample of payloads) {
      const err = mapMineruFailure({ code: 'PROXY_ERR', msg: sample.msg, httpStatus: 400, ...(secret ? { secret } : {}) });
      assert.equal(err.code, 'unexpected');
      assert.ok(err.message.includes(sample.keep), `diagnostic context preserved for: ${sample.msg}`);
      for (const leaked of sample.forbidden) {
        assert.ok(!err.message.includes(leaked), `must redact "${leaked}" (secret=${String(secret)}) in: ${err.message}`);
      }
    }
  }
});

test('createMineruClient call() and status() redact upstream credentials and tokens in errors and errMsg', async () => {
  const secret = 'exact-client-secret-4242';
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyIjoiYm9iIn0.jwt_sig_777';
  const responses = [
    new Response(
      JSON.stringify({
        code: 'GATEWAY_ERR',
        msg: `upstream gateway timeout https://alice:s3cret@proxy.local/v1?api_key=abc123 Bearer tok_xyz123456 ${secret}`,
      }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    ),
    new Response(
      JSON.stringify({
        code: 0,
        data: {
          extract_result: [
            {
              file_name: 'doc.pdf',
              data_id: 'd1',
              state: 'failed',
              err_msg: 'worker timeout https://alice:s3cret@proxy.local/v1?api_key=abc123 Bearer tok_xyz123456',
            },
            {
              file_name: 'doc2.pdf',
              data_id: 'd2',
              state: 'failed',
              err_msg: `worker timeout x-api-key: raw_key_999 ${jwt} sk-proj-1234567890abcdef ${secret}`,
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  ];

  const client = createMineruClient({ token: secret, fetch: async () => responses.shift() });

  await assert.rejects(
    client.requestUploads([{ name: 'doc.pdf', dataId: 'd1' }]),
    error => {
      assert.ok(error instanceof MineruError);
      assert.ok(error.message.includes('upstream gateway timeout'));
      for (const leaked of ['alice', 's3cret', 'abc123', 'tok_xyz123456', secret]) {
        assert.ok(!error.message.includes(leaked), `call() error leaked "${leaked}": ${error.message}`);
      }
      return true;
    },
  );

  const items = await client.status('batch-redact');
  assert.ok(items[0].errMsg.includes('worker timeout'));
  for (const leaked of ['alice', 's3cret', 'abc123', 'tok_xyz123456']) {
    assert.ok(!items[0].errMsg.includes(leaked), `status()[0].errMsg leaked "${leaked}": ${items[0].errMsg}`);
  }
  assert.ok(items[1].errMsg.includes('worker timeout'));
  for (const leaked of ['raw_key_999', jwt, 'jwt_sig_777', 'sk-proj-1234567890abcdef', secret]) {
    assert.ok(!items[1].errMsg.includes(leaked), `status()[1].errMsg leaked "${leaked}": ${items[1].errMsg}`);
  }
});
