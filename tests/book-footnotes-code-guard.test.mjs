/* #2054: footnote parsing, relabeling, validation and settling must ignore fenced code blocks and CommonMark inline code spans
   (including multi-backtick spans like `` `[^1]` `` and ``` ``[^1]`` ```), while still processing real marks outside code
   (including marks after an unclosed or escaped backtick). Pure + writeBookPoint integration; no model, no network. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as footnoteSyntax from '../lib/footnote-syntax.js';
import { footnoteProblems, knownFootnotes, settleFootnotes, takeFootnotes } from '../lib/book-footnotes.js';
import { writeBookPoint } from '../lib/book-agent-write.js';
import { openCourseBook } from '../lib/course-book-files.js';
import { bookLibrary, pageLine } from './helpers/book-agent-library.mjs';

const REAL = pageLine('document-l1-p1', 0).slice(0, 60);
const OTHER = pageLine('document-l1-p2', 0).slice(0, 60);
const FAKE = 'fabricated sentence that never appeared in any course source';

test('mapOutsideInlineCode follows CommonMark §6.1 backtick-run pairing and leaves non-code text contiguous', () => {
  assert.equal(typeof footnoteSyntax.mapOutsideInlineCode, 'function');
  const mark = text => text.replace(/\[\^(\d+)\]/g, '[^x-$1]');

  // Single, double and triple backtick inline code spans preserve inner marks while transforming outer marks.
  assert.equal(
    footnoteSyntax.mapOutsideInlineCode('Text `[^1]` and `` `[^2]` `` and ``` ``[^3]`` ``` end [^4].', mark),
    'Text `[^1]` and `` `[^2]` `` and ``` ``[^3]`` ``` end [^x-4].',
  );

  // Unclosed orphan backticks are ordinary text, so following real marks are transformed.
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Cost ` approx [^1].', mark), 'Cost ` approx [^x-1].');
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Open `` then `[^2]` then [^1].', mark), 'Open `` then `[^2]` then [^x-1].');

  // Escaped opening backtick is literal text, double backslash is a literal backslash before a real code span.
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Escaped \\`[^1]` and real [^2].', mark), 'Escaped \\`[^x-1]` and real [^x-2].');
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Literal slash \\\\`[^1]` and real [^2].', mark), 'Literal slash \\\\`[^1]` and real [^x-2].');

  // Inside a code span, backslashes are literal and do not escape the closing backtick (CommonMark §6.1).
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Slash in span `[^1]\\` and real [^2].', mark), 'Slash in span `[^1]\\` and real [^x-2].');
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Escaped first tick \\``[^1]` and real [^2].', mark), 'Escaped first tick \\``[^1]` and real [^x-2].');
  assert.equal(footnoteSyntax.mapOutsideInlineCode('Escaped first tick unclosed \\``[^1]`` and [^2].', mark), 'Escaped first tick unclosed \\``[^x-1]`` and [^x-2].');

  // Linear-time behavior on a long line of alternating backtick runs without ReDoS.
  const longLine = `${'`a '.repeat(2000)}[^1] ${'`` '.repeat(1000)}[^2]`;
  assert.equal(
    footnoteSyntax.mapOutsideInlineCode(longLine, mark),
    `${'`a '.repeat(2000)}[^x-1] ${'`` '.repeat(1000)}[^x-2]`,
  );
});

test('relabelFootnotes preserves multi-backtick inline code and fenced blocks while relabeling marks after unclosed backticks', () => {
  const input = [
    'Before `[^1]`, `` `[^2]` ``, ``` ``[^3]`` ```, and real [^4].',
    'Unclosed ` backtick before [^5].',
    '```md',
    '[^6]',
    '[^6]: fenced definition',
    '```',
    '````md',
    '```',
    '[^7]',
    '```',
    '````',
    '~~~',
    '[^8]',
    '~~~',
    '[^4]: note with `` `[^9]` `` inside',
    '[^5]: another note',
  ].join('\n');

  const expected = [
    'Before `[^1]`, `` `[^2]` ``, ``` ``[^3]`` ```, and real [^p-4].',
    'Unclosed ` backtick before [^p-5].',
    '```md',
    '[^6]',
    '[^6]: fenced definition',
    '```',
    '````md',
    '```',
    '[^7]',
    '```',
    '````',
    '~~~',
    '[^8]',
    '~~~',
    '[^p-4]: note with `` `[^9]` `` inside',
    '[^p-5]: another note',
  ].join('\n');

  assert.equal(footnoteSyntax.relabelFootnotes(input, label => `p-${label}`), expected);

  // An unclosed fence runs to EOF (CommonMark), while a backtick in a backtick-fence info string is not a fence.
  assert.equal(
    footnoteSyntax.relabelFootnotes('```md\n[^1]\n[^1]: unclosed fence', label => `p-${label}`),
    '```md\n[^1]\n[^1]: unclosed fence',
  );
  assert.equal(
    footnoteSyntax.relabelFootnotes('``` `[^1]`\nReal [^2].', label => `p-${label}`),
    '``` `[^1]`\nReal [^p-2].',
  );
  assert.deepEqual(footnoteSyntax.fenceMask(['```md', '[^1]', '```', 'plain']), [true, true, true, false]);
});

test('takeFootnotes ignores fenced definitions/marks and inline code spans while binding real marks', () => {
  const fallback = new Map([['o-2', 'fallback two'], ['o-3', 'fallback three'], ['o-5', 'fallback five']]);
  fallback.prefix = 'o';

  const lines = [
    'Intro [^1] and `[^2]` and `` `[^3]` `` and ``` ``[^4]`` ```.',
    'Orphan ` tick then [^5] and missing [^6].',
    '```md',
    'Example [^2] and [^1]',
    '[^1]: fenced fake definition',
    '[^7]: another fenced definition',
    '```',
    '  ~~~text',
    '  [^3]',
    '  [^8]: tilde fenced definition',
    '  ~~~',
    '[^1]: real definition',
  ];

  const taken = takeFootnotes(lines, 'n', fallback);

  assert.deepEqual(taken.lines, [
    'Intro [^n-1] and `[^2]` and `` `[^3]` `` and ``` ``[^4]`` ```.',
    'Orphan ` tick then [^o-5] and missing [^n-6].',
    '```md',
    'Example [^2] and [^1]',
    '[^1]: fenced fake definition',
    '[^7]: another fenced definition',
    '```',
    '  ~~~text',
    '  [^3]',
    '  [^8]: tilde fenced definition',
    '  ~~~',
  ]);
  assert.deepEqual([...taken.pool], [['n-1', 'real definition']]);
  assert.deepEqual([...taken.defined], ['1']);
  assert.deepEqual([...taken.borrowed], [['5', 1]]);
  assert.deepEqual([...taken.missing], [['6', 1]]);

  // Duplicate real definitions bind by position without being disturbed by a fenced definition between them.
  const multi = takeFootnotes(['first[^1]', '```', '[^1]: fenced', '```', '[^1]: one', 'second[^1]', '[^1]: two'], 'o');
  assert.deepEqual(multi.lines, ['first[^o-1]', '```', '[^1]: fenced', '```', 'second[^o2-1]']);
  assert.deepEqual([...multi.pool], [['o-1', 'one'], ['o2-1', 'two']]);
});

test('footnoteProblems ignores fenced code blocks and inline code spans but still catches real issues', () => {
  const clean = [
    'Valid mark [^1] with `[^2]`, `` `[^3]` ``, ``` ``[^4]`` ``` and unclosed ` tick [^1].',
    '```md',
    'Example [^99]',
    '[^99]: example definition inside fence',
    '[^1]: duplicate looking definition inside fence',
    '```',
    '~~~~',
    '```',
    '[^88]',
    '[^88]: nested fence example',
    '~~~~',
    '',
    '[^1]: real definition',
  ].join('\r\n');

  assert.deepEqual(footnoteProblems(clean), []);

  // A definition whose only mark is inside code is still reported as unmarked.
  const onlyInCode = [
    'Look at `[^1]` and `` `[^1]` ``.',
    '```',
    '[^1]',
    '```',
    '',
    '[^1]: real definition',
  ].join('\n');
  assert.deepEqual(footnoteProblems(onlyInCode), ['[^1] is marked nowhere']);

  // A real missing mark after an unclosed backtick is still caught.
  assert.deepEqual(footnoteProblems('Orphan ` then [^2]\n\n[^1]: real'), ['[^2] has no footnote', '[^1] is marked nowhere']);
});

test('knownFootnotes skips definitions inside fenced code blocks and keeps real definitions', () => {
  const text = [
    'Body [^1].',
    '```md',
    `[^1]: 「${FAKE}」 (s1)`,
    '```',
    '~~~',
    '[^2]: 「another fenced quote」 (s2)',
    '~~~',
    '````',
    '```',
    '[^3]: 「nested fenced quote」 (s3)',
    '```',
    '````',
    '',
    `[^1]: 「${REAL}」 (s1)`,
    `[^2]：「${OTHER}」 (s2)`,
  ].join('\r\n');

  const known = knownFootnotes(text);
  assert.equal(known.has(`「${REAL}」 (s1)`), true);
  assert.equal(known.has(`「${OTHER}」 (s2)`), true);
  assert.equal(known.has(`「${FAKE}」 (s1)`), false);
  assert.equal(known.has('「another fenced quote」 (s2)'), false);
  assert.equal(known.has('「nested fenced quote」 (s3)'), false);
  assert.equal(known.size, 2);
});

test('settleFootnotes preserves fenced and multi-backtick inline code marks without dropping them', () => {
  const byId = new Map([
    ['s1', { id: 's1', title: 'Lecture 1', text: `Opening. ${REAL} Closing.` }],
    ['s2', { id: 's2', title: 'Lecture 2', text: `Opening. ${OTHER} Closing.` }],
  ]);
  const pool = new Map([
    ['n-1', `「${REAL}」 (s1)`],
    ['n-1b', `「${REAL}」 (s1)`],
    ['n-2', `「${OTHER}」 (s2)`],
    ['n-6', `「${FAKE}」 (s1)`],
    ['o-kept', 'hand-written note kept as written'],
  ]);
  const body = [
    'First [^n-1] and same [^n-1b], inline `[^2]`, `` `[^3]` ``, ``` ``[^4]`` ```.',
    'Dropped [^n-6] and missing [^n-9] and kept [^o-kept], plus orphan ` tick [^n-1].',
    '```md',
    'Fenced [^2] and [^n-2] and [^n-9]',
    '[^2]: literal definition inside fence',
    '```',
    '~~~',
    'Tilde [^n-2]',
    '~~~',
  ].join('\r\n');

  const settled = settleFootnotes(body, pool, {
    byId,
    language: 'en',
    known: new Set(['hand-written note kept as written']),
  });

  // Code marks stay intact; real marks are renumbered/deduplicated/dropped properly; CRLF in body preserved.
  const [settledBody, sourcesPart] = settled.text.split('\n\n**Sources**\n\n');
  assert.equal(settledBody, [
    'First [^1] and same [^1], inline `[^2]`, `` `[^3]` ``, ``` ``[^4]`` ```.',
    'Dropped and missing and kept [^2], plus orphan ` tick [^1].',
    '```md',
    'Fenced [^2] and [^n-2] and [^n-9]',
    '[^2]: literal definition inside fence',
    '```',
    '~~~',
    'Tilde [^n-2]',
    '~~~',
  ].join('\r\n'));

  assert.equal(
    sourcesPart,
    `[^1]: [“${REAL}”](studyhub://source/s1) · Lecture 1\n[^2]: hand-written note kept as written`,
  );
  // Neither fenced nor inline code marks are dropped; [^n-2] only appeared in fences so it is unused.
  assert.deepEqual(settled.dropped, [
    { n: '6', quote: FAKE, reason: 'not-found' },
    { n: '9', quote: '', reason: 'no-footnote' },
  ]);
  assert.deepEqual(settled.unused, ['2']);
  assert.deepEqual(settled.unchecked, [{ n: '2', was: 'kept' }]);
  assert.equal(settled.kept, 2);
  assert.deepEqual(footnoteProblems(settled.text), []);
});

test('writeBookPoint end-to-end keeps fenced and inline footnote syntax intact and does not trust fenced definitions as known', () => {
  const { state } = bookLibrary();
  const what = openCourseBook(state, {}).nodes[0].children[0];
  const record = state.sources.find(source => source.provenance === 'course-book-doc');
  const fileText = () => record.bookDoc.files[what.files.gen].text;

  const markdown = [
    '#### 语法示例',
    '',
    '真实引用[^1]，行内代码 `[^2]` 与 `` `[^3]` `` 与 ``` ``[^4]`` ```，孤立反引号 ` 后引用[^1]。',
    '',
    '```markdown',
    '示例代码里的角标[^2]和[^99]',
    `[^2]: 「${FAKE}」 (document-l1-p1)`,
    '```',
    '',
    `[^1]: 「${REAL}」 (document-l1-p1)`,
  ].join('\n');

  const first = writeBookPoint(state, { hid: what.hid, markdown });
  assert.equal(first.status, 'saved');
  assert.deepEqual(first.dropped, []);

  const saved = fileText();
  assert.ok(saved.includes('行内代码 `[^2]` 与 `` `[^3]` `` 与 ``` ``[^4]`` ```，孤立反引号 ` 后引用[^1]。'));
  assert.ok(saved.includes(`\`\`\`markdown\n示例代码里的角标[^2]和[^99]\n[^2]: 「${FAKE}」 (document-l1-p1)\n\`\`\``));
  assert.deepEqual(footnoteProblems(saved.split('\n').filter(line => !/^\[练/.test(line)).join('\n')), []);

  // A follow-up edit adding a real footnote with the same fake quote as the fenced example must drop it, not keep it as known.
  const second = writeBookPoint(state, {
    hid: what.hid,
    edits: [{
      find: '孤立反引号 ` 后引用[^1]。',
      replace: `孤立反引号 \` 后引用[^1]，伪造[^8]。\n\n[^8]: 「${FAKE}」 (document-l1-p1)`,
    }],
  });
  assert.equal(second.status, 'saved');
  assert.deepEqual(second.dropped, [{ n: '8', quote: FAKE, reason: 'not-found' }]);
  assert.ok(fileText().includes('行内代码 `[^2]` 与 `` `[^3]` `` 与 ``` ``[^4]`` ```，孤立反引号 ` 后引用[^1]，伪造。'));
  assert.ok(fileText().includes(`\`\`\`markdown\n示例代码里的角标[^2]和[^99]\n[^2]: 「${FAKE}」 (document-l1-p1)\n\`\`\``));

  // Removing the only real footnote (marks + definition) succeeds even when [^1] appears in code examples.
  const third = writeBookPoint(state, {
    hid: what.hid,
    edits: [
      { find: '真实引用[^1]', replace: '示例说明 `[^1]`' },
      { find: '孤立反引号 ` 后引用[^1]，伪造。', replace: '孤立反引号 ` 后无引用。' },
      { find: fileText().split('\n').find(line => line.startsWith('[^1]:')), replace: '' },
    ],
  });
  assert.equal(third.status, 'saved');
  assert.deepEqual(third.dropped, []);
  assert.ok(fileText().includes('示例说明 `[^1]`'));
  assert.ok(fileText().includes('示例代码里的角标[^2]和[^99]'));
});
