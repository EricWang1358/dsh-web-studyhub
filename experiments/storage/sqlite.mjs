import { open } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { readLibraryMetadata } from '../../lib/runtime/store-manifest.js';

const APPLICATION_ID = 0x53544842;
const FORMAT = 1;

function assertFormat(db) {
  const application = db.prepare('PRAGMA application_id').get().application_id;
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (application !== APPLICATION_ID || version !== FORMAT) {
    throw new Error('Unrecognized storage experiment database');
  }
}

function checkedDatabase(file, readOnly) {
  const db = new DatabaseSync(file, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout=10000');
    assertFormat(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function writeSnapshot(db, state) {
  const { decks, revision, ...metadata } = state;
  db.prepare('INSERT OR REPLACE INTO snapshot VALUES (1, ?, ?)').run(revision, JSON.stringify(metadata));
  db.exec('DELETE FROM decks');
  const append = db.prepare('INSERT INTO decks VALUES (?, ?, ?)');
  decks.forEach((deck, position) => append.run(position, deck.id, JSON.stringify(deck)));
}

export async function createDatabase(file, state) {
  // A new experiment file must never replace an existing database.
  const placeholder = await open(file, 'wx');
  await placeholder.close();
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
    db.exec([
      'PRAGMA application_id = ' + APPLICATION_ID,
      'PRAGMA user_version = ' + FORMAT,
      'CREATE TABLE snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, json TEXT NOT NULL)',
      'CREATE TABLE decks (position INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, json TEXT NOT NULL)',
    ].join('; '));
    writeSnapshot(db, state);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

// Snapshots come from JSON.parse, so they contain only plain data and are acyclic.
function freezeSnapshot(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeSnapshot(child);
    Object.freeze(value);
  }
  return value;
}

export function openDatabase(file, { readOnly = false, snapshotCache = false } = {}) {
  const db = checkedDatabase(file, readOnly);
  if (!readOnly) db.exec('PRAGMA synchronous=FULL');
  const dataVersion = snapshotCache ? db.prepare('PRAGMA data_version') : null;
  let cache;
  return {
    read() {
      // Read the version before opening the snapshot. A racing commit can force
      // one extra refresh, but cannot label an older snapshot with a newer version.
      const version = dataVersion?.get().data_version;
      if (cache && cache.version === version) return cache.state;
      db.exec('BEGIN');
      let state;
      try {
        assertFormat(db);
        const head = db.prepare('SELECT revision, json FROM snapshot WHERE id = 1').get();
        const decks = db.prepare('SELECT json FROM decks ORDER BY position').all().map(row => JSON.parse(row.json));
        state = { ...JSON.parse(head.json), revision: head.revision, decks };
      } finally {
        db.exec('ROLLBACK');
      }
      if (dataVersion) cache = { version, state: freezeSnapshot(state) };
      return state;
    },
    async replaceSnapshot(state, expectedRevision, onCommitStage) {
      db.exec('BEGIN IMMEDIATE');
      try {
        assertFormat(db);
        const current = db.prepare('SELECT revision, json FROM snapshot WHERE id = 1').get();
        readLibraryMetadata({ ...JSON.parse(current.json), revision: current.revision });
        if (current.revision !== expectedRevision) throw new Error('Storage experiment revision changed before commit');
        writeSnapshot(db, state);
        await onCommitStage?.('before-commit');
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      cache = undefined;
      await onCommitStage?.('after-commit');
    },
    changeTitle(id, title) {
      db.exec('BEGIN IMMEDIATE');
      try {
        assertFormat(db);
        const row = db.prepare('SELECT json FROM decks WHERE id = ?').get(id);
        if (!row) throw new Error('Benchmark deck is missing');
        const deck = JSON.parse(row.json);
        deck.title = title;
        db.prepare('UPDATE decks SET json = ? WHERE id = ?').run(JSON.stringify(deck), id);
        db.exec('UPDATE snapshot SET revision = revision + 1 WHERE id = 1; COMMIT');
        // data_version is connection-local and doesn't change on our own commits.
        cache = undefined;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() { db.close(); cache = undefined; },
  };
}
