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

test('Bank and fixed-clock FSRS agree between direct operations and the installed runtime', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-core-parity-'));
  const host = new StudyService(root);
  t.after(async () => {
    try { await host.dispose(); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(start) });
  await host.store.update(state => {
    state.sources.push({ id: 's', title: 'Evidence', text: evidence });
    state.decks.push({ id: 'd', title: 'Bank', cards: [structuredClone(card)] });
  });

  let memory = structuredClone(await host.store.read());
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
  const fromCore = await core.get.execute(get, context), fromHost = await host.call('bank.get', get);
  assert.deepEqual(fromCore, fromHost);
  assert.deepEqual(fromHost.deck.cards[0], card);

  const candidate = { ...card, id: 'new', objective: 'New target', prompt: 'What relationship does the pattern decouple?' };
  delete candidate.review;
  const operation = { deckId: 'd', operationId: 'append-once', expectedVersion: 0, cards: [candidate] };
  for (const replayed of [undefined, true]) {
    const direct = await core.append.execute(operation, context);
    const installed = await host.call('bank.append', operation);
    assert.deepEqual(direct, installed);
    assert.equal(installed.replayed, replayed);
  }
  for (const perform of [
    args => core.append.execute(args, context),
    args => host.call('bank.append', args),
  ]) {
    await assert.rejects(perform({ ...operation, operationId: 'stale-version' }), /Deck version conflict/);
    await assert.rejects(perform({ ...operation, cards: [{ ...candidate, prompt: 'Different input?' }] }), /Append operation conflict/);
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
    const installed = await host.call('card.review.batch', batch);
    assert.deepEqual(installed, direct);
    const coreDeck = await core.get.execute(get, context), runtimeDeck = await host.call('bank.get', get);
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
    assert.equal(attempts, 2);
  `;
  execFileSync(process.execPath, ['--input-type=module', '--eval', trial], { cwd: rootPath });
});

test('guarded offline example imports, generates, publishes and studies a card', () => {
  const run = execFileSync(process.execPath, ['--import', './experiments/core/without-dsh.mjs', 'experiments/core/example.mjs'],
    { cwd: rootPath, encoding: 'utf8' });
  const { fakeModelCalls, ...expected } = JSON.parse(run);
  assert.deepEqual(expected, { importedSources: 1, generatedCards: 1, publishedCards: 1, reviewedCards: 1, repetitions: 1 });
  assert.ok(fakeModelCalls > 0);
});
