import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { StudyService } from '../lib/service.js';
import { notify } from '../lib/inbox.js';
import { validateDeck } from '../lib/domain.js';

// 「为你定制」: starting practice on prepared variants (#1496). Two variants on the same learning point are the purpose of a variant,
// and a variant that cannot be used must be recorded as such even though starting the practice then fails.
const source = { id: 'src', title: 'Memento notes',
  text: 'The Caretaker manages snapshot history without inspecting snapshot contents. A Memento stores an opaque snapshot of internal state. The Originator creates and restores its own snapshots.' };
const quote = 'The Caretaker manages snapshot history without inspecting snapshot contents.';
const card = (id, prompt, objective, sourceId = 'src') => ({ id, kind: 'quiz', topic: 'Memento', objective, prompt, answer: 'Caretaker',
  hint: 'Who keeps the history?', explanation: 'The Caretaker keeps history.', misconception: 'Treating the Memento as the history manager.',
  citations: [{ sourceId, quote }],
  options: [{ id: 'a', text: 'Caretaker', correct: true, explanation: 'It manages history.' },
    { id: 'b', text: 'Memento', correct: false, explanation: 'It is the snapshot.' },
    { id: 'c', text: 'Originator', correct: false, explanation: 'It restores snapshots.' }] });
const prepared = (n, originCardId, variant) => ({ id: `p${n}`, card: variant, originDeckId: 'd', originCardId, reason: 'wrong', level: 'apply', status: 'ready', createdAt: new Date().toISOString() });

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-coach-practice-'));
  const service = new StudyService(root);
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.call('source.add', source);
  await service.call('draft.save', { deck: { id: 'd', title: 'Patterns', cards: [1, 2, 3].map((n) => card(`q${n}`, `原题 ${n}：谁管理历史？`, `origin objective ${n}`)) } });
  await service.call('draft.publish', { id: 'd' });
  return { root, service };
}
const seed = (service, items, withLetter = null) => service.store.update((s) => {
  s.prepared.push(...items);
  if (withLetter) notify(s, { kind: 'variant', deckId: 'd', cardId: withLetter, detail: '备好定制题' });
});
const coachDeck = async (service) => (await service.call('export')).decks.find((d) => d.systemKind === 'coach');

test('two variants of one learning point both start: a repeated objective is not a duplicate for 「为你定制」', async (t) => {
  const { service } = await setup(t);
  await seed(service, [
    prepared(1, 'q1', card('v1', '变式一：快照历史由谁保管？', 'who keeps snapshot history')),
    prepared(2, 'q2', card('v2', '变式二：谁负责保管快照历史？', 'Who keeps snapshot history')),
  ]);
  const run = await service.call('coach.practice', {});
  assert.equal(run.total, 2, 'both variants are in the practice run');
  assert.equal((await coachDeck(service)).cards.length, 2);
  // A later batch on the same learning point joins the deck that already has it.
  await seed(service, [prepared(3, 'q3', card('v3', '变式三：哪个角色不读快照内容？', 'who keeps snapshot history'))]);
  const again = await service.call('coach.practice', {});
  assert.equal(again.total, 1);
  assert.equal((await coachDeck(service)).cards.length, 3);
});

test('a variant with the same prompt as one already in the 「为你定制」 deck is still refused', async (t) => {
  const { service } = await setup(t);
  await seed(service, [prepared(1, 'q1', card('v1', '变式一：快照历史由谁保管？', 'o1'))]);
  await service.call('coach.practice', {});
  await seed(service, [prepared(2, 'q2', card('v2', '变式一：快照历史由谁保管？', 'o2')), prepared(3, 'q3', card('v3', '变式三：另一个问题？', 'o3'))]);
  const run = await service.call('coach.practice', {});
  assert.equal(run.total, 1, 'only the variant with a new prompt starts');
  const state = await service.call('export');
  assert.equal(state.prepared.find((p) => p.id === 'p2').status, 'invalid');
});

test('when no prepared variant can be used, starting fails once and the variants are recorded as unusable', async (t) => {
  const { service } = await setup(t);
  await seed(service, [
    prepared(1, 'q1', card('v1', '变式一：快照历史由谁保管？', 'o1', 'removed-source')),
    prepared(2, 'q2', card('v2', '变式二：谁负责保管快照历史？', 'o2', 'removed-source')),
  ]);
  assert.equal((await service.call('coach.status')).ready, 2);
  const before = await service.call('snapshot', { compact: true });
  assert.equal(before.coach.ready, 2);
  await assert.rejects(service.call('coach.practice', {}), { message: '备好的定制题已经用不了，已清除' });
  const state = await service.call('export');
  assert.deepEqual(state.prepared.map((p) => p.status), ['invalid', 'invalid'], 'the failure is kept, not rolled back');
  assert.equal(state.decks.some((d) => d.systemKind === 'coach'), false, 'no empty 「为你定制」 deck is left behind');
  assert.equal((await service.call('coach.status')).ready, 0, 'the badge no longer offers them');
  const after = await service.call('snapshot', { since: before.fingerprint, compact: true });
  assert.equal(after.coach.ready, 0, 'the new library snapshot revokes the ready variants');
  await assert.rejects(service.call('coach.practice', {}), /还没有备好/);
});

test('clearing unusable prepared variants is also reported in English', async (t) => {
  const { service } = await setup(t);
  await seed(service, [prepared(1, 'q1', card('v1', 'Who keeps the snapshot history?', 'objective', 'removed-source'))]);
  await assert.rejects(service.call('coach.practice', { uiLanguage: 'en' }), { message: 'The prepared questions could no longer be used and were removed.' });
  assert.equal((await service.call('coach.status')).ready, 0);
});

test('a variant that cannot be used does not stop the usable ones, and is recorded as unusable', async (t) => {
  const { service } = await setup(t);
  await seed(service, [
    prepared(1, 'q1', card('v1', '变式一：快照历史由谁保管？', 'o1', 'removed-source')),
    prepared(2, 'q2', card('v2', '变式二：谁负责保管快照历史？', 'o2')),
  ]);
  const run = await service.call('coach.practice', {});
  assert.equal(run.total, 1);
  assert.deepEqual((await service.call('export')).prepared.map((p) => p.status), ['invalid', 'used']);
});

test('opening a letter about variants that cannot be used marks it read and opens the original question', async (t) => {
  const { service } = await setup(t);
  await seed(service, [prepared(1, 'q1', card('v1', '变式一：快照历史由谁保管？', 'o1', 'removed-source'))], 'q1');
  const letter = (await service.call('export')).inbox.find((m) => m.kind === 'variant');
  const opened = await service.call('inbox.open', { id: letter.id });
  assert.equal(opened.mode, 'path');
  assert.equal(opened.card.id, 'q1', 'the original question opens');
  const state = await service.call('export');
  assert.equal(state.inbox.find((m) => m.id === letter.id).read, true, 'the red dot goes away');
  assert.equal(state.prepared[0].status, 'invalid');
});

test('a variant that shares its learning point with an earlier one can be edited like any other', async (t) => {
  const { service } = await setup(t);
  await seed(service, [
    prepared(1, 'q1', card('v1', '变式一：快照历史由谁保管？', 'who keeps snapshot history')),
    prepared(2, 'q2', card('v2', '变式二：谁负责保管快照历史？', 'who keeps snapshot history')),
  ]);
  await service.call('coach.practice', {});
  const deck = await coachDeck(service);
  const second = deck.cards.find((c) => c.id === 'v2');
  await service.call('card.update', { deckId: deck.id, cardId: second.id, patch: { hint: '想想谁只管存取。' }, reason: 'clearer hint' });
  assert.equal((await coachDeck(service)).cards.find((c) => c.id === 'v2').hint, '想想谁只管存取。');
});

test('a deck of kind coach may hold two questions on one learning point; no other deck may, and a repeated prompt is refused in both', () => {
  const sources = [source];
  const one = card('a', 'Who keeps the history of snapshots?', 'same point'), two = card('b', 'Which role never reads a snapshot?', 'same point');
  const errorsOf = (deck) => validateDeck({ title: 'D', cards: [one, two], ...deck }, sources).errors;
  assert.deepEqual(errorsOf({ systemKind: 'coach' }), []);
  assert.deepEqual(errorsOf({}), ['Card 2: duplicate learning objective']);
  const repeated = { ...two, objective: 'another point', prompt: one.prompt };
  assert.deepEqual(validateDeck({ title: 'D', systemKind: 'coach', cards: [one, repeated] }, sources).errors, ['Card 2: duplicate prompt']);
});
