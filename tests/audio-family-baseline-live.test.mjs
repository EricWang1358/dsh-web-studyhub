import test from 'node:test';
import assert from 'node:assert/strict';
import { admitSlot } from '../lib/jobs/scheduler.js';
import { writeSaved } from '../lib/live.js';
import { reportUsage } from '../lib/usage-scope.js';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { REPORTED, hostModel, letters, library } from './helpers/audio-family.mjs';
import { settleJob, until } from './helpers/wait.mjs';
import { SWITCH_MODE } from './helpers/audio-switch.mjs';

// On the runtime a class save (S2-6) is its own kind of job and D-4 is gone: its model calls are calls of the gateway, so the task shows their tokens
// and the steps are numbered by part like every other audio step; its announcement has its own wording (D-2). The correction of a class (S2-5) is one
// job of the console (D-12).
const RUNTIME = SWITCH_MODE === 'runtime';

/* S2-0 characterization of the live-class entries that are not live.start/stop themselves: live.save (quick and proofread), live.correct and
   live.correct.background (lib/contexts/audio/operations.js, lib/live-job.js, lib/live-correction.js). Covered elsewhere: the quick/proofread documents and
   course handling (live.test), batch coverage of the correction window (live-correction). */

const ID = 'saved-class-0001';
const SENTENCES = ['Transactions preserve consistency across related database changes.', 'Partitioning splits one big table into smaller physical pieces by a chosen key.'];
const calls = n => ({ uncachedInputTokens: n * REPORTED.uncachedInputTokens, outputTokens: n * REPORTED.outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0, calls: n });
async function savedClass(t, { sentences = SENTENCES, polished = false, ...options } = {}) {
  const log = [], notices = [];
  const lib = await library(t, { settings: { textProvider: 'host' }, complete: hostModel(log, options.model), notify: notice => notices.push(notice), ...options.library });
  await writeSaved(lib.root, { id: ID, title: 'Databases week 5', course: 'Databases', vocabulary: ['partition'], ...(polished ? { correction: { coveredThrough: sentences.length } } : {}),
    segments: sentences.map((en, index) => ({ id: index + 1, t: index * 5000, en, zh: `译：${en}`, zhState: 'done' })) });
  return { ...lib, log, notices };
}

test('#1161 failed question generation leaves no excerpt material', async t => {
  const lib = await savedClass(t, {
    library: { complete: async () => { throw Object.assign(new Error('Generation model refused'), { code: 'AUTH' }); } },
  });
  const queued = await lib.service.call('live.generate', { id: ID, segmentIds: [1, 2], count: 1 });
  assert.ok(queued.jobId);
  const stopped = await settleJob(lib.service, queued.jobId);
  assert.equal(stopped.status, 'failed');
  const state = await lib.state();
  assert.ok(!state.sources.some((source) => source.id === queued.sourceId));
  assert.ok(!(state.audioResults || []).some((source) => source.id === queued.sourceId));
});

test('#1161 keeps a live excerpt once a draft contains questions', async t => {
  const lib = await savedClass(t, { library: { complete: createFakeModel() } });
  const queued = await lib.service.call('live.generate', { id: ID, segmentIds: [1, 2], count: 1 });
  const done = await settleJob(lib.service, queued.jobId);
  assert.equal(done.status, 'complete', done.stage);
  const state = await lib.state();
  const source = state.sources.find((item) => item.id === queued.sourceId);
  assert.deepEqual(source.live, { sessionId: ID, segmentIds: [1, 2] });
  const draft = state.drafts.find((item) => item.id === done.draftId);
  assert.ok(draft.cards.length);
  assert.ok(draft.cards.some((card) => card.citations?.some((citation) => citation.sourceId === source.id)));
});

test('a live class that cannot be saved is refused before any job record, model request, inbox letter or ledger row', async t => {
  const empty = await savedClass(t, { sentences: [] });
  await assert.rejects(empty.service.call('live.save', { id: ID }), /这场实录没有内容/);
  await assert.rejects(empty.service.call('live.save', { id: 'unknown-class' }), /没有找到这场实录/);
  await assert.rejects(empty.service.call('live.save', { id: ID, proofread: true }), /这场实录没有内容/);
  await writeSaved(empty.root, { id: ID, title: 'Databases week 5', segments: [{ id: 1, t: 0, en: SENTENCES[0], zh: '译', zhState: 'done' }] });
  empty.service.runtime.liveSessions.unregister(empty.root, ID);
  const noModel = await empty.open({ complete: undefined });
  await assert.rejects(noModel.call('live.save', { id: ID, proofread: true }), /当前没有可用的生成模型/);
  await noModel.call('audio.settings.set', { textProvider: 'gemini' });
  await assert.rejects(noModel.call('live.save', { id: ID, proofread: true }), /还没有配置 Gemini API 密钥/);
  assert.deepEqual([empty.log, (await noModel.call('snapshot')).jobs, (await empty.state()).inbox, await empty.ledger()], [[], [], [], null]);
});

// A class the correction left without notes (the fake class here was never corrected) gets class notes from its transcript: the one model request of a quick save.
// (A class whose polish has not reached every sentence is saved by a job that finishes it first: tests/live-save-finish.test.mjs.)
test('quick save is synchronous: no job, no letter, no notice, one model request for the class notes; the same class saves to the same ids', async t => {
  const lib = await savedClass(t, { polished: true });
  const first = await lib.service.call('live.save', { id: ID });
  assert.deepEqual([first.proofread, first.sourceIds.length], [false, 2]);
  assert.match(first.noteSourceId, /^live-saved-cl-notes-[0-9a-f]{8}$/);
  assert.match(first.sourceIds[0], /^live-saved-cl-[0-9a-f]{8}$/);
  assert.deepEqual([(await lib.service.call('snapshot')).jobs, lib.log, lib.notices, (await lib.state()).inbox, await lib.ledger()], [[], ['notes'], [], [], calls(1)]);
  assert.deepEqual((await lib.service.call('live.save', { id: ID })).sourceIds, first.sourceIds);
  assert.deepEqual(lib.log, ['notes', 'notes']);
  const source = (await lib.state()).sources.find(item => item.id === first.sourceIds[0]);
  assert.deepEqual([source.audio.live, source.audio.proofread, source.courses, source.audio.sessionId], [true, false, ['Databases'], ID]);
});

test('proofread save is an audio-import job that waits on the transcription gate, books the daily ledger but not its own task usage, and reuses its source', async t => {
  const gate = { limit: 1, active: new Set(), waiting: [] };
  const lib = await savedClass(t, { library: { audioGate: gate } });
  let free; const held = admitSlot(gate, 'other-recording', new AbortController().signal, release => new Promise(resolve => { free = () => { release(); resolve(); }; }));
  await until(() => gate.active.has('other-recording'));
  const started = await lib.service.call('live.save', { id: ID, proofread: true });
  assert.deepEqual([started.status, started.queuedBehind], ['queued', 1], 'a text-only proofread still queues behind a transcription (unlike subtitles)');
  assert.deepEqual(lib.log, []);
  free(); await held;
  const done = await settleJob(lib.service, started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.deepEqual(lib.log, ['proofread', 'translate', 'title', 'notes'], 'the class notes are the fourth request: the class was never corrected, so it has none of its own');
  assert.deepEqual([done.type, done.filename, done.titleEn, done.sourceIds.length], [RUNTIME ? 'audio-live-save' : 'audio-import', 'Databases week 5', 'Coding Plans Get Pricier', 2]);
  assert.match(done.sourceIds[0], /^live-saved-cl-[0-9a-f]{8}$/);
  const state = await lib.state();
  for (const record of [state.sources, state.audioResults].map(rows => rows.find(item => item.id === done.sourceIds[0]))) {
    assert.equal(record.audio.textProvider, 'host');
    assert.equal(record.audio.textModel, null, 'a host proofread save must not claim the unused Gemini model');
  }
  // Unlike audio, subtitle and review jobs, nothing wraps the host call in withJobUsage: the ledger has the tokens, the task shows none.
  assert.deepEqual(await lib.ledger(), calls(4));
  assert.equal(done.tokenUsage, undefined);
  const view = (await lib.service.call('snapshot')).jobs.find(job => job.id === done.id);
  if (RUNTIME) {
    assert.deepEqual([view.contract.usage.tokens, view.contract.usage.calls], [440, 4]);
    assert.deepEqual(view.contract.calls.map(call => [call.stepKey, call.tokens]), [['proofread:1', 110], ['translate:1', 110], ['title:0', 110], ['notes:1', 110]]);
  } else {
    assert.deepEqual([view.contract.usage.tokens, view.contract.usage.tokenUsage, view.contract.usage.calls], [null, null, 4], 'unobserved usage is null, not zero tokens');
    assert.deepEqual(view.contract.calls.map(call => [call.stepKey, call.tokens]), [['proofread', null], ['translate', null], ['title', null], ['other', null]], 'the calls are listed (the class notes are an "other" step on the old path), their tokens are not observed');
  }
  assert.deepEqual(letters(await lib.state(), done.id), ['audio-result']);
  assert.match(lib.notices[0].summary, RUNTIME ? /^课堂「Databases week 5」已校对并保存为中英对照逐字稿$/ : /^音频「Databases week 5」已转写成中英对照逐字稿$/);
  const again = await settleJob(lib.service, (await lib.service.call('live.save', { id: ID, proofread: true })).jobId);
  assert.deepEqual([again.reused, again.sourceIds, lib.log.length], [true, done.sourceIds, 4]);
});

test('a failed proofread save is not recoverable after a restart; saving the class again reuses its checkpoints', async t => {
  const lib = await savedClass(t, { model: { failOn: (kind, n) => kind === 'translate' && n === 1 } });
  const failed = await settleJob(lib.service, (await lib.service.call('live.save', { id: ID, proofread: true })).jobId);
  assert.deepEqual([failed.status, failed.retryable, lib.log], ['failed', true, ['proofread', 'translate']]);
  assert.deepEqual(letters(await lib.state(), failed.id), ['audio-failed']);
  lib.service.runtime.liveSessions.unregister(lib.root, ID);
  const restarted = await lib.open();
  assert.deepEqual((await restarted.call('snapshot')).jobs, []);
  await assert.rejects(restarted.call('audio.retry', { jobId: failed.id }), /这个任务不能重试/);
  const again = await settleJob(restarted, (await restarted.call('live.save', { id: ID, proofread: true })).jobId);
  assert.equal(again.status, 'complete', again.stage);
  assert.deepEqual(lib.log, ['proofread', 'translate', 'translate', 'title', 'notes']);
});

test('live correction is not a job: it books the daily ledger and leaves no task, letter or notice (on the runtime it is one job, D-12)', async t => {
  const requests = [];
  const correction = async (_system, prompt, options) => {
    const input = JSON.parse(prompt); requests.push(RUNTIME ? 'live.correct' : options.task);
    reportUsage({ ...REPORTED });
    const last = input.items.at(-1).n;
    return JSON.stringify({ items: [], note: { text: '知识点', refs: [last] }, memory: { text: '课程摘要', refs: [last] }, followups: [] });
  };
  const lib = await savedClass(t, { library: { complete: correction, completeLight: correction } });
  const reply = await lib.service.call('live.correct', { id: ID });
  assert.equal(reply.status, 'ended');
  const session = lib.service.runtime.liveSessions.registered(lib.root, ID);
  await until(() => session.correction.snapshot().pending === 0 && !session.correction.snapshot().running);
  assert.deepEqual(requests, ['live.correct']);
  assert.deepEqual(await lib.ledger(), calls(1));
  if (RUNTIME) {
    // D-12 fixed: the correction of a class is a job of the console (visible, cancellable); it ends with the class's last pass and writes no letter.
    const [job] = (await lib.service.call('snapshot')).jobs;
    assert.deepEqual([job.type, job.title ?? job.contract.title, (await settleJob(lib.service, job.id)).status, job.contract.calls.length], ['audio-live-correction', '课堂校正 · Databases week 5', 'complete', 1]);
    assert.deepEqual([(await lib.state()).inbox, lib.notices], [[], []]);
  } else assert.deepEqual([(await lib.service.call('snapshot')).jobs, (await lib.state()).inbox, lib.notices], [[], [], []]);
  await lib.service.call('live.correct.background', { id: ID });
  assert.deepEqual(requests, ['live.correct'], 'nothing is pending in the background, so no request');
});
