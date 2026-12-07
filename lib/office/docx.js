import { OfficeFileError } from './zip.js';
import { parseXml, elements, element, attr, canonicalTag, isRelationshipType, textContent } from './xml.js';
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

const DOCX_MEDIA_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

const UNSAFE_TARGET_SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\\\)/i;

function mimeFromEntryName(name) {
  const dot = String(name).lastIndexOf('.');
  if (dot < 0) return null;
  const ext = String(name).slice(dot).toLowerCase();
  return Object.hasOwn(DOCX_MEDIA_MIME_BY_EXT, ext) ? DOCX_MEDIA_MIME_BY_EXT[ext] : null;
}

/**
 * Resolve a relative OOXML relationship target safely inside the archive.
 * Returns `null` on external URLs, NUL bytes, drive prefixes, or `..` escaping package root.
 */
function resolveSafeDocxTarget(directory, target) {
  if (typeof target !== 'string') return null;
  const trimmed = target.trim();
  if (!trimmed || trimmed.includes('\0') || UNSAFE_TARGET_SCHEME_RE.test(trimmed)) return null;
  if (/^[A-Za-z]:/.test(trimmed)) return null;
  const normalized = trimmed.replace(/\\/g, '/');
  const parts = normalized.startsWith('/') ? [] : String(directory).replace(/\\/g, '/').split('/').filter(Boolean);
  for (const segment of normalized.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  const resolved = parts.join('/');
  return resolved && !resolved.startsWith('/') && !resolved.includes('\0') ? resolved : null;
}

function parseDocxRelationships(relsXml) {
  /** @type {Record<string, { type: string, target: string }>} */
  const map = {};
  if (!relsXml) return map;
  const root = parseXml(relsXml);
  for (const rel of elements(root, 'Relationship')) {
    if (String(attr(rel, 'TargetMode') || '').toLowerCase() === 'external') continue;
    const id = attr(rel, 'Id');
    const type = attr(rel, 'Type') || '';
    const target = resolveSafeDocxTarget('word/', attr(rel, 'Target') || '');
    if (id && target) map[id] = { type, target };
  }
  return map;
}

function walkXmlDescendants(node, visit) {
  if (!node || typeof node === 'string') return;
  visit(node);
  for (const child of elements(node)) walkXmlDescendants(child, visit);
}

function plainParagraphText(paragraph) {
  let out = '';
  walkXmlDescendants(paragraph, node => {
    const tag = canonicalTag(node);
    if (tag === 'w:t') out += textContent(node);
    else if (tag === 'w:tab' || tag === 'w:ptab') out += '\t';
    else if (tag === 'w:br' || tag === 'w:cr') out += '\n';
  });
  return out.replace(/\s+/g, ' ').trim();
}

function collectParagraphEmbeddedRefs(paragraph) {
  const refs = [];
  let pageBreaks = 0;
  walkXmlDescendants(paragraph, node => {
    const tag = canonicalTag(node);
    if ((tag === 'w:br' && attr(node, 'w:type') === 'page') || tag === 'w:lastRenderedPageBreak') {
      pageBreaks += 1;
      return;
    }
    if (tag === 'w:drawing' || tag === 'w:pict') {
      let altText = '';
      let extent = null;
      const found = [];
      walkXmlDescendants(node, sub => {
        const subTag = canonicalTag(sub);
        if (!altText && (sub.local === 'docPr' || sub.local === 'cNvPr')) {
          const descr = String(attr(sub, 'descr') || '').trim();
          const title = String(attr(sub, 'title') || '').trim();
          const name = String(attr(sub, 'name') || '').trim();
          altText = descr || title || name;
        }
        if (!extent && sub.local === 'extent') {
          const cx = Number(attr(sub, 'cx'));
          const cy = Number(attr(sub, 'cy'));
          if (Number.isFinite(cx) && cx > 0 && Number.isFinite(cy) && cy > 0) extent = { cx, cy };
        }
        if (subTag === 'a:blip') {
          const relId = attr(sub, 'r:embed') ?? attr(sub, 'r:link');
          if (relId) found.push({ kind: 'image', relId });
        } else if (sub.local === 'imagedata') {
          const relId = attr(sub, 'r:id') ?? attr(sub, 'o:relid');
          if (relId) found.push({ kind: 'image', relId });
        } else if (sub.local === 'chart') {
          const relId = attr(sub, 'r:id');
          if (relId) found.push({ kind: 'chart', relId });
        }
      });
      for (const item of found) {
        refs.push({ kind: item.kind, relId: item.relId, altText, extent });
      }
    }
  });
  return { refs, pageBreaks };
}

function collectDocxParagraphRecords(container, out = []) {
  for (const child of elements(container)) {
    const tag = canonicalTag(child);
    if (tag === 'w:p') {
      out.push({ text: plainParagraphText(child), ...collectParagraphEmbeddedRefs(child) });
    } else if (tag === 'w:tbl' || tag === 'w:tr' || tag === 'w:tc' || tag === 'w:sdt' || tag === 'w:sdtContent' || tag === 'w:customXml' || tag === 'w:ins' || tag === 'w:smartTag' || tag === 'w:moveTo') {
      collectDocxParagraphRecords(child, out);
    } else if (tag === 'mc:AlternateContent') {
      const choice = element(child, 'mc:Choice');
      const fallback = element(child, 'mc:Fallback');
      const before = out.length;
      if (choice) collectDocxParagraphRecords(choice, out);
      if (out.length === before && fallback) collectDocxParagraphRecords(fallback, out);
    }
  }
  return out;
}

/**
 * Build a lazy DOCX media & chart index from entry names and small XML parts
 * (`word/_rels/document.xml.rels`, `word/document.xml`) with ZERO eager bitmap decoding.
 */
export function buildDocxMediaIndexFromParts({ names = [], relsXml = null, documentXml = null, body = null, stat = null } = {}) {
  const relationships = parseDocxRelationships(relsXml);
  const resolvedBody = body || (documentXml ? element(parseXml(documentXml), 'w:body') : null);
  const paragraphs = resolvedBody ? collectDocxParagraphRecords(resolvedBody) : [];

  const nonEmptyTexts = paragraphs.map(p => p.text);
  const prevText = idx => {
    for (let i = idx - 1; i >= 0; i -= 1) if (nonEmptyTexts[i]) return nonEmptyTexts[i];
    return '';
  };
  const nextText = idx => {
    for (let i = idx + 1; i < nonEmptyTexts.length; i += 1) if (nonEmptyTexts[i]) return nonEmptyTexts[i];
    return '';
  };

  /** @type {Map<string, { target: string, name: string, relIds: string[], mimeType: string | null, uncompressedBytes: number | null, references: Array<{ relId: string, page: number, paragraphIndex: number, caption: string, altText: string, contextBefore: string, contextAfter: string, extent: { cx: number, cy: number } | null }> }>} */
  const mediaByTarget = new Map();
  /** @type {Map<string, { target: string, relId: string | null, page: number, paragraphIndex: number | null, caption: string, contextBefore: string, contextAfter: string }>} */
  const chartsByTarget = new Map();

  const ensureMedia = target => {
    let entry = mediaByTarget.get(target);
    if (!entry) {
      const info = typeof stat === 'function' ? stat(target) : null;
      entry = {
        target,
        name: target.split('/').pop() || target,
        relIds: [],
        mimeType: mimeFromEntryName(target),
        uncompressedBytes: info && Number.isFinite(info.uncompressed) ? info.uncompressed : null,
        references: [],
      };
      mediaByTarget.set(target, entry);
    }
    return entry;
  };

  for (const name of names) {
    if (typeof name !== 'string' || name.endsWith('/')) continue;
    if (/^word\/media\/.+/.test(name)) ensureMedia(name);
    else if (/^word\/charts\/[^/]+\.xml$/i.test(name)) {
      chartsByTarget.set(name, { target: name, relId: null, page: 1, paragraphIndex: null, caption: '', contextBefore: '', contextAfter: '' });
    }
  }

  for (const [relId, rel] of Object.entries(relationships)) {
    if (isRelationshipType(rel.type, 'image') || /^word\/media\/.+/.test(rel.target)) {
      const entry = ensureMedia(rel.target);
      if (!entry.relIds.includes(relId)) entry.relIds.push(relId);
    } else if (isRelationshipType(rel.type, 'chart') || /^word\/charts\/[^/]+\.xml$/i.test(rel.target)) {
      if (!chartsByTarget.has(rel.target)) {
        chartsByTarget.set(rel.target, { target: rel.target, relId, page: 1, paragraphIndex: null, caption: '', contextBefore: '', contextAfter: '' });
      } else {
        chartsByTarget.get(rel.target).relId ??= relId;
      }
    }
  }

  let page = 1;
  for (let idx = 0; idx < paragraphs.length; idx += 1) {
    const para = paragraphs[idx];
    for (const ref of para.refs) {
      const rel = relationships[ref.relId];
      if (!rel) continue;
      const before = prevText(idx);
      const after = nextText(idx);
      const caption = ref.altText || (/^(?:(?:Fig(?:ure)?|Chart|Diagram|Table)\b|[图表])/i.test(after) ? after : '');
      if (ref.kind === 'chart' || isRelationshipType(rel.type, 'chart')) {
        chartsByTarget.set(rel.target, {
          target: rel.target,
          relId: ref.relId,
          page,
          paragraphIndex: idx,
          caption,
          contextBefore: before,
          contextAfter: after,
        });
      } else {
        const entry = ensureMedia(rel.target);
        if (!entry.relIds.includes(ref.relId)) entry.relIds.push(ref.relId);
        entry.references.push({
          relId: ref.relId,
          page,
          paragraphIndex: idx,
          caption,
          altText: ref.altText,
          contextBefore: before,
          contextAfter: after,
          extent: ref.extent,
        });
      }
    }
    page += para.pageBreaks;
  }

  const media = [...mediaByTarget.values()];
  const charts = [...chartsByTarget.values()];
  const hasImages = media.length > 0 || charts.length > 0;
  return { hasImages, media, charts, relationships };
}

/**
 * Lazily index `word/media/*`, `word/charts/*`, and `word/_rels/document.xml.rels` from a sync `readZip` reader
 * without decoding any bitmap bytes.
 */
export function extractDocxMediaIndex(zip, { body = null, documentXml = null } = {}) {
  const names = typeof zip.names === 'function' ? zip.names() : [];
  const relsXml = zip.has('word/_rels/document.xml.rels') ? zip.text('word/_rels/document.xml.rels') : null;
  const docXml = body ? null : (documentXml ?? (zip.has('word/document.xml') ? zip.text('word/document.xml') : null));
  const stat = typeof zip.stat === 'function' ? name => zip.stat(name) : null;
  return buildDocxMediaIndexFromParts({ names, relsXml, documentXml: docXml, body, stat });
}

/** Markdown-ish text of a .docx package (a reader from readZip). */
export function extractDocx(zip, options = {}) {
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
  const result = { text: parts.join('').trim(), warnings: [] };
  if (options?.includeMediaIndex === true || options?.visionMode === 'luxury') {
    const mediaIndex = extractDocxMediaIndex(zip, { body });
    return { ...result, hasImages: mediaIndex.hasImages, mediaIndex };
  }
  return result;
}
