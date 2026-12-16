// @ts-check
/* How the reader sets plain text (TXT, transcripts, PDF page text, slides) for
   reading: paragraphs, which of them are headings, which keep their line
   breaks, and the sections the outline lists. The text of every paragraph is
   the stored text unchanged (only blank-line separators are dropped), so
   passage capture and citation highlighting, which match the rendered text
   without whitespace, keep working. Pure helpers, no DOM. */
import { splitStudyMath } from '../../study-media.js';
import { findFootnotes, fenceOpenAfter } from '../../../lib/contracts/page-footnotes-contract.js';
import { sectionsOf, isSectionLabel, isTranscriptFurniture } from '../../../lib/contracts/coverage-resume.js';

const SENTENCE_END = /[。．.!！?？；;:：,，、…)）”"』」\]]$/;
const HEADING_MAX = 60;
/* A list item: a bullet, or a number/letter followed by a mark. "3.1 标题" is not one. */
const LIST_MARK = /^\s*(?:[-*•·▪◦‣–—]\s+\S|\d{1,3}[.)]\s+\S|\d{1,3}[、．]\s*\S|[（(]\d{1,3}[)）]\s*\S|[a-zA-Z][.)]\s+\S|[一二三四五六七八九十]{1,3}[、．]\s*\S)/;
/* Layout the line breaks of which carry meaning: tabs, wide gaps, table rules, box drawing. */
const LAYOUT = /\t|\S {3,}\S|\|.*\||[│┃┆┊┌└├╭╰╔╚]/;
/* A thematic break as Markdown writes it: three or more of one of - * _ (spaces between allowed) alone on a line. The divider an audio
   transcript keeps between its parts is one. */
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

/** Whether a line is a thematic break (a standalone one: it is the whole paragraph, not an underline under a line of text). */
export const isThematicBreak = line => THEMATIC_BREAK.test(String(line ?? ''));

/* A Markdown heading line ("# 标题"), as pasted notes and saved Markdown text keep them. */
const MARKDOWN_HEADING = /^(#{1,6}[ \t]+)\S/;

/** The "# " of a Markdown heading line (hidden when drawn, kept in the text), or ''. */
export const headingMark = line => MARKDOWN_HEADING.exec(String(line || ''))?.[1] || '';

/** A short single line without sentence punctuation reads as a heading, unless it holds a formula (a line that is just a formula is body text). */
export function looksLikeHeading(line) {
  const text = String(line || '').trim();
  return text.length > 0 && text.length <= HEADING_MAX && !SENTENCE_END.test(text) && !LIST_MARK.test(text) && !LAYOUT.test(text)
    && splitStudyMath(text).every(piece => typeof piece === 'string');
}

const outsideMath = text => splitStudyMath(String(text || '')).map(piece => typeof piece === 'string' ? piece : 'math').join('');

/** 'layout' keeps every space and break, 'lines' keeps the breaks of a list, 'prose' reflows. */
export function classifyParagraph(lines) {
  const plain = outsideMath(lines.join('\n')).split('\n');
  if (plain.some(line => LAYOUT.test(line))) return 'layout';
  if (lines.length > 1 && lines.some(line => LIST_MARK.test(line))) return 'lines';
  return 'prose';
}

/** Markdown heading lines at the top of a chunk, each on its own, then the rest. */
function splitHeadingLines(chunk) {
  const at = chunk.indexOf('\n');
  return at > 0 && headingMark(chunk) ? [chunk.slice(0, at), ...splitHeadingLines(chunk.slice(at + 1))] : [chunk];
}

/** A converter's page footnote (`<small><span class="docvortex-page-footnote">…</span></small>`, lib/footnote-html.js) is a paragraph of its own,
 * also when it is glued to body lines or to another footnote: the chunk is cut around it. The note is { footnote: match }, the rest { text }. */
/** @typedef {{id: string, text: string, title?: string, document?: {page?: number}}} ReaderSource */
/** @typedef {import('../../../lib/contracts/page-footnotes-contract.js').PageFootnote} PageFootnote */
/** @typedef {{text: string, footnote?: never} | {footnote: PageFootnote, text?: never}} ParagraphPiece */

/**
 * @param {string} chunk
 * @param {boolean} fenced
 * @returns {ParagraphPiece[]}
 */
function splitFootnoteLines(chunk, fenced) {
  const notes = findFootnotes(chunk, { fenced });
  if (!notes.length) return [{ text: chunk }];
  /** @type {ParagraphPiece[]} */
  const pieces = [];
  let at = 0;
  for (const note of notes) {
    const before = chunk.slice(at, note.start).replace(/^\s+/, '').replace(/\s+$/, '');
    if (before) pieces.push({ text: before });
    pieces.push({ footnote: note });
    at = note.end;
  }
  const rest = chunk.slice(at).replace(/^\s+/, '').replace(/\s+$/, '');
  return rest ? [...pieces, { text: rest }] : pieces;
}

/** A transcript's label (【英文原句】, [Chinese translation] …) at the top of a chunk, on its own line, then the rest: the label is a paragraph of its own. */
function splitLabelLines(chunk) {
  const at = chunk.indexOf('\n');
  return at > 0 && isSectionLabel(chunk.slice(0, at)) ? [chunk.slice(0, at).trimEnd(), ...splitLabelLines(chunk.slice(at + 1).replace(/^\n+/, ''))] : [chunk];
}

/** Paragraphs split at blank lines: [{ kind: 'heading' | 'label' | 'furniture' | 'rule' | 'footnote' | 'prose' | 'lines' | 'layout', text, lines }]; a footnote also carries { open, inner, close }.
 *  A label is a line like 【英文原句】 that names what follows in a transcript part; furniture is the block a transcript writes at the start of a recording (80 "=", title lines, 80 "="). */
export function splitParagraphs(text) {
  // A Markdown heading is its own paragraph even when the text follows on the next line.
  let fenced = false;
  const chunks = String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)
    .map(chunk => chunk.replace(/^\n+/, '').replace(/\s+$/, '')).filter(chunk => chunk.trim())
    .flatMap(splitHeadingLines)
    .flatMap(chunk => isTranscriptFurniture(chunk) ? [chunk] : splitLabelLines(chunk))
    .flatMap(chunk => { const pieces = splitFootnoteLines(chunk, fenced); fenced = fenceOpenAfter(chunk, fenced); return pieces; });
  return chunks.map((piece, index) => {
    if (piece.footnote) return { kind: 'footnote', text: piece.footnote.raw, lines: piece.footnote.raw.split('\n'), open: piece.footnote.open, inner: piece.footnote.inner, close: piece.footnote.close };
    const chunk = piece.text, lines = chunk.split('\n');
    // A line of dashes between blank lines is a break, never a heading (it is short enough to look like one) and never text.
    if (lines.length === 1 && isThematicBreak(lines[0])) return { kind: 'rule', text: chunk, lines };
    if (lines.length === 1 && isSectionLabel(lines[0])) return { kind: 'label', text: chunk, lines };
    if (isTranscriptFurniture(chunk)) return { kind: 'furniture', text: chunk, lines };
    const heading = lines.length === 1 && (!!headingMark(lines[0]) || (looksLikeHeading(lines[0]) && (index === 0 && chunks.length === 1 || chunks[index + 1] && !chunks[index + 1].footnote)));
    return { kind: heading ? 'heading' : classifyParagraph(lines), text: chunk, lines };
  });
}

/* PDF text is cut at the page's line ends. Between two CJK characters such a break must not show
   as a gap, but Chromium keeps the collapsed break as a space there. The break stays in the text
   (the backend compares whitespace-collapsed text, so a selection across it still resolves) and
   is drawn with zero width. */
const CJK = '\\u2e80-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef';
const CJK_BREAK = new RegExp(`(?<=[${CJK}])\\n(?=[${CJK}])`, 'gu');

/** A paragraph as pieces: strings, and { join: true } for each hard line break between CJK characters. */
export function lineBreakPieces(text) {
  const value = String(text ?? ''), pieces = [];
  let last = 0;
  for (const match of value.matchAll(CJK_BREAK)) {
    if (match.index > last) pieces.push(value.slice(last, match.index));
    pieces.push({ join: true });
    last = match.index + 1;
  }
  if (last < value.length) pieces.push(value.slice(last));
  return pieces;
}

/**
 * The sections the reader shows for a text source.
 * Paged formats (PDF, PowerPoint) give one section per page or slide. A transcript gives one section per recording (the `## N. file` heading, level 1) and per part (level 2, or 1
 * when there are no recordings): the sections of lib/sections.js, the same ones the backend counts coverage on. The text above the first heading is a section of its own, `lead`, which has no
 * outline entry; any other text is one section. Each section: { id, kind, level?, title, heading, paragraphs, ...} with `open` / `close` (the characters of its heading line round
 * its title, kept in the text but not drawn), `recording`, `part`, `continued`.
 * `sourceId` / `group` say which source the text is, and the sources of its document (a recording split across volumes finds its other volume there).
 * @param {{paged?: boolean, sources?: ReaderSource[], text?: string, sourceId?: string, group?: ReaderSource[]}} [options]
 */
export function readingSections({ paged = false, sources = [], text = '', sourceId, group } = {}) {
  if (paged) {
    return sources.map((item, index) => {
      const page = item.document?.page || index + 1, paragraphs = splitParagraphs(item.text);
      return { id: `page-${page}-${index}`, kind: 'page', page, sourceId: item.id, title: item.title || '',
        heading: paragraphs[0]?.kind === 'heading' ? paragraphs[0].text.slice(headingMark(paragraphs[0].text).length) : '', paragraphs };
    });
  }
  const own = sourceId ?? 'text', members = Array.isArray(group) && group.some(item => item?.id === own) ? group : [{ id: own, text }];
  const found = sectionsOf(members.map(item => item.id === own ? { ...item, text } : item), { windows: false }).filter(section => section.sourceId === own && (section.kind === 'recording' || section.kind === 'part'));
  if (found.length < 2) return [{ id: 'part-0', kind: 'part', title: '', heading: '', paragraphs: splitParagraphs(text) }];
  const out = [];
  for (const section of found) {
    const heading = section.heading, line = heading ? text.slice(heading.start, heading.end) : '', at = line.indexOf(section.title);
    const lead = heading ? text.slice(section.start, heading.start) : '', body = text.slice(heading ? heading.end : section.start, section.end);
    if (lead.trim()) out.push({ id: 'lead', kind: 'lead', title: '', heading: '', paragraphs: splitParagraphs(lead) });
    out.push({ id: section.id, kind: section.kind, level: section.level, title: section.title, heading: '', ...(heading && section.title && at >= 0 ? { open: line.slice(0, at), close: line.slice(at + section.title.length) } : {}),
      ...(section.recording != null ? { recording: section.recording } : {}), ...(section.part != null ? { part: section.part } : {}), ...(section.continued ? { continued: true } : {}), paragraphs: splitParagraphs(body) });
  }
  return out;
}
