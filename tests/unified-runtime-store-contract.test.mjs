import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { goldenRuntimeContracts } from './fixtures/unified-runtime-contract.mjs';
import { validateRuntimeContract } from '../lib/jobs/contract.js';
import { createManifestJobStore, validateStoredJob } from '../lib/jobs/store.js';

function baseStoredJob(contract = goldenRuntimeContracts.running) {
  const clone = structuredClone(contract);
  if (!clone.events.length) clone.events = [{ eventId: 'evt-1', type: 'step.started' }];
  return {
    schemaVersion: 1,
    revision: 0,
    contract: clone,
    inputRef: { id: 'input-1', hash: 'sha256-abc', size: 128 },
    checkpoint: { version: 1, ref: 'cp-1.json', digest: 'sha256-cp', stepKey: 'proofread:1' },
    executorWitness: { pid: 1234, host: 'host-a', instance: 'inst-1' },
    requestIntents: [{
      callId: 'call-intent-1',
      attemptId: clone.runtime.attempts[0].attemptId,
      stepKey: clone.runtime.steps[0].stepKey,
      stepRunId: clone.runtime.steps[0].stepRunId,
      status: 'pending',
      remoteOperationId: 'op-1',
    }],
    commits: [{
      attemptId: clone.runtime.attempts[0].attemptId,
      stepKey: clone.runtime.steps[0].stepKey,
      status: 'complete',
      receipt: { saved: true },
    }],
    deliveries: [{
      eventId: clone.events[0].eventId,
      channel: 'ui',
      status: 'delivered',
    }],
  };
}

// Synthetic durable premises only; not a store implementation or crash test.
test('durable interruption uses explicit executor-loss evidence without inventing observations', () => {
  const job = structuredClone(goldenRuntimeContracts.running);
  job.status = 'interrupted'; job.runtime.activeAttemptId = null;
  Object.assign(job.runtime.attempts[0], { status: 'interrupted', endReason: 'executor-lost',
    executor: { service: 'dsh-jobs', handleId: 'synthetic-native-1', ownerAgentId: 'synthetic-real-owner' } });
  job.runtime.steps[0].status = 'interrupted'; job.calls[0].status = 'failed';
  job.actions.retry = { available: true };
  const restored = validateRuntimeContract(JSON.parse(JSON.stringify(job)));
  assert.equal(restored.runtime.attempts[0].endReason, 'executor-lost');
  assert.equal(restored.calls[0].observation.requestCount, null);
  assert.equal(restored.calls[0].tokens, null);
  assert.equal(restored.runtime.legacyId, job.runtime.legacyId);
});
test('request intents stay outside public Calls and checkpoint resume retains physical history', () => {
  const contract = structuredClone(goldenRuntimeContracts.paused);
  const manifest = { kind: 'single', id: 'synthetic-single', runtimeJob: {
    schemaVersion: 1, revision: 3, contract, inputRef: { id: 'synthetic-single', hash: 'synthetic-hash', size: 42 },
    checkpoint: { version: 1, ref: 'synthetic-checkpoint-1', digest: 'synthetic-digest', stepKey: 'proofread:1' },
    requestIntents: [], commits: [], deliveries: [], executorWitness: null,
  } };
  const read = validateRuntimeContract(JSON.parse(JSON.stringify(manifest)).runtimeJob.contract);
  assert.equal(read.calls.length, 0);
  assert.equal(read.runtime.attempts.length, 1);
  assert.equal(read.runtime.attempts[0].endReason, 'checkpoint-pause');
  assert.equal(read.runtime.activeAttemptId, null);
  assert.equal(read.actions.resume.available, true);
  assert.equal(read.runtime.legacyId, 'legacy-facade-1');
});
test('executor-lost cannot disguise an active physical Attempt as recovered', () => {
  const job = structuredClone(goldenRuntimeContracts.running);
  job.runtime.attempts[0].endReason = 'executor-lost';
  assert.throws(() => validateRuntimeContract(job), { code: 'invalid-contract-reference' });
});

test('validateStoredJob enforces version, closed envelope fields, safe integers, and plain-JSON traps', () => {
  const valid = baseStoredJob();
  const validated = validateStoredJob(valid);
  assert.notEqual(validated, valid);
  assert.equal(validated.commits[0].receipt.saved, true);

  for (const version of [0, 2, '1', null]) {
    assert.throws(() => validateStoredJob({ ...baseStoredJob(), schemaVersion: version }), { code: 'unsupported-store-version' });
  }

  for (const key of ['checkpoint', 'executorWitness']) {
    const missing = baseStoredJob();
    delete missing[key];
    assert.throws(() => validateStoredJob(missing), { code: 'invalid-store-shape' });
    const undef = baseStoredJob();
    undef[key] = undefined;
    assert.throws(() => validateStoredJob(undef), { code: 'invalid-store-shape' });
  }

  for (const mutate of [
    env => { env.extra = true; },
    env => { env.inputRef.extra = true; },
    env => { env.checkpoint.extra = true; },
    env => { env.executorWitness.extra = true; },
    env => { env.requestIntents[0].extra = true; },
    env => { env.commits[0].extra = true; },
    env => { env.deliveries[0].extra = true; },
    env => { delete env.commits[0].receipt; },
    env => { env.revision = Number.MAX_SAFE_INTEGER + 1; },
    env => { env.inputRef.size = Number.MAX_SAFE_INTEGER + 1; },
  ]) {
    const bad = baseStoredJob();
    mutate(bad);
    assert.throws(() => validateStoredJob(bad), { code: 'invalid-store-shape' });
  }

  const nullReceipt = baseStoredJob();
  nullReceipt.commits[0].receipt = null;
  assert.equal(validateStoredJob(nullReceipt).commits[0].receipt, null);

  let getterHits = 0;
  const trapped = baseStoredJob();
  Object.defineProperty(trapped.inputRef, 'trap', {
    enumerable: true,
    get() { getterHits += 1; return 'trap'; },
  });
  assert.throws(() => validateStoredJob(trapped), { code: 'invalid-store-shape' });
  assert.equal(getterHits, 0);

  const nonPlain = baseStoredJob();
  nonPlain.commits[0].receipt = Object.assign(Object.create({ proto: 1 }), { own: 2 });
  assert.throws(() => validateStoredJob(nonPlain), { code: 'invalid-store-shape' });

  for (const badJson of [NaN, Infinity, 1n, Symbol('s'), () => {}]) {
    const bad = baseStoredJob();
    bad.commits[0].receipt = { bad: badJson };
    assert.throws(() => validateStoredJob(bad), { code: 'invalid-store-shape' });
  }
});

test('validateStoredJob rejects duplicate keys and dangling attempt, step, or event references', () => {
  for (const mutate of [
    env => { env.requestIntents.push({ ...env.requestIntents[0], remoteOperationId: 'op-2' }); },
    env => { env.commits.push({ ...env.commits[0], status: 'pending' }); },
    env => { env.deliveries.push({ ...env.deliveries[0], status: 'claimed' }); },
    env => { env.requestIntents[0].attemptId = 'missing-attempt'; },
    env => { env.commits[0].attemptId = 'missing-attempt'; },
    env => { env.requestIntents[0].stepRunId = 'missing-step-run'; },
    env => { env.requestIntents[0].stepKey = 'wrong-step-key'; },
    env => {
      env.contract.runtime.steps.push({
        jobId: env.contract.jobId,
        attemptId: env.contract.runtime.attempts[0].attemptId,
        stepKey: 'other:1',
        stepRunId: 'step-run-other',
        status: 'complete',
      });
      env.requestIntents[0].stepRunId = 'step-run-other';
    },
    env => { env.deliveries[0].eventId = 'missing-event'; },
  ]) {
    const bad = baseStoredJob();
    mutate(bad);
    assert.throws(() => validateStoredJob(bad), { code: 'invalid-store-reference' });
  }

  const distinctChannels = baseStoredJob();
  distinctChannels.deliveries.push({
    eventId: distinctChannels.deliveries[0].eventId,
    channel: 'notification',
    status: 'claimed',
  });
  assert.equal(validateStoredJob(distinctChannels).deliveries.length, 2);
});

test('a non-object manifest cannot acknowledge a Job that vanishes on reopen', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'job-manifest-shape-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'manifest.json');
  let projections = 0;
  const store = createManifestJobStore(file, { projectLegacy: () => { projections++; return {}; } });
  for (const text of [' [ { "original": true } ]\n', ' [] ', 'null', '"older"', '0', 'true']) {
    await writeFile(file, text);
    await assert.rejects(store.save(baseStoredJob(), { expectedRevision: null }), { code: 'invalid-store-shape' });
    assert.equal(await readFile(file, 'utf8'), text, 'an invalid manifest keeps its original bytes');
    await assert.rejects(store.load(), { code: 'invalid-store-shape' });
  }
  assert.equal(projections, 0);
  await writeFile(file, '{"legacy":true}');
  assert.equal(await store.load(), null);
  const saved = await store.save(baseStoredJob(), { expectedRevision: null });
  assert.equal(saved.revision, 1);
  assert.deepEqual(await createManifestJobStore(file).load(), saved);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).legacy, true);
  assert.equal(projections, 1);
});

test('the last safe revision reopens and the next save cannot replace it with an unreadable manifest', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'job-revision-limit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'manifest.json');
  const edge = Number.MAX_SAFE_INTEGER;
  const job = { ...baseStoredJob(), revision: edge - 1 };
  await writeFile(file, JSON.stringify({ other: 'preserved', runtimeJob: job }));
  let projections = 0;
  const store = createManifestJobStore(file, { projectLegacy: () => ({ saves: ++projections }) });
  const last = await store.save(job, { expectedRevision: edge - 1 });
  assert.equal(last.revision, edge);
  assert.deepEqual(await createManifestJobStore(file).load(), last);
  const bytes = await readFile(file);
  await assert.rejects(store.save(job, { expectedRevision: edge - 1 }), { code: 'revision-conflict' });
  await assert.rejects(store.save(last, { expectedRevision: edge }), { code: 'invalid-store-shape' });
  assert.equal(projections, 1, 'the refused save cannot run the legacy projection');
  assert.deepEqual(await readFile(file), bytes);
  assert.deepEqual(await createManifestJobStore(file).load(), last);
});

test('createManifestJobStore enforces revision checks and job-identity-conflict without overwriting disk', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'store-contract-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'manifest.json');
  await writeFile(file, JSON.stringify({ id: 'job-a', kind: 'single', job: { id: 'legacy-a', status: 'queued' } }));

  const store = createManifestJobStore(file, {
    projectLegacy: (contract, prev) => ({ ...prev, status: contract.status }),
  });
  assert.equal(await store.load(), null);

  const first = baseStoredJob();
  const saved = await store.save(first, { expectedRevision: null });
  assert.equal(saved.revision, 1);
  assert.equal((await store.load()).contract.jobId, first.contract.jobId);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).job.status, 'running');

  await assert.rejects(() => store.save(first, { expectedRevision: 0 }), { code: 'revision-conflict' });

  const otherJob = baseStoredJob();
  otherJob.contract.jobId = 'another-job-id';
  otherJob.contract.runtime.attempts[0].jobId = 'another-job-id';
  otherJob.contract.runtime.steps[0].jobId = 'another-job-id';
  otherJob.contract.calls[0].jobId = 'another-job-id';
  const beforeConflict = await readFile(file, 'utf8');
  await assert.rejects(() => store.save(otherJob, { expectedRevision: 1 }), { code: 'job-identity-conflict' });
  assert.equal(await readFile(file, 'utf8'), beforeConflict);
});
