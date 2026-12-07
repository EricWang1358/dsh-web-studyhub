import test from 'node:test';
import assert from 'node:assert/strict';
import { compactRuntimeHistory, foldRecordUsage } from '../lib/jobs/compaction.js';

function makeCall(callId, overrides = {}) {
  return {
    callId,
    status: 'ok',
    kind: 'author',
    modelRequest: false,
    accounting: 'recorded',
    ...overrides,
  };
}

function makeStep(stepRunId, stepKey, status = 'complete') {
  return { stepRunId, stepKey, status };
}

test('compactRuntimeHistory returns false without mutating record when within limits', () => {
  const record = {
    calls: [makeCall('c1'), makeCall('c2')],
    runtime: { steps: [makeStep('sr1', 's1')] },
  };
  const metadata = { requestIntents: [{ callId: 'c1', status: 'completed', stepRunId: 'sr1' }] };

  const changed = compactRuntimeHistory(record, metadata, {
    retainedCalls: 2,
    retainedSteps: 1,
    retainedIntents: 1,
  });

  assert.equal(changed, false);
  assert.equal(Object.hasOwn(record, 'detail'), false);
  assert.equal(record.calls.length, 2);
  assert.equal(metadata.requestIntents.length, 1);
});

test('compactRuntimeHistory retains pending intents past keepFrom and accumulates archivedIntents across passes', () => {
  const record = { calls: [], runtime: { steps: [] } };
  const metadata = {
    requestIntents: [
      { callId: 'i1', status: 'completed', stepRunId: 'sr1' },
      { callId: 'i2', status: 'pending', stepRunId: 'sr2' },
      { callId: 'i3', status: 'not-dispatched', stepRunId: 'sr3' },
      { callId: 'i4', status: 'completed', stepRunId: 'sr4' },
      { callId: 'i5', status: 'not-dispatched', stepRunId: 'sr5' },
    ],
  };
  const limits = { retainedIntents: 2, retainedCalls: 10, retainedSteps: 10 };

  assert.equal(compactRuntimeHistory(record, metadata, limits), true);
  assert.deepEqual(metadata.requestIntents.map(item => item.callId), ['i2', 'i4', 'i5']);
  assert.deepEqual(record.detail.archivedIntents, { completed: 1, notDispatched: 1 });

  metadata.requestIntents.push(
    { callId: 'i6', status: 'completed', stepRunId: 'sr6' },
    { callId: 'i7', status: 'completed', stepRunId: 'sr7' },
  );
  assert.equal(compactRuntimeHistory(record, metadata, limits), true);
  assert.deepEqual(metadata.requestIntents.map(item => item.callId), ['i2', 'i6', 'i7']);
  assert.deepEqual(record.detail.archivedIntents, { completed: 2, notDispatched: 2 });
});

test('compactRuntimeHistory retains active, owesAccounting, and pending-intent calls while carrying over archivedCalls', () => {
  const limits = { retainedCalls: 2, retainedIntents: 10, retainedSteps: 10 };
  const metadata = {
    requestIntents: [
      { callId: 'c-intent', status: 'pending', stepRunId: 'sr-intent' },
      { callId: 'c-settled-ok', status: 'completed', stepRunId: 'sr-ok' },
    ],
  };
  const record = {
    calls: [
      makeCall('c-settled-ok', {
        modelRequest: true,
        runner: 'direct',
        tokenUsage: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1 },
      }),
      makeCall('c-settled-fail', {
        status: 'failed',
        modelRequest: true,
        runner: 'subagent',
      }),
      makeCall('c-wait', { kind: 'wait', status: 'ok' }),
      makeCall('c-running', { status: 'running' }),
      makeCall('c-waiting', { status: 'waiting' }),
      makeCall('c-owes-ledger', { accounting: 'pending', ledgerEvent: { id: 'le-1' } }),
      makeCall('c-owes-usage', {
        accounting: 'pending',
        modelRequest: true,
        tokenUsage: { uncachedInputTokens: 3, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }),
      makeCall('c-intent', { status: 'failed', accounting: 'recorded' }),
      makeCall('c-tail-1'),
      makeCall('c-tail-2'),
    ],
    runtime: { steps: [] },
  };

  assert.equal(compactRuntimeHistory(record, metadata, limits), true);
  assert.deepEqual(
    record.calls.map(call => call.callId),
    ['c-running', 'c-waiting', 'c-owes-ledger', 'c-owes-usage', 'c-intent', 'c-tail-1', 'c-tail-2'],
  );
  assert.deepEqual(record.detail.archivedCalls, {
    totalCalls: 3,
    modelCalls: 2,
    knownModelCalls: 1,
    tokenUsage: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1 },
    runners: ['direct', 'subagent'],
    stageCounts: { author: { done: 1, total: 2 } },
  });

  // Second pass: once c-owes-ledger settles, it archives into carried-over totals and runners.
  record.calls.find(call => call.callId === 'c-owes-ledger').accounting = 'recorded';
  record.calls.unshift(makeCall('c-pass2', {
    kind: 'proofread',
    modelRequest: true,
    runner: 'worker-c',
    tokenUsage: { uncachedInputTokens: 4, outputTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 3 },
  }));
  assert.equal(compactRuntimeHistory(record, metadata, limits), true);
  assert.equal(record.calls.some(call => call.callId === 'c-owes-ledger'), false);
  assert.deepEqual(record.detail.archivedCalls, {
    totalCalls: 5,
    modelCalls: 3,
    knownModelCalls: 2,
    tokenUsage: { uncachedInputTokens: 14, outputTokens: 11, cacheReadTokens: 2, cacheWriteTokens: 4 },
    runners: ['direct', 'subagent', 'worker-c'],
    stageCounts: {
      author: { done: 2, total: 3 },
      proofread: { done: 1, total: 1 },
    },
  });
});

test('compactRuntimeHistory retains active, call/intent-referenced, and checkpoint steps across passes', () => {
  const limits = { retainedSteps: 1, retainedCalls: 10, retainedIntents: 10 };
  const metadata = {
    checkpoint: { stepKey: 'step-cp' },
    requestIntents: [{ callId: 'ci', status: 'completed', stepRunId: 'sr-intent' }],
  };
  const record = {
    calls: [{ callId: 'c1', stepRunId: 'sr-call' }],
    runtime: {
      steps: [
        makeStep('sr-drop-1', 'step-drop-1', 'complete'),
        makeStep('sr-queued', 'step-queued', 'queued'),
        makeStep('sr-running', 'step-running', 'running'),
        makeStep('sr-call', 'step-call', 'complete'),
        makeStep('sr-intent', 'step-intent', 'failed'),
        makeStep('sr-cp', 'step-cp', 'complete'),
        makeStep('sr-tail', 'step-tail', 'complete'),
      ],
    },
  };

  assert.equal(compactRuntimeHistory(record, metadata, limits), true);
  assert.deepEqual(
    record.runtime.steps.map(step => step.stepRunId),
    ['sr-queued', 'sr-running', 'sr-call', 'sr-intent', 'sr-cp', 'sr-tail'],
  );
  assert.equal(record.detail.archivedSteps, 1);

  record.runtime.steps.unshift(makeStep('sr-drop-2', 'step-drop-2', 'failed'));
  assert.equal(compactRuntimeHistory(record, metadata, limits), true);
  assert.equal(record.runtime.steps.some(step => step.stepRunId === 'sr-drop-2'), false);
  assert.equal(record.detail.archivedSteps, 2);
});

test('foldRecordUsage combines archived and live model calls, usageIncomplete, and mixed execution mode', () => {
  const mixedRecord = {
    detail: {
      archivedCalls: {
        totalCalls: 3,
        modelCalls: 2,
        knownModelCalls: 1,
        tokenUsage: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
        runners: ['direct'],
      },
    },
    calls: [
      makeCall('live-non-model', { modelRequest: false, runner: 'ignored-runner' }),
      makeCall('live-model', {
        modelRequest: true,
        runner: 'subagent',
        tokenUsage: { uncachedInputTokens: 4, outputTokens: 6, cacheReadTokens: 2, cacheWriteTokens: 1 },
      }),
    ],
    execution: { mode: null },
  };

  foldRecordUsage(mixedRecord);
  assert.deepEqual(mixedRecord.usage, {
    calls: 3,
    tokens: 28,
    tokenUsage: { uncachedInputTokens: 14, outputTokens: 11, cacheReadTokens: 2, cacheWriteTokens: 1 },
  });
  assert.equal(mixedRecord.detail.usageIncomplete, true);
  assert.equal(mixedRecord.execution.mode, 'mixed');

  const completeSingleRunner = {
    detail: {
      archivedCalls: {
        totalCalls: 1,
        modelCalls: 1,
        knownModelCalls: 1,
        tokenUsage: { uncachedInputTokens: 5, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 },
        runners: ['direct'],
      },
    },
    calls: [
      makeCall('live-known', {
        modelRequest: true,
        runner: 'direct',
        tokenUsage: { uncachedInputTokens: 2, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }),
    ],
    execution: { mode: null },
  };
  foldRecordUsage(completeSingleRunner);
  assert.equal(completeSingleRunner.usage.calls, 2);
  assert.equal(completeSingleRunner.usage.tokens, 11);
  assert.equal(completeSingleRunner.detail.usageIncomplete, false);
  assert.equal(completeSingleRunner.execution.mode, 'direct');

  const liveUnknown = {
    detail: {},
    calls: [makeCall('live-missing-usage', { modelRequest: true, runner: 'subagent' })],
    execution: { mode: null },
  };
  foldRecordUsage(liveUnknown);
  assert.deepEqual(liveUnknown.usage, { calls: 1, tokens: null, tokenUsage: null });
  assert.equal(liveUnknown.detail.usageIncomplete, true);
  assert.equal(liveUnknown.execution.mode, 'subagent');
});
