// @ts-check
/* Code fences and headings of a Markdown text, read the way CommonMark reads them (#1029). Pure and browser-safe: the book (lib/course-book-links.js,
   lib/book-section-ops.js, lib/course-book-lookup.js, lib/course-book-ai-text.js, lib/course-book-export.js, lib/book-footnote-binding.js,
   lib/book-parked-text.js), its reader and HTML (ui/Markdown.jsx, ui/book/book-html.js) and the note written from a question
   (lib/contexts/notes/question-note.js) all decide "is this line code?" and "which lines are headings?" here, so they never disagree. Not on it yet, and
   still reading a fence as a toggle of any ``` or ~~~ line: ui/term-marker.js (the marks of a card's own text), which is no book text.

   A converter's page (the outline of a converted PDF in lib/converted-document.js, the blocks of a local MinerU page in lib/mineru-local.js) is read with
   codeAndMathBlocks: the same fences, and display math written the ways converters write it (`$$`, also after text on its line, and `\[ … \]`). A math
   block is one only when its closing line follows on the same page; a block that is never closed is none (#1852).

   A fence opens with 3 or more backticks or tildes (a backtick fence's info string holds no backtick) and is closed only by a fence of the SAME character at
   least as long as the opening one, with nothing after it but spaces. Every other fence-looking line inside is code. Leading spaces are not counted (a fence
   in a list item is indented), as the book always read them.

   A heading is an ATX line (`## Title`) or a setext one: one or more text lines under which a line of `=` (level 1) or `-` (level 2) stands. A `---` after a
   blank line, a list item, a quote, a heading or a fence is a thematic break, not an underline; so are the book's own lines: a footnote or link reference
   definition, an HTML comment marker, a table row, and a `$$` math block, whose lines are no text of a title. */

/** @typedef {{ char: string, length: number }} MarkdownFence */

const OPEN = /^\s*(`{3,}|~{3,})([^\n]*)$/;
const CLOSE = /^\s*(`{3,}|~{3,})\s*$/;
const ATX = /^(#{1,6})\s+(.*?)\s*$/;
const UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
/** A line that starts a block of its own: a quote, a list item, an HTML line (the book's comment markers), a table row, a thematic break, a footnote or link
    reference definition, a math block line, an indented code line. */
const BLOCK_START = /^(?:\s*(?:>|[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$)|<|\|)|\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$| {0,3}\[\^?[^\]\n]+\]:\s*\S| {4,}|\t)/;

/**
 * The fence opened by a line.
 * @param {string} line
 * @returns {MarkdownFence | null}
 */
export function fenceOpening(line) {
  const found = OPEN.exec(line);
  return found && !(found[1][0] === '`' && found[2].includes('`')) ? { char: found[1][0], length: found[1].length } : null;
}
/** Whether `line` closes the fence `open` ({ char, length }): the same character, at least as long, nothing after it.
 * @param {string} line
 * @param {MarkdownFence} open
 */
export function closesFence(line, open) {
  const close = CLOSE.exec(line);
  return !!close && close[1][0] === open.char && close[1].length >= open.length;
}

/** What the lines hold of code fences: { mask, open }. `mask[i]` is true for a fence line and for every line inside a fence; `open` is { char, length } of a fence
    still open at the end, else null.
 * @param {Iterable<string>} lines
 * @returns {{mask: boolean[], open: MarkdownFence | null}}
 */
function scan(lines) {
  const mask = [];
  let open = null;
  for (const line of lines) {
    if (open) {
      mask.push(true);
      if (closesFence(line, open)) open = null;
      continue;
    }
    open = fenceOpening(line);
    mask.push(open !== null);
  }
  return { mask, open };
}

/**
 * One boolean per line indicating whether it is a fence line or inside a fence.
 * @param {Iterable<string>} lines
 */
export const fenceMask = lines => scan(lines).mask;

/** The line that closes the fence a text leaves open (its character, at least its length), or '' when no fence is open. */
export function closingFence(lines) {
  const { open } = scan(lines);
  return open ? open.char.repeat(open.length) : '';
}

const escaped = (text, index) => {
  let backslashes = 0;
  for (let at = index - 1; at >= 0 && text[at] === '\\'; at -= 1) backslashes += 1;
  return backslashes % 2 === 1;
};
function countUnescaped(text, token) {
  let count = 0;
  for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at)) {
    if (escaped(text, at)) at += 1;
    else { count += 1; at += token.length; }
  }
  return count;
}
/** The line without its inline code spans (`` `$$` `` is no delimiter). Exported for its test. */
export function withoutInlineCode(line) {
  if (!line.includes('`')) return line;
  // Every run of backticks once, by its length: a span opened by a run of n backticks ends at the next run of exactly n (CommonMark), so each opening finds
  // its close from a list kept per length, and a cursor that only moves forward makes the whole line one pass.
  const runs = new Map();
  for (let at = 0; at < line.length;) {
    if (line[at] !== '`') { at += 1; continue; }
    let end = at;
    while (end < line.length && line[end] === '`') end += 1;
    const run = runs.get(end - at) ?? { starts: [], next: 0 };
    run.starts.push(at);
    runs.set(end - at, run);
    at = end;
  }
  let out = '';
  for (let at = 0; at < line.length;) {
    if (line[at] !== '`' || escaped(line, at)) { out += line[at]; at += 1; continue; }
    let end = at;
    while (end < line.length && line[end] === '`') end += 1;
    // A run that starts after an escaped backtick (`` \``x` ``) has a length no whole run has: nothing closes it.
    const run = runs.get(end - at);
    while (run && run.next < run.starts.length && run.starts[run.next] < end) run.next += 1;
    if (!run || run.next === run.starts.length) { out += line.slice(at, end); at = end; } else at = run.starts[run.next] + (end - at);
  }
  return out;
}
const endsWithUnescaped = (line, token) => line.endsWith(token) && !escaped(line, line.length - token.length);

function hasDollarClose(line) {
  const at = line.lastIndexOf('$$');
  if (at === -1 || escaped(line, at)) return false;
  const suffix = line.slice(at + 2);
  // Match the optional equation label accepted by the Markdown renderer.
  return !suffix || /^[ \t]*\([^)$\r\n]+\)$/.test(suffix);
}

/** A display formula begins at the edge of a line. A converter may put the opening `$$` after a colon introducing the formula. */
function mathOpening(line) {
  if (!line.includes('$$') && !line.includes('\\[')) return null;
  const trimmed = withoutInlineCode(line).trim();
  const dollars = countUnescaped(trimmed, '$$');
  if (dollars % 2 === 1) {
    if (trimmed === '$$') return '$$';
    if (/[:：][ \t]*\$\$$/.test(trimmed)) return 'colon-dollar';
    if (trimmed.startsWith('$$')) return 'leading-dollar';
  } else if (dollars > 0 && trimmed.startsWith('$$') && hasDollarClose(trimmed)) {
    return 'single-line';
  }
  const trailing = endsWithUnescaped(trimmed, '\\[');
  const leading = trimmed.startsWith('\\[') && !/^\\\[[^[\]\\]*\]/.test(trimmed);
  if (leading && endsWithUnescaped(trimmed, '\\]') && countUnescaped(trimmed, '\\[') === countUnescaped(trimmed, '\\]')) return 'single-line';
  return (trailing || leading) && countUnescaped(trimmed, '\\[') > countUnescaped(trimmed, '\\]') ? '\\]' : null;
}

function closesMath(line, close) {
  if (!line.includes(close)) return false;
  const plain = withoutInlineCode(line).trim();
  if (close === '$$') return hasDollarClose(plain) && countUnescaped(plain, '$$') % 2 === 1;
  return countUnescaped(plain, close) > 0;
}

/** The code fences and display-math blocks of a converter's page, in order: [{ at, end, kind: 'fence' | 'math' }], `at` the opening line, `end` the
    closing one. A fence never closed runs to the last line, as CommonMark reads it; a math opening never closed is no block, its line is text. Inside a block
    only its own closing line counts, so a ``` line in math and a `$$` line in code are content. */
export function codeAndMathBlocks(lines, { includeSingleLineMath = false } = {}) {
  const blocks = [];
  // The first matching line at or after each index (lines.length: none), so looking for a close or heading is no walk to the page end.
  const nextMatching = predicate => {
    const next = new Array(lines.length + 1).fill(lines.length);
    for (let at = lines.length - 1; at >= 0; at -= 1) next[at] = predicate(lines[at], at) ? at : next[at + 1];
    return next;
  };
  const closes = {};
  const allCloses = {};
  let headings;
  // Mark closed code fences up front, so successive math openings never walk over the same fenced delimiters.
  const fencedFrom = new Array(lines.length).fill(-1);
  for (let at = 0; at < lines.length; at += 1) {
    const fence = fenceOpening(lines[at]);
    if (!fence) continue;
    let end = at + 1;
    while (end < lines.length && !closesFence(lines[end], fence)) end += 1;
    if (end >= lines.length) break;
    fencedFrom.fill(at, at, end + 1);
    at = end;
  }
  for (let at = 0; at < lines.length; at += 1) {
    const fence = fenceOpening(lines[at]);
    if (fence) {
      let end = at + 1;
      while (end < lines.length && !closesFence(lines[end], fence)) end += 1;
      blocks.push({ at, end: Math.min(end, lines.length - 1), kind: 'fence' });
      at = end;
      continue;
    }
    const opening = mathOpening(lines[at]);
    if (!opening) continue;
    if (opening === 'single-line') {
      if (includeSingleLineMath) blocks.push({ at, end: at, kind: 'math' });
      continue;
    }
    // An opening at the edge of a line of prose (`$$ is the PID`, `Print the PID: $$`) may be a stray dollar pair, unlike a line that is a bare `$$`.
    const stray = opening === 'leading-dollar' || opening === 'colon-dollar';
    const close = stray ? '$$' : opening;
    closes[close] ??= nextMatching((line, index) => fencedFrom[index] === -1 && closesMath(line, close));
    let end = closes[close][at + 1];
    // An earlier math block can consume what looked like a code opener in the prepass.
    if (fencedFrom[at] !== -1) {
      allCloses[close] ??= nextMatching(line => closesMath(line, close));
      const closer = allCloses[close][at + 1];
      if (fencedFrom[closer] === fencedFrom[at]) end = closer;
    }
    if (end >= lines.length) continue;
    // Two prose fragments with a delimiter at opposite edges need a clearer close before consuming a heading between them.
    if (stray && lines[end].trim() !== '$$') {
      headings ??= nextMatching((line, index) => fencedFrom[index] === -1 && ATX.test(line));
      if (headings[at + 1] <= end) continue;
    }
    blocks.push({ at, end, kind: 'math' });
    at = end;
  }
  return blocks;
}

/** The headings of the lines, outside code fences, in order: [{ at, last, end, level, text, setext }]. `at` is the heading's first line, `last` the line that
    ends its text (where its id comment is written), `end` its last line (the underline of a setext heading). `text` is the title as written (a setext
    title over several lines is joined with spaces). */
export function markdownHeadings(lines) {
  const mask = new Array(lines.length).fill(false), out = [];
  for (const { at, end } of codeAndMathBlocks(lines, { includeSingleLineMath: true })) mask.fill(true, at, end + 1);
  // `floor`: the first line a paragraph over the next underline may start at (after a heading). `blocked`: the last line known to belong to a block of its own that
  // an underline did not make a heading: a walk back that reaches it ends there, so every line is walked over once.
  let floor = 0, blocked = -1;
  lines.forEach((line, at) => {
    if (mask[at]) return;
    const atx = ATX.exec(line);
    if (atx) { out.push({ at, last: at, end: at, level: atx[1].length, text: atx[2], setext: false }); floor = at + 1; return; }
    const underline = UNDERLINE.exec(line);
    if (!underline || at <= floor) return;
    const paragraph = index => index >= floor && lines[index].trim() !== '' && !mask[index] && !ATX.test(lines[index]);
    const refuse = () => { blocked = at; };
    let first = at - 1;
    if (!paragraph(first)) return;
    if (first <= blocked || BLOCK_START.test(lines[first])) return refuse();
    while (paragraph(first - 1)) {
      first -= 1;
      if (first <= blocked || BLOCK_START.test(lines[first])) return refuse();
    }
    out.push({ at: first, last: at - 1, end: at, level: underline[1][0] === '=' ? 1 : 2, text: lines.slice(first, at).map(row => row.trim()).join(' '), setext: true });
    floor = at + 1;
  });
  return out;
}

/** A heading written as one ATX line: `level` and `text` as given; the lines of a setext heading below its first become empty, so no line moves. `heading` is
    an item of markdownHeadings (its `at` and `end`). Changes `out` in place. */
export function writeAtx(out, heading, level, text) {
  out[heading.at] = `${'#'.repeat(level)} ${text}`;
  for (let line = heading.at + 1; line <= heading.end; line += 1) out[line] = '';
}

/** The lines with every setext heading written as an ATX heading of its level (an id comment in its text stays in it). The reader, the 目录 and the export of
    the book know ATX headings only, so every place that takes a file into the book writes them this way. Lines without a setext heading come back as they were. */
export function atxLines(lines) {
  const out = lines.slice();
  for (const heading of markdownHeadings(lines)) if (heading.setext) writeAtx(out, heading, heading.level, heading.text);
  return out;
}
