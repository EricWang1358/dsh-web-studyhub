import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCompactScene, MAX_SCENE_PROMPT_CHARS } from '../lib/study-scene.js';
import { projectTrapLedger } from '../lib/contexts/study/trap-projection.js';

test('buildCompactScene produces bounded compact scene under 4KB', () => {
  const longPrompt = 'Long question '.repeat(100);
  const session = {
    id: 'sess-1',
    courseId: 'Math',
    version: 2,
    status: 'active',
    scope: [{ kind: 'source', id: 's1' }],
    goal: { title: 'Limits and Derivatives', checkItems: [{ id: 'item-1', title: 'Limit Definition' }] },
    settings: { allowNewQuestions: true, autoOrganizeQA: true, allowNoteEdits: false },
    focus: { kind: 'card', id: 'c1', runId: 'r1', deckId: 'd1' },
    returnPath: [],
    artifactRefs: [],
  };

  const runs = [
    {
      id: 'r1',
      deckId: 'd1',
      index: 0,
      queueVersion: 1,
      entries: [
        {
          card: {
            id: 'c1',
            prompt: longPrompt,
            kind: 'quiz',
            topic: 'Calculus',
            options: [
              { id: 'o1', text: 'Opt 1', correct: true },
              { id: 'o2', text: 'Opt 2', correct: false },
            ],
            followups: Array.from({ length: 20 }, (_, i) => ({
              id: `qa-${i}`,
              question: `Question ${i}`,
              at: Date.now() - i * 1000,
            })),
          },
          revealed: false,
          draft: { text: 'my draft answer' },
          assistance: { hintUsed: true },
        },
      ],
    },
  ];

  const attempts = Array.from({ length: 50 }, (_, i) => ({
    id: `att-${i}`,
    quiz_id: 'c1',
    timestamp: 1000 + i * 100,
    correct: i % 2 === 0,
    grade: i % 2 === 0 ? 4 : 1,
    assistance: { used: false },
  }));

  const viewState = {
    studySessions: [session],
    runs,
    attempts,
  };

  const scene = buildCompactScene(viewState, { sessionId: 'sess-1' });

  assert.equal(scene.unchanged, false);
  assert.ok(scene.session);
  assert.equal(scene.session.id, 'sess-1');

  // Assert prompt truncation
  assert.equal(scene.focusObject.truncated, true);
  assert.ok(scene.focusObject.prompt.length <= MAX_SCENE_PROMPT_CHARS + 3);

  // Assert options masking when revealed is false
  assert.equal(scene.focusObject.revealed, false);
  for (const opt of scene.focusObject.options) {
    assert.equal(opt.correct, undefined);
  }

  // Assert recent attempts capped at 5
  assert.equal(scene.recentAttempts.length, 5);

  // Assert related QA references capped
  assert.ok(scene.relatedQARefs.length <= 5);

  // Assert serialized JSON size <= 4096 bytes (4 KB)
  const json = JSON.stringify(scene);
  assert.ok(json.length <= 4096, `Scene payload exceeded 4KB: length is ${json.length}`);
});

test('buildCompactScene short-circuits when sinceFingerprint matches', () => {
  const session = {
    id: 'sess-1',
    version: 1,
    status: 'active',
  };
  const viewState = {
    studySessions: [session],
    runs: [],
    attempts: [],
  };

  const first = buildCompactScene(viewState);
  assert.equal(first.unchanged, false);
  assert.ok(first.fingerprint);

  const second = buildCompactScene(viewState, { sinceFingerprint: first.fingerprint });
  assert.equal(second.unchanged, true);
  assert.equal(second.fingerprint, first.fingerprint);
  assert.equal(second.focusObject, undefined);
});

test('#1825: buildCompactScene isolates attempts and trapLedger by deckId while keeping legacy no-deckId fallback', () => {
  const cardB = {
    id: 'q1',
    kind: 'quiz',
    topic: 'OS',
    prompt: 'Deck B question q1',
    options: [
      { id: 'opt-a', text: 'Right B', correct: true },
      { id: 'opt-b', text: 'Wrong B', correct: false },
    ],
  };
  const session = {
    id: 'sess-b',
    courseId: 'OS',
    version: 1,
    status: 'active',
    focus: { kind: 'card', id: 'q1', runId: 'run-b', deckId: 'deck-b' },
  };
  const runs = [
    {
      id: 'run-b',
      deckId: 'deck-b',
      index: 0,
      queueVersion: 1,
      entries: [{ deckId: 'deck-b', card: cardB, revealed: false }],
    },
  ];
  const deckAAttempts = [
    {
      id: 'att-a-fail',
      deckId: 'deck-a',
      quiz_id: 'q1',
      timestamp: 1000,
      correct: false,
      grade: 1,
      selected: ['opt-b'],
      feedback: { selected: ['opt-b'] },
      errorReason: 'condition',
      thinkingNote: 'Deck A trap note that must not leak into Deck B',
      assistance: { used: false },
    },
    {
      id: 'att-a-pass',
      deckId: 'deck-a',
      quiz_id: 'q1',
      timestamp: 2000,
      correct: true,
      grade: 4,
      feedback: { selected: ['opt-a'] },
      assistance: { used: false },
    },
  ];

  // 1) Deck B has no attempts yet: Deck A's q1 attempts must NEVER leak into recentAttempts or trapLedger.
  const emptyScene = buildCompactScene({
    studySessions: [session],
    runs,
    attempts: deckAAttempts,
  }, { sessionId: 'sess-b' });

  assert.deepEqual(emptyScene.recentAttempts, []);
  assert.equal(emptyScene.trapLedger.failedCount, 0);
  assert.equal(emptyScene.trapLedger.latestErrorReason, undefined);
  assert.equal(emptyScene.trapLedger.thinkingNotes, undefined);
  assert.equal(emptyScene.trapLedger.wrongChoices, undefined);
  assert.equal(emptyScene.trapLedger.hasTraps, false);

  // 2) Legacy attempt lacking deckId still matches Deck B, and Deck B's own attempts match + sanitize before reveal.
  const mixedAttempts = [
    ...deckAAttempts,
    {
      id: 'att-legacy',
      quiz_id: 'q1',
      timestamp: 3000,
      correct: false,
      grade: 1,
      feedback: { selected: ['opt-a', 'opt-b'] },
      errorReason: 'concept',
      thinkingNote: 'Legacy attempt without deckId',
      assistance: { used: false },
    },
    {
      id: 'att-b-pass',
      deckId: 'deck-b',
      quiz_id: 'q1',
      timestamp: 4000,
      correct: true,
      grade: 4,
      feedback: { selected: ['opt-a'] },
      assistance: { used: false },
    },
  ];
  const mixedScene = buildCompactScene({
    studySessions: [session],
    runs,
    attempts: mixedAttempts,
  }, { sessionId: 'sess-b' });

  assert.deepEqual(mixedScene.recentAttempts.map((a) => a.id), ['att-legacy', 'att-b-pass']);
  assert.deepEqual(mixedScene.recentAttempts[0].selected, ['opt-b'], 'unrevealed legacy attempt strips correct opt-a');
  assert.equal(mixedScene.recentAttempts[1].selected, null, 'unrevealed passing attempt strips selected');
  assert.equal(mixedScene.trapLedger.failedCount, 1);
  assert.equal(mixedScene.trapLedger.latestErrorReason, 'concept');
  assert.deepEqual(mixedScene.trapLedger.thinkingNotes, ['Legacy attempt without deckId']);
});

test('#1455-1 legacy choices are read from the matching answered entry without exposing a correct option', () => {
  const card = { id: 'q1', kind: 'multi', prompt: 'Pick the correct answers', options: [
    { id: 'right', text: 'Right choice', correct: true },
    { id: 'wrong', text: 'Wrong choice', correct: false },
    { id: 'other', text: 'Other choice', correct: false },
  ] };
  const oldRun = {
    id: 'old', index: 0, closedAt: '2026-11-29T09:00:00Z', entries: [
      { card, deckId: 'another', feedback: { selected: ['other'] } },
      { card, deckId: 'target', feedback: { selected: ['right', 'wrong', 'unknown-option'] }, lastAttemptId: 'failed' },
      { card, deckId: 'target', retry: true, feedback: { selected: ['other'] } },
    ],
  };
  const currentRun = { id: 'current', deckId: 'target', index: 0, entries: [{ card, revealed: false }] };
  const attempt = { id: 'failed', deckId: 'target', quiz_id: 'q1', runId: 'old', entryIndex: 0, grade: 1, timestamp: 1000 };
  const state = { runs: [oldRun, currentRun], attempts: [attempt] };
  const before = buildCompactScene(state);
  assert.deepEqual(before.recentAttempts[0].selected, ['wrong']);
  assert.deepEqual(before.trapLedger.wrongChoices, ['Wrong choice']);
  assert.deepEqual(projectTrapLedger(state, { card, deckId: 'target' }).cue.wrongChoices, ['Wrong choice']);
  assert.ok(Buffer.byteLength(JSON.stringify(before), 'utf8') <= 4096);
  Object.assign(attempt, { thinkingNote: 'Changed my mind', errorReasonUpdatedAt: '2026-11-29T09:30:00Z' });
  const refreshed = buildCompactScene(state, { sinceFingerprint: before.fingerprint });
  assert.deepEqual(refreshed.trapLedger.thinkingNotes, ['Changed my mind']);
  currentRun.entries[0].revealed = true;
  assert.deepEqual(buildCompactScene(state).recentAttempts[0].selected, ['right', 'wrong', 'unknown-option']);
  attempt.selected = ['other'];
  assert.deepEqual(buildCompactScene(state).recentAttempts[0].selected, ['other']);
});

test('#1825: buildCompactScene reads updated cloze.text and reveals updated cloze.answers only when canRevealAnswer', () => {
  const clozeCard = {
    id: 'cl-1',
    kind: 'cloze',
    topic: 'Memory',
    prompt: 'STALE_CLOZE_PROMPT',
    answer: 'STALE_CLOZE_ANSWER',
    explanation: 'TLB caches VPN to PFN translations.',
    cloze: {
      text: 'The {{b1}} caches recent {{b2}} translations.',
      answers: [
        { id: 'b1', value: 'TLB' },
        { id: 'b2', value: 'page-table' },
      ],
    },
  };
  const makeState = (revealed, mode = 'path') => ({
    studySessions: [{
      id: 'sess-cl',
      courseId: 'OS',
      version: 1,
      status: 'active',
      focus: { kind: 'card', id: 'cl-1', runId: 'run-cl', deckId: 'deck-cl' },
    }],
    runs: [{
      id: 'run-cl',
      deckId: 'deck-cl',
      mode,
      index: 0,
      queueVersion: 1,
      entries: [{ deckId: 'deck-cl', card: clozeCard, revealed }],
    }],
    attempts: [],
  });

  // Before reveal: updated cloze.text appears in prompt, answers NEVER leak.
  const unrevealed = buildCompactScene(makeState(false), { sessionId: 'sess-cl' });
  assert.equal(unrevealed.focusObject.prompt, 'The {{b1}} caches recent {{b2}} translations.');
  assert.equal(unrevealed.focusObject.answer, undefined);
  const unrevealedJson = JSON.stringify(unrevealed);
  assert.ok(!unrevealedJson.includes('TLB'), 'unrevealed cloze scene must not leak b1 answer');
  assert.ok(!unrevealedJson.includes('page-table'), 'unrevealed cloze scene must not leak b2 answer');
  assert.ok(!unrevealedJson.includes('STALE_CLOZE_PROMPT'), 'stale prompt must not appear when cloze.text is set');

  // Hint tier before reveal & active exam with releaseAnswer: still NEVER leak cloze.answers.
  const hintScene = buildCompactScene(makeState(false), { sessionId: 'sess-cl', disclosureTier: 'hint' });
  assert.equal(hintScene.focusObject.answer, undefined);
  assert.ok(!JSON.stringify(hintScene).includes('page-table'));

  const examScene = buildCompactScene(makeState(false, 'exam'), { sessionId: 'sess-cl', releaseAnswer: true });
  assert.equal(examScene.focusObject.answer, undefined);
  assert.ok(!JSON.stringify(examScene).includes('page-table'));

  // After reveal: updated cloze.answers appear cleanly instead of stale card.answer.
  const revealedScene = buildCompactScene(makeState(true), { sessionId: 'sess-cl' });
  assert.equal(revealedScene.focusObject.prompt, 'The {{b1}} caches recent {{b2}} translations.');
  assert.equal(revealedScene.focusObject.answer, 'TLB；page-table');
  assert.ok(!revealedScene.focusObject.answer.includes('STALE_CLOZE_ANSWER'));

  // Fallback: cloze card with empty cloze.text / cloze.answers falls back to card.prompt / card.answer when revealed.
  const fallbackState = makeState(true);
  fallbackState.runs[0].entries[0].card = {
    id: 'cl-2',
    kind: 'cloze',
    topic: 'Memory',
    prompt: 'Fallback cloze prompt',
    answer: 'Fallback cloze answer',
    cloze: { text: '   ', answers: [] },
  };
  const fallbackScene = buildCompactScene(fallbackState, { sessionId: 'sess-cl' });
  assert.equal(fallbackScene.focusObject.prompt, 'Fallback cloze prompt');
  assert.equal(fallbackScene.focusObject.answer, 'Fallback cloze answer');
});
