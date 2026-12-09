import { open } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';

const APPLICATION_ID = 0x53544842;
const FORMAT = 1;

function checkedDatabase(file, readOnly) {
  const db = new DatabaseSync(file, { readOnly });
  try {
    db.exec('PRAGMA busy_timeout=10000');
    const application = db.prepare('PRAGMA application_id').get().application_id;
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (application !== APPLICATION_ID || version !== FORMAT) {
      throw new Error('Unrecognized storage experiment database');
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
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
    const { decks, revision, ...metadata } = state;
    db.prepare('INSERT INTO snapshot VALUES (1, ?, ?)').run(revision, JSON.stringify(metadata));
    const append = db.prepare('INSERT INTO decks VALUES (?, ?, ?)');
    decks.forEach((deck, position) => append.run(position, deck.id, JSON.stringify(deck)));
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

export function openDatabase(file, { readOnly = false } = {}) {
  const db = checkedDatabase(file, readOnly);
  if (!readOnly) db.exec('PRAGMA synchronous=FULL');
  return {
    read() {
      db.exec('BEGIN');
      try {
        const head = db.prepare('SELECT revision, json FROM snapshot WHERE id = 1').get();
        const decks = db.prepare('SELECT json FROM decks ORDER BY position').all().map(row => JSON.parse(row.json));
        return { ...JSON.parse(head.json), revision: head.revision, decks };
      } finally {
        db.exec('ROLLBACK');
      }
    },
    changeTitle(id, title) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const row = db.prepare('SELECT json FROM decks WHERE id = ?').get(id);
        if (!row) throw new Error('Benchmark deck is missing');
        const deck = JSON.parse(row.json);
        deck.title = title;
        db.prepare('UPDATE decks SET json = ? WHERE id = ?').run(JSON.stringify(deck), id);
        db.exec('UPDATE snapshot SET revision = revision + 1 WHERE id = 1; COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() { db.close(); },
  };
}
