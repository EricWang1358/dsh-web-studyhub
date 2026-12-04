// Issue #1856 regression suite: deck-scoped (deckId, cardId) keys across TUI views
// 1. ExamRunner (multi-deck written picks and flags, single-deck case answers)
// 2. NoteEditorModal (toggleCard & picked indicator)
// 3. RoundSummary (fallback missedCards lookup)
// 4. wrong-streak-nudge + ReviewView caller (3-wrong consecutive streak across decks)
// Run: node --test tests/issue-1856-deck-scoped-card-keys.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [
  { ExamRunner },
  { NoteEditorModal },
  { RoundSummary },
  streakMod,
  cardRefMod,
  { ReviewView },
  storeMod,
] = await Promise.all([
  import('../src/views/exam/ExamRunner.tsx'),
  import('../src/views/notes/NoteEditorModal.tsx'),
  import('../src/views/review/RoundSummary.tsx'),
  import('../src/views/review/wrong-streak-nudge.ts'),
  import('../src/state/card-ref.ts'),
  import('../src/views/review/ReviewView.tsx'),
  import('../src/state/store.ts'),
]);

const {
  createWrongStreakState,
  recordReviewOutcome,
  shouldTriggerWrongStreakNudge,
} = streakMod;
const { cardRefKey, createDeckScopedCardIndex, sameCardRef } = cardRefMod;
const { useTuiStore } = storeMod;

function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

function createTtyHarness(columns = 120, rows = 36) {
  const stdout = new PassThrough();
  const stdin = new PassThrough();
  Object.assign(stdout, { isTTY: true, columns, rows });
  Object.assign(stdin, { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  let latest = '';
  let all = '';
  stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    latest = text;
    all += text;
  });
  return {
    stdout,
    stdin,
    getLatest: () => stripAnsi(latest),
    getAll: () => stripAnsi(all),
    resetAll: () => {
      all = '';
    },
    async waitFor(pred, timeoutMs = 2500, label = 'condition') {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        const plain = stripAnsi(all);
        if (pred(plain)) return plain;
        await new Promise((r) => setTimeout(r, 15));
      }
      throw new Error(`waitFor(${label}) timed out. Tail:\n${stripAnsi(all).slice(-900)}`);
    },
  };
}

function setAsciiPrefs(lang = 'en') {
  useTuiStore.setState({
    preferences: {
      ...useTuiStore.getState().preferences,
      language: lang,
      asciiMode: true,
      proactiveHints: true,
    },
  });
}

describe('Issue #1856 — ExamRunner picks, flags, and case responses', () => {
  test('written exam isolates picks for deckA/q1 vs deckB/q1 and preserves legacy unscoped fallback', async () => {
    setAsciiPrefs('en');
    const sharedOptions = [
      { id: 'A', text: 'Alpha Choice' },
      { id: 'B', text: 'Beta Choice' },
    ];
    const runAtDeckA = {
      id: 'exam-multi-1',
      mode: 'exam',
      examKinds: 'quiz',
      index: 0,
      total: 2,
      // Mirrors lib/study-state.js publicCard: card itself omits deckId while picks carry deckId.
      card: { id: 'q1', kind: 'single', prompt: 'Deck A Written Stem', options: sharedOptions },
      picks: [
        { deckId: 'deckA', cardId: 'q1', selected: ['A'] },
        { deckId: 'deckB', cardId: 'q1', selected: ['B'] },
      ],
    };

    const tty = createTtyHarness(120, 32);
    const noop = () => {};
    const inst = render(
      React.createElement(ExamRunner, {
        kind: 'written',
        run: runAtDeckA,
        oral: null,
        width: 116,
        height: 30,
        lang: 'en',
        isActive: true,
        busy: false,
        error: null,
        onSelectPick: noop,
        onSaveCaseResponse: noop,
        onJumpWritten: noop,
        onSubmitWritten: noop,
        onSaveOralAnswer: noop,
        onOralFollowup: noop,
        onOralNext: noop,
        onSubmitOral: noop,
        onAbortBack: noop,
      }),
      { stdout: tty.stdout, stdin: tty.stdin, exitOnCtrlC: false, interactive: true },
    );

    try {
      const frameA = await tty.waitFor((s) => s.includes('Deck A Written Stem') && s.includes('Beta Choice'), 2500, 'deckA written frame');
      assert.match(frameA, /\[1\] \* Alpha Choice/, 'deckA/q1 must highlight option A (not overwritten by deckB/q1)');
      assert.match(frameA, /\[2\] o Beta Choice/, 'deckA/q1 must not cross-highlight deckB/q1 option B');

      // Flag deckA/q1 -> navigator strip should flag ONLY #1, not #2 (deckB/q1)
      tty.resetAll();
      tty.stdin.write('f');
      const flaggedFrame = await tty.waitFor((s) => s.includes('Flagged'), 2500, 'deckA flagged');
      assert.match(flaggedFrame, /1!/, 'deckA/q1 (#1) should be flagged');
      assert.match(flaggedFrame, /2\*/, 'deckB/q1 (#2) must stay answered (*), NOT flagged (!)');

      // Unanswered deckB/q1 must NOT cross-highlight deckA/q1 pick
      tty.resetAll();
      const runAtUnansweredDeckB = {
        ...runAtDeckA,
        index: 1,
        card: { id: 'q1', kind: 'single', prompt: 'Deck B Unanswered Stem', options: sharedOptions },
        picks: [
          { deckId: 'deckA', cardId: 'q1', selected: ['A'] },
          { deckId: 'deckB', cardId: 'q1', selected: null },
        ],
      };
      inst.rerender(
        React.createElement(ExamRunner, {
          kind: 'written',
          run: runAtUnansweredDeckB,
          oral: null,
          width: 116,
          height: 30,
          lang: 'en',
          isActive: true,
          busy: false,
          error: null,
          onSelectPick: noop,
          onSaveCaseResponse: noop,
          onJumpWritten: noop,
          onSubmitWritten: noop,
          onSaveOralAnswer: noop,
          onOralFollowup: noop,
          onOralNext: noop,
          onSubmitOral: noop,
          onAbortBack: noop,
        }),
      );
      const frameB = await tty.waitFor((s) => s.includes('Deck B Unanswered Stem'), 2500, 'deckB unanswered frame');
      assert.match(frameB, /\[1\] o Alpha Choice/, 'unanswered deckB/q1 must NOT inherit deckA/q1 pick A');
      assert.match(frameB, /\[2\] o Beta Choice/, 'unanswered deckB/q1 must NOT highlight B');

      // Legacy fallback: single-deck run with picks lacking deckId still works
      tty.resetAll();
      const legacyRun = {
        id: 'exam-legacy-1',
        mode: 'exam',
        examKinds: 'quiz',
        index: 0,
        total: 1,
        card: { id: 'legacy-q1', kind: 'single', prompt: 'Legacy Written Stem', options: sharedOptions },
        picks: [{ cardId: 'legacy-q1', selected: ['A'] }],
      };
      inst.rerender(
        React.createElement(ExamRunner, {
          kind: 'written',
          run: legacyRun,
          oral: null,
          width: 116,
          height: 30,
          lang: 'en',
          isActive: true,
          busy: false,
          error: null,
          onSelectPick: noop,
          onSaveCaseResponse: noop,
          onJumpWritten: noop,
          onSubmitWritten: noop,
          onSaveOralAnswer: noop,
          onOralFollowup: noop,
          onOralNext: noop,
          onSubmitOral: noop,
          onAbortBack: noop,
        }),
      );
      const legacyFrame = await tty.waitFor((s) => s.includes('Legacy Written Stem'), 2500, 'legacy written frame');
      assert.match(legacyFrame, /\[1\] \* Alpha Choice/, 'legacy pick without deckId must still resolve');
    } finally {
      inst.unmount();
    }
  });

  test('a case paper restores its saved answers and submits them by question ID', async () => {
    setAsciiPrefs('en');
    const caseRun = {
      id: 'exam-case',
      mode: 'exam',
      examKinds: 'case',
      paper: { deckId: 'case-deck' },
      index: 0,
      total: 2,
      paperCards: [
        { id: 'q1', deckId: 'case-deck', prompt: 'First case question', marks: 10 },
        { id: 'q2', deckId: 'case-deck', prompt: 'Second case question', marks: 10 },
      ],
      responses: [
        { deckId: 'case-deck', cardId: 'q2', response: 'Second saved answer' },
        { deckId: 'case-deck', cardId: 'q1', response: 'First saved answer' },
      ],
    };

    const tty = createTtyHarness(120, 32);
    const noop = () => {};
    let saved;
    let submitted;
    const inst = render(
      React.createElement(ExamRunner, {
        kind: 'case',
        run: caseRun,
        oral: null,
        width: 116,
        height: 30,
        lang: 'en',
        isActive: true,
        busy: false,
        error: null,
        onSelectPick: noop,
        onSaveCaseResponse: (cardId, answer) => { saved = { cardId, answer }; },
        onJumpWritten: noop,
        onSubmitWritten: (responses) => { submitted = responses; },
        onSaveOralAnswer: noop,
        onOralFollowup: noop,
        onOralNext: noop,
        onSubmitOral: noop,
        onAbortBack: noop,
      }),
      { stdout: tty.stdout, stdin: tty.stdin, exitOnCtrlC: false, interactive: true },
    );

    try {
      const frameA = await tty.waitFor((s) => s.includes('First case question'), 2500, 'first question');
      assert.match(frameA, /First saved answer/);
      assert.doesNotMatch(frameA, /Second saved answer/);

      tty.resetAll();
      tty.stdin.write('n');
      const frameB = await tty.waitFor((s) => s.includes('Second case question'), 2500, 'second question');
      assert.match(frameB, /Second saved answer/);
      assert.doesNotMatch(frameB, /First saved answer/);

      tty.stdin.write('e');
      await tty.waitFor((s) => s.includes('Editing answer'), 2500, 'case editor');
      tty.stdin.write('!');
      await tty.waitFor((s) => s.includes('Second saved answer!'), 2500, 'edited answer');
      tty.stdin.write('\u0013');
      await tty.waitFor(() => saved !== undefined, 2500, 'case answer saved');
      assert.deepEqual(saved, { cardId: 'q2', answer: 'Second saved answer!' });

      tty.stdin.write('\u0013'); // Ctrl+S opens the submit confirmation.
      await tty.waitFor((s) => s.includes('Submit paper and grade now?'), 2500, 'submit dialog');
      tty.stdin.write('y');
      await tty.waitFor(() => submitted !== undefined, 2500, 'case responses submitted');
      assert.deepEqual(submitted, { q1: 'First saved answer', q2: 'Second saved answer!' });
    } finally {
      inst.unmount();
    }
  });
});

describe('Issue #1856 — NoteEditorModal deck-scoped card selection', () => {
  test('toggling deckB/q1 does not remove or cross-highlight deckA/q1', async () => {
    setAsciiPrefs('en');
    const host = {
      async call(action, args) {
        if (action === 'deck.get' && args?.id === 'deckA') {
          return { ok: true, value: { id: 'deckA', title: 'Deck A', cards: [{ id: 'q1', prompt: 'Alpha_DeckA_Q1' }] } };
        }
        if (action === 'deck.get' && args?.id === 'deckB') {
          return { ok: true, value: { id: 'deckB', title: 'Deck B', cards: [{ id: 'q1', prompt: 'Beta_DeckB_Q1' }] } };
        }
        return { ok: true, value: {} };
      },
    };

    const tty = createTtyHarness(120, 36);
    const inst = render(
      React.createElement(
        Box,
        { width: 120, height: 36 },
        React.createElement(NoteEditorModal, {
          mode: 'create',
          host,
          lang: 'en',
          availableDecks: [
            { id: 'deckA', title: 'Deck A' },
            { id: 'deckB', title: 'Deck B' },
          ],
          terminalRows: 34,
          terminalCols: 116,
          onClose: () => {},
          onSaved: () => {},
        }),
      ),
      { stdout: tty.stdout, stdin: tty.stdin, exitOnCtrlC: false, interactive: true },
    );

    try {
      const initial = await tty.waitFor(
        (s) => s.includes('Alpha_DeckA_Q1') && s.includes('Beta_DeckB_Q1') && s.includes('Linked Cards (1/30)'),
        2500,
        'initial candidates loaded',
      );
      assert.match(initial, /\[x\] Alpha_DeckA_Q1/, 'deckA/q1 should be preselected');
      assert.match(initial, /\[ \] Beta_DeckB_Q1/, 'deckB/q1 must NOT cross-highlight as selected');

      // Focus cards list: title -> Tab -> query -> Tab -> cards
      tty.stdin.write('\t');
      await new Promise((r) => setTimeout(r, 25));
      tty.stdin.write('\t');
      await new Promise((r) => setTimeout(r, 25));

      // Move down to Beta_DeckB_Q1 and toggle Space -> should ADD deckB/q1 (count 2/30), NOT remove deckA/q1
      tty.resetAll();
      tty.stdin.write('j');
      await new Promise((r) => setTimeout(r, 25));
      tty.stdin.write(' ');
      const bothSelected = await tty.waitFor((s) => s.includes('Linked Cards (2/30)'), 2500, 'both cards selected');
      assert.match(bothSelected, /\[x\] Alpha_DeckA_Q1/, 'deckA/q1 must remain selected after selecting deckB/q1');
      assert.match(bothSelected, /\[x\] Beta_DeckB_Q1/, 'deckB/q1 must be selected');

      // Move back up to Alpha_DeckA_Q1 and toggle Space -> should deselect ONLY deckA/q1 (count 1/30)
      tty.resetAll();
      tty.stdin.write('k');
      await new Promise((r) => setTimeout(r, 25));
      tty.stdin.write(' ');
      const onlyDeckB = await tty.waitFor(
        (s) => s.includes('Linked Cards (1/30)') && /\[ \] Alpha_DeckA_Q1/.test(s),
        2500,
        'only deckB selected',
      );
      assert.match(onlyDeckB, /\[x\] Beta_DeckB_Q1/, 'deselecting deckA/q1 must keep deckB/q1 selected');
    } finally {
      inst.unmount();
    }
  });
});

describe('Issue #1856 — RoundSummary deck-scoped missedCards fallback', () => {
  test('only deckA/q1 matches missedCards when deckB/q1 passed, and legacy missedCards without deckId still work', async () => {
    setAsciiPrefs('en');
    const host = {
      async call(action) {
        if (action === 'review.lookBack') return { ok: true, value: { rows: [] } };
        return { ok: true, value: {} };
      },
    };

    const multiDeckRun = {
      id: 'run-summary-multi',
      mode: 'path',
      index: 2,
      total: 2,
      answered: 2,
      correct: 1,
      complete: true,
      navigation: [
        { index: 0, deckId: 'deckA', cardId: 'q1', topic: 'Topic DeckA', answered: true },
        { index: 1, deckId: 'deckB', cardId: 'q1', topic: 'Topic DeckB', answered: true },
      ],
      missedCards: [
        { deckId: 'deckA', cardId: 'q1', topic: 'Topic DeckA', prompt: 'Missed DeckA Prompt' },
      ],
    };

    const tty = createTtyHarness(120, 32);
    const inst = render(
      React.createElement(RoundSummary, {
        host,
        run: multiDeckRun,
        width: 116,
        height: 30,
        isActive: true,
        mathUnicode: false,
      }),
      { stdout: tty.stdout, stdin: tty.stdin, exitOnCtrlC: false, interactive: true },
    );

    try {
      const frame = await tty.waitFor((s) => s.includes('Missed DeckA Prompt') && s.includes('#2'), 2500, 'multi-deck summary');
      assert.match(frame, /#1 \[Miss\] Missed DeckA Prompt/, 'deckA/q1 must be marked Miss with its missed prompt');
      assert.match(frame, /#2 \[OK\] Topic DeckB/, 'deckB/q1 must stay OK with its own topic and NOT inherit deckA missed prompt');

      // Legacy fallback: missedCards lacking deckId still matches single-deck nav item
      tty.resetAll();
      const legacyRun = {
        id: 'run-summary-legacy',
        mode: 'quiz',
        index: 1,
        total: 1,
        answered: 1,
        correct: 0,
        complete: true,
        navigation: [{ index: 0, cardId: 'q1', topic: 'LegacyTopic', answered: true }],
        missedCards: [{ cardId: 'q1', prompt: 'Legacy Missed Prompt' }],
      };
      inst.rerender(
        React.createElement(RoundSummary, {
          host,
          run: legacyRun,
          width: 116,
          height: 30,
          isActive: true,
          mathUnicode: false,
        }),
      );
      const legacyFrame = await tty.waitFor((s) => s.includes('Legacy Missed Prompt'), 2500, 'legacy summary');
      assert.match(legacyFrame, /#1 \[Miss\] Legacy Missed Prompt/, 'legacy missed card without deckId must still match');

      // Cloze fallback in entries path: empty prompt falls back to card.cloze.text
      tty.resetAll();
      const clozeRun = {
        id: 'run-summary-cloze',
        mode: 'quiz',
        index: 1,
        total: 1,
        answered: 1,
        correct: 1,
        complete: true,
        entries: [
          {
            deckId: 'deckA',
            card: { id: 'c-cloze', kind: 'cloze', prompt: '', cloze: { text: 'Water formula is {{H2O}}' } },
            feedback: { correct: true, grade: 4 },
          },
        ],
      };
      inst.rerender(
        React.createElement(RoundSummary, {
          host,
          run: clozeRun,
          width: 116,
          height: 30,
          isActive: true,
          mathUnicode: false,
        }),
      );
      const clozeFrame = await tty.waitFor((s) => s.includes('Water formula is'), 2500, 'cloze fallback summary');
      // The row tag is the FSRS-6 compact label for the stored grade; grade 4 reads "Fluent"
      // (src/grade-scale.ts FSRS_GRADES, #1459).
      assert.match(clozeFrame, /#1 \[Fluent\] Water formula is/, 'cloze entry with empty prompt must fall back to card.cloze.text');
    } finally {
      inst.unmount();
    }
  });
});

describe('Issue #1856 — card-ref shared helper invariants', () => {
  test('cardRefKey, sameCardRef, and createDeckScopedCardIndex handle delimiters and ambiguous lookups', () => {
    // Delimiter collision safety (deckId / cardId containing ":" or "|")
    assert.notEqual(cardRefKey('a:b', 'c'), cardRefKey('a', 'b:c'));
    assert.notEqual(cardRefKey('a|b', 'c'), cardRefKey('a', 'b|c'));

    // sameCardRef exact vs legacy fallback
    assert.equal(sameCardRef({ deckId: 'deckA', cardId: 'q1' }, { deckId: 'deckB', cardId: 'q1' }), false);
    assert.equal(sameCardRef({ deckId: 'deckA', cardId: 'q1' }, { deckId: 'deckA', cardId: 'q1' }), true);
    assert.equal(sameCardRef({ deckId: 'deckA', cardId: 'q1' }, { cardId: 'q1' }), true);
    assert.equal(sameCardRef({ cardId: 'q1' }, { deckId: 'deckB', cardId: 'q1' }), true);

    // Ambiguous bare lookup returns undefined when multiple decks hold q1
    const multi = createDeckScopedCardIndex(
      [
        { deckId: 'deckA', cardId: 'q1', val: 'A' },
        { deckId: 'deckB', cardId: 'q1', val: 'B' },
      ],
      (x) => x,
    );
    assert.equal(multi.get('deckA', 'q1')?.val, 'A');
    assert.equal(multi.get('deckB', 'q1')?.val, 'B');
    assert.equal(multi.get('deckC', 'q1'), undefined);
    assert.equal(multi.get(undefined, 'q1'), undefined);

    // Single-deck item never leaks to a different deckId, but resolves for legacy bare lookup
    const single = createDeckScopedCardIndex([{ deckId: 'deckA', cardId: 'q1', val: 'A' }], (x) => x);
    assert.equal(single.get('deckA', 'q1')?.val, 'A');
    assert.equal(single.get('deckB', 'q1'), undefined);
    assert.equal(single.get(undefined, 'q1')?.val, 'A');
  });
});

describe('Issue #1856 — wrong-streak-nudge deck-scoped dedupe + ReviewView caller', () => {
  test('recordReviewOutcome counts deckA/q1, deckB/q1, deckC/q1 as 3 distinct wrong cards and keeps legacy dedupe', () => {
    let st = createWrongStreakState();
    st = recordReviewOutcome(st, { deckId: 'deckA', cardId: 'q1', prompt: 'A1', topic: 'Algebra', correct: false });
    assert.equal(st.recentWrong.length, 1);
    assert.equal(st.recentWrong[0].deckId, 'deckA');

    // Same (deckA, q1) is deduped
    st = recordReviewOutcome(st, { deckId: 'deckA', cardId: 'q1', prompt: 'A1', topic: 'Algebra', correct: false });
    assert.equal(st.recentWrong.length, 1);

    // Different deck with same cardId MUST count
    st = recordReviewOutcome(st, { deckId: 'deckB', cardId: 'q1', prompt: 'B1', topic: 'Geometry', correct: false });
    assert.equal(st.recentWrong.length, 2);
    assert.equal(st.recentWrong[1].deckId, 'deckB');

    st = recordReviewOutcome(st, { deckId: 'deckC', cardId: 'q1', prompt: 'C1', topic: 'Calculus', grade: 1 });
    assert.equal(st.recentWrong.length, 3);
    assert.equal(
      shouldTriggerWrongStreakNudge({
        enabled: true,
        isActive: true,
        isEditing: false,
        anyModalOpen: false,
        state: st,
        now: 200_000,
      }),
      true,
      '3 consecutive wrong answers across deckA/q1, deckB/q1, deckC/q1 must trigger streak nudge',
    );

    // Legacy fallback when deckId is omitted
    let legacy = createWrongStreakState();
    legacy = recordReviewOutcome(legacy, { cardId: 'q1', prompt: 'L1', correct: false });
    legacy = recordReviewOutcome(legacy, { cardId: 'q1', prompt: 'L1', correct: false });
    assert.equal(legacy.recentWrong.length, 1, 'legacy items without deckId still dedupe by cardId');
    assert.equal('deckId' in legacy.recentWrong[0], false, 'legacy item without deckId should not add undefined deckId');

    // Mixed fallback: existing item has deckId, incoming lacks deckId -> deduped for backward compatibility
    let mixed = createWrongStreakState();
    mixed = recordReviewOutcome(mixed, { deckId: 'deckA', cardId: 'q1', prompt: 'M1', correct: false });
    mixed = recordReviewOutcome(mixed, { cardId: 'q1', prompt: 'M1', correct: false });
    assert.equal(mixed.recentWrong.length, 1, 'missing deckId on either side falls back to cardId match');
  });

  test('ReviewView triggers wrong-streak banner across deckA/q1, deckB/q1, deckC/q1', async () => {
    setAsciiPrefs('zh');
    const entries = [
      { deckId: 'deckA', card: { id: 'q1', kind: 'single', topic: 'DeckA_Topic', prompt: 'MultiDeck Q1 Alpha', options: [{ id: 'A', text: '1' }, { id: 'B', text: '2' }] } },
      { deckId: 'deckB', card: { id: 'q1', kind: 'single', topic: 'DeckB_Topic', prompt: 'MultiDeck Q1 Beta', options: [{ id: 'A', text: '1' }, { id: 'B', text: '2' }] } },
      { deckId: 'deckC', card: { id: 'q1', kind: 'single', topic: 'DeckC_Topic', prompt: 'MultiDeck Q1 Gamma', options: [{ id: 'A', text: '1' }, { id: 'B', text: '2' }] } },
    ];
    let idx = 0;
    const makeRun = (i, answeredWrong) => ({
      id: 'run-streak-multideck',
      title: 'Cross-Deck Streak',
      mode: 'path',
      status: 'active',
      total: 3,
      answered: answeredWrong ? i + 1 : i,
      index: i,
      deckId: entries[i].deckId,
      navigation: entries.map((e, n) => ({ index: n, deckId: e.deckId, cardId: e.card.id, topic: e.card.topic, answered: n < i || (n === i && answeredWrong) })),
      card: entries[i].card,
      revealed: Boolean(answeredWrong),
      feedback: answeredWrong ? { correct: false, grade: 1, selected: ['B'] } : null,
      solution: { answer: 'A', explanation: 'Correct is A.' },
    });

    let answerCalls = 0;
    let moveCalls = 0;
    const host = {
      async call(action) {
        if (action === 'review.get' || action === 'review.start') return { ok: true, value: makeRun(idx, false) };
        if (action === 'review.answer') {
          answerCalls += 1;
          return { ok: true, value: makeRun(idx, true) };
        }
        if (action === 'review.move') {
          moveCalls += 1;
          idx = Math.min(2, idx + 1);
          return { ok: true, value: makeRun(idx, false) };
        }
        return { ok: true, value: {} };
      },
    };

    useTuiStore.setState({ activeRunId: 'run-streak-multideck' });
    const tty = createTtyHarness(120, 36);
    const inst = render(React.createElement(ReviewView, { host, width: 116, height: 34, isActive: true }), {
      stdout: tty.stdout,
      stdin: tty.stdin,
      exitOnCtrlC: false,
      interactive: true,
    });

    try {
      await tty.waitFor((s) => s.includes('MultiDeck Q1 Alpha'), 2500, 'deckA/q1 shown');
      tty.stdin.write('2');
      await tty.waitFor(() => answerCalls === 1, 2500, 'answer 1');
      await new Promise((r) => setTimeout(r, 30));
      tty.stdin.write('.');
      await tty.waitFor((s) => moveCalls === 1 && s.includes('MultiDeck Q1 Beta'), 2500, 'deckB/q1 shown');
      await new Promise((r) => setTimeout(r, 30));
      tty.stdin.write('2');
      await tty.waitFor(() => answerCalls === 2, 2500, 'answer 2');
      await new Promise((r) => setTimeout(r, 30));
      tty.stdin.write('.');
      await tty.waitFor((s) => moveCalls === 2 && s.includes('MultiDeck Q1 Gamma'), 2500, 'deckC/q1 shown');
      await new Promise((r) => setTimeout(r, 30));
      tty.stdin.write('2');
      const finalOut = await tty.waitFor((s) => answerCalls === 3 && s.includes('连续答错 3 题'), 2500, 'wrong-streak banner');
      assert.match(finalOut, /连续答错 3 题.*\[T\]/);
    } finally {
      inst.unmount();
    }
  });
});
