import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { schedule } from '../../lib/sm2.js';
import { Store } from '../../lib/store.js';
import { openStorage, seedSqliteFromJson } from './storage-port.mjs';

// Only the generated fixture is accepted. A failed restore never targets the original folder or a previous attempt.
const plain = state => JSON.parse(JSON.stringify(state));
const note = { id: 'binary-search', deckId: 'search', cardId: 'search-1', title: '二分查找', body: '比较中间值后，先判断哪一半可以排除。' };
const reviewAt = '2026-12-16T08:00:00.000Z';

async function seed(root) {
  await new Store(root).update(state => {
    const groups = [['search', '数据结构与算法', 5], ['prob', '概率与统计', 3], ['systems', '操作系统', 4]];
    state.decks = groups.map(([id, title, seen]) => ({
      id, title, course: '期末复习',
      cards: Array.from({ length: 8 }, (_, i) => ({
        id: id + '-' + (i + 1), kind: 'flashcard',
        prompt: id === 'search' && !i ? '二分查找为什么要求数组有序？' : title + ' · ' + (i + 1),
        answer: id === 'search' && !i ? '根据中间元素与目标的大小关系，排除另一半元素。' : '演示卡片',
        ...(i >= 8 - seen ? { review: schedule(null, 4, '2026-12-14T20:00:00.000Z') } : {}),
      })),
    }));
    state.notes = groups.map(([id, title]) => ({ id: 'note-' + id, title, deckId: id, body: title }));
    state.settings.demoPreference = { compact: false };
    state.demoExtra = { labels: ['二分查找', '数学', '系统'] };
  });
}

// An independent reader rules out observing the writer's cache, including a retained SQLite connection.
const readProgram = `
  const [url, root, backend] = process.argv.slice(1);
  const { openStorage } = await import(url);
  const port = await openStorage(root, { backend });
  try { process.stdout.write(JSON.stringify(await port.read())); }
  finally { port.close?.(); }
`;
const moduleUrl = new URL('./storage-port.mjs', import.meta.url).href;
async function reopen(root, backend) {
  const { stdout } = await promisify(execFile)(process.execPath,
    ['--input-type=module', '-e', readProgram, moduleUrl, root, backend], { windowsHide: true, timeout: 30_000 });
  return JSON.parse(stdout);
}

async function files(root) {
  const names = await readdir(root, { recursive: true });
  const hashes = {};
  for (const name of names.sort()) {
    const file = join(root, name);
    if ((await stat(file)).isFile()) hashes[name] = createHash('sha256').update(await readFile(file)).digest('hex');
  }
  return hashes;
}

function count(state) {
  const cards = state.decks.flatMap(deck => deck.cards);
  const reviewed = cards.filter(card => card.review?.repetitions > 0).length;
  return { revision: state.revision, cards: cards.length, reviewed, notes: state.notes.length };
}

function review(state) {
  const card = state.decks[0].cards[0];
  card.review = schedule(card.review, 4, reviewAt);
  state.notes.push({ ...note });
}

const interrupt = stage => {
  if (stage === 'before-commit') throw new Error('Stop before committing the example');
};

async function exercise(parent) {
  const original = join(parent, 'original'), sqlite = join(parent, 'sqlite');
  await mkdir(original);
  await mkdir(sqlite);
  await seed(original);
  const before = await reopen(original, 'json');
  const initialFiles = await files(original);
  await seedSqliteFromJson(original, sqlite);
  const copied = await reopen(sqlite, 'sqlite');
  assert.deepEqual(copied, before);

  const stopped = await openStorage(sqlite, { backend: 'sqlite', onCommitStage: interrupt });
  try { await assert.rejects(stopped.update(review), /Stop before committing/); }
  finally { stopped.close(); }
  const afterStop = await reopen(sqlite, 'sqlite');
  assert.deepEqual(afterStop, before);

  const writer = await openStorage(sqlite, { backend: 'sqlite' });
  try { await writer.update(review); }
  finally { writer.close(); }
  const edited = await reopen(sqlite, 'sqlite');
  const expected = plain(before);
  expected.decks[0].cards[0].review = schedule(null, 4, reviewAt);
  expected.notes.push(note);
  expected.revision++;
  assert.deepEqual(edited, expected);

  const interrupted = await mkdtemp(join(parent, 'return-'));
  const partial = await openStorage(interrupted, { backend: 'json', onCommitStage: interrupt });
  await assert.rejects(partial.restore(plain(edited)), /Stop before committing/);
  await assert.rejects(stat(join(interrupted, 'study-workspace.json')), { code: 'ENOENT' });
  const stillActive = await reopen(sqlite, 'sqlite');
  assert.deepEqual(stillActive, edited);

  const output = await mkdtemp(join(parent, 'return-'));
  await new Store(output).restore(plain(stillActive));
  const restored = await reopen(output, 'json');
  assert.deepEqual(restored, { ...expected, revision: expected.revision + 1 });
  assert.deepEqual(await reopen(sqlite, 'sqlite'), edited);
  assert.deepEqual(await files(original), initialFiles);
  return {
    original: count(before), copied: count(copied), interruptedWrite: count(afterStop),
    reviewed: count(edited), interruptedReturn: count(stillActive), restored: count(restored),
    due: restored.decks[0].cards[0].review.due_at, note: restored.notes.at(-1).body,
    unchangedSourceFiles: Object.keys(initialFiles).length,
  };
}

const root = await mkdtemp(join(tmpdir(), 'studyhub-roundtrip-'));
assert.equal(dirname(root), tmpdir());
try {
  process.stdout.write(JSON.stringify(await exercise(root), null, 2) + '\n');
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
