import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { markerSettingsPath } from '../lib/marker-settings.js';
import { mineruInstallStatePath } from '../lib/mineru-install.js';
import { mineruSettingsPath } from '../lib/contexts/audio/mineru-settings.js';
import { assistantDoors } from './helpers/assistant-door.mjs';
import { until } from './helpers/wait.mjs';

/* The Settings-only boundary of the assistant's study_workspace tool (S5-0 defect D-10, docs/plans/unified-job-runtime/s5-0-nonmodel-baseline.md).
   Choosing which program StudyHub runs, installing or removing software (Marker, the one-click local MinerU) and stopping the local MinerU service
   are the learner's own clicks in Settings. Status, plan and history reads, and the imports that use what the learner set up, stay with the
   assistant. Cloud PDF conversion is opt-in in Settings: the assistant can neither change MinerU settings nor bypass mode: 'local' with route: 'cloud'. */

const exists = file => stat(file).then(() => true, () => false);
const finished = async (h, jobId) => until(async () => {
  const job = await h.assistant('job.wait', { jobId, timeoutSeconds: 30 });
  return !['queued', 'running', 'cancelling'].includes(job.status) && job;
}, `job ${jobId} to end`, { timeoutMs: 240_000, intervalMs: 0 });

const SETTINGS_ONLY = {
  'marker.settings.set': [{ command: process.execPath }],
  'marker.install.start': [{ confirm: true }],
  'marker.install.uninstall': [{ confirm: true }],
  'mineru.settings.set': [{ mode: 'cloud', baseUrl: 'https://example.com/v4', token: 'sk-12345678', acknowledge: true }],
  'mineru.install.start': [{ confirm: true }, { confirm: true, location: 'D:\\StudyHub\\MinerU', tier: 'standard' }],
  'mineru.install.uninstall': [{ confirm: true }],
  'mineru.local.stop': [{}],
};

test('the assistant cannot choose the program StudyHub runs, install or uninstall software, or stop the local MinerU; nothing is written and nothing runs', async t => {
  const h = await assistantDoors(t, { mineru: { version: '4.0.10', total: 3, running: true, mode: 'managed', tier: 'basic', modelsReady: true } });
  for (const [action, payloads] of Object.entries(SETTINGS_ONLY))
    for (const args of [...payloads, undefined])
      await assert.rejects(h.assistant(action, args), /is not available to the assistant: .*the learner does (it|that) in Settings/, `${action} ${JSON.stringify(args)}`);
  // A payload that is not even JSON is refused the same way: the action name alone decides.
  for (const action of Object.keys(SETTINGS_ONLY))
    await assert.rejects(h.assistantRaw(action, '{not json'), /not available to the assistant/, action);
  assert.equal(await exists(markerSettingsPath()), false, 'no Marker program path was saved');
  assert.equal(await exists(mineruInstallStatePath()), false, 'no MinerU install was started');
  assert.equal(await exists(join(h.dirs.dshHome, 'studyhub', 'mineru')), false, 'no install folder was made');
  assert.equal((await h.mineruState()).running, true, 'the local MinerU service was not stopped');
  assert.deepEqual(await h.spawns(), [], 'no program was started');
  // The old setup flow stays gone for the assistant too.
  for (const action of ['mineru.local.setup', 'mineru.local.setup.status'])
    await assert.rejects(h.assistant(action, {}), /Unknown|not available/i, action);
  // 检测并保存 asks marker.local.status about a path before it is saved: that start-a-program-of-my-choice form is the panel's, not the assistant's.
  for (const args of [{ command: process.execPath }, { command: '' }, { command: 42 }])
    await assert.rejects(h.assistant('marker.local.status', args), /marker\.local\.status with a command is not available to the assistant/, JSON.stringify(args));
  assert.deepEqual(await h.spawns(), [], 'asking about a path started nothing');
  // Stopping another MinerU on the way to a start is the learner's too (like mineru.local.stop); a plain start stays the assistant's (a conversion starts it anyway).
  for (const args of [{ stopExternal: true }, { restart: true, stopExternal: true }])
    await assert.rejects(h.assistant('mineru.local.start', args), /mineru\.local\.start with stopExternal is not available to the assistant: .*the learner does that in Settings/, JSON.stringify(args));
  assert.deepEqual(await h.spawns(), [], 'nothing was stopped or started');
  // With no program chosen, Marker is simply not found: nothing the assistant sent was kept.
  assert.equal((await h.assistant('marker.local.status')).state, 'not-installed');
  await assert.rejects(h.assistant('marker.import', { path: h.files.pdf }), /Marker/);
  assert.ok((await h.spawns()).every(spawn => spawn.role !== 'marker'), 'no Marker program ran');
});

test('status, plan and history reads stay with the assistant, and they only read', async t => {
  const h = await assistantDoors(t);
  assert.deepEqual(await h.assistant('marker.settings.get'), { command: '' });
  assert.equal((await h.assistant('marker.local.status')).state, 'not-installed');
  assert.equal((await h.assistant('marker.install.status')).status, 'idle');
  assert.equal((await h.assistant('mineru.install.status')).status, 'idle');
  const local = await h.assistant('mineru.local.status');
  assert.equal(local.state, 'needs-models', 'the local MinerU answered its read-only status');
  assert.equal(local.origin, 'env', 'the MinerU of MINERU_BIN, not an install of StudyHub');
  assert.equal((await h.assistant('mineru.plan', { path: h.files.pdf })).pages, 3);
  assert.ok(Array.isArray((await h.assistant('mineru.history.list')).records));
  const commands = (await h.spawns()).map(spawn => spawn.args.join(' '));
  assert.ok(commands.length > 0, 'the local status really asked the program');
  assert.deepEqual(commands.filter(command => !/^(--version|server status|config get )/.test(command)), [], 'only read-only MinerU commands ran');
  assert.equal((await h.mineruState()).mode, 'disabled');
  assert.equal(await exists(markerSettingsPath()), false);
  assert.equal(await exists(mineruInstallStatePath()), false);
  // A MinerU that is not set up is refused before anything is read, with the one place to fix it; cloud bypass while mode is local is refused at the boundary.
  await assert.rejects(h.assistant('mineru.import', { path: h.files.pdf }), /一键安装/);
  await assert.rejects(h.assistant('mineru.import', { path: h.files.pdf, route: 'cloud' }), /mineru\.import with route: "cloud" is not available to the assistant/);
});

test('the assistant cannot bypass learner mode: "local" with mineru.import { route: "cloud" } even after a Key and upload consent were previously saved', async t => {
  const h = await assistantDoors(t, { mineru: { version: '4.0.10', total: 3, running: true, mode: 'managed', tier: 'basic', modelsReady: true } });
  // Learner previously configured cloud Key + upload consent, then switched back to local mode.
  await h.panel('mineru.settings.set', { mode: 'cloud', baseUrl: 'https://parser.example.com/api/v4', token: 'sk-saved-learner-key-1234', acknowledge: true });
  await h.panel('mineru.settings.set', { mode: 'local' });
  assert.equal((await h.assistant('mineru.settings.get')).mode, 'local');

  await assert.rejects(
    h.assistant('mineru.import', { path: h.files.pdf, route: 'cloud' }),
    /mineru\.import with route: "cloud" is not available to the assistant while MinerU mode is local/,
  );
  assert.deepEqual(await h.spawns(), [], 'refused before spawning anything');
});

test('what the learner sets in Settings is what the assistant\'s imports use: the chosen Marker program converts, and the ready local MinerU parses', async t => {
  const h = await assistantDoors(t, { mineru: { version: '4.0.10', total: 3, running: true, mode: 'managed', tier: 'basic', modelsReady: true } });
  await h.panel('marker.settings.set', { command: h.program });
  assert.equal((await h.assistant('marker.local.status')).state, 'ready');
  const marker = await h.assistant('marker.import', { path: h.files.pdf, course: 'Probe' });
  assert.equal((await finished(h, marker.jobId)).status, 'complete');
  const conversions = (await h.spawns()).filter(spawn => spawn.role === 'marker' && spawn.args.includes('--page_range'));
  assert.equal(conversions.length, 1);
  assert.equal(conversions[0].program, h.program, 'the program the learner chose in Settings did the conversion');

  assert.equal((await h.assistant('mineru.local.status')).state, 'ready');
  // Without a route the import is local: the default that used to send a PDF to the cloud.
  const mineru = await h.assistant('mineru.import', { path: h.files.pdf, course: 'Probe' });
  assert.equal((await finished(h, mineru.jobId)).status, 'complete');
});

/* A cloud conversion goes on in the cloud at the assistant's request only while the learner's saved mode is cloud, as its import does: mineru.retry, and
   job.control retry (with runtime.pilot.pdfConvert it never reaches mineru.retry), of a job whose manifest uploads are refused with the mode on local,
   before anything is sent. mineru.retry {route: 'local'} (改用本机) stays the assistant's. The learner's own 接着做 is not held to the mode
   (tests/mineru-cloud-route.test.mjs). The fake endpoint refuses every key, so a cloud run fails at once and each request it got is counted. */
async function refusingEndpoint(t) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 'A0202', msg: 'invalid token' }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v4`, requests };
}

const CLOUD_RETRY_REFUSED = /is not available to the assistant while MinerU mode is local: .*mineru\.retry \{ jobId, route: "local" \}/;

for (const runtime of [false, true]) {
  test(`the assistant cannot continue a cloud conversion in the cloud while the learner's mode is local: mineru.retry and job.control retry are refused, nothing is sent, 改用本机 is allowed (runtime=${runtime})`, async t => {
    const cloud = await refusingEndpoint(t);
    const h = await assistantDoors(t, { mineru: { version: '4.0.10', total: 3, running: true, mode: 'managed', tier: 'basic', modelsReady: true },
      config: runtime ? { runtime: { pilot: { pdfConvert: true } } } : {} });
    await h.panel('mineru.settings.set', { mode: 'cloud', baseUrl: cloud.baseUrl, token: 'sk-fake-key-123456', acknowledge: true });
    // With the mode on cloud the assistant's import (no route) is a cloud one; it fails on the key.
    const started = await h.assistant('mineru.import', { path: h.files.pdf, course: 'Probe' });
    assert.equal(started.route, 'cloud');
    assert.equal((await finished(h, started.jobId)).status, 'failed');
    assert.ok(cloud.requests.length > 0, 'the cloud run did reach the endpoint');

    // Still on cloud: the assistant's retry is the learner's setting at work, so it is not refused (and fails on the key again).
    const sentBefore = cloud.requests.length;
    await h.assistant('mineru.retry', { jobId: started.jobId });
    assert.equal((await finished(h, started.jobId)).status, 'failed');
    assert.ok(cloud.requests.length > sentBefore, 'with the mode on cloud the retry went to the endpoint');

    await h.panel('mineru.settings.set', { mode: 'local' });
    const sent = cloud.requests.length;
    await assert.rejects(h.assistant('mineru.retry', { jobId: started.jobId }), CLOUD_RETRY_REFUSED);
    await assert.rejects(h.assistant('job.control', { jobId: started.jobId, action: 'retry' }), CLOUD_RETRY_REFUSED);
    assert.equal(cloud.requests.length, sent, 'nothing was sent after the mode went back to local');
    assert.equal((await h.assistant('job.status', { jobId: started.jobId })).status, 'failed', 'the job stays as it was');

    // 改用本机 converts it on this computer.
    const switched = await h.assistant('mineru.retry', { jobId: started.jobId, route: 'local' });
    const done = await finished(h, switched.jobId);
    assert.deepEqual([done.status, done.route], ['complete', 'local']);
    assert.equal(cloud.requests.length, sent);
  });
}

test("MinerU settings written by a newer version stop only the cloud: local imports, the assistant's included, still convert, and the file is left as it was", async t => {
  const h = await assistantDoors(t, { mineru: { version: '4.0.10', total: 3, running: true, mode: 'managed', tier: 'basic', modelsReady: true } });
  const target = mineruSettingsPath(), future = JSON.stringify({ version: 99, mode: 'cloud', futureField: true });
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, future);
  // An unreadable file is no consent: a cloud route is refused as if the mode were local, before anything is read or sent.
  await assert.rejects(h.assistant('mineru.import', { path: h.files.pdf, route: 'cloud' }), /mineru\.import with route: "cloud" is not available to the assistant/);
  await assert.rejects(h.panel('mineru.import', { path: h.files.pdf, route: 'cloud' }), { code: 'unsupported-store-version' });
  const explicit = await h.assistant('mineru.import', { path: h.files.pdf, route: 'local', course: 'Probe' });
  assert.equal((await finished(h, explicit.jobId)).status, 'complete');
  // The learner's own import (the panel's library) without a route: the local default, unaffected too.
  const plain = await h.panel('mineru.import', { path: h.files.pdf, course: 'Probe' });
  const ended = await until(async () => { const job = await h.panel('job.wait', { jobId: plain.jobId, timeoutSeconds: 30 }); return !['queued', 'running', 'cancelling'].includes(job.status) && job; },
    'panel job to end', { timeoutMs: 240_000, intervalMs: 0 });
  assert.deepEqual([ended.status, ended.route], ['complete', 'local']);
  assert.equal(await readFile(target, 'utf8'), future, 'the newer file is untouched');
});
