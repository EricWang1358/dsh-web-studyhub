import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../../lib/store.js';

const WORKER = fileURLToPath(new URL('./crash-consistency-concurrent-worker.mjs', import.meta.url));

async function runWorker(root, action, count) {
  const child = spawn(process.execPath, [WORKER, root, String(action), String(count)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  let result;
  let failure;
  child.once('message', value => { result = value; });
  child.once('error', error => { failure = error; });
  const timer = setTimeout(() => {
    failure = new Error('Concurrent fixture worker timed out: ' + action);
    child.kill('SIGKILL');
  }, 240_000);
  try {
    const code = await new Promise(done => child.once('close', done));
    if (failure) throw failure;
    assert.ok(code === 0 && result, 'Concurrent fixture worker exited without a report: ' + action);
    return result;
  } finally {
    clearTimeout(timer);
  }
}

export async function runConcurrentWrites({ workers = 2, perWorker = 1_000 } = {}) {
  assert.ok(Number.isSafeInteger(workers) && workers > 0, 'workers must be positive');
  assert.ok(Number.isSafeInteger(perWorker) && perWorker > 0, 'perWorker must be positive');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'study-crash-concurrent-')));
  const workerIds = Array.from({ length: workers }, (_, index) => index + 1);
  try {
    await new Store(root).update(state => {
      state.decks = workerIds.map(workerId => ({ id: 'worker-' + workerId, title: 'Worker ' + workerId, cards: [] }));
    });
    const outcomes = await Promise.allSettled(workerIds.map(workerId => runWorker(root, workerId, perWorker)));
    const results = outcomes.map(outcome => {
      if (outcome.status === 'rejected') throw outcome.reason;
      return outcome.value;
    });
    const state = await runWorker(root, 'read', 0);
    assert.ok(!state.storageIssues?.length, JSON.stringify(state.storageIssues));
    const expectedDecks = workerIds.map(workerId => {
      const id = 'worker-' + workerId;
      return { id, ids: Array.from({ length: perWorker }, (_, index) => id + '-card-' + index) };
    });
    const accepted = results.every(result => result.succeeded === perWorker && result.failed === 0)
      && state.revision === workers * perWorker + 1;
    if (accepted) assert.deepEqual(state.decks, expectedDecks);
    return { workers, perWorker, accepted, revision: state.revision, results, cardCount: state.decks.reduce((sum, deck) => sum + deck.ids.length, 0) };
  } finally {
    try {
      await rmdir(root + '.lock').catch(error => { if (error.code !== 'ENOENT') throw error; });
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await runConcurrentWrites();
  console.log(JSON.stringify(result, null, 2));
  if (!result.accepted) process.exitCode = 1;
}
