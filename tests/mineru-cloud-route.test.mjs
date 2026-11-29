import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StudyService } from '../lib/service.js';
import { makePdf } from './helpers/pdf.mjs';
import { zipStored } from './helpers/zip.mjs';
import { patientCli, until } from './helpers/wait.mjs';
import { managedRuntimeOptions } from './helpers/runtime-switch.mjs';

/* Issue #1765: optional MinerU cloud / third-party route with custom baseUrl + Key,
   default remains local (no upload), upload consent required before cloud upload,
   and failed cloud jobs can switch cleanly to local ("改用本机").
   The fake server answers as the official API did in the owner's end-to-end run (2026-11-28): the pre-signed PUT refuses a
   request that carries a Content-Type (OSS: 403 signature mismatch) or the token, the batch goes waiting-file -> pending ->
   running (extract_progress) -> converting -> done, and the result zip holds full.md, <uuid>_content_list.json,
   <uuid>_content_list_v2.json, <uuid>_model.json, layout.json and <uuid>_origin.pdf. */

const FAKE_CLI = fileURLToPath(new URL('./helpers/fake-mineru-cli.mjs', import.meta.url));

async function startFakeCloudServer(t, behavior = {}) {
  const requests = [];
  const state = { failAuth: false, failServer: false, failConversion: false, ...behavior };
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = Buffer.concat(parts);
    requests.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', contentType: req.headers['content-type'] });

    // `fail`: every API call answers { status, code, msg }, the msg echoing the caller's key where it says {key} (a careless third-party service).
    if (req.url.startsWith('/v4/') && state.fail) {
      res.writeHead(state.fail.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: state.fail.code, msg: String(state.fail.msg).replace('{key}', String(req.headers.authorization || '').replace(/^Bearer /, '')) }));
      return;
    }
    if (req.url.startsWith('/v4/') && state.failAuth) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 'A0202', msg: 'invalid token' }));
      return;
    }
    if (req.url.startsWith('/v4/') && state.failServer) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 503, msg: 'service unavailable' }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v4/file-urls/batch') {
      const parsed = JSON.parse(body.toString('utf8'));
      const dataId = parsed.files?.[0]?.data_id || 'd1';
      state.lastDataId = dataId;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: 0, data: { batch_id: 'batch-1', file_urls: [`http://127.0.0.1:${port}/upload/1`] } }));
      return;
    }
    if (req.method === 'PUT' && req.url === '/upload/1') {
      // Like OSS: a Content-Type (or any auth) that was not signed into the URL breaks the signature.
      if (req.headers['content-type'] !== undefined || req.headers.authorization !== undefined) {
        res.writeHead(403, { 'Content-Type': 'application/xml' });
        res.end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
        return;
      }
      state.uploaded = body.length;
      state.polls = 0;
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === 'GET' && req.url === '/v4/extract-results/batch/batch-1') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      const item = { file_name: 'Book.pdf', data_id: state.lastDataId || 'd1' };
      if (state.failConversion) {
        res.end(JSON.stringify({ code: 0, data: { batch_id: 'batch-1', extract_result: [{ ...item, state: 'failed', err_msg: 'boom' }] } }));
        return;
      }
      const step = state.polls = (state.polls ?? 0) + 1;
      const states = [
        { state: 'waiting-file' },
        { state: 'pending' },
        { state: 'running', extract_progress: { extracted_pages: 1, total_pages: 3, start_time: '2026-11-28 21:00:00' } },
        { state: 'converting' },
      ];
      const now = state.uploaded ? (states[step - 1] ?? { state: 'done', full_zip_url: `http://127.0.0.1:${port}/result.zip` }) : states[0];
      (state.seenStates ??= []).push(now.state);
      res.end(JSON.stringify({ code: 0, data: { batch_id: 'batch-1', extract_result: [{ ...item, ...now, err_msg: '' }] } }));
      return;
    }
    if (req.method === 'GET' && req.url === '/result.zip') {
      const content = [
        { type: 'text', text: 'Cloud page 1 body text.', page_idx: 0 },
        { type: 'text', text: 'Cloud page 2 body text.', page_idx: 1 },
        { type: 'text', text: 'Cloud page 3 body text.', page_idx: 2 },
      ];
      const uuid = '5f0c9a7e-1b2d-4c3e-9f8a-0d1e2f3a4b5c';
      // The order of the real archive: v2 and the model file come before the flat v1 list, which is the one StudyHub must read.
      const zip = zipStored({
        'full.md': '# FULL-MD-ONLY\n\nCloud page text without page markers.',
        [`${uuid}_content_list_v2.json`]: JSON.stringify([[{ type: 'text', content: { text: 'V2-ONLY page 1' } }], [], []]),
        [`${uuid}_model.json`]: JSON.stringify([{ layout_dets: [] }]),
        'layout.json': JSON.stringify({ pdf_info: [] }),
        [`${uuid}_content_list.json`]: JSON.stringify(content),
        [`${uuid}_origin.pdf`]: Buffer.from('%PDF-1.7 fake'),
      });
      res.writeHead(200, { 'Content-Type': 'application/zip' });
      res.end(zip);
      return;
    }
    if (req.method === 'GET' && req.url.startsWith('/v4/extract-results/batch/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ code: -60012, msg: 'not found' }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => server.close());
  return { baseUrl: `http://127.0.0.1:${port}/v4`, requests, state };
}

async function setup(t, { runtime = false, localReady = true, limits = {} } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'study-cloud-home-'));
  const root = await mkdtemp(join(tmpdir(), 'study-cloud-lib-'));
  const work = await mkdtemp(join(tmpdir(), 'study-cloud-fake-'));
  const before = { DSH_HOME: process.env.DSH_HOME, MINERU_API_KEY: process.env.MINERU_API_KEY, MINERU_BIN: process.env.MINERU_BIN };
  process.env.DSH_HOME = home;
  delete process.env.MINERU_API_KEY;
  delete process.env.MINERU_BIN;
  const statePath = join(work, 'state.json'), logPath = join(work, 'log.jsonl');
  await writeFile(statePath, JSON.stringify({ version: '4.0.12', mode: 'managed', tier: 'basic', running: true, total: 3, modelsReady: true }));
  await writeFile(logPath, '');
  const cli = localReady ? patientCli({ file: process.execPath, prefix: [FAKE_CLI], env: { FAKE_MINERU_STATE: statePath, FAKE_MINERU_LOG: logPath } }) : null;
  const { starts: _s, ...managed } = managedRuntimeOptions({ paths: runtime ? ['pdfConvert'] : [] });
  const service = new StudyService(root, {
    ...(runtime ? managed : {}),
    mineru: {
      sleep: async () => {},
      limits: { windowPages: 50, livenessMs: 0, ...limits },
      local: { cli, home: work },
    },
  });
  t.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 20));
    await service.dispose();
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    for (const dir of [home, root, work]) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const call = (action, args) => service.call(action, args);
  const upload = async (bytes, name = 'Book.pdf') => {
    const { uploadId, chunkBytes } = await call('mineru.upload.start', { name, size: bytes.length });
    for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
      await call('mineru.upload.chunk', { uploadId, offset, data: bytes.subarray(offset, offset + chunkBytes).toString('base64') });
    }
    await call('mineru.upload.finish', { uploadId });
    return uploadId;
  };
  const jobs = async () => (await call('snapshot')).jobs.filter(job => job.type === 'pdf-convert');
  const settled = async id => {
    const job = await until(async () => {
      const entry = (await jobs()).find(item => item.id === id);
      return entry && !['queued', 'running', 'cancelling'].includes(entry.status) && entry;
    }, 'pdf convert job to settle');
    await call('job.wait', { jobId: id, timeoutSeconds: 30 });
    return (await jobs()).find(item => item.id === id) || job;
  };
  const parses = async () => (await readFile(logPath, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(entry => entry.argv[0] === 'parse');
  return { home, root, work, service, call, upload, jobs, settled, parses };
}

test('default route is local (zero cloud uploads), even when a cloud Key is saved unless cloud mode/route is chosen', async t => {
  const cloud = await startFakeCloudServer(t);
  const h = await setup(t);
  await h.call('mineru.settings.set', { baseUrl: cloud.baseUrl, token: 'sk-custom-key-123456', acknowledge: true });
  const settings = await h.call('mineru.settings.get');
  assert.equal(settings.mode, 'local', 'mode stays local by default');

  const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })) });
  const done = await h.settled(started.jobId);
  assert.equal(done.status, 'complete');
  assert.equal(done.route, 'local');
  assert.equal(cloud.requests.length, 0, 'nothing was uploaded to cloud');
});

test('"auto" never picks the cloud while the learner\'s mode is local, even with a saved Key and upload consent and no local MinerU', async t => {
  const cloud = await startFakeCloudServer(t);
  const h = await setup(t, { localReady: false });
  // The learner once set up the cloud and confirmed the upload, then switched back to local.
  await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: 'sk-saved-but-off-123456', acknowledge: true });
  await h.call('mineru.settings.set', { mode: 'local' });
  const settings = await h.call('mineru.settings.get');
  assert.deepEqual([settings.mode, settings.token.set, settings.acknowledged], ['local', true, true]);
  await assert.rejects(h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'auto' }), error => error.code !== 'no-token' && error.code !== 'no-ack');
  await assert.rejects(h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })) }));
  assert.deepEqual(cloud.requests, [], 'nothing was sent to the cloud');
  assert.deepEqual(await h.jobs(), []);
  // With the mode on cloud, "auto" may use it (the learner turned it on and confirmed).
  await h.call('mineru.settings.set', { mode: 'cloud' });
  const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'auto' });
  assert.equal((await h.settled(started.jobId)).route, 'cloud');
});

test('cloud conversion requires both Key and upload acknowledgement, then converts through custom baseUrl + Key without leaking Key', async t => {
  const cloud = await startFakeCloudServer(t);
  const h = await setup(t, { localReady: false });
  const secret = 'sk-third-party-secret-998877';

  // Refused without token
  await assert.rejects(
    h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' }),
    error => error.code === 'no-token',
  );

  // Set baseUrl + token without acknowledge -> refused with no-ack
  await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: secret });
  assert.equal((await h.call('mineru.test')).ok, true);
  await assert.rejects(
    h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' }),
    error => error.code === 'no-ack',
  );
  assert.equal(cloud.requests.filter(r => r.method === 'POST').length, 0, 'no upload before acknowledgement');

  // Acknowledge and run cloud conversion (even with no local MinerU installed!)
  await h.call('mineru.settings.set', { acknowledge: true });
  const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })) });
  const done = await h.settled(started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.equal(done.route, 'cloud');
  assert.equal(done.sourceIds.length, 3);
  assert.equal(done.env.kind, 'cloud');
  assert.ok(done.env.endpoint.startsWith('127.0.0.1:'));

  // The real API's shape: one PUT of the raw bytes with no Content-Type and no token, every documented state polled through,
  // and the pages read from <uuid>_content_list.json (not the v2 list, not full.md).
  const puts = cloud.requests.filter(r => r.method === 'PUT');
  assert.equal(puts.length, 1, 'one upload, accepted first time');
  assert.deepEqual([puts[0].contentType, puts[0].auth], [undefined, ''], 'the pre-signed PUT carries no Content-Type and no token');
  assert.deepEqual(cloud.state.seenStates, ['waiting-file', 'pending', 'running', 'converting', 'done']);
  const pages = await Promise.all(done.sourceIds.map(id => h.call('source.get', { id })));
  const text = JSON.stringify(pages);
  assert.match(text, /Cloud page 2 body text\./);
  assert.doesNotMatch(text, /V2-ONLY|FULL-MD-ONLY/, 'the flat <uuid>_content_list.json is the one imported');

  // Secret must NEVER leak into snapshot jobs or history
  const snapshotJson = JSON.stringify(await h.call('snapshot'));
  const historyJson = JSON.stringify(await h.call('mineru.history.list'));
  assert.ok(!snapshotJson.includes(secret), 'secret never appears in snapshot');
  assert.ok(!historyJson.includes(secret), 'secret never appears in history');
});

for (const runtime of [false, true]) {
  test(`cloud failure -> switch to local ("改用本机") via mineru.retry({ route: "local" }) completes locally and receipt reports cloud (runtime=${runtime})`, async t => {
    const cloud = await startFakeCloudServer(t, { failAuth: true });
    const h = await setup(t, { runtime, localReady: true });
    await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: 'sk-bad-token-000000', acknowledge: true });

    const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' });
    assert.equal(started.route, 'cloud', 'import receipt must report route: cloud');
    assert.match(started.next, /MinerU 云端/, 'import receipt must name MinerU 云端');
    assert.doesNotMatch(started.next, /MinerU 本机/, 'import receipt must not say MinerU 本机');

    const failed = await h.settled(started.jobId);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.route, 'cloud');
    assert.equal(failed.errorCode, 'invalid-token');
    assert.equal((await h.parses()).length, 0);

    // Switch this failed cloud job to local!
    const switched = await h.call('mineru.retry', { jobId: failed.id, route: 'local' });
    const done = await h.settled(switched.jobId);
    assert.equal(done.status, 'complete', done.stage);
    assert.equal(done.route, 'local');
    assert.equal(done.sourceIds.length, 3);
    assert.equal((await h.parses()).length, 1, 'local MinerU actually parsed the PDF');
    const [row] = (await h.call('mineru.history.list')).records;
    assert.equal(row.route, 'local');
    assert.equal(row.status, 'complete');
  });

  test(`cloud page-too-large failure keeps source.pdf and switches cleanly to local via mineru.retry({ route: "local" }) (runtime=${runtime})`, async t => {
    const cloud = await startFakeCloudServer(t);
    // maxBytes: 100 guarantees a single page exceeds cloud piece limit during splitPdf -> PdfChunkError('page-too-large').
    const h = await setup(t, { runtime, localReady: true, limits: { maxBytes: 100 } });
    await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: 'sk-valid-token-123456', acknowledge: true });

    const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' });
    assert.equal(started.route, 'cloud');
    const failed = await h.settled(started.jobId);
    assert.equal(failed.status, 'failed');
    assert.equal(failed.route, 'cloud');
    assert.equal(failed.errorCode, 'page-too-large');

    // Plain cloud retry on page-too-large is refused clearly instead of looping on cloud.
    await assert.rejects(h.call('mineru.retry', { jobId: failed.id }), /改用本机/);

    // Switching to local succeeds under both runtime=false and runtime=true!
    const switched = await h.call('mineru.retry', { jobId: failed.id, route: 'local' });
    const done = await h.settled(switched.jobId);
    assert.equal(done.status, 'complete', done.stage);
    assert.equal(done.route, 'local');
    assert.equal(done.sourceIds.length, 3);
    assert.equal((await h.parses()).length, 1);
  });
}

/* A cloud job asks again, at every run (接着做, mineru.retry, the runtime's retry, a resume after a restart: all go through
   lib/contexts/audio/pdf/convert-run.js), whether the learner still allows the upload and still points at the endpoint the job was made for. */
const cloudCalls = cloud => cloud.requests.filter(r => r.url.startsWith('/v4/') || r.method === 'PUT');

for (const runtime of [false, true]) {
  test(`a failed cloud job retried after the learner withdrew upload consent uploads nothing and says to confirm first (runtime=${runtime})`, async t => {
    const cloud = await startFakeCloudServer(t, { failAuth: true });
    const h = await setup(t, { runtime, localReady: false });
    await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: 'sk-first-key-123456', acknowledge: true });
    const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' });
    assert.equal((await h.settled(started.jobId)).errorCode, 'invalid-token');

    // Only the consent is withdrawn (the mode stays cloud): the run itself says so, before anything is sent.
    await h.call('mineru.settings.set', { acknowledge: false });
    cloud.state.failAuth = false;
    const before = cloud.requests.length;
    await h.call('mineru.retry', { jobId: started.jobId });
    const refused = await h.settled(started.jobId);
    assert.deepEqual(cloud.requests.slice(before), [], 'nothing is sent after the consent was withdrawn');
    assert.equal(refused.status, 'failed');
    assert.equal(refused.errorCode, 'no-ack');
    assert.equal(refused.failure.fix, 'settings');
    assert.equal(refused.retryable, true, 'confirming again (or 改用本机) still finishes this job');
    assert.match(refused.stage, /还没有确认上传说明/);

    // Confirmed again: the same job finishes in the cloud.
    await h.call('mineru.settings.set', { mode: 'cloud', acknowledge: true });
    await h.call('mineru.retry', { jobId: started.jobId });
    const done = await h.settled(started.jobId);
    assert.equal(done.status, 'complete', done.stage);
    assert.equal(cloudCalls(cloud).filter(r => r.method === 'PUT').length, 1);
  });

  /* The learner may pick the cloud for one import while the saved mode stays local (ui/PdfConversion.jsx sends route: 'cloud' and saves nothing), so the
     learner's 接着做 of that job goes on in the cloud too: the same rule as the import. The run still asks for the key, the consent and the endpoint
     (lib/contexts/audio/pdf/convert-backend.js). Only the assistant is held to the saved mode (lib/assistant-boundary.js, tests/assistant-settings-boundary.test.mjs). */
  test(`the learner's 接着做 of a cloud job started for one import while the mode is local goes on in the cloud, and 改用本机 still works (runtime=${runtime})`, async t => {
    const cloud = await startFakeCloudServer(t, { failAuth: true });
    const h = await setup(t, { runtime, localReady: true });
    await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: 'sk-kept-key-123456', acknowledge: true });
    await h.call('mineru.settings.set', { mode: 'local' });
    // The web panel's per-import choice: route 'cloud' with the saved mode left on local.
    const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' });
    assert.equal(started.route, 'cloud');
    assert.equal((await h.settled(started.jobId)).errorCode, 'invalid-token');
    assert.equal((await h.call('mineru.settings.get')).mode, 'local', 'the import saved no mode');

    cloud.state.failAuth = false;
    const before = cloud.requests.length;
    await h.call('mineru.retry', { jobId: started.jobId });
    const done = await h.settled(started.jobId);
    assert.equal(done.status, 'complete', done.stage);
    assert.equal(done.route, 'cloud');
    assert.equal(cloudCalls(cloud).filter(r => r.method === 'PUT').length, 1, "the PDF was uploaded once, by the learner's 接着做");
    assert.ok(cloud.requests.length > before);

    // 改用本机 of another cloud job with the mode on local converts it here, nothing more sent.
    cloud.state.failAuth = true;
    const second = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3, title: 'Other' }), 'Other.pdf'), route: 'cloud' });
    assert.equal((await h.settled(second.jobId)).errorCode, 'invalid-token');
    const sent = cloud.requests.length;
    const switched = await h.call('mineru.retry', { jobId: second.jobId, route: 'local' });
    const local = await h.settled(switched.jobId);
    assert.equal(local.status, 'complete', local.stage);
    assert.equal(local.route, 'local');
    assert.equal(cloud.requests.length, sent);
  });

  test(`a failed cloud job made for endpoint A, retried after the learner moved to endpoint B with B's key, sends nothing to either (runtime=${runtime})`, async t => {
    const a = await startFakeCloudServer(t, { failAuth: true });
    const b = await startFakeCloudServer(t);
    const h = await setup(t, { runtime, localReady: false });
    const keyA = 'sk-key-for-A-123456', keyB = 'sk-key-for-B-654321';
    await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: a.baseUrl, token: keyA, acknowledge: true });
    const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' });
    assert.equal((await h.settled(started.jobId)).status, 'failed');

    await h.call('mineru.settings.set', { baseUrl: b.baseUrl, token: keyB, acknowledge: true });
    a.state.failAuth = false;
    const beforeA = a.requests.length;
    await h.call('mineru.retry', { jobId: started.jobId });
    const refused = await h.settled(started.jobId);
    assert.deepEqual(a.requests.slice(beforeA), [], "B's key is never sent to endpoint A");
    assert.deepEqual(b.requests, [], 'a job made for A is not moved to B behind the learner\'s back');
    assert.equal(refused.status, 'failed');
    assert.equal(refused.errorCode, 'endpoint-changed');
    assert.equal(refused.failure.fix, 'settings');
    assert.equal(refused.retryable, true);
    assert.match(refused.stage, /接口已经换了/);
    assert.ok(!JSON.stringify(await h.call('snapshot')).includes(keyB));

    // Back on A with A's key (and consent for A): the job finishes where it was made for.
    await h.call('mineru.settings.set', { baseUrl: a.baseUrl, token: keyA, acknowledge: true });
    await h.call('mineru.retry', { jobId: started.jobId });
    const done = await h.settled(started.jobId);
    assert.equal(done.status, 'complete', done.stage);
    assert.ok(a.requests.slice(beforeA).every(r => !r.auth.includes(keyB)));
    assert.deepEqual(b.requests, []);
  });
}

/* The consent the web dialog, Settings and the TUI send names the address they showed (mineru.settings.set {acknowledge: true, endpoint}): when Settings
   moved in between it is not recorded, and no cloud import can start on it. */
test('mineru.settings.set refuses a consent for an endpoint Settings no longer point at (endpoint-changed), and records it for the current one', async t => {
  const a = await startFakeCloudServer(t), b = await startFakeCloudServer(t);
  const h = await setup(t, { localReady: false });
  await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: a.baseUrl, token: 'sk-fake-key-123456' });
  await h.call('mineru.settings.set', { baseUrl: b.baseUrl });
  await assert.rejects(h.call('mineru.settings.set', { acknowledge: true, endpoint: a.baseUrl }), error => error.code === 'endpoint-changed');
  assert.equal((await h.call('mineru.settings.get')).acknowledged, false);
  await assert.rejects(h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' }), error => error.code === 'no-ack');
  assert.equal((await h.call('mineru.settings.set', { acknowledge: true, endpoint: b.baseUrl })).acknowledged, true);
  assert.deepEqual([a.requests, b.requests], [[], []], 'nothing was sent to either endpoint');
});

/* A failing service may echo the key back in its error text. Wherever that text lands (the job's stage, a piece's error in the snapshot, the history,
   测试连接's answer), the key is taken out on StudyHub's side, whatever the client did. */
test("a key echoed in a failing service's words never reaches the job snapshot, the history or 测试连接", async t => {
  const key = 'LeakCanary-7f3e9a21b0c4d5e6';
  for (const fail of [
    { status: 401, code: 'A0202', msg: 'bad token {key}' },
    { status: 503, code: 503, msg: 'upstream down for {key}' },
    { status: 400, code: 'X9', msg: 'rejected {key}' },
    { status: 404, code: 404, msg: 'no route for {key}' },
  ]) {
    const cloud = await startFakeCloudServer(t, { fail });
    const h = await setup(t, { localReady: false });
    await h.call('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: key, acknowledge: true });
    const tested = await h.call('mineru.test');
    assert.equal(tested.ok, false, `HTTP ${fail.status}: 测试连接 does not pass`);
    if (fail.status === 404) assert.equal(tested.state, 'unavailable', 'a JSON 404 is not a valid key');
    assert.ok(!JSON.stringify(tested).includes(key), `HTTP ${fail.status}: 测试连接`);
    const started = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' });
    const failed = await h.settled(started.jobId);
    assert.equal(failed.status, 'failed');
    assert.ok(cloud.requests.some(r => r.auth === `Bearer ${key}`), 'the key did go to the service');
    assert.ok(!JSON.stringify(await h.call('snapshot')).includes(key), `HTTP ${fail.status}: snapshot`);
    assert.ok(!JSON.stringify(await h.call('mineru.history.list')).includes(key), `HTTP ${fail.status}: history`);
    // 接着做 shows each piece as the last run left it (its error included) before it fails again.
    await h.call('mineru.retry', { jobId: started.jobId });
    await h.settled(started.jobId);
    assert.ok(!JSON.stringify(await h.call('snapshot')).includes(key), `HTTP ${fail.status}: snapshot after 接着做`);
    assert.ok(!JSON.stringify(await h.call('mineru.history.list')).includes(key), `HTTP ${fail.status}: history after 接着做`);
  }
});
