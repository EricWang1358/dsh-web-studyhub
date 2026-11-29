import test from 'node:test';
import assert from 'node:assert/strict';
import { wrongDetail } from '../lib/wrong-detail.js';
import { createOperations } from '../lib/contexts/study/operations.js';
import { rubricInput } from '../lib/rubric-grading.js';

function makeStudyOps(state) {
  const ports = {
    state: {
      view: async () => state,
      read: async () => state,
      update: async (fn) => fn(state),
    },
    work: { translateInflight: new Map() },
  };
  return createOperations(ports);
}

test('wrongDetail scopes run entries by deckId in multi-deck runs, keeps legacy fallback, and shows cloze.text in prompt', () => {
  const cardA = {
    id: 'q1',
    kind: 'quiz',
    topic: 'OS',
    prompt: 'Deck A question: What is a mutex?',
    options: [
      { id: 'a', text: 'Mutual exclusion lock', correct: true },
      { id: 'b', text: 'CPU cache line', correct: false, explanation: 'Deck A distractor rationale' },
    ],
    explanation: 'Deck A explanation',
  };
  const cardB = {
    id: 'q1',
    kind: 'quiz',
    topic: 'Net',
    prompt: 'Deck B question: What is TCP?',
    options: [
      { id: 'a', text: 'Transport protocol', correct: true },
      { id: 'b', text: 'Network layer router', correct: false, explanation: 'Deck B distractor rationale' },
    ],
    explanation: 'Deck B explanation',
  };
  const multiDeckState = {
    decks: [
      { id: 'deckA', title: 'OS', cards: [cardA] },
      { id: 'deckB', title: 'Net', cards: [cardB] },
    ],
    attempts: [
      { id: 'att-a', runId: 'run-mix', deckId: 'deckA', quiz_id: 'q1', grade: 1, timestamp: '2026-11-20T00:00:00Z' },
      { id: 'att-b', runId: 'run-mix', deckId: 'deckB', quiz_id: 'q1', grade: 1, timestamp: '2026-11-20T00:01:00Z' },
    ],
    runs: [{
      id: 'run-mix',
      deckId: null,
      entries: [
        { deckId: 'deckA', card: cardA, feedback: { selected: ['b'], correct: false, grade: 1 } },
        { deckId: 'deckB', card: cardB, feedback: { selected: ['b'], correct: false, grade: 1 } },
      ],
    }],
  };

  const detailA = wrongDetail(multiDeckState, { deckId: 'deckA', cardId: 'q1' });
  assert.equal(detailA.deckId, 'deckA');
  assert.equal(detailA.prompt, 'Deck A question: What is a mutex?');
  assert.equal(detailA.yourAnswer, 'CPU cache line');
  assert.equal(detailA.correctAnswer, 'Mutual exclusion lock');
  assert.equal(detailA.explanation, 'Deck A explanation');
  assert.deepEqual(detailA.distractorExplanations, [
    { id: 'b', text: 'CPU cache line', explanation: 'Deck A distractor rationale' },
  ]);

  // Legacy run/entry without deckId still resolves entry cleanly.
  const legacyState = {
    decks: [{ id: 'legacy-deck', cards: [cardA] }],
    attempts: [{ id: 'att-leg', runId: 'run-leg', deckId: 'legacy-deck', quiz_id: 'q1', grade: 1, timestamp: '2026-11-20T00:00:00Z' }],
    runs: [{ id: 'run-leg', entries: [{ card: cardA, feedback: { selected: ['b'], correct: false, grade: 1 } }] }],
  };
  const legacyDetail = wrongDetail(legacyState, { deckId: 'legacy-deck', cardId: 'q1' });
  assert.equal(legacyDetail.yourAnswer, 'CPU cache line');

  // Cloze card updated with new cloze.text exposes cloze.text as prompt.
  const clozeCard = {
    id: 'c-cloze',
    kind: 'cloze',
    topic: 'DB',
    prompt: 'Old pre-edit prompt',
    answer: 'Old pre-edit answer',
    cloze: { text: 'Updated {{b1}} prompt text.', answers: [{ id: 'b1', text: 'MVCC' }] },
  };
  const clozeState = {
    decks: [{ id: 'deckA', cards: [clozeCard] }],
    attempts: [{ id: 'att-c', runId: 'run-c', deckId: 'deckA', quiz_id: 'c-cloze', grade: 1, timestamp: '2026-11-20T00:00:00Z' }],
    runs: [{
      id: 'run-c',
      deckId: 'deckA',
      entries: [{ deckId: 'deckA', card: clozeCard, feedback: { answers: { b1: '2PL' }, details: [], correct: false, grade: 1 } }],
    }],
  };
  const clozeDetail = wrongDetail(clozeState, { deckId: 'deckA', cardId: 'c-cloze' });
  assert.equal(clozeDetail.prompt, 'Updated {{b1}} prompt text.');
  assert.equal(clozeDetail.correctAnswer, 'MVCC');
});

test('review.similar respects active run entry and explicit deckId in multi-deck runs', async () => {
  const cardA1 = { id: 'q1', kind: 'flashcard', topic: 'Mutex', prompt: 'Mutex lock exclusion basics', answer: 'A1' };
  const cardA2 = { id: 'q2', kind: 'flashcard', topic: 'Mutex', prompt: 'Mutex lock contention fix', answer: 'A2' };
  const cardB1 = { id: 'q1', kind: 'flashcard', topic: 'Routing', prompt: 'Routing packet forwarding basics', answer: 'B1' };
  const cardB2 = { id: 'q2', kind: 'flashcard', topic: 'Routing', prompt: 'Routing table longest prefix', answer: 'B2' };

  const state = {
    decks: [
      { id: 'deckA', title: 'OS', course: 'CourseA', cards: [cardA1, cardA2] },
      { id: 'deckB', title: 'Net', course: 'CourseB', cards: [cardB1, cardB2] },
    ],
    attempts: [],
    runs: [{
      id: 'run-sim',
      mode: 'path',
      deckId: null,
      index: 1,
      entries: [
        { deckId: 'deckA', card: structuredClone(cardA1), feedback: { correct: false, grade: 1 } },
        { deckId: 'deckB', card: structuredClone(cardB1), feedback: { correct: false, grade: 1 } },
      ],
    }],
  };

  const { handlers } = makeStudyOps(state);

  // Omitted deckId (SimilarTry.jsx caller) resolves the active entry at run.index (deckB/q1).
  const resActive = await handlers['review.similar']({ runId: 'run-sim', cardId: 'q1' });
  assert.equal(resActive.item?.deckId, 'deckB');
  assert.equal(resActive.item?.cardId, 'q2');

  // Explicit deckId: 'deckB' returns deckB recommendations.
  const resB = await handlers['review.similar']({ runId: 'run-sim', deckId: 'deckB', cardId: 'q1' });
  assert.equal(resB.item?.deckId, 'deckB');
  assert.equal(resB.item?.cardId, 'q2');

  // Explicit deckId: 'deckA' returns deckA recommendations even when run.index = 1.
  const resA = await handlers['review.similar']({ runId: 'run-sim', deckId: 'deckA', cardId: 'q1' });
  assert.equal(resA.item?.deckId, 'deckA');
  assert.equal(resA.item?.cardId, 'q2');
});

test('rubric grading selects the current entry or an original from the named deck when card IDs repeat', () => {
  const card = { id: 'q1', kind: 'open', prompt: 'Explain a mutex.', answer: 'It limits concurrent access.' };
  const run = { id: 'mixed', deckId: 'deckA', index: 0, entries: [
    { deckId: 'deckB', card },
    { card, feedback: { rubric: {} } },
    { card, retry: true },
    { card },
    { card, feedback: { rubric: {} } },
    { card, retry: true },
  ] };
  const state = { decks: [{ id: 'deckA', cards: [card] }], sources: [], runs: [run] };
  const gradeIndex = () => rubricInput(state, { deckId: 'deckA', cardId: 'q1' }, { runId: run.id, allowDerive: true }).entryIndex;
  assert.equal(gradeIndex(), 3, 'the ungraded original receives the grade');
  run.entries[3].feedback = { rubric: {} };
  assert.equal(gradeIndex(), 4, 'when all originals are graded, select the last original');
  run.index = 2;
  assert.equal(gradeIndex(), 2, 'an active retry receives its own grade');
});

test('review.answer in case-study exam scopes target entry by deckId and entryIndex', () => {
  const cardA = { id: 'q1', kind: 'open', topic: 'CaseA', prompt: 'Case A prompt', answer: 'Ref A' };
  const cardB = { id: 'q1', kind: 'open', topic: 'CaseB', prompt: 'Case B prompt', answer: 'Ref B' };
  const state = {
    decks: [
      { id: 'deckA', cards: [cardA] },
      { id: 'deckB', cards: [cardB] },
    ],
    sources: [],
    teaching: [],
    attempts: [],
    runs: [{
      id: 'run-case',
      mode: 'exam',
      examKinds: 'case',
      deckId: null,
      index: 0,
      entries: [
        { deckId: 'deckA', card: structuredClone(cardA), response: null },
        { deckId: 'deckB', card: structuredClone(cardB), response: null },
      ],
    }],
  };
  const { mutations } = makeStudyOps(state);

  mutations['review.answer'](state, {
    runId: 'run-case',
    deckId: 'deckB',
    cardId: 'q1',
    response: 'Answer for deckB via deckId',
  });
  assert.equal(state.runs[0].entries[0].response, null);
  assert.equal(state.runs[0].entries[1].response, 'Answer for deckB via deckId');

  mutations['review.answer'](state, {
    runId: 'run-case',
    entryIndex: 1,
    cardId: 'q1',
    response: 'Answer for deckB via entryIndex',
  });
  assert.equal(state.runs[0].entries[0].response, null);
  assert.equal(state.runs[0].entries[1].response, 'Answer for deckB via entryIndex');

  assert.throws(
    () => mutations['review.answer'](state, {
      runId: 'run-case',
      entryIndex: 0,
      deckId: 'deckB',
      cardId: 'q1',
      response: 'Mismatched index and deckId',
    }),
    /Question changed/,
  );
  assert.equal(state.runs[0].entries[0].response, null);
});

test('review.draft.save scopes by deckId on fallback and index lookup without clobbering colliding cardId', () => {
  const cardA = { id: 'q1', kind: 'open', topic: 'A', prompt: 'Prompt A', answer: 'Ans A' };
  const cardB = { id: 'q1', kind: 'open', topic: 'B', prompt: 'Prompt B', answer: 'Ans B' };
  const state = {
    decks: [
      { id: 'deckA', cards: [cardA] },
      { id: 'deckB', cards: [cardB] },
    ],
    sources: [],
    teaching: [],
    attempts: [],
    runs: [{
      id: 'run-draft',
      mode: 'path',
      deckId: null,
      index: 0,
      entries: [
        { deckId: 'deckA', card: structuredClone(cardA), startedAt: Date.now() },
        { deckId: 'deckB', card: structuredClone(cardB), startedAt: Date.now() },
      ],
    }],
  };
  const { mutations } = makeStudyOps(state);

  // Saving for deckB while run.index = 0 (deckA/q1) must target deckB/q1 and leave deckA/q1 untouched.
  const res = mutations['review.draft.save'](state, {
    runId: 'run-draft',
    deckId: 'deckB',
    cardId: 'q1',
    draft: { text: 'Draft for deckB' },
  });
  assert.equal(res.ok, true);
  assert.equal(state.runs[0].entries[0].draft, undefined);
  assert.equal(state.runs[0].entries[1].draft?.text, 'Draft for deckB');

  // Mismatched index + deckId must return stale("question") and leave deckA/q1 untouched.
  assert.throws(
    () => mutations['review.draft.save'](state, {
      runId: 'run-draft',
      index: 0,
      deckId: 'deckB',
      cardId: 'q1',
      draft: { text: 'Should not overwrite deckA' },
    }),
    (err) => err?.noWrite?.stale === 'question',
  );
  assert.equal(state.runs[0].entries[0].draft, undefined);

  // Unknown deckId with colliding cardId must not fall back to deckA/q1.
  assert.throws(
    () => mutations['review.draft.save'](state, {
      runId: 'run-draft',
      deckId: 'deckC',
      cardId: 'q1',
      draft: { text: 'Should not fall back' },
    }),
    /Question entry not found in run/,
  );
  assert.equal(state.runs[0].entries[0].draft, undefined);
});

test('review.grade.adjust scopes rubric and clozeEquivalent attempt lookup by deckId and validates namedEntry deckId', () => {
  const sharedTs = '2026-11-20T10:00:00.000Z';
  const rubricCardA = { id: 'q1', kind: 'open', topic: 'A', prompt: 'Open A', answer: 'Ans A' };
  const rubricCardB = { id: 'q1', kind: 'open', topic: 'B', prompt: 'Open B', answer: 'Ans B' };
  const reviewAfterA = { due_at: '2026-11-21T10:00:00.000Z', interval_days: 1, repetitions: 1, stability: 1, difficulty: 5, last_grade: 1 };
  const reviewAfterB = { due_at: '2026-11-21T10:00:00.000Z', interval_days: 1, repetitions: 1, stability: 1, difficulty: 5, last_grade: 1 };
  rubricCardA.review = structuredClone(reviewAfterA);
  rubricCardB.review = structuredClone(reviewAfterB);

  const rubricState = {
    settings: {},
    decks: [
      { id: 'deckA', cards: [rubricCardA] },
      { id: 'deckB', cards: [rubricCardB] },
    ],
    sources: [],
    teaching: [],
    attempts: [
      {
        id: 'att-a',
        runId: 'run-rubric',
        deckId: 'deckA',
        quiz_id: 'q1',
        assessment: 'rubric',
        grade: 1,
        timestamp: sharedTs,
        after: structuredClone(reviewAfterA),
      },
      {
        id: 'att-b',
        runId: 'run-rubric',
        deckId: 'deckB',
        quiz_id: 'q1',
        assessment: 'rubric',
        grade: 1,
        timestamp: sharedTs,
        after: structuredClone(reviewAfterB),
      },
    ],
    runs: [{
      id: 'run-rubric',
      mode: 'path',
      deckId: null,
      index: 0,
      entries: [
        {
          deckId: 'deckA',
          card: structuredClone(rubricCardA),
          reviewBefore: null,
          feedback: { grade: 1, correct: false, gradedAt: sharedTs, rubric: { total: 1, max: 6, criteria: [] } },
        },
        {
          deckId: 'deckB',
          card: structuredClone(rubricCardB),
          reviewBefore: null,
          feedback: { grade: 1, correct: false, gradedAt: sharedTs, rubric: { total: 1, max: 6, criteria: [] } },
        },
      ],
    }],
  };

  const { mutations: rubricMutations } = makeStudyOps(rubricState);

  // namedEntry must reject mismatched explicit deckId.
  assert.throws(
    () => rubricMutations['review.grade.adjust'](rubricState, {
      runId: 'run-rubric',
      entryIndex: 0,
      deckId: 'deckB',
      cardId: 'q1',
      grade: 4,
    }),
    /Question changed/,
  );

  // Adjusting deckA/q1 (entryIndex 0) must update att-a ONLY, even though att-b shares quiz_id and gradedAt.
  rubricMutations['review.grade.adjust'](rubricState, {
    runId: 'run-rubric',
    entryIndex: 0,
    deckId: 'deckA',
    cardId: 'q1',
    grade: 4,
  });
  assert.equal(rubricState.attempts[0].grade, 4);
  assert.equal(rubricState.attempts[1].grade, 1, 'deckB attempt sharing gradedAt must remain untouched');

  // Cloze equivalence adjustment when lastAttemptId is absent falls back via entryIndex + deckId.
  const clozeCardA = {
    id: 'c1',
    kind: 'cloze',
    topic: 'A',
    prompt: 'Cloze A',
    cloze: { text: 'A {{b1}}', answers: [{ id: 'b1', value: 'alpha' }] },
    review: structuredClone(reviewAfterA),
  };
  const clozeCardB = {
    id: 'c1',
    kind: 'cloze',
    topic: 'B',
    prompt: 'Cloze B',
    cloze: { text: 'B {{b1}}', answers: [{ id: 'b1', value: 'beta' }] },
    review: structuredClone(reviewAfterB),
  };
  const clozeState = {
    settings: {},
    decks: [
      { id: 'deckA', cards: [clozeCardA] },
      { id: 'deckB', cards: [clozeCardB] },
    ],
    sources: [],
    teaching: [],
    attempts: [
      {
        id: 'att-ca',
        runId: 'run-cloze',
        entryIndex: 0,
        deckId: 'deckA',
        quiz_id: 'c1',
        assessment: 'graded',
        grade: 1,
        timestamp: sharedTs,
        after: structuredClone(reviewAfterA),
      },
      {
        id: 'att-cb',
        runId: 'run-cloze',
        entryIndex: 0,
        deckId: 'deckB',
        quiz_id: 'c1',
        assessment: 'graded',
        grade: 1,
        timestamp: sharedTs,
        after: structuredClone(reviewAfterB),
      },
    ],
    runs: [{
      id: 'run-cloze',
      mode: 'path',
      deckId: null,
      index: 0,
      entries: [
        {
          deckId: 'deckA',
          card: structuredClone(clozeCardA),
          reviewBefore: null,
          feedback: { grade: 1, correct: false, answers: { b1: 'one' }, details: [{ id: 'b1', correct: false }] },
        },
        {
          deckId: 'deckB',
          card: structuredClone(clozeCardB),
          reviewBefore: null,
          feedback: { grade: 1, correct: false, answers: { b1: 'two' }, details: [{ id: 'b1', correct: false }] },
        },
      ],
    }],
  };

  const { mutations: clozeMutations } = makeStudyOps(clozeState);
  clozeMutations['review.grade.adjust'](clozeState, {
    runId: 'run-cloze',
    entryIndex: 0,
    deckId: 'deckA',
    cardId: 'c1',
    clozeEquivalent: true,
  });
  assert.equal(clozeState.attempts[0].grade, 4);
  assert.equal(clozeState.attempts[1].grade, 1, 'deckB cloze attempt must remain untouched');
});
