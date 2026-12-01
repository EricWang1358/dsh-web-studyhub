/* The footnote syntax of the 复习全书's Markdown that both the book's writer (lib/book-footnotes.js) and the page made from an export
   (ui/book/book-html.js) read. Here and not in lib/book-footnotes.js, which reaches modules that need Node (the browser build cannot bundle them). Pure. */
import { fenceMask } from './contexts/notes/markdown-fences.js';

export { fenceMask };

/** Each move, merge or export may add a label prefix or suffix. */
export const MARK_SOURCE = /\[\^([\p{L}\p{M}\p{N}_-]+)\]/u.source;
export const MARK = new RegExp(MARK_SOURCE, 'u');
export const MARKS = new RegExp(MARK_SOURCE, 'gu');
export const AT_MARK = new RegExp(`^${MARK_SOURCE}`, 'u');
export const REFERENCE_SOURCE = `${MARK_SOURCE}(?![:：])`;
export const REFERENCES = new RegExp(REFERENCE_SOURCE, 'gu');

/** A definition line; a chat writing Chinese may type the full-width colon. */
export const DEFINITION = new RegExp(`^${MARK_SOURCE}[:：][ \\t]*(.*)$`, 'u');

const escaped = (text, index) => {
  let backslashes = 0;
  for (let at = index - 1; at >= 0 && text[at] === '\\'; at -= 1) backslashes += 1;
  return backslashes % 2 === 1;
};

/** Apply `transform` only to slices of `line` outside CommonMark §6.1 inline code spans (O(N), no ReDoS). */
export function mapOutsideInlineCode(line, transform) {
  const source = String(line ?? '');
  if (!source.includes('`')) return transform(source);
  const runs = new Map();
  for (let at = 0; at < source.length;) {
    if (source[at] !== '`') { at += 1; continue; }
    let end = at + 1;
    while (end < source.length && source[end] === '`') end += 1;
    let run = runs.get(end - at);
    if (!run) { run = { starts: [], next: 0 }; runs.set(end - at, run); }
    run.starts.push(at);
    at = end;
  }
  let out = '', plainStart = 0;
  for (let at = 0; at < source.length;) {
    if (source[at] !== '`' || escaped(source, at)) { at += 1; continue; }
    let end = at + 1;
    while (end < source.length && source[end] === '`') end += 1;
    const len = end - at, run = runs.get(len);
    while (run && run.next < run.starts.length && run.starts[run.next] < end) run.next += 1;
    if (!run || run.next === run.starts.length) { at = end; continue; }
    if (at > plainStart) out += transform(source.slice(plainStart, at));
    const closeEnd = run.starts[run.next] + len;
    out += source.slice(at, closeEnd);
    at = closeEnd;
    plainStart = closeEnd;
  }
  if (plainStart < source.length) out += transform(source.slice(plainStart));
  return out;
}

/** Rename marks and definitions while preserving literal code examples. */
export function relabelFootnotes(text, name) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!source.includes('[^')) return source;
  const lines = source.split('\n'), fenced = fenceMask(lines);
  return lines.map((line, at) => (fenced[at] ? line : mapOutsideInlineCode(line, part => part.replace(MARKS, (_, label) => `[^${name(label)}]`)))).join('\n');
}

/** Keep existing numeric keys without losing precision on longer labels. */
export function citeKey(label) {
  const number = /^\d+$/.test(label) ? Number(label) : NaN;
  return Number.isSafeInteger(number) ? number : label;
}

/** The pairs a footnote's quote may be put in (opening mark -> closing mark); the writer reads a quote by them and the page of an export cuts it by them. */
export const QUOTE_PAIRS = Object.freeze({ '「': '」', '『': '』', '“': '”', '‘': '’', '"': '"', "'": "'" });

/** The label line of the 出处 list (either language), which the writer takes out and puts back with the footnotes. */
export const isLabelLine = line => /^\*\*(出处|Sources)\*\*$/.test(line.trim());
