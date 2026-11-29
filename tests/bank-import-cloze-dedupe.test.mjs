// A fill-in-the-blank card keeps its sentence in cloze.text and often has no prompt. The checks that decide "this question is already there"
// read prompt only, so two pure cloze cards were each other's duplicate, and a published deck stopped a different question (#1872).
import test from 'node:test';
import assert from 'node:assert/strict';
import { publicationDuplicates, repairContextIssues, mergeContinuedDraft, importJsonDeck } from '../lib/bank-import.js';
import { cardKey } from '../lib/bulk-import.js';
import { patchContent } from '../lib/card-content.js';
import { StudyService } from '../lib/service.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const cloze = (id, text, extra = {}) => ({
  id, kind: 'cloze', objective: `Goal ${id}`, cloze: { text, answers: [{ id: 'b1', value: 'A' }] }, citations: [], ...extra,
});
const c1 = cloze('c1', 'First {{b1}} stem');
const c2 = cloze('c2', 'Second {{b1}} stem');

test('two pure cloze cards with different sentences are not duplicates of each other', () => {
  const isDuplicate = publicationDuplicates([c1, c2], { excludeOwnId: true });
  assert.equal(isDuplicate(c1), false, 'c1 has a sentence of its own');
  assert.equal(isDuplicate(c2), false, 'c2 has a sentence of its own');
});

test('cards with no objective do not collide on the empty text', () => {
  const bare = (id, prompt) => ({ id, kind: 'flashcard', objective: '', prompt, answer: 'a', citations: [] });
  const isDuplicate = publicationDuplicates([bare('a', 'Why one?'), bare('b', 'Why two?')], { excludeOwnId: true });
  assert.equal(isDuplicate(bare('a', 'Why one?')), false);
  assert.equal(isDuplicate(bare('b', 'Why two?')), false);
});

test('a real duplicate is still found, whichever field carries the stem', () => {
  const same = cloze('n1', 'First {{b1}} stem', { objective: 'Another goal', prompt: 'A background nobody else has' });
  assert.equal(publicationDuplicates([c1, c2])(same), true, 'same sentence, other objective and prompt');
  const flash = { id: 'f', kind: 'flashcard', objective: 'G', prompt: 'What is TCP?', answer: 'x', citations: [] };
  assert.equal(publicationDuplicates([flash])({ ...flash, id: 'g', objective: 'H', prompt: ' what is  TCP? ' }), true);
});

test('a card edited with card.update is compared by the sentence it now has', () => {
  const published = { ...cloze('e1', 'Old {{b1}} stem'), prompt: 'Shared background' };
  const edited = { ...published, ...patchContent(published, { cloze: { text: 'Edited {{b1}} stem' } }) };
  assert.equal(edited.cloze.text, 'Edited {{b1}} stem');
  const isDuplicate = publicationDuplicates([edited]);
  assert.equal(isDuplicate(cloze('d1', 'Edited {{b1}} stem', { objective: 'Else' })), true, 'the new sentence is there');
  assert.equal(isDuplicate(cloze('d2', 'Old {{b1}} stem', { objective: 'Else', prompt: 'Shared background' })), false, 'the old sentence is gone');
  assert.equal(isDuplicate(cloze('d3', 'Different {{b1}} stem', { objective: 'Else', prompt: 'Shared background' })), false, 'one background does not make two questions one');
});

test('publishing to another deck checks the current cloze sentence even when the card IDs match', async (t) => {
  const service = await publicationService(t);
  const sentence = 'The {{b1}} records who ratified the charter.';
  await service.store.update((state) => state.decks.push({ id: 'live', title: 'Charter', cards: [
    publishable('q1', sentence, { prompt: 'A stale sentence about governors.' }),
  ] }));
  const saved = await service.call('draft.save', { deck: { id: 'new', title: 'Origins', cards: [
    publishable('q1', sentence, { objective: 'Name the role that keeps records.' }),
  ] } });
  const { decision } = await service.call('draft.publish.plan', { id: saved.id, mergeTargetId: 'live' });
  assert.deepEqual(decision.acceptedIds, []);
  assert.match(decision.rejectedIssues.q1[0], /已发布题目重复/);
});

test('a repaired pure cloze card is not reported as a copy of another pure cloze card', () => {
  const draft = { cards: [c1, c2], editorial: {} };
  assert.deepEqual(repairContextIssues(c2, draft, { decks: [] }, []), []);
  const issues = repairContextIssues(cloze('c3', 'First {{b1}} stem', { objective: 'Goal c3' }), draft, { decks: [] }, []);
  assert.deepEqual(issues, ['问题与已通过或已发布的题目重复，请改成不同问题'], 'the same sentence is still reported');
});

test('repair checks ignore the same card only in the original editing deck', () => {
  const state = { decks: [{ id: 'live', cards: [c1, c2] }] };
  const draft = { cards: [c1] };
  assert.deepEqual(repairContextIssues(c1, { ...draft, editingDeckId: 'live' }, state, []), []);
  const pending = { ...draft, editorial: { repairOfDeckId: 'live' } };
  assert.deepEqual(repairContextIssues(c1, pending, state, []), [
    '学习目标与已通过或已发布的题目重复，请改成不同考点',
    '问题与已通过或已发布的题目重复，请改成不同问题',
    '题目编号与已发布的题目重复',
  ]);
});

const base = (cards) => ({ cards, editorial: { requested: 2, parts: 1, completedParts: 1, generation: { sourceIds: [] }, failures: [] } });
const fresh = (cards) => ({ cards, editorial: { parts: 1, completedParts: 1, generation: { course: 'CS' }, failures: [] } });

test('topping up a draft that holds a pure cloze card keeps the new pure cloze cards', () => {
  const merged = mergeContinuedDraft(base([c1]), fresh([c2]), []);
  assert.equal(merged.cards.length, 2);
  assert.deepEqual(merged.editorial.failures, []);
});

test('a question that is really already in the draft is still skipped and said so', () => {
  const merged = mergeContinuedDraft(base([c1]), fresh([cloze('n', 'First {{b1}} stem', { objective: 'Other' }), c2]), []);
  assert.deepEqual(merged.cards.map((card) => card.id), ['c1', 'c2']);
  assert.deepEqual(merged.editorial.failures, ['补题时跳过了一道与已有草稿重复的题']);
});

test('the import key of a cloze card is its sentence, never an empty text', () => {
  assert.equal(cardKey({ kind: 'cloze', prompt: 'Fallback stem', cloze: { text: '   ' } }), 'fallbackstem');
  assert.equal(cardKey({ kind: 'flashcard', prompt: 'Real stem', cloze: { text: 'stray' } }), 'realstem', 'a stray cloze is not the stem of another kind');
  assert.notEqual(cardKey(c1), cardKey(c2));
  assert.notEqual(cardKey(cloze('a', 'x {{b1}} y z')), cardKey(cloze('b', 'x y {{b1}} z')), 'the blank belongs to the sentence');
});

test('importing a file with several pure cloze questions keeps all of them and counts what it skips', () => {
  const state = { decks: [], sources: [], drafts: [] };
  const file = { name: 'book.json', text: JSON.stringify({ title: 'Book', cards: [
    { kind: 'cloze', topic: 'T', objective: 'O1', explanation: 'e', cloze: { text: 'One {{b1}} here', answers: [{ id: 'b1', value: 'x' }] } },
    { kind: 'cloze', topic: 'T', objective: 'O2', explanation: 'e', cloze: { text: 'Two {{b1}} here', answers: [{ id: 'b1', value: 'y' }] } },
    { kind: 'cloze', topic: 'T', objective: 'O3', explanation: 'e', cloze: { text: 'One {{b1}} here', answers: [{ id: 'b1', value: 'x' }] } },
  ] }) };
  const result = importJsonDeck(state, file, { draft: true }, '', { mutate() { throw new Error('a draft is not published'); } });
  assert.equal(result.drafted, 2);
  assert.equal(result.skipped, 1, 'the real repeat is reported, not lost silently');
});

const publishable = (id, sentence, extra = {}) => cloze(id, sentence, {
  topic: 'Origins', answer: 'Founder', hint: 'Recall the historic background.',
  explanation: 'The convention assigns this duty to the founder.', misconception: 'Confusing the founder and reviewer.',
  importedFromJson: true, ...extra,
});

async function publicationService(t) {
  const service = new StudyService(await privateRoot(t, 'publish-cloze-', () => service.dispose()));
  return service;
}

test('normal publication accepts distinct cloze sentences with one shared background and refuses a true repeat', async (t) => {
  const service = await publicationService(t);
  const sentence = 'The {{b1}} establishes the original rules.';
  const saved = await service.call('draft.save', { deck: { id: 'draft-a', title: 'Origins', cards: [
    publishable('a', sentence, { prompt: 'Consider the historical roles.' }),
    publishable('b', 'The {{b1}} signs the original charter.', { prompt: 'Consider the historical roles.' }),
    publishable('c', sentence, { prompt: 'Think about the first rules.' }),
  ] } });
  const plan = await service.call('draft.publish.plan', { id: saved.id });
  assert.deepEqual(plan.decision.acceptedIds, ['a', 'b']);
  assert.match(plan.decision.rejectedIssues.c[0], /问题.*重复/);
  const result = await service.call('draft.publish', { id: saved.id });
  const state = await service.call('export');
  assert.deepEqual(state.decks.find((deck) => deck.id === result.deckId).cards.map((card) => card.id), ['a', 'b']);
  assert.deepEqual(result.rejectedDraft.cards.map((card) => card.id), ['c']);
});

test('a pure cloze can be saved and published without a redundant prompt', async (t) => {
  const service = await publicationService(t);
  const saved = await service.call('draft.save', { deck: { id: 'draft-pure', title: 'Origins', cards: [
    publishable('pure', 'The {{b1}} establishes the original rules.'),
  ] } });
  const result = await service.call('draft.publish', { id: saved.id });
  assert.equal(result.accepted, 1);
});

test('normal publication still holds back ordinary cards with a repeated objective or prompt', async (t) => {
  const service = await publicationService(t);
  const flash = (id, prompt, objective) => publishable(id, '', { kind: 'flashcard', cloze: undefined, prompt, objective });
  const saved = await service.call('draft.save', { deck: { id: 'draft-ordinary', title: 'Origins', cards: [
    flash('first', 'What establishes the rules?', 'Rule of succession'),
    flash('same-objective', 'Who writes the charter?', 'Rule of succession'),
    flash('same-prompt', 'What establishes the rules?', 'Another objective'),
  ] } });
  const { decision } = await service.call('draft.publish.plan', { id: saved.id });
  assert.deepEqual(decision.acceptedIds, ['first']);
  assert.match(decision.rejectedIssues['same-objective'][0], /学习目标.*重复/);
  assert.match(decision.rejectedIssues['same-prompt'][0], /问题.*重复/);
});

test('direct bank append rejects the same cloze sentence even if its blank has another ID', async (t) => {
  const service = await publicationService(t);
  const sentence = 'The {{b1}} establishes the original rules.';
  await service.store.update(state => state.decks.push({ id: 'live', title: 'Origins', cards: [publishable('existing', sentence, { prompt: '' })] }));
  const append = (operationId, card) => service.runtime.invoke('bank.v1', 'append', { deckId: 'live', expectedVersion: 0, operationId, cards: [card] });
  const sameSentence = sentence.replace('{{b1}}', '{{renamed}}');
  await assert.rejects(append('duplicate', publishable('other', sameSentence, {
    cloze: { text: sameSentence, answers: [{ id: 'renamed', value: 'A' }] },
  })), /Append card duplicates/);
  const result = await append('distinct', publishable('new', 'The {{b1}} signs the original charter.'));
  const live = (await service.call('export')).decks.find(deck => deck.id === 'live');
  assert.equal(result.added, 1);
  assert.equal(live.cards.find(card => card.id === 'new').prompt, '');
});
