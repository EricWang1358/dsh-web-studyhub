import test from 'node:test';
import assert from 'node:assert/strict';
import { runSingleRound, STAGES } from '../scripts/qa/crash-consistency.mjs';

test('success, crash, and timeout all report a stage and recover the temporary library', async () => {
  for (const mode of ['success', 'crash', 'timeout']) {
    const result = await runSingleRound({ stage: 'before-manifest-replace', mode, timeoutMs: 500 });
    assert.equal(result.stage, 'before-manifest-replace');
    assert.equal(result.exitReason, { success: 'completed', crash: 'killed', timeout: 'timeout' }[mode]);
    assert.equal(result.cleaned, true);
    assert.equal(result.independentRead, true);
    if (mode === 'success') {
      assert.equal(result.finalRevision, 2);
      assert.equal(result.finalNoteCount, 1);
    } else {
      assert.equal(result.finalRevision, 1);
      assert.equal(result.finalNoteCount, 0);
      if (mode === 'timeout') assert.equal(result.timeoutMs, 500);
    }
  }
});

test('commit matrix across shard and manifest stages keeps either complete old or complete new state', async () => {
  for (const stage of STAGES) {
    const success = await runSingleRound({ stage, mode: 'success' });
    assert.equal(success.stage, stage);
    assert.equal(success.exitReason, 'completed');
    assert.equal(success.finalRevision, 2);
    assert.equal(success.finalNoteCount, 1);
    assert.equal(success.finalCardCount, 0);
    assert.equal(success.independentRead, true);

    const crash = await runSingleRound({ stage, mode: 'crash' });
    assert.equal(crash.stage, stage);
    assert.equal(crash.exitReason, 'killed');
    assert.equal(crash.independentRead, true);
    if (stage === 'between-shard-replaces') {
      assert.notEqual(crash.stageInfo.replaced.name, crash.stageInfo.pending.name);
    }
    if (stage === 'after-manifest-replace') {
      assert.equal(crash.finalRevision, 2);
      assert.equal(crash.finalNoteCount, 1);
    } else {
      assert.equal(crash.finalRevision, 1);
      assert.equal(crash.finalNoteCount, 0);
    }
  }
});

test('injected I/O failure before shard rename leaves the baseline library readable', async () => {
  const result = await runSingleRound({ stage: 'during-shard-write', mode: 'io-failure' });
  assert.equal(result.stage, 'during-shard-write');
  assert.equal(result.exitReason, 'failed');
  assert.notEqual(result.exitCode, 0);
  assert.equal(result.finalRevision, 1);
  assert.equal(result.finalNoteCount, 0);
  assert.equal(result.cleaned, true);
  assert.equal(result.independentRead, true);
});
