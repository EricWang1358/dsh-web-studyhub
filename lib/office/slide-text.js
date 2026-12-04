import { isFigurePlaceholder } from '../contexts/materials/unread-visuals.js';

/* The text a slide is stored as. Both PowerPoint readers (pptx.js, ppt.js) write it here, and it is read back here where only a page's own words matter:
   the heading "## 第 N 页 · <title>", the slide's text blocks, then the speaker notes under "备注：". */

const NOTES_LABEL = '备注：';

/** blocks: the slide's text blocks in order; notes: the speaker notes. -> the stored text, '' for a slide with nothing to say. */
export function slideText(number, title, blocks, notes) {
  const parts = [...blocks, ...(notes ? [`${NOTES_LABEL}\n${notes}`] : [])];
  return title || parts.length ? [`## 第 ${number} 页${title ? ` · ${title}` : ''}`, ...parts].join('\n\n') : '';
}

const HEADING = /^## 第 \d+ 页(?: · .*)?$/;
// A line that only numbers the page ("12", "- 3 -", "第 3 页", "3 / 40"): a slide's, or one a PDF page carries.
const PAGE_NUMBER = /^[-–—·\s]*(?:第\s*)?\d+(?:\s*[页张])?(?:\s*\/\s*\d+)?[-–—·\s]*$/;

/** The lines of a page's text that are its own words: not the heading a slide reader wrote over it (with the title), a bare page number, the notes label,
    a converter's figure mark or a blank. */
export function ownPageLines(text) {
  const lines = String(text).split('\n').map(line => line.trim());
  if (HEADING.test(lines[0])) lines.shift();
  return lines.filter(line => line && line !== NOTES_LABEL && !PAGE_NUMBER.test(line) && !isFigurePlaceholder(line));
}

/** Trim leading and trailing ASCII spaces and tabs in O(N) time without regex backtracking. */
export function trimSpacesAndTabs(text) {
  let start = 0, end = text.length;
  while (start < end && (text[start] === ' ' || text[start] === '\t')) start += 1;
  while (end > start && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  return text.slice(start, end);
}

/** Collapse newlines and surrounding whitespace into single spaces in O(N) time. */
export const collapseLineBreaks = text => (text.includes('\n') ? text.split('\n').map(part => part.trim()).filter(Boolean).join(' ') : text.trim());
