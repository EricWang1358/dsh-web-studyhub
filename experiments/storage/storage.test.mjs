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

test('optional snapshots are frozen and invalidate on local and external commits', async t => {
  const { file, state } = await fixture(t);
  await createDatabase(file, state);
  const cached = openDatabase(file, { snapshotCache: true });
  const other = openDatabase(file);
  try {
    const initial = cached.read();
    assert.equal(cached.read(), initial);
    assert.throws(() => { initial.decks[0].title = 'Cannot mutate a cached snapshot'; }, TypeError);
    assert.ok(Object.isFrozen(initial.decks[0].cards));
    assert.notEqual(other.read(), other.read());
    cached.changeTitle('d1', 'Local');
    const local = cached.read();
    assert.equal(local.decks[0].title, 'Local');
    assert.equal(local.revision, state.revision + 1);
    other.changeTitle('d2', 'External');
    const external = cached.read();
    assert.deepEqual(external, other.read());
    assert.equal(external.revision, state.revision + 2);
    assert.deepEqual(external.decks.map(deck => deck.title), ['Local', 'External']);
    assert.equal(initial.decks[0].title, 'One');
    assert.equal(cached.read(), external);
  } finally {
    other.close();
    cached.close();
  }
});

test('a retained cache refuses a newer format after another connection commits it', async t => {
  const { file, state } = await fixture(t);
  await createDatabase(file, state);
  const cached = openDatabase(file, { snapshotCache: true });
  const external = new DatabaseSync(file);
  try {
    cached.read();
    external.exec('PRAGMA user_version = 77');
    assert.throws(() => cached.read(), /Unrecognized storage experiment database/);
    assert.throws(() => cached.changeTitle('d1', 'Must not write'), /Unrecognized storage experiment database/);
    assert.equal(external.prepare('SELECT revision FROM snapshot').get().revision, state.revision);
  } finally {
    external.close();
    cached.close();
  }
});

for (const committed of [false, true]) {
  const stage = committed ? 'after' : 'before';
  test('new and retained readers agree when a writer dies ' + stage + ' commit', { timeout: 20_000 }, async t => {
    const { file, state } = await fixture(t);
    await createDatabase(file, state);
    const cached = openDatabase(file, { readOnly: true, snapshotCache: true });
    try {
      const before = cached.read();
      const script = [
        "import { DatabaseSync } from 'node:sqlite';",
        'const db = new DatabaseSync(process.argv[1]);',
        "db.exec('PRAGMA synchronous=FULL; BEGIN IMMEDIATE; UPDATE snapshot SET revision = revision + 1 WHERE id = 1');",
        "db.prepare('UPDATE decks SET json = json_set(json, ?, ?) WHERE id = ?').run('$.title', 'Persisted', 'd1');",
        "if (process.argv[2] === 'true') db.exec('COMMIT');",
        "console.log('ready'); setInterval(() => {}, 1000);",
      ].join('\n');
      const child = spawn(process.execPath, ['--input-type=module', '-e', script, file, String(committed)],
        { stdio: ['ignore', 'pipe', 'inherit'], signal: t.signal, killSignal: 'SIGKILL' });
      const closed = new Promise(resolve => child.once('close', resolve));
      const failed = new Promise((_, reject) => child.once('error', reject));
      const ready = once(child.stdout, 'data');
      try {
        const reached = await Promise.race([ready.then(([chunk]) => chunk.toString()), closed.then(() => ''), failed]);
        assert.match(reached, /ready/);
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        await closed;
      }
      const read = openDatabase(file, { readOnly: true });
      try {
        const fresh = read.read();
        assert.deepEqual(cached.read(), fresh);
        assert.equal(fresh.revision, state.revision + Number(committed));
        assert.equal(fresh.decks[0].title, committed ? 'Persisted' : 'One');
        if (!committed) assert.equal(cached.read(), before);
        assert.equal(before.decks[0].title, 'One');
      } finally {
        read.close();
      }
    } finally {
      cached.close();
    }
  });
}
