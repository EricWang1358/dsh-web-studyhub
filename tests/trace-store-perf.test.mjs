import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const probe = fileURLToPath(new URL('../scripts/qa/trace-store-perf.mjs', import.meta.url));

for (const count of [1, 21]) {
  test('trace timing verifies the archive and reports separate caller clocks for ' + count + ' samples', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [probe, String(count)]);
    const { samples, bursts, summary, managed, warmup } = JSON.parse(stdout);
    assert.equal(samples.length, count);
    assert.deepEqual(bursts.map(batch => batch.spans), count === 1 ? [1] : [20, 1]);
    assert.equal(managed.samples.length, count);
    assert.equal(managed.verifiedSpans, count + 1, 'the first write is verified but excluded from percentiles');
    assert.equal(managed.warmup.id, 'managed-0');
    assert.equal(managed.samples.at(-1).id, 'managed-' + count);
    for (const row of [warmup, ...samples]) {
      assert.ok(row.callerMs >= row.writeMs && row.callerMs >= row.enqueueMs);
    }
    for (const row of [managed.warmup, ...managed.samples]) {
      assert.ok(row.completionMs >= row.enqueueMs && row.enqueueMs >= 0);
    }
    for (const [source, key, metric] of [
      [samples, 'writeMs', 'writeMs'], [samples, 'callerMs', 'callerMs'],
      [managed.samples, 'enqueueMs', 'managedEnqueueMs'],
      [managed.samples, 'completionMs', 'managedCompletionMs'],
    ]) {
      const sorted = source.map(row => row[key]).sort((a, b) => a - b);
      assert.deepEqual(summary[metric], {
        p50: sorted[Math.ceil(count / 2) - 1], p95: sorted[Math.ceil(count * 0.95) - 1],
      });
    }
  });
}
