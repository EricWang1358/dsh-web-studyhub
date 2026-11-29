// Regression tests for #1870:
// - Deck Markdown export (formatDeckMarkdown): live options/cloze answers override stale card.answer;
//   whitespace-only cloze.text/prompt fallback; option tag without trailing dot when text is empty.
// - WrongBook Markdown export (formatWrongBookMarkdown): option letters preserve original index when
//   options omit `id`; live options/cloze beat stale historical detail.correctAnswer & stale prompt;
//   explicit item.correctAnswer still honored for backward compatibility.
// - WrongBook detail pane (buildDetailMarkdown): pure & edited cloze cards read detail.cloze.text
//   instead of showing "(No prompt)" or stale prompt, and fall back to detail.cloze.answers.
import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { register, tsImport } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [deckExportMod, wrongBookHelpersMod, wrongBookViewMod] = await Promise.all([
  tsImport('../src/views/library/deck-export.ts', import.meta.url),
  tsImport('../src/views/wrongbook/helpers.ts', import.meta.url),
  tsImport('../src/views/wrongbook/WrongBookView.tsx', import.meta.url),
]);

const { formatDeckMarkdown } = deckExportMod;
const { buildDetailMarkdown } = wrongBookHelpersMod;
const { formatWrongBookMarkdown, mergeWrongBookExportItem } = wrongBookViewMod;

describe('#1870: TUI deck/wrongbook export and wrongbook detail cloze & options fidelity', () => {
  test('1) formatDeckMarkdown prefers live options and cloze.answers over stale card.answer', () => {
    const md = formatDeckMarkdown({
      deck: {
        id: 'd-stale',
        title: 'Edited Deck',
        course: 'CS101',
        cards: [
          {
            id: 'q1',
            kind: 'quiz',
            topic: 'Paging',
            prompt: 'Which structure caches page translations?',
            answer: 'A. Stale L1 Cache',
            options: [
              { id: 'a', text: 'L1 Cache', correct: false },
              { id: 'b', text: 'TLB', correct: true },
              { id: 'c', text: 'MMU Register', correct: false },
            ],
          },
          {
            id: 'q2',
            kind: 'multi',
            topic: 'Scheduling',
            prompt: 'Which algorithms are preemptive?',
            answer: 'A. FCFS',
            options: [
              { text: 'FCFS', correct: false },
              { text: 'Round Robin', correct: true },
              { text: 'SJF (non-preemptive)', correct: false },
              { text: 'SRTF', correct: true },
            ],
          },
          {
            id: 'c1',
            kind: 'cloze',
            topic: 'Virtual Memory',
            prompt: 'Stale legacy prompt before cloze edit',
            answer: 'stale answer',
            cloze: {
              text: 'A missing page triggers a {{b1}} handled by the {{b2}}.',
              answers: [
                { id: 'b1', value: 'page fault' },
                { id: 'b2', value: 'kernel' },
              ],
            },
          },
          {
            id: 'c2',
            kind: 'cloze',
            topic: 'Whitespace',
            prompt: 'Fallback prompt after blank cloze text',
            cloze: { text: '   ' },
          },
          {
            id: 'q3',
            kind: 'quiz',
            topic: 'Empty Option Text',
            prompt: 'Pick the first option.',
            options: [
              { id: 'a', text: '', correct: true },
              { id: 'b', text: 'Other', correct: false },
            ],
          },
        ],
      },
      lang: 'en',
      generatedAt: '2026-11-29 10:00',
    });

    assert.ok(md.includes('**Reference Answer**: B. TLB'), 'quiz export must use live correct option over stale answer');
    assert.ok(!md.includes('Stale L1 Cache'), 'stale quiz answer must not appear');

    assert.ok(
      md.includes('**Reference Answer**: B. Round Robin; D. SRTF'),
      'multi-select export must preserve original option letters B and D over stale answer',
    );
    assert.ok(!md.includes('**Reference Answer**: A. FCFS'), 'stale multi answer must not appear');

    assert.ok(md.includes('A missing page triggers a {{b1}} handled by the {{b2}}.'), 'cloze.text must be rendered');
    assert.ok(!md.includes('Stale legacy prompt before cloze edit'), 'stale prompt must not override cloze.text');
    assert.ok(
      md.includes('**Reference Answer**: page fault; kernel'),
      'cloze export must use live cloze.answers over stale answer',
    );
    assert.ok(!md.includes('stale answer'), 'stale cloze answer must not appear');

    assert.ok(
      md.includes('Fallback prompt after blank cloze text'),
      'whitespace-only cloze.text must fall back to prompt',
    );
    assert.ok(md.includes('**Reference Answer**: A\n'), 'option with empty text must not emit trailing period');
  });

  test('2) formatWrongBookMarkdown preserves original option letters when options omit id', () => {
    const md = formatWrongBookMarkdown({
      items: [
        {
          deckId: 'd1',
          deckTitle: 'OS',
          cardId: 'c1',
          kind: 'quiz',
          topic: 'No-ID Single',
          prompt: 'Pick the third option.',
          wrongCount: 2,
          options: [
            { text: 'First', correct: false },
            { text: 'Second', correct: false },
            { text: 'Third', correct: true },
          ],
        },
        {
          deckId: 'd1',
          deckTitle: 'OS',
          cardId: 'c2',
          kind: 'multi',
          topic: 'No-ID Multi',
          prompt: 'Pick the second and fourth options.',
          wrongCount: 1,
          options: [
            { text: 'One', correct: false },
            { text: 'Two', correct: true },
            { text: 'Three', correct: false },
            { text: 'Four', correct: true },
          ],
        },
      ],
      course: 'CS162',
      lang: 'en',
      generatedAt: '2026-11-29 10:00',
    });

    assert.ok(md.includes('- **C.** Third'), 'rendered option list should label third option C');
    assert.ok(
      md.includes('**Reference Answer**: C. Third'),
      'answer must preserve index C instead of re-indexing filtered option to A',
    );
    assert.ok(!md.includes('**Reference Answer**: A. Third'), 'misindexed A. Third must not appear');

    assert.ok(
      md.includes('**Reference Answer**: B. Two; D. Four'),
      'multi-select answer must preserve indices B and D instead of A and B',
    );
  });

  test('3) formatWrongBookMarkdown prefers live cloze.text, live options, and live cloze.answers over stale detail snapshot', () => {
    const md = formatWrongBookMarkdown({
      items: [
        {
          deckId: 'd1',
          deckTitle: 'Edited Quiz Deck',
          cardId: 'q1',
          kind: 'quiz',
          topic: 'Live Options vs Stale Detail',
          prompt: 'Which answer is currently marked correct?',
          wrongCount: 2,
          options: [
            { text: 'Old Wrongly-Marked Option', correct: false },
            { text: 'Updated Correct Option', correct: true },
          ],
          detail: {
            deckId: 'd1',
            cardId: 'q1',
            kind: 'quiz',
            prompt: 'Which answer is currently marked correct?',
            correctAnswer: 'Old Wrongly-Marked Option',
          },
        },
        {
          deckId: 'd1',
          deckTitle: 'Edited Cloze Deck',
          cardId: 'c1',
          kind: 'cloze',
          topic: 'Live Cloze vs Stale Prompt/Detail',
          prompt: 'Stale legacy cloze prompt',
          wrongCount: 3,
          cloze: {
            text: 'Updated cloze stem with {{b1}}.',
            answers: [{ id: 'b1', value: 'fresh blank answer' }],
          },
          detail: {
            deckId: 'd1',
            cardId: 'c1',
            kind: 'cloze',
            prompt: 'Stale detail prompt',
            correctAnswer: 'stale historical answer',
            cloze: {
              text: 'Older detail cloze stem {{b1}}.',
              answers: [{ id: 'b1', value: 'stale historical answer' }],
            },
          },
        },
      ],
      course: 'CS162',
      lang: 'zh',
      generatedAt: '2026-11-29 10:00',
    });

    assert.ok(
      md.includes('**参考答案**: B. Updated Correct Option'),
      'live options must win over stale detail.correctAnswer',
    );
    assert.ok(!md.includes('**参考答案**: Old Wrongly-Marked Option'), 'stale detail.correctAnswer must not win');

    assert.ok(md.includes('Updated cloze stem with {{b1}}.'), 'live item.cloze.text must win over stale prompts');
    assert.ok(!md.includes('Stale detail prompt'), 'stale detail.prompt must not hide cloze.text');
    assert.ok(!md.includes('Stale legacy cloze prompt'), 'stale item.prompt must not hide cloze.text');
    assert.ok(
      md.includes('**参考答案**: fresh blank answer'),
      'live item.cloze.answers must win over stale detail.correctAnswer',
    );
    assert.ok(!md.includes('**参考答案**: stale historical answer'), 'stale cloze detail answer must not win');
  });

  test('4) buildDetailMarkdown renders detail.cloze.text for pure and edited cloze cards and falls back to cloze.answers', () => {
    const pureClozeMd = buildDetailMarkdown(
      {
        deckId: 'd1',
        deckTitle: 'OS',
        cardId: 'c-pure',
        kind: 'cloze',
        prompt: '',
        _view: 'weak',
      },
      {
        deckId: 'd1',
        cardId: 'c-pure',
        kind: 'cloze',
        prompt: '',
        cloze: {
          text: 'The {{b1}} translates virtual pages to physical frames.',
          answers: [{ id: 'b1', value: 'TLB' }],
        },
      },
      [],
      'zh',
    );

    assert.ok(
      pureClozeMd.includes('The {{b1}} translates virtual pages to physical frames.'),
      'pure cloze detail must display detail.cloze.text',
    );
    assert.ok(!pureClozeMd.includes('（无题干）'), 'pure cloze detail must not fall back to empty-prompt placeholder');
    assert.ok(
      pureClozeMd.includes('**参考答案**: TLB'),
      'cloze detail without precomputed correctAnswer must fall back to detail.cloze.answers',
    );

    const editedClozeMd = buildDetailMarkdown(
      {
        deckId: 'd1',
        deckTitle: 'OS',
        cardId: 'c-edited',
        kind: 'cloze',
        prompt: 'Old pre-edit prompt',
        _view: 'weak',
      },
      {
        deckId: 'd1',
        cardId: 'c-edited',
        kind: 'cloze',
        prompt: 'Old pre-edit prompt',
        correctAnswer: 'page table',
        cloze: {
          text: 'Updated cloze stem referencing {{b1}}.',
          answers: [{ id: 'b1', value: 'page table' }],
        },
      },
      [],
      'en',
    );

    assert.ok(
      editedClozeMd.includes('Updated cloze stem referencing {{b1}}.'),
      'edited cloze detail must prefer detail.cloze.text over stale prompt',
    );
    assert.ok(!editedClozeMd.includes('Old pre-edit prompt'), 'stale prompt must not override detail.cloze.text');
    assert.ok(editedClozeMd.includes('**Reference Answer**: page table'));
  });

  test('5) mergeWrongBookExportItem + formatWrongBookMarkdown reflects live edited card over stale wrongbook.detail snapshot', () => {
    const editedQuiz = mergeWrongBookExportItem(
      {
        deckId: 'd1',
        deckTitle: 'OS',
        cardId: 'q-edited',
        kind: 'quiz',
        topic: 'Edited Choice',
        prompt: 'Old stem before edit',
        wrongCount: 2,
        _view: 'weak',
      },
      {
        deckId: 'd1',
        cardId: 'q-edited',
        kind: 'quiz',
        prompt: 'Old stem before edit',
        correctAnswer: 'Old Option A',
        explanation: 'Old explanation',
      },
      {
        kind: 'quiz',
        prompt: 'Live updated stem after edit',
        options: [
          { text: '', id: '' },
          { text: 'Old Option A', correct: false },
          { text: 'Distractor B', correct: false },
          { text: 'New Correct C', correct: true },
        ],
        answer: 'Old Option A',
        explanation: 'Live updated explanation',
      },
    );

    const editedFlashcard = mergeWrongBookExportItem(
      {
        deckId: 'd1',
        deckTitle: 'OS',
        cardId: 'f-edited',
        kind: 'flashcard',
        topic: 'Edited Flashcard',
        prompt: 'Old flashcard front',
        wrongCount: 1,
        _view: 'history',
      },
      {
        deckId: 'd1',
        cardId: 'f-edited',
        kind: 'flashcard',
        prompt: 'Old flashcard front',
        correctAnswer: 'Old flashcard back',
      },
      {
        kind: 'flashcard',
        prompt: 'Updated flashcard front',
        answer: 'Updated flashcard back',
      },
    );

    const md = formatWrongBookMarkdown({
      items: [editedQuiz, editedFlashcard],
      course: 'CS162',
      lang: 'en',
      generatedAt: '2026-11-29 10:15',
    });

    assert.ok(md.includes('Live updated stem after edit'), 'live card.prompt must replace stale prompt');
    assert.ok(!md.includes('Old stem before edit'), 'stale prompt must not appear');
    assert.ok(md.includes('- **C.** New Correct C'), 'filtered blank option should leave New Correct C at C');
    assert.ok(
      md.includes('**Reference Answer**: C. New Correct C'),
      'merged live options must override stale detail.correctAnswer and match option letter C',
    );
    assert.ok(!md.includes('**Reference Answer**: Old Option A'), 'stale detail.correctAnswer must not leak');
    assert.ok(md.includes('Live updated explanation'), 'live card.explanation must override stale explanation');

    assert.ok(md.includes('Updated flashcard front'), 'live flashcard prompt must appear');
    assert.ok(md.includes('**Reference Answer**: Updated flashcard back'), 'live flashcard answer must override stale detail');
    assert.ok(!md.includes('Old flashcard back'), 'stale flashcard answer must not appear');
  });
});
