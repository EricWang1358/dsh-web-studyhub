import test from 'node:test';
import assert from 'node:assert/strict';
import {
  codeCommentLeakIssues,
  cardLocalIssues,
  extractFencedCodeComments,
  stripLeakingCodeComments,
  stripLeakingCodeCommentsFromCard,
} from '../lib/assessment-quality.js';
import { validateDeck } from '../lib/domain.js';
import { autofixDeck } from '../lib/card-autofix.js';
import { isCodeOrientedMaterial } from '../lib/notation.js';

/* PR #1402 review: a card flagged "answerLeak in code comment" must not simply be dropped. The deterministic autofix deletes the
   answer-bearing comment lines instead, keeps the code, and the leak gate still drops whatever cannot be cleaned. */

const ANSWER = '[[1, 2, 3]] because the inner list is shared';

const leakingCard = (prompt, extra = {}) => ({
  id: 'q1',
  targetId: 't1',
  kind: 'flashcard',
  topic: 'Shallow copy',
  prompt,
  answer: ANSWER,
  explanation: 'list.copy() shares the inner list, so appending through b changes a.',
  misconception: 'Assuming copy() deep-copies nested lists.',
  ...extra,
});

const leakingPrompt = 'What does this print?\n```python\na = [[1, 2]]\nb = a.copy()\nb[0].append(3)\n# prints [[1, 2, 3]] because the inner list is shared\nprint(a)\n```';
const plan = { targets: [{ targetId: 't1', objective: 'Shallow copy', knowledge: 'copy()', citations: [] }] };
const blueprint = { items: [{ targetId: 't1', answer: ANSWER, reasoning: 'Shared inner list.' }] };

test('#1402-1: autofix deletes an answer-bearing whole-line comment and keeps the card instead of dropping it', () => {
  const deck = { title: 'Deck', cards: [leakingCard(leakingPrompt)] };
  assert.equal(codeCommentLeakIssues(deck).length, 1, 'the fixture must really leak first');

  const fixed = autofixDeck(deck, { assessmentPlan: plan, answerBlueprint: blueprint, constraints: {}, language: 'English', notation: 'text' });
  const card = fixed.deck.cards[0];
  assert.notEqual(card.prompt, leakingPrompt, 'the prompt should be rewritten');
  assert.equal(codeCommentLeakIssues({ cards: [card] }).length, 0, 'the repaired card no longer leaks');
  assert.equal(cardLocalIssues({ cards: [card] }).some((issue) => /answerLeak in code comment/.test(issue)), false);
  // The code itself survives untouched.
  for (const line of ['b = a.copy()', 'b[0].append(3)', 'print(a)']) assert.ok(card.prompt.includes(line), `missing code line: ${line}`);
  assert.ok(fixed.fixes.some((fix) => fix.field === 'prompt' && fix.rule === 'codeComment'), 'the fix is reported');
});

test('#1402-2: autofix cuts only the trailing comment, leaving the code statement on that line', () => {
  const prompt = 'What does this print?\n```js\nconst b = a.slice(); // [[1, 2, 3]] because the inner list is shared\n```';
  const deck = { title: 'Deck', cards: [leakingCard(prompt)] };
  assert.equal(codeCommentLeakIssues(deck).length, 1);

  const fixed = autofixDeck(deck, { assessmentPlan: plan, answerBlueprint: blueprint, constraints: {}, language: 'English', notation: 'text' });
  const card = fixed.deck.cards[0];
  assert.ok(card.prompt.includes('const b = a.slice();'), 'code stays');
  assert.equal(/inner list is shared/.test(card.prompt), false, 'the leaking comment is gone');
  assert.equal(codeCommentLeakIssues({ cards: [card] }).length, 0);
});

test('#1402-3: a card whose comments only leak jointly cannot be cleaned, so autofix leaves it and the gate still drops it', () => {
  const prompt = 'What does this print?\n```python\n# prints [[1, 2, 3]]\n# because the inner list is shared\nprint(a)\n```';
  const deck = { title: 'Deck', cards: [leakingCard(prompt)] };
  const issues = codeCommentLeakIssues(deck);
  assert.equal(issues.length, 1, 'joined comments leak');

  const fixed = autofixDeck(deck, { assessmentPlan: plan, answerBlueprint: blueprint, constraints: {}, language: 'English', notation: 'text' });
  assert.equal(fixed.deck.cards[0].prompt, prompt, 'nothing is deleted that would not fix it');
  assert.ok(cardLocalIssues({ cards: [fixed.deck.cards[0]] }).some((issue) => /answerLeak in code comment/.test(issue)), 'the backstop gate still reports the leak');
});

test('#1402-4: kit-style helpers stay pure: stripLeakingCodeComments never mutates the input card', () => {
  const card = leakingCard(leakingPrompt);
  const before = JSON.stringify(card);
  const stripped = stripLeakingCodeComments(card);
  assert.equal(typeof stripped, 'string');
  assert.equal(JSON.stringify(card), before);
  assert.equal(stripLeakingCodeComments(leakingCard('No code here, [[1, 2, 3]] because the inner list is shared.')), null);
});

test('#1402-5: an untagged block keeps `#` inside a string literal as data, but a line-leading `#` is still a comment', () => {
  // A JS/JSON snippet without a language tag: '#ff8800cc' is a value, not a comment.
  const jsStringCard = {
    id: 'c1', kind: 'flashcard', prompt: "Which colour is assigned?\n```\nconst accent = '#ff8800cc';\n```", answer: '#ff8800cc', explanation: 'The literal is assigned as is.',
  };
  assert.deepEqual(extractFencedCodeComments(jsStringCard.prompt), []);
  assert.deepEqual(codeCommentLeakIssues({ cards: [jsStringCard] }), []);

  // The same block with a real line-leading comment is still read.
  const commented = '```\n# the accent is #ff8800cc\nconst accent = x;\n```';
  assert.deepEqual(extractFencedCodeComments(commented), ['the accent is #ff8800cc']);

  // Tagged hash languages keep mid-line comments.
  assert.deepEqual(extractFencedCodeComments('```py\nx = 1  # the accent is #ff8800cc\n```'), ['the accent is #ff8800cc']);
});

test('#1402-6: a `#` inside a tagged-language string literal is data, and the repair never cuts a string in half', () => {
  const card = {
    id: 'c9', kind: 'flashcard', topic: 'Colour',
    prompt: "What colour is set?\n```py\nACCENT = '#ff8800cc'  # brand accent from the style guide\n```",
    answer: '#ff8800cc', explanation: 'The literal is assigned as is.',
  };
  // The marker inside the literal is not a comment, so the answer is not read out of a comment.
  assert.deepEqual(extractFencedCodeComments(card.prompt), ['brand accent from the style guide']);
  assert.deepEqual(codeCommentLeakIssues({ cards: [card] }), []);
  assert.equal(stripLeakingCodeComments(card), null, 'nothing to strip, nothing broken');
});

test('#1402-7: `C++` in the course name is recognised, and a single fenced block in maths prose does not make a code course', () => {
  const history = [{ id: 'h', title: 'Modern European History', text: 'The Treaty of Westphalia in 1648 established sovereignty.' }];
  assert.equal(isCodeOrientedMaterial(history, { course: 'C++ Programming' }), true);
  assert.equal(isCodeOrientedMaterial(history, { course: 'C++' }), true);
  assert.equal(isCodeOrientedMaterial(history, { course: 'C# fundamentals' }), true);

  const mathHandout = [{
    id: 'm', title: 'Linear Algebra', text: 'Eigenvalues decide diagonalizability: a matrix with n independent eigenvectors is diagonalizable.\n```\nA = P D P^{-1}\n```\nThe determinant is the product of the eigenvalues.',
  }];
  assert.equal(isCodeOrientedMaterial(mathHandout, { course: 'Linear Algebra' }), false);

  // A code-dense body with one snippet is still a code course.
  const codeNotes = [{
    id: 'c', title: 'SQL Notes', text: '```sql\nBEGIN;\nSELECT * FROM t FOR UPDATE;\nUPDATE t SET v = 1;\nCOMMIT;\n```\nBEGIN; ...' + 'const rows = db.query(sql);\nif (!rows.length) { return null; }\nfor (const row of rows) { total += row.v; }\n',
  }];
  assert.equal(isCodeOrientedMaterial(codeNotes, { course: 'Databases' }), true);
});

const CLOZE_ANSWER = 'repeatable_read';
const CLOZE_SOURCE = {
  id: 's-sql',
  title: 'SQL Isolation Notes',
  text: 'In PostgreSQL, repeatable_read keeps a stable snapshot across reads within the same transaction.',
};
const clozeCard = (clozeText, extra = {}) => ({
  id: 'cz1',
  targetId: 't-cz1',
  kind: 'cloze',
  topic: 'Transaction isolation',
  objective: 'Select isolation level preventing non-repeatable reads',
  prompt: extra.prompt ?? clozeText,
  answer: CLOZE_ANSWER,
  hint: 'Think about the SQL standard isolation levels.',
  explanation: 'REPEATABLE_READ keeps the snapshot stable across reads in the same transaction.',
  misconception: 'Assuming READ_COMMITTED prevents non-repeatable reads.',
  citations: [{ sourceId: CLOZE_SOURCE.id, quote: CLOZE_SOURCE.text }],
  cloze: {
    text: clozeText,
    answers: [{ id: 'b1', value: CLOZE_ANSWER }],
  },
  ...extra,
});

test('#1821-1: codeCommentLeakIssues inspects card.cloze.text for cloze cards even when prompt has no code block or is clean', () => {
  const leakingClozeText = 'Complete the SQL transaction isolation level:\n```sql\n-- set repeatable_read to prevent non-repeatable reads\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```';
  const promptNoCode = clozeCard(leakingClozeText, { prompt: 'Complete the SQL transaction isolation level.' });
  const promptCleaned = clozeCard(leakingClozeText, {
    prompt: 'Complete the SQL transaction isolation level:\n```sql\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```',
  });

  assert.equal(codeCommentLeakIssues({ cards: [promptNoCode] }).length, 1, 'cloze.text leak must be caught when prompt has no code block');
  assert.equal(codeCommentLeakIssues({ cards: [promptCleaned] }).length, 1, 'cloze.text leak must be caught when prompt was already stripped');
  assert.ok(cardLocalIssues({ cards: [promptCleaned] }).some((issue) => /answerLeak in code comment/.test(issue)));
});

test('#1821-2: non-cloze cards carrying an unused cloze field do not trigger false positives in codeCommentLeakIssues', () => {
  const unusedCloze = {
    text: '```python\n# prints [[1, 2, 3]] because the inner list is shared\nprint({{b1}})\n```',
    answers: [{ id: 'b1', value: ANSWER }],
  };
  const flashcardWithCloze = leakingCard('What does shallow copy share?', { kind: 'flashcard', cloze: unusedCloze });
  const quizWithCloze = leakingCard('What does shallow copy share?', {
    kind: 'quiz',
    options: [
      { id: 'a', text: ANSWER, correct: true, explanation: 'Shared inner list.' },
      { id: 'b', text: 'A deep copy of every nested list', correct: false, explanation: 'False.' },
      { id: 'c', text: 'An empty list', correct: false, explanation: 'False.' },
    ],
    cloze: unusedCloze,
  });

  assert.deepEqual(codeCommentLeakIssues({ cards: [flashcardWithCloze, quizWithCloze] }), []);
});

test('#1821-3: stripLeakingCodeCommentsFromCard and autofixDeck clean prompt and cloze.text across comment styles while keeping blanks, neutral comments, and unrelated blocks', () => {
  const leakingClozeText = [
    'Fill the isolation level and mode:',
    '```sql',
    '-- setup transaction',
    '-- answer is repeatable_read',
    'SET TRANSACTION ISOLATION LEVEL {{b1}}; -- repeatable_read avoids phantom drift',
    '```',
    '```js',
    '// neutral reference comment',
    '// repeatable_read in js comment',
    '/* repeatable_read block comment */',
    'const level = "{{b1}}"; // keep code, drop repeatable_read',
    '```',
    '```python',
    '# neutral python helper',
    '# repeatable_read python comment',
    'mode = "{{b1}}"  # repeatable_read trailing python comment',
    '```',
    '```js',
    '// untouched unrelated block',
    'const untouched = 1;',
    '```',
  ].join('\n');
  const card = clozeCard(leakingClozeText);
  const before = JSON.stringify(card);

  const stripped = stripLeakingCodeCommentsFromCard(card);
  assert.ok(stripped && typeof stripped.prompt === 'string' && typeof stripped.clozeText === 'string', 'both prompt and clozeText are cleaned');
  assert.equal(JSON.stringify(card), before, 'input card is never mutated');

  const fixed = autofixDeck(
    { title: 'SQL Cloze', cards: [card] },
    {
      assessmentPlan: { targets: [{ targetId: 't-cz1', objective: card.objective, knowledge: 'isolation', citations: [] }] },
      answerBlueprint: { items: [{ targetId: 't-cz1', answer: CLOZE_ANSWER, reasoning: card.explanation, cloze: card.cloze }] },
      expectedKind: 'cloze',
      constraints: {},
      language: 'English',
      notation: 'text',
    },
  );
  const repaired = fixed.deck.cards[0];
  assert.equal(repaired.prompt, stripped.prompt);
  assert.equal(repaired.cloze.text, stripped.clozeText);
  assert.equal(/repeatable_read/i.test(repaired.cloze.text), false, 'all leaking comments removed from cloze.text');
  assert.equal(/repeatable_read/i.test(repaired.prompt), false, 'all leaking comments removed from prompt');
  for (const kept of [
    '-- setup transaction',
    'SET TRANSACTION ISOLATION LEVEL {{b1}};',
    '// neutral reference comment',
    'const level = "{{b1}}";',
    '# neutral python helper',
    'mode = "{{b1}}"',
    '// untouched unrelated block\nconst untouched = 1;',
  ]) {
    assert.ok(repaired.cloze.text.includes(kept), `expected kept content missing: ${kept}`);
  }
  assert.deepEqual(codeCommentLeakIssues({ cards: [repaired] }), []);
  assert.deepEqual(validateDeck({ title: 'SQL Cloze', cards: [repaired] }, [CLOZE_SOURCE]).errors, []);
  assert.ok(fixed.fixes.some((fix) => fix.field === 'prompt' && fix.rule === 'codeComment'));
  assert.ok(fixed.fixes.some((fix) => fix.field === 'cloze.text' && fix.rule === 'codeComment'));
});

test('#1821-4: stripLeakingCodeComments(clozeCard) stays backwards compatible and returns cleaned prompt when both prompt and cloze.text leak', () => {
  const leakingClozeText = 'Complete the SQL isolation level:\n```sql\n-- repeatable_read prevents non-repeatable reads\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```';
  const card = clozeCard(leakingClozeText);
  const before = JSON.stringify(card);

  const strippedPrompt = stripLeakingCodeComments(card);
  assert.equal(typeof strippedPrompt, 'string', 'must return cleaned prompt instead of null');
  assert.equal(/repeatable_read/i.test(strippedPrompt), false);
  assert.ok(strippedPrompt.includes('SET TRANSACTION ISOLATION LEVEL {{b1}};'));
  assert.equal(JSON.stringify(card), before, 'input card is never mutated');
});

test('#1821-5: blank integrity guard aborts when stripping a leaking comment would remove a {{b1}} blank marker (single or duplicate)', () => {
  const singleBlankInComment = 'Complete the transaction:\n```sql\n-- {{b1}} is repeatable_read\nSET TRANSACTION;\n```';
  const duplicateBlankInComment = 'Complete the transaction:\n```sql\n-- {{b1}} is repeatable_read\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```';

  for (const text of [singleBlankInComment, duplicateBlankInComment]) {
    const card = clozeCard(text);
    assert.equal(stripLeakingCodeCommentsFromCard(card), null, 'must abort rather than change blank sequence');
    assert.equal(stripLeakingCodeComments(card), null);
    const fixed = autofixDeck({ title: 'SQL Cloze', cards: [card] }, { constraints: {}, language: 'English', notation: 'text' });
    assert.deepEqual(fixed.fixes, []);
    assert.equal(fixed.deck.cards[0].cloze.text, text, 'original cloze.text stays intact');
    assert.deepEqual(validateDeck({ title: 'SQL Cloze', cards: [fixed.deck.cards[0]] }, [CLOZE_SOURCE]).errors, [], 'validateCloze is never broken');
    assert.equal(codeCommentLeakIssues({ cards: [fixed.deck.cards[0]] }).length, 1, 'gate still flags and drops the card');
  }
});

test('#1821-7: autofixDeck respects constraints.codeCommentNoAnswer === false and leaves code comments untouched', () => {
  const leakingClozeText = 'Complete the SQL isolation level:\n```sql\n-- repeatable_read prevents non-repeatable reads\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```';
  const card = clozeCard(leakingClozeText);
  const bound = autofixDeck(
    { title: 'SQL Cloze', cards: [card] },
    {
      assessmentPlan: { targets: [{ targetId: 't-cz1', objective: card.objective, knowledge: 'isolation', citations: [] }] },
      answerBlueprint: { items: [{ targetId: 't-cz1', answer: CLOZE_ANSWER, reasoning: card.explanation, cloze: card.cloze }] },
      expectedKind: 'cloze',
      constraints: { codeCommentNoAnswer: false },
      language: 'English',
      notation: 'text',
    },
  );
  assert.deepEqual(bound.fixes, []);
  assert.equal(bound.deck.cards[0].prompt, leakingClozeText);
  assert.equal(bound.deck.cards[0].cloze.text, leakingClozeText);

  const unbound = autofixDeck(
    { title: 'SQL Cloze', cards: [leakingCard(leakingPrompt)] },
    { constraints: { codeCommentNoAnswer: false }, language: 'English', notation: 'text' },
  );
  assert.deepEqual(unbound.fixes, []);
  assert.equal(unbound.deck.cards[0].prompt, leakingPrompt);
});

test('#1821-9: distinctiveAnswers for cloze combines comment-free prompt and cloze.text without letting comments mask leaks', () => {
  // Answer already stated in non-comment prose of cloze.text (even though prompt does not mention it): not a leak.
  const statedInClozeProse = clozeCard(
    'When configuring repeatable_read isolation:\n```sql\n-- repeatable_read is configured here\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```',
    { prompt: 'Fill the SQL isolation level.' },
  );
  assert.deepEqual(codeCommentLeakIssues({ cards: [statedInClozeProse] }), []);

  // Answer appears ONLY inside a code comment in cloze.text: comment must NOT mask itself in distinctiveAnswers.
  const onlyInClozeComment = clozeCard(
    'When configuring transaction isolation:\n```sql\n-- repeatable_read is configured here\nSET TRANSACTION ISOLATION LEVEL {{b1}};\n```',
    { prompt: 'Fill the SQL isolation level.' },
  );
  assert.equal(codeCommentLeakIssues({ cards: [onlyInClozeComment] }).length, 1);
});
