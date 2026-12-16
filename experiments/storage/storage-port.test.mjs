import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { StudyRuntime } from '../../lib/runtime.js';
import { LATEST_VERSION, Store } from '../../lib/store.js';
import { openDatabase } from './sqlite.mjs';
import { openStorage, seedSqliteFromJson } from './storage-port.mjs';

test('the offline rollback example keeps a scheduled review and note across two interrupted saves', async () => {
  const cli = fileURLToPath(new URL('./roundtrip.mjs', import.meta.url));
  const { stdout } = await promisify(execFile)(process.execPath, [cli], { windowsHide: true, timeout: 90_000 });
  const report = JSON.parse(stdout);
  const initial = { revision: 1, cards: 24, reviewed: 12, notes: 3 };
  const edited = { revision: 2, cards: 24, reviewed: 13, notes: 4 };
  assert.deepEqual(report.original, initial);
  assert.deepEqual(report.copied, initial);
  assert.deepEqual(report.interruptedWrite, initial);
  assert.deepEqual(report.reviewed, edited);
  assert.deepEqual(report.interruptedReturn, edited);
  assert.deepEqual(report.restored, { ...edited, revision: 3 });
  assert.equal(report.note, '比较中间值后，先判断哪一半可以排除。');
  assert.equal(report.due, '2026-12-19T08:00:00.000Z');
  assert.ok(report.unchangedSourceFiles > 1);
});

const portModule = new URL('./storage-port.mjs', import.meta.url).href;
const legacy = {
  version: 1, revision: 9, sources: [], attempts: [],
  decks: [{ id: 'd1', title: 'One', cards: [{ id: 'c1', question: 'Question one' }] },
    { id: 'd2', title: 'Two', cards: [{ id: 'c2', question: 'Question two' }] }],
  settings: { futurePreference: { enabled: true } },
  futureField: { fromExport: [1, 2] },
};
const legacyText = JSON.stringify(legacy) + '\n';
const plain = state => JSON.parse(JSON.stringify(state));
const workerCleanups = new WeakMap();

async function fixture(t) {
  const parent = await mkdtemp(join(tmpdir(), 'studyhub-storage-matrix-'));
  assert.equal(dirname(parent), tmpdir());
  const cleanup = [];
  workerCleanups.set(t, cleanup);
  t.after(async () => {
    await Promise.allSettled(cleanup.map(close => close()));
    await rm(parent, { recursive: true, force: true });
  });
  const roots = Object.fromEntries(['original', 'json', 'sqlite', 'restored'].map(name => [name, join(parent, name)]));
  await Promise.all(Object.values(roots).map(root => mkdir(root)));
  for (const root of [roots.original, roots.json]) {
    await writeFile(join(root, 'study-workspace.json'), legacyText);
  }
  await seedSqliteFromJson(roots.original, roots.sqlite);
  return roots;
}

function runtimeFor(root, storage) {
  const runtime = new StudyRuntime(root, { storage });
  runtime.register({
    id: 'fixture', fields: ['decks', 'notes'],
    operations: {
      list: (_args, { state }) => state.read(['decks']),
      invalid: (_args, { state }) => state.update(owned => {
        owned.notes = {};
      }),
      edit: ({ id, title, fail }, { state }) => state.update(async owned => {
        await Promise.resolve();
        const deck = owned.decks.find(item => item.id === id);
        deck.title = title;
        owned.notes.push({ id: 'note-' + id, title });
        if (fail) throw new Error('Fixture stopped before commit');
        return { id, title };
      }),
    },
  });
  return runtime;
}

test('the same runtime reads legacy state, commits scoped edits, and exports SQLite back to real JSON', async t => {
  const roots = await fixture(t);
  const outcomes = {};
  for (const backend of ['json', 'sqlite']) {
    const storage = await openStorage(roots[backend], { backend });
    const runtime = runtimeFor(roots[backend], storage);
    try {
      const initial = await runtime.call('fixture.list');
      assert.equal(initial.revision, legacy.revision);
      assert.deepEqual(Object.keys(initial).sort(), ['decks', 'revision']);
      await assert.rejects(runtime.call('fixture.edit', { id: 'd1', title: 'Rejected', fail: true }), /Fixture stopped before commit/);
      await assert.rejects(runtime.call('fixture.invalid'), /Invalid (collection|library) notes: expected an array/);
      assert.deepEqual(await runtime.call('fixture.list'), initial);
      const receipt = await runtime.call('fixture.edit', { id: 'd1', title: 'Edited' });
      assert.deepEqual(receipt, { id: 'd1', title: 'Edited' });
      assert.equal(initial.decks[0].title, 'One');
      const state = plain(await storage.read());
      assert.equal(state.revision, legacy.revision + 1);
      assert.equal(state.version, LATEST_VERSION);
      assert.deepEqual(state.notes, [{ id: 'note-d1', title: 'Edited' }]);
      assert.deepEqual(state.futureField, legacy.futureField);
      assert.deepEqual(state.settings.futurePreference, legacy.settings.futurePreference);
      outcomes[backend] = state;
    } finally {
      await runtime.dispose();
      storage.close?.();
    }
  }
  assert.deepEqual(outcomes.sqlite, outcomes.json);
  const reopened = await openStorage(roots.sqlite, { backend: 'sqlite' });
  try {
    const restored = new Store(roots.restored);
    const receipt = await restored.restore(plain(await reopened.read()));
    assert.equal(receipt.decks, 2);
    assert.deepEqual(plain(await new Store(roots.restored).read()), {
      ...outcomes.sqlite, revision: outcomes.sqlite.revision + 1,
    });
  } finally {
    reopened.close();
  }
  assert.equal(await readFile(join(roots.original, 'study-workspace.json'), 'utf8'), legacyText);
  const defaultPort = await openStorage(roots.json);
  assert.ok(defaultPort instanceof Store);
});

test('newer JSON exports and SQLite containers or snapshot versions are refused without overwriting bytes', async t => {
  const roots = await fixture(t);
  const jsonFile = join(roots.original, 'study-workspace.json');
  const future = JSON.stringify({ ...legacy, version: LATEST_VERSION + 1 });
  await writeFile(jsonFile, future);
  await assert.rejects(seedSqliteFromJson(roots.original, roots.restored), /newer than this build/);
  await assert.rejects(openStorage(roots.restored, { backend: 'sqlite' }), /unable to open database file/i);
  await assert.rejects(new Store(roots.original).update(() => assert.fail('future JSON reached mutation')), /newer than this build/);
  assert.equal(await readFile(jsonFile, 'utf8'), future);

  const sqliteFile = join(roots.sqlite, 'library.sqlite');
  const native = new DatabaseSync(sqliteFile);
  native.prepare('UPDATE snapshot SET json = json_set(json, ?, ?)').run('$.version', LATEST_VERSION + 1);
  native.close();
  const futureSnapshot = await readFile(sqliteFile);
  await assert.rejects(openStorage(roots.sqlite, { backend: 'sqlite' }), /newer than this build/);
  assert.deepEqual(await readFile(sqliteFile), futureSnapshot);

  const schema = new DatabaseSync(sqliteFile);
  schema.exec('PRAGMA user_version=77');
  schema.close();
  const futureContainer = await readFile(sqliteFile);
  await assert.rejects(openStorage(roots.sqlite, { backend: 'sqlite' }), /Unrecognized storage experiment database/);
  assert.deepEqual(await readFile(sqliteFile), futureContainer);
});

test('SQLite import leaves both folders untouched if the JSON file is missing and accepts an existing empty library', async t => {
  const { restored: source } = await fixture(t);
  const destination = join(dirname(source), 'import-target');
  await mkdir(destination);
  const sourceMarker = join(source, 'source.txt'), destinationMarker = join(destination, 'destination.txt');
  await writeFile(sourceMarker, 'Keep the source');
  await writeFile(destinationMarker, 'Keep the destination');

  await assert.rejects(seedSqliteFromJson(source, destination), { code: 'ENOENT', message: /study-workspace\.json/ });
  assert.deepEqual(await readdir(source), ['source.txt']);
  assert.deepEqual(await readdir(destination), ['destination.txt']);
  assert.equal(await readFile(sourceMarker, 'utf8'), 'Keep the source');
  assert.equal(await readFile(destinationMarker, 'utf8'), 'Keep the destination');

  const sourceFile = join(source, 'study-workspace.json');
  await writeFile(sourceFile, '{}\n');
  await seedSqliteFromJson(source, destination);
  const storage = await openStorage(destination, { backend: 'sqlite' });
  try {
    const state = await storage.read();
    assert.equal(state.version, LATEST_VERSION);
    assert.equal(state.revision, 0);
    assert.deepEqual(state.decks, []);
  } finally {
    storage.close();
  }
  assert.equal(await readFile(sourceFile, 'utf8'), '{}\n');
});

test('SQLite scratch storage refuses unsupported hints and never overwrites a newer committed snapshot', async t => {
  const { sqlite } = await fixture(t);
  const storage = await openStorage(sqlite, { backend: 'sqlite' });
  const external = openDatabase(join(sqlite, 'library.sqlite'));
  try {
    const mustNotRun = () => assert.fail('unsupported update reached mutation');
    await assert.rejects(storage.update(mustNotRun, null, ['decks']), /only supports full-snapshot writes/);
    await assert.rejects(storage.update(state => {
      external.changeTitle('d2', 'Newer commit');
      state.decks[0].title = 'Stale write';
    }), /revision changed before commit/);
    const committed = await storage.read();
    assert.equal(committed.revision, legacy.revision + 1);
    assert.deepEqual(committed.decks.map(deck => deck.title), ['One', 'Newer commit']);
  } finally {
    external.close();
    storage.close();
  }
});

const workerBody = `
  import { once } from 'node:events';
  const [portModule, root, backend, action, label] = process.argv.slice(1);
  const { openStorage } = await import(portModule);
  process.once('disconnect', () => process.exit(1));
  const storage = await openStorage(root, { backend: backend || undefined, onCommitStage: async stage => {
    if (action !== 'crash' || stage !== label) return;
    process.send({ stage });
    await new Promise(() => {});
  } });
  try {
    if (action === 'read') {
      process.send({ state: await storage.read() });
    } else {
      const start = once(process, 'message');
      process.send({ ready: true });
      await start;
      await storage.update(state => {
        const id = action === 'crash' ? 'd1' : label;
        state.decks.find(deck => deck.id === id).title = 'Edited ' + id;
        state.notes.push({ id: 'note-' + id, title: 'Note ' + id });
      });
      process.send({ done: true });
    }
  } finally {
    storage.close?.();
    process.removeAllListeners('disconnect');
    process.disconnect();
  }
`;

function worker(t, root, backend, action, label = '', nodeOptions = []) {
  const child = spawn(process.execPath, [...nodeOptions, '--input-type=module', '-e', workerBody, portModule, root, backend, action, label],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const exit = once(child, 'close');
  const message = () => Promise.race([
    once(child, 'message').then(([value]) => value),
    exit.then(([code, signal]) => { throw new Error(`Fixture worker exited before its receipt: ${code ?? signal}`); }),
  ]);
  workerCleanups.get(t).push(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exit;
  });
  return { child, exit, message };
}

test('unselected storage opens through JSON with the SQLite driver disabled', async t => {
  const { json } = await fixture(t);
  const reader = worker(t, json, '', 'read', '', ['--no-experimental-sqlite']);
  assert.equal((await reader.message()).state.decks[0].title, 'One');
  assert.deepEqual(await reader.exit, [0, null]);
});

test('two separate writers preserve both transactions on either backend', { timeout: 25_000 }, async t => {
  const roots = await fixture(t);
  for (const backend of ['json', 'sqlite']) {
    const writers = ['d1', 'd2'].map(id => worker(t, roots[backend], backend, 'write', id));
    await Promise.all(writers.map(async item => assert.deepEqual(await item.message(), { ready: true })));
    const receipts = writers.map(item => item.message());
    for (const { child } of writers) child.send('start');
    assert.deepEqual(await Promise.all(receipts), [{ done: true }, { done: true }]);
    assert.deepEqual(await Promise.all(writers.map(item => item.exit)), [[0, null], [0, null]]);
    const reader = worker(t, roots[backend], backend, 'read');
    const { state } = await reader.message();
    assert.deepEqual(await reader.exit, [0, null]);
    assert.equal(state.revision, legacy.revision + 2);
    assert.deepEqual(state.decks.map(deck => deck.title), ['Edited d1', 'Edited d2']);
    assert.deepEqual(state.notes.map(note => note.id).sort(), ['note-d1', 'note-d2']);
  }
});

for (const stage of ['before-commit', 'after-commit']) {
  test(`a writer killed ${stage} leaves the same complete snapshot for fresh and retained readers`, { timeout: 25_000 }, async t => {
    const roots = await fixture(t);
    for (const backend of ['json', 'sqlite']) {
      const retained = await openStorage(roots[backend], { backend });
      try {
        const initial = plain(await retained.read());
        const writer = worker(t, roots[backend], backend, 'crash', stage);
        assert.deepEqual(await writer.message(), { ready: true });
        const reached = writer.message();
        writer.child.send('start');
        assert.deepEqual(await reached, { stage });
        assert.equal(writer.child.kill('SIGKILL'), true);
        assert.deepEqual(await writer.exit, [null, 'SIGKILL']);
        const reader = worker(t, roots[backend], backend, 'read');
        const { state } = await reader.message();
        assert.deepEqual(await reader.exit, [0, null]);
        const expected = plain(initial);
        if (stage === 'after-commit') {
          expected.revision++;
          expected.decks[0].title = 'Edited d1';
          expected.notes.push({ id: 'note-d1', title: 'Note d1' });
        }
        assert.deepEqual(state, expected);
        assert.deepEqual(plain(await retained.read()), expected);

        // Exercise the existing stale-lock recovery without waiting out the full lease.
        const stale = new Date(Date.now() - 31_000);
        await utimes(roots[backend] + '.lock', stale, stale);
        await retained.update(draft => { draft.decks[1].title = 'Recovered'; });
        assert.equal((await retained.read()).decks[1].title, 'Recovered');
      } finally {
        retained.close?.();
      }
    }
  });
}
