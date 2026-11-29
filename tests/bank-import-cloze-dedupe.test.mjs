// A fill-in-the-blank card keeps its sentence in cloze.text and often has no prompt. The checks that decide "this question is already there"
// read prompt only, so two pure cloze cards were each other's duplicate, and a published deck stopped a different question (#1872).
import test from 'node:test';
import assert from 'node:assert/strict';
import { publicationDuplicates, repairContextIssues, mergeContinuedDraft, importJsonDeck } from '../lib/bank-import.js';
import { cardKey } from '../lib/bulk-import.js';
import { patchContent } from '../lib/card-content.js';

const cloze = (id, text, extra = {}) => ({
  id, kind: 'cloze', objective: `Goal ${id}`, cloze: { text, answers: [{ id: 'b1', value: 'A' }] }, citations: [], ...extra,
});
const c1 = cloze('c1', 'First {{b1}} stem');
const c2 = cloze('c2', 'Second {{b1}} stem');

test('two pure cloze cards with different sentences are not duplicates of each other', () => {
  const isDuplicate = publicationDuplicates([c1, c2]);
  assert.equal(isDuplicate(c1), false, 'c1 has a sentence of its own');
  assert.equal(isDuplicate(c2), false, 'c2 has a sentence of its own');
});

test('cards with no objective do not collide on the empty text', () => {
  const bare = (id, prompt) => ({ id, kind: 'flashcard', objective: '', prompt, answer: 'a', citations: [] });
  const isDuplicate = publicationDuplicates([bare('a', 'Why one?'), bare('b', 'Why two?')]);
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

test('a repaired pure cloze card is not reported as a copy of another pure cloze card', () => {
  const draft = { cards: [c1, c2], editorial: {} };
  assert.deepEqual(repairContextIssues(c2, draft, { decks: [] }, []), []);
  const issues = repairContextIssues(cloze('c3', 'First {{b1}} stem', { objective: 'Goal c3' }), draft, { decks: [] }, []);
  assert.deepEqual(issues, ['问题与已通过或已发布的题目重复，请改成不同问题'], 'the same sentence is still reported');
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
