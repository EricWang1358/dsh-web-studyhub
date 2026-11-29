/* A reference sample a draft names is deleted: the draft's sample list cannot be edited on any screen, so continuing and repairing it were refused for good on a
   host with no main chat. There the error now carries one button that repeats the same call without the missing sample; DSH keeps its plain error. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudyService } from '../lib/service.js';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { loadUi } from './helpers/ui-module.mjs';
import { settleJob } from './helpers/wait.mjs';
import { mergedTranscript } from './helpers/merged-transcript.mjs';
import { sectionedModel } from './helpers/coverage-fixture.mjs';
import { pinStaged } from './helpers/staged-strategy.mjs';
import { SWITCH_MODES, switchOptions } from './helpers/runtime-switch.mjs';
import { stageSystem } from '../lib/prompt-order.js';

const m = await loadUi(`
  export { useAppCore } from './ui/app/use-app-core.js';
  export { createActRunner } from './ui/act-runner.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

const DESKTOP_HOST = { capabilities: { edition: 'desktop', chat: false, agentTasks: false, landing: false } };
const DSH_HOST = { capabilities: { edition: 'dsh', chat: true, agentTasks: true, landing: true } };

/** The app's own `call` on `host` (the one every page goes through), over `transport`. */
function appCall(transport, host) {
  let core;
  function Grab() { core = m.useAppCore(transport, host); return null; }
  renderToStaticMarkup(React.createElement(Grab));
  return core.call;
}

/** The app's single-flight act() over that call; `errors` is what the error slot was given. */
function runnerOn(call) {
  const errors = [];
  const runner = m.createActRunner(() => ({ call, refresh: async () => {}, epoch: () => 1, setBusy: () => {}, setError: (value) => { if (value) errors.push(value); }, holdMs: 0 }));
  return { act: runner.act, errors, last: () => errors.at(-1) };
}

async function draftWithDeletedSample(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-desktop-refs-'));
  const fake = createFakeModel({ latencyMs: 1 });
  const service = new StudyService(root, { coach: false, complete: (system, prompt, context) => fake(system, prompt, context) });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  const lesson = await service.call('source.add', { title: 'Lesson', text: 'Architecture includes principles guiding design and evolution.' });
  const sample = await service.call('source.add', { title: 'Sample paper', text: 'Sample question: which architecture is always best?' });
  const started = await service.call('generate', { sourceIds: [lesson.id], referenceSourceIds: [sample.id], count: 1, kind: 'flashcard' });
  const first = await service.call('job.wait', { jobId: started.jobId, timeoutSeconds: 30 });
  assert.equal(first.status, 'complete', first.stage);
  const draftOf = async () => (await service.call('export')).drafts.find((d) => d.id === first.draftId);
  await service.call('source.archive', { id: sample.id, archived: true });
  await service.call('source.remove', { id: sample.id, confirm: true });
  return { service, first, draftOf };
}

const askForMore = (service, draft) => service.call('draft.save', { deck: { ...draft, editorial: { ...draft.editorial, requested: (draft.editorial.requested || 1) + 1 } } });

test('desktop: continuing a draft whose sample is deleted offers 不用缺失的样题继续, and that button runs the same call to the end', async (t) => {
  const { service, first, draftOf } = await draftWithDeletedSample(t);
  const saved = await askForMore(service, await draftOf());
  const sent = [];
  const { act, last } = runnerOn(appCall((action, args) => { sent.push([action, args]); return service.call(action, args); }, DESKTOP_HOST));
  const results = [];
  await act('generate', { resumeDraftId: first.draftId, draftVersion: saved.draftVersion }, (result) => { results.push(result); });

  const offered = last();
  assert.equal(offered.action?.label, '不用缺失的样题继续', `the error slot got ${JSON.stringify(offered)}`);
  assert.match(offered.text, /所选的参考样题有的已删除或归档/);
  assert.doesNotMatch(offered.text, /主会话|DSH|allowMissingReferences/);

  await offered.action.run();
  assert.equal(sent.at(-1)[1].allowMissingReferences, true);
  assert.equal(results.length, 1, 'the page’s own follow-up runs after the retry');
  const done = await service.call('job.wait', { jobId: results[0].jobId, timeoutSeconds: 30 });
  assert.equal(done.status, 'complete', done.stage);
});

test('desktop: 交给后台修题 gets the same button, and a refusal from inside another step retries only the refused call', async (t) => {
  const { service, first, draftOf } = await draftWithDeletedSample(t);
  const draft = await draftOf();
  const saved = await service.call('draft.save', { deck: { ...draft, editorial: { ...draft.editorial, rejectedIssues: { [draft.cards[0].id]: ['解析不完整'] } } } });
  const sent = [];
  const call = appCall((action, args) => { sent.push([action, args]); return service.call(action, args); }, DESKTOP_HOST);
  const { act, last } = runnerOn(call);
  // 草稿页「先保存再接着做」: the first step succeeds and the refusal comes from the call made after it.
  await act('export', {}, async () => { await call('draft.repair', { id: first.draftId, draftVersion: saved.draftVersion }); });
  const offered = last();
  assert.equal(offered.action?.label, '不用缺失的样题继续', `the error slot got ${JSON.stringify(offered)}`);
  const before = sent.length;
  const job = await offered.action.run();
  assert.deepEqual(sent.slice(before).map(([action]) => action), ['draft.repair'], 'the step before it is not run again');
  assert.equal(sent.at(-1)[1].allowMissingReferences, true);
  await service.call('job.wait', { jobId: job.jobId || job.id, timeoutSeconds: 30 });
});

test('DSH keeps the plain error: no button, and the library’s message names the switch without naming a host', async (t) => {
  const { service, first, draftOf } = await draftWithDeletedSample(t);
  const saved = await askForMore(service, await draftOf());
  const { act, last } = runnerOn(appCall((action, args) => service.call(action, args), DSH_HOST));
  await act('generate', { resumeDraftId: first.draftId, draftVersion: saved.draftVersion });
  assert.equal(typeof last(), 'string');
  assert.match(last(), /^所选参考样题资料有 1 份已被删除或内容为空，无法按原样题出题。/);
  assert.match(last(), /allowMissingReferences: true/);
  assert.doesNotMatch(last(), /主会话|DSH/);
});

test('desktop: the button and its sentence have English; other errors, and calls that take no such argument, carry no button', async () => {
  const refusal = () => Promise.reject(Object.assign(new Error('x'), { code: 'reference-material-missing' }));
  m.setUiLanguage('en');
  try {
    const { act, last } = runnerOn(appCall(refusal, DESKTOP_HOST));
    await act('generate', {});
    assert.equal(last().action.label, 'Continue without the missing samples');
    assert.doesNotMatch(last().text, /[㐀-鿿]/);
  } finally { m.setUiLanguage('zh'); }
  const other = runnerOn(appCall(() => Promise.reject(new Error('别的错误')), DESKTOP_HOST));
  await other.act('generate', {});
  assert.equal(other.last(), '别的错误');
  const elsewhere = runnerOn(appCall(refusal, DESKTOP_HOST));
  for (const args of [{}, { jobId: 'j', action: 'resume' }, { jobId: 'j', action: 'set', patch: {} }]) {
    await elsewhere.act('job.control', args);
    assert.equal(elsewhere.last(), 'x', `job.control ${args.action || ''} takes no such argument: no button that would do nothing`);
  }
  const again = runnerOn(appCall(refusal, DSH_HOST));
  await again.act('job.control', { jobId: 'j', action: 'retry' });
  assert.equal(again.last(), 'x', 'DSH keeps the plain error on 接着做 too');
});

/* #1943: 接着做 on the 任务 page (job.control retry) continues the draft of a run that ended early, so it meets the same refusal when a sample is gone. */
const world = mergedTranscript({ recordings: 2, parts: 6, paragraphs: 4 });
const EFFORTS = { effortPlanning: 'follow', effortReview: 'follow', effortWriting: 'low', effortRepair: 'low' };
const TOTAL_MS = 20 * 60 * 1000;
/* The step a call asks for, whichever way its prompt is ordered (the runtime sends the sources first and the step's rules after them). */
const asksForAnswers = (system, prompt) => /^Prepare supported/.test(stageSystem(system, prompt));
/** A plain run of 6 that keeps its first batch of 4 and is then stopped by its time limit, with a sample paper that is then removed; `asked` is every call
    the model got. The limit is struck by hand, when the second batch is at the model and held there, so no speed of the machine decides what was kept. */
async function stoppedRunWithDeletedSample(t, mode) {
  const realTimeout = globalThis.setTimeout, limit = { on: true };
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const timer = realTimeout(fn, ms, ...rest);
    if (limit.on && ms === TOTAL_MS) limit.strike = () => { clearTimeout(timer); fn(); };
    return timer;
  };
  t.after(() => { globalThis.setTimeout = realTimeout; });
  const root = await mkdtemp(join(tmpdir(), 'study-desktop-retry-refs-'));
  const model = sectionedModel(), state = { hang: true, batches: 0 }, asked = [];
  const complete = async (system, prompt, context = {}) => {
    asked.push(`${context.stage || ''} ${system.slice(0, 40)}`);
    if (state.hang && asksForAnswers(system, prompt) && ++state.batches > 1) {
      await new Promise((_, reject) => { context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true }); realTimeout(limit.strike, 0); });
    }
    return model.complete(system, prompt, context);
  };
  const service = new StudyService(root, { coach: false, complete, ...switchOptions(mode, { complete, paths: ['generation'] }) });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await pinStaged(service);
  for (const source of world.sources) await service.call('source.add', { id: source.id, title: source.title, text: source.text, audio: source.audio });
  const sample = await service.call('source.add', { title: 'Sample paper', text: 'Sample question: which architecture is always best?' });
  const started = await service.call('generate', { sourceIds: world.sources.map((source) => source.id), referenceSourceIds: [sample.id], kind: 'quiz', count: 6,
    performance: { concurrency: 1, batchSize: 4, jobTimeoutMinutes: 20, fillRounds: 0, ...EFFORTS } });
  assert.equal((await settleJob(service, started.jobId)).status, 'failed');
  const draft = (await service.call('export')).drafts[0];
  assert.equal(draft.cards.length, 4, 'the first batch is kept');
  await service.call('source.archive', { id: sample.id, archived: true });
  await service.call('source.remove', { id: sample.id, confirm: true });
  state.hang = false;
  limit.on = false;
  return { service, jobId: started.jobId, draft, sample, asked };
}

/* The same three on both executors: the job table, and the unified runtime behind `runtime.pilot.generation`. */
for (const mode of SWITCH_MODES) test(`desktop (${mode}): 接着做 on the 任务 page offers 不用缺失的样题继续, and the button continues the same draft without redoing what it kept`, async (t) => {
  const { service, jobId, draft, asked } = await stoppedRunWithDeletedSample(t, mode);
  const sent = [], results = [];
  const { act, last } = runnerOn(appCall((action, args) => { sent.push([action, args]); return service.call(action, args); }, DESKTOP_HOST));
  const callsBefore = asked.length;
  await act('job.control', { jobId, action: 'retry' }, (reply) => { results.push(reply); });

  const offered = last();
  assert.equal(offered.action?.label, '不用缺失的样题继续', `the error slot got ${JSON.stringify(offered)}`);
  assert.equal(results.length, 0);
  assert.equal(asked.length, callsBefore, 'the refused 接着做 asked the model nothing');
  const kept = (await service.call('snapshot')).jobs.find((job) => job.id === jobId);
  assert.equal(kept.contract.actions.retry.available, true, '接着做 is still there after the refusal');

  await offered.action.run();
  assert.deepEqual([sent.at(-1)[0], sent.at(-1)[1].action, sent.at(-1)[1].allowMissingReferences], ['job.control', 'retry', true]);
  assert.equal(results.length, 1, 'the page’s own follow-up runs after the retry');
  const done = await settleJob(service, results[0].attemptId);
  assert.equal(done.status, 'complete', done.stage);
  const drafts = (await service.call('export')).drafts;
  assert.equal(drafts.length, 1, 'the same draft goes on');
  assert.deepEqual(drafts[0].cards.slice(0, 4).map((card) => card.id), draft.cards.map((card) => card.id), 'what was approved is kept, not made again');
  assert.deepEqual(drafts[0].editorial.generation.referenceSourceIds, [], 'the deleted sample is no longer named');
});

for (const mode of SWITCH_MODES) test(`job.control (${mode}) lets only the sample check through, and only when asked: without the switch 接着做 is refused, and another action ignores it`, async (t) => {
  const { service, jobId } = await stoppedRunWithDeletedSample(t, mode);
  for (const args of [{}, { allowMissingReferences: false }, { allowMissingReferences: 'true' }]) {
    await assert.rejects(service.call('job.control', { jobId, action: 'retry', ...args }), (error) => error.code === 'reference-material-missing', JSON.stringify(args));
  }
  await assert.rejects(service.call('job.control', { jobId, action: 'resume', allowMissingReferences: true }), (error) => error.code !== 'reference-material-missing');
});

for (const mode of SWITCH_MODES) test(`a coverage run (${mode}) that was stopped goes on without the missing sample the same way, through all its later rounds`, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-desktop-retry-rounds-'));
  const coverage = { roundLimit: 8, roundTimeoutMs: 120_000 };
  const model = sectionedModel(), state = { hang: false };
  const complete = async (system, prompt, context = {}) => {
    if (state.hang && asksForAnswers(system, prompt) && context.signal) await new Promise((_, reject) => { context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true }); });
    return model.complete(system, prompt, context);
  };
  const service = new StudyService(root, { coverage, complete, ...switchOptions(mode, { complete, paths: ['generation'] }) });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await pinStaged(service);
  service.light = async (system, prompt) => JSON.stringify({ sections: JSON.parse(prompt.split('\n\n')[0]).sections.map((item) => ({ id: item.id, importance: 3, kind: 'definition', reason: `Reason for ${item.title}` })) });
  for (const source of world.sources) await service.call('source.add', { id: source.id, title: source.title, text: source.text, audio: source.audio });
  const sample = await service.call('source.add', { title: 'Sample paper', text: 'Sample question: which architecture is always best?' });
  const first = await service.call('generate', { sourceIds: world.sources.map((source) => source.id), referenceSourceIds: [sample.id], coverageLevel: 'lean', kind: 'quiz' });
  assert.equal((await settleJob(service, first.jobId)).status, 'complete');
  const draft = (await service.call('export')).drafts[0];
  state.hang = true; coverage.roundTimeoutMs = 150;
  const top = await service.call('generate', { resumeDraftId: draft.id, draftVersion: draft.draftVersion, coverage: { autoComplete: false } });
  assert.equal((await settleJob(service, top.jobId, { timeoutMs: 30_000 })).status, 'failed');
  await service.call('source.archive', { id: sample.id, archived: true });
  await service.call('source.remove', { id: sample.id, confirm: true });
  state.hang = false; coverage.roundTimeoutMs = 120_000;
  await assert.rejects(service.call('job.control', { jobId: top.jobId, action: 'retry' }), (error) => error.code === 'reference-material-missing');
  const retried = await service.call('job.control', { jobId: top.jobId, action: 'retry', allowMissingReferences: true });
  const done = await settleJob(service, retried.attemptId);
  assert.equal(done.status, 'complete', done.stage);
  const after = (await service.call('export')).drafts;
  assert.equal(after.length, 1);
  assert.ok(draft.cards.every((card) => after[0].cards.some((item) => item.id === card.id)), 'the questions of the first rounds stay');
});
