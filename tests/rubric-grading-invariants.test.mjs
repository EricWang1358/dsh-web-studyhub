/* Behavioral invariants for lib/rubric-grading.js and lib/contexts/study/correction.js (#2488). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { CASE_LIMITS } from '../lib/case-study.js';
import { initialReview } from '../lib/domain.js';
import { gradingCorrection, cappedGrade } from '../lib/contexts/study/correction.js';
import {
  autoRubricOf, checkedAnswer, commitRubricGrade, derivedCriteria, entryOf,
  gradeCase, keepAutoRubric, normalizeRunId, rubricDigest, rubricInput, settlePrerequisiteCredit,
} from '../lib/rubric-grading.js';

const T0 = '2026-02-01T10:00:00.000Z';
const T1 = '2026-02-01T10:05:00.000Z';
const T2 = '2026-02-02T10:00:00.000Z';
const BASE_CRITERIA = [
  { id: 'c1', label: 'Core mechanism', marks: 3, keyPoints: ['Explain causal chain'] },
  { id: 'c2', label: 'Trade-offs', marks: 2, keyPoints: ['Compare latency vs consistency'] },
];

const makeCard = (overrides = {}) => ({
  id: 'c1', kind: 'open', topic: 'distributed',
  prompt: 'Explain Raft leader election.',
  answer: 'Candidates increment term and request votes from a quorum.',
  marks: 5, rubricCriteria: structuredClone(BASE_CRITERIA),
  ...overrides,
});

const makeEntry = (card, overrides = {}) => ({
  deckId: 'd1', card: structuredClone(card),
  startedAt: Date.parse('2026-02-01T09:59:00.000Z'),
  feedback: null, revealed: false, selected: null,
  ...overrides,
});

const makeRun = (entries, overrides = {}) => ({
  id: 'r1', deckId: 'd1', mode: 'practice', index: 0, entries, ...overrides,
});

const makeState = ({ decks, runs = [], attempts = [], sources = [], settings = {}, learner = {}, inbox = [] }) => ({
  decks, runs, attempts, sources, settings, learner, inbox,
});

function makeGrading(cardId, { total = 5, max = 5, grade, taskCheck, summary = 'Clear explanation.' } = {}) {
  const ratio = max > 0 ? total / max : 0;
  const band = ratio >= 0.85 ? 'excellent' : ratio >= 0.7 ? 'good' : ratio >= 0.5 ? 'pass' : 'weak';
  const question = {
    cardId, total, max, ratio, band, unanswered: false,
    criteria: [{ id: 'c1', label: 'Core mechanism', score: total, max, evidence: [], covered: [], missing: [], suggestion: '' }],
    unanchored: [], assumptions: [], summary,
    ...(grade !== undefined ? { grade } : {}),
  };
  return {
    questions: [question], total, max, ratio, band, summary,
    ...(grade !== undefined ? { grade } : {}),
    ...(taskCheck ? { taskCheck } : {}),
  };
}

function makeTaskCheck({ satisfied = 2, missing = 0, issue = 0, files = ['app.js'], summary = 'Static check done.' } = {}) {
  const checks = [
    ...Array.from({ length: satisfied }, (_, i) => ({ id: `s${i + 1}`, label: `Check S${i + 1}`, status: 'satisfied', detail: 'ok', score: 2, marks: 2 })),
    ...Array.from({ length: missing }, (_, i) => ({ id: `m${i + 1}`, label: `Check M${i + 1}`, status: 'missing', detail: 'missing', score: 0, marks: 2 })),
    ...Array.from({ length: issue }, (_, i) => ({ id: `i${i + 1}`, label: `Check I${i + 1}`, status: 'issue', line: 14, detail: 'bug', score: 0, marks: 2 })),
  ];
  return {
    mode: 'static', files, summary, counts: { satisfied, missing, issue },
    issues: checks.filter((item) => item.status !== 'satisfied').slice(0, 3),
    issuesTruncated: false, omittedIssueCount: 0, checks,
  };
}

const dueReview = () => ({ ...initialReview({}), due_at: '2026-01-01T00:00:00.000Z' });

/* ---------- 1. gradingCorrection & cappedGrade ---------- */

test('gradingCorrection returns null for empty, non-object, or whitespace-only payloads', () => {
  const empties = [
    null, undefined, 'fragmentsOnly', 42, {}, { fragmentsOnly: 'yes' }, { correction: [] },
    { correction: { keywordExpansion: '  \n\t ', missingLinks: ['', '   '], phrasingUpgrade: { informal: 'only informal' } } },
  ];
  for (const input of empties) assert.equal(gradingCorrection(input, 'learner words'), null);
});

test('gradingCorrection reads top-level or nested fragmentsOnly and handles phrasingUpgrade informal fallback', () => {
  assert.deepEqual(gradingCorrection({ fragmentsOnly: true }), { fragmentsOnly: true });
  assert.deepEqual(gradingCorrection({ correction: { fragmentsOnly: true } }), { fragmentsOnly: true });

  // Without `professional`, learner `answer` never creates a phrasingUpgrade.
  assert.equal(gradingCorrection({ correction: { phrasingUpgrade: { informal: 'too casual', professional: '  ' } } }, 'learner draft'), null);

  // With `professional` and missing `informal`, falls back to trimmed/truncated learner `answer` (300 chars).
  const fromAnswer = gradingCorrection({ correction: { phrasingUpgrade: { professional: 'Use quorum terms.' } } }, `  ${'a'.repeat(350)}  `);
  assert.deepEqual(fromAnswer, { phrasingUpgrade: { informal: 'a'.repeat(300), professional: 'Use quorum terms.' } });

  // With `professional` and blank learner `answer`, omits `informal`.
  assert.deepEqual(gradingCorrection({ correction: { phrasingUpgrade: { professional: 'Precise phrasing.' } } }, '  '), {
    phrasingUpgrade: { professional: 'Precise phrasing.' },
  });

  // Explicit `informal` wins over learner `answer` and truncates at 400 / 900 chars.
  const explicit = gradingCorrection(
    { correction: { phrasingUpgrade: { informal: 'b'.repeat(450), professional: 'c'.repeat(950) } } },
    'ignored answer',
  );
  assert.equal(explicit.phrasingUpgrade.informal.length, 400);
  assert.equal(explicit.phrasingUpgrade.professional.length, 900);
});

test('gradingCorrection normalizes whitespace, truncates fields, and caps missingLinks at 6', () => {
  const parsed = gradingCorrection({
    correction: {
      keywordExpansion: `  first\n\tsecond  ${'k'.repeat(1300)}`,
      missingLinks: [' ', null, `link-1\nwith  tabs ${'x'.repeat(300)}`, 'link-2', 'link-3', 'link-4', 'link-5', 'link-6', 'link-7-overflow'],
    },
  });
  assert.equal(parsed.keywordExpansion.length, 1200);
  assert.ok(parsed.keywordExpansion.startsWith('first second k'));
  assert.equal(parsed.missingLinks.length, 6);
  assert.equal(parsed.missingLinks[0].length, 240);
  assert.ok(parsed.missingLinks[0].startsWith('link-1 with tabs x'));
  assert.deepEqual(parsed.missingLinks.slice(1), ['link-2', 'link-3', 'link-4', 'link-5', 'link-6']);
});

test('cappedGrade caps 3/4/5 to 2 only when fragmentsOnly is true and preserves lower or normal grades', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((g) => cappedGrade(g, { fragmentsOnly: true })), [0, 1, 2, 2, 2, 2]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((g) => cappedGrade(g, null)), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((g) => cappedGrade(g, { keywordExpansion: 'ok' })), [0, 1, 2, 3, 4, 5]);
});

/* ---------- 2. derivedCriteria, autoRubricOf, keepAutoRubric ---------- */

test('derivedCriteria rejects invalid shapes, out-of-range counts/marks, and invalid labels', () => {
  assert.equal(derivedCriteria(null), null);
  assert.equal(derivedCriteria({}), null);
  assert.equal(derivedCriteria([{ label: 'Only one', marks: 2 }]), null);
  assert.equal(derivedCriteria(Array.from({ length: 5 }, (_, i) => ({ label: `C${i}`, marks: 2 }))), null);

  for (const badMarks of [0, 0.5, 10.5, -2, Number.NaN, Number.POSITIVE_INFINITY, 'two']) {
    assert.equal(derivedCriteria([{ label: 'A', marks: badMarks }, { label: 'B', marks: 2 }]), null);
  }
  for (const badLabel of ['', '   ', null, 'x'.repeat(81)]) {
    assert.equal(derivedCriteria([{ label: badLabel, marks: 2 }, { label: 'Valid', marks: 2 }]), null);
  }
});

test('derivedCriteria assigns c1..cN ids, rounds to half marks, and caps keyPoints at 6 and 200 chars', () => {
  const maxLabel = 'L'.repeat(80);
  const okPoint = 'P'.repeat(200);
  const out = derivedCriteria([
    { id: 'ignored', label: '  Trimmed  ', marks: 2.26, keyPoints: [' kp1 ', '', 'Q'.repeat(201), okPoint, 'kp3', 'kp4', 'kp5', 'kp6', 'kp7'] },
    { label: maxLabel, marks: 3.24, keyPoints: 'not-an-array' },
    { label: 'Upper marks', marks: 10, keyPoints: ['edge'] },
  ]);
  assert.deepEqual(out.map((c) => [c.id, c.marks]), [['c1', 2.5], ['c2', 3], ['c3', 10]]);
  assert.equal(out[0].label, 'Trimmed');
  assert.equal(out[1].label, maxLabel);
  assert.deepEqual(out[0].keyPoints, ['kp1', okPoint, 'kp3', 'kp4', 'kp5', 'kp6']);
  assert.deepEqual(out[1].keyPoints, []);

  // Inclusive count (2 and 4) and lower mark (1) boundaries are accepted.
  const minPair = derivedCriteria([{ label: 'Min A', marks: 1 }, { label: 'Min B', marks: 1 }]);
  assert.deepEqual(minPair.map((c) => [c.id, c.marks]), [['c1', 1], ['c2', 1]]);
  const maxFour = derivedCriteria(Array.from({ length: 4 }, (_, i) => ({ label: `Crit ${i + 1}`, marks: 2 })));
  assert.deepEqual(maxFour.map((c) => c.id), ['c1', 'c2', 'c3', 'c4']);
});

test('keepAutoRubric deep-clones, stays write-once across scoring edits, and invalidates on prompt or answer change', () => {
  const live = makeCard({ marks: undefined, rubric: undefined, rubricCriteria: undefined });
  assert.equal(autoRubricOf(live), null);

  const initial = [
    { id: 'c1', label: 'Mechanism', marks: 3, keyPoints: ['Step 1'] },
    { id: 'c2', label: 'Limits', marks: 2, keyPoints: ['Step 2'] },
  ];
  keepAutoRubric(live, live, initial, T0);
  initial[0].label = 'Mutated externally';
  initial[0].keyPoints.push('Injected');

  assert.equal(live.autoRubric.criteria[0].label, 'Mechanism');
  assert.deepEqual(live.autoRubric.criteria[0].keyPoints, ['Step 1']);
  assert.equal(live.autoRubric.at, T0);

  // Scoring edits (rubric, rubricCriteria, marks) do not invalidate basis; keepAutoRubric stays write-once.
  const scoringEdited = { ...live, marks: 12, rubric: 'New rubric prose', rubricCriteria: BASE_CRITERIA };
  assert.deepEqual(autoRubricOf(live, scoringEdited), live.autoRubric.criteria);
  const replacement = [
    { id: 'c1', label: 'Replacement A', marks: 4, keyPoints: [] },
    { id: 'c2', label: 'Replacement B', marks: 1, keyPoints: [] },
  ];
  assert.equal(keepAutoRubric(live, scoringEdited, replacement, T1)[0].label, 'Mechanism');
  assert.equal(live.autoRubric.at, T0);

  // Prompt change invalidates and allows re-storing.
  const promptEdited = { ...live, prompt: 'Explain Raft log replication instead.' };
  assert.equal(autoRubricOf(live, promptEdited), null);
  keepAutoRubric(live, promptEdited, replacement, T1);
  assert.equal(live.autoRubric.at, T1);
  assert.equal(autoRubricOf(live, promptEdited)[0].label, 'Replacement A');

  // Answer change also invalidates and allows re-storing.
  const answerEdited = { ...promptEdited, answer: 'Leaders append entries and commit once replicated to a majority.' };
  assert.equal(autoRubricOf(live, answerEdited), null);
  const third = [{ id: 'c1', label: 'Replication', marks: 3, keyPoints: [] }, { id: 'c2', label: 'Commit', marks: 2, keyPoints: [] }];
  keepAutoRubric(live, answerEdited, third, T2);
  assert.equal(live.autoRubric.at, T2);
  assert.equal(autoRubricOf(live, answerEdited)[0].label, 'Replication');
});

/* ---------- 3. checkedAnswer, normalizeRunId, rubricDigest, gradeCase blank short-circuit ---------- */

test('checkedAnswer enforces exact CASE_LIMITS.answerChars boundary and rejects non-string or blank input', () => {
  const atLimit = 'a'.repeat(CASE_LIMITS.answerChars);
  assert.equal(checkedAnswer(atLimit), atLimit);

  assert.throws(() => checkedAnswer('a'.repeat(CASE_LIMITS.answerChars + 1)), (err) => err?.code === 'RUBRIC_ANSWER');
  for (const bad of ['', '   \n\t ', null, undefined, 123, {}]) {
    assert.throws(() => checkedAnswer(bad), (err) => err?.code === 'RUBRIC_ANSWER');
  }
});

test('normalizeRunId trims valid strings and rubricDigest tracks substantive and scoring edits only', () => {
  assert.equal(normalizeRunId('  run-9  '), 'run-9');
  for (const empty of ['', '   ', null, undefined, 42, {}]) assert.equal(normalizeRunId(empty), undefined);

  const base = makeCard({ hint: 'h1', explanation: 'e1' });
  const digest = rubricDigest(base);
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(rubricDigest({ ...base, hint: 'h2', explanation: 'e2', topic: 'other' }), digest);
  assert.notEqual(rubricDigest({ ...base, prompt: 'Different prompt' }), digest);
  assert.notEqual(rubricDigest({ ...base, answer: 'Different answer' }), digest);
  assert.notEqual(rubricDigest({ ...base, marks: 8 }), digest);
  assert.notEqual(rubricDigest({ ...base, rubric: 'Extra text' }), digest);
  assert.notEqual(rubricDigest({ ...base, rubricCriteria: [BASE_CRITERIA[0]] }), digest);
});

test('gradeCase short-circuits all-blank answers without invoking complete', async () => {
  let calls = 0;
  const complete = async () => { calls += 1; return '{"questions":[]}'; };
  const paper = {
    title: 'Blank check', paragraphs: ['Scenario text.'], cues: [],
    questions: [
      { cardId: 'q1', prompt: 'Q1', marks: 5, answer: 'Ref 1', criteria: BASE_CRITERIA },
      { cardId: 'q2', prompt: 'Q2', marks: 5, answer: 'Ref 2', criteria: BASE_CRITERIA },
    ],
  };
  const result = await gradeCase(complete, { paper, answers: { q1: '   \n\t  ', q2: '' }, scenario: 'Scenario text.' });
  assert.equal(calls, 0);
  assert.equal(result.total, 0);
  assert.equal(result.grade, 0);
  assert.deepEqual(result.questions.map((q) => [q.cardId, q.unanswered, q.total]), [['q1', true, 0], ['q2', true, 0]]);
  assert.deepEqual(result.questions[0].criteria.map((c) => c.note), ['unanswered', 'unanswered']);
});

/* ---------- 4. rubricInput & entryOf ---------- */

test('rubricInput enforces RUBRIC_MISSING matrix and clears derive once autoRubric is stored', () => {
  const quiz = makeCard({ id: 'quiz1', kind: 'quiz', rubricCriteria: undefined, marks: undefined });
  const plainOpen = makeCard({ id: 'open1', kind: 'open', rubricCriteria: undefined, marks: undefined });
  const flash = makeCard({ id: 'flash1', kind: 'flashcard', rubricCriteria: undefined, marks: undefined });
  const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [quiz, plainOpen, flash] }] });
  const isMissing = (err) => err?.code === 'RUBRIC_MISSING';

  assert.throws(() => rubricInput(state, { deckId: 'd1', cardId: 'quiz1' }, { allowDerive: true, aiGradeFlashcards: true }), isMissing);
  assert.throws(() => rubricInput(state, { deckId: 'd1', cardId: 'open1' }, { allowDerive: false }), isMissing);
  assert.throws(() => rubricInput(state, { deckId: 'd1', cardId: 'flash1' }, { allowDerive: true, aiGradeFlashcards: false }), isMissing);
  assert.throws(() => rubricInput(state, { deckId: 'd1', cardId: 'flash1' }, { allowDerive: false, aiGradeFlashcards: true }), isMissing);

  const derivedOpen = rubricInput(state, { deckId: 'd1', cardId: 'open1' }, { allowDerive: true });
  assert.equal(derivedOpen.derive, true);
  assert.deepEqual(derivedOpen.paper.questions[0].criteria, []);
  assert.equal(rubricInput(state, { deckId: 'd1', cardId: 'flash1' }, { allowDerive: true, aiGradeFlashcards: true }).derive, true);

  keepAutoRubric(plainOpen, plainOpen, BASE_CRITERIA, T0);
  const reused = rubricInput(state, { deckId: 'd1', cardId: 'open1' }, { allowDerive: true });
  assert.equal(reused.derive, undefined);
  assert.deepEqual(reused.paper.questions[0].criteria, BASE_CRITERIA);
  assert.equal(reused.paper.questions[0].marks, 5);
});

test('rubricInput keeps full case-deck scenario while truncating cited sources at 20000 chars and enforces exam guards', () => {
  const caseCard = makeCard({ id: 'cc1', citations: [{ sourceId: 'srcA' }] });
  const normalCard = makeCard({ id: 'nc1', citations: [{ sourceId: 'srcA' }, { sourceId: 'srcB' }] });
  const examRun = makeRun([makeEntry(normalCard, { deckId: 'dNorm', response: 'submitted text' })], {
    id: 'exam1', deckId: 'dNorm', mode: 'exam', submittedAt: null,
  });
  const state = makeState({
    decks: [
      { id: 'dCase', title: 'Case Deck', format: 'case-study', case: { sourceId: 'srcCase', title: 'Big Case', cues: ['cue1'] }, cards: [caseCard] },
      { id: 'dNorm', title: 'Normal Deck', cards: [normalCard] },
    ],
    runs: [examRun],
    sources: [
      { id: 'srcCase', text: 'S'.repeat(21500) },
      { id: 'srcA', text: 'A'.repeat(12000) },
      { id: 'srcB', text: 'B'.repeat(12000) },
      { id: 'srcUncited', text: 'UNCITED' },
    ],
  });

  const caseInput = rubricInput(state, { deckId: 'dCase', cardId: 'cc1' });
  assert.equal(caseInput.scenario.length, 21500);
  assert.equal(caseInput.paper.title, 'Big Case');

  const citedInput = rubricInput(state, { deckId: 'dNorm', cardId: 'nc1' });
  assert.equal(citedInput.scenario.length, 20000);
  assert.ok(citedInput.scenario.startsWith('AAAA'));
  assert.ok(!citedInput.scenario.includes('UNCITED'));

  assert.throws(() => rubricInput(state, { deckId: 'dNorm', cardId: 'nc1' }, { runId: 'exam1', answer: 'submitted text' }), /Submit the exam before grading/);
  examRun.submittedAt = T0;
  assert.throws(() => rubricInput(state, { deckId: 'dNorm', cardId: 'nc1' }, { runId: 'exam1', answer: 'different text' }), /must match the submitted answer/);

  const examInput = rubricInput(state, { deckId: 'dNorm', cardId: 'nc1' }, { runId: 'exam1', answer: 'submitted text' });
  assert.equal(examInput.entryIndex, 0);
  assert.equal(examInput.card.id, 'nc1');
});

test('entryOf honors explicit index mismatch, prefer first, and default prefer ungraded without picking retries', () => {
  const c1 = makeCard({ id: 'c1' });
  const c2 = makeCard({ id: 'c2' });
  const gradedFirst = makeEntry(c1, { feedback: { rubric: { total: 4, max: 5 } } });
  const otherCurrent = makeEntry(c2);
  const ungradedSecond = makeEntry(c1, { feedback: null });
  const retryEntry = makeEntry(c1, { retry: true });
  const run = makeRun([gradedFirst, otherCurrent, ungradedSecond, retryEntry], { index: 1 });

  assert.equal(entryOf(run, 'd1', 'c1', { index: 0 }), gradedFirst);
  assert.equal(entryOf(run, 'd1', 'c1', { index: 1 }), null);
  assert.equal(entryOf(run, 'd-other', 'c1', { index: 0 }), null);
  assert.equal(entryOf(run, 'd1', 'c1', { index: 99 }), null);

  // Default prefer:'ungraded' prefers current when matching, else first ungraded non-retry.
  assert.equal(entryOf(run, 'd1', 'c1'), ungradedSecond);
  run.index = 0;
  assert.equal(entryOf(run, 'd1', 'c1'), gradedFirst);
  run.index = 2;
  assert.equal(entryOf(run, 'd1', 'c1', { prefer: 'first' }), gradedFirst);
  assert.equal(entryOf(run, 'd1', 'c1'), ungradedSecond);

  // When all non-retry matches are graded and current is another card, picks last non-retry (never retry).
  ungradedSecond.feedback = { rubric: { total: 5, max: 5 } };
  run.index = 1;
  assert.equal(entryOf(run, 'd1', 'c1'), ungradedSecond);

  // When only retry matches (and current is another card), returns null.
  assert.equal(entryOf(makeRun([otherCurrent, retryEntry], { index: 0 }), 'd1', 'c1'), null);
});

/* ---------- 5. commitRubricGrade guards & idempotency ---------- */

test('commitRubricGrade rejects RUBRIC_MISMATCH and expectedDigest mismatch with zero state mutation', () => {
  const card = makeCard({ id: 'c1' });
  const entry = makeEntry(card);
  const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [card] }], runs: [makeRun([entry])] });

  assert.throws(
    () => commitRubricGrade(state, { ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'My answer', grading: makeGrading('other'), timestamp: T0 }),
    (err) => err?.code === 'RUBRIC_MISMATCH',
  );
  assert.equal(card.review, undefined);
  assert.equal(entry.feedback, null);
  assert.equal(state.attempts.length, 0);

  assert.throws(
    () => commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'My answer',
      grading: makeGrading('c1'), expectedDigest: '0'.repeat(64), timestamp: T0,
    }),
    /题目已更新/,
  );
  assert.equal(card.review, undefined);
  assert.equal(entry.feedback, null);
  assert.equal(state.attempts.length, 0);
});

test('commitRubricGrade is idempotent for identical non-task/task re-commits and rejects/re-commits on diffs', () => {
  const card = makeCard({ id: 'c1' });
  const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [card] }], runs: [makeRun([makeEntry(card)])] });

  const first = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'Quorum vote answer',
    grading: makeGrading('c1', { total: 4, max: 5 }), timestamp: T0,
  });
  const reviewAfterFirst = structuredClone(card.review);
  assert.equal(state.attempts.length, 1);

  const cached = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'Quorum vote answer',
    grading: makeGrading('c1', { total: 1, max: 5 }), timestamp: T1,
  });
  assert.equal(cached.total, first.total);
  assert.equal(cached.grade, first.grade);
  assert.equal(state.attempts.length, 1);
  assert.deepEqual(card.review, reviewAfterFirst);

  assert.throws(
    () => commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'Different answer',
      grading: makeGrading('c1'), timestamp: T1,
    }),
    /already graded with different response/,
  );
  assert.equal(state.attempts.length, 1);

  const taskCard = makeCard({ id: 't1', kind: 'task', rubric: '1. Handle errors\n2. Write tests' });
  const taskEntry = makeEntry(taskCard);
  const taskState = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [taskCard] }], runs: [makeRun([taskEntry], { id: 'rTask' })] });
  const tc1 = makeTaskCheck({ satisfied: 1, missing: 1, summary: 'First pass' });

  const res1 = commitRubricGrade(taskState, {
    ref: { deckId: 'd1', cardId: 't1' }, runId: 'rTask', answer: 'patch v1',
    grading: makeGrading('t1', { total: 2, max: 4, grade: 2, taskCheck: tc1 }), timestamp: T0,
  });
  const taskReview1 = structuredClone(taskCard.review);

  const resSame = commitRubricGrade(taskState, {
    ref: { deckId: 'd1', cardId: 't1' }, runId: 'rTask', answer: 'patch v1',
    grading: makeGrading('t1', { total: 4, max: 4, grade: 5, taskCheck: structuredClone(tc1) }), timestamp: T1,
  });
  assert.equal(resSame.grade, res1.grade);
  assert.equal(taskState.attempts.length, 1);
  assert.deepEqual(taskCard.review, taskReview1);

  const tc2 = makeTaskCheck({ satisfied: 2, missing: 0, summary: 'All fixed' });
  const resChanged = commitRubricGrade(taskState, {
    ref: { deckId: 'd1', cardId: 't1' }, runId: 'rTask', answer: 'patch v1',
    grading: makeGrading('t1', { total: 4, max: 4, grade: 4, taskCheck: tc2 }), timestamp: T2,
  });
  assert.equal(taskState.attempts.length, 2);
  assert.equal(resChanged.grade, 4);
  assert.equal(taskEntry.feedback.correct, true);
  assert.equal(taskEntry.feedback.taskCheck.summary, 'All fixed');
});

/* ---------- 6. Grade caps, staleSnapshot, gradedElapsedMs, and left/on-screen miss split ---------- */

test('commitRubricGrade applies fragmentsOnly cap and taskAllSatisfied floor/ceiling', () => {
  const openCard = makeCard({ id: 'c1' });
  const openEntry = makeEntry(openCard);
  const openState = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [openCard] }], runs: [makeRun([openEntry])] });

  const fragRes = commitRubricGrade(openState, {
    ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'quorum, term, heartbeat',
    grading: makeGrading('c1', { total: 5, max: 5 }),
    correction: { fragmentsOnly: true, keywordExpansion: 'Connect terms into a causal flow.' },
    timestamp: T0,
  });
  assert.equal(fragRes.grade, 2);
  assert.equal(openEntry.feedback.correct, false);
  assert.equal(openEntry.feedback.correction.fragmentsOnly, true);

  const tPass = makeCard({ id: 'tPass', kind: 'task' });
  const tFail = makeCard({ id: 'tFail', kind: 'task' });
  const ePass = makeEntry(tPass);
  const eFail = makeEntry(tFail);
  const tState = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [tPass, tFail] }], runs: [makeRun([ePass, eFail])] });

  const passRes = commitRubricGrade(tState, {
    ref: { deckId: 'd1', cardId: 'tPass' }, runId: 'r1', answer: 'complete solution',
    grading: makeGrading('tPass', { total: 1, max: 5, grade: 1, taskCheck: makeTaskCheck({ satisfied: 2, missing: 0 }) }),
    timestamp: T0,
  });
  assert.equal(passRes.grade, 3);
  assert.equal(ePass.feedback.correct, true);
  assert.equal(ePass.revealed, true);

  const failRes = commitRubricGrade(tState, {
    ref: { deckId: 'd1', cardId: 'tFail' }, runId: 'r1', answer: 'partial solution',
    grading: makeGrading('tFail', { total: 5, max: 5, grade: 5, taskCheck: makeTaskCheck({ satisfied: 1, missing: 1 }) }),
    timestamp: T0,
  });
  assert.equal(failRes.grade, 2);
  assert.equal(eFail.feedback.correct, false);
  assert.equal(eFail.revealed, false);
});

test('commitRubricGrade staleSnapshot marks updatedAfterOpening and skips FSRS, tail retry, correctionPending, and prereq credit', () => {
  const pre = makeCard({ id: 'p1', review: dueReview() });
  const preBefore = structuredClone(pre.review);
  const cardLeftMiss = makeCard({ id: 'cLeftMiss', review: dueReview() });
  const cardOnScreenMiss = makeCard({ id: 'cScreenMiss', review: dueReview() });
  const cardPass = makeCard({ id: 'cPass', requires: [{ deckId: 'd1', cardId: 'p1' }], review: dueReview() });
  const leftBefore = structuredClone(cardLeftMiss.review);
  const screenBefore = structuredClone(cardOnScreenMiss.review);
  const passBefore = structuredClone(cardPass.review);

  const eLeftMiss = makeEntry(cardLeftMiss);
  const eOnScreenMiss = makeEntry(cardOnScreenMiss);
  const ePass = makeEntry(cardPass);
  const run = makeRun([eLeftMiss, eOnScreenMiss, ePass], { index: 1 }); // eLeftMiss off-screen, eOnScreenMiss on-screen
  const leftDigest = rubricDigest(eLeftMiss.card);
  cardLeftMiss.prompt = 'Edited left miss prompt after round opened';
  cardOnScreenMiss.prompt = 'Edited on-screen miss prompt after round opened';
  cardPass.prompt = 'Edited pass prompt after round opened';

  const state = makeState({
    decks: [{ id: 'd1', title: 'Deck', cards: [pre, cardLeftMiss, cardOnScreenMiss, cardPass] }],
    runs: [run],
  });

  // Off-screen stale miss skips correctionPending and FSRS mutation.
  const leftRes = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'cLeftMiss' }, runId: 'r1', answer: 'weak answer',
    grading: makeGrading('cLeftMiss', { total: 0, max: 5 }), expectedDigest: leftDigest, timestamp: T0,
  });
  assert.equal(leftRes.updatedAfterOpening, true);
  assert.equal(leftRes.correctionPending, undefined);
  assert.equal(eLeftMiss.feedback.updatedAfterOpening, true);
  assert.equal(eLeftMiss.feedback.correctionPending, undefined);
  assert.deepEqual(cardLeftMiss.review, leftBefore);

  // On-screen stale miss skips tail retry (lib/rubric-grading.js:310) and FSRS mutation.
  const screenRes = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'cScreenMiss' }, runId: 'r1', answer: 'wrong on screen',
    grading: makeGrading('cScreenMiss', { total: 0, max: 5 }), timestamp: T0,
  });
  assert.equal(screenRes.updatedAfterOpening, true);
  assert.equal(eOnScreenMiss.feedback.retryQueued, undefined);
  assert.deepEqual(cardOnScreenMiss.review, screenBefore);
  assert.equal(run.entries.length, 3);

  // Stale pass skips FSRS mutation and prerequisite credit.
  const passRes = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'cPass' }, runId: 'r1', answer: 'strong answer',
    grading: makeGrading('cPass', { total: 5, max: 5 }), timestamp: T0,
  });
  assert.equal(passRes.updatedAfterOpening, true);
  assert.equal(passRes.credited, undefined);
  assert.deepEqual(cardPass.review, passBefore);
  assert.deepEqual(pre.review, preBefore);
  assert.equal(state.attempts.filter((a) => a.implicit).length, 0);
});

test('commitRubricGrade computes gradedElapsedMs for exam timings and practice grading.since clamped >= 0', () => {
  const [cMeasured, cUnmeasured, cPrac, cClamp] = ['em1', 'em2', 'pr1', 'pr2'].map((id) => makeCard({ id }));
  const examRun = makeRun(
    [makeEntry(cMeasured, { response: 'ans1' }), makeEntry(cUnmeasured, { response: 'ans2' })],
    { id: 'rExam', mode: 'exam', submittedAt: T0, timings: { perQuestion: { em1: 42150.4, em2: 0 } } },
  );
  const pracRun = makeRun([
    makeEntry(cPrac, { startedAt: Date.parse('2026-02-01T09:59:50.000Z'), grading: { taskId: 'g1', since: '2026-02-01T09:59:57.500Z' } }),
    makeEntry(cClamp, { startedAt: Date.parse('2026-02-01T10:00:10.000Z'), grading: { taskId: 'g2', since: '2026-02-01T10:00:02.000Z' } }),
  ], { id: 'rPrac', mode: 'practice' });
  const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [cMeasured, cUnmeasured, cPrac, cClamp] }], runs: [examRun, pracRun] });

  commitRubricGrade(state, { ref: { deckId: 'd1', cardId: 'em1' }, runId: 'rExam', answer: 'ans1', grading: makeGrading('em1'), timestamp: T0 });
  commitRubricGrade(state, { ref: { deckId: 'd1', cardId: 'em2' }, runId: 'rExam', answer: 'ans2', grading: makeGrading('em2'), timestamp: T0 });
  commitRubricGrade(state, { ref: { deckId: 'd1', cardId: 'pr1' }, runId: 'rPrac', answer: 'p1', grading: makeGrading('pr1'), timestamp: T0 });
  commitRubricGrade(state, { ref: { deckId: 'd1', cardId: 'pr2' }, runId: 'rPrac', answer: 'p2', grading: makeGrading('pr2'), timestamp: T0 });

  assert.equal(state.attempts[0].elapsed_ms, 42150);
  assert.equal(Object.hasOwn(state.attempts[1], 'elapsed_ms'), false);
  assert.equal(state.attempts[2].elapsed_ms, 7500);
  assert.equal(state.attempts[3].elapsed_ms, 0);
  assert.equal(pracRun.entries[0].grading, undefined);
});

test('commitRubricGrade splits off-screen left miss (correctionPending) vs on-screen miss (tail retry)', () => {
  const cLeft = makeCard({ id: 'cLeft' });
  const cOnScreen = makeCard({ id: 'cOnScreen' });
  const eLeft = makeEntry(cLeft);
  const eOnScreen = makeEntry(cOnScreen);
  const run = makeRun([eLeft, eOnScreen], { index: 1 });
  const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [cLeft, cOnScreen] }], runs: [run] });

  const leftRes = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'cLeft' }, runId: 'r1', answer: 'wrong',
    grading: makeGrading('cLeft', { total: 0, max: 5 }), timestamp: T0,
  });
  assert.equal(leftRes.correctionPending, true);
  assert.equal(eLeft.feedback.correctionPending, true);
  assert.equal(run.entries.length, 2);

  const onScreenRes = commitRubricGrade(state, {
    ref: { deckId: 'd1', cardId: 'cOnScreen' }, runId: 'r1', answer: 'also wrong',
    grading: makeGrading('cOnScreen', { total: 1, max: 5 }), timestamp: T0,
  });
  assert.equal(onScreenRes.correctionPending, undefined);
  assert.equal(eOnScreen.feedback.correctionPending, undefined);
  assert.equal(eOnScreen.feedback.retryQueued, true);
  assert.equal(run.entries.length, 3);
  assert.equal(run.entries[2].retry, true);
  assert.equal(run.entries[2].card.id, 'cOnScreen');
});

/* ---------- 7. settlePrerequisiteCredit lifecycle ---------- */

test('settlePrerequisiteCredit suppresses credit for assisted, unknown unseenStatus, retry, staleSnapshot, and similarFor', () => {
  const cases = [
    { name: 'assistance.used', entryPatch: { assistance: { hintUsed: true } } },
    { name: 'unseenStatus unknown', entryPatch: { assistance: { unseenStatus: 'unknown' } } },
    { name: 'entry.retry', entryPatch: { retry: true } },
    { name: 'staleSnapshot', mutateLive: (card) => { card.prompt = 'Edited prompt'; } },
    { name: 'run.similarFor', runPatch: { similarFor: { deckId: 'd1', cardId: 'orig' } } },
  ];

  for (const scenario of cases) {
    const pre = makeCard({ id: 'p1', review: dueReview() });
    const preBefore = structuredClone(pre.review);
    const dep = makeCard({ id: 'c1', requires: [{ deckId: 'd1', cardId: 'p1' }] });
    const entry = makeEntry(dep, scenario.entryPatch || {});
    if (scenario.mutateLive) scenario.mutateLive(dep);
    const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [pre, dep] }], runs: [makeRun([entry], scenario.runPatch || {})] });

    const res = commitRubricGrade(state, {
      ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'Complete answer',
      grading: makeGrading('c1'), timestamp: T0,
    });
    assert.equal(res.credited, undefined, `expected suppression for ${scenario.name}`);
    assert.deepEqual(pre.review, preBefore, `prereq review unchanged for ${scenario.name}`);
    assert.equal(state.attempts.filter((a) => a.implicit).length, 0, `no implicit attempt for ${scenario.name}`);
  }
});

test('settlePrerequisiteCredit credits once, revokes untouched prereq review, and preserves subsequently reviewed prereq', () => {
  const makeFixture = () => {
    const pre = makeCard({ id: 'p1', review: dueReview() });
    const dep = makeCard({ id: 'c1', requires: [{ deckId: 'd1', cardId: 'p1' }] });
    const entry = makeEntry(dep);
    const run = makeRun([entry]);
    const state = makeState({ decks: [{ id: 'd1', title: 'Deck', cards: [pre, dep] }], runs: [run] });
    return { pre, preBefore: structuredClone(pre.review), entry, run, state };
  };

  // Case A: credits once, repeated settle is a no-op, revoking restores untouched prereq review.
  const a = makeFixture();
  const res = commitRubricGrade(a.state, {
    ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'Complete answer',
    grading: makeGrading('c1'), timestamp: T0,
  });
  assert.equal(res.credited, 1);
  assert.equal(a.entry.prerequisitesCredited, true);
  assert.equal(a.entry.creditedAt, T0);
  assert.notDeepEqual(a.pre.review, a.preBefore);
  assert.equal(a.state.attempts.filter((item) => item.implicit).length, 1);

  assert.equal(settlePrerequisiteCredit(a.state, { run: a.run, entry: a.entry, deckId: 'd1', cardId: 'c1', eligible: true, timestamp: T1 }), 0);
  assert.equal(a.state.attempts.filter((item) => item.implicit).length, 1);

  assert.equal(settlePrerequisiteCredit(a.state, { run: a.run, entry: a.entry, deckId: 'd1', cardId: 'c1', eligible: false, timestamp: T1 }), 0);
  assert.equal(a.state.attempts.filter((item) => item.implicit).length, 0);
  assert.equal(a.entry.prerequisitesCredited, undefined);
  assert.equal(a.entry.creditedAt, undefined);
  assert.equal(a.entry.feedback.credited, 0);
  assert.deepEqual(a.pre.review, a.preBefore);

  // Case B: prerequisite reviewed again afterward — revoking removes implicit attempt but preserves later review.
  const b = makeFixture();
  commitRubricGrade(b.state, {
    ref: { deckId: 'd1', cardId: 'c1' }, runId: 'r1', answer: 'Complete answer',
    grading: makeGrading('c1'), timestamp: T0,
  });
  const laterReview = { ...structuredClone(b.pre.review), due_at: '2026-03-15T10:00:00.000Z', reps: 9 };
  b.pre.review = structuredClone(laterReview);

  settlePrerequisiteCredit(b.state, { run: b.run, entry: b.entry, deckId: 'd1', cardId: 'c1', eligible: false, timestamp: T1 });
  assert.equal(b.state.attempts.filter((item) => item.implicit).length, 0);
  assert.equal(b.entry.prerequisitesCredited, undefined);
  assert.deepEqual(b.pre.review, laterReview);
});
