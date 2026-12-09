import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';

test('a manifest that references a missing shard is reported and refuses writes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-manifest-before-shard-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const store = new Store(root);
  await store.update(state => {
    state.notes.push({ id: 'safe-note', title: 'Safe', body: 'Committed before the negative control.' });
  });

  const manifestPath = join(root, 'study-workspace.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.shards.notes = 'misc/notes.missing-shard.json';
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const reopened = new Store(root);
  const state = await reopened.read();
  assert.ok(Array.isArray(state.storageIssues) && state.storageIssues.length === 1);
  assert.match(state.storageIssues[0].file, /shards\/misc\/notes\.missing-shard\.json/);

  await assert.rejects(
    () => reopened.update(next => {
      next.notes.push({ id: 'must-not-write', title: 'Must not write', body: 'Negative control.' });
    }),
    /学习库有损坏文件/,
  );
});

test('a malformed list member reports its original shard label and leaves its neighbor readable', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-invalid-shard-member-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const store = new Store(root);
  await store.update(state => { state.sources.push({ id: 'good', title: 'Committed source', text: 'Still readable' }); });

  const manifest = JSON.parse(await readFile(store.path, 'utf8'));
  manifest.shards.sources.unshift(17);
  const raw = JSON.stringify(manifest);
  await writeFile(store.path, raw, 'utf8');

  const reopened = new Store(root);
  reopened.releaseMemory({ force: true });
  const state = await reopened.read();
  assert.deepEqual(state.sources.map(source => source.id), ['good']);
  assert.deepEqual(state.storageIssues, [{ file: 'shards/17', message: 'Missing library shard 17' }]);
  await assert.rejects(() => reopened.update(() => {}), /学习库有损坏文件.*shards\/17/);
  assert.equal(await readFile(store.path, 'utf8'), raw);
});
