/* S4-2: a page or chapter translation as a Job of the unified runtime (runtime.pilot.translation). The characterization suites (translation-jobs,
   job-control-translation and the S4-0 baseline) run on both sides of the switch through their `.runtime.test.mjs` twins; this file holds what only the
   runtime path has. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { until, settleJob } from './helpers/wait.mjs';
import { gate, privateRoot } from './helpers/model-family-baseline.mjs';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { createJobLifecycle } from '../lib/jobs/lifecycle.js';
import { createRuntimeWork } from '../lib/runtime/work.js';
import { translationControl } from '../lib/job-control.js';
import { libraryQueue } from '../lib/contexts/generation/jobs/library-queue.js';
import { translationDefinition } from '../lib/contexts/generation/translation/jobs/translation.js';
import { switchOptions } from './helpers/runtime-switch.mjs';
import { lines, body, upload, model, library, row } from './helpers/translation-library.mjs';

const runtimeLibrary = (t, fake = model()) => library(t, fake, 'runtime');
const jobsOf = runtime => [...runtime.work.jobs.values()].filter(job => job.type === 'translation');
const contractOf = async (runtime, jobId) => (await row(runtime, jobId)).contract;

test('a translation is one Job in the library queue: a Step per batch, the paragraphs as its result, the usage booked once per call', async t => {
  const f = await runtimeLibrary(t), a = await f.one('Alpha');
  const started = await f.runtime.call('generation.translation.start', { documentId: a.documentId, scope: a.scope });
  assert.equal(started.job.type, 'translation');
  const ended = await settleJob(f.runtime, started.jobId);
  assert.equal(ended.status, 'complete');
  const contract = await contractOf(f.runtime, started.jobId);
  assert.deepEqual([contract.kind, contract.status, contract.result.completeness, contract.runtime.attempts.length], ['translation', 'complete', 'complete', 1]);
  assert.deepEqual(contract.result.refs, [{ kind: 'source', id: a.sourceId }]);
  assert.equal(contract.calls.length, f.fake.calls.length);
  assert.ok(contract.calls.every(call => call.kind === 'translate' && call.feature === 'other' && call.executionMode === 'direct' && call.requestedEffort === 'low'));
  assert.deepEqual(contract.capabilities.executionModes, ['direct', 'subagent']);
});

test('pausing leaves the library: the Job is paused at a wave boundary, another job runs meanwhile, and the resume asks only for what is left', async t => {
  const fake = model(); fake.gates.set(0, gate());
  const f = await runtimeLibrary(t, fake), [a, b] = [await f.one('Alpha'), await f.one('Beta')];
  const first = await f.runtime.call('generation.translation.start', { documentId: a.documentId, scope: a.scope, concurrency: 1 });
  await until(() => fake.calls.length === 1, 'the first wave to reach the model');
  await f.runtime.call('job.control', { jobId: first.jobId, action: 'pause' });
  assert.equal((await contractOf(f.runtime, first.jobId)).status, 'pausing');
  fake.gates.get(0).release();
  await until(async () => (await contractOf(f.runtime, first.jobId)).status === 'paused', 'the boundary');
  // The library is free while the first one waits to be resumed: a second job runs to its end.
  const second = await f.runtime.call('generation.translation.start', { documentId: b.documentId, scope: b.scope });
  assert.equal((await settleJob(f.runtime, second.jobId)).status, 'complete');
  const seen = fake.calls.length;
  await f.runtime.call('job.control', { jobId: first.jobId, action: 'resume' });
  const done = await settleJob(f.runtime, first.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.deepEqual([done.done, done.total], [9, 9]);
  const resent = fake.calls.slice(seen).flatMap(call => call.passages.map(item => item.text)).filter(text => text.startsWith('Alpha'));
  assert.equal(resent.length, 9 - 6, 'only the paragraphs that had no translation yet were asked again: the first wave of six was kept');
  assert.equal((await contractOf(f.runtime, first.jobId)).runtime.attempts.length, 2);
  assert.equal((await f.items(a.documentId)).items.length, 9);
});

test('the time budget stops the request, nothing late is kept, and an observer that stops waiting does not stop the job', async t => {
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (callback, ms, ...args) => original(callback, ms === 3600000 ? 25 : ms, ...args));
  const fake = model(); fake.gates.set(0, gate());
  const f = await runtimeLibrary(t, fake), a = await f.one('Alpha');
  const started = await f.runtime.call('generation.translation.start', { documentId: a.documentId, scope: a.scope });
  assert.notEqual((await f.runtime.call('job.wait', { jobId: started.jobId, timeoutSeconds: 0 })).status, 'cancelled', 'a wait that runs out is not a stop');
  const ended = await settleJob(f.runtime, started.jobId);
  assert.equal(ended.status, 'failed');
  assert.equal(ended.outcome, 'budget');
  assert.equal(fake.signals[0].aborted, true, 'the request was stopped, not abandoned');
  const kept = (await f.items(a.documentId)).items.length;
  fake.gates.get(0).release();
  await until(() => jobsOf(f.runtime)[0]?.contract.finishedAt, 'the job to be over');
  assert.equal((await f.items(a.documentId)).items.length, kept, 'a late answer is not kept');
  assert.ok(kept < 9);
});

test('the glossary of the submission is what every wave asks with, for explicit passages too', async t => {
  const fake = model(); fake.gates.set(0, gate());
  const f = await runtimeLibrary(t, fake), a = await f.one('Alpha');
  await f.runtime.call('materials.translation.glossary.set', { documentId: a.documentId, glossary: [{ term: 'architecture', to: '架构' }] });
  const started = await f.runtime.call('generation.translation.start', { documentId: a.documentId, passages: lines('Alpha').slice(0, 7).map(text => ({ sourceId: a.sourceId, text })), concurrency: 1 });
  await until(() => fake.calls.length === 1, 'the first wave');
  await f.runtime.call('materials.translation.glossary.set', { documentId: a.documentId, glossary: [{ term: 'consequence', to: '后果' }] });
  fake.gates.get(0).release();
  await settleJob(f.runtime, started.jobId);
  assert.ok(fake.calls.length >= 2);
  assert.ok(fake.calls.every(call => call.glossary?.every(entry => entry.term === 'architecture')), 'every wave used the glossary of the moment of the submission');
});

test('with the switch off there is no Job of the runtime: the card is the job table\'s own', async t => {
  const f = await library(t, model(), 'legacy'), a = await f.one('Alpha');
  const started = await f.runtime.call('generation.translation.start', { documentId: a.documentId, scope: a.scope });
  await settleJob(f.runtime, started.jobId);
  assert.equal((await contractOf(f.runtime, started.jobId)).runtime, undefined);
  assert.equal(jobsOf(f.runtime).length, 1);
});

test('a second start of the same work finds the first even while the runtime has not yet given it its first turn', async t => {
  const fake = model(), root = await privateRoot(t, 'translation-accepted-');
  const options = switchOptions('runtime', { complete: fake.complete, paths: ['translation'] }), held = [];
  // The executor takes the Job and starts it only when it is told to: until then nothing of the Job is presented but its record.
  const jobExecutor = { ...options.jobExecutor, start: ({ run, cancel }) => { held.push(run); return { id: `held-${held.length}`, ownerAgentId: 'controlled-owner', stop: cancel, append() {} }; } };
  const runtime = createStudyRuntime(root, { complete: fake.complete, notify: () => {}, language: 'zh', ...options, jobExecutor });
  t.after(() => runtime.dispose());
  const imported = await runtime.call('materials.document.import', upload('Alpha.md', body('Alpha')));
  const args = { documentId: imported.documentId, scope: { sourceIds: [imported.document.sources[0].id] } };
  const first = await runtime.call('generation.translation.start', args), second = await runtime.call('generation.translation.start', args);
  assert.equal(held.length, 1, 'the Job has not had its first turn');
  assert.deepEqual([second.jobId, second.alreadyRunning], [first.jobId, true], 'the same job, not a duplicate');
  assert.equal(jobsOf(runtime).length, 1);
  for (const run of held) void run();
  assert.equal((await settleJob(runtime, first.jobId)).status, 'complete');
});

test('a job is whole in the list and the status the moment its start returns, even when the executor is slow to give it its first turn', async t => {
  const fake = model(), root = await privateRoot(t, 'translation-slow-');
  const options = switchOptions('runtime', { complete: fake.complete, paths: ['translation'] });
  const jobExecutor = { ...options.jobExecutor, start: ({ run, cancel }) => { setTimeout(() => void run(), 60); return { id: 'slow', ownerAgentId: 'controlled-owner', stop: cancel, append() {} }; } };
  const runtime = createStudyRuntime(root, { complete: fake.complete, notify: () => {}, language: 'zh', ...options, jobExecutor });
  t.after(() => runtime.dispose());
  const imported = await runtime.call('materials.document.import', upload('Alpha.md', body('Alpha')));
  const started = await runtime.call('generation.translation.start', { documentId: imported.documentId, scope: { sourceIds: [imported.document.sources[0].id] } });
  const listed = await runtime.call('generation.translation.jobs', { documentId: imported.documentId });
  assert.deepEqual(listed.jobs.map(job => job.id), [started.jobId]);
  assert.equal((await runtime.call('generation.translation.status', { jobId: started.jobId })).job.documentId, imported.documentId);
  assert.equal((await settleJob(runtime, started.jobId)).status, 'complete');
});

test('a paused chapter translation whose outline changes before resume fails cleanly without leaking the library queue', async t => {
  const fake = model(); fake.gates.set(0, gate());
  t.after(() => fake.gates.get(0)?.release());
  const f = await runtimeLibrary(t, fake), [a, b] = [await f.one('Alpha'), await f.one('Beta')];
  await f.runtime.call('materials.outline.save', { documentId: a.documentId, entries: [{ title: 'Part one', level: 1, startBlock: 0 }], segmentLevel: 1 });
  const first = await f.runtime.call('generation.translation.start', { documentId: a.documentId, scope: { chapter: 0 }, concurrency: 1 });
  await until(() => fake.calls.length === 1, 'the first chapter wave to reach the model');
  await f.runtime.call('job.control', { jobId: first.jobId, action: 'pause' });
  fake.gates.get(0).release();
  await until(async () => (await contractOf(f.runtime, first.jobId)).status === 'paused', 'the chapter translation to pause');

  await f.runtime.call('materials.outline.save', { documentId: a.documentId, entries: [{ title: 'Part one (edited)', level: 1, startBlock: 0 }], segmentLevel: 1 });
  await f.runtime.call('job.control', { jobId: first.jobId, action: 'resume' });
  const failed = await settleJob(f.runtime, first.jobId);
  assert.equal(failed.status, 'failed');
  assert.match((await contractOf(f.runtime, first.jobId)).error?.message || '', /Part one|chapter/i);
  assert.equal(f.runtime.work.queues.size, 0, 'the failed resume released its library queue lease');

  const second = await f.runtime.call('generation.translation.start', { documentId: b.documentId, scope: b.scope });
  const done = await settleJob(f.runtime, second.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.equal((await f.items(b.documentId)).items.length, 9);
  assert.equal(f.runtime.work.queues.size, 0);
});

for (const action of ['cancel', 'pause']) {
  test(`a ${action} arriving while resumed translation replan() is in flight settles as ${action === 'cancel' ? 'cancelled' : 'paused'} and releases the library queue`, { timeout: 10000 }, async t => {
    const work = createRuntimeWork(), lifecycle = createJobLifecycle('root', work), owner = Symbol('owner');
    const queue = libraryQueue({ queues: work.queues, settled: work.settled });
    lifecycle.register({ effect() {} }, 'generation.v1', translationDefinition);
    const executor = { assertAvailable() {}, witness: () => ({}), inspect: () => ({ state: 'lost' }),
      start({ run, cancel }) { void run(); return { id: 'h', ownerAgentId: 'o', stop: cancel, append() {} }; } };
    const jobs = lifecycle.scoped({ owner, domain: 'generation.v1', executor });

    const firstWaveEntered = Promise.withResolvers(), firstWaveGate = Promise.withResolvers();
    const replanEntered = Promise.withResolvers(), replanGate = Promise.withResolvers();
    let attemptCount = 0, executedOnResume = false, cancelBeforeStartCalls = 0;
    t.after(async () => { firstWaveGate.resolve(); replanGate.resolve([]); await lifecycle.dispose(); });

    const seed = { id: 'tr-1', root: 'root', type: 'translation', origin: 'translation', documentId: 'doc-1', requestedId: 'doc-1',
      sourceIds: ['src-1'], targetTitle: 'Alpha', target: 'zh', total: 2, done: 0, translated: 0, reused: 0, rejected: 0,
      requestedTotal: 2, savedCount: 0, concurrency: 1, parts: 1, steps: [], messages: [], status: 'running', stage: 'Writing translations 0/2' };
    const task = {
      root: 'root', queue, work, seed, todo: [{ sourceId: 'src-1', text: 'p0' }, { sourceId: 'src-1', text: 'p1' }], feature: 'other',
      makeControl: card => translationControl({ job: card, limits: { min: 1, max: 4, default: 1 }, concurrency: 1 }),
      async cancelBeforeStart(card) { cancelBeforeStartCalls++; card.status = 'cancelled'; card.outcome = 'cancelled'; },
      async replan() { replanEntered.resolve(); return replanGate.promise; },
      async execute({ job, beforeWave }) {
        attemptCount++;
        if (attemptCount === 1) {
          firstWaveEntered.resolve();
          await firstWaveGate.promise;
          beforeWave(1);
          return;
        }
        executedOnResume = true;
        job.status = 'complete';
      },
    };

    const started = await jobs.submit('translation', { args: {} }, {}, { task });
    await firstWaveEntered.promise;
    await jobs.control(started.jobId, 'pause');
    firstWaveGate.resolve();
    await until(() => jobs.status(started.jobId).status === 'paused', 'the first attempt to pause');
    assert.equal(work.queues.size, 0);

    await jobs.control(started.jobId, 'resume');
    await replanEntered.promise;
    assert.equal(work.queues.size, 1, 'the resumed attempt holds the library queue while replanning');
    await jobs.control(started.jobId, action);
    replanGate.resolve([{ sourceId: 'src-1', text: 'p1' }]);

    if (action === 'cancel') {
      const ended = await jobs.wait(started.jobId);
      assert.equal(ended.status, 'cancelled');
      assert.equal(cancelBeforeStartCalls, 1);
    } else {
      await until(() => ['paused', 'complete', 'failed', 'cancelled'].includes(jobs.status(started.jobId).status), 'the resumed attempt to settle');
      assert.equal(jobs.status(started.jobId).status, 'paused');
    }
    assert.equal(executedOnResume, false, 'execute() must not run after abort/pause during replan()');
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(work.queues.size, 0, 'the library queue lease is released');

    const nextTurn = queue.enter('root', new AbortController().signal);
    await nextTurn.admitted;
    nextTurn.leave();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(work.queues.size, 0);
  });
}
