import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDurability } from '../lib/jobs/durability.js';
import { validateRuntimeContract } from '../lib/jobs/contract.js';
import { createManifestJobStore } from '../lib/jobs/store.js';
import { goldenRuntimeContracts } from './fixtures/unified-runtime-contract.mjs';
import { durableFixture } from './fixtures/unified-runtime-durable.mjs';

function settledContract() {
  const contract = structuredClone(goldenRuntimeContracts.running);
  contract.status = 'complete';
  contract.runtime.activeAttemptId = null;
  contract.runtime.attempts[0].status = 'complete';
  contract.runtime.steps[0].status = 'complete';
  contract.calls[0].status = 'ok';
  contract.events = [{ eventId: `${contract.jobId}:${contract.attemptId}:settled`, type: 'settled', status: 'complete' }];
  return contract;
}

async function createDurabilityHarness(t, { contract = structuredClone(goldenRuntimeContracts.running), restored = null, onSave, reconcileCommit, validateCheckpoint, notifications = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'durability-core-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'manifest.json');
  await writeFile(file, '{}', 'utf8');
  const diskStore = createManifestJobStore(file);
  const store = {
    load: () => diskStore.load(),
    save: (value, options) => onSave ? onSave(value, options, () => diskStore.save(value, options)) : diskStore.save(value, options),
  };
  const port = {
    store,
    inputRef: { id: 'item-1', hash: 'sha-item-1', size: 64 },
    notifications,
    validateInput: async () => {},
    validateCheckpoint: validateCheckpoint || (async () => {}),
    reconcileCommit: reconcileCommit || (async () => null),
  };
  const durability = createDurability(port, contract, restored);
  return { dir, file, diskStore, store, port, contract, durability };
}

test('coalescedLive batches concurrent persists behind an active write and advances revision accurately', async t => {
  const firstEntered = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  t.after(() => releaseFirst.resolve());
  const observedSaves = [];
  const { diskStore, contract, durability } = await createDurabilityHarness(t, {
    onSave: async (value, options, commit) => {
      observedSaves.push({ expectedRevision: options.expectedRevision, done: value.contract.progress.done });
      if (observedSaves.length === 1) {
        firstEntered.resolve();
        await releaseFirst.promise;
      }
      return commit();
    },
  });

  const p1 = durability.persist();
  await firstEntered.promise;

  contract.progress.done = 1;
  const p2 = durability.persist();
  contract.progress.done = 2;
  const p3 = durability.persist();
  contract.progress.done = 3;
  const p4 = durability.persist();
  assert.equal(p2, p3);
  assert.equal(p3, p4);

  releaseFirst.resolve();
  await Promise.all([p1, p2, p3, p4]);

  assert.deepEqual(observedSaves, [
    { expectedRevision: null, done: 0 },
    { expectedRevision: 1, done: 3 },
  ]);
  assert.equal(durability.metadata.revision, 2);
  const saved = await diskStore.load();
  assert.equal(saved.revision, 2);
  assert.equal(saved.contract.progress.done, 3);

  contract.progress.done = 4;
  await durability.persist();
  assert.equal(durability.metadata.revision, 3);
  assert.equal(observedSaves[2].expectedRevision, 2);
  assert.equal((await diskStore.load()).contract.progress.done, 4);
});

test('coalescedLive rejects every queued caller when the coalesced save fails and keeps revision consistent', async t => {
  const firstEntered = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  t.after(() => releaseFirst.resolve());
  const diskFailure = Object.assign(new Error('coalesced disk failure'), { code: 'EIO' });
  let saveCalls = 0;
  const { diskStore, contract, durability } = await createDurabilityHarness(t, {
    onSave: async (_value, _options, commit) => {
      saveCalls++;
      if (saveCalls === 1) {
        firstEntered.resolve();
        await releaseFirst.promise;
        return commit();
      }
      if (saveCalls === 2) throw diskFailure;
      return commit();
    },
  });

  const p1 = durability.persist();
  await firstEntered.promise;

  contract.progress.done = 10;
  const p2 = durability.persist();
  contract.progress.done = 20;
  const p3 = durability.persist();
  contract.progress.done = 30;
  const p4 = durability.persist();

  releaseFirst.resolve();
  await p1;
  const settled = await Promise.allSettled([p2, p3, p4]);
  assert.equal(settled.length, 3);
  for (const outcome of settled) {
    assert.equal(outcome.status, 'rejected');
    assert.equal(outcome.reason, diskFailure);
  }
  assert.equal(durability.metadata.revision, 1);
  assert.equal((await diskStore.load()).revision, 1);

  // Queue stays healthy after the failed batch and persists cleanly against revision 1.
  contract.progress.done = 31;
  await durability.persist();
  assert.equal(durability.metadata.revision, 2);
  const recovered = await diskStore.load();
  assert.equal(recovered.revision, 2);
  assert.equal(recovered.contract.progress.done, 31);
});

test('coalescedLive fans out validation errors to all queued callers without poisoning later writes', async t => {
  const firstEntered = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  t.after(() => releaseFirst.resolve());
  let saves = 0;
  const { diskStore, contract, durability } = await createDurabilityHarness(t, {
    onSave: async (_value, _options, commit) => {
      if (++saves === 1) {
        firstEntered.resolve();
        await releaseFirst.promise;
      }
      return commit();
    },
  });

  const p1 = durability.persist();
  await firstEntered.promise;

  contract.progress.percent = NaN;
  const p2 = durability.persist();
  const p3 = durability.persist();

  releaseFirst.resolve();
  await p1;
  const outcomes = await Promise.allSettled([p2, p3]);
  for (const outcome of outcomes) {
    assert.equal(outcome.status, 'rejected');
    assert.equal(outcome.reason.code, 'invalid-store-shape');
  }
  assert.equal(durability.metadata.revision, 1);

  contract.progress.percent = 50;
  await durability.persist();
  assert.equal(durability.metadata.revision, 2);
  assert.equal((await diskStore.load()).contract.progress.percent, 50);
});

test('preflight reconcileCommit enforces artifact-conflict for null receipts and unpublished complete commits', async t => {
  const runCase = async ({ commitStatus, receipt }) => {
    const initial = await createDurabilityHarness(t);
    initial.durability.metadata.commits.push({
      stepKey: 'proofread:1',
      attemptId: initial.contract.attemptId,
      status: commitStatus,
      receipt: commitStatus === 'complete' ? { refs: [{ kind: 'source', id: 's-1' }] } : null,
    });
    await initial.durability.persist();
    const saved = await initial.diskStore.load();
    let validatedCheckpoint = null;
    const restoredContract = structuredClone(saved.contract);
    const durability = createDurability({
      ...initial.port,
      validateCheckpoint: async checkpoint => { validatedCheckpoint = checkpoint; },
      reconcileCommit: async () => receipt,
    }, restoredContract, saved);
    return { diskStore: initial.diskStore, durability, getValidatedCheckpoint: () => validatedCheckpoint };
  };

  // Null receipt -> artifact-conflict (even when pending).
  const nullCase = await runCase({ commitStatus: 'pending', receipt: null });
  await assert.rejects(nullCase.durability.preflight(1), { code: 'artifact-conflict' });
  assert.equal((await nullCase.diskStore.load()).commits.length, 1);

  // { notPublished: true } on an already-complete commit -> artifact-conflict.
  const conflictCase = await runCase({ commitStatus: 'complete', receipt: { notPublished: true } });
  await assert.rejects(conflictCase.durability.preflight(1), { code: 'artifact-conflict' });
  assert.equal((await conflictCase.diskStore.load()).commits[0].status, 'complete');

  // { notPublished: true } on a pending commit -> drops commit cleanly without conflict.
  const unpublishedPending = await runCase({ commitStatus: 'pending', receipt: { notPublished: true } });
  await unpublishedPending.durability.preflight(1);
  assert.deepEqual(unpublishedPending.durability.metadata.commits, []);
  assert.deepEqual((await unpublishedPending.diskStore.load()).commits, []);

  // Published receipt on pending commit -> promotes to complete and saves validated checkpoint.
  const checkpoint = { version: 1, ref: 'cp-1', digest: 'sha-cp-1', stepKey: 'proofread:1' };
  const promoted = await runCase({ commitStatus: 'pending', receipt: { refs: [{ kind: 'source', id: 's-2' }], checkpoint } });
  await promoted.durability.preflight(1);
  assert.deepEqual(promoted.getValidatedCheckpoint(), checkpoint);
  const persisted = await promoted.diskStore.load();
  assert.equal(persisted.commits[0].status, 'complete');
  assert.deepEqual(persisted.commits[0].receipt, { refs: [{ kind: 'source', id: 's-2' }], checkpoint });
  assert.deepEqual(persisted.checkpoint, checkpoint);
});

test('deliverSettled records delivery cleanly and degrades to delivery-record-unavailable on store write failure', async t => {
  // Clean persist: writes claimed -> delivers once -> writes delivered with no notificationError.
  const delivered = [];
  const clean = await createDurabilityHarness(t, {
    contract: settledContract(),
    notifications: [{
      channel: 'inbox',
      idempotent: true,
      deliver: async (event, view) => { delivered.push({ eventId: event.eventId, status: view.status }); },
    }],
  });
  await clean.durability.persist();
  await clean.durability.deliver();
  assert.equal(clean.contract.detail.notificationError, undefined);
  assert.deepEqual(delivered, [{ eventId: clean.contract.events[0].eventId, status: 'complete' }]);
  const savedClean = await clean.diskStore.load();
  assert.deepEqual(savedClean.deliveries, [{ eventId: clean.contract.events[0].eventId, channel: 'inbox', status: 'delivered' }]);
  // Already delivered sink is not redelivered.
  await clean.durability.deliver();
  assert.equal(delivered.length, 1);

  // Claim-time store failure: records notificationError, does not invoke sink, preserves settled state.
  let claimSinkCalls = 0;
  let claimSaveCount = 0;
  const claimFail = await createDurabilityHarness(t, {
    contract: settledContract(),
    notifications: [{ channel: 'inbox', idempotent: false, deliver: async () => { claimSinkCalls++; } }],
    onSave: async (_value, _options, commit) => {
      if (++claimSaveCount === 2) throw Object.assign(new Error('claim write failed'), { code: 'EIO' });
      return commit();
    },
  });
  await claimFail.durability.persist();
  await claimFail.durability.deliver();
  assert.equal(claimSinkCalls, 0);
  assert.equal(claimFail.contract.detail.notificationError, 'delivery-record-unavailable');
  assert.equal(claimFail.contract.status, 'complete');
  assert.equal(claimFail.contract.events.length, 1);

  // Post-delivery store failure: sink ran, notificationError recorded, settled state intact, drain resolves.
  let postSinkCalls = 0;
  let postSaveCount = 0;
  const postFail = await createDurabilityHarness(t, {
    contract: settledContract(),
    notifications: [{ channel: 'inbox', idempotent: true, deliver: async () => { postSinkCalls++; } }],
    onSave: async (_value, _options, commit) => {
      if (++postSaveCount === 3) throw Object.assign(new Error('final write failed'), { code: 'EIO' });
      return commit();
    },
  });
  await postFail.durability.persist();
  await postFail.durability.deliver();
  await postFail.durability.drain();
  assert.equal(postSinkCalls, 1);
  assert.equal(postFail.contract.detail.notificationError, 'delivery-record-unavailable');
  assert.equal(postFail.contract.status, 'complete');
  assert.equal(postFail.contract.events.length, 1);
});

test('durable checkpoint pause with a throwing presentation persists failed invalid-presentation cleanly', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers();
  const f = await durableFixture(t, async context => {
    context.present(({ status }) => {
      if (status === 'paused') throw new Error('broken durable paused presentation');
      return { title: 'Durable checkpoint presentation probe' };
    });
    entered.resolve();
    await new Promise(resolve => {
      if (context.pauseSignal.aborted || context.signal.aborted) return resolve();
      context.pauseSignal.addEventListener('abort', resolve, { once: true });
      context.signal.addEventListener('abort', resolve, { once: true });
    });
    await context.saveCheckpoint({ version: 1, ref: 'saved:one', digest: 'sha-saved-one', stepKey: 'safe' });
    return { refs: [] };
  }, { recoveryMode: 'resume-checkpoint', pauseMode: 'checkpoint' });

  const submitted = await f.port.submit('persist', {});
  await entered.promise;
  await f.port.control(submitted.jobId, 'pause');
  const ended = await f.port.wait(submitted.jobId, { timeoutMs: 2000 });
  const status = f.port.status(submitted.jobId);
  const listed = f.port.list();
  const saved = await f.store.load();
  const latestAttempt = ended.runtime.attempts.at(-1);

  assert.equal(ended.status, 'failed');
  assert.equal(ended.stage.code, 'failed');
  assert.equal(ended.error.code, 'invalid-presentation');
  assert.equal(ended.detail.durabilityError, undefined);
  assert.equal(ended.actions.retry.available, true);
  assert.equal(typeof ended.finishedAt, 'string');
  assert.equal(ended.endReason, undefined);
  assert.equal(latestAttempt.status, 'failed');
  assert.equal(latestAttempt.endReason, undefined);
  const settledEvents = ended.events.filter(event => event.type === 'settled');
  assert.equal(settledEvents.length, 1);
  assert.equal(settledEvents[0].status, 'failed');
  assert.equal(status.error.code, 'invalid-presentation');
  assert.equal(listed.length, 1);
  assert.equal(listed[0].error.code, 'invalid-presentation');
  assert.equal(saved.contract.status, 'failed');
  assert.equal(saved.contract.error.code, 'invalid-presentation');
  assert.equal(saved.contract.detail.durabilityError, undefined);
  assert.equal(saved.contract.runtime.attempts.at(-1).endReason, undefined);
  assert.doesNotThrow(() => validateRuntimeContract(ended));
  assert.doesNotThrow(() => validateRuntimeContract(saved.contract));
});

test('durable checkpoint pause with a failing store.save remains readable and records one settled event', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers();
  const f = await durableFixture(t, async context => {
    entered.resolve();
    await new Promise(resolve => {
      if (context.pauseSignal.aborted || context.signal.aborted) return resolve();
      context.pauseSignal.addEventListener('abort', resolve, { once: true });
      context.signal.addEventListener('abort', resolve, { once: true });
    });
    await context.saveCheckpoint({ version: 1, ref: 'saved:one', digest: 'sha-saved-one', stepKey: 'safe' });
    return { refs: [] };
  }, { recoveryMode: 'resume-checkpoint', pauseMode: 'checkpoint' });

  const outcomes = [];
  const start = f.executor.start;
  f.executor.start = options => start({
    ...options,
    run: () => { const pending = options.run(); outcomes.push(pending); return pending; },
  });

  const open = f.definition.persistence.open;
  f.definition.persistence.open = async input => {
    const port = await open(input);
    return {
      ...port,
      store: {
        ...port.store,
        save: async (value, options) => {
          if (value.contract.status === 'paused') throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          return port.store.save(value, options);
        },
      },
    };
  };

  const submitted = await f.port.submit('persist', {});
  await entered.promise;
  await f.port.control(submitted.jobId, 'pause');
  const ended = await f.port.wait(submitted.jobId, { timeoutMs: 2000 });
  const status = f.port.status(submitted.jobId);
  const listed = f.port.list();
  const latestAttempt = ended.runtime.attempts.at(-1);
  const settledEvents = ended.events.filter(event => event.type === 'settled');

  assert.deepEqual(await outcomes[0], { status: 'failed' });
  assert.equal(ended.status, 'failed');
  assert.equal(ended.stage.code, 'failed');
  assert.equal(typeof ended.finishedAt, 'string');
  assert.equal(ended.error.code, 'store-write-failed');
  assert.equal(ended.detail.durabilityError, 'ENOSPC');
  assert.equal(ended.endReason, undefined);
  assert.equal(ended.runtime.activeAttemptId, null);
  assert.equal(latestAttempt.status, 'failed');
  assert.equal(latestAttempt.endReason, undefined);
  assert.equal(typeof latestAttempt.finishedAt, 'string');
  assert.equal(settledEvents.length, 1);
  assert.equal(settledEvents[0].status, 'failed');
  assert.equal(ended.actions.retry.available, false);
  assert.equal(ended.actions.retry.reason.code, 'store-write-failed');
  assert.equal(status.status, 'failed');
  assert.equal(status.stage.code, 'failed');
  assert.equal(listed.length, 1);
  assert.equal(listed[0].jobId, submitted.jobId);
  assert.equal(listed[0].status, 'failed');
  assert.doesNotThrow(() => validateRuntimeContract(ended));
});

test('durable user cancellation with a failing store.save clears endReason and updates the settled event to failed', { timeout: 5000 }, async t => {
  const entered = Promise.withResolvers();
  const f = await durableFixture(t, async context => {
    entered.resolve();
    await new Promise(resolve => {
      if (context.signal.aborted) return resolve();
      context.signal.addEventListener('abort', resolve, { once: true });
    });
    return { refs: [] };
  });

  const outcomes = [];
  const start = f.executor.start;
  f.executor.start = options => start({
    ...options,
    run: () => { const pending = options.run(); outcomes.push(pending); return pending; },
  });

  const open = f.definition.persistence.open;
  f.definition.persistence.open = async input => {
    const port = await open(input);
    return {
      ...port,
      store: {
        ...port.store,
        save: async (value, options) => {
          if (value.contract.status === 'cancelled') throw Object.assign(new Error('disk io'), { code: 'EIO' });
          return port.store.save(value, options);
        },
      },
    };
  };

  const submitted = await f.port.submit('persist', {});
  await entered.promise;
  await f.port.control(submitted.jobId, 'cancel');
  const ended = await f.port.wait(submitted.jobId, { timeoutMs: 2000 });
  const status = f.port.status(submitted.jobId);
  const listed = f.port.list();
  const latestAttempt = ended.runtime.attempts.at(-1);
  const settledEvents = ended.events.filter(event => event.type === 'settled');

  assert.deepEqual(await outcomes[0], { status: 'failed' });
  assert.equal(ended.status, 'failed');
  assert.equal(ended.stage.code, 'failed');
  assert.equal(typeof ended.finishedAt, 'string');
  assert.equal(ended.error.code, 'store-write-failed');
  assert.equal(ended.detail.durabilityError, 'EIO');
  assert.equal(ended.endReason, undefined);
  assert.equal(latestAttempt.status, 'failed');
  assert.equal(latestAttempt.endReason, undefined);
  assert.equal(typeof latestAttempt.finishedAt, 'string');
  assert.equal(settledEvents.length, 1);
  assert.equal(settledEvents[0].status, 'failed');
  assert.equal(status.endReason, undefined);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].endReason, undefined);
  assert.doesNotThrow(() => validateRuntimeContract(ended));
});

test('durable completion with a failing store.save updates the settled event to failed and reports failed outcome', { timeout: 5000 }, async t => {
  const f = await durableFixture(t, async () => ({ refs: [] }));
  const outcomes = [];
  const start = f.executor.start;
  f.executor.start = options => start({
    ...options,
    run: () => { const pending = options.run(); outcomes.push(pending); return pending; },
  });

  const open = f.definition.persistence.open;
  f.definition.persistence.open = async input => {
    const port = await open(input);
    return {
      ...port,
      store: {
        ...port.store,
        save: async (value, options) => {
          if (value.contract.status === 'complete') throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
          return port.store.save(value, options);
        },
      },
    };
  };

  const submitted = await f.port.submit('persist', {});
  const ended = await f.port.wait(submitted.jobId, { timeoutMs: 2000 });
  const latestAttempt = ended.runtime.attempts.at(-1);
  const settledEvents = ended.events.filter(event => event.type === 'settled');

  assert.deepEqual(await outcomes[0], { status: 'failed' });
  assert.equal(ended.status, 'failed');
  assert.equal(ended.stage.code, 'failed');
  assert.equal(typeof ended.finishedAt, 'string');
  assert.equal(ended.error.code, 'store-write-failed');
  assert.equal(ended.detail.durabilityError, 'ENOSPC');
  assert.equal(ended.endReason, undefined);
  assert.equal(latestAttempt.status, 'failed');
  assert.equal(latestAttempt.endReason, undefined);
  assert.equal(settledEvents.length, 1);
  assert.equal(settledEvents[0].status, 'failed');
  assert.doesNotThrow(() => validateRuntimeContract(ended));
});
