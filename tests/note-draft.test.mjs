import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { blogGenerationInput, blogGenerationSystem } from '../lib/blog-generation.js';

/* 写笔记 from a question: asking again for the same question opens the note that is already there instead of adding another with the same title; and the AI draft
   says what it is expected to use before it is started (usage.estimate, feature note). */

async function library(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'study-note-draft-'));
  const service = new StudyService(root, options);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update(state => {
    state.decks.push({ id: 'deck', title: 'Deck', cards: [
      { id: 'c1', prompt: 'What does a bridge decouple?', answer: 'Abstraction from implementation', topic: 'Bridge', explanation: 'It lets both vary independently.' },
      { id: 'c2', prompt: 'What does a memento hold?', answer: 'A snapshot', topic: 'Memento', explanation: 'It keeps state without exposing it.' }] });
  });
  return service;
}

test('写笔记 on a question that already has a draft opens that draft, and the note list does not grow', async t => {
  const service = await library(t);
  const first = await service.call('note.create', { title: '学习笔记 · 2026-10-08', cards: [{ deckId: 'deck', cardId: 'c1' }], reuse: true });
  assert.equal(first.reused, undefined, 'the first time it is new');
  const again = await service.call('note.create', { title: '学习笔记 · 2026-10-09', cards: [{ deckId: 'deck', cardId: 'c1' }], reuse: true });
  assert.equal(again.id, first.id);
  assert.equal(again.reused, true, 'and says so');
  assert.equal(again.title, '学习笔记 · 2026-10-08', 'the draft keeps its own title');
  assert.equal((await service.call('note.list')).notes.length, 1);
});

test('same-day same-course questions append into one draft; another course, another day, a published note and a call without `reuse` each make a new note', async t => {
  const service = await library(t);
  await service.store.update(state => {
    state.decks.push({ id: 'other-course', title: 'OS', course: 'Operating Systems', cards: [
      { id: 'c3', prompt: 'What is a page fault?', answer: 'Trap on missing PTE', topic: 'VM' }] });
  });
  const one = await service.call('note.create', { title: 'A', cards: [{ deckId: 'deck', cardId: 'c1' }], reuse: true });
  const other = await service.call('note.create', { title: 'B', cards: [{ deckId: 'deck', cardId: 'c2' }], reuse: true });
  assert.equal(other.id, one.id, 'another question in the same course on the same day appends into today\'s draft');
  assert.deepEqual(other.cards.map(card => card.cardId), ['c1', 'c2']);
  const diffCourse = await service.call('note.create', { title: 'OS note', cards: [{ deckId: 'other-course', cardId: 'c3' }], reuse: true });
  assert.notEqual(diffCourse.id, one.id, 'another course gets its own daily draft');
  const both = await service.call('note.create', { title: 'C', cards: [{ deckId: 'deck', cardId: 'c1' }, { deckId: 'deck', cardId: 'c2' }] });
  const single = await service.call('note.create', { title: 'D', cards: [{ deckId: 'deck', cardId: 'c1' }], reuse: true });
  assert.equal(single.id, one.id, 're-clicking a card already in today\'s question draft reopens that draft');
  assert.notEqual(both.id, one.id);
  const plain = await service.call('note.create', { title: 'E', cards: [{ deckId: 'deck', cardId: 'c1' }] });
  assert.notEqual(plain.id, one.id, 'picking questions by hand (挑题成文) always makes the note that was asked for');
  await service.call('note.home', { home: 'https://blog.csdn.net/example' });
  await service.call('note.link', { id: one.id, url: 'https://blog.csdn.net/example/article/details/1' });
  const after = await service.call('note.create', { title: 'F', cards: [{ deckId: 'deck', cardId: 'c1' }], reuse: true });
  assert.notEqual(after.id, one.id, 'a published note is finished and is never the one reused');
  assert.notEqual(after.id, plain.id, 'a hand-picked (public article) draft of the same card is not the question note either: a new one is made');
});

test('the AI draft has an estimate of its own, from the same prompt the draft sends, with no model call', async t => {
  let calls = 0;
  const service = await library(t, { complete: async () => { calls++; return '{}'; } });
  const note = await service.call('note.create', { title: 'Bridge and memento', cards: [{ deckId: 'deck', cardId: 'c1' }] });
  const estimate = await service.call('usage.estimate', { feature: 'note', id: note.id });
  assert.equal(calls, 0);
  assert.equal(estimate.feature, 'note');
  assert.deepEqual(estimate.calls, { low: 1, high: 1 }, 'one call');
  assert.ok(estimate.totalTokens.low > 0 && estimate.totalTokens.low <= estimate.totalTokens.high);
  assert.ok(estimate.inputTokens.low >= blogGenerationSystem.length / 6, 'the instructions are part of the input');
  assert.ok(estimate.outputTokens.high > estimate.outputTokens.low, 'the length of an article is a range');
  assert.deepEqual(estimate.stages.map(stage => stage.id), ['article']);
  const bigger = await service.call('note.create', { title: 'Both', cards: [{ deckId: 'deck', cardId: 'c1' }, { deckId: 'deck', cardId: 'c2' }] });
  const two = await service.call('usage.estimate', { feature: 'note', id: bigger.id });
  assert.ok(two.totalTokens.high > estimate.totalTokens.high, 'more questions, a longer article');
  await assert.rejects(service.call('usage.estimate', { feature: 'note', id: 'gone' }), /note/i);
});

test('#1825: blogGenerationInput scopes attempts by deckId, excludes invalid/unverified attempts, and reads updated cloze content', () => {
  const state = {
    decks: [
      {
        id: 'deck-a',
        title: 'Deck A',
        cards: [
          { id: 'q1', kind: 'flashcard', topic: 'Net', prompt: 'Deck A q1', answer: 'Answer A' },
        ],
      },
      {
        id: 'deck-b',
        title: 'Deck B',
        cards: [
          { id: 'q1', kind: 'flashcard', topic: 'OS', prompt: 'Deck B q1', answer: 'Answer B' },
          { id: 'q-fail-then-noise', kind: 'task', topic: 'OS', prompt: 'Implement mutex', answer: 'Use lock' },
          { id: 'q-self-only', kind: 'task', topic: 'OS', prompt: 'Implement semaphore', answer: 'Use counter' },
          { id: 'q-legacy', kind: 'flashcard', topic: 'OS', prompt: 'Legacy card', answer: 'Legacy answer' },
          {
            id: 'q-cloze',
            kind: 'cloze',
            topic: 'Memory',
            prompt: 'STALE_BLOG_PROMPT',
            answer: 'STALE_BLOG_ANSWER',
            explanation: 'Updated explanation',
            cloze: {
              text: 'Virtual memory maps {{b1}} to {{b2}}.',
              answers: [
                { id: 'b1', value: 'VPN', accept: ['virtual page number'] },
                { id: 'b2', value: 'PFN' },
              ],
            },
          },
          {
            id: 'q-cloze-fallback',
            kind: 'cloze',
            topic: 'Memory',
            prompt: 'Fallback cloze stem',
            answer: 'Fallback cloze value',
            cloze: { text: '', answers: [] },
          },
        ],
      },
    ],
    attempts: [
      // Deck A was directly practised; Deck B received only implicit prerequisite credit and an ambiguous legacy record.
      { id: 'a1', deckId: 'deck-a', quiz_id: 'q1', grade: 4, correct: true, timestamp: '2026-11-28T01:00:00Z' },
      { id: 'ambiguous', quiz_id: 'q1', grade: 4, correct: true, timestamp: '2026-11-28T01:00:01Z' },
      { id: 'implicit', deckId: 'deck-b', quiz_id: 'q1', grade: 4, correct: true, implicit: true, timestamp: '2026-11-28T01:00:02Z' },
      // Real failure on q-fail-then-noise, followed by voided, updatedAfterOpening, retry, and unverified self-report attempts
      { id: 'f1', deckId: 'deck-b', quiz_id: 'q-fail-then-noise', grade: 1, correct: false, timestamp: '2026-11-28T01:01:00Z' },
      { id: 'f2', deckId: 'deck-b', quiz_id: 'q-fail-then-noise', grade: 4, correct: true, voidedAt: '2026-11-28T01:02:00Z', timestamp: '2026-11-28T01:02:00Z' },
      { id: 'f3', deckId: 'deck-b', quiz_id: 'q-fail-then-noise', grade: 4, correct: true, updatedAfterOpening: true, timestamp: '2026-11-28T01:03:00Z' },
      { id: 'f4', deckId: 'deck-b', quiz_id: 'q-fail-then-noise', grade: 4, correct: true, retry: true, timestamp: '2026-11-28T01:04:00Z' },
      { id: 'f5', deckId: 'deck-b', quiz_id: 'q-fail-then-noise', grade: 4, correct: true, selfReported: true, unverified: true, assessment: 'self-report', timestamp: '2026-11-28T01:05:00Z' },
      // Only an unverified self-report on q-self-only
      { id: 's1', deckId: 'deck-b', quiz_id: 'q-self-only', grade: 4, correct: true, assessment: 'self-report', timestamp: '2026-11-28T01:06:00Z' },
      // Legacy attempt without deckId on q-legacy still matches
      { id: 'l1', quiz_id: 'q-legacy', grade: 4, correct: true, timestamp: '2026-11-28T01:07:00Z' },
    ],
  };

  const note = {
    cards: [
      { deckId: 'deck-b', cardId: 'q1' },
      { deckId: 'deck-b', cardId: 'q-fail-then-noise' },
      { deckId: 'deck-b', cardId: 'q-self-only' },
      { deckId: 'deck-b', cardId: 'q-legacy' },
      { deckId: 'deck-b', cardId: 'q-cloze' },
      { deckId: 'deck-b', cardId: 'q-cloze-fallback' },
    ],
  };

  const zh = blogGenerationInput(state, note, 'zh');
  assert.equal(zh[0].latestResult, '未练习', 'Deck B q1 has no direct practice with known ownership');
  assert.equal(blogGenerationInput(state, { cards: [{ deckId: 'deck-a', cardId: 'q1' }] }, 'zh')[0].latestResult, '已练习');
  assert.equal(zh[1].latestResult, '需要巩固', 'voided/updatedAfterOpening/retry/self-report must not mask prior failure');
  assert.equal(zh[2].latestResult, '未练习', 'unverified self-report alone must not mark card as practised');
  assert.equal(zh[3].latestResult, '已练习', 'legacy attempt without deckId still matches');
  assert.equal(zh[4].question, 'Virtual memory maps {{b1}} to {{b2}}.');
  assert.equal(zh[4].answer, 'VPN (virtual page number)；PFN');
  assert.ok(!zh[4].answer.includes('STALE_BLOG_ANSWER'));
  assert.equal(zh[5].question, 'Fallback cloze stem');
  assert.equal(zh[5].answer, 'Fallback cloze value');

  const en = blogGenerationInput(state, note, 'en');
  assert.equal(en[0].latestResult, 'Unpractised');
  assert.equal(en[1].latestResult, 'Needs reinforcement');
  assert.equal(en[2].latestResult, 'Unpractised');
  assert.equal(en[3].latestResult, 'Practised');
  assert.equal(en[4].question, 'Virtual memory maps {{b1}} to {{b2}}.');
  assert.equal(en[4].answer, 'VPN (virtual page number); PFN');
  assert.equal(en[5].question, 'Fallback cloze stem');
  assert.equal(en[5].answer, 'Fallback cloze value');
});
