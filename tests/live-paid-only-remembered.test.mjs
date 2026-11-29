import test from 'node:test';
import assert from 'node:assert/strict';
import { readSaved, writeSaved } from '../lib/live.js';
import { NO_PAID_KEY } from '../lib/audio-settings.js';
import { geminiTextFake, library } from './helpers/audio-family.mjs';
import { settleJob, until } from './helpers/wait.mjs';

/* 课堂实录 「只用付费密钥」 is a promise about one recording. It is remembered with the recording, so 接着录, 重试翻译, 保存为资料 and 校对后保存 keep it after a
   refresh or from the history, and when no paid key is there any more the learner is told before a single request is sent (NO_PAID_KEY, the words the
   first start uses). Every key is fake; nothing leaves the process. */

const FREE = 'AIzaLiveFreeKey_00000000000000001', PAID = 'AIzaLivePaidKey_00000000000000002';
const ID = 'paid-only-class-0001';
const SENTENCE = 'Transactions preserve consistency across related database changes.';

/* The browser's WebSocket stand-in: the key the class connected with is in the address. */
class FakeSocket {
  static instances = [];
  constructor(url) {
    this.readyState = 0; this.listeners = {}; this.key = new URL(url).searchParams.get('key');
    FakeSocket.instances.push(this);
    setTimeout(() => { this.onSend = message => { if (message.setup) this.say({ setupComplete: {} }); }; this.readyState = 1; this.emit('open'); }, 0);
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  emit(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); }
  send(data) { this.onSend?.(JSON.parse(data)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; setTimeout(() => this.emit('close', { code: 1000, reason: '' }), 0); }
  say(message) { this.emit('message', { data: JSON.stringify(message) }); }
}

/** Text over Gemini HTTP, answering live translation and the proofread-save steps, and noting which key every request carried. */
function recordingFetch(keys) {
  const inner = geminiTextFake([]);
  return async (url, init = {}) => {
    keys.push(init.headers?.['x-goog-api-key']);
    const body = JSON.parse(init.body), prompt = body.contents[0].parts[0].text;
    let payload = null; try { payload = JSON.parse(prompt); } catch { /* not a live batch */ }
    if (Array.isArray(payload?.items) && payload.items[0]?.en !== undefined)
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ items: payload.items.map(item => ({ n: item.n, zh: `译：${item.en}` })) }) }] } }], usageMetadata: {} }));
    return inner(url, init);
  };
}

async function classLibrary(t, { paidOnly = true, keys = { freeKey: FREE, paidKey: PAID }, segments, correction } = {}) {
  const used = [];
  const lib = await library(t, { fetch: recordingFetch(used), WebSocket: FakeSocket, settings: { textProvider: 'gemini', ...keys } });
  await writeSaved(lib.root, { id: ID, title: 'Databases week 5', course: 'Databases', vocabulary: [], paidOnly, ...(correction ? { correction } : {}),
    segments: segments ?? [{ id: 1, t: 0, en: SENTENCE, zh: '', zhState: 'pending' }] });
  FakeSocket.instances.length = 0;
  return { ...lib, used };
}
const dropPaidKey = lib => lib.service.call('audio.settings.set', { paidKey: '' });

test('接着录 of a paid-only class stays on the paid key without being told again, and says so when the paid key is gone', async t => {
  const lib = await classLibrary(t);
  await lib.service.call('live.get', { id: ID });
  await lib.service.call('live.start', { resumeId: ID });
  assert.deepEqual(FakeSocket.instances.map(socket => socket.key), [PAID], 'the resumed class connects with the paid key only');
  await lib.service.call('live.stop', { id: ID });
  await until(() => !lib.service.runtime.liveSessions.registered(lib.root, ID)?.active);
  assert.equal((await readSaved(lib.root, ID)).paidOnly, true, 'the promise is still written with the class');
  await dropPaidKey(lib);
  FakeSocket.instances.length = 0;
  await assert.rejects(lib.service.call('live.start', { resumeId: ID }), new RegExp(NO_PAID_KEY));
  assert.deepEqual(FakeSocket.instances, [], 'nothing was opened');
});

test('重试翻译 of a paid-only class sends nothing to the free key, and says so when the paid key is gone', async t => {
  const lib = await classLibrary(t);
  await lib.service.call('live.retry', { id: ID });
  await until(async () => (await lib.service.call('live.get', { id: ID })).segments[0].zhState === 'done');
  assert.ok(lib.used.length > 0);
  assert.deepEqual([...new Set(lib.used)], [PAID]);
  const gone = await classLibrary(t, { keys: { freeKey: FREE, paidKey: '' } });
  await assert.rejects(gone.service.call('live.retry', { id: ID }), new RegExp(NO_PAID_KEY));
  assert.deepEqual(gone.used, [], 'no request was sent');
});

test('保存为资料 of a paid-only class makes its notes on the paid key, and says so when the paid key is gone', async t => {
  const done = { segments: [{ id: 1, t: 0, en: SENTENCE, zh: '译', zhState: 'done' }], correction: { coveredThrough: 1 } };
  const lib = await classLibrary(t, done);
  const saved = await lib.service.call('live.save', { id: ID });
  assert.ok(saved.noteSourceId, 'the class notes were made');
  assert.ok(lib.used.length > 0);
  assert.deepEqual([...new Set(lib.used)], [PAID]);
  const gone = await classLibrary(t, { ...done, keys: { freeKey: FREE, paidKey: '' } });
  const kept = await gone.service.call('live.save', { id: ID });
  assert.equal(kept.noteSourceId, null, 'no notes without the paid key');
  assert.equal(kept.notesProblem, NO_PAID_KEY, 'the learner is told why');
  assert.ok(kept.sourceIds.length > 0, 'the transcript is still saved: a class that has ended is never refused');
  assert.deepEqual(gone.used, [], 'no request was sent');
});

test('校对后保存 of a paid-only class stays on the paid key without being told again, and says so when the paid key is gone', async t => {
  const lib = await classLibrary(t, { segments: [{ id: 1, t: 0, en: SENTENCE, zh: '译', zhState: 'done' }] });
  const started = await lib.service.call('live.save', { id: ID, proofread: true });
  const done = await settleJob(lib.service, started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.ok(lib.used.length > 0);
  assert.deepEqual([...new Set(lib.used)], [PAID]);
  const gone = await classLibrary(t, { keys: { freeKey: FREE, paidKey: '' }, segments: [{ id: 1, t: 0, en: SENTENCE, zh: '译', zhState: 'done' }] });
  await assert.rejects(gone.service.call('live.save', { id: ID, proofread: true }), new RegExp(NO_PAID_KEY));
  assert.deepEqual([gone.used, (await gone.service.call('snapshot')).jobs], [[], []], 'no request and no job');
});

test('a class that was not paid-only is not held back, and an explicit choice still wins over what the class remembers', async t => {
  const free = await classLibrary(t, { paidOnly: false, keys: { freeKey: FREE, paidKey: '' }, segments: [{ id: 1, t: 0, en: SENTENCE, zh: '', zhState: 'pending' }] });
  await free.service.call('live.retry', { id: ID });
  await until(async () => (await free.service.call('live.get', { id: ID })).segments[0].zhState === 'done');
  assert.deepEqual([...new Set(free.used)], [FREE]);
  const strict = await classLibrary(t, { paidOnly: false, segments: [{ id: 1, t: 0, en: SENTENCE, zh: '译', zhState: 'done' }] });
  const started = await strict.service.call('live.save', { id: ID, proofread: true, paidOnly: true });
  assert.equal((await settleJob(strict.service, started.jobId)).status, 'complete');
  assert.deepEqual([...new Set(strict.used)], [PAID], 'ticking the box for this save is honoured');
});
