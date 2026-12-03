import test from 'node:test';
import assert from 'node:assert/strict';
import { createStudySession, assertScopeAllowed } from '../lib/study-session.js';
import { saveGuidedQA } from '../lib/guided-qa.js';
import { checkQuestionRequest } from '../lib/guided-question-prep.js';

function makeCrossCourseState() {
  return {
    courses: [
      { id: 'c-intro', name: 'Intro' },
      { id: 'c-intro-ch1', name: 'Intro / Ch1' },
      { id: 'c-intro-sibling', name: 'Intro Lab' },
      { id: 'c-adv', name: 'Adv' },
    ],
    sources: [
      { id: 's-intro', courses: ['Intro'], text: 'Intro source content' },
      { id: 's-child', courses: ['Intro / Ch1'], text: 'Intro chapter 1 source content' },
      { id: 's-uncat', courses: [], text: 'Uncategorized source content' },
      { id: 's-adv', courses: ['Adv'], text: 'Advanced quantum mechanics derivation' },
      { id: 's-legacy-adv', course: 'Adv', text: 'Legacy single-course source' },
      { id: 's-sibling', courses: ['Intro Lab'], text: 'Sibling prefix course source' },
    ],
    decks: [
      {
        id: 'd-intro',
        course: 'Intro',
        cards: [{ id: 'q-intro', prompt: 'Intro Q', answer: 'Intro A', followups: [] }],
      },
      {
        id: 'd-child',
        course: 'Intro / Ch1',
        cards: [{ id: 'q-child', prompt: 'Child Q', answer: 'Child A', followups: [] }],
      },
      {
        id: 'd-uncat',
        course: '',
        cards: [{ id: 'q-uncat', prompt: 'Uncat Q', answer: 'Uncat A', followups: [] }],
      },
      {
        id: 'd-adv',
        course: 'Adv',
        cards: [{ id: 'q-adv', prompt: 'Adv Q', answer: 'Adv A', followups: [] }],
      },
      {
        id: 'd-folder-adv',
        folder: 'Adv',
        cards: [{ id: 'q-folder-adv', prompt: 'Folder Adv Q', answer: 'Folder Adv A', followups: [] }],
      },
      {
        id: 'd-courseid-adv',
        courseId: 'c-adv',
        cards: [{ id: 'q-courseid-adv', prompt: 'CourseId Adv Q', answer: 'CourseId Adv A', followups: [] }],
      },
      {
        id: 'd-courseid-intro',
        courseId: 'c-intro',
        cards: [{ id: 'q-courseid-intro', prompt: 'CourseId Intro Q', answer: 'CourseId Intro A', followups: [] }],
      },
      {
        id: 'd-sibling',
        course: 'Intro Lab',
        cards: [{ id: 'q-sibling', prompt: 'Sibling Q', answer: 'Sibling A', followups: [] }],
      },
    ],
    studySessions: [],
  };
}

test('createStudySession rejects cross-course source, deck, card, and topic scope items (HB-3)', () => {
  const state = makeCrossCourseState();
  const rejectedScopes = [
    [{ kind: 'source', id: 's-adv' }],
    [{ kind: 'source', id: 's-legacy-adv' }],
    [{ kind: 'source', id: 's-sibling' }],
    [{ kind: 'deck', id: 'd-adv' }],
    [{ kind: 'deck', id: 'd-folder-adv' }],
    [{ kind: 'deck', id: 'd-courseid-adv' }],
    [{ kind: 'deck', id: 'd-sibling' }],
    [{ kind: 'card', deckId: 'd-adv', cardId: 'q-adv' }],
    [{ kind: 'card', deckId: 'd-adv', id: 'q-adv' }],
    [{ kind: 'card', deckId: 'd-courseid-adv', cardId: 'q-courseid-adv' }],
    [{ kind: 'card', id: 'q-adv' }],
    [{ kind: 'card', id: 'q-courseid-adv' }],
    [{ kind: 'card', id: 'q-sibling' }],
    [{ kind: 'topic', course: 'Adv' }],
    [{ kind: 'topic', course: 'Intro Lab' }],
  ];

  for (const scope of rejectedScopes) {
    assert.throws(
      () => createStudySession(state, { courseId: 'Intro', scope }),
      { code: 'study-scope-denied' },
      `Expected cross-course scope ${JSON.stringify(scope)} to be rejected`,
    );
  }
});

test('createStudySession rejects non-existent source, deck, and card IDs when state lists are present', () => {
  const state = makeCrossCourseState();
  const missingScopes = [
    [{ kind: 'source', id: 's-missing' }],
    [{ kind: 'deck', id: 'd-missing' }],
    [{ kind: 'card', deckId: 'd-missing', cardId: 'q-intro' }],
    [{ kind: 'card', deckId: 'd-intro', cardId: 'q-missing' }],
    [{ kind: 'card', deckId: 'd-intro', id: 'q-adv' }],
    [{ kind: 'card', id: 'q-missing' }],
    [{ kind: 'card' }],
  ];

  for (const scope of missingScopes) {
    assert.throws(
      () => createStudySession(state, { courseId: 'Intro', scope }),
      { code: 'study-scope-denied' },
      `Expected missing-resource scope ${JSON.stringify(scope)} to be rejected`,
    );
  }
});

test('createStudySession accepts valid in-course, child-course, uncategorized, card-shape, and topic items', () => {
  const state = makeCrossCourseState();
  const session = createStudySession(state, {
    courseId: 'c-intro',
    scope: [
      { kind: 'source', id: 's-intro' },
      { kind: 'source', id: 's-child' },
      { kind: 'source', id: 's-uncat' },
      { kind: 'deck', id: 'd-intro' },
      { kind: 'deck', id: 'd-child' },
      { kind: 'deck', id: 'd-uncat' },
      { kind: 'deck', id: 'd-courseid-intro' },
      { kind: 'card', deckId: 'd-intro', cardId: 'q-intro' },
      { kind: 'card', deckId: 'd-child', id: 'q-child' },
      { kind: 'card', deckId: 'd-courseid-intro', cardId: 'q-courseid-intro' },
      { kind: 'card', id: 'q-intro' },
      { kind: 'card', id: 'q-child' },
      { kind: 'topic', course: 'Intro' },
      { kind: 'topic', course: 'Intro / Ch1' },
      { kind: 'topic', hid: 'topic-unscoped' },
    ],
  });

  assert.equal(session.courseId, 'c-intro');
  assert.equal(session.scope.length, 15);

  // Minimal state fixture without sources/decks still initializes with empty scope
  const minimal = createStudySession({}, { courseId: 'Intro' });
  assert.equal(minimal.courseId, 'Intro');
  assert.deepEqual(minimal.scope, []);
});

test('assertScopeAllowed blocks persisted sessions with cross-course scope in saveGuidedQA and checkQuestionRequest', () => {
  const state = makeCrossCourseState();
  const persistedSession = {
    id: 'sess-tampered',
    courseId: 'Intro',
    status: 'active',
    scope: [
      { kind: 'source', id: 's-adv' },
      { kind: 'deck', id: 'd-adv' },
      { kind: 'card', deckId: 'd-adv', cardId: 'q-adv' },
      { kind: 'card', id: 'q-adv' },
    ],
    settings: { allowNewQuestions: true, autoOrganizeQA: true },
  };
  state.studySessions.push(persistedSession);

  assert.throws(
    () => assertScopeAllowed(persistedSession, { kind: 'source', id: 's-adv' }, state),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(persistedSession, { kind: 'deck', id: 'd-adv' }, state),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(persistedSession, { kind: 'card', deckId: 'd-adv', cardId: 'q-adv' }, state),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(persistedSession, { kind: 'card', id: 'q-adv' }, state),
    { code: 'study-scope-denied' },
  );

  assert.throws(
    () => checkQuestionRequest(state, {
      sessionId: persistedSession.id,
      deckId: 'd-adv',
      sourceIds: ['s-intro'],
      kind: 'quiz',
    }),
    { code: 'study-scope-denied' },
  );

  assert.throws(
    () => checkQuestionRequest(state, {
      sessionId: persistedSession.id,
      deckId: 'd-intro',
      sourceIds: ['s-adv'],
      kind: 'quiz',
    }),
    { code: 'study-scope-denied' },
  );

  assert.throws(
    () => saveGuidedQA(state, {
      sessionId: persistedSession.id,
      target: { deckId: 'd-adv', cardId: 'q-adv' },
      question: 'Should be blocked?',
      answerMarkdown: 'Yes.',
    }),
    { code: 'study-scope-denied' },
  );

  assert.equal(state.decks.find(d => d.id === 'd-adv').cards[0].followups.length, 0);
});

test('assertScopeAllowed preserves minimal-fixture fallback and uncategorized/no-course session rules', () => {
  // Minimal state omitting sources/decks falls back to session.scope
  const minimalSession = {
    id: 'sess-min',
    courseId: 'Intro',
    scope: [
      { kind: 'source', id: 's-1' },
      { kind: 'deck', id: 'd-1' },
      { kind: 'card', deckId: 'd-1', id: 'q-1' },
    ],
  };
  assert.equal(assertScopeAllowed(minimalSession, { kind: 'source', id: 's-1' }, {}), true);
  assert.equal(assertScopeAllowed(minimalSession, { kind: 'deck', id: 'd-1' }, {}), true);
  assert.equal(assertScopeAllowed(minimalSession, { kind: 'card', deckId: 'd-1', cardId: 'q-1' }, {}), true);
  assert.throws(
    () => assertScopeAllowed(minimalSession, { kind: 'card', deckId: 'd-other', cardId: 'q-1' }, {}),
    { code: 'study-scope-denied' },
  );

  // Uncategorized / no-course session permits uncategorized resources and blocks course-owned ones
  const state = makeCrossCourseState();
  const noCourseSession = { id: 'sess-none', courseId: '', scope: [] };
  assert.equal(assertScopeAllowed(noCourseSession, { kind: 'source', id: 's-uncat' }, state), true);
  assert.equal(assertScopeAllowed(noCourseSession, { kind: 'deck', id: 'd-uncat' }, state), true);
  assert.equal(assertScopeAllowed(noCourseSession, { kind: 'card', deckId: 'd-uncat', cardId: 'q-uncat' }, state), true);
  assert.throws(
    () => assertScopeAllowed(noCourseSession, { kind: 'source', id: 's-adv' }, state),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(noCourseSession, { kind: 'deck', id: 'd-adv' }, state),
    { code: 'study-scope-denied' },
  );

  // Deck identified only by courseId must still be rejected when state.courses is omitted
  const noCoursesArrayState = {
    decks: [
      { id: 'd-courseid-only-adv', courseId: 'Adv', cards: [{ id: 'q-only-adv' }] },
      { id: 'd-ws-uncat', course: '   ', cards: [{ id: 'q-ws' }] },
    ],
    sources: [{ id: 's-ws-uncat', courses: ['   '], text: 'Whitespace-only source' }],
  };
  assert.throws(
    () => createStudySession(noCoursesArrayState, { courseId: 'Intro', scope: [{ kind: 'deck', id: 'd-courseid-only-adv' }] }),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(
      { id: 'sess-courseid', courseId: 'Intro', scope: [{ kind: 'deck', id: 'd-courseid-only-adv' }] },
      { kind: 'deck', id: 'd-courseid-only-adv' },
      noCoursesArrayState,
    ),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(
      { id: 'sess-courseid', courseId: 'Intro', scope: [{ kind: 'card', deckId: 'd-courseid-only-adv', cardId: 'q-only-adv' }] },
      { kind: 'card', deckId: 'd-courseid-only-adv', cardId: 'q-only-adv' },
      noCoursesArrayState,
    ),
    { code: 'study-scope-denied' },
  );

  // Whitespace-only course strings normalize to uncategorized
  assert.equal(assertScopeAllowed({ courseId: 'Intro', scope: [] }, { kind: 'deck', id: 'd-ws-uncat' }, noCoursesArrayState), true);
  assert.equal(assertScopeAllowed({ courseId: 'Intro', scope: [] }, { kind: 'source', id: 's-ws-uncat' }, noCoursesArrayState), true);

  // Malformed/null entries in persisted session.scope throw coded study-scope-denied, never TypeError
  const malformedSession = { id: 'sess-malformed', courseId: 'Intro', scope: [null, undefined] };
  assert.throws(
    () => assertScopeAllowed(malformedSession, { kind: 'source', id: 's-1' }, {}),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(malformedSession, { kind: 'deck', id: 'd-1' }, {}),
    { code: 'study-scope-denied' },
  );
  assert.throws(
    () => assertScopeAllowed(malformedSession, { kind: 'card', deckId: 'd-1', cardId: 'q-1' }, {}),
    { code: 'study-scope-denied' },
  );
});
