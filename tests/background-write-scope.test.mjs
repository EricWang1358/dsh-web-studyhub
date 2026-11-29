import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { assistDigest } from '../lib/assist-content.js';

/* 后台修题、写讲解的时候，点答案和下一题会卡住. Every library write runs on the one thread that answers the learner's clicks, so what a
   write costs has to follow what it changes. An open letter, a rewritten question and a saved explanation change one question: the other
   decks, materials and rounds of the library must not be copied or serialized again for them, however large the library grows. */

const BYSTANDER_DECK = 'BYSTANDER-DECK-TEXT';
const BYSTANDER_SOURCE = 'BYSTANDER-SOURCE-TEXT';
const quote = 'Bridge separates an abstraction from its implementation so the two can vary independently.';
const card = (id, prompt) => ({
  id, kind: 'flashcard', topic: 'Bridge', objective: `Explain ${id}`, prompt, answer: 'Two dimensions vary independently.',
  hint: 'Two reasons to change.', explanation: 'Composition over inheritance.', misconception: 'It adapts interfaces.',
  citations: [{ sourceId: 's1', quote }],
});

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-write-scope-'));
  const service = new StudyService(root);
  t.after(() => rm(root, { recursive: true, force: true }));
  await service.call('source.add', { id: 's1', title: 'Bridge', text: quote });
  await service.call('source.add', { id: 's2', title: 'Elsewhere', text: `${quote} ${BYSTANDER_SOURCE}` });
  for (const [deckId, cards] of [
    ['d1', [card('c1', 'Why use Bridge for reports and renderers?'), card('c2', 'What does Bridge separate?')]],
    ['d2', [card('c9', `When is Bridge overkill? ${BYSTANDER_DECK}`)]],
  ]) {
    await service.call('draft.save', { deck: { id: deckId, title: deckId, cards } });
    await service.call('draft.publish', { id: deckId });
  }
  return service;
}

const holds = (value, marker, seen = new Set()) => {
  if (typeof value === 'string') return value.includes(marker);
  if (value === null || typeof value !== 'object' || seen.has(value)) return false;
  seen.add(value);
  return Object.values(value).some((child) => holds(child, marker, seen));
};

/** How often `work` copies or serializes a value that holds one of the markers. Committed values are read once first, as in a running host. */
async function copiesOf(service, markers, work) {
  await service.store.read();
  const { structuredClone: realClone } = globalThis, realStringify = JSON.stringify;
  const counts = Object.fromEntries(markers.map((marker) => [marker, 0]));
  const note = (value) => { for (const marker of markers) if (holds(value, marker)) counts[marker]++; };
  globalThis.structuredClone = (value, options) => { note(value); return realClone(value, options); };
  JSON.stringify = (value, ...rest) => { note(value); return realStringify(value, ...rest); };
  try { return { result: await work(), counts }; }
  finally { globalThis.structuredClone = realClone; JSON.stringify = realStringify; }
}
const NONE = { [BYSTANDER_DECK]: 0, [BYSTANDER_SOURCE]: 0 };
const untouched = (service, work) => copiesOf(service, [BYSTANDER_DECK, BYSTANDER_SOURCE], work);
const cardIn = async (service, deckId, cardId) => (await service.store.read()).decks.find((d) => d.id === deckId).cards.find((c) => c.id === cardId);

test('rewriting one question copies no other deck or material, and still reaches its open round and its editing draft', async (t) => {
  const service = await setup(t);
  const run = await service.call('review.start', { mode: 'path', scope: [{ deckId: 'd1', cardId: 'c1' }, { deckId: 'd1', cardId: 'c2' }], fresh: true });
  await service.call('deck.edit', { id: 'd1' });
  const other = run.card.id === 'c1' ? 'c2' : 'c1';

  const { counts } = await untouched(service, () => service.call('card.update', { deckId: 'd1', cardId: other, patch: { hint: 'Two independent axes.' }, reason: '补充提示' }));

  assert.deepEqual(counts, NONE);
  const state = await service.store.read();
  assert.equal((await cardIn(service, 'd1', other)).hint, 'Two independent axes.');
  assert.equal(state.runs.find((r) => r.id === run.id).entries.find((e) => e.card.id === other).card.hint, 'Two independent axes.');
  assert.equal(state.drafts.find((d) => d.editingDeckId === 'd1').cards.find((c) => c.id === other).hint, 'Two independent axes.');
  assert.equal(state.inbox.at(-1).kind, 'improve');
});

test('saving a plain-language explanation to a question copies no other deck or material', async (t) => {
  const service = await setup(t);
  const { counts } = await untouched(service, () => service.call('card.followup.add', { deckId: 'd1', cardId: 'c1', question: '用大白话讲一下', answer: '两个维度各改各的。' }));
  assert.deepEqual(counts, NONE);
  assert.equal((await cardIn(service, 'd1', 'c1')).followups.at(-1).answer, '两个维度各改各的。');
});

test('a background helper saving an explanation with a prerequisite link, or a rewrite, copies no other deck or material', async (t) => {
  const service = await setup(t);
  const ref = { deckId: 'd1', cardId: 'c1' };
  const asked = await untouched(service, async () => service.saveAssistResult({ ref, mode: 'ask', expectedDigest: assistDigest(await cardIn(service, 'd1', 'c1')),
    request: { choices: ['prerequisite'], requests: ['补前置'], question: '桥接是什么' },
    result: { answer: '两个维度各改各的。', prerequisites: [{ requires: { deckId: 'd1', cardId: 'c2' } }] } }));
  assert.deepEqual(asked.counts, NONE);
  // A refused write into a record the transaction did not take is caught as 「没有保存」 by commitAssist, so the message is checked too.
  assert.equal(asked.result.message, '解答与前置题已保存。');
  assert.deepEqual((await cardIn(service, 'd1', 'c1')).requires, [ref && { deckId: 'd1', cardId: 'c2' }]);

  const fixed = await untouched(service, async () => service.saveAssistResult({ ref, mode: 'improve', expectedDigest: assistDigest(await cardIn(service, 'd1', 'c1')),
    request: { question: '改清楚' }, result: { patch: { hint: 'Count the reasons to change.' }, reason: '改提示' } }));
  assert.deepEqual(fixed.counts, NONE);
  assert.equal((await cardIn(service, 'd1', 'c1')).hint, 'Count the reasons to change.');
});

test('opening a letter copies no deck and no material, and enters its question', async (t) => {
  const service = await setup(t);
  await service.call('card.update', { deckId: 'd1', cardId: 'c1', patch: { hint: 'Count the reasons to change.' }, reason: '补充提示' });
  const letter = (await service.store.read()).inbox.at(-1);

  const first = await untouched(service, () => service.call('inbox.open', { id: letter.id }));
  assert.deepEqual(first.counts, NONE);
  assert.equal(first.result.card.id, 'c1');

  // Again with the round open: the letter moves inside it.
  const second = await untouched(service, () => service.call('inbox.open', { id: letter.id, runId: first.result.id }));
  assert.deepEqual(second.counts, NONE);
  assert.equal(second.result.id, first.result.id);
  assert.equal((await service.store.read()).inbox.find((m) => m.id === letter.id).read, true);
});

/** Rewrites one stored record in place, as an older release or a hand edit would have left it: nothing syncs it on the way. */
async function editStored(service, field, id, change) {
  const manifestPath = join(service.store.root, 'study-workspace.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  for (const [index, name] of manifest.shards[field].entries()) {
    const record = JSON.parse(await readFile(join(service.store.root, 'shards', name), 'utf8'));
    if (record.id !== id) continue;
    change(record);
    const text = JSON.stringify(record), next = `${field}/${id}.${createHash('sha1').update(text).digest('hex').slice(0, 20)}.json`;
    await writeFile(join(service.store.root, 'shards', next), text);
    manifest.shards[field][index] = next;
  }
  manifest.revision++;
  await writeFile(manifestPath, JSON.stringify(manifest));
}

const BYSTANDER_ATTEMPT = 'BYSTANDER-ATTEMPT-TEXT';

test('a copy handed to a nested write leaves the recorded answers alone, one by one as well as together', async (t) => {
  const service = await setup(t);
  // One answer from earlier, in a round that is over.
  await service.store.update((state) => { state.attempts.push({ id: 'a-old', runId: 'gone', deckId: 'd2', quiz_id: 'c9', grade: 4, note: BYSTANDER_ATTEMPT, at: '2026-01-01T00:00:00.000Z' }); });
  await service.call('card.update', { deckId: 'd1', cardId: 'c1', patch: { hint: 'Count the reasons to change.' }, reason: '补充提示' });
  const letter = (await service.store.read()).inbox.at(-1);
  // How often one recorded answer is copied on its own (a list that holds it counts as the list, which a transaction may still read).
  await service.store.read();
  const real = globalThis.structuredClone;
  let single = 0;
  globalThis.structuredClone = (value, options) => { if (value?.note === BYSTANDER_ATTEMPT) single++; return real(value, options); };
  try { await service.call('inbox.open', { id: letter.id }); }
  finally { globalThis.structuredClone = real; }
  assert.equal(single, 0);
  assert.equal((await service.store.read()).attempts.find((a) => a.id === 'a-old').note, BYSTANDER_ATTEMPT);
});

test('a record elsewhere whose course reference is out of step does not stop a write that never touches it', async (t) => {
  const service = await setup(t);
  await service.call('card.update', { deckId: 'd1', cardId: 'c1', patch: { hint: 'Count the reasons to change.' }, reason: '补充提示' });
  await editStored(service, 'sources', 's2', (source) => { source.courses = ['Networks']; delete source.courseIds; });
  await editStored(service, 'decks', 'd2', (deck) => { deck.course = 'Networks'; delete deck.courseId; });
  const letter = (await service.store.read()).inbox.at(-1);

  assert.equal((await service.call('inbox.open', { id: letter.id })).card.id, 'c1');
  await service.call('card.followup.add', { deckId: 'd1', cardId: 'c1', question: '用大白话讲一下', answer: '两个维度各改各的。' });
  assert.equal((await cardIn(service, 'd1', 'c1')).followups.length, 1);
});
