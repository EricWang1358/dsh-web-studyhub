import { OfficeFileError } from './zip.js';
import { parseXml, elements, element, attr, canonicalTag, textContent } from './xml.js';
import { formatOmml } from './omml.js';
import { letters, markdownTable, roman } from './markdown.js';

/* Word (.docx) to Markdown-ish text. Headings, paragraphs, lists, tables,
   line breaks and footnotes/endnotes are kept; pictures, text boxes, headers,
   footers and comments are not read. Everything is derived from
   word/document.xml plus styles.xml, numbering.xml, footnotes.xml and
   endnotes.xml; nothing is executed or fetched. */

const val = node => attr(node, 'w:val');
const optionalPart = (zip, name) => zip.has(name) ? parseXml(zip.text(name)) : null;
const TABLE_WRAPPERS = new Set(['w:sdtContent', 'w:customXml', 'w:ins', 'w:smartTag', 'w:moveTo']);
// OOXML defines list levels 0..8 (matching pptx.js) and Word tables cap at 63 columns (256 allows wide converted tables safely).
const MAX_LIST_LEVEL = 8;
const MAX_LIST_START = 1_000_000;
const MAX_TABLE_COLS = 256;

function clampInt(raw, min, max, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function outlineLevel(raw) {
  if (raw === undefined) return 0;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n >= 9) return 0;
  return Math.min(6, Math.trunc(n) + 1);
}

function unwrappedChildren(container, targetTag) {
  const out = [];
  for (const child of elements(container)) {
    const tag = canonicalTag(child);
    if (tag === targetTag) out.push(child);
    else if (tag === 'w:sdt') {
      const content = element(child, 'w:sdtContent');
      if (content) out.push(...unwrappedChildren(content, targetTag));
    } else if (TABLE_WRAPPERS.has(tag)) {
      out.push(...unwrappedChildren(child, targetTag));
    }
  }
  return out;
}

function readStyles(root) {
  const styles = new Map();
  for (const style of elements(root, 'w:style')) {
    const id = attr(style, 'w:styleId');
    if (!id) continue;
    const properties = element(style, 'w:pPr'), numbering = element(properties, 'w:numPr');
    styles.set(id, { id, name: String(val(element(style, 'w:name')) ?? ''), basedOn: val(element(style, 'w:basedOn')),
      outline: val(element(properties, 'w:outlineLvl')), numId: val(element(numbering, 'w:numId')), ilvl: val(element(numbering, 'w:ilvl')) });
  }
  return styles;
}

function readNumbering(root) {
  const abstracts = new Map(), nums = new Map();
  for (const abstract of elements(root, 'w:abstractNum')) {
    const levels = new Map();
    for (const level of elements(abstract, 'w:lvl')) {
      const rawIlvl = attr(level, 'w:ilvl');
      const ilvl = rawIlvl === undefined ? NaN : Number(rawIlvl);
      if (!Number.isInteger(ilvl) || ilvl < 0 || ilvl > MAX_LIST_LEVEL) continue;
      levels.set(ilvl, {
        format: val(element(level, 'w:numFmt')) ?? 'decimal',
        start: clampInt(val(element(level, 'w:start')), 1, MAX_LIST_START, 1),
      });
    }
    abstracts.set(attr(abstract, 'w:abstractNumId'), levels);
  }
  for (const num of elements(root, 'w:num')) nums.set(attr(num, 'w:numId'), abstracts.get(val(element(num, 'w:abstractNumId'))) ?? null);
  return nums;
}

const headingFromName = (name = '', id = '') => {
  const value = String(name || id).trim().toLowerCase();
  if (value === 'title') return 1;
  const match = /^(?:heading|标题)\s*([1-9])$/.exec(value);
  return match ? Math.min(6, Number(match[1])) : 0;
};

class Reader {
  constructor(zip) {
    this.styles = zip.has('word/styles.xml') ? readStyles(parseXml(zip.text('word/styles.xml'))) : new Map();
    this.numbering = zip.has('word/numbering.xml') ? readNumbering(parseXml(zip.text('word/numbering.xml'))) : new Map();
    this.counters = new Map();
    this.refs = { footnote: new Map(), endnote: new Map() };
  }

  /** The style and the styles it is based on, nearest first. */
  chain(id) {
    const chain = [];
    for (let style = this.styles.get(id); style && chain.length < 12; style = this.styles.get(style.basedOn)) chain.push(style);
    return chain;
  }

  run(run) {
    let out = '';
    for (const child of elements(run)) {
      switch (canonicalTag(child)) {
        case 'w:t': {
          const value = textContent(child);
          out += attr(child, 'xml:space') === 'preserve' ? value : value.trim();
          break;
        }
        case 'w:tab': case 'w:ptab': out += '\t'; break;
        case 'w:br': case 'w:cr': out += '\n'; break;
        case 'w:noBreakHyphen': out += '-'; break;
        case 'w:footnoteReference': out += this.marker('footnote', attr(child, 'w:id')); break;
        case 'w:endnoteReference': out += this.marker('endnote', attr(child, 'w:id')); break;
        case 'm:oMath': out += formatOmml(child, { display: false }); break;
        case 'm:oMathPara': out += formatOmml(child, { display: true }); break;
        case 'mc:AlternateContent': {
          const choice = element(child, 'mc:Choice');
          const picked = choice ? (this.run(choice) || this.inline(choice)) : '';
          if (picked.trim()) out += picked;
          else {
            const fallback = element(child, 'mc:Fallback');
            if (fallback) out += this.run(fallback) || this.inline(fallback);
          }
          break;
        }
        default: break; // drawings, pictures, objects, symbols, deleted text, field codes
      }
    }
    return out;
  }

  marker(kind, id) {
    const refs = this.refs[kind];
    if (!refs.has(id)) refs.set(id, refs.size + 1);
    return `[^${kind === 'endnote' ? 'e' : ''}${refs.get(id)}]`;
  }

  inline(node) {
    let out = '';
    for (const child of elements(node)) {
      const tag = canonicalTag(child);
      if (tag === 'w:r') out += this.run(child);
      else if (tag === 'm:oMath') out += formatOmml(child, { display: false });
      else if (tag === 'm:oMathPara') out += formatOmml(child, { display: true });
      else if (tag === 'mc:AlternateContent') {
        const choice = element(child, 'mc:Choice');
        const picked = choice ? this.inline(choice) : '';
        if (picked.trim()) out += picked;
        else {
          const fallback = element(child, 'mc:Fallback');
          if (fallback) out += this.inline(fallback);
        }
      } else if (['w:hyperlink', 'w:ins', 'w:smartTag', 'w:fldSimple', 'w:customXml', 'w:sdt', 'w:sdtContent', 'w:moveTo'].includes(tag)) {
        out += this.inline(child);
      }
    }
    return out;
  }

  paragraphText(paragraph) {
    return this.inline(paragraph).replace(/[ \t]*\n[ \t]*/g, '\n').trim();
  }

  /** { kind: 'skip'|'heading'|'list'|'text', text, level?, key? } for a w:p. */
  paragraph(paragraph) {
    const text = this.paragraphText(paragraph);
    if (!text) return { kind: 'skip' };
    const properties = element(paragraph, 'w:pPr'), id = val(element(properties, 'w:pStyle'));
    const chain = this.chain(id);
    if (chain.some(style => /^toc(?:\s*\d+|\s*heading)$/i.test(style.name.trim()))) return { kind: 'skip' };
    let level = outlineLevel(val(element(properties, 'w:outlineLvl')));
    if (!level) for (const style of chain) {
      level = headingFromName(style.name, style.id) || outlineLevel(style.outline);
      if (level) break;
    }
    if (!level && id) level = headingFromName('', id);
    if (level) return { kind: 'heading', text: `${'#'.repeat(level)} ${text.replace(/\n+/g, ' ')}` };
    const numPr = element(properties, 'w:numPr');
    let numId = val(element(numPr, 'w:numId')), ilvl = val(element(numPr, 'w:ilvl'));
    if (numId === undefined) for (const style of chain) if (style.numId !== undefined) { numId = style.numId; ilvl ??= style.ilvl; break; }
    if (numId === undefined || numId === '0') return { kind: 'text', text };
    return this.listItem(numId, ilvl, text);
  }

  listItem(numId, ilvl, text) {
    const level = clampInt(ilvl, 0, MAX_LIST_LEVEL, 0);
    const levels = this.numbering.get(numId), definition = levels?.get(level);
    const counters = this.counters.get(numId) ?? [];
    this.counters.set(numId, counters);
    counters.length = level + 1;
    counters[level] = (counters[level] ?? (definition?.start ?? 1) - 1) + 1;
    for (let index = 0; index < level; index++) counters[index] ??= levels?.get(index)?.start ?? 1;
    const format = definition?.format ?? 'bullet', n = counters[level];
    const marker = format === 'none' ? '' : format === 'bullet' ? '- '
      : /alpha|letter/i.test(format) && !/chinese/i.test(format) ? `${letters(n)}. `
        : /roman/i.test(format) ? `${roman(n)}. ` : `${n}. `;
    if (!marker) return { kind: 'text', text };
    const indent = '  '.repeat(level);
    return { kind: 'list', key: numId, text: `${indent}${marker}${text.replace(/\n/g, `\n${indent}${' '.repeat(marker.length)}`)}` };
  }

  cellText(cell) {
    const parts = [];
    for (const child of elements(cell)) {
      const tag = canonicalTag(child);
      if (tag === 'w:p') { const text = this.paragraphText(child); if (text) parts.push(text.replace(/\n+/g, ' ')); }
      else if (tag === 'w:tbl') parts.push(...this.tableRows(child).flat().filter(Boolean));
      else if (tag === 'm:oMathPara' || tag === 'm:oMath') {
        const math = formatOmml(child, { display: false });
        if (math) parts.push(math);
      } else if (tag === 'mc:AlternateContent') {
        const choice = element(child, 'mc:Choice');
        const picked = choice ? this.cellText(choice) : '';
        if (picked) parts.push(picked);
        else {
          const fallback = element(child, 'mc:Fallback');
          const fb = fallback ? this.cellText(fallback) : '';
          if (fb) parts.push(fb);
        }
      } else if (tag === 'w:sdt') {
        const content = element(child, 'w:sdtContent');
        const text = content ? this.cellText(content) : '';
        if (text) parts.push(text);
      } else if (TABLE_WRAPPERS.has(tag)) {
        const text = this.cellText(child);
        if (text) parts.push(text);
      }
    }
    return parts.join(' ');
  }

  tableRows(table) {
    const rows = [];
    for (const row of unwrappedChildren(table, 'w:tr')) {
      const cells = [];
      for (const cell of unwrappedChildren(row, 'w:tc')) {
        if (cells.length >= MAX_TABLE_COLS) break;
        const properties = element(cell, 'w:tcPr'), merge = element(properties, 'w:vMerge');
        const text = merge && val(merge) !== 'restart' ? '' : this.cellText(cell);
        cells.push(text);
        const span = clampInt(val(element(properties, 'w:gridSpan')), 1, MAX_TABLE_COLS, 1);
        const extras = Math.min(span - 1, MAX_TABLE_COLS - cells.length);
        for (let extra = 0; extra < extras; extra++) cells.push('');
      }
      if (cells.length) rows.push(cells);
    }
    return rows;
  }

  blocks(container, out = []) {
    for (const child of elements(container)) {
      const tag = canonicalTag(child);
      if (tag === 'w:p') out.push(this.paragraph(child));
      else if (tag === 'w:tbl') out.push({ kind: 'table', text: markdownTable(this.tableRows(child)) });
      else if (tag === 'm:oMathPara' || tag === 'm:oMath') {
        const math = formatOmml(child, { display: tag === 'm:oMathPara' });
        if (math) out.push({ kind: 'text', text: math });
      } else if (tag === 'mc:AlternateContent') {
        const choice = element(child, 'mc:Choice');
        const fromChoice = choice ? this.blocks(choice, []).filter(block => block.kind !== 'skip' && block.text) : [];
        if (fromChoice.length) out.push(...fromChoice);
        else {
          const fallback = element(child, 'mc:Fallback');
          if (fallback) this.blocks(fallback, out);
        }
      } else if (tag === 'w:sdt') this.blocks(element(child, 'w:sdtContent'), out);
      else if (tag === 'w:sdtContent' || tag === 'w:customXml') this.blocks(child, out);
    }
    return out;
  }
}

function noteText(reader, root, tag, id) {
  for (const note of elements(root, tag)) {
    if (attr(note, 'w:id') !== id || attr(note, 'w:type')) continue;
    return elements(note, 'w:p').map(paragraph => reader.paragraphText(paragraph).replace(/\n+/g, ' ')).filter(Boolean).join(' ');
  }
  return '';
}

/** Markdown-ish text of a .docx package (a reader from readZip). */
export function extractDocx(zip) {
  const documentXml = zip.text('word/document.xml');
  if (documentXml === null) throw new OfficeFileError('invalid', 'Office file is damaged or not a valid DOCX file');
  const body = element(parseXml(documentXml), 'w:body');
  if (!body) throw new OfficeFileError('invalid', 'Office file is damaged or not a valid DOCX file');
  const reader = new Reader(zip);
  const parts = [];
  let previous = null;
  for (const block of reader.blocks(body)) {
    if (block.kind === 'skip' || !block.text) continue;
    const joined = previous && previous.kind === 'list' && block.kind === 'list' && previous.key === block.key ? '\n' : '\n\n';
    parts.push(parts.length ? joined : '', block.text);
    previous = block;
  }
  const notes = [['footnote', '脚注', 'word/footnotes.xml', 'w:footnote', ''], ['endnote', '尾注', 'word/endnotes.xml', 'w:endnote', 'e']];
  for (const [kind, heading, part, tag, prefix] of notes) {
    const refs = [...reader.refs[kind]];
    if (!refs.length) continue;
    const root = optionalPart(zip, part);
    if (!root) continue;
    const lines = refs.map(([id, number]) => [number, noteText(reader, root, tag, id)]).filter(([, text]) => text).map(([number, text]) => `[^${prefix}${number}]: ${text}`);
    if (lines.length) parts.push('\n\n', `## ${heading}`, '\n\n', lines.join('\n'));
  }
  return { text: parts.join('').trim(), warnings: [] };
}
