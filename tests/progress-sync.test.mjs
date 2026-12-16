import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { StudyService } from '../lib/service.js';
import { schedule } from '../lib/sm2.js';
import { wrongBookEvidence } from '../lib/contexts/study/wrong-book-evidence.js';
import { assistantRefusal } from '../lib/assistant-boundary.js';

const card = { kind: 'flashcard', topic: 'Math', objective: 'Sum', prompt: 'Compute 2 + 2?', answer: 'Four',
  hint: 'Count pairs', explanation: 'Two pairs make four.', misconception: 'Do not subtract.' };
async function device(t, question = card) {
  const root = await mkdtemp(join(tmpdir(), 'progress-'));
  const store = new Store(root);
  const service = new StudyService(root, { storage: store });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  const call = (op, args = {}) => service.call(op, args);
  const imported = await call('deck.import', { text: JSON.stringify({ title: 'Basic', cards: [question] }) });
  assert.equal(imported.added, 1, JSON.stringify(imported));
  const practice = (day, grade) => store.update(s => {
    const deck = s.decks[0], q = deck.cards[0];
    const timestamp = '2026-11-' + day + 'T12:00:00.000Z';
    q.review = schedule(q.review, grade, timestamp);
    s.attempts.push({ id: 'attempt-' + day, deckId: deck.id, quiz_id: q.id, timestamp, grade, assessment: 'self', thinkingNote: 'private' });
  });
  return { call, practice, store, read: async () => (await store.read()).decks[0].cards[0] };
}

test('real libraries: stable identity, private fields excluded, full schedule, optional deduplicated attempts and undo', async t => {
  const a = await device(t), b = await device(t, await a.read());
  const original = await b.read();
  assert.notEqual(original.id, (await a.read()).id);
  await a.practice(10, 4);
  await a.store.update(s => { s.decks[0].cards[0].prompt += '!'; });
  const light = await a.call('sync.export');
  assert.doesNotMatch(JSON.stringify(light), /Compute|private|attempt-10|sources|settings/);
  const data = await a.call('sync.export', { includeAttempts: true });
  assert.doesNotMatch(JSON.stringify(data), /private|Compute/);
  const preview = await b.call('sync.preview', { data });
  assert.equal(preview.rows[0].status, 'remote');
  assert.deepEqual(await b.read(), original);
  const result = await b.call('sync.apply', { data, previewId: preview.previewId });
  assert.equal(result.updated, 1);
  const retry = await b.call('sync.apply', { data, previewId: preview.previewId });
  assert.equal(retry.replay, true);
  assert.equal(retry.updated, 0);
  assert.deepEqual((await b.read()).review, (await a.read()).review);
  assert.equal((await b.store.read()).attempts[0].quiz_id, original.id);
  const repeat = await b.call('sync.preview', { data });
  assert.equal(repeat.rows[0].status, 'same');
  assert.equal((await b.call('sync.apply', { data, previewId: repeat.previewId })).added, 0);
  await b.call('sync.undo', { undoId: result.undoId });
  assert.deepEqual(await b.read(), original);
  assert.equal((await b.store.read()).attempts.length, 0);
});

test('concurrent changes, stale preview, corrupt files, missing cards and duplicates', async t => {
  const a = await device(t), b = await device(t);
  await a.practice(10, 4);
  const data = await a.call('sync.export');
  const preview = await b.call('sync.preview', { data });
  await b.practice(11, 1);
  await assert.rejects(b.call('sync.apply', { data, previewId: preview.previewId }), /Progress changed/);
  const conflict = await b.call('sync.preview', { data });
  assert.equal(conflict.rows[0].status, 'conflict');
  assert.equal((await b.call('sync.apply', { data, previewId: conflict.previewId })).updated, 0);
  const result = await b.call('sync.apply', { data, previewId: conflict.previewId, policy: 'remote' });
  assert.equal(result.updated, 1);
  await b.practice(12, 4);
  await assert.rejects(b.call('sync.undo', { undoId: result.undoId }), /Progress changed/);
  const back = await b.call('sync.export');
  assert.equal((await a.call('sync.preview', { data: back })).rows[0].status, 'remote');
  assert.equal((await b.call('sync.preview', { data })).rows[0].status, 'local');
  await assert.rejects(b.call('sync.preview', { data: { ...data, schemaVersion: 2 } }), /Unsupported/);
  const cards = data.decks[0].cards;
  cards.push(cards[0], { ...cards[0], syncId: 'unknown' }, null);
  assert.deepEqual((await b.call('sync.preview', { data })).rows.map(r => r.status), ['invalid', 'invalid', 'missing', 'invalid']);
  for (const op of ['sync.preview', 'sync.apply', 'sync.undo', 'sync.export']) assert.ok(assistantRefusal(op));
});

test('1900 sources do not increase the package, direct misses reach the wrong book, archived decks stay untouched', async t => {
  const a = await device(t), b = await device(t);
  await a.practice(10, 1);
  const before = await a.call('sync.export', { includeAttempts: true });
  await a.store.update(s => {
    s.sources.push(...Array.from({ length: 1900 }, (_, i) => ({ id: 'ref-' + i, title: 'Reference', text: 'secret'.repeat(90) })));
    s.attempts.push({ ...s.attempts[0], id: 'voided', voidedAt: '2026-11-11T12:00:00Z' });
    s.decks.push({ ...s.decks[0], id: 'archived', archived: true });
  });
  const data = await a.call('sync.export', { includeAttempts: true });
  assert.deepEqual(data.decks, before.decks);
  const { previewId } = await b.call('sync.preview', { data });
  await b.call('sync.apply', { data, previewId });
  const state = await b.store.read();
  assert.equal(wrongBookEvidence(state.attempts).missed.size, 1);
  assert.equal(state.attempts.length, 1);
  await b.store.update(s => { s.decks[0].archived = true; });
  assert.equal((await b.call('sync.preview', { data })).rows[0].status, 'missing');
  assert.equal((await b.store.read()).decks[0].archived, true);
});

test('legacy pairing is explicit, unique, reversible and survives a return trip', async t => {
  const a = await device(t), b = await device(t);
  for (const device of [a, b]) await device.store.update(s => { delete s.decks[0].cards[0].syncId; });
  await a.practice(10, 4);
  const data = await a.call('sync.export');
  const syncId = (await a.read()).id;
  const cardId = (await b.read()).id;
  const bindings = [{ syncId, cardId }];
  const preview = await b.call('sync.preview', { data });
  assert.deepEqual(preview.options[preview.rows[0].match].map(c => c.id), [cardId]);
  assert.equal(preview.rows[0].status, 'missing');
  await b.call('sync.apply', { data, previewId: preview.previewId });
  assert.equal((await b.read()).syncId, undefined);
  const { previewId } = await b.call('sync.preview', { data, bindings });
  assert.equal((await b.read()).syncId, undefined);
  await assert.rejects(b.call('sync.apply', { data, bindings, previewId: preview.previewId }), /Progress changed/);
  const receipt = await b.call('sync.apply', { data, bindings, previewId });
  assert.equal(receipt.paired, 1);
  assert.equal((await b.read()).syncId, syncId);
  await b.call('sync.undo', { undoId: receipt.undoId });
  assert.equal((await b.read()).syncId, undefined);
  await b.call('sync.apply', { data, bindings, previewId });
  await b.practice(11, 1);
  const back = await b.call('sync.export');
  const reverse = await a.call('sync.preview', { data: back });
  assert.deepEqual(reverse.options, {});
  assert.equal(reverse.rows[0].status, 'remote');
  await a.call('sync.apply', { data: back, previewId: reverse.previewId });
  assert.deepEqual((await a.read()).review, (await b.read()).review);
});

test('ambiguous legacy matches reject collisions, changed answers and forged choices', async t => {
  const a = await device(t), b = await device(t);
  await b.store.update(s => {
    const q = s.decks[0].cards[0];
    delete q.syncId;
    s.decks.push({ id: 'second', title: 'Second', cards: [{ ...q, id: 'copy' }, { ...q, id: 'different', answer: 'Five' }] });
  });
  const data = await a.call('sync.export');
  const item = data.decks[0].cards[0];
  const { options } = await b.call('sync.preview', { data });
  assert.equal(options[item.fingerprint].length, 2);
  const bindings = [{ syncId: item.syncId, cardId: 'copy' }];
  await assert.rejects(b.call('sync.preview', { data, bindings: [{ syncId: item.syncId, cardId: 'different' }] }), /Progress changed/);
  data.decks[0].cards.push({ ...item, syncId: 'second-copy' });
  await assert.rejects(b.call('sync.preview', { data, bindings: [...bindings, { syncId: 'second-copy', cardId: 'copy' }] }), /Progress changed/);
  const { previewId } = await b.call('sync.preview', { data, bindings });
  await b.store.update(s => { s.decks[1].cards[0].answer = 'Changed'; });
  await assert.rejects(b.call('sync.apply', { data, bindings, previewId }), /Progress changed/);
  assert.equal((await b.store.read()).decks[1].cards[0].syncId, undefined);
  delete item.fingerprint;
  assert.equal((await b.call('sync.preview', { data })).rows[0].match, undefined);
});

test('a local review after the last export produces a stable preview until another change', async t => {
  const a = await device(t), b = await device(t);
  await b.call('sync.export');
  await b.practice(11, 3);
  await a.practice(10, 4);
  const data = await a.call('sync.export');
  const { previewId } = await b.call('sync.preview', { data });
  assert.equal((await b.call('sync.apply', { data, previewId, policy: 'remote' })).updated, 1);
});

test('choosing local resolves the conflict on the return trip and undo restores the fork', async t => {
  const a = await device(t), b = await device(t);
  await a.practice(10, 1);
  await b.practice(11, 4);
  const data = await a.call('sync.export');
  const { previewId } = await b.call('sync.preview', { data });
  const kept = await b.call('sync.apply', { data, previewId, policy: 'local' });
  assert.equal(kept.resolved, 1);
  assert.equal(kept.updated, 0);
  assert.equal((await b.read()).review.last_grade, 4);
  const back = await b.call('sync.export');
  assert.equal((await a.call('sync.preview', { data: back })).rows[0].status, 'remote');
  await b.call('sync.undo', { undoId: kept.undoId });
  assert.equal((await b.call('sync.preview', { data })).rows[0].status, 'conflict');
});
