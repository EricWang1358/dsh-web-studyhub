/* Issue #2509. Run one commit-stage case or cycle all four stages on a 2,000-card library. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Store } from '../../lib/store.js';
import { seedLibrary } from './perf-seed.mjs';

const WORKER = fileURLToPath(new URL('./crash-consistency-worker.mjs', import.meta.url));
export const STAGES = Object.freeze([
  'after-temp-write',
  'after-fsync',
  'during-shard-write',
  'between-shard-replaces',
  'before-manifest-write',
  'before-manifest-replace',
  'after-manifest-replace',
]);
const MODES = ['success', 'crash', 'timeout', 'io-failure'];
const DEADLINE_MS = 30_000;
const TERMINATION = process.platform === 'win32' ? 'taskkill /F' : 'SIGKILL';

function killWorker(child) {
  if (process.platform === 'win32') {
    const result = spawnSync('taskkill', ['/F', '/PID', String(child.pid)], { encoding: 'utf8', windowsHide: true, timeout: 5_000 });
    if (result.status !== 0) throw result.error ?? new Error('taskkill failed: ' + result.stderr);
  } else if (!child.kill('SIGKILL')) {
    throw new Error('Could not terminate fixture worker');
  }
}

async function runWorker(root, action, mode = 'read', timeoutMs = 1_000) {
  const child = spawn(process.execPath, [WORKER, root, action, mode], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let stdout = '';
  let stderr = '';
  let stage;
  let failureCode;
  let termination;
  let error;
  let stageTimer;
  const stop = reason => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null || termination) return;
    try {
      killWorker(child);
      termination = reason;
    } catch (failure) {
      error ??= failure;
      child.kill('SIGKILL');
    }
  };
  const deadline = setTimeout(() => {
    error ??= new Error('Worker deadline exceeded at ' + (stage?.stage ?? action));
    stop('deadline');
  }, DEADLINE_MS);
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.on('message', message => {
    if (message.type === 'failure') failureCode = message.failureCode;
    if (message.type !== 'stage' || stage) return;
    stage = message;
    if (mode === 'crash') stop('killed');
    if (mode === 'timeout') stageTimer = setTimeout(() => stop('timeout'), timeoutMs);
  });
  child.on('error', failure => { error ??= failure; });
  try {
    const { code, signal } = await new Promise(done => child.once('close', (code, signal) => done({ code, signal })));
    if (error) throw error;
    return { code, signal, stage, failureCode, termination, stdout, stderr };
  } finally {
    clearTimeout(deadline);
    clearTimeout(stageTimer);
  }
}

async function inspect(root, action) {
  const result = await runWorker(root, action);
  assert.equal(result.code, 0, 'Independent ' + action + ' worker failed: ' + result.stderr);
  return JSON.parse(result.stdout);
}

async function checkInterruptedFiles({ stage, info }) {
  async function checkPending({ tempPath, targetPath }) {
    await assert.rejects(() => stat(targetPath), { code: 'ENOENT' });
    JSON.parse(await readFile(tempPath, 'utf8'));
  }
  if (stage === 'between-shard-replaces') {
    JSON.parse(await readFile(info.replaced.targetPath, 'utf8'));
    await checkPending(info.pending);
  }
  if (['after-temp-write', 'after-fsync', 'during-shard-write'].includes(stage)) {
    await checkPending(info);
  }
}

async function runRound(root, expected, { stage, mode, timeoutMs }) {
  const writer = await runWorker(root, stage, mode, timeoutMs);
  assert.equal(writer.stage?.stage, stage, 'Writer did not reach its requested commit stage: ' + writer.stderr);
  if (mode === 'success') {
    assert.equal(writer.code, 0, writer.stderr);
  } else if (mode === 'io-failure') {
    assert.equal(writer.failureCode, 'EIO', writer.stderr);
    assert.notEqual(writer.code, 0);
  } else {
    assert.equal(writer.termination, mode === 'crash' ? 'killed' : 'timeout');
    if (process.platform === 'win32') assert.ok(writer.code !== null && writer.code !== 0);
    else assert.equal(writer.signal, 'SIGKILL');
    await checkInterruptedFiles(writer.stage);
  }
  const recovered = await inspect(root, 'read');
  const committed = mode === 'success' || (stage === 'after-manifest-replace' && mode !== 'io-failure');
  assert.deepEqual(recovered, committed ? expected.after : expected.before, 'Recovered state at ' + stage);
  return {
    stage,
    stageInfo: writer.stage.info,
    ...(mode === 'timeout' ? { timeoutMs } : {}),
    mode,
    exitReason: writer.termination ?? (writer.code === 0 ? 'completed' : 'failed'),
    exitCode: writer.code,
    finalRevision: recovered.revision,
    finalNoteCount: recovered.notes,
    finalCardCount: recovered.cards,
    stateDigest: recovered.digest,
    expectedState: committed ? 'new' : 'old',
    independentRead: true,
  };
}

async function withFixture(name, run) {
  const root = await realpath(await mkdtemp(join(tmpdir(), name)));
  try {
    return await run(root);
  } finally {
    // All workers have closed. The isolated fixture may retain an empty lock directory after SIGKILL.
    try {
      await clearDeadWriterLock(root);
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
}

async function clearDeadWriterLock(root) {
  await rmdir(root + '.lock').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export async function runSingleRound({
  stage = 'before-manifest-replace',
  mode = 'crash',
  timeoutMs = 1_000,
} = {}) {
  assert.ok(STAGES.includes(stage), 'Unknown commit stage: ' + stage);
  assert.ok(MODES.includes(mode), 'Unknown mode: ' + mode);
  assert.ok(mode !== 'io-failure' || stage === 'during-shard-write', 'EIO is injected during the shard write');
  assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs < DEADLINE_MS, 'Invalid stage timeout');
  const result = await withFixture('study-crash-consistency-', async root => {
    await new Store(root).update(state => {
      state.sources.push({ id: 'baseline-source', title: 'Baseline', text: 'Committed before the crash window' });
      state.decks = ['first', 'second'].map(id => ({ id, title: id, cards: [] }));
    });
    return runRound(root, await inspect(root, 'expected'), { stage, mode, timeoutMs });
  });
  return { ...result, cleaned: true };
}

export async function runLongRun({ rounds, reportProgress = () => {} }) {
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0, 'rounds must be a positive integer');
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const stages = Object.fromEntries(STAGES.map(stage => [stage, { attempted: 0, oldState: 0, newState: 0, failed: 0 }]));
  let failure = null;
  const cards = 2_000;
  await withFixture('study-crash-long-run-', async root => {
    await seedLibrary(root, {
      sources: 20, decks: 20, cardsPerDeck: cards / 20, runs: 0, attempts: 0, courses: 5, largeSources: 0, typicalSourceChars: 200,
    });
    let expected = await inspect(root, 'expected');
    assert.equal(expected.before.cards, cards);
    for (let index = 0; index < rounds; index++) {
      const stage = STAGES[index % STAGES.length];
      const counts = stages[stage];
      counts.attempted++;
      try {
        const result = await runRound(root, expected, { stage, mode: 'crash' });
        if (result.expectedState === 'new') counts.newState++;
        else counts.oldState++;
        await clearDeadWriterLock(root);
        if (result.expectedState === 'new' && index + 1 < rounds) {
          const next = await inspect(root, 'expected');
          assert.deepEqual(next.before, expected.after);
          expected = next;
        }
      } catch (error) {
        counts.failed++;
        failure = { round: index + 1, stage, message: error.message };
        break;
      }
      if ((index + 1) % 25 === 0) reportProgress({ completed: index + 1, rounds });
    }
  });
  return {
    startedAt,
    elapsedMs: Math.round(performance.now() - started),
    platform: process.platform,
    node: process.version,
    termination: TERMINATION,
    rounds,
    cards,
    stages,
    failure,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { rounds: { type: 'string' }, stage: { type: 'string' }, mode: { type: 'string' }, timeout: { type: 'string' } },
  });
  const result = values.rounds === undefined
    ? await runSingleRound({ stage: values.stage, mode: values.mode, timeoutMs: Number(values.timeout ?? 1_000) })
    : await runLongRun({ rounds: Number(values.rounds), reportProgress: progress => console.error(JSON.stringify(progress)) });
  console.log(JSON.stringify(result, null, 2));
  if (result.failure) process.exitCode = 1;
}
