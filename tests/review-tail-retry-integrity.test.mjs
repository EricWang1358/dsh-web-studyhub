import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { applyCardContent } from '../lib/card-content.js';
import { commitRubricGrade } from '../lib/rubric-grading.js';

const QUOTE = 'Tail retries reinforce recall without adding a second spaced-repetition interval.';

function makeQuizCard(id, prompt = `Quiz ${id}?`) {
  return {
    id,
    kind: 'quiz',
    topic: 'Integrity',
    objective: `Objective ${id}`,
    prompt,
    answer: '4',
    hint: 'Add two and two.',
    explanation: '2 + 2 = 4.',
    misconception: 'Off by one.',
    citations: [{ sourceId: 's1', quote: QUOTE }],
    options: [
      { id: 'a', text: '4', correct: true, explanation: 'Correct' },
      { id: 'b', text: '5', correct: false, explanation: 'Too high' },
      { id: 'c', text: '3', correct: false, explanation: 'Too low' },
    ],
  };
}

function makeClozeCard(id) {
  return {
    id,
    kind: 'cloze',
    topic: 'Integrity',
    objective: `Cloze ${id}`,
    prompt: 'FSRS tracks {{b1}} and difficulty.',
    answer: 'stability',
    hint: 'Starts with s.',
    explanation: 'Stability governs interval growth.',
    misconception: 'Ease factor.',
    cloze: {
      text: 'FSRS tracks {{b1}} and difficulty.',
      answers: [{ id: 'b1', value: 'stability' }],
    },
    citations: [{ sourceId: 's1', quote: QUOTE }],
  };
}

function makeOpenCard(id, prompt = `Explain ${id}.`) {
  return {
    id,
    kind: 'open',
    topic: 'Integrity',
    objective: `Open ${id}`,
    prompt,
    answer: 'Explain stability and retrievability.',
    hint: 'Mention both terms.',
    explanation: 'Both govern scheduling.',
    misconception: 'Fixed intervals.',
    marks: 4,
    rubric: '1. Stability (2); 2. Retrievability (2).',
    rubricCriteria: [
      { id: 'c1', label: 'Stability', marks: 2, descriptor: 'Explains stability.' },
      { id: 'c2', label: 'Retrievability', marks: 2, descriptor: 'Explains retrievability.' },
    ],
    citations: [{ sourceId: 's1', quote: QUOTE }],
  };
}

function rubricMiss(cardId, total = 0, max = 4) {
  return {
    questions: [{
      cardId,
      total,
      max,
      ratio: total / max,
      band: total >= max ? 'full' : total > 0 ? 'partial' : 'miss',
      unanswered: false,
      criteria: [
        { id: 'c1', score: Math.min(2, total), max: 2, feedback: 'c1' },
        { id: 'c2', score: Math.max(0, total - 2), max: 2, feedback: 'c2' },
      ],
      unanchored: [],
      assumptions: [],
      summary: 'Needs work.',
    }],
  };
}

async function createFixture(t, decks) {
  const root = await mkdtemp(join(tmpdir(), 'study-tail-retry-'));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose?.();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await service.store.update((state) => {
    state.sources.push({ id: 's1', title: 'Integrity Notes', text: QUOTE });
    for (const deck of decks) {
      state.decks.push({
        course: 'Memory',
        ...deck,
        cards: deck.cards.map((c) => structuredClone(c)),
      });
    }
  });
  return service;
}

const getRun = async (service, runId) => (await service.store.read()).runs.find((r) => r.id === runId);
const getCard = async (service, deckId, cardId) =>
  (await service.store.read()).decks.find((d) => d.id === deckId)?.cards.find((c) => c.id === cardId);

test('card.slay cleans active runs and unclosed summary-screen runs without leaving correctionPending or unanswered traps', async (t) => {
  const service = await createFixture(t, [
    { id: 'd1', title: 'Deck 1', cards: [makeOpenCard('o1'), makeOpenCard('o2'), makeQuizCard('q1')] },
    { id: 'd2', title: 'Deck 2', cards: [makeQuizCard('q1', 'Deck 2 Q1?')] },
  ]);

  // A. Active runOpen: open-question miss with correctionPending -> card.slay removes card cleanly.
  const activeRun = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o1' }, { deckId: 'd1', cardId: 'q1' }],
    fresh: true,
  });
  await service.call('review.move', { runId: activeRun.id, index: 1 });
  await service.store.update((state) => commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'o1' },
    runId: activeRun.id,
    answer: 'Incomplete.',
    grading: rubricMiss('o1', 0, 4),
  }));
  assert.equal((await service.call('review.get', { runId: activeRun.id })).correctionsPending, 1);
  await service.call('card.slay', { deckId: 'd1', cardId: 'o1' });
  const activeAfterSlay = await getRun(service, activeRun.id);
  assert.equal(activeAfterSlay.entries.some((e) => e.card.id === 'o1'), false, 'slain card removed from open run');
  assert.equal((await service.call('review.get', { runId: activeRun.id })).correctionsPending, undefined);

  // B. Unclosed summary screen (!closedAt && index >= entries.length) with correctionPending + stray unanswered retry.
  const summaryRun = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o2' }, { deckId: 'd1', cardId: 'q1' }],
    fresh: true,
  });
  await service.call('review.move', { runId: summaryRun.id, index: 1 });
  await service.call('review.answer', { runId: summaryRun.id, cardId: 'q1', selected: ['a'] });
  await service.store.update((state) => {
    const r = state.runs.find((item) => item.id === summaryRun.id);
    r.index = r.entries.length; // summary screen, unclosed
    commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'o2' },
      runId: summaryRun.id,
      answer: 'Incomplete.',
      grading: rubricMiss('o2', 0, 4),
    });
    // Also inject an unanswered retry entry to ensure slayCard purges unanswered entries on summary screen too.
    r.entries.push({
      deckId: 'd1',
      card: structuredClone(r.entries[0].card),
      startedAt: Date.now(),
      feedback: null,
      revealed: false,
      selected: null,
      retry: true,
    });
    r.index = r.entries.length;
  });
  assert.equal((await service.call('review.get', { runId: summaryRun.id })).correctionsPending, 1);

  await service.call('card.slay', { deckId: 'd1', cardId: 'o2' });

  const afterSummarySlay = await getRun(service, summaryRun.id);
  assert.equal(afterSummarySlay.entries.length, 2, 'answered history kept, unanswered retry entry stripped');
  assert.equal(afterSummarySlay.index, 2, 'stays on summary screen');
  assert.equal(afterSummarySlay.entries[0].feedback.correctionPending, false, 'correctionPending cleared on summary screen');
  assert.equal(Boolean(afterSummarySlay.entries[0].feedback.retryQueued), false, 'retryQueued cleared on summary screen');
  assert.equal((await service.call('review.get', { runId: summaryRun.id })).correctionsPending, undefined);

  // Stepping back from summary screen encounters no unanswered or correctionPending slain-card trap.
  const back1 = await service.call('review.move', { runId: summaryRun.id, direction: -1 });
  assert.equal(back1.card.id, 'q1');
  const back2 = await service.call('review.move', { runId: summaryRun.id, direction: -1 });
  assert.equal(back2.card.id, 'o2');
  assert.equal(back2.feedback.correctionPending, false);
  await assert.rejects(
    service.call('review.correction.ack', { runId: summaryRun.id, deckId: 'd1', cardId: 'o2', entryIndex: 0 }),
    /没有待看的订正/,
  );

  // C. Multi-deck slay guard: card.slay with runId + mismatched deckId refuses when cardId collides across decks.
  const multiSlayRun = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'q1' }, { deckId: 'd2', cardId: 'q1' }],
    fresh: true,
  });
  const activeDeckId = (await getRun(service, multiSlayRun.id)).entries[0].deckId;
  const mismatchedDeckId = activeDeckId === 'd1' ? 'd2' : 'd1';
  await assert.rejects(
    service.call('card.slay', { runId: multiSlayRun.id, deckId: mismatchedDeckId, cardId: 'q1' }),
    /当前题目已变化/,
  );
});

test('review.correction.ack never resurrects slain or deleted cards into tail retries (even with cross-deck cardId collision)', async (t) => {
  const service = await createFixture(t, [
    { id: 'd1', title: 'Deck 1', cards: [makeOpenCard('o-slain'), makeOpenCard('o-del'), makeQuizCard('q1')] },
    // Sibling deck holds the exact same cardId 'o-del' to verify liveCardOf never falls back across decks.
    { id: 'd2', title: 'Deck 2', cards: [makeOpenCard('o-del', 'Deck 2 o-del')] },
  ]);

  // 1. Slain card with legacy/stale correctionPending:true in an unclosed run.
  const slayRun = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-slain' }, { deckId: 'd1', cardId: 'q1' }],
    fresh: true,
  });
  await service.call('review.move', { runId: slayRun.id, index: 1 });
  await service.call('review.answer', { runId: slayRun.id, cardId: 'q1', selected: ['a'] });
  await service.store.update((state) => {
    const r = state.runs.find((item) => item.id === slayRun.id);
    r.index = r.entries.length;
    commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'o-slain' },
      runId: slayRun.id,
      answer: 'Miss',
      grading: rubricMiss('o-slain', 0, 4),
    });
  });
  await service.call('card.slay', { deckId: 'd1', cardId: 'o-slain' });
  // Simulate a pre-fix saved state where correctionPending remained true after slay.
  await service.store.update((state) => {
    state.runs.find((item) => item.id === slayRun.id).entries[0].feedback.correctionPending = true;
  });

  await service.call('review.correction.ack', {
    runId: slayRun.id,
    deckId: 'd1',
    cardId: 'o-slain',
    entryIndex: 0,
  });
  const afterSlayAck = await getRun(service, slayRun.id);
  assert.equal(afterSlayAck.entries.length, 2, 'slain card must NOT be resurrected into run.entries');
  assert.equal(afterSlayAck.entries.some((e) => e.retry && e.card.id === 'o-slain'), false);
  assert.equal(afterSlayAck.entries[0].feedback.correctionPending, false);
  assert.equal(afterSlayAck.entries[0].feedback.retryQueued, false);

  // 2. Deleted card (removed from d1 while d2 still has a card with the same id 'o-del').
  const delRun = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-del' }, { deckId: 'd1', cardId: 'q1' }],
    fresh: true,
  });
  await service.call('review.move', { runId: delRun.id, index: 1 });
  await service.store.update((state) => {
    commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'o-del' },
      runId: delRun.id,
      answer: 'Miss',
      grading: rubricMiss('o-del', 0, 4),
    });
    const d1 = state.decks.find((d) => d.id === 'd1');
    d1.cards = d1.cards.filter((c) => c.id !== 'o-del');
  });

  await service.call('review.correction.ack', {
    runId: delRun.id,
    deckId: 'd1',
    cardId: 'o-del',
    entryIndex: 0,
  });
  const afterDelAck = await getRun(service, delRun.id);
  assert.equal(afterDelAck.entries.length, 2, 'deleted card must NOT be resurrected via ?? entry.card or sibling deck fallback');
  assert.equal(afterDelAck.entries.some((e) => e.retry && e.card.id === 'o-del'), false);
  assert.equal(afterDelAck.entries[0].feedback.correctionPending, false);
  assert.equal(afterDelAck.entries[0].feedback.retryQueued, false);
});

test('review.grade.adjust rejects slain cards and deleted cards even when another deck shares the same cardId', async (t) => {
  const service = await createFixture(t, [
    { id: 'd1', title: 'Deck 1', cards: [makeOpenCard('o-adj-slay'), makeOpenCard('o-adj-del'), makeQuizCard('q1')] },
    { id: 'd2', title: 'Deck 2', cards: [makeOpenCard('o-adj-del', 'Sibling deck card')] },
  ]);

  // 1. Slain card in unclosed summary run must be rejected by review.grade.adjust.
  const rSlay = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-adj-slay' }, { deckId: 'd1', cardId: 'q1' }],
    fresh: true,
  });
  await service.store.update((state) => commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'o-adj-slay' },
    runId: rSlay.id,
    answer: 'Good answer',
    grading: rubricMiss('o-adj-slay', 4, 4),
  }));
  await service.call('review.move', { runId: rSlay.id, direction: 1 });
  await service.call('review.answer', { runId: rSlay.id, cardId: 'q1', selected: ['a'] });
  await service.call('review.move', { runId: rSlay.id, direction: 1 }); // summary screen
  await service.call('card.slay', { deckId: 'd1', cardId: 'o-adj-slay' });

  const slayBefore = structuredClone((await service.store.read()).decks.find((d) => d.systemKind === 'slain').cards[0].review);
  await assert.rejects(
    service.call('review.grade.adjust', {
      runId: rSlay.id,
      deckId: 'd1',
      cardId: 'o-adj-slay',
      entryIndex: 0,
      grade: 1,
    }),
    /这道题已不在题组里/,
  );
  const slayAfter = (await service.store.read()).decks.find((d) => d.systemKind === 'slain').cards[0].review;
  assert.deepEqual(slayAfter, slayBefore, 'slain card review must remain untouched');
  assert.equal((await getRun(service, rSlay.id)).entries.some((e) => e.retry), false, 'no retry queued for slain card');

  // 2. Deleted card from d1 while d2 holds same cardId 'o-adj-del' must be rejected and never touch d2.
  const rDel = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-adj-del' }, { deckId: 'd1', cardId: 'q1' }],
    fresh: true,
  });
  await service.store.update((state) => {
    commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'o-adj-del' },
      runId: rDel.id,
      answer: 'Good answer',
      grading: rubricMiss('o-adj-del', 4, 4),
    });
    const d1 = state.decks.find((d) => d.id === 'd1');
    d1.cards = d1.cards.filter((c) => c.id !== 'o-adj-del');
  });
  await assert.rejects(
    service.call('review.grade.adjust', {
      runId: rDel.id,
      deckId: 'd1',
      cardId: 'o-adj-del',
      entryIndex: 0,
      grade: 1,
    }),
    /这道题已不在题组里/,
  );
  assert.equal(Object.hasOwn(await getCard(service, 'd2', 'o-adj-del'), 'review'), false, 'sibling deck card untouched');
});

test('non-substantive card.update preserves pinned keepSnapshot entries & on-screen retries, and substantive reset clears stale keepSnapshot', async (t) => {
  const service = await createFixture(t, [
    { id: 'd1', title: 'Deck 1', cards: [makeQuizCard('q1', 'Original Q1?'), makeQuizCard('q2', 'Q2?'), makeClozeCard('cl1')] },
  ]);

  // 1. Coach keepAnswered wording rewrite while learner is viewing on-screen retry -> subsequent hint-only card.update preserves retry & primary feedback.
  const run = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'q1' }, { deckId: 'd1', cardId: 'q2' }],
    fresh: true,
  });
  await service.call('review.answer', { runId: run.id, cardId: 'q1', selected: ['b'] });
  await service.call('review.move', { runId: run.id, direction: 1 });
  await service.call('review.answer', { runId: run.id, cardId: 'q2', selected: ['a'] });
  await service.call('review.move', { runId: run.id, direction: 1 }); // index 2 (on-screen retry)
  assert.equal((await getRun(service, run.id)).index, 2);

  await service.store.update((state) => {
    applyCardContent(state, { deckId: 'd1', cardId: 'q1' }, { prompt: 'Coach clarified Q1?' }, 'coach wording', { keepAnswered: true });
  });
  assert.equal((await getRun(service, run.id)).entries[2].keepSnapshot, true, 'on-screen retry pinned during coach rewrite');

  const hintRes = await service.call('card.update', {
    deckId: 'd1',
    cardId: 'q1',
    patch: { hint: 'Clarified hint only.' },
    reason: 'hint only',
  });
  assert.equal(hintRes.scheduleReset, false);
  const afterHint = await getRun(service, run.id);
  assert.equal(afterHint.entries.length, 3, 'hint-only update keeps on-screen retry');
  assert.equal(afterHint.index, 2, 'cursor stays on on-screen retry');
  assert.equal(afterHint.entries[0].feedback.correct, false, 'primary feedback stays intact');
  assert.equal(afterHint.entries[2].retry, true);
  assert.equal(afterHint.entries[2].card.prompt, 'Original Q1?', 'pinned on-screen snapshot prompt stays unchanged on hint-only edit');

  // 2. Changed-answerKey coach rewrite pins answered primary (keepSnapshot: true); later hint-only card.update must NOT wipe its feedback.
  await service.store.update((state) => {
    const c = state.decks.find((d) => d.id === 'd1').cards.find((x) => x.id === 'q1');
    const flipped = c.options.map((o) => ({ ...o, correct: o.id === 'b' }));
    applyCardContent(state, { deckId: 'd1', cardId: 'q1' }, { options: flipped }, 'coach key flip', { keepAnswered: true });
  });
  assert.equal((await getRun(service, run.id)).entries[0].keepSnapshot, true);
  await service.call('card.update', {
    deckId: 'd1',
    cardId: 'q1',
    patch: { hint: 'Another non-substantive hint.' },
    reason: 'hint after key flip',
  });
  assert.equal((await getRun(service, run.id)).entries[0].feedback.correct, false, 'hint-only update must never wipe pinned answered snapshot');

  // 3. Substantive card.update on a keepSnapshot:true cloze entry clears keepSnapshot so saveAccept aligns entry.card.
  const clozeRun = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'cl1' }, { deckId: 'd1', cardId: 'q2' }],
    fresh: true,
  });
  await service.store.update((state) => {
    state.runs.find((item) => item.id === clozeRun.id).entries[0].keepSnapshot = true;
  });
  await service.call('card.update', {
    deckId: 'd1',
    cardId: 'cl1',
    patch: { cloze: { text: 'FSRS-6 models {{b1}} and difficulty.', answers: [{ id: 'b1', value: 'stability' }] } },
    reason: 'substantive cloze edit',
  });
  assert.equal('keepSnapshot' in (await getRun(service, clozeRun.id)).entries[0], false, 'substantive reset clears stale keepSnapshot');

  await service.call('review.answer', { runId: clozeRun.id, cardId: 'cl1', answers: { b1: 'memory half-life' } });
  await service.call('review.grade.adjust', {
    runId: clozeRun.id,
    deckId: 'd1',
    cardId: 'cl1',
    entryIndex: 0,
    clozeEquivalent: true,
    saveAccept: true,
  });
  const clozeAfterAdjust = await getRun(service, clozeRun.id);
  assert.deepEqual(
    clozeAfterAdjust.entries[0].card.cloze.answers[0].accept,
    ['memory half-life'],
    'saveAccept aligns entry.card after stale keepSnapshot was cleared',
  );
});
