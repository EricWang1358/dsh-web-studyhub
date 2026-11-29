import test from 'node:test';
import assert from 'node:assert/strict';
import { closeFences, bookIndex, assignHeadingIds } from '../lib/course-book-links.js';
import { headingsOf, shiftLevels } from '../lib/book-section-ops.js';
import { definedTerms } from '../lib/course-book-lookup.js';
import { weaveBlocks } from '../lib/course-book-ai-text.js';
import { atxLines, codeAndMathBlocks, fenceMask, closingFence, markdownHeadings, withoutInlineCode } from '../lib/contexts/notes/markdown-fences.js';

/* #1029: a code fence is read the way CommonMark reads it (one helper, lib/contexts/notes/markdown-fences.js): it is closed only by a fence of the same
   character that is at least as long, and a heading may be written with an underline (setext). The book, the export and the note from a question share it. */

const rows = text => text.split('\n');

test('fenceMask: a ``` fence is closed by ``` only, a ~~~ line inside it is code', () => {
  assert.deepEqual(fenceMask(rows('a\n```js\n~~~\ncode\n```\nb')), [false, true, true, true, true, false]);
});

test('fenceMask: a longer opening fence needs a closing run at least as long', () => {
  assert.deepEqual(fenceMask(rows('````\n```\nstill code\n````\nafter')), [true, true, true, true, false]);
  assert.deepEqual(fenceMask(rows('~~~~\n~~~\nstill code')), [true, true, true]);
});

test('fenceMask: a closing fence carries no text; an info string does not close', () => {
  assert.deepEqual(fenceMask(rows('```\n```js\ncode\n```\nafter')), [true, true, true, true, false]);
});

test('fenceMask: a backtick fence whose info string holds a backtick is no fence', () => {
  assert.deepEqual(fenceMask(rows('``` a`b\nplain')), [false, false]);
});

test('closingFence: the line that closes what is left open, in the opening character and at least its length', () => {
  assert.equal(closingFence(rows('text\n```js\ncode')), '```');
  assert.equal(closingFence(rows('~~~js\ncode')), '~~~');
  assert.equal(closingFence(rows('`````\ncode\n```')), '`````');
  assert.equal(closingFence(rows('~~~\ncode\n~~~')), '');
  assert.equal(closingFence(rows('no fence')), '');
});

test('closeFences closes an open ~~~ with ~~~, a long fence with a long one, and leaves a closed text alone', () => {
  assert.equal(closeFences('stem\n~~~js\nx = 1\n'), 'stem\n~~~js\nx = 1\n~~~');
  assert.equal(closeFences('````md\n```\ninner\n```\n'), '````md\n```\ninner\n```\n````');
  const closed = 'a\n~~~\nb\n~~~\nc';
  assert.equal(closeFences(closed), closed);
  assert.equal(closeFences('a\n```\nb\n~~~\n'), 'a\n```\nb\n~~~\n```', 'a ~~~ line does not close a ``` fence');
});

test('closeFences: the text stitched after a file with an open ~~~ is no longer code', () => {
  const first = closeFences('stem\n~~~js\nx = 1');
  const lines = rows(`${first}\n\n## Next`);
  assert.equal(fenceMask(lines).at(-1), false);
});

test('headings: a heading line inside a ~~~ fence that holds ``` lines is no heading', () => {
  const lines = rows('# One\n~~~\n```\n# not a heading\n~~~\n## Two');
  assert.deepEqual(headingsOf(lines).map(heading => heading.title), ['One', 'Two']);
  assert.deepEqual(bookIndex(lines.join('\n')).flat.map(node => node.title), ['One', 'Two']);
});

test('setext: Title + === is a level 1 heading, Title + --- a level 2 heading', () => {
  const lines = rows('Stem\n===\ntext\n\nSecond\n---\nmore');
  assert.deepEqual(headingsOf(lines).map(heading => [heading.at, heading.level, heading.title]), [[0, 1, 'Stem'], [4, 2, 'Second']]);
  assert.deepEqual(bookIndex(lines.join('\n')).flat.map(node => [node.level, node.title]), [[1, 'Stem'], [2, 'Second']]);
});

test('setext: a --- after a blank line is a thematic break, not a heading; so is one after a list item, a quote or a heading', () => {
  for (const text of ['text\n\n---\nmore', '- item\n---', '> quote\n---', '# Heading\n---', '---\nafter', 'a\n\n===\nb', '<!-- sh:qa id=1 -->\n---']) {
    assert.deepEqual(headingsOf(rows(text)).filter(heading => heading.title !== 'Heading'), [], text);
  }
});

test('setext: an underline inside a code fence is no heading', () => {
  assert.deepEqual(headingsOf(rows('```\nStem\n---\n```')), []);
});

test('setext: an id comment at the end of the text line is kept as the heading id', () => {
  const index = bookIndex('Title <!-- sh:id h7 -->\n===\n');
  assert.deepEqual(index.flat.map(node => [node.id, node.level, node.title]), [['h7', 1, 'Title']]);
});

test('setext: a heading that spans two lines is one heading', () => {
  assert.deepEqual(markdownHeadings(rows('First line\nsecond line\n---')).map(item => [item.at, item.level, item.text]), [[0, 2, 'First line second line']]);
});

test('shiftLevels writes a setext heading as an ATX heading of the shifted level and keeps the line count', () => {
  const lines = rows('Stem\n---\nbody\n# Own');
  const shifted = shiftLevels(lines, 1);
  assert.equal(shifted.length, lines.length);
  assert.deepEqual(shifted, ['### Stem', '', 'body', '## Own']);
  assert.deepEqual(shiftLevels(rows('Big\n===\nx'), 2), ['### Big', '', 'x']);
  assert.deepEqual(shiftLevels(rows('Big\nand wide\n===\nx'), 1), ['## Big and wide', '', '', 'x']);
});

test('shiftLevels leaves a thematic break and a fenced underline as they are', () => {
  const lines = rows('text\n\n---\n~~~\nStem\n---\n~~~');
  assert.deepEqual(shiftLevels(lines, 2), lines);
});

test('assignHeadingIds gives a setext heading an id and writes it as an ATX heading (more in tests/book-setext-normalised.test.mjs)', () => {
  assert.equal(assignHeadingIds('Stem\n===\n', { next: 1 }).text, '# Stem <!-- sh:id h1 -->\n\n');
});

test('definedTerms skips what a ~~~ fence holding ``` lines holds', () => {
  const text = '~~~\n```\n**Hidden**: x\n~~~\n**Shown**: y\n';
  assert.deepEqual(definedTerms(text).map(item => item.term), ['Shown']);
});

test('weaveBlocks keeps a paragraph that holds a ~~~ fence with a blank line and ``` lines whole', () => {
  const text = 'Intro.\n\n~~~\n```\n\nneedle words here\n~~~\n\nLast.';
  const block = { id: 'b', at: 'zzzzzzzz', about: 'needle words here', raw: '<ai>', start: 0, end: 0 };
  const woven = weaveBlocks([{ name: 'g', text }], [block]);
  const kinds = woven.parts.map(part => (part.block ? 'block' : part.text));
  assert.deepEqual(kinds, ['Intro.\n\n~~~\n```\n\nneedle words here\n~~~', 'block', 'Last.']);
});

test('codeAndMathBlocks: fences as fenceOpening/closesFence read them, math only when closed on the page, and nothing inside a block opens another', () => {
  const blocks = lines => codeAndMathBlocks(lines).map(({ at, end, kind }) => [at, end, kind]);
  assert.deepEqual(blocks(['```js', '$$', '```', '$$', '```', '$$']), [[0, 2, 'fence'], [3, 5, 'math']], 'a $$ in code and a ``` in math are content');
  assert.deepEqual(blocks(['echo $$ is the PID', '## Heading']), [], 'a $$ never closed opens no block');
  assert.deepEqual(blocks(['\\[', 'x', '\\]', '\\[1] Cormen']), [[0, 2, 'math']], 'a \\[1] citation is no opening');
  assert.deepEqual(blocks(['text', '~~~', 'code']), [[1, 2, 'fence']], 'a fence never closed runs to the last line');
  assert.deepEqual(blocks(['```inline```', '$$a$$', '$$a = 1$$ (`$$`)']), [], 'one-line spans open nothing');
});

test('stray dollar signs in separate prose lines do not swallow the headings between them', () => {
  for (const [first, last] of [
    ['The shell uses $$ for the PID.', 'It expands $$ in double quotes.'],
    ['Read the PID using $$', 'The wrapper expands $$'],
    ['$$ is the PID in a shell.', 'The wrapper expands $$'],
  ]) {
    const lines = [first, '## Normal heading', last];
    assert.deepEqual(codeAndMathBlocks(lines), []);
    assert.deepEqual(markdownHeadings(lines).map(heading => heading.text), ['Normal heading']);
  }
  const lines = ['Read the PID using $$', '## Normal heading', '$$', 'n + 1', '$$'];
  assert.deepEqual(codeAndMathBlocks(lines).map(({ at, end }) => [at, end]), [[2, 4]]);
  assert.deepEqual(markdownHeadings(lines).map(heading => heading.text), ['Normal heading']);
});

test('book headings and converted pages agree on which lines belong to display math', () => {
  const lines = ['Solution: $$', '# inside math', '$$', '\\[', '# inside bracket math', '\\]', '## After'];
  assert.deepEqual(codeAndMathBlocks(lines).map(({ at, end }) => [at, end]), [[0, 2], [3, 5]]);
  assert.deepEqual(markdownHeadings(lines).map(heading => heading.text), ['After']);
  assert.deepEqual(markdownHeadings(['$$x = 1$$', '---']), []);
  assert.deepEqual(codeAndMathBlocks(['Solution: $$', '  + x $$', '## After']).map(({ at, end }) => [at, end]), [[0, 1]]);
  assert.deepEqual(codeAndMathBlocks(['$$ x =', '+ z $$ (1)', '---']).map(({ at, end }) => [at, end]), [[0, 1]]);
  assert.deepEqual(markdownHeadings(['$$ x =', '+ z $$ (1)', '---']), []);
});

/* The follow-up to #1899: what a stray or a real `$$` does to the blocks and headings of a page, one row per input. `pre` is what the book read before the
   batch (headings by their own `$$` rule); the expected values are what the code is meant to do. Rows marked WRONG-TODAY failed on main after #1910. */
const MATH_ROWS = [
  ['a price before a stray $$', ['It costs $5 and $10.', '## Prices', 'Now $$ is cheap.'], [], ['Prices']],
  // WRONG-TODAY: a prose line that ends in `: $$` swallowed the headings up to the next line that ends in `$$`.
  ['a colon line, a heading, then a prose $$ (price)', ['Total price: $$', '## Next section', 'Pay 5 $$'], [], ['Next section']],
  ['a colon line, a heading, then a prose $$ (shell)', ['Print the PID: $$', '', '## Shell variables', '', 'The shell sets $$'], [], ['Shell variables']],
  ['a colon line, a heading, a prose $$, another heading', ['Total price: $$', '## Next section', 'Pay 5 $$', '## After'], [], ['Next section', 'After']],
  ['a colon line, text, a bare $$ close', ['Solution: $$', 'x = 1', '$$', '## After'], [[0, 2, 'math']], ['After']],
  ['a colon line, a # line inside, a bare $$ close', ['Solution: $$', '# inside math', '$$', '## After'], [[0, 2, 'math']], ['After']],
  ['a colon line, a heading, text, a bare $$ close', ['Total price: $$', '## Next section', 'Pay 5', '$$', '## After'], [[0, 3, 'math']], ['After']],
  ['a colon line, text, a prose-ended close', ['Solution: $$', '  + x $$', '## After'], [[0, 1, 'math']], ['After']],
  ['escaped dollar signs', [String.raw`Use \$\$ literally`, '## H', String.raw`and \$$ too`], [], ['H']],
  ['a $$ never closed', ['$$', 'x = 1', '## After unclosed'], [], ['After unclosed']],
  ['$$ inside a code fence', ['```sh', 'echo $$', '```', '## H1', 'echo $$ again'], [[0, 2, 'fence']], ['H1']],
  ['a fence line inside math', ['$$', '```', '$$', '## H2'], [[0, 2, 'math']], ['H2']],
  ['$$ in inline code', ['Use `$$` for pid', '## H3', 'and `$$` here'], [], ['H3']],
  ['bracket math', [String.raw`\[`, 'a', String.raw`\]`, '## H4'], [[0, 2, 'math']], ['H4']],
  ['bracket math never closed', [String.raw`\[`, '## H5'], [], ['H5']],
  ['CRLF lines', ['$$\r', '# in math\r', '$$\r', '## H7\r'], [[0, 2, 'math']], ['H7']],
  ['CRLF and an equation label', ['$$ x =\r', '+ z $$ (1)\r', '---\r', '## H8\r'], [[0, 1, 'math']], ['H8']],
  ['$$ opening a line of prose', ['$$ is the PID', 'and more text $$', '## H9'], [[0, 1, 'math']], ['H9']],
  ['a numbered equation', ['$$', 'E = mc^2', '$$ (2.1)', '## H10'], [[0, 2, 'math']], ['H10']],
  // The renderer takes `(label)` after a closing `$$` and nothing else: `\tag{1}` belongs inside the formula, so this line is no close.
  ['a close followed by a tag', ['$$', 'E = mc^2', String.raw`$$ \tag{1}`, '## H11'], [], ['H11']],
  ['two formulas on one line', ['$$a$$ and $$b$$', '## H12'], [], ['H12']],
  ['a latex # inside math', ['$$', String.raw`\#1`, '$$', '## H13'], [[0, 2, 'math']], ['H13']],
  // Only an opening at the edge of a line, or after a colon, counts: `so we get $$` is prose (a437a5d5b / c5f3fec5e).
  ['an opening after prose without a colon', ['so we get $$', 'a+b', '$$', '## H14'], [], ['H14']],
];

test('display math: blocks and headings of each shape of line a `$$` can stand in', () => {
  for (const [name, lines, blocks, headings] of MATH_ROWS) {
    assert.deepEqual(codeAndMathBlocks(lines).map(({ at, end, kind }) => [at, end, kind]), blocks, `${name}: blocks`);
    assert.deepEqual(markdownHeadings(lines).map(heading => heading.text), headings, `${name}: headings`);
  }
});

/* The line without its inline code spans, as it was before the follow-up: for each run of backticks, the next run of exactly the same length closes it
   (searched again from there each time a longer or shorter run is skipped, which is what made it slow). */
function referenceWithoutInlineCode(line) {
  const escapedAt = (text, index) => {
    let backslashes = 0;
    for (let at = index - 1; at >= 0 && text[at] === '\\'; at -= 1) backslashes += 1;
    return backslashes % 2 === 1;
  };
  let out = '';
  for (let at = 0; at < line.length;) {
    if (line[at] !== '`' || escapedAt(line, at)) { out += line[at]; at += 1; continue; }
    let end = at;
    while (end < line.length && line[end] === '`') end += 1;
    const ticks = line.slice(at, end);
    let close = line.indexOf(ticks, end);
    while (close !== -1 && (line[close - 1] === '`' || line[close + ticks.length] === '`')) close = line.indexOf(ticks, close + 1);
    if (close === -1) { out += ticks; at = end; } else at = close + ticks.length;
  }
  return out;
}

test('withoutInlineCode drops the same spans as before, on ordinary and awkward lines', () => {
  const lines = [
    '', 'no ticks at all', 'Use `$$` for the pid', '`` a ` b `` $$', '`a', 'a`', '```x``` y', '``a` b`` `c`', '` `` ` ``', '\\`not code` `code`','`a` `b` `c',
    '`` ` ` ``` ``', 'x ``` y `` z ` w ``` $$', '````a`` ``b```` c', '`a``b`', '``a`b``c`', '```', '` ` `', '\\\\` a `b` \\`','`' + ' ``x``'.repeat(50) + ' $$',
    Array.from({ length: 40 }, (_, at) => '`'.repeat(at + 1) + 'a').join('') + ' $$',
  ];
  // A fixed pseudo-random set over the characters that matter, so a failure names a line that can be run again.
  let seed = 12345;
  const next = limit => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % limit; };
  const alphabet = ['`', '`', '`', 'a', ' ', '\\', '$'];
  for (let count = 0; count < 4000; count += 1) lines.push(Array.from({ length: next(30) }, () => alphabet[next(alphabet.length)]).join(''));
  for (const line of lines) assert.equal(withoutInlineCode(line), referenceWithoutInlineCode(line), JSON.stringify(line));
});

test('withoutInlineCode takes time in proportion to the line, however the backtick runs are laid out', () => {
  // Runs of growing length ('`a', '``a', '```a', ...): every run opens a span that no later run closes, the layout that made each opening search the whole rest again.
  const graded = runs => Array.from({ length: runs }, (_, at) => '`'.repeat(at + 1) + 'a').join('') + ' $$';
  // A slow machine slows both sizes alike, so the ratio of the two times is what is compared: 4 times the text takes about 4 times as long, never 16 or more.
  const best = line => {
    let fastest = Infinity;
    for (let round = 0; round < 3; round += 1) {
      const started = process.hrtime.bigint();
      withoutInlineCode(line);
      fastest = Math.min(fastest, Number(process.hrtime.bigint() - started) / 1e6);
    }
    return Math.max(fastest, 0.05);
  };
  const small = graded(400), large = graded(800);
  assert.ok(large.length > 3.5 * small.length && large.length < 4.5 * small.length, `sizes ${small.length} and ${large.length}`);
  const ratio = best(large) / best(small);
  assert.ok(ratio < 10, `4x the text took ${ratio.toFixed(1)}x the time`);
});

test('display math: every reader of the scanner agrees on the heading a colon `$$` line used to hide', () => {
  const page = ['Print the PID: $$', '', '## Shell variables', '', 'The shell sets $$'];
  assert.deepEqual(headingsOf(page).map(heading => heading.title), ['Shell variables']);
  assert.deepEqual(atxLines(page), page);
});
