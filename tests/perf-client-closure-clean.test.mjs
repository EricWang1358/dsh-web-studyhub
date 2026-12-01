import test from 'node:test';
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { buildHostClient } from '../scripts/build.mjs';
import { readJobContract, validateRuntimeContract } from '../lib/jobs/contract.js';
import { JobSchema } from '../lib/jobs/contract-schema.js';
import { goldenRuntimeContracts } from './fixtures/unified-runtime-contract.mjs';

function workspaceClosureInputs(metafile) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([path, output]) => [basename(path), output]));
  const statics = (name) => outputs.get(name).imports
    .filter((edge) => !edge.external && edge.kind === 'import-statement')
    .map((edge) => basename(edge.path));
  const workspaceEntry = [...outputs].find(([, output]) => output.entryPoint === 'ui/host/workspace.jsx');
  assert.ok(workspaceEntry, 'workspace entry chunk must exist');
  const seen = new Set();
  const pending = [workspaceEntry[0]];
  while (pending.length) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    pending.push(...statics(name));
  }
  const inputs = new Set([...seen].flatMap((name) => Object.keys(outputs.get(name).inputs)));
  return { outputs, inputs };
}

test('workspace static closure excludes schemastery, cosmokit, contract-schema.js, and ui/audio-dashboard.css', async () => {
  const { metafile } = await buildHostClient({ write: false });
  const { outputs, inputs } = workspaceClosureInputs(metafile);
  const inputList = [...inputs];
  assert.equal(inputList.some((path) => /(?:^|[/\\])node_modules[/\\]schemastery[/\\]/.test(path)), false, 'schemastery must stay out of workspace first-load closure');
  assert.equal(inputList.some((path) => /(?:^|[/\\])node_modules[/\\]cosmokit[/\\]/.test(path)), false, 'cosmokit must stay out of workspace first-load closure');
  assert.equal(inputs.has('lib/jobs/contract-schema.js'), false, 'lib/jobs/contract-schema.js must stay out of workspace first-load closure');
  assert.equal(inputs.has('ui/audio-dashboard.css'), false, 'ui/audio-dashboard.css must stay out of workspace first-load closure');

  const audioChunk = [...outputs].find(([, output]) => output.entryPoint === 'ui/AudioDashboard.jsx');
  assert.ok(audioChunk, 'ui/AudioDashboard.jsx must remain a separate lazy chunk');
  assert.equal(Object.hasOwn(audioChunk[1].inputs, 'ui/audio-dashboard.css'), true, 'ui/audio-dashboard.css must be bundled inside ui/AudioDashboard.jsx lazy chunk');
});

test('readJobContract and validateRuntimeContract match JobSchema rejection and acceptance semantics', () => {
  for (const [name, fixture] of Object.entries(goldenRuntimeContracts)) {
    const expected = JobSchema(structuredClone(fixture));
    assert.deepEqual(readJobContract(structuredClone(fixture)), expected, `${name}: readJobContract matches JobSchema`);
    assert.deepEqual(validateRuntimeContract(structuredClone(fixture)), expected, `${name}: validateRuntimeContract matches JobSchema`);
  }

  const cloneRunning = () => structuredClone(goldenRuntimeContracts.running);
  const invalidShapeMutations = [
    ['missing jobId', (job) => { delete job.jobId; }],
    ['empty jobId', (job) => { job.jobId = ''; }],
    ['missing title', (job) => { delete job.title; }],
    ['undefined startedAt', (job) => { job.startedAt = undefined; }],
    ['invalid timestamp', (job) => { job.startedAt = 'not-a-timestamp'; }],
    ['missing error', (job) => { delete job.error; }],
    ['invalid error shape', (job) => { job.error = { message: 123 }; }],
    ['negative progress total', (job) => { job.progress.total = -1; }],
    ['fractional progress total', (job) => { job.progress.total = 1.5; }],
    ['out-of-range percent', (job) => { job.progress.percent = 101; }],
    ['NaN percent', (job) => { job.progress.percent = Number.NaN; }],
    ['null action reason field', (job) => { job.actions.cancel.reason = {}; }],
    ['array action reason', (job) => { job.actions.cancel.reason = []; }],
    ['null event item', (job) => { job.events = [null]; }],
    ['null set setting item', (job) => { job.actions.set.settings = [null]; }],
    ['array detail', (job) => { job.detail = []; }],
    ['undefined in detail', (job) => { job.detail = { nested: undefined }; }],
    ['function in policySnapshot', (job) => { job.runtime.attempts[0].policySnapshot = { fn: () => 1 }; }],
    ['Date in stage.args', (job) => { job.stage.args = { at: new Date('2026-10-05T00:00:00Z') }; }],
    ['unknown closed capabilities field', (job) => { job.capabilities.extra = true; }],
    ['unknown closed dsh executor field', (job) => { job.runtime.attempts[0].executor = { service: 'dsh-jobs', handleId: 'h1', ownerAgentId: 'a1', extra: true }; }],
    ['unknown closed executor field', (job) => { job.runtime.attempts[0].executor = { service: 'study-host', handleId: 'h1', extra: true }; }],
    ['bad observation boundary', (job) => { job.calls[0].observation.boundary = 'unknown'; }],
    ['missing observation requestCount', (job) => { delete job.calls[0].observation.requestCount; }],
  ];

  for (const [label, mutate] of invalidShapeMutations) {
    const forSchema = cloneRunning();
    const mutatedSchema = mutate(forSchema) ?? forSchema;
    assert.throws(() => JobSchema(mutatedSchema), Error, `${label}: JobSchema rejects`);

    const forContract = cloneRunning();
    const mutatedContract = mutate(forContract) ?? forContract;
    assert.throws(() => readJobContract(mutatedContract), { name: 'TypeError', code: 'invalid-contract-shape' }, `${label}: readJobContract rejects`);
    assert.throws(() => validateRuntimeContract(mutatedContract), { name: 'TypeError', code: 'invalid-contract-shape' }, `${label}: validateRuntimeContract rejects`);
  }

  for (const badRoot of ['not-an-object', null, [], { contractVersion: 3 }]) {
    assert.throws(() => readJobContract(badRoot), { name: 'TypeError', code: 'unsupported-contract-version' });
    assert.throws(() => validateRuntimeContract(badRoot), { name: 'TypeError', code: 'unsupported-contract-version' });
  }

  const v1 = { contractVersion: 1, jobId: 'legacy-1', status: 'running' };
  const v1Read = readJobContract(v1);
  assert.deepEqual(v1Read, v1);
  assert.notEqual(v1Read, v1);
});
