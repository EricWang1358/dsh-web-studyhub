import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Store } from '../../lib/store.js';
import { seedLibrary } from '../../scripts/qa/perf-seed.mjs';

const self = fileURLToPath(import.meta.url);
const sqlitePath = root => join(root, 'library.sqlite');
const measure = async work => {
  const start = performance.now();
  const value = await work();
  return { ms: performance.now() - start, value };
};

async function adapter(backend, root, readOnly, snapshotCache = false) {
  if (backend === 'sqlite') {
    const { openDatabase } = await import('./sqlite.mjs');
    return openDatabase(sqlitePath(root), { readOnly, snapshotCache });
  }
  const store = new Store(root);
  return {
    read: () => store.read(),
    changeTitle(id, title) {
      return store.update(state => {
        const deck = state.decks.find(item => item.id === id);
        if (!deck) throw new Error('Benchmark deck is missing');
        deck.title = title;
      }, { decks: [id] }, ['decks']);
    },
    close() {},
  };
}

function worker(backend, root, action, id, title) {
  return new Promise((resolve, reject) => {
    const args = ['--worker', backend, root, action, ...(id ? [id, title] : [])];
    const child = fork(self, args, { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], timeout: 120_000 });
    let result;
    child.once('message', value => { result = value; });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code !== 0 || !result) reject(new Error('Storage worker failed: ' + (signal || code)));
      else resolve(result);
    });
  });
}

async function work(backend, root, action, id, title) {
  const start = performance.now();
  const storage = await adapter(backend, root, action === 'read');
  try {
    if (action === 'write') {
      await storage.changeTitle(id, title);
      return { ms: performance.now() - start };
    }
    const state = await storage.read();
    return {
      ms: performance.now() - start,
      cards: state.decks.reduce((total, deck) => total + deck.cards.length, 0),
      revision: state.revision,
    };
  } finally {
    storage.close();
  }
}

async function runBackend(backend, root, rounds, initial, snapshotCache = false) {
  const cold = [];
  for (let run = 0; run < rounds; run++) {
    const processRead = await measure(() => worker(backend, root, 'read'));
    assert.equal(processRead.value.cards, initial.decks.reduce((total, deck) => total + deck.cards.length, 0));
    assert.equal(processRead.value.revision, initial.revision);
    cold.push({ openAndReadMs: processRead.value.ms, processWallMs: processRead.ms });
  }
  const storage = await adapter(backend, root, false, snapshotCache);
  const reads = [], writes = [], refreshSnapshotMs = [];
  let primingSnapshotMs;
  try {
    primingSnapshotMs = (await measure(() => storage.read())).ms;
    for (let run = 0; run < rounds; run++) reads.push((await measure(() => storage.read())).ms);
    for (let run = 0; run < rounds; run++) {
      const title = 'Single ' + run;
      writes.push((await measure(() => storage.changeTitle(initial.decks[0].id, title))).ms);
      const refresh = await measure(() => storage.read());
      assert.equal(refresh.value.revision, initial.revision + run + 1);
      assert.equal(refresh.value.decks[0].title, title);
      refreshSnapshotMs.push(refresh.ms);
    }
  } finally {
    storage.close();
  }
  const concurrent = [];
  for (let run = 0; run < rounds; run++) {
    const ids = initial.decks.slice(0, 2).map(deck => deck.id);
    const writers = await measure(() => Promise.allSettled(ids.map((id, index) =>
      worker(backend, root, 'write', id, 'Pair ' + run + ' worker ' + index))));
    const failure = writers.value.find(result => result.status === 'rejected');
    if (failure) throw failure.reason;
    concurrent.push({ processWallMs: writers.ms, writerMs: writers.value.map(result => result.value.ms) });
  }
  const final = await adapter(backend, root, true);
  try {
    const state = await final.read();
    assert.equal(state.revision, initial.revision + rounds * 3);
    assert.deepEqual(state.decks.slice(0, 2).map(deck => deck.title), ['Pair ' + (rounds - 1) + ' worker 0', 'Pair ' + (rounds - 1) + ' worker 1']);
  } finally {
    final.close();
  }
  return { cold, primingSnapshotMs, snapshotMs: reads, refreshSnapshotMs, singleWriteMs: writes, concurrent };
}

async function main() {
  const { values } = parseArgs({ options: {
    backend: { type: 'string', default: 'json' }, rounds: { type: 'string', default: '3' }, cards: { type: 'string', default: '1000,5000,10000' },
    'sqlite-cache': { type: 'boolean', default: false },
  } });
  const rounds = Number(values.rounds), sizes = values.cards.split(',').map(Number);
  if (!['json', 'sqlite', 'compare'].includes(values.backend) || !Number.isSafeInteger(rounds) || rounds < 1 || rounds > 10 ||
      (values.backend === 'json' && values['sqlite-cache']) ||
      !sizes.length || sizes.some(size => ![1000, 5000, 10000].includes(size))) throw new Error('Invalid benchmark options');
  const tempRoot = resolve(tmpdir());
  const temporary = await mkdtemp(join(tempRoot, 'studyhub-storage-experiment-'));
  try {
    const results = [];
    for (const size of sizes) {
      const root = join(temporary, String(size));
      await mkdir(root);
      await seedLibrary(root, { sources: 20, largeSources: 0, decks: 20, cardsPerDeck: size / 20, runs: 0, attempts: 0, courses: 10 });
      const initial = await new Store(root).read();
      const backends = {};
      if (values.backend !== 'json') {
        const { createDatabase } = await import('./sqlite.mjs');
        await createDatabase(sqlitePath(root), initial);
      }
      if (values.backend !== 'sqlite') backends.json = await runBackend('json', root, rounds, initial);
      if (values.backend !== 'json') backends.sqlite = await runBackend('sqlite', root, rounds, initial, values['sqlite-cache']);
      results.push({ cards: size, backends });
    }
    console.log(JSON.stringify({ platform: process.platform, node: process.version, date: new Date().toISOString(),
      rounds, sqliteSnapshotCache: values['sqlite-cache'], results }, null, 2));
  } finally {
    if (dirname(temporary) !== tempRoot) throw new Error('Unexpected scratch directory');
    await rm(temporary, { recursive: true, force: true });
  }
}

if (process.argv[2] === '--worker') {
  const [backend, root, action, id, title] = process.argv.slice(3);
  const parent = root ? dirname(resolve(root)) : '';
  if (typeof process.send !== 'function' || dirname(parent) !== resolve(tmpdir())
      || !basename(parent).startsWith('studyhub-storage-experiment-')
      || !['json', 'sqlite'].includes(backend) || !['read', 'write'].includes(action)) {
    throw new Error('Storage worker requires a benchmark scratch directory and IPC');
  }
  process.send(await work(backend, root, action, id, title));
  process.disconnect();
} else {
  await main();
}
