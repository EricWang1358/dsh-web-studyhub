import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StudyService } from '../lib/service.js';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { convertHome } from '../lib/mineru-job.js';
import { LOCAL_MESSAGES } from '../lib/mineru-local.js';
import { MINERU_INSTALL_MESSAGES } from '../lib/mineru-install-text.js';
import { makePdf } from './helpers/pdf.mjs';
import { patientCli, readJsonFile, until, writeJsonFile } from './helpers/wait.mjs';
import { SWITCH_MODE, switchOptions } from './helpers/runtime-switch.mjs';

/* The local mineru route through the real service: detection, the explicit start step, page windows as one job in the shared job list, retry of only the
   failed window (a stopped service is started by the run), cancel, and the refusals before anything runs. The CLI is a fake. (Installing it is
   tests/mineru-install*.test.mjs.) */

// Direct node --test runs need the same provider-free environment as the project runner.
scrubProcessEnv();
const FAKE = fileURLToPath(new URL('./helpers/fake-mineru-cli.mjs', import.meta.url));
const han = /[㐀-鿿]/;

async function harness(t, { state = {}, noCli = false, pages = 120 } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'study-local-home-'));
  const root = await mkdtemp(join(tmpdir(), 'study-local-lib-'));
  const work = await mkdtemp(join(tmpdir(), 'study-local-fake-'));
  const before = { DSH_HOME: process.env.DSH_HOME, MINERU_BIN: process.env.MINERU_BIN };
  process.env.DSH_HOME = home; delete process.env.MINERU_BIN;
  const statePath = join(work, 'state.json'), logPath = join(work, 'log.jsonl');
  await writeFile(statePath, JSON.stringify({ version: '4.0.10', mode: 'managed', tier: 'basic', running: true, total: pages, modelsReady: true, ...state })); await writeFile(logPath, '');
  const env = { FAKE_MINERU_STATE: statePath, FAKE_MINERU_LOG: logPath };
  const cli = patientCli({ file: process.execPath, prefix: [FAKE], env });
  const clock = { time: 9_000_000 };
  // (`windowPages` is the seam for fixed local windows: these tests count windows of 50 pages; the adaptive plan has its own tests, tests/mineru-adaptive-*.test.mjs.)
  const service = new StudyService(root, { ...switchOptions(SWITCH_MODE, { paths: ['pdfConvert'] }), mineru: { now: () => clock.time, limits: { windowPages: 50 },
    local: { cli: noCli ? null : cli, home: work } } });
  const h = {
    home, root, work, service,
    call: (action, args) => service.call(action, args),
    set: async patch => writeJsonFile(statePath, { ...await readJsonFile(statePath), ...patch }),
    state: () => readJsonFile(statePath),
    log: async () => (await readFile(logPath, 'utf8')).split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } }),
    parses: async () => (await h.log()).filter(entry => entry.argv[0] === 'parse'),
    jobs: async () => (await service.call('snapshot')).jobs.filter(job => job.type === 'pdf-convert'),
    until,
    upload: async bytes => {
      const { uploadId, chunkBytes } = await service.call('mineru.upload.start', { name: 'Book.pdf', size: bytes.length });
      for (let offset = 0; offset < bytes.length; offset += chunkBytes) await service.call('mineru.upload.chunk', { uploadId, offset, data: bytes.subarray(offset, offset + chunkBytes).toString('base64') });
      await service.call('mineru.upload.finish', { uploadId });
      return uploadId;
    },
  };
  t.after(async () => {
    await service.dispose();
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return h;
}
const pagesArg = entry => entry.argv[entry.argv.indexOf('--pages') + 1];
async function filesUnder(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(path)); else found.push(path);
  }
  return found;
}

/* ---------- state ---------- */

test('mineru.local.status reports one honest state with its next step, from read-only calls', async t => {
  const missing = await harness(t, { noCli: true });
  assert.deepEqual(await missing.call('mineru.local.status').then(s => [s.state, s.next]), ['not-installed', 'install']);
  const fresh = await harness(t, { state: { mode: 'disabled', tier: 'flash', running: true, modelsReady: false } });
  const needs = await fresh.call('mineru.local.status');
  assert.deepEqual([needs.state, needs.next], ['needs-models', 'download-models']);
  assert.equal(needs.modelsMbByTier.basic, 800);
  assert.equal(needs.modelsMbByTier.standard, 2000);
  const stopped = await harness(t, { state: { running: false } });
  assert.deepEqual(await stopped.call('mineru.local.status').then(s => [s.state, s.next]), ['server-stopped', 'start-server']);
  // A stopped service cannot say how it is configured, so a never-configured one is also just "stopped" until it is started.
  const stoppedFresh = await harness(t, { state: { mode: 'disabled', tier: 'flash', running: false, modelsReady: false } });
  assert.deepEqual(await stoppedFresh.call('mineru.local.status').then(s => [s.state, s.next]), ['server-stopped', 'start-server']);
  const unread = await harness(t, { state: { running: true, configFails: true } });
  assert.deepEqual(await unread.call('mineru.local.status').then(s => [s.state, s.next]), ['unknown', 'recheck']);
  const ready = await harness(t);
  const status = await ready.call('mineru.local.status');
  assert.deepEqual([status.state, status.tier, status.version], ['ready', 'basic', '4.0.10']);
  assert.deepEqual(status.estimates, { basic: 1.6, standard: 2.5 });
  assert.equal(status.windowPages, 50);
  const argvs = (await ready.log()).map(entry => entry.argv[0]);
  assert.ok(argvs.every(name => ['--version', 'config', 'server'].includes(name)), `only read-only calls: ${argvs}`);
  assert.ok(!(await ready.log()).some(entry => entry.argv[1] === 'start'));
});

test('starting the stopped service is an explicit step; its failure is a plain message', async t => {
  const h = await harness(t, { state: { running: false } });
  assert.equal((await h.state()).running, false, 'detection did not start it');
  await h.call('mineru.local.status');
  assert.equal((await h.state()).running, false);
  const started = await h.call('mineru.local.start', {});
  assert.equal(started.state, 'ready');
  const broken = await harness(t, { state: { running: false, startFails: true } });
  await assert.rejects(broken.call('mineru.local.start', {}), /端口/);
  const fresh = await harness(t, { state: { mode: 'disabled', tier: 'flash', running: false, modelsReady: false } });
  const afterStart = await fresh.call('mineru.local.start', {});
  assert.deepEqual([afterStart.state, afterStart.next], ['needs-models', 'download-models'], 'only with the service up can its settings be read');
  const english = await harness(t, { state: { running: false, startFails: true } }).then(e => e.call('mineru.local.start', { uiLanguage: 'en' }).catch(error => error.message));
  assert.match(english, /could not start/);
});

test('#942 M1: a MinerU StudyHub did not install that cannot read its own settings: the start says so without a word about StudyHub\'s location, and StudyHub changes no permission there', async t => {
  const h = await harness(t, { state: { running: false, startSilentFail: true } });
  await h.set({ serverLogError: `PermissionError: [Errno 13] Permission denied: '${join(h.work, 'config.yaml').replace(/\\/g, '\\\\')}'` });
  const failure = await h.call('mineru.local.start', {}).catch(error => error);
  assert.ok(failure instanceof Error);
  assert.doesNotMatch(failure.message, /安装位置/, 'there is no StudyHub location to talk about');
  assert.match(failure.message, /它自己的配置文件夹/);
  const status = await h.call('mineru.local.status', { fresh: true });
  assert.deepEqual([status.lastError.code, status.lastError.file], ['home-permissions', 'config.yaml'], 'the code and the file stay: the card words them for another MinerU');
  assert.match(status.lastError.detail, /left the permissions of .* as they are/, 'the folder is not StudyHub\'s: nothing was changed there');
  const english = await h.call('mineru.local.start', { uiLanguage: 'en' }).catch(error => error.message);
  assert.doesNotMatch(english, han);
});

/* ---------- converting ---------- */

// The CLI can finish all three windows between two snapshots on a busy runner.
// Hold the first one until the real service has exposed its state, including on the English path.
async function startAtFirstWindow(h, args, uiLanguage = 'zh') {
  const release = join(h.work, 'finish-parse');
  await h.set({ finishSignal: release });
  try {
    const started = await h.call('mineru.import', { ...args, route: 'local' });
    await until(async () => (await h.parses())[0], 'the first parse process to start');
    const { jobs } = await h.call('snapshot', { uiLanguage });
    const active = jobs.find(job => job.type === 'pdf-convert' && job.id === started.jobId);
    assert.ok(active, 'the first window is visible in the shared job list');
    return { started, active };
  } finally {
    await writeFile(release, 'finish');
  }
}

test('a 120-page PDF is parsed locally in windows of 50 pages as one job, with nothing uploaded and no token', async t => {
  const h = await harness(t);
  const uploadId = await h.upload(await makePdf({ pages: 120 }));
  const plan = await h.call('mineru.plan', { uploadId });
  assert.deepEqual(plan.windows.map(piece => [piece.startPage, piece.endPage]), [[1, 50], [51, 100], [101, 120]]);
  assert.deepEqual(plan.localEstimateSeconds, { basic: 192, standard: 300 });
  const { started, active } = await startAtFirstWindow(h, { uploadId, courses: ['Databases'] });
  assert.equal(started.chunks.length, 3);
  assert.equal(active.phase, 'local');
  assert.deepEqual([active.chunk?.index, active.chunk?.count], [1, 3], 'says which piece of N it is on');
  const seen = [active.done];
  const finished = await h.until(async () => {
    const [job] = await h.jobs();
    if (job) seen.push(job.done);
    return job?.status === 'complete' ? job : null;
  }, 'the conversion');
  await h.call('job.wait', { jobId: finished.id, timeoutSeconds: 120 });
  assert.equal(finished.route, 'local');
  assert.equal(finished.sourceIds.length, 120);
  assert.ok(seen.every(done => [0, 50, 100, 120].includes(done)), `progress is windows completed, never a fake percentage inside a window: ${[...new Set(seen)]}`);
  const parses = await h.parses();
  assert.deepEqual(parses.map(pagesArg), ['1-50', '51-100', '101-120'], '--pages is always given, and consecutive');
  assert.ok(parses.every(entry => !entry.argv.includes('--remote') && entry.argv[entry.argv.indexOf('--tier') + 1] === 'basic'));
  const state = await h.call('snapshot');
  const sources = state.sources.filter(source => source.document?.converter === 'mineru');
  assert.equal(sources.length, 120);
  assert.deepEqual(sources[0].courses, ['Databases']);
  // The snapshot carries lengths; the stored text comes from the export.
  const stored = new Map((await h.call('export')).sources.map(item => [item.id, item.text]));
  assert.match(stored.get(sources[50].id), /第 51 页的正文/);
  assert.ok(!sources.some(source => /doc:5008352/.test(stored.get(source.id))), 'no broken image links');
  // The fake writes the same running title, two list lines and the page number on every page: they are left out, and the job and the history say so.
  assert.ok(!sources.some(source => /Chapter 1: Introduction|要点一/.test(stored.get(source.id))), 'the lines on every page are left out');
  assert.equal(finished.repeated.count, 480);
  assert.deepEqual(finished.repeated.lines[0], { text: 'Chapter 1: Introduction', pages: 120 });
  assert.ok(!finished.warnings.includes(LOCAL_MESSAGES.headerFooter), 'no caveat that the running lines stayed when they were left out');
  const [row] = (await h.call('mineru.history.list')).records;
  assert.equal(row.document.repeated.count, 480, 'the history row says what the document left out, as the library has it now');
  await h.call('materials.document.restoreRepeated', { documentId: finished.documentId });
  assert.equal((await h.call('mineru.history.list')).records[0].document.repeated, undefined, 'put back: the row says nothing more');
  assert.equal(state.inbox.items.filter(item => item.kind === 'pdf-result').length, 1);
  assert.deepEqual(await filesUnder(join(convertHome(h.root), 'jobs')), []);
  assert.deepEqual(await filesUnder(join(convertHome(h.root), 'uploads')), []);
});

test('blank pages and CRLF Markdown still give the right page count', async t => {
  const h = await harness(t, { state: { blank: [3], crlf: true }, pages: 6 });
  await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 6 })), route: 'local' });
  const job = await h.until(async () => { const [entry] = await h.jobs(); return entry?.status === 'complete' ? entry : null; }, 'the conversion');
  assert.equal(job.total, 6);
  const sources = (await h.call('snapshot')).sources.filter(source => source.document?.converter === 'mineru');
  assert.equal(sources.length, 5);
  assert.equal(sources[0].document.totalPages, 6);
  assert.deepEqual(job.skippedPages, [3]);
});

test('a window that fails stops the job; "接着做" redoes only that window and the ones after it', async t => {
  const h = await harness(t, { state: { failWindowsOnce: [51] } });
  await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 120 })), route: 'local' });
  const failed = await h.until(async () => { const [job] = await h.jobs(); return job?.status === 'failed' ? job : null; }, 'the failure');
  await h.call('job.wait', { jobId: failed.id, timeoutSeconds: 120 });
  assert.equal(failed.retryable, true);
  assert.match(failed.stage, /本地解析没有成功/);
  assert.equal(failed.done, 50, 'the first window still counts');
  assert.deepEqual((await h.parses()).map(pagesArg), ['1-50', '51-100']);
  await h.call('mineru.retry', { jobId: failed.id });
  await h.until(async () => (await h.jobs())[0]?.status === 'complete', 'the retry');
  assert.deepEqual((await h.parses()).map(pagesArg), ['1-50', '51-100', '51-100', '101-120'], 'window 1 is never parsed again');
  assert.equal((await h.call('snapshot')).sources.filter(source => source.document?.converter === 'mineru').length, 120);
});

test('the service dying mid-run is named, and 接着做 starts it again before it resumes', async t => {
  const h = await harness(t, { state: { dieOnFirst: 51 } });
  await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 120 })), route: 'local' });
  const failed = await h.until(async () => { const [job] = await h.jobs(); return job?.status === 'failed' ? job : null; }, 'the failure');
  assert.equal(failed.errorCode, 'server-stopped');
  assert.equal(failed.stage, LOCAL_MESSAGES.serverStopped);
  assert.equal((await h.call('mineru.local.status')).state, 'server-stopped');
  await h.set({ dieOnFirst: 0 });
  await h.call('mineru.retry', { jobId: failed.id });
  const resumed = await h.until(async () => { const [job] = await h.jobs(); return job?.status === 'complete' && job; }, 'the resumed run');
  assert.deepEqual((await h.parses()).map(pagesArg), ['1-50', '51-100', '51-100', '101-120']);
  assert.equal((await h.state()).running, true, 'the run started the service itself');
  assert.equal(resumed.service.state, 'running');
});

test('cancel stops the running window promptly, kills the process and cleans the temporary files', async t => {
  const h = await harness(t);
  const release = join(h.work, 'finish-parse');
  await h.set({ finishSignal: release });
  try {
    const { jobId } = await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 120 })), route: 'local' });
    const { pid } = await until(async () => (await h.parses())[0], 'the first parse process to start');
    await h.call('job.cancel', { jobId });
    const ended = await h.call('job.wait', { jobId, timeoutSeconds: 45 });
    assert.equal(ended.status, 'cancelled', 'cancellation finished while the parser was still held');
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.deepEqual(await filesUnder(join(convertHome(h.root), 'jobs')), []);
    assert.equal((await h.call('snapshot')).inbox.items.filter(item => item.kind.startsWith('pdf-')).length, 0);
  } finally {
    // Let a surviving fixture exit even if a cancellation or cleanup assertion fails.
    await writeFile(release, 'finish');
  }
});

test('the local route is refused, before anything runs, unless MinerU is set up (a stopped service is fine: the run starts it)', async t => {
  const none = await harness(t, { noCli: true });
  await assert.rejects(none.call('mineru.import', { uploadId: await none.upload(await makePdf({ pages: 3 })), route: 'local' }), error => error.message === MINERU_INSTALL_MESSAGES.notInstalled);
  const fresh = await harness(t, { state: { mode: 'disabled', tier: 'flash', running: true } });
  await assert.rejects(fresh.call('mineru.import', { uploadId: await fresh.upload(await makePdf({ pages: 3 })), route: 'local' }), error => error.message === MINERU_INSTALL_MESSAGES.notInstalled);
  assert.deepEqual(await fresh.parses(), []);
  const unread = await harness(t, { state: { running: true, configFails: true } });
  await assert.rejects(unread.call('mineru.import', { uploadId: await unread.upload(await makePdf({ pages: 3 })), route: 'local' }), error => error.message === LOCAL_MESSAGES.unreadable);
  await assert.rejects(fresh.call('mineru.import', { uploadId: await fresh.upload(await makePdf({ pages: 3 })), route: 'nonsense' }), /route/);
});

test('"auto" and no route both convert locally when local is ready; cloud without key is refused cleanly', async t => {
  const h = await harness(t, { pages: 3 });
  await h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'auto' });
  await h.until(async () => (await h.jobs())[0]?.status === 'complete', 'the local conversion');
  assert.equal((await h.jobs())[0].route, 'local');
  await assert.rejects(h.call('mineru.import', { uploadId: await h.upload(await makePdf({ pages: 3 })), route: 'cloud' }), error => error.code === 'no-token');
});

test('the local route in English: no Chinese in stages, notes or status', async t => {
  const h = await harness(t);
  const { active } = await startAtFirstWindow(h, { uploadId: await h.upload(await makePdf({ pages: 120 })) }, 'en');
  const texts = new Set([active.stage, ...(active.warnings || [])]);
  await h.until(async () => {
    const job = (await h.call('snapshot', { uiLanguage: 'en' })).jobs.find(entry => entry.type === 'pdf-convert');
    if (job) { texts.add(job.stage); for (const warning of job.warnings || []) texts.add(warning); }
    return job?.status === 'complete';
  }, 'the conversion');
  assert.ok(texts.size >= 2);
  for (const text of texts) assert.doesNotMatch(text, han, text);
  assert.ok([...texts].some(text => /converting locally/.test(text)));
});
