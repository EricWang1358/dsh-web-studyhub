import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../../lib/store.js';
import { createDatabase, openDatabase } from './sqlite.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-storage-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const json = new Store(root);
  await json.update(state => {
    state.decks.push({ id: 'd1', title: 'One', cards: [] }, { id: 'd2', title: 'Two', cards: [] });
  });
  return { file: join(root, 'library.sqlite'), state: await json.read(), json };
}

test('sqlite snapshot round-trips JSON and failed writes leave revision and titles intact', async t => {
  const { file, state, json } = await fixture(t);
  await createDatabase(file, state);
  await assert.rejects(createDatabase(file, state), { code: 'EEXIST' });
  const db = openDatabase(file);
  try {
    assert.deepEqual(db.read(), JSON.parse(JSON.stringify(state)));
    assert.throws(() => db.changeTitle('missing', 'Broken'), /missing/);
    assert.deepEqual(db.read(), JSON.parse(JSON.stringify(state)));
    db.changeTitle('d1', 'Edited');
    assert.equal(db.read().revision, state.revision + 1);
    assert.equal(db.read().decks[0].title, 'Edited');
    assert.equal((await json.read()).decks[0].title, 'One');
  } finally {
    db.close();
  }
});

test('unknown sqlite schema fails without rewriting the original bytes', async t => {
  const { file, state } = await fixture(t);
  await createDatabase(file, state);
  const db = new DatabaseSync(file);
  db.exec('PRAGMA user_version = 77');
  db.close();
  const initial = await readFile(file);
  assert.throws(() => openDatabase(file), /Unrecognized storage experiment database/);
  assert.deepEqual(await readFile(file), initial);
});

test('new reader sees the old committed snapshot after a writer dies before commit', { timeout: 20_000 }, async t => {
  const { file, state } = await fixture(t);
  await createDatabase(file, state);
  const script = [
    "import { DatabaseSync } from 'node:sqlite';",
    'const db = new DatabaseSync(process.argv[1]);',
    "db.exec('BEGIN IMMEDIATE; UPDATE snapshot SET revision = revision + 1 WHERE id = 1');",
    "console.log('transaction-open'); setInterval(() => {}, 1000);",
  ].join('\n');
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, file], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = once(child, 'close');
  t.after(async () => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await closed; });
  const ready = once(child.stdout, 'data');
  const reached = await Promise.race([ready.then(([chunk]) => chunk.toString()), closed.then(() => '')]);
  assert.match(reached, /transaction-open/);
  assert.equal(child.kill('SIGKILL'), true);
  await closed;
  const read = openDatabase(file, { readOnly: true });
  try {
    assert.deepEqual(read.read(), JSON.parse(JSON.stringify(state)));
  } finally {
    read.close();
  }
});
