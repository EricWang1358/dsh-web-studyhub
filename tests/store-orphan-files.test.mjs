import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';

test('Store.read ignores residual temporary files and unreferenced orphan shards', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-orphan-files-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const store = new Store(root);
  await store.update(state => {
    state.notes.push({ id: 'committed-note', title: 'Committed', body: 'This is the only valid note.' });
  });

  const orphanTemp = join(root, 'study-workspace.json.orphan.tmp');
  const orphanShardDir = join(root, 'shards', 'misc');
  const orphanShard = join(orphanShardDir, 'notes.orphan.json');
  await mkdir(orphanShardDir, { recursive: true });
  await writeFile(orphanTemp, JSON.stringify({ version: 99, revision: 99, notes: [{ id: 'temp-orphan' }] }), 'utf8');
  await writeFile(orphanShard, JSON.stringify([{ id: 'shard-orphan', title: 'Orphan', body: 'Never adopted' }]), 'utf8');

  const reopened = new Store(root);
  const state = await reopened.read();
  assert.deepEqual(state.notes.map(note => note.id), ['committed-note']);
  assert.equal(state.revision, 1);
  assert.equal(state.storageIssues, undefined);
  assert.equal(await reopened.update(next => { next.notes.push({ id: 'after-orphan', title: 'After orphan', body: 'Writable' }); return true; }), true);
  const after = await reopened.read();
  assert.deepEqual(after.notes.map(note => note.id), ['committed-note', 'after-orphan']);
  assert.equal(after.storageIssues, undefined);
});
