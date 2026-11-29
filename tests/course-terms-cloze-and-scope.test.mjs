import test from 'node:test';
import assert from 'node:assert/strict';
import { coursePromptTerms, courseTermsWithState, findLiveTermCard, partitionCourseTermCards } from '../lib/contexts/courses/terms.js';
import { StudyService } from '../lib/service.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const term = (label, ref) => ({ term: label, from: ref, card: ref, at: '2026-10-01T00:00:00Z' });
const ref = (deckId, cardId = 'same') => ({ deckId, cardId });

test('term lookup keeps direct and unique moved cards and declines ambiguous matches', () => {
  const decks = [
    { id: 'first', cards: [{ id: 'same' }, { id: 'moved' }] },
    { id: 'second', cards: [{ id: 'same' }] },
    { id: 'old', archived: true, cards: [{ id: 'moved' }, { id: 'same' }] },
    { id: 'slain', systemKind: 'slain', cards: [{ id: 'moved' }] },
  ];
  assert.equal(findLiveTermCard(decks, ref('second')).deck.id, 'second');
  assert.equal(findLiveTermCard(decks, ref('old', 'moved')).deck.id, 'first');
  assert.equal(findLiveTermCard(decks, ref('old')), null);
  assert.equal(findLiveTermCard(decks, { cardId: 'same' }), null);
});

test('an ambiguous reference supplies neither source text nor mastery nor a check card', () => {
  const record = { id: 'patterns', name: 'Patterns', terms: { version: 1, items: [
    term('Direct', ref('second')), term('Ambiguous', ref('missing')),
  ] } };
  const state = { courses: [record], decks: [
    { id: 'first', cards: [{ id: 'same', prompt: 'Unrelated prompt' }] },
    { id: 'second', cards: [{ id: 'same', prompt: 'Correct prompt' }] },
  ], attempts: [{ deckId: 'first', quiz_id: 'same', grade: 5, timestamp: '2026-10-01T02:00:00Z' }] };
  assert.equal(courseTermsWithState(state, record)[0].fromPrompt, 'Correct prompt');
  assert.equal(courseTermsWithState(state, record)[1].fromPrompt, undefined);
  assert.equal(courseTermsWithState(state, record)[1].state, 'unknown');
  assert.deepEqual(partitionCourseTermCards(state, 'Patterns', ['Direct', 'Ambiguous']), {
    hasCard: [{ term: 'Direct', card: ref('second') }], missing: ['Ambiguous'],
  });
  assert.deepEqual(coursePromptTerms(state, 'Patterns'), { known: [], unknown: ['Ambiguous', 'Direct'] });
});

test('the vocabulary list shows a masked source sentence and keeps it current through card.update', async (t) => {
  let service = null;
  service = new StudyService(await privateRoot(t, 'terms-current-', () => service?.dispose()));
  const common = { topic: 'Patterns', objective: 'explain', hint: 'think', explanation: 'Because.', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [] };
  await service.store.update((state) => state.decks.push({ id: 'd', course: 'Patterns', title: 'Patterns', cards: [
    { ...common, id: 'c', kind: 'cloze', cloze: { text: 'The {{b1}} restores.', answers: [{ id: 'b1', value: 'Originator' }] } },
    { ...common, id: 'edited', kind: 'cloze', objective: 'Describe storage', prompt: 'Old question', answer: 'Snapshot',
      cloze: { text: 'A {{b1}} preserves state.', answers: [{ id: 'b1', value: 'Snapshot' }] } },
    { id: 'legacy', kind: 'cloze', prompt: 'Saved wording', cloze: { text: '  ' } },
    { id: 'o', kind: 'open', prompt: 'Ordinary wording', cloze: { text: 'Stray {{b1}}' } },
  ] }));
  const mark = (label, cardId) => service.call('course.terms.mark', { course: 'Patterns', terms: [label], from: ref('d', cardId) });
  const list = async () => new Map((await service.call('course.terms.get', { course: 'Patterns' })).items.map((item) => [item.term, item.fromPrompt]));
  await mark('Originator', 'c');
  await mark('Snapshot', 'edited');
  await mark('Legacy', 'legacy');
  await mark('Ordinary', 'o');
  const before = await list();
  assert.equal(before.get('Originator'), 'The ＿＿ restores.');
  assert.equal(before.get('Snapshot'), 'A ＿＿ preserves state.');
  assert.equal(before.get('Legacy'), 'Saved wording');
  assert.equal(before.get('Ordinary'), 'Ordinary wording');
  await service.call('card.update', { ...ref('d', 'edited'), reason: 'Correct the question', patch: {
    cloze: { text: 'A {{ b1 }} records state.', answers: [{ id: 'b1', value: 'Snapshot' }] },
  } });
  assert.equal((await list()).get('Snapshot'), 'A ＿＿ records state.');
});
