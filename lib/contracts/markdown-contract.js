// @ts-check
/* Markdown syntax and media rules shared by the browser's note, document and book readers. */
export { closesFence, fenceMask, fenceOpening } from '../contexts/notes/markdown-fences.js';
export { AT_MARK, DEFINITION, MARK, MARK_SOURCE, MARKS, QUOTE_PAIRS, citeKey, isLabelLine } from '../footnote-syntax.js';
export { answerCardQuoteWords } from './book/answer-card-quote.js';
export { noteAutoTitle, parseCiteHref } from '../contexts/notes/note-links.js';
export { formulaAt } from '../math-scan.js';
export { unescapeModelText } from '../model-text.js';
export { detectRasterImageMime, MAX_LOCAL_IMAGE_BYTES, safeRasterDataUri, safeStudyImage } from '../study-image-policy.js';

/** @typedef {import('../contexts/notes/note-links.js').NoteCitation} NoteCitation */
/** @typedef {import('../contexts/notes/note-links.js').NoteTitleParts} NoteTitleParts */
/** @typedef {import('../contexts/notes/markdown-fences.js').MarkdownFence} MarkdownFence */
