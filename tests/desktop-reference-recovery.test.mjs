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
  await elsewhere.act('job.control', {});
  assert.equal(elsewhere.last(), 'x', 'job.control takes no such argument: no button that would do nothing');
});
