import test from 'node:test';
import assert from 'node:assert/strict';
import { runConcurrentWrites } from '../scripts/qa/crash-consistency-concurrent.mjs';

test('two real processes write 1000 unique cards each without losing any', async () => {
  const result = await runConcurrentWrites({ workers: 2, perWorker: 1000 });
  assert.equal(result.workers, 2);
  assert.equal(result.perWorker, 1000);
  assert.equal(result.accepted, true, JSON.stringify(result));
  assert.equal(result.cardCount, 2000);
  assert.equal(result.revision, 2001);
  assert.deepEqual(result.results.map(worker => [worker.succeeded, worker.failed]), [[1000, 0], [1000, 0]]);
});
