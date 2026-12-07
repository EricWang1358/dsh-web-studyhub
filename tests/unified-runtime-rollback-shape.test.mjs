import test from 'node:test';
import assert from 'node:assert/strict';
import { AttemptSchema, StepSchema, readJobContract, validateRuntimeContract } from '../lib/jobs/contract.js';
import { validateStoredJob } from '../lib/jobs/store.js';
import { durableFixture } from './fixtures/unified-runtime-durable.mjs';
import { validateStoredJob as acceptedByRelease } from './fixtures/release-2.7.1/store.js';

// Turning the switches off and going back to the previous release must keep every library readable: release 2.7.1 validates each manifest
// with a closed schema, and one it cannot read fails its whole snapshot. So every manifest the current runtime writes, at every point of a
// Job's life, must be accepted by that release's own validator (a verbatim copy in tests/fixtures/release-2.7.1).
const policy = { purpose: 'author', feature: 'generate', requestedEffort: 'default', executionMode: 'direct', budget: null };

/** A Job that makes the kinds of request the runtime knows, and checks the manifest on disk after each of them. */
async function writes(t, requests) {
  const seen = [];
  const f = await durableFixture(t, async context => {
    for (const [index, meta, outcome] of requests) {
      const step = context.gateway.step(`step:${index}`, policy);
      await step.run(() => step.observe(meta, async () => {
        seen.push(await f.store.load()); // the manifest while the request is in flight
        return outcome();
      })).catch(() => {});
    }
    return { refs: [], completeness: 'complete' };
  });
  const job = await f.port.submit('persist', {});
  await f.port.wait(job.jobId);
  return [...seen, await f.store.load()];
}

const ok = () => ({ value: 'text', status: 200 }), refused = () => { throw new Error('provider refused'); };

test('a manifest written at any point of a Job is one the previous release reads', async t => {
  const manifests = await writes(t, [
    [1, { boundary: 'external-request', kind: 'author' }, ok], // a side effect, answered
    [2, { boundary: 'external-request', kind: 'create', sideEffect: true }, refused], // a side effect whose outcome stays unknown
    [3, { boundary: 'external-request', kind: 'transcribe', sideEffect: false }, ok], // changes nothing remote
    [4, { boundary: 'host-attempt', kind: 'proofread', sideEffect: false }, refused],
    [5, { boundary: 'local-wait', kind: 'wait', reason: 'rate-limit' }, ok],
  ]);
  assert.equal(manifests.length, 6);
  for (const manifest of manifests) assert.doesNotThrow(() => acceptedByRelease(structuredClone(manifest)), JSON.stringify(manifest.requestIntents));
  // Only the requests with a side effect leave an intent: one changing nothing remote is simply asked again after a crash.
  assert.deepEqual(manifests.at(-1).requestIntents.map(intent => [intent.stepKey, intent.status]), [['step:1', 'completed'], ['step:2', 'pending']]);
});

test('vision lane, visionRoute, and vision call labels stay compatible with the v2.7.1 rollback shape and closed Step/Attempt schemas', async t => {
  const seen = [];
  const visionLabels = {
    stage: 'vision',
    assetId: 'doc-1:p4:fig-2',
    visionTier: 'core',
    page: 4,
    imageCount: 1,
    imageBytes: 8192,
  };
  const f = await durableFixture(t, async context => {
    const step = context.gateway.step('vision:1', policy, {
      model: 'vision',
      visionRoute: 'vision-deep',
      labels: visionLabels,
    });
    await step.run(() => step.observe({ boundary: 'host-attempt', kind: 'author', sideEffect: false }, async () => {
      seen.push(await f.store.load());
      return ok();
    }));
    return { refs: [], completeness: 'complete' };
  });
  const job = await f.port.submit('persist', {});
  await f.port.wait(job.jobId);
  const manifests = [...seen, await f.store.load()];
  assert.equal(manifests.length, 2);
  for (const manifest of manifests) {
    assert.doesNotThrow(() => acceptedByRelease(structuredClone(manifest)), 'v2.7.1 validator must accept vision call metadata');
  }
  const [call] = manifests.at(-1).contract.calls;
  assert.equal(call.visionRoute, 'vision-deep');
  assert.equal(call.assetId, visionLabels.assetId);
  assert.equal(call.visionTier, visionLabels.visionTier);
  assert.equal(call.page, visionLabels.page);
  assert.equal(call.imageCount, visionLabels.imageCount);
  assert.equal(call.imageBytes, visionLabels.imageBytes);

  // Production validators (readJobContract, validateRuntimeContract, validateStoredJob) enforce closed metadata
  // and explicit versions while preserving v1 rollback compatibility without implicit promotion.
  const latestManifest = manifests.at(-1);
  const validatedContract = readJobContract(structuredClone(latestManifest.contract));
  assert.equal(validatedContract.jobId, latestManifest.contract.jobId);
  assert.equal(validatedContract.calls[0].visionRoute, 'vision-deep');
  const v1Rollback = readJobContract({ contractVersion: 1, id: 'legacy-rollback-1', status: 'running' });
  assert.equal(v1Rollback.contractVersion, 1);
  assert.equal(Object.hasOwn(v1Rollback, 'runtime'), false);
  for (const badVersion of [0, 3, '2', null]) {
    assert.throws(
      () => readJobContract({ ...structuredClone(latestManifest.contract), contractVersion: badVersion }),
      { code: 'unsupported-contract-version' },
    );
  }

  const [attempt] = latestManifest.contract.runtime.attempts;
  const [stepRecord] = latestManifest.contract.runtime.steps;
  assert.throws(() => AttemptSchema({ ...attempt, visionExtra: true }), /unknown metadata field/);
  assert.throws(() => StepSchema({ ...stepRecord, visionExtra: true }), /unknown metadata field/);
  for (const mutate of [
    contract => { contract.runtime.attempts[0].visionExtra = true; },
    contract => { contract.runtime.steps[0].visionExtra = true; },
    contract => { contract.runtime.visionExtra = true; },
    contract => { contract.capabilities.visionExtra = true; },
  ]) {
    const invalidContract = structuredClone(latestManifest.contract);
    mutate(invalidContract);
    assert.throws(() => validateRuntimeContract(invalidContract), { code: 'invalid-contract-shape' });
  }

  assert.equal(validateStoredJob(structuredClone(latestManifest)).contract.jobId, latestManifest.contract.jobId);
  assert.throws(
    () => validateStoredJob({ ...structuredClone(latestManifest), schemaVersion: 2 }),
    { code: 'unsupported-store-version' },
  );
  for (const mutate of [
    envelope => { envelope.visionExtra = true; },
    envelope => { envelope.inputRef.visionExtra = true; },
  ]) {
    const invalidEnvelope = structuredClone(latestManifest);
    mutate(invalidEnvelope);
    assert.throws(() => validateStoredJob(invalidEnvelope), { code: 'invalid-store-shape' });
  }
});
