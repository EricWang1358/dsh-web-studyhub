/* The footnote syntax of the 复习全书's Markdown that both the book's writer (lib/book-footnotes.js) and the page made from an export
   (ui/book/book-html.js) read. Here and not in lib/book-footnotes.js, which reaches modules that need Node (the browser build cannot bundle them). Pure. */
import { fenceMask } from './contexts/notes/markdown-fences.js';

/** Each move, merge or export may add a label prefix or suffix. */
export const MARK_SOURCE = /\[\^([\p{L}\p{M}\p{N}_-]+)\]/u.source;
export const MARK = new RegExp(MARK_SOURCE, 'u');
export const MARKS = new RegExp(MARK_SOURCE, 'gu');
export const AT_MARK = new RegExp(`^${MARK_SOURCE}`, 'u');
export const REFERENCE_SOURCE = `${MARK_SOURCE}(?![:：])`;
export const REFERENCES = new RegExp(REFERENCE_SOURCE, 'gu');

/** A definition line; a chat writing Chinese may type the full-width colon. */
export const DEFINITION = new RegExp(`^${MARK_SOURCE}[:：][ \\t]*(.*)$`, 'u');

const INLINE_CODE = /(`+[^`]*`+)/;

/** Rename marks and definitions while preserving literal code examples. */
export function relabelFootnotes(text, name) {
  const source = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!source.includes('[^')) return source;
  const lines = source.split('\n'), fenced = fenceMask(lines);
  return lines.map((line, at) => fenced[at] ? line : line.split(INLINE_CODE).map((part, index) =>
    index % 2 ? part : part.replace(MARKS, (_, label) => `[^${name(label)}]`)).join('')).join('\n');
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
