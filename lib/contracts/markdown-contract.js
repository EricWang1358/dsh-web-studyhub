// @ts-check
/* The Markdown syntax shared by the browser's note, document and book readers. */
export { closesFence, fenceMask, fenceOpening } from '../contexts/notes/markdown-fences.js';
export { AT_MARK, DEFINITION, MARK, MARK_SOURCE, MARKS, QUOTE_PAIRS, citeKey, isLabelLine } from '../footnote-syntax.js';

/** @typedef {import('../contexts/notes/markdown-fences.js').MarkdownFence} MarkdownFence */
