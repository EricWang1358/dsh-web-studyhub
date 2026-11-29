// The background assistant (后台助教) reads a question's stem. A fill-in-the-blank card keeps its sentence in cloze.text and often has no prompt:
// the candidates it offered said "undefined", a card with the same id in another deck was dropped, and the checks against a repeated or
// source-worded question never looked at the sentence (#1837).
import test from 'node:test';
import assert from 'node:assert/strict';
import { assistInput, assistDigest, commitAssist } from '../lib/assist-content.js';
import { createAssistService } from '../lib/assist.js';
import { patchContent } from '../lib/card-content.js';
import { StudyService } from '../lib/service.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';
import { until } from './helpers/wait.mjs';

const EVIDENCE = 'Ingress filtering inspects incoming packet source IP prefixes at the edge router and drops packets from unexpected prefixes.';
const pureCloze = (id, text, extra = {}) => ({ id, kind: 'cloze', topic: 'Cloze', objective: `goal ${id}`, cloze: { text, answers: [{ id: 'b1', value: 'sky' }] }, ...extra });
const derive = { mode: 'derive', request: { question: 'test', relation: 'standalone', choices: [], requests: [] }, assessment: null };

function twoDecks() {
  return {
    decks: [
      { id: 'd1', title: 'D1', cards: [{ id: 'q1', kind: 'flashcard', prompt: 'Target' }] },
      { id: 'd2', title: 'D2', cards: [{ id: 'q1', kind: 'flashcard', prompt: 'Cross-deck card with q1' }, pureCloze('q2', 'The {{b1}} is blue.')] },
    ],
    sources: [], drafts: [],
  };
}

test('the candidates name a cloze card by its sentence, never "undefined"', () => {
  const { candidates } = assistInput(twoDecks(), { deckId: 'd1', cardId: 'q1' }, derive);
  const cloze = candidates.find((c) => c.cardId === 'q2');
  assert.ok(cloze, 'the cloze card is a candidate');
  assert.doesNotMatch(cloze.prompt, /undefined/);
  assert.match(cloze.prompt, /is blue/);
});

test('a card edited with card.update is offered with the sentence it now has', () => {
  const card = { ...pureCloze('q2', 'The {{b1}} is blue.'), prompt: 'Old background', answer: 'sky' };
  const edited = { ...card, ...patchContent(card, { cloze: { text: 'The {{b1}} is grey today.' } }) };
  const state = twoDecks();
  state.decks[1].cards[1] = edited;
  const { candidates } = assistInput(state, { deckId: 'd1', cardId: 'q1' }, derive);
  assert.match(candidates.find((c) => c.cardId === 'q2').prompt, /grey today/);
});

test('a card of another deck that has the same id as the current one is still a candidate; only the current card is left out', () => {
  const { candidates } = assistInput(twoDecks(), { deckId: 'd1', cardId: 'q1' }, derive);
  assert.deepEqual(candidates.map((c) => `${c.deckId}/${c.cardId}`).sort(), ['d2/q1', 'd2/q2']);
});

test('a fix on a cloze question worded as "what the source says" is told how to fix it', () => {
  const state = { decks: [{ id: 'd1', title: 'D1', cards: [pureCloze('q1', '根据材料，{{b1}} 是蓝色的。'), pureCloze('q2', '天空是 {{b1}} 的。')] }], sources: [], drafts: [] };
  const improve = { mode: 'improve', request: { question: '改一下', requests: [], choices: [] }, assessment: null };
  assert.ok(assistInput(state, { deckId: 'd1', cardId: 'q1' }, improve).detected?.sourceRecall, 'the sentence is in the source voice');
  assert.equal(assistInput(state, { deckId: 'd1', cardId: 'q2' }, improve).detected, undefined);
});

function commitDerive(card, reply, otherCards = []) {
  const state = { settings: {}, inbox: [], sources: [{ id: 's', title: 'S', text: EVIDENCE }], drafts: [], decks: [{ id: 'd1', title: 'D1', cards: [card, ...otherCards] }] };
  const ref = { deckId: 'd1', cardId: card.id };
  return () => commitAssist(state, { ref, mode: 'derive', request: { question: 'x', choices: [], requests: [], relation: 'standalone' },
    expectedDigest: assistDigest(card), result: { card: reply } }, {});
}
const flash = (prompt) => ({ kind: 'flashcard', topic: 'T', objective: 'O', prompt, answer: 'a', hint: 'h', explanation: 'e', misconception: 'm', citations: [{ sourceId: 's', quote: EVIDENCE }] });

test('a new question that is the current cloze question again is refused, not saved as new', () => {
  const card = pureCloze('c1', 'The {{b1}} is blue.');
  assert.throws(commitDerive(card, flash('The ＿＿ is blue.')), /重复/);
});

test('a new question that is already another cloze question of the deck is reused, not made twice', () => {
  const card = pureCloze('c1', 'Something {{b1}} else.');
  const other = pureCloze('c2', 'The {{b1}} is blue.');
  assert.throws(commitDerive(card, flash('The ＿＿ is blue.'), [other]), /已经在题组里/);
});

test('a terms ladder whose check question is the current cloze question is refused', () => {
  const card = pureCloze('c1', 'The {{b1}} is blue.');
  const state = { settings: {}, inbox: [], sources: [{ id: 's', title: 'S', text: EVIDENCE }], drafts: [], decks: [{ id: 'd1', title: 'D1', cards: [card] }] };
  const step = {
    term: 'Blue', layer: 1, needs: [], problem: 'Needs the idea.', plain: 'Plain words.', formal: 'Formal words.', example: 'An example.',
    card: { ...flash('The ＿＿ is blue.'), citations: [{ sourceId: 's', quote: EVIDENCE }] },
  };
  const request = { terms: ['Blue'], missingTerms: ['Blue'], hasCardTerms: [], question: 'q', requests: [], choices: [] };
  assert.throws(() => commitAssist(state, { ref: { deckId: 'd1', cardId: 'c1' }, mode: 'terms', request, expectedDigest: assistDigest(card),
    result: { ladder: [step], skipped: [], deeper: [] } }, {}), /不能与当前原题重复/);
});

test('the task panel shows the sentence of a cloze question, not "undefined"', async (t) => {
  const root = await privateRoot(t, 'assist-cloze-panel-');
  const service = new StudyService(root, { complete: async () => JSON.stringify({ answer: 'Because of how light scatters.' }) });
  t.after(() => service.dispose());
  const card = { ...pureCloze('c1', 'The {{b1}} is blue.'), answer: 'sky', explanation: 'Light scatters.', misconception: 'm', citations: [], importedFromJson: true };
  await service.store.update((state) => { state.decks.push({ id: 'd1', title: 'D1', cards: [card] }); });
  const assist = createAssistService();
  t.after(() => assist.dispose());
  await assist.startAssist({ sessions: { get: () => undefined }, get: () => undefined }, {
    root, service, sessionId: 's', mode: 'ask', ref: { deckId: 'd1', cardId: 'c1' }, text: '为什么？', helpChoices: [], card, deckTitle: 'D1', language: 'zh',
  });
  await until(() => assist.assistView(root).tasks.every((task) => task.status !== 'running'), 'the assistant to end');
  const task = assist.assistView(root).tasks.at(-1);
  assert.doesNotMatch(task.prompt, /undefined/);
  assert.match(task.prompt, /is blue/);
});
