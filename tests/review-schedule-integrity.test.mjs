import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { applyCardContent, onlyAddedClozeAccept } from '../lib/card-content.js';
import { commitRubricGrade } from '../lib/rubric-grading.js';

const QUOTE = 'FSRS-6 schedules spaced repetition intervals from stability and difficulty.';

const MASTERED_REVIEW = {
  reps: 5,
  repetitions: 5,
  stability: 40,
  difficulty: 5,
  interval_days: 40,
  lapses: 0,
  state: 'review',
  last_review: '2026-11-01T00:00:00.000Z',
  due_at: '2026-12-01T00:00:00.000Z',
};

function makeQuizCard(id, prompt, review) {
  return {
    id,
    kind: 'quiz',
    topic: 'Scheduling',
    objective: `Obj ${id}`,
    prompt,
    answer: '4',
    hint: 'Add the numbers.',
    explanation: 'Basic arithmetic.',
    misconception: 'Off by one.',
    citations: [{ sourceId: 's1', quote: QUOTE }],
    options: [
      { id: 'a', text: '4', correct: true, explanation: 'Correct' },
      { id: 'b', text: '5', correct: false, explanation: 'Too high' },
      { id: 'c', text: '3', correct: false, explanation: 'Too low' },
    ],
    ...(review ? { review: structuredClone(review) } : {}),
  };
}

function makeFlashCard(id, prompt, review) {
  return {
    id,
    kind: 'flashcard',
    topic: 'Scheduling',
    objective: `Flash ${id}`,
    prompt,
    answer: 'Stability determines interval.',
    hint: 'Recall FSRS-6.',
    explanation: 'Higher stability yields longer intervals.',
    misconception: 'Confusing difficulty with stability.',
    citations: [{ sourceId: 's1', quote: QUOTE }],
    ...(review ? { review: structuredClone(review) } : {}),
  };
}

function makeOpenCard(id, prompt, review) {
  return {
    id,
    kind: 'open',
    topic: 'Scheduling',
    objective: `Open ${id}`,
    prompt,
    answer: 'Explain stability and retrievability in FSRS-6.',
    hint: 'Mention stability.',
    explanation: 'Both stability and retrievability govern due dates.',
    misconception: 'Treating FSRS as fixed intervals.',
    marks: 4,
    rubric: '1. Stability (2 marks); 2. Retrievability (2 marks).',
    rubricCriteria: [
      { id: 'c1', label: 'Stability', marks: 2, descriptor: 'Explains stability.' },
      { id: 'c2', label: 'Retrievability', marks: 2, descriptor: 'Explains retrievability.' },
    ],
    citations: [{ sourceId: 's1', quote: QUOTE }],
    ...(review ? { review: structuredClone(review) } : {}),
  };
}

function makeClozeCard(id, review) {
  return {
    id,
    kind: 'cloze',
    topic: 'Scheduling',
    objective: `Cloze ${id}`,
    prompt: 'FSRS-6 stores {{b1}} and difficulty.',
    answer: 'stability',
    hint: 'S in FSRS.',
    explanation: 'Stability is the memory half-life proxy.',
    misconception: 'Ease factor.',
    cloze: {
      text: 'FSRS-6 stores {{b1}} and difficulty.',
      answers: [{ id: 'b1', value: 'stability' }],
    },
    citations: [{ sourceId: 's1', quote: QUOTE }],
    ...(review ? { review: structuredClone(review) } : {}),
  };
}

function makeTaskCard(id, review) {
  return {
    id,
    kind: 'task',
    topic: 'Scheduling',
    objective: `Task ${id}`,
    prompt: 'Implement FSRS-6 stability update in scheduler.js.',
    answer: 'Use FSRS-6 power-law forgetting curve.',
    hint: 'Track stability and difficulty.',
    explanation: 'Keep state updates atomic.',
    misconception: 'Mutating review on retry.',
    marks: 4,
    rubric: '1. Stability formula (2 marks); 2. Difficulty update (2 marks).',
    rubricCriteria: [
      { id: 'c1', label: 'Stability formula', marks: 2, descriptor: 'Computes next stability.' },
      { id: 'c2', label: 'Difficulty update', marks: 2, descriptor: 'Updates difficulty.' },
    ],
    citations: [{ sourceId: 's1', quote: QUOTE }],
    ...(review ? { review: structuredClone(review) } : {}),
  };
}

function rubricResult(cardId, total, max = 4) {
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
      summary: 'Graded.',
    }],
  };
}

async function createStudy(t, cards) {
  const root = await mkdtemp(join(tmpdir(), 'study-fsrs-integrity-'));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose?.();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await service.store.update((state) => {
    state.sources.push({ id: 's1', title: 'FSRS Notes', text: QUOTE });
    state.decks.push({
      id: 'd1',
      title: 'FSRS Integrity Deck',
      course: 'Memory',
      cards: cards.map((card) => structuredClone(card)),
    });
  });
  return service;
}

const getCard = async (service, cardId) =>
  (await service.store.read()).decks[0].cards.find((card) => card.id === cardId);

const getRun = async (service, runId) =>
  (await service.store.read()).runs.find((run) => run.id === runId);

test('Case A: editing card substance in an open round clears entry.reviewBefore and entry.revealedBefore so re-answering starts a fresh FSRS schedule', async (t) => {
  const service = await createStudy(t, [
    makeQuizCard('q1', 'Old 2+2=?', MASTERED_REVIEW),
    makeQuizCard('q2', 'Other question?'),
    makeFlashCard('f1', 'Old flashcard front?', MASTERED_REVIEW),
  ]);

  const run = await service.call('review.start', {
    mode: 'path',
    scope: [
      { deckId: 'd1', cardId: 'q1' },
      { deckId: 'd1', cardId: 'f1' },
      { deckId: 'd1', cardId: 'q2' },
    ],
    fresh: true,
  });

  // Answer q1 (advances mastered review from reps 5 -> 6), then move to f1, reveal & answer f1 so revealedBefore is true.
  const firstId = run.card.id;
  assert.ok(['q1', 'f1', 'q2'].includes(firstId));

  // Position explicitly on q1 and answer it.
  const storedBefore = await getRun(service, run.id);
  const q1Idx = storedBefore.entries.findIndex((e) => e.card.id === 'q1');
  const f1Idx = storedBefore.entries.findIndex((e) => e.card.id === 'f1');
  await service.call('review.move', { runId: run.id, index: q1Idx });
  await service.call('review.answer', { runId: run.id, cardId: 'q1', selected: ['a'] });
  assert.equal((await getCard(service, 'q1')).review.reps, 6);

  await service.call('review.move', { runId: run.id, index: f1Idx });
  await service.call('review.reveal', { runId: run.id, cardId: 'f1' });
  await service.call('review.answer', { runId: run.id, cardId: 'f1', grade: 4 });
  assert.equal((await getRun(service, run.id)).entries[f1Idx].revealedBefore, true);

  // Edit substance of both q1 and f1 while the round is still open (q2 is unanswered).
  await service.store.update((state) => {
    applyCardContent(state, { deckId: 'd1', cardId: 'q1' }, { prompt: 'Rewritten 3+3=?' }, 'rewrite');
    applyCardContent(state, { deckId: 'd1', cardId: 'f1' }, { prompt: 'Rewritten flashcard front?' }, 'rewrite');
  });

  const afterEditRun = await getRun(service, run.id);
  assert.equal('reviewBefore' in afterEditRun.entries[q1Idx], false, 'syncReviewEntry must delete stale entry.reviewBefore on quiz reset');
  assert.equal('revealedBefore' in afterEditRun.entries[q1Idx], false, 'syncReviewEntry must delete stale entry.revealedBefore on quiz reset');
  assert.equal('reviewBefore' in afterEditRun.entries[f1Idx], false, 'syncReviewEntry must delete stale entry.reviewBefore on flashcard reset');
  assert.equal('revealedBefore' in afterEditRun.entries[f1Idx], false, 'syncReviewEntry must delete stale entry.revealedBefore on flashcard reset');

  // Re-answer the rewritten q1 in the same open round: must schedule freshly (reps === 1), NOT jump back to reps === 6 / 97d.
  await service.call('review.move', { runId: run.id, index: q1Idx });
  await service.call('review.answer', { runId: run.id, cardId: 'q1', selected: ['a'] });
  const q1After = await getCard(service, 'q1');
  assert.equal(q1After.review.reps, 1, 'rewritten card starts fresh at reps === 1 instead of inheriting pre-edit reps === 6');
  assert.ok(q1After.review.interval_days < 30, `rewritten card interval (${q1After.review.interval_days}d) must not inherit pre-edit mastered interval`);
});

test('Case B: review.undo clears entry.reviewBefore so intervening FSRS progress is preserved across normal re-answer, tail-retry, and commitRubricGrade', async (t) => {
  const service = await createStudy(t, [
    makeQuizCard('q-normal', 'Normal undo quiz?'),
    makeQuizCard('q-retry', 'Tail retry undo quiz?'),
    makeOpenCard('o-rubric', 'Open undo rubric?'),
  ]);

  // B1: Normal quiz entry: answer -> undo -> intervening review advances live.review to MASTERED_REVIEW -> re-answer must schedule from MASTERED_REVIEW (reps === 6).
  const rNormal = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'q-normal' }],
    fresh: true,
  });
  await service.call('review.answer', { runId: rNormal.id, cardId: 'q-normal', selected: ['a'] });
  await service.call('review.undo', { runId: rNormal.id });
  assert.equal('reviewBefore' in (await getRun(service, rNormal.id)).entries[0], false, 'review.undo must delete entry.reviewBefore');

  // Simulate intervening review in another round advancing live.review to MASTERED_REVIEW.
  await service.store.update((state) => {
    state.decks[0].cards.find((c) => c.id === 'q-normal').review = structuredClone(MASTERED_REVIEW);
  });
  await service.call('review.answer', { runId: rNormal.id, cardId: 'q-normal', selected: ['a'] });
  const normalAfter = await getCard(service, 'q-normal');
  assert.equal(normalAfter.review.reps, 6, 're-answering undone normal entry must advance from intervening FSRS progress (reps 5 -> 6)');
  assert.ok(normalAfter.review.interval_days > 40, 'intervening mastered stability/interval preserved');

  // B2: Tail-retry entry: miss -> move to retry -> answer retry -> undo retry -> intervening review advances live.review to MASTERED_REVIEW -> re-answer retry must NOT mutate live.review.
  const rRetry = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'q-retry' }],
    fresh: true,
  });
  await service.call('review.answer', { runId: rRetry.id, cardId: 'q-retry', selected: ['b'] }); // miss -> queues tail retry
  await service.call('review.move', { runId: rRetry.id, direction: 1 });
  await service.call('review.answer', { runId: rRetry.id, cardId: 'q-retry', selected: ['a'] });
  assert.equal('reviewBefore' in (await getRun(service, rRetry.id)).entries[1], false, 'tail retry must not stamp entry.reviewBefore');
  await service.call('review.undo', { runId: rRetry.id });

  await service.store.update((state) => {
    state.decks[0].cards.find((c) => c.id === 'q-retry').review = structuredClone(MASTERED_REVIEW);
  });
  await service.call('review.answer', { runId: rRetry.id, cardId: 'q-retry', selected: ['a'] });
  const retryAfter = await getCard(service, 'q-retry');
  assert.deepEqual(retryAfter.review, MASTERED_REVIEW, 're-answering undone tail retry must never overwrite intervening live.review');

  // B3: commitRubricGrade path: grade open question -> undo -> intervening review advances live.review to MASTERED_REVIEW -> re-grade must schedule from MASTERED_REVIEW (reps === 6).
  const rRubric = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-rubric' }],
    fresh: true,
  });
  await service.store.update((state) => commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'o-rubric' },
    runId: rRubric.id,
    answer: 'First answer',
    grading: rubricResult('o-rubric', 4, 4),
  }));
  await service.call('review.undo', { runId: rRubric.id });
  assert.equal('reviewBefore' in (await getRun(service, rRubric.id)).entries[0], false, 'review.undo clears entry.reviewBefore for rubric entry');

  await service.store.update((state) => {
    state.decks[0].cards.find((c) => c.id === 'o-rubric').review = structuredClone(MASTERED_REVIEW);
  });
  await service.store.update((state) => commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'o-rubric' },
    runId: rRubric.id,
    answer: 'Second answer',
    grading: rubricResult('o-rubric', 4, 4),
  }));
  const rubricAfter = await getCard(service, 'o-rubric');
  assert.equal(rubricAfter.review.reps, 6, 'commitRubricGrade after undo must schedule from intervening live.review (reps 5 -> 6)');
  assert.ok(rubricAfter.review.interval_days > 40);
});

test('Case C: answering a staleSnapshot entry does not mutate live.review, stamp reviewBefore, or queue a tail retry', async (t) => {
  const service = await createStudy(t, [
    makeQuizCard('q-fresh-stale', 'Original fresh prompt?'),
    makeQuizCard('q-sched-stale', 'Original scheduled prompt?', MASTERED_REVIEW),
    makeOpenCard('o-stale-left', 'Original open prompt?', MASTERED_REVIEW),
    makeQuizCard('q-other', 'Other card?'),
  ]);

  // C1: Fresh card (live.review === undefined) edited in background while on screen (keepSnapshot: true), answered with miss (grade <= 1).
  const rFresh = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'q-fresh-stale' }],
    fresh: true,
  });
  await service.store.update((state) => {
    const run = state.runs.find((r) => r.id === rFresh.id);
    run.entries[0].keepSnapshot = true;
    state.decks[0].cards.find((c) => c.id === 'q-fresh-stale').prompt = 'Edited while on screen?';
  });
  await service.call('review.answer', { runId: rFresh.id, cardId: 'q-fresh-stale', selected: ['b'] });
  const freshCardAfter = await getCard(service, 'q-fresh-stale');
  const freshRunAfter = await getRun(service, rFresh.id);
  assert.equal(Object.hasOwn(freshCardAfter, 'review'), false, 'staleSnapshot on fresh card must not create live.review');
  assert.equal('reviewBefore' in freshRunAfter.entries[0], false, 'staleSnapshot must not stamp entry.reviewBefore');
  assert.equal(freshRunAfter.entries[0].feedback.updatedAfterOpening, true);
  assert.equal(freshRunAfter.entries.length, 1, 'staleSnapshot miss must not queue a spurious tail retry');

  // C2: Already-scheduled card edited in background while on screen, answered with miss (grade <= 1).
  const rSched = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'q-sched-stale' }],
    fresh: true,
  });
  await service.store.update((state) => {
    const run = state.runs.find((r) => r.id === rSched.id);
    run.entries[0].keepSnapshot = true;
    state.decks[0].cards.find((c) => c.id === 'q-sched-stale').prompt = 'Edited scheduled while on screen?';
  });
  await service.call('review.answer', { runId: rSched.id, cardId: 'q-sched-stale', selected: ['b'] });
  const schedCardAfter = await getCard(service, 'q-sched-stale');
  const schedRunAfter = await getRun(service, rSched.id);
  assert.deepEqual(schedCardAfter.review, MASTERED_REVIEW, 'staleSnapshot on scheduled card must leave live.review untouched');
  assert.equal('reviewBefore' in schedRunAfter.entries[0], false, 'staleSnapshot on scheduled card must not stamp entry.reviewBefore');
  assert.equal(schedRunAfter.entries[0].feedback.updatedAfterOpening, true);
  assert.equal(schedRunAfter.entries.length, 1, 'staleSnapshot miss on scheduled card must not queue a spurious tail retry');

  // C3: Stale rubric snapshot graded after learner moved away (left === true) with miss (grade <= 1) must not set correctionPending or stamp reviewBefore.
  const rLeft = await service.call('review.start', {
    mode: 'path',
    scope: [
      { deckId: 'd1', cardId: 'o-stale-left' },
      { deckId: 'd1', cardId: 'q-other' },
    ],
    fresh: true,
  });
  const storedLeft = await getRun(service, rLeft.id);
  const openIdx = storedLeft.entries.findIndex((e) => e.card.id === 'o-stale-left');
  const otherIdx = storedLeft.entries.findIndex((e) => e.card.id === 'q-other');
  await service.call('review.move', { runId: rLeft.id, index: otherIdx });
  await service.store.update((state) => {
    const run = state.runs.find((r) => r.id === rLeft.id);
    run.entries[openIdx].keepSnapshot = true;
    state.decks[0].cards.find((c) => c.id === 'o-stale-left').prompt = 'Edited open question after learner left?';
    commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'o-stale-left' },
      runId: rLeft.id,
      entryIndex: openIdx,
      answer: 'Wrong old answer',
      grading: rubricResult('o-stale-left', 0, 4),
    });
  });
  const leftRunAfter = await getRun(service, rLeft.id);
  assert.deepEqual((await getCard(service, 'o-stale-left')).review, MASTERED_REVIEW, 'stale rubric snapshot must not mutate live.review');
  assert.equal('reviewBefore' in leftRunAfter.entries[openIdx], false, 'stale rubric snapshot must not stamp entry.reviewBefore');
  assert.equal(leftRunAfter.entries[openIdx].feedback.updatedAfterOpening, true);
  assert.equal(leftRunAfter.entries[openIdx].feedback.correctionPending, undefined, 'stale rubric miss after leaving must not queue correctionPending');

  // C4: Even if a saved stale entry already had correctionPending: true, review.correction.ack must not queue a tail retry of the edited card.
  await service.store.update((state) => {
    const run = state.runs.find((r) => r.id === rLeft.id);
    run.entries[openIdx].feedback.correctionPending = true;
  });
  await service.call('review.correction.ack', {
    runId: rLeft.id,
    entryIndex: openIdx,
    cardId: 'o-stale-left',
    deckId: 'd1',
  });
  const ackedRun = await getRun(service, rLeft.id);
  assert.equal(ackedRun.entries.some((e) => e.retry && e.card.id === 'o-stale-left'), false, 'review.correction.ack must not queue a tail retry for an updatedAfterOpening snapshot');
});

test('Case D: regression guards — review.grade.adjust, clozeEquivalent, in-place task re-check, and normal undo stay intact', async (t) => {
  const service = await createStudy(t, [
    makeOpenCard('o-adj', 'Open adjust question?'),
    makeClozeCard('cl-adj'),
    makeTaskCard('t-recheck'),
    makeFlashCard('f-undo', 'Normal undo flashcard?', MASTERED_REVIEW),
  ]);

  // D1a: AI rubric review.grade.adjust recomputes cleanly from entry.reviewBefore without double-counting reps.
  const rAdj = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-adj' }],
    fresh: true,
  });
  await service.store.update((state) => commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'o-adj' },
    runId: rAdj.id,
    answer: 'Initial response',
    grading: rubricResult('o-adj', 1, 4),
  }));
  assert.equal((await getCard(service, 'o-adj')).review.reps, 1);
  await service.call('review.grade.adjust', {
    runId: rAdj.id,
    entryIndex: 0,
    cardId: 'o-adj',
    deckId: 'd1',
    grade: 4,
  });
  assert.equal((await getCard(service, 'o-adj')).review.reps, 1, 'review.grade.adjust recomputes from reviewBefore without double-counting reps');

  // D1b: clozeEquivalent adjustment recomputes cleanly from entry.reviewBefore without double-counting reps.
  const rCloze = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'cl-adj' }],
    fresh: true,
  });
  await service.call('review.answer', { runId: rCloze.id, cardId: 'cl-adj', answers: { b1: 'memory stability' } });
  assert.equal((await getCard(service, 'cl-adj')).review.reps, 1);
  await service.call('review.grade.adjust', {
    runId: rCloze.id,
    entryIndex: 0,
    cardId: 'cl-adj',
    deckId: 'd1',
    clozeEquivalent: true,
  });
  assert.equal((await getCard(service, 'cl-adj')).review.reps, 1, 'clozeEquivalent recomputes from reviewBefore without double-counting reps');

  // D2: In-place hands-on task re-check recomputes cleanly from entry.reviewBefore without double-counting reps.
  const rTask = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 't-recheck' }],
    fresh: true,
  });
  await service.call('card.grade', {
    deckId: 'd1',
    cardId: 't-recheck',
    runId: rTask.id,
    files: ['scheduler.js'],
    checks: [
      { id: 'c1', status: 'satisfied', feedback: 'Stability ok.' },
      { id: 'c2', status: 'missing', feedback: 'Difficulty update missing.' },
    ],
  });
  assert.equal((await getCard(service, 't-recheck')).review.reps, 1);
  await service.call('card.grade', {
    deckId: 'd1',
    cardId: 't-recheck',
    runId: rTask.id,
    files: ['scheduler.js'],
    checks: [
      { id: 'c1', status: 'satisfied', feedback: 'Stability ok.' },
      { id: 'c2', status: 'satisfied', feedback: 'Difficulty update added.' },
    ],
  });
  assert.equal((await getCard(service, 't-recheck')).review.reps, 1, 'in-place task re-check increments FSRS reps once');

  // D3: Normal undo restores exact pre-answer live.review cleanly.
  const rUndo = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'f-undo' }],
    fresh: true,
  });
  await service.call('review.reveal', { runId: rUndo.id, cardId: 'f-undo' });
  await service.call('review.answer', { runId: rUndo.id, cardId: 'f-undo', grade: 4 });
  assert.equal((await getCard(service, 'f-undo')).review.reps, 6);
  await service.call('review.undo', { runId: rUndo.id });
  assert.deepEqual((await getCard(service, 'f-undo')).review, MASTERED_REVIEW, 'normal undo restores exact pre-answer review snapshot');

  // D4: review.grade.adjust on a stale snapshot (without reviewBefore) preserves live.review and reports live.review.due_at.
  const rStaleAdj = await service.call('review.start', {
    mode: 'path',
    scope: [{ deckId: 'd1', cardId: 'o-adj' }],
    fresh: true,
  });
  await service.store.update((state) => {
    const card = state.decks[0].cards.find((c) => c.id === 'o-adj');
    card.review = structuredClone(MASTERED_REVIEW);
    const run = state.runs.find((r) => r.id === rStaleAdj.id);
    run.entries[0].keepSnapshot = true;
    card.prompt = 'Edited open adjust prompt?';
    commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'o-adj' },
      runId: rStaleAdj.id,
      answer: 'Old snapshot answer',
      grading: rubricResult('o-adj', 2, 4),
    });
  });
  const staleAdj = await service.call('review.grade.adjust', {
    runId: rStaleAdj.id,
    entryIndex: 0,
    cardId: 'o-adj',
    deckId: 'd1',
    grade: 4,
  });
  assert.deepEqual((await getCard(service, 'o-adj')).review, MASTERED_REVIEW, 'review.grade.adjust on stale snapshot leaves live.review untouched');
  assert.equal(staleAdj.feedback.nextDue, MASTERED_REVIEW.due_at, 'review.grade.adjust on stale snapshot reports live.review.due_at');
});

const startOrdered = (service, cardIds) => service.call('review.start', {
  mode: 'path', scope: cardIds.map((cardId) => ({ deckId: 'd1', cardId })), fresh: true, ordered: true,
});

test('Case E: clozeEquivalent with saveAccept survives review.get polling, undo, real card.update, and sibling open runs', async (t) => {
  const service = await createStudy(t, [
    makeClozeCard('cl-poll', MASTERED_REVIEW),
    makeClozeCard('cl-edit', MASTERED_REVIEW),
    makeClozeCard('cl-multi', MASTERED_REVIEW),
    makeClozeCard('cl-def', MASTERED_REVIEW),
    makeQuizCard('q-pad', 'Padding question?'),
    makeQuizCard('q-pad-2', 'Padding question 2?'),
    makeQuizCard('q-pad-3', 'Padding question 3?'),
    makeQuizCard('q-pad-4', 'Padding question 4?'),
    makeQuizCard('q-pad-5', 'Padding question 5?'),
  ]);

  // E1: Active run poll preserves feedback, reviewBefore, metadata, queueVersion, and prevents double FSRS scheduling.
  const rPoll = await startOrdered(service, ['cl-poll', 'q-pad']);
  await service.call('review.answer', { runId: rPoll.id, cardId: 'cl-poll', answers: { b1: 'memory stability' } });
  await service.call('review.grade.adjust', { runId: rPoll.id, entryIndex: 0, cardId: 'cl-poll', deckId: 'd1', clozeEquivalent: true, saveAccept: true });
  const beforePollRun = await getRun(service, rPoll.id);
  const beforePollEntry = structuredClone(beforePollRun.entries[0]);
  const qvBeforePoll = beforePollRun.queueVersion || 0;
  const reviewAfterAdjust = structuredClone((await getCard(service, 'cl-poll')).review);

  const polled = await service.call('review.get', { runId: rPoll.id });
  const afterPollRun = await getRun(service, rPoll.id);
  const afterPollEntry = afterPollRun.entries[0];
  assert.equal(polled.feedback?.correct, true, 'review.get poll must preserve clozeEquivalent feedback');
  assert.equal(polled.feedback?.clozeEquivalent, true);
  assert.deepEqual(afterPollEntry.feedback, beforePollEntry.feedback);
  assert.deepEqual(afterPollEntry.reviewBefore, MASTERED_REVIEW, 'review.get poll must preserve entry.reviewBefore');
  assert.equal(afterPollEntry.lastAttemptId, beforePollEntry.lastAttemptId);
  assert.equal(afterPollEntry.answeredAt, beforePollEntry.answeredAt);
  assert.equal(afterPollEntry.signature, beforePollEntry.signature);
  assert.equal(afterPollEntry.contentUpdated, false, 'saveAccept must not mark entry.contentUpdated');
  assert.equal(afterPollEntry.previousVersions, undefined);
  assert.equal(afterPollRun.queueVersion || 0, qvBeforePoll, 'review.get after saveAccept must not bump queueVersion');
  assert.deepEqual(afterPollEntry.card.cloze.answers[0].accept, ['memory stability']);
  await assert.rejects(service.call('review.answer', { runId: rPoll.id, cardId: 'cl-poll', answers: { b1: 'stability' } }), /already answered/);
  await service.call('review.answer', { runId: rPoll.id, cardId: 'cl-poll', answers: { b1: 'memory stability' } });
  assert.deepEqual((await getCard(service, 'cl-poll')).review, reviewAfterAdjust, 'no double FSRS scheduling after saveAccept + review.get');

  // E2: review.undo after saveAccept + review.get still restores exact entry.reviewBefore.
  await service.call('review.undo', { runId: rPoll.id });
  assert.deepEqual((await getCard(service, 'cl-poll')).review, MASTERED_REVIEW, 'review.undo restores reviewBefore after saveAccept + poll');
  assert.equal((await getRun(service, rPoll.id)).entries[0].feedback, null);

  // E3a: card.update appending an accept synonym while an open run holds an answered cloze entry preserves live.review, feedback, reviewBefore, and adjust/undo.
  const rEdit = await startOrdered(service, ['cl-edit', 'q-pad']);
  await service.call('review.answer', { runId: rEdit.id, cardId: 'cl-edit', answers: { b1: 'mem half-life' } });
  const reviewBeforeAppend = structuredClone((await getCard(service, 'cl-edit')).review);
  const appendRes = await service.call('card.update', {
    deckId: 'd1', cardId: 'cl-edit',
    patch: { cloze: { text: 'FSRS-6 stores {{b1}} and difficulty.', answers: [{ id: 'b1', value: 'stability', accept: ['mem half-life'] }] } },
    reason: 'append synonym via card.update',
  });
  assert.equal(appendRes.scheduleReset, false, 'appending cloze accept via card.update must not reset FSRS schedule');
  assert.deepEqual((await getCard(service, 'cl-edit')).review, reviewBeforeAppend, 'live.review stays equal to attempt.after');
  const afterAppendEntry = (await getRun(service, rEdit.id)).entries[0];
  assert.equal(afterAppendEntry.feedback?.correct, false, 'answered feedback preserved when appending accept');
  assert.deepEqual(afterAppendEntry.reviewBefore, MASTERED_REVIEW);
  // Both review.grade.adjust and review.undo remain functional (no split-brain deadlock).
  await service.call('review.grade.adjust', { runId: rEdit.id, entryIndex: 0, cardId: 'cl-edit', deckId: 'd1', clozeEquivalent: true, saveAccept: true });
  await service.call('review.get', { runId: rEdit.id });
  assert.equal((await getRun(service, rEdit.id)).entries[0].feedback?.correct, true);
  await service.call('review.undo', { runId: rEdit.id });
  assert.deepEqual((await getCard(service, 'cl-edit')).review, MASTERED_REVIEW, 'undo succeeds after card.update append + adjust');

  // E3b: Removing an accepted synonym or rewriting text/value via card.update still resets schedule AND answered entry.
  await service.call('review.answer', { runId: rEdit.id, cardId: 'cl-edit', answers: { b1: 'mem half-life' } });
  assert.equal((await getRun(service, rEdit.id)).entries[0].feedback?.correct, true);
  const removeRes = await service.call('card.update', {
    deckId: 'd1', cardId: 'cl-edit',
    patch: { cloze: { text: 'FSRS-6 stores {{b1}} and difficulty.', answers: [{ id: 'b1', value: 'stability', accept: [] }] } },
    reason: 'remove accept',
  });
  assert.equal(removeRes.scheduleReset, true, 'removing an accepted synonym resets schedule');
  const afterRemoveAccept = (await getRun(service, rEdit.id)).entries[0];
  assert.equal(afterRemoveAccept.feedback, null, 'removing an accepted synonym resets answered entry');
  assert.equal(afterRemoveAccept.contentUpdated, true);
  await service.call('review.answer', { runId: rEdit.id, cardId: 'cl-edit', answers: { b1: 'stability' } });
  await service.call('card.update', {
    deckId: 'd1', cardId: 'cl-edit',
    patch: {
      prompt: 'FSRS-6 tracks {{b1}} and forgetting.', answer: 'retrievability',
      cloze: { text: 'FSRS-6 tracks {{b1}} and forgetting.', answers: [{ id: 'b1', value: 'retrievability' }] },
    },
    reason: 'rewrite after saveAccept',
  });
  const afterRealEdit = (await getRun(service, rEdit.id)).entries[0];
  assert.equal(afterRealEdit.feedback, null, 'genuine card.update rewrite resets answered entry');
  assert.equal(afterRealEdit.contentUpdated, true);
  assert.equal('reviewBefore' in afterRealEdit, false);
  assert.equal(afterRealEdit.card.cloze.answers[0].value, 'retrievability');

  // E4: Sibling open runs (answered, unanswered, stale-substance, and duplicate saveAccept) behave cleanly.
  const rAnswered = await startOrdered(service, ['cl-multi', 'q-pad']);
  const rUnanswered = await startOrdered(service, ['cl-multi', 'q-pad-2']);
  const rAdjust = await startOrdered(service, ['cl-multi', 'q-pad-3']);
  const rStaleSibling = await startOrdered(service, ['cl-multi', 'q-pad-4']);
  const rSameSyn = await startOrdered(service, ['cl-multi', 'q-pad-5']);
  await service.call('review.answer', { runId: rAnswered.id, cardId: 'cl-multi', answers: { b1: 'stability' } });
  const siblingBefore = structuredClone(await getRun(service, rAnswered.id));
  await service.call('review.answer', { runId: rStaleSibling.id, cardId: 'cl-multi', answers: { b1: 'stability' } });
  // Simulate rStaleSibling holding an earlier unrelated substantive edit before saveAccept runs.
  await service.store.update((state) => {
    const staleEntry = state.runs.find((r) => r.id === rStaleSibling.id).entries[0];
    staleEntry.card.cloze.text = 'Older unrelated stem {{b1}}.';
  });
  await service.call('review.answer', { runId: rAdjust.id, cardId: 'cl-multi', answers: { b1: 'S-factor' } });
  await service.call('review.grade.adjust', { runId: rAdjust.id, entryIndex: 0, cardId: 'cl-multi', deckId: 'd1', clozeEquivalent: true, saveAccept: true });

  // E4a: Answered sibling keeps feedback/reviewBefore/queueVersion while adopting the saved accept.
  const polledSibling = await service.call('review.get', { runId: rAnswered.id });
  const siblingAfter = await getRun(service, rAnswered.id);
  assert.equal(polledSibling.feedback?.correct, true);
  assert.deepEqual(siblingAfter.entries[0].feedback, siblingBefore.entries[0].feedback);
  assert.deepEqual(siblingAfter.entries[0].reviewBefore, siblingBefore.entries[0].reviewBefore);
  assert.equal(siblingAfter.entries[0].contentUpdated, false);
  assert.equal(siblingAfter.queueVersion || 0, siblingBefore.queueVersion || 0);
  assert.deepEqual(siblingAfter.entries[0].card.cloze.answers[0].accept, ['S-factor']);

  // E4b: Sibling run that already had stale substance from an unrelated edit still resets on review.get.
  await service.call('review.get', { runId: rStaleSibling.id });
  const staleAfterPoll = (await getRun(service, rStaleSibling.id)).entries[0];
  assert.equal(staleAfterPoll.feedback, null, 'unrelated stale substance sibling must still reset on review.get');
  assert.equal(staleAfterPoll.contentUpdated, true);

  // E4c: Unanswered sibling adopts saved accept on review.get so answering with synonym passes.
  await service.call('review.get', { runId: rUnanswered.id });
  const answeredWithSynonym = await service.call('review.answer', { runId: rUnanswered.id, cardId: 'cl-multi', answers: { b1: 'S-factor' } });
  assert.equal(answeredWithSynonym.feedback.correct, true);

  // E4d: Another open run calling saveAccept: true for a synonym already on live still aligns its own entry.card immediately.
  await service.call('review.answer', { runId: rSameSyn.id, cardId: 'cl-multi', answers: { b1: 'S-factor' } });
  const dupAdj = await service.call('review.grade.adjust', { runId: rSameSyn.id, entryIndex: 0, cardId: 'cl-multi', deckId: 'd1', clozeEquivalent: true, saveAccept: true });
  assert.deepEqual((await getRun(service, rSameSyn.id)).entries[0].card.cloze.answers[0].accept, ['S-factor']);
  assert.deepEqual(dupAdj.solution.cloze.answers[0].accept, ['S-factor']);

  // E5: Defensive guards — legacy string answers, null/missing cloze, and out-of-range blank keys never throw.
  assert.equal(onlyAddedClozeAccept({ kind: 'cloze', cloze: { text: '{{b1}}', answers: ['CPU', null] } }, { kind: 'cloze', cloze: { text: '{{b1}}', answers: ['CPU', null] } }), false);
  assert.equal(onlyAddedClozeAccept({ kind: 'cloze' }, { kind: 'cloze', cloze: { text: '{{b1}}', answers: [] } }), false);
  const rDef = await startOrdered(service, ['cl-def', 'q-pad']);
  await service.call('review.answer', { runId: rDef.id, cardId: 'cl-def', answers: { b1: 'wrong', unknownBlank: 'extra' } });
  await service.store.update((state) => {
    const live = state.decks[0].cards.find((c) => c.id === 'cl-def');
    const entry = state.runs.find((r) => r.id === rDef.id).entries[0];
    live.cloze = { text: 'Legacy {{b1}}', answers: ['CPU'] };
    entry.card.cloze = structuredClone(live.cloze);
    entry.feedback.answers = { unknownBlank: 'extra' };
  });
  const defAdj = await service.call('review.grade.adjust', { runId: rDef.id, entryIndex: 0, cardId: 'cl-def', deckId: 'd1', clozeEquivalent: true, saveAccept: true });
  assert.equal(defAdj.feedback.correct, true, 'saveAccept succeeds safely on legacy string cloze.answers and unknown blank keys');
  // Missing live.cloze also succeeds safely without crashing.
  await service.store.update((state) => {
    const live = state.decks[0].cards.find((c) => c.id === 'cl-def');
    const entry = state.runs.find((r) => r.id === rDef.id).entries[0];
    delete live.cloze;
    delete entry.card.cloze;
    entry.feedback.correct = false;
  });
  const noClozeAdj = await service.call('review.grade.adjust', { runId: rDef.id, entryIndex: 0, cardId: 'cl-def', deckId: 'd1', clozeEquivalent: true, saveAccept: true });
  assert.equal(noClozeAdj.feedback.correct, true, 'saveAccept succeeds safely when cloze object is absent');
});

test('Case F: clozeEquivalent tail-retry removal adjusts run.index when cursor is past or on retryAt', async (t) => {
  const service = await createStudy(t, [
    makeClozeCard('cl-idx-1'), makeClozeCard('cl-idx-2'), makeClozeCard('cl-idx-3'),
    makeQuizCard('q-mid', 'Middle question?'), makeQuizCard('q-after', 'Added after retry?'),
  ]);

  // F1: Cursor is past retryAt on a subsequent entry (run.index > retryAt) -> stays on the exact same entry.
  const rMid = await startOrdered(service, ['cl-idx-1', 'q-mid']);
  await service.call('review.answer', { runId: rMid.id, cardId: 'cl-idx-1', answers: { b1: 'synonym-1' } });
  await service.call('review.queue.edit', { runId: rMid.id, add: [{ deckId: 'd1', cardId: 'q-after' }] });
  await service.call('review.move', { runId: rMid.id, index: 3 });
  assert.equal((await getRun(service, rMid.id)).entries[3].card.id, 'q-after');
  const afterMidAdj = await service.call('review.grade.adjust', { runId: rMid.id, entryIndex: 0, cardId: 'cl-idx-1', deckId: 'd1', clozeEquivalent: true });
  const storedMid = await getRun(service, rMid.id);
  assert.equal(storedMid.entries.length, 3, 'tail retry spliced out');
  assert.equal(storedMid.index, 2, 'run.index decremented from 3 -> 2 when retryAt (2) < run.index (3)');
  assert.equal(afterMidAdj.card.id, 'q-after', 'cursor remains on q-after instead of jumping to summary screen');

  // F2: Cursor is at summary screen (run.index === run.entries.length > retryAt) -> stays in bounds at new length.
  const rEnd = await startOrdered(service, ['cl-idx-2', 'q-mid']);
  await service.call('review.answer', { runId: rEnd.id, cardId: 'cl-idx-2', answers: { b1: 'synonym-2' } });
  await service.call('review.move', { runId: rEnd.id, index: 1 });
  await service.call('review.answer', { runId: rEnd.id, cardId: 'q-mid', selected: ['a'] });
  await service.store.update((state) => {
    const run = state.runs.find((r) => r.id === rEnd.id);
    run.index = run.entries.length;
  });
  await service.call('review.grade.adjust', { runId: rEnd.id, entryIndex: 0, cardId: 'cl-idx-2', deckId: 'd1', clozeEquivalent: true });
  const storedEnd = await getRun(service, rEnd.id);
  assert.equal(storedEnd.entries.length, 2);
  assert.equal(storedEnd.index, 2, 'run.index stays at run.entries.length (2), never out-of-bounds (3)');

  // F3: Cursor is standing directly on retryAt (run.index === retryAt) while an earlier question is still waiting.
  const rOnRetry = await startOrdered(service, ['cl-idx-3', 'q-mid']);
  await service.call('review.answer', { runId: rOnRetry.id, cardId: 'cl-idx-3', answers: { b1: 'synonym-3' } });
  await service.call('review.move', { runId: rOnRetry.id, index: 2 });
  const afterOnRetry = await service.call('review.grade.adjust', { runId: rOnRetry.id, entryIndex: 0, cardId: 'cl-idx-3', deckId: 'd1', clozeEquivalent: true });
  const storedOnRetry = await getRun(service, rOnRetry.id);
  assert.equal(storedOnRetry.entries.length, 2);
  assert.equal(storedOnRetry.index, 1, 'splicing current retryAt lands on remaining waiting question q-mid');
  assert.equal(afterOnRetry.card.id, 'q-mid');
});
