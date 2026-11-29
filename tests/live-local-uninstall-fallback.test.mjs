import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { readAudioSettings } from '../lib/audio-settings.js';
import { localizeAppMessage } from '../lib/application-messages.js';
import { LIVE_LOCAL_MESSAGES } from '../lib/live-local-install-text.js';
import { fakeFetch, fakePins, liveLocalHome } from './helpers/live-local-fakes.mjs';
import { until } from './helpers/wait.mjs';

/* Two local transcription models can be installed (速度档 sense-voice, 质量档 whisper-turbo) and one is chosen. Removing the chosen one while the other is
   installed must not leave the choice pointing at a model that is gone: the other one is used (live class and voice answers read the same choice) and the
   settings show it. With none left the learner is told what to install, in both languages. Tiny stand-in files; nothing is downloaded. */

const HAN = /[\u3400-\u9fff]/;
const drives = async () => [{ root: 'C:\\', freeMb: 50_000, totalMb: 100_000, system: true }];

async function twoModels(t, { install = ['sense-voice', 'whisper-turbo'] } = {}) {
  const where = await liveLocalHome(t), fake = fakePins(), net = fakeFetch(fake.files);
  const pins = { ...fake.pins, platforms: { [`${process.platform}-x64`]: fake.pins.platforms['win32-x64'] } };
  const service = new StudyService(join(where.dir, 'library'), { WebSocket: class { constructor() { throw new Error('no Gemini socket'); } },
    liveLocal: { install: { platform: process.platform, arch: 'x64', pins, fetch: net.fetch, drives, freeMegabytes: async () => 50_000, checkEngine: async () => ({}), legacyModelFolders: [] } } });
  t.after(() => service.dispose?.());
  const call = (action, args) => service.call(action, args);
  const installModel = async (modelId) => {
    await call('live.local.install', { confirm: true, modelId, location: join(where.dir, 'Local', modelId) });
    await until(async () => (await call('live.local.status', { modelId })).status === 'complete', `${modelId} installed`);
  };
  for (const modelId of install) await installModel(modelId);
  return { call, installModel };
}
const chosen = async () => (await readAudioSettings()).liveLocalModel;
const readyNow = async call => (await call('audio.preflight', {})).liveLocal.ready;

test('W3-05: installing a model replaces an unavailable choice and preserves an installed choice', async t => {
  const { call, installModel } = await twoModels(t, { install: [] });
  await call('audio.settings.set', { liveLocalModel: 'sense-voice' });
  assert.equal(await readyNow(call), false);

  await installModel('whisper-turbo');
  assert.equal(await chosen(), 'whisper-turbo', 'the installer saves the available choice');
  assert.equal((await call('live.local.status', {})).selectedModelId, 'whisper-turbo');
  assert.equal(await readyNow(call), true);

  await installModel('sense-voice');
  assert.equal(await chosen(), 'whisper-turbo', 'the still-installed choice stays selected');
  assert.equal((await call('live.local.status', {})).selectedModelId, 'whisper-turbo');
  assert.deepEqual((await call('audio.preflight', {})).liveLocalModels, { 'sense-voice': true, 'whisper-turbo': true });
});

test('removing the chosen local model while the other is installed moves the choice to the other one, which a class and a voice answer then use', async t => {
  const { call } = await twoModels(t);
  await call('live.local.select', { modelId: 'whisper-turbo' });
  assert.equal(await chosen(), 'whisper-turbo');
  const removed = await call('live.local.uninstall', { confirm: true, modelId: 'whisper-turbo' });
  assert.equal(removed.removed, 1);
  assert.equal(await chosen(), 'sense-voice', 'the setting shows the model that is still there');
  assert.equal((await call('live.local.status', {})).selectedModelId, 'sense-voice');
  assert.equal(await readyNow(call), true, 'the readiness the live class and the voice answer both read');
  assert.deepEqual((await call('audio.preflight', {})).liveLocalModels, { 'sense-voice': true, 'whisper-turbo': false });
});

test('removing a model that is not the chosen one leaves the choice alone', async t => {
  const { call } = await twoModels(t);
  await call('live.local.select', { modelId: 'whisper-turbo' });
  await call('live.local.uninstall', { confirm: true, modelId: 'sense-voice' });
  assert.equal(await chosen(), 'whisper-turbo');
  assert.equal(await readyNow(call), true);
});

test('a choice that already points at a model that is gone is not a dead end: the installed one is used and shown', async t => {
  const { call } = await twoModels(t, { install: ['sense-voice'] });
  await call('audio.settings.set', { liveLocalModel: 'whisper-turbo' });
  assert.equal((await call('live.local.status', {})).selectedModelId, 'sense-voice', 'the card shows what will be used');
  assert.equal(await readyNow(call), true);
});

test('with no local model left the learner is told what to install, in both languages', async t => {
  const { call } = await twoModels(t, { install: ['sense-voice'] });
  await call('live.local.uninstall', { confirm: true, modelId: 'sense-voice' });
  assert.equal(await readyNow(call), false);
  const refused = await call('live.start', { title: 'Local class', provider: 'local' }).then(() => null, error => error.message);
  assert.ok(refused, 'the class is refused before any recording starts');
  assert.match(refused, /本地/);
  assert.doesNotMatch(localizeAppMessage(refused), HAN, 'English too');
  assert.doesNotMatch(localizeAppMessage(LIVE_LOCAL_MESSAGES.modelNeedsInstall), HAN);
  const status = await call('live.local.status', {});
  assert.deepEqual([status.ready, status.supported], [false, true]);
});
