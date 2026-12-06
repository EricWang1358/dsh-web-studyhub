/* 翻译本页 / 翻译本章 as an ordinary background job (generation.translation.*): the job table, queue, cancel controller, usage
   scope, token estimate, session notice and inbox letter every other generation job uses. Paragraph by paragraph in bounded
   batches, paragraphs that already have a translation are skipped, one job per page, progress n/m, a stop that keeps what was
   translated. Fake model, no network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { translateWaves } from '../lib/contexts/generation/translation/waves.js';
import { translationControl } from '../lib/job-control.js';
import { reportUsage } from '../lib/usage-scope.js';
import { SWITCH_MODE, switchOptions } from './helpers/runtime-switch.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const deferred = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };
async function waitFor(check, label = 'condition') {
  for (let i = 0; i < 600; i++) { const value = await check(); if (value) return value; await sleep(10); }
  throw new Error(`Timed out waiting for ${label}`);
}

const lines = Array.from({ length: 14 }, (_, index) => `Paragraph number ${index} explains one more consequence of the architecture in some detail.`);
const markdown = `# Notes\n\n${lines.join('\n\n')}\n`;
const zh = text => `译文：${'字'.repeat(Math.ceil(text.replace(/\s/g, '').length * 0.5))}`;
const en = text => `Translation: ${'word '.repeat(Math.ceil(text.replace(/\s/g, '').length * 3 / 5))}`.trim();

function gatedModel() {
  const control = { calls: [], gates: new Map(), signals: [], inFlight: 0, peak: 0, usage: false, failWith: null, delay: 0, say: zh };
  control.complete = async (system, prompt, options = {}) => {
    const data = JSON.parse(prompt), number = control.calls.length;
    control.calls.push(data); control.signals.push(options.signal);
    control.inFlight += 1; control.peak = Math.max(control.peak, control.inFlight);
    try {
      const gate = control.gates.get(number);
      if (gate) await new Promise((resolve, reject) => { gate.promise.then(resolve); options.signal?.addEventListener('abort', () => reject(options.signal.reason), { once: true }); });
      if (control.delay) await sleep(control.delay);
      options.signal?.throwIfAborted();
      if (control.failWith) throw new Error(control.failWith);
      if (control.usage) reportUsage({ uncachedInputTokens: 500, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 });
      return JSON.stringify({ translations: data.passages.map(passage => ({ id: passage.id, text: control.say(passage.text) })) });
    } finally { control.inFlight -= 1; }
  };
  return control;
}

async function fixture(t, { model = gatedModel(), notices = [], language = 'zh', noModel = false, body = markdown } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'translation-jobs-'));
  const runtime = createStudyRuntime(root, { ...(noModel ? {} : { complete: model.complete, ...switchOptions(SWITCH_MODE, { complete: model.complete, paths: ['translation'] }) }), notify: message => notices.push(message), language });
  // The runtime is disposed first (a stopped job may still be writing a shard), then the folder goes, with retries for a slow filesystem.
  t.after(async () => { await runtime.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const imported = await runtime.call('materials.document.import', { filename: 'notes.md', dataBase64: Buffer.from(body).toString('base64') });
  const source = imported.document.sources[0];
  const scope = { sourceIds: [source.id] };
  const list = async () => (await runtime.call('materials.translation.list', { documentId: imported.documentId })).items;
  const status = async jobId => (await runtime.call('job.wait', { jobId, timeoutSeconds: 1 }));
  return { root, runtime, model, notices, imported, source, scope, list, status };
}
const wait = (f, jobId) => f.runtime.call('job.wait', { jobId, timeoutSeconds: 30 });

test('the price comes first: an estimate makes no job and no model call, and says how much is left to do', async t => {
  const f = await fixture(t, { noModel: true });
  const priced = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, estimate: true });
  assert.equal(priced.status, 'estimate');
  assert.equal(priced.modelAvailable, false);
  assert.equal(priced.counts.toTranslate, 15, 'the title and the fourteen paragraphs');
  assert.ok(priced.estimate.totalTokens.low > 0 && priced.estimate.calls.low >= 3);
  assert.deepEqual((await f.runtime.call('generation.translation.jobs', {})).jobs, []);
  assert.equal(f.model.calls.length, 0);
});

test('starting answers at once with a job handle; progress is counted paragraph by paragraph and the job ends in the reader\'s record', async t => {
  const model = gatedModel(); model.gates.set(1, deferred());
  const f = await fixture(t, { model });
  const started = await Promise.race([f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, concurrency: 1 }), sleep(2000).then(() => 'blocked')]);
  assert.notEqual(started, 'blocked', 'start does not wait for the model');
  assert.ok(started.jobId);
  assert.equal(started.job.type, 'translation');
  assert.equal(started.job.origin, 'translation');
  assert.equal(started.job.documentId, f.imported.documentId);
  assert.equal(started.job.total, 15);
  assert.equal(started.job.target, 'zh');
  assert.ok(started.job.estimate.totalTokens.low > 0, 'what the run was expected to use is kept');
  const midway = await waitFor(async () => { const job = (await f.status(started.jobId)); return job.done > 0 && job.done < job.total && job; }, 'first batch done');
  assert.equal(midway.status, 'running');
  assert.equal(midway.done, 6, 'a batch of six paragraphs is done');
  assert.ok(midway.runStartedAt);
  assert.equal((await f.list()).length, 6, 'what is done is already kept');
  model.gates.get(1).release();
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.deepEqual([done.done, done.translated, done.rejected], [15, 15, 0]);
  assert.equal((await f.list()).length, 15);
  assert.ok(model.calls.every(call => call.passages.length <= 6));
});

test('paragraphs that already have a translation are skipped and never sent', async t => {
  const f = await fixture(t);
  await f.runtime.call('materials.translation.translate', { documentId: f.imported.documentId, passages: [{ sourceId: f.source.id, text: lines[3] }, { sourceId: f.source.id, text: lines[4] }] });
  const before = f.model.calls.length;
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  assert.equal(started.job.total, 13);
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete');
  const sent = f.model.calls.slice(before).flatMap(call => call.passages.map(item => item.text));
  assert.equal(sent.length, 13);
  assert.ok(!sent.includes(lines[3]) && !sent.includes(lines[4]));
  assert.equal((await f.list()).length, 15);
});

test('a second start for the same page while it runs is the same job, not a duplicate', async t => {
  const model = gatedModel(); model.gates.set(0, deferred());
  const f = await fixture(t, { model });
  const first = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, concurrency: 1 });
  const second = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, concurrency: 1 });
  assert.equal(second.jobId, first.jobId);
  assert.equal(second.alreadyRunning, true);
  assert.equal((await f.runtime.call('generation.translation.jobs', { documentId: f.imported.documentId })).jobs.length, 1);
  model.gates.get(0).release();
  assert.equal((await wait(f, first.jobId)).status, 'complete');
});

test('stopping keeps the paragraphs already translated and stops asking the model', async t => {
  const model = gatedModel(); model.gates.set(1, deferred());
  const f = await fixture(t, { model });
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, concurrency: 1 });
  await waitFor(() => model.calls.length >= 2, 'second batch started');
  const stopping = await f.runtime.call('job.cancel', { jobId: started.jobId });
  assert.match(stopping.jobs[0].stage, /translated paragraphs are kept/i);
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'cancelled');
  assert.equal(model.signals[1].aborted, true);
  assert.equal((await f.list()).length, 6);
  assert.equal(model.calls.length, 2);
  assert.equal(done.stageCode, 'cancelled');
  const again = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  assert.equal(again.job.total, 9, 'a new job continues with what is left');
  assert.notEqual(again.jobId, started.jobId);
});

test('the job tallies the usage the model reports, keeps its estimate, files an inbox letter and tells the session', async t => {
  const model = gatedModel(); model.usage = true;
  const notices = [];
  const f = await fixture(t, { model, notices });
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  assert.ok((await f.runtime.call('snapshot')).jobs.some(job => job.id === started.jobId && job.type === 'translation'), 'listed with the other jobs');
  const done = await wait(f, started.jobId);
  assert.equal(done.tokenUsage.calls, 3);
  assert.equal(done.tokenUsage.uncachedInputTokens, 1500);
  assert.ok(done.estimate.calls.low === 3);
  assert.equal(notices.length, 1);
  assert.match(notices[0].summary, /notes\.md/);
  const inbox = (await f.runtime.call('snapshot')).inbox;
  assert.equal(inbox.items.length, 1);
  assert.equal(inbox.items[0].kind, 'translate-result');
  assert.equal(inbox.items[0].label, '译文已生成');
  assert.deepEqual(inbox.items[0].sourceIds, [f.source.id]);
  const opened = await f.runtime.call('inbox.open', { id: inbox.items[0].id });
  assert.deepEqual(opened.sourceIds, [f.source.id], 'the letter opens the material');
});

test('English: the letter, the notice and the refusals are English', async t => {
  const model = gatedModel(); model.say = en;
  const notices = [];
  const chinese = `# 笔记\n\n${Array.from({ length: 14 }, (_, index) => `第${index}段说明了这套架构带来的又一个后果，并且讲得相当详细。`).join('\n\n')}\n`;
  const f = await fixture(t, { model, notices, language: 'en', body: chinese });
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete');
  assert.match(notices[0].summary, /Translation/);
  assert.equal((await f.runtime.call('snapshot')).inbox.items[0].label, 'Translation ready');
  assert.equal(done.target, 'en', 'an English interface translates into English unless the document says otherwise');
});

test('without a model the job is refused plainly, and the estimate still works', async t => {
  const f = await fixture(t, { noModel: true });
  const refused = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  assert.deepEqual([refused.available, refused.reason], [false, 'model_unavailable']);
  assert.deepEqual((await f.runtime.call('generation.translation.jobs', {})).jobs, []);
});

test('a model that fails ends the job as failed, keeps what was translated and files a letter that says so', async t => {
  const model = gatedModel();
  const f = await fixture(t, { model });
  await f.runtime.call('materials.translation.translate', { documentId: f.imported.documentId, passages: [{ sourceId: f.source.id, text: lines[0] }] });
  model.failWith = 'The provider is down';
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'failed');
  assert.match(done.stage, /provider is down/);
  assert.equal(done.stageCode, 'failed');
  assert.equal((await f.list()).length, 1);
  assert.equal((await f.runtime.call('snapshot')).inbox.items[0].kind, 'translate-failed');
});

test('paragraphs the model keeps getting wrong are counted as rejected and the job is partial', async t => {
  const model = gatedModel();
  const answer = model.complete;
  model.complete = async (system, prompt, options) => {
    const data = JSON.parse(prompt);
    if (data.passages.some(item => item.text === lines[5])) { model.calls.push(data); return JSON.stringify({ translations: data.passages.filter(item => item.text !== lines[5]).map(item => ({ id: item.id, text: zh(item.text) })) }); }
    return answer(system, prompt, options);
  };
  const f = await fixture(t, { model });
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete');
  assert.equal(done.rejected, 1);
  assert.equal(done.translated, 14);
  assert.equal(done.stageCode, 'partial');
  assert.equal((await f.list()).length, 14);
});

test('no more than three batches are in flight, however many are asked for, and a job can be asked for explicit passages', async t => {
  const model = gatedModel(); model.delay = 20;
  const f = await fixture(t, { model });
  const many = Array.from({ length: 30 }, (_, index) => `Another paragraph, number ${index}, says something different about the same design.`);
  const body = `# Big\n\n${many.join('\n\n')}\n`;
  const big = await f.runtime.call('materials.document.import', { filename: 'big.md', dataBase64: Buffer.from(body).toString('base64') });
  const started = await f.runtime.call('generation.translation.start', { documentId: big.documentId, concurrency: 9,
    passages: many.map(text => ({ sourceId: big.document.sources[0].id, text })) });
  assert.equal(started.job.total, 30);
  assert.equal(started.job.concurrency, 3);
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete');
  assert.ok(model.peak <= 3 && model.peak >= 2, `peak ${model.peak}`);
});

test('the jobs of one document are listed oldest first and carry what the reader needs to draw them', async t => {
  const f = await fixture(t);
  const first = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, label: '第 1 页' });
  await wait(f, first.jobId);
  const listed = (await f.runtime.call('generation.translation.jobs', { documentId: f.imported.documentId })).jobs;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].scopeLabel, '第 1 页');
  assert.equal(listed[0].status, 'complete');
  assert.equal(listed[0].root, undefined, 'no library path leaves the backend');
  assert.equal((await f.runtime.call('generation.translation.status', { jobId: first.jobId })).job.id, first.jobId);
});

test('retranslating chosen passages is a job too: it sends them again even though they have a translation, and counts them', async t => {
  const f = await fixture(t);
  const some = [lines[1], lines[2]].map(text => ({ sourceId: f.source.id, text }));
  await f.runtime.call('materials.translation.translate', { documentId: f.imported.documentId, passages: some });
  const calls = f.model.calls.length;
  const plain = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, passages: some });
  assert.equal(plain.status, 'nothing', 'translated passages are not a job');
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, passages: some, retranslate: true, comment: 'Plainer words.' });
  assert.equal(started.job.total, 2);
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete');
  assert.equal(f.model.calls.length, calls + 1);
  assert.equal(f.model.calls.at(-1).learnerComment, 'Plainer words.');
  assert.deepEqual((await f.list()).map(entry => entry.version), [2, 2]);
});

test('a chapter is a job scope too, as the effective segmentation defines it: only its paragraphs are in the job', async t => {
  const f = await fixture(t);
  await f.runtime.call('materials.outline.save', { documentId: f.imported.documentId, entries: [{ title: 'Part one', level: 1, startBlock: 0 }, { title: 'Part two', level: 1, startBlock: 8 }], segmentLevel: 1 });
  const priced = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: { chapter: 1 }, estimate: true });
  assert.equal(priced.counts.toTranslate, 7);
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: { chapter: 1 }, label: 'Part two' });
  assert.equal(started.job.total, 7);
  assert.deepEqual(started.job.sourceIds, [f.source.id]);
  assert.equal(started.job.scopeLabel, 'Part two');
  const done = await wait(f, started.jobId);
  assert.equal(done.status, 'complete');
  const kept = await f.list();
  assert.deepEqual(kept.map(entry => entry.quote.slice(0, 20)), lines.slice(7).map(line => line.slice(0, 20)));
  const first = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: { chapter: 0 } });
  assert.equal(first.job.total, 8, 'the other chapter still has its own paragraphs to do');
  await wait(f, first.jobId);
});

test('pure reuse after a document update runs without a model for both passages and scope, while mixed todo+reuse still refuses without a model (#1508)', async t => {
  const f = await fixture(t);
  const first = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope });
  assert.equal((await wait(f, first.jobId)).status, 'complete');
  const nextBody = `${markdown}\nOne brand-new paragraph added in revision two.\n`;
  const updated = await f.runtime.call('materials.document.import', { filename: 'notes.md', documentId: f.imported.documentId, dataBase64: Buffer.from(nextBody).toString('base64') });
  assert.notEqual(updated.revision, f.imported.revision);
  const nextSource = updated.document.sources[0];

  // Reopen the same library with no model connected.
  const noModelRuntime = createStudyRuntime(f.root, { ...switchOptions(SWITCH_MODE, { paths: ['translation'] }) });
  t.after(async () => { await noModelRuntime.dispose(); });

  // Pure reuse via explicit passages (the reader's 翻译本页 / 翻译本章 path) succeeds without a model.
  const reusedPassages = lines.slice(0, 4).map(text => ({ sourceId: nextSource.id, text }));
  const reuseStarted = await noModelRuntime.call('generation.translation.start', { documentId: updated.documentId, passages: reusedPassages });
  assert.ok(reuseStarted.jobId, `expected a reuse job without a model, got: ${JSON.stringify(reuseStarted)}`);
  const reuseDone = await noModelRuntime.call('job.wait', { jobId: reuseStarted.jobId, timeoutSeconds: 30 });
  assert.equal(reuseDone.status, 'complete', reuseDone.stage);
  assert.equal(reuseDone.reused, 4);
  assert.equal(reuseDone.translated, 0);
  assert.equal(reuseDone.savedCount, 4);
  const listed = (await noModelRuntime.call('materials.translation.list', { documentId: updated.documentId })).items;
  assert.equal(listed.length, 4);
  assert.ok(listed.every(entry => entry.reused === true));

  // Mixed scope (has the new paragraph that needs a model) is still refused cleanly without a model.
  const refused = await noModelRuntime.call('generation.translation.start', { documentId: updated.documentId, scope: { sourceIds: [nextSource.id] } });
  assert.deepEqual([refused.available, refused.reason], [false, 'model_unavailable']);

  // Pure reuse via scope (when every paragraph in the scope is unchanged) also succeeds without a model.
  const unchangedBody = `${markdown}\n`;
  const sameDoc = await noModelRuntime.call('materials.document.import', { filename: 'notes.md', documentId: f.imported.documentId, dataBase64: Buffer.from(unchangedBody).toString('base64') });
  const scopeSource = sameDoc.document.sources[0];
  const scopeReuse = await noModelRuntime.call('generation.translation.start', { documentId: sameDoc.documentId, scope: { sourceIds: [scopeSource.id] } });
  assert.ok(scopeReuse.jobId, `expected a scope reuse job without a model, got: ${JSON.stringify(scopeReuse)}`);
  const scopeDone = await noModelRuntime.call('job.wait', { jobId: scopeReuse.jobId, timeoutSeconds: 30 });
  assert.equal(scopeDone.status, 'complete', scopeDone.stage);
  assert.equal(scopeDone.reused, 15);
  assert.equal(scopeDone.translated, 0);
});

test('when one parallel batch fails in a translation job, sibling in-flight model calls abort and settle before the job ends', async t => {
  const entered = [deferred(), deferred()], failFirst = deferred(), siblingAborted = deferred(), allowSiblingSettle = deferred();
  const events = [];
  const model = gatedModel();
  let callIndex = 0;
  model.complete = async (_system, prompt, options = {}) => {
    const data = JSON.parse(prompt), idx = callIndex++;
    model.calls.push(data); model.signals.push(options.signal);
    model.inFlight += 1; model.peak = Math.max(model.peak, model.inFlight);
    try {
      entered[idx]?.release(options.signal);
      if (idx === 0) {
        await failFirst.promise;
        events.push('batch0:fail');
        throw new Error('provider hard failure');
      }
      if (options.signal?.aborted) {
        events.push('batch1:aborted');
        siblingAborted.release(options.signal);
      } else {
        options.signal?.addEventListener('abort', () => {
          events.push('batch1:aborted');
          siblingAborted.release(options.signal);
        }, { once: true });
      }
      await siblingAborted.promise;
      await allowSiblingSettle.promise;
      events.push('batch1:settled');
      options.signal?.throwIfAborted();
      return JSON.stringify({ translations: data.passages.map(passage => ({ id: passage.id, text: zh(passage.text) })) });
    } finally { model.inFlight -= 1; }
  };
  const f = await fixture(t, { model });
  t.after(() => { failFirst.release(); siblingAborted.release(null); allowSiblingSettle.release(); });
  const started = await f.runtime.call('generation.translation.start', { documentId: f.imported.documentId, scope: f.scope, concurrency: 2 });
  await Promise.all([entered[0].promise, entered[1].promise]);
  assert.equal(model.inFlight, 2);
  failFirst.release();
  const jobDone = wait(f, started.jobId);
  const siblingSignal = await Promise.race([siblingAborted.promise, jobDone.then(() => null)]);
  assert.ok(siblingSignal?.aborted, 'sibling batch model signal must abort when worker 0 fails');
  await new Promise(resolve => setImmediate(resolve));
  const mid = (await f.runtime.call('snapshot')).jobs.find(item => item.id === started.jobId);
  assert.equal(mid.status, 'running', 'job must wait for sibling worker to settle before failing');
  allowSiblingSettle.release();
  const done = await jobDone;
  assert.equal(done.status, 'failed');
  assert.match(done.stage, /provider hard failure/);
  assert.equal(model.inFlight, 0);
  assert.equal(model.calls.length, 2, 'no third batch started after wave failure');
  assert.deepEqual(events, ['batch0:fail', 'batch1:aborted', 'batch1:settled']);
});

test('translateWaves with cooling aborts and settles sibling workers on 429 before backOff and retry begin', async t => {
  const f = await fixture(t);
  const todo = lines.slice(0, 12).map(text => ({ sourceId: f.source.id, text }));
  const entered = [deferred(), deferred()], failFirst = deferred(), siblingAborted = deferred(), allowSiblingSettle = deferred(), backOffStarted = deferred();
  t.after(() => { failFirst.release(); siblingAborted.release(null); allowSiblingSettle.release(); });
  const events = [];
  let inFlight = 0, callIndex = 0;
  const ask = async (_system, prompt, options = {}) => {
    const data = JSON.parse(prompt), idx = callIndex++;
    inFlight += 1;
    try {
      if (idx === 0) {
        entered[0].release();
        await failFirst.promise;
        events.push('batch0:429');
        throw Object.assign(new Error('429 Too Many Requests'), { status: 429 });
      }
      if (idx === 1) {
        entered[1].release();
        if (options.signal?.aborted) { events.push('batch1:aborted'); siblingAborted.release(options.signal); }
        else options.signal?.addEventListener('abort', () => { events.push('batch1:aborted'); siblingAborted.release(options.signal); }, { once: true });
        await siblingAborted.promise;
        await allowSiblingSettle.promise;
        events.push('batch1:settled');
        options.signal?.throwIfAborted();
      }
      events.push(`retry:${idx}`);
      return JSON.stringify({ translations: data.passages.map(passage => ({ id: passage.id, text: zh(passage.text) })) });
    } finally { inFlight -= 1; }
  };
  const job = { id: 'wave-cool-test', total: todo.length, done: 0, translated: 0, reused: 0, rejected: 0, savedCount: 0, totalTimeoutSeconds: 60, status: 'running', stage: '' };
  const control = translationControl({ job, limits: { min: 1, max: 3, default: 2 }, concurrency: 2 });
  const controller = new AbortController();
  const generationControllers = new Map([[job.id, controller]]);
  const running = translateWaves({
    job, control, controller, ask, todo, generationControllers, finish: async () => {}, cooling: true,
    backOff: async ({ signal }) => {
      signal.throwIfAborted();
      backOffStarted.release();
      events.push(`backoff:start:inFlight=${inFlight}`);
      assert.equal(inFlight, 0, 'all attempt-1 workers must settle before backOff starts');
      events.push('backoff:end');
    },
    translate: (slice, live, wave) => f.runtime.call('materials.translation.translate',
      { documentId: f.imported.documentId, revision: f.imported.revision, target: 'zh', passages: slice, concurrency: live },
      { signal: controller.signal, complete: wave }),
  });
  await Promise.all([entered[0].promise, entered[1].promise]);
  assert.equal(inFlight, 2);
  failFirst.release();
  const batch1Signal = await Promise.race([siblingAborted.promise, backOffStarted.promise.then(() => null), running.then(() => null, () => null)]);
  assert.ok(batch1Signal?.aborted, 'batch 1 signal must abort immediately on batch 0 429');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(events.some(entry => entry.startsWith('backoff:')), false, 'backOff must not start while batch 1 is still settling');
  allowSiblingSettle.release();
  await running;
  assert.equal(job.status, 'complete', job.stage);
  assert.deepEqual([job.done, job.translated, job.rejected], [12, 12, 0]);
  assert.equal((await f.list()).length, 12);
  assert.deepEqual(events, ['batch0:429', 'batch1:aborted', 'batch1:settled', 'backoff:start:inFlight=0', 'backoff:end', 'retry:2', 'retry:3']);
});
