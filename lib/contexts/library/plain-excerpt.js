const BOOK_LINK_LINE = /studyhub:\/\/(?:practice|qa)\b/;
const INLINE_CODE_SPLIT = /(`+[^`\n]*`+)/;

const stripPairedMarks = (piece) => piece
  .replace(/(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
  .replace(/\*(?=[^\s*])([^*\n]*?[^\s*])\*/g, '$1');

/** Convert Markdown text into clean, readable plain text with syntax markers stripped. */
export function markdownToPlainText(markdown) {
  if (!markdown) return '';
  return String(markdown)
    .replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .split('\n')
    .filter((line) => !BOOK_LINK_LINE.test(line) && !/^\s*```/.test(line))
    .join('\n')
    .replace(/^\[\^[^\]]+\]:[^\n]*/gm, ' ')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*(?:>[ \t]*)+/gm, '')
    .replace(/^[ \t]*(?:[-*+]|\d+\.)[ \t]+/gm, '')
    .split(INLINE_CODE_SPLIT)
    .map((piece, idx) => (idx % 2 ? piece.replace(/`/g, '') : stripPairedMarks(piece)))
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Short single-line plain-text preview stripped of Markdown syntax (used by snapshot.notes excerpt). */
export function plainExcerpt(markdown, max = 160) {
  const clean = markdownToPlainText(markdown).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean;
}
