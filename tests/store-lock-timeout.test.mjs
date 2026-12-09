import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { withStoreLock } from '../lib/store-lock.js';
import lockfile from 'proper-lockfile';

test('a zero-retry writer reports the held lock instead of waiting silently, then writes after release', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-lock-timeout-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const baseline = new Store(root);
  await baseline.update(state => {
    state.notes.push({ id: 'baseline-note', title: 'Baseline', body: 'Before lock contention.' });
  });

  const release = await lockfile.lock(root, { realpath: true, retries: 0 });
  try {
    await assert.rejects(
      () => withStoreLock(root, async () => 'must not run', { retry: { retries: 0 } }),
      error => error?.code === 'ELOCKED' || /lock/i.test(error?.message || ''),
    );
  } finally {
    await release();
  }

  const after = new Store(root);
  await after.update(state => {
    state.notes.push({ id: 'after-lock', title: 'After lock', body: 'Writable again.' });
  });
  const state = await after.read();
  assert.deepEqual(state.notes.map(note => note.id), ['baseline-note', 'after-lock']);
});
