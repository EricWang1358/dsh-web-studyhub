import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDurability } from '../lib/jobs/durability.js';
import { createManifestJobStore } from '../lib/jobs/store.js';
import { durableFixture } from './fixtures/unified-runtime-durable.mjs';
import { goldenRuntimeContracts } from './fixtures/unified-runtime-contract.mjs';

const owedCall = (overrides = {}) => ({
  ...structuredClone(goldenRuntimeContracts.running.calls[0]),
  status: 'ok',
  ledgerEvent: { type: 'request', status: 200 },
  ...overrides,
});

async function setupOwedDurability(t, calls, { replayCall, validateAccounting } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'durability-ledger-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'manifest.json');
  await writeFile(file, '{}', 'utf8');
  const store = createManifestJobStore(file);
  const contract = structuredClone(goldenRuntimeContracts.running);
  contract.calls = calls;
  const inputRef = { id: 'single-1', hash: 'sha-input', size: 128 };
  const basePort = {
    store,
    inputRef,
    validateInput: async () => {},
    validateCheckpoint: async () => {},
    reconcileCommit: async () => null,
    ...(validateAccounting ? { validateAccounting } : {}),
    ...(replayCall ? { replayCall } : {}),
  };
  const writer = createDurability(basePort, contract);
  await writer.persist();
  const saved = await store.load();
  const restoredContract = structuredClone(saved.contract);
  const durability = createDurability(basePort, restoredContract, saved);
  return { store, contract: restoredContract, durability };
}

// Usage is recorded for the learner's overview; it is never a condition of working. A durable job that owes the ledger nothing starts and ends
// whatever state the usage file is in; one that owes it usage is refused a retry until the ledger can be written.
test('a damaged usage ledger does not keep a durable job that owes it nothing from starting', async t => {
  let runs = 0;
  const f = await durableFixture(t, async () => { runs++; return { refs: [], completeness: 'complete' }; });
  await mkdir(join(f.root, 'model-usage.json'));
  const job = await f.port.submit('persist', {});
  assert.equal((await f.port.wait(job.jobId)).status, 'complete');
  assert.equal(runs, 1);
});

test('preflight rejects owed calls with ledger-invalid when replayCall is missing', async t => {
  let validated = 0;
  const { store, contract, durability } = await setupOwedDurability(t, [owedCall()], {
    validateAccounting: async () => { validated++; },
  });
  await assert.rejects(durability.preflight(1), { code: 'ledger-invalid' });
  assert.equal(validated, 1);
  assert.notEqual(contract.calls[0].accounting, 'recorded');
  assert.notEqual((await store.load()).contract.calls[0].accounting, 'recorded');
});

test('preflight normalizes replayCall errors to ledger-invalid without marking accounting recorded', async t => {
  let attempts = 0;
  const { store, contract, durability } = await setupOwedDurability(t, [owedCall()], {
    replayCall: async () => { attempts++; throw new Error('ledger write EIO'); },
  });
  await assert.rejects(durability.preflight(1), { code: 'ledger-invalid' });
  assert.equal(attempts, 1);
  assert.notEqual(contract.calls[0].accounting, 'recorded');
  const onDisk = await store.load();
  assert.equal(onDisk.revision, 1);
  assert.notEqual(onDisk.contract.calls[0].accounting, 'recorded');
});

test('preflight replays owed calls, persists accounting recorded, and skips already recorded calls', async t => {
  const replayed = [];
  let validated = 0;
  const calls = [
    owedCall({ callId: 'already-recorded', accounting: 'recorded' }),
    owedCall({ callId: 'owed-ledger-event' }),
    owedCall({
      callId: 'owed-token-usage',
      ledgerEvent: undefined,
      modelRequest: true,
      tokenUsage: { uncachedInputTokens: 12, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 },
    }),
  ];
  delete calls[2].ledgerEvent;
  const { store, contract, durability } = await setupOwedDurability(t, calls, {
    validateAccounting: async () => { validated++; },
    replayCall: async call => {
      replayed.push(call.callId);
      call.accounting = 'mutated-clone';
    },
  });
  await durability.preflight(1);
  assert.equal(validated, 1);
  assert.deepEqual(replayed, ['owed-ledger-event', 'owed-token-usage']);
  assert.deepEqual(contract.calls.map(c => c.accounting), ['recorded', 'recorded', 'recorded']);
  const onDisk = await store.load();
  assert.equal(onDisk.revision, 3);
  assert.deepEqual(onDisk.contract.calls.map(c => c.accounting), ['recorded', 'recorded', 'recorded']);

  // Once recorded, a subsequent preflight owes nothing and skips accounting validation/replay.
  await durability.preflight(1);
  assert.equal(validated, 1);
  assert.equal(replayed.length, 2);
});
