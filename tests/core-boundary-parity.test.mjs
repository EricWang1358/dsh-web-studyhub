import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBankOperations } from '../lib/contexts/bank/api.js';
import { applyCardReviewBatch } from '../lib/contexts/study/voice-handoff.js';
import { cardScheduleSettings } from '../lib/card-schedule.js';
import { schedule } from '../lib/sm2.js';
import { StudyService } from '../lib/service.js';
import { createHostHandler } from '../lib/host.js';

const rootPath = new URL('../', import.meta.url);
const start = '2026-03-07T14:00:00.000Z';
const afterBoundary = '2026-03-09T13:00:00.000Z';
const evidence = 'Bridge separates an abstraction from its implementation so both can vary independently.';
const card = {
  id: 'old', kind: 'flashcard', topic: 'Architecture patterns', objective: 'Old target', prompt: 'Old question?',
  answer: 'Two dimensions.', hint: 'Distinguish roles.', explanation: 'The two dimensions vary independently.',
  misconception: 'Only one dimension changes.', citations: [{ sourceId: 's', quote: evidence }],
  review: { due: '2026-03-07T14:00:00.000Z', interval: 20, repetitions: 8, easeFactor: 2.8 }, custom: 'kept',
};

async function withEntrypoints(t) {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-core-parity-'));
  const direct = new StudyService(root);
  const effects = [];
  const sessions = new Map([['parity', { header: { cwd: root } }]]);
  const ctx = { sessions, effect(setup) { effects.push(setup()); } };
  const handle = createHostHandler(ctx, { libraryRoot: root, ignoreBindingFile: true, disableWebGemini: true });
  t.after(async () => {
    try {
      for (const dispose of effects.reverse()) await dispose();
    } finally {
      try { await direct.dispose(); }
      finally { await rm(root, { recursive: true, force: true }); }
    }
  });
  const rpc = (action, args) => handle('call', { sessionId: 'parity', action, args: { ...args, uiLanguage: 'en' } });
  const installed = async (action, args) => {
    const result = await rpc(action, args);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    return result.value;
  };
  return { direct, rpc, installed };
}

test('Bank and fixed-clock FSRS agree between direct operations and the Host RPC handler', async t => {
  const { direct: local, rpc, installed } = await withEntrypoints(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(start) });
  await local.store.update(state => {
    state.sources.push({ id: 's', title: 'Evidence', text: evidence });
    state.decks.push({ id: 'd', title: 'Bank', cards: [structuredClone(card)] });
  });

  let memory = structuredClone(await local.store.read());
  const update = operation => {
    const draft = structuredClone(memory);
    const result = operation(draft);
    memory = draft;
    return result;
  };
  const context = {
    state: { view: () => structuredClone(memory), update },
    coordinate: (_args, commit) => update(draft => commit(draft, { 'materials.evidence': draft.sources })),
  };
  const core = createBankOperations({ now: () => Date.parse(start), makeId: () => 'offline-deck' });
  const get = { deckId: 'd' };
  const fromCore = await core.get.execute(get, context), fromHost = await installed('bank.get', get);
  assert.deepEqual(fromCore, fromHost);
  assert.deepEqual(fromHost.deck.cards[0], card);

  const candidate = { ...card, id: 'new', objective: 'New target', prompt: 'What relationship does the pattern decouple?' };
  delete candidate.review;
  const operation = { deckId: 'd', operationId: 'append-once', expectedVersion: 0, cards: [candidate] };
  for (const replayed of [undefined, true]) {
    const direct = await core.append.execute(operation, context);
    const hosted = await installed('bank.append', operation);
    assert.deepEqual(direct, hosted);
    assert.equal(hosted.replayed, replayed);
  }
  for (const [args, message] of [
    [{ ...operation, operationId: 'stale-version' }, 'Deck version conflict'],
    [{ ...operation, cards: [{ ...candidate, prompt: 'Different input?' }] }, 'Append operation conflict: payload changed'],
  ]) {
    await assert.rejects(core.append.execute(args, context), { message });
    assert.deepEqual(await rpc('bank.append', args), { ok: false, error: { code: 'STUDY_ERROR', message, details: {} } });
  }

  for (const [index, at] of [start, afterBoundary].entries()) {
    const time = Date.parse(at);
    t.mock.timers.setTime(time);
    const grade = index ? 3 : 4;
    const batch = { batchId: 'offline-batch-' + index, items: [{ cardId: 'old', deckId: 'd', grade }] };
    const deck = memory.decks.find(item => item.id === 'd');
    const before = deck.cards.find(item => item.id === 'old');
    const expected = schedule(before.review, grade, at, cardScheduleSettings(memory, deck, before).settings);
    const direct = applyCardReviewBatch(memory, batch, { now: () => time });
    const hosted = await installed('card.review.batch', batch);
    assert.deepEqual(hosted, direct);
    const coreDeck = await core.get.execute(get, context), runtimeDeck = await installed('bank.get', get);
    assert.deepEqual(coreDeck, runtimeDeck);
    assert.deepEqual(runtimeDeck.deck.cards[0].review, expected);
    assert.equal(runtimeDeck.deck.cards[0].custom, 'kept');
  }

  const args = { title: 'Clocked standalone deck', purpose: 'source-qa' };
  const created = await core['deck.ensure'].execute(args, context);
  assert.equal(created.deckId, 'offline-deck');
  assert.equal((await core.get.execute(created, context)).deck.createdAt, start);
  assert.equal((await core['deck.ensure'].execute(args, context)).created, false);
});

test('Host RPC and standalone runtime agree on fixed-clock snapshot projections and partial updates', async t => {
  const { direct, installed } = await withEntrypoints(t);
  const before = new Date(2026, 2, 7, 12).getTime();
  const due = before + 60_000;
  t.mock.timers.enable({ apis: ['Date'], now: before });
  await direct.store.update(state => {
    state.decks.push({ id: 'd', title: 'Bank', cards: [{ ...card, review: { due_at: new Date(due).toISOString(), repetitions: 8 } }] });
  });
  const standalone = args => direct.call('snapshot', { ...args, uiLanguage: 'en' });
  const host = args => installed('snapshot', args);
  const fullDirect = await standalone({}), fullHost = await host({});
  for (const key of ['decks', 'today', 'next', 'progress', 'focus', 'inactive', 'materialMastery']) {
    assert.deepEqual(fullHost[key], fullDirect[key], key);
  }
  assert.equal(fullHost.decks[0].due, 0);
  assert.deepEqual(await standalone({ since: fullDirect.fingerprint }), { unchanged: true, fingerprint: fullDirect.fingerprint });
  assert.deepEqual(await host({ since: fullHost.fingerprint }), { unchanged: true, fingerprint: fullHost.fingerprint });

  t.mock.timers.setTime(due);
  const { fingerprint: directFingerprint, ...partialDirect } = await standalone({ since: fullDirect.fingerprint, partial: true });
  const { fingerprint: hostFingerprint, ...partialHost } = await host({ since: fullHost.fingerprint, partial: true });
  assert.notEqual(directFingerprint, fullDirect.fingerprint);
  assert.notEqual(hostFingerprint, fullHost.fingerprint);
  assert.deepEqual(partialHost, partialDirect);
  assert.equal(partialHost.partial, true);
  assert.equal(partialHost.decks[0].due, 1);
});

test('import and ordinary authoring do not read the interview reference, and role authoring reports and retries a missing asset', () => {
  const trial = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import fsPromises from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const readSync = fs.readFileSync;
    const readAsync = fsPromises.readFile;
    let permitted = false, attempts = 0;
    const guard = file => {
      if (!String(file).endsWith('/references/recruitment-prep.md')) return;
      attempts++;
      if (!permitted) throw Object.assign(new Error('Missing interview reference'), { code: 'ENOENT' });
    };
    fs.readFileSync = (file, ...opts) => { guard(file); return readSync(file, ...opts); };
    fsPromises.readFile = (file, ...opts) => { guard(file); return readAsync(file, ...opts); };
    syncBuiltinESMExports();
    const { authorPrompts } = await import('./lib/generation.js');
    const request = { language: 'en', kind: 'quiz', count: 0, sources: [] };
    const build = extra => authorPrompts({ ...request, ...extra }, { targets: [] }, { items: [] });
    assert.equal(attempts, 0);
    assert.doesNotMatch(build({}).system, /Recruitment Quiz/);
    assert.equal(attempts, 0);
    assert.throws(() => build({ role: 'engineer' }), { code: 'ENOENT' });
    permitted = true;
    assert.match(build({ role: 'engineer' }).system, /Recruitment Quiz/);
    assert.match(build({ role: 'engineer' }).system, /Recruitment Quiz/);
    console.log(JSON.stringify({ attempts }));
  `;
  const output = execFileSync(process.execPath, ['--input-type=module', '--eval', trial], { cwd: rootPath, encoding: 'utf8' });
  assert.equal(JSON.parse(output).attempts, 2, 'retry the failed read once and reuse the successful result');
});

test('guarded offline example imports, generates, publishes and reopens a reviewed card in a fresh process', () => {
  const run = execFileSync(process.execPath, ['--import', './experiments/core/without-dsh.mjs', 'experiments/core/example.mjs'],
    { cwd: rootPath, encoding: 'utf8' });
  const { fakeModelCalls, ...expected } = JSON.parse(run);
  assert.deepEqual(expected, { importedSources: 1, generatedCards: 1, publishedCards: 1, reviewedCards: 1, repetitions: 1, reopenedCards: 1 });
  assert.ok(fakeModelCalls > 0);
});

test('offline example refuses a DSH import and network access even when the caller catches the error', () => {
  const probe = `
    import assert from 'node:assert/strict';
    const blocked = /Offline core proof encountered a DSH import/;
    await assert.rejects(import('@deepseek-ai/dsh'), blocked);
    assert.throws(() => fetch('data:text/plain,offline'), /Offline core proof attempted a network request/);
    console.log('blocked');
  `;
  const result = execFileSync(process.execPath, ['--import', './experiments/core/without-dsh.mjs', '--input-type=module', '--eval', probe],
    { cwd: rootPath, encoding: 'utf8', env: { ...process.env, STUDYHUB_CORE_GRAPH: '' } });
  assert.equal(result.trim(), 'blocked');
});
