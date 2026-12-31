import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, open, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES,
  decodeAndVerifyFigureAttachment,
  figureAttachmentRelativePath,
  parseFigureAttachmentPath,
} from '../../vision/schema.js';
import { createVisionError } from '../../vision/ports.js';
import { extractPdf } from '../../documents.js';
import { extractOffice } from '../../office/index.js';
import { extractLatex } from './latex.js';
import { ConvertedDocumentError, detectConvertedFormat, parseConvertedDocument } from '../../converted-document.js';
import { MAX_OFFICE_BYTES, MAX_TEXT_DOCUMENT_BYTES, isOfficeFormat, isSlideFormat, maxBytesFor, megabytes } from '../../office/limits.js';
import { isCompoundFile, readCompoundFile } from '../../office/cfb.js';
import { SELECTION_CHARS } from '../../limits.js';
import { IMPORT_ERROR, importError } from '../../import-errors.js';
import { mapWithConcurrency } from '../../shared/async.js';
import { safeStudyImage } from '../../study-image-policy.js';

const FORMAT = { '.pdf': 'pdf', '.docx': 'docx', '.pptx': 'pptx', '.ppt': 'ppt', '.md': 'md', '.markdown': 'md', '.tex': 'tex', '.ltx': 'tex', '.latex': 'tex', '.html': 'html', '.htm': 'html', '.txt': 'txt', '.json': 'json' };
const MIME = { pdf: 'application/pdf', md: 'text/markdown', tex: 'text/x-tex', html: 'text/html', txt: 'text/plain', json: 'application/json',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint' };
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'main', 'aside', 'blockquote', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'tr', 'table', 'ul', 'ol', 'dl', 'dt', 'dd', 'header', 'footer', 'figure', 'figcaption']);
const OMIT = new Set(['head', 'script', 'style', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'canvas']);
const ATTACHMENT = /^attachments\/materials\/([a-f0-9]{64})\.(pdf|md|tex|html|txt|docx|pptx|ppt)$/;

/** The largest original that can be attached to a document or carried in a backup (it must fit one request when the reader loads it). */
export const ORIGINAL_MAX_BYTES = MAX_OFFICE_BYTES;
export const bytesHash = bytes => createHash('sha256').update(bytes).digest('hex');
export const textRevision = text => bytesHash(Buffer.from(String(text), 'utf8'));

const normalizeDeclaredFormat = value => value === 'markdown' ? 'md' : value === 'latex' ? 'tex' : value;

export function formatFor(input) {
  const value = normalizeDeclaredFormat(input.format);
  const format = value || FORMAT[extname(input.filename || input.path || '').toLowerCase()];
  if (!Object.hasOwn(MIME, format)) throw importError('Supported document formats: PDF, Word (.docx), PowerPoint (.pptx, .ppt), Markdown, LaTeX (.tex), HTML, TXT', IMPORT_ERROR.UNSUPPORTED_FORMAT);
  return format;
}

/**
 * The format the bytes really are, for the two PowerPoint formats: a .ppt renamed
 * to .pptx (or the other way round) is kept and read as what it contains.
 */
export function presentationFormat(bytes, format) {
  if (format === 'pptx' && isCompoundFile(bytes)) {
    try { if (readCompoundFile(bytes).has('PowerPoint Document')) return 'ppt'; } catch { /* not a readable .ppt either: report it as the .pptx it claims to be */ }
  }
  if (format === 'ppt' && bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) return 'pptx';
  return format;
}

/** The original bytes of a document, read within the limit of its format (8 MB; Word and PowerPoint have a larger one) or an explicit limit. */
export async function documentBytes(input, format = input.format, maxBytes) {
  if (!!input.path === (input.dataBase64 !== undefined)) throw new Error('Provide exactly one document path or dataBase64');
  const limit = maxBytes ?? maxBytesFor(normalizeDeclaredFormat(format)), size = `${megabytes(limit)} MB`;
  const tooBig = message => importError(message, limit > MAX_TEXT_DOCUMENT_BYTES ? IMPORT_ERROR.OFFICE_TOO_LARGE : IMPORT_ERROR.DOCUMENT_TOO_LARGE, limit);
  let bytes;
  if (input.path) {
    if (!isAbsolute(input.path)) throw new Error('Document path must be absolute');
    const file = await open(input.path, 'r');
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > limit) throw tooBig(`Document must be a file of at most ${size}`);
      const chunks = []; let offset = 0;
      while (offset <= limit) {
        const buffer = Buffer.alloc(Math.min(65536, limit + 1 - offset));
        const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
        if (!bytesRead) break;
        chunks.push(buffer.subarray(0, bytesRead));
        offset += bytesRead;
      }
      bytes = Buffer.concat(chunks, offset);
    } finally { await file.close(); }
  } else {
    const encoded = input.dataBase64;
    // A malformed upload is incomplete, not too large: only the length check means "split the file".
    if (typeof encoded !== 'string' || encoded.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))
      throw importError('Invalid document dataBase64', IMPORT_ERROR.UPLOAD_INCOMPLETE);
    if (encoded.length > Math.ceil(limit / 3) * 4) throw tooBig(`Document exceeds ${size}`);
    bytes = Buffer.from(encoded, 'base64');
    if (bytes.toString('base64') !== encoded) throw importError('Invalid document dataBase64', IMPORT_ERROR.UPLOAD_INCOMPLETE);
  }
  if (bytes.length > limit) throw tooBig(`Document exceeds ${size}`);
  return bytes;
}

const STANDALONE_IMAGE_OPEN = /^!\[[^\]]*\]\(/;
const STANDALONE_IMAGE_TARGET = /^\s*(?:<([^>\n]+)>|([^\s]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*$/;

/** Return the destination segment inside `(...)` when `trimmed` is a single standalone Markdown image line, else null. */
function standaloneImageInner(trimmed) {
  const open = STANDALONE_IMAGE_OPEN.exec(trimmed);
  if (!open) return null;
  let depth = 1, inAngle = false, quote = null;
  for (let i = open[0].length; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (inAngle) {
      if (ch === '>') inAngle = false;
      continue;
    }
    if (ch === '<' && !trimmed.slice(open[0].length, i).trim()) { inAngle = true; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i === trimmed.length - 1 ? trimmed.slice(open[0].length, i) : null;
  }
  return null;
}

/**
 * Normalize plain Markdown without rendering/stripping HTML so headings, code fences, tables and LaTeX stay intact.
 * Standalone image lines outside fenced code blocks are dropped when their target is unsafe or unresolvable (relative
 * paths, file:/javascript: URLs, SVG or invalid data: URIs), while safe http(s):// URLs and bounded raster data URIs
 * are preserved for the reader; the original .md file itself is retained byte-for-byte.
 */
export function normalizeMarkdown(original) {
  const lines = String(original ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let fence = null, dropped = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!fence) {
      const openFence = /^(`{3,}|~{3,})/.exec(trimmed);
      if (openFence) { fence = openFence[1][0]; dropped = false; out.push(line); continue; }
      const inner = standaloneImageInner(trimmed);
      if (inner !== null) {
        const target = STANDALONE_IMAGE_TARGET.exec(inner);
        if (!target || !safeStudyImage(target[1] ?? target[2])) { dropped = true; continue; }
      }
      if (!trimmed && dropped && out.length && !out[out.length - 1].trim()) continue;
      dropped = false;
    } else if (new RegExp(`^${fence}{3,}\\s*$`).test(trimmed)) {
      fence = null;
    }
    out.push(line);
  }
  return out.join('\n').trim();
}

let parseHtmlFn = null;
function loadParseHtml() {
  if (!parseHtmlFn) {
    const req = createRequire(import.meta.url);
    parseHtmlFn = req('parse5').parse;
  }
  return parseHtmlFn;
}

/** Parse rendered content; markup, attributes and executable content are never evidence. */
export function visibleHtmlText(html) {
  const output = [];
  const visit = node => {
    const attrs = Object.fromEntries((node.attrs || []).map(attr => [attr.name, attr.value]));
    if (OMIT.has(node.tagName) || Object.hasOwn(attrs, 'hidden') || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:;|$)/i.test(attrs.style || '')) return;
    if (node.nodeName === '#text') { output.push(node.value); return; }
    if (node.tagName === 'br') { output.push('\n'); return; }
    if (BLOCKS.has(node.tagName)) output.push('\n');
    for (const child of node.childNodes || []) visit(child);
    if (node.tagName === 'td' || node.tagName === 'th') output.push('\t');
    else if (BLOCKS.has(node.tagName)) output.push('\n');
  };
  visit(loadParseHtml()(html));
  return output.join('').replace(/\n[ \t]*\n+/g, '\n').trim();
}

/** How many of the lines left out as repeated a document keeps by name (to say what went); the count is of all of them. */
const REPEATED_SHOWN = 5;

/* A converter's output (WP28) as one paged document: a source per page, like a PDF, without an original. The lines repeated on many pages are left out
   (lib/repeated-lines.js): a page keeps what it lost (`document.repeated`), and `repeated` says what went, unless `keepRepeated`. */
function convertedProjection(original, bytes, filename, keepRepeated, totalPages) {
  let book;
  try { book = parseConvertedDocument(original, { filename, keepRepeated, ...(Number.isInteger(totalPages) && totalPages > 0 ? { totalPages } : {}) }); }
  catch (error) {
    if (error instanceof ConvertedDocumentError && error.code === 'not-converted')
      throw new Error('This JSON file is not MinerU or Docling output (这个 JSON 不是 MinerU / Docling 的转换结果；题组 JSON 请在“创建题组 → 导入 JSON 题组”导入)');
    throw error;
  }
  const id = bytesHash(bytes);
  return { converted: true, recordFormat: 'pdf', title: book.title, totalPages: book.totalPages, skippedPages: book.skippedPages, imagePages: book.imagePages, warnings: book.warnings,
    ...(book.repeated ? { repeated: { count: book.repeated.count, lines: book.repeated.lines.slice(0, REPEATED_SHOWN) } } : {}),
    sources: book.pages.map(page => ({ text: page.text, title: `${book.title} · p.${page.page}`,
      document: { id, page: page.page, totalPages: book.totalPages, extractionVersion: 2, origin: 'converted', converter: book.converter,
        ...(page.hasImages ? { hasImages: true } : {}),
        ...(page.repeated ? { repeated: page.repeated } : {}),
        ...(page.chapter >= 0 ? { chapter: { index: page.chapter, title: book.chapters[page.chapter].title, level: book.chapters[page.chapter].level } } : {}) } })) };
}

export async function projectDocument(bytes, { format, filename, pages, keepRepeated = false, totalPages }) {
  if (isOfficeFormat(format)) {
    const projection = await extractOffice(bytes, { format, filename });
    if (!isSlideFormat(format)) return projection;
    // Slides share one document identity, like the pages of a PDF.
    const id = bytesHash(bytes);
    return { ...projection, sources: projection.sources.map(source => ({ ...source, document: { ...source.document, id } })) };
  }
  if (format === 'pdf') {
    try { return await extractPdf({ dataBase64: bytes.toString('base64'), filename, ...(pages !== undefined ? { pages } : {}) }); }
    catch (error) {
      if (!/均未提取到足够文字/.test(error.message)) throw error;
      return { sources: [], warnings: [error.message], projectionUnavailable: true };
    }
  }
  let original;
  try { original = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw importError('Text documents must use UTF-8 encoding', IMPORT_ERROR.NOT_UTF8); }
  if (format === 'json' || ((format === 'md' || format === 'txt') && detectConvertedFormat(original))) return convertedProjection(original, bytes, filename, keepRepeated, totalPages);
  if (format === 'tex') {
    const { text, title } = extractLatex(original, { filename });
    if (text.length > SELECTION_CHARS) throw importError(`Extracted text exceeds ${SELECTION_CHARS.toLocaleString('en-US')} characters`, IMPORT_ERROR.TEXT_TOO_LONG, SELECTION_CHARS);
    return { ...(title ? { title } : {}), sources: text ? [{ text }] : [], warnings: text ? [] : ['No selectable text is available in this document.'], projectionUnavailable: !text };
  }
  const text = format === 'md' ? normalizeMarkdown(original) : format === 'html' ? visibleHtmlText(original) : original;
  if (text.length > SELECTION_CHARS) throw importError(`Extracted text exceeds ${SELECTION_CHARS.toLocaleString('en-US')} characters`, IMPORT_ERROR.TEXT_TOO_LONG, SELECTION_CHARS);
  return { sources: text.trim() ? [{ text }] : [], warnings: text.trim() ? [] : ['No selectable text is available in this document.'], projectionUnavailable: !text.trim() };
}

export function attachmentPath(root, attachment) {
  if (!attachment || !ATTACHMENT.test(attachment.path || '') || !attachment.path.includes(attachment.hash)) throw new Error('Invalid material attachment reference');
  return join(root, attachment.path);
}

export async function retainOriginal(root, bytes, format) {
  const hash = bytesHash(bytes);
  const attachment = { path: `attachments/materials/${hash}.${format}`, hash, bytes: bytes.length, format };
  const file = attachmentPath(root, attachment);
  await mkdir(dirname(file), { recursive: true });
  try { await writeFile(file, bytes, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (bytesHash(await readFile(file)) !== hash) throw new Error('The retained original has changed; restore the original attachment before continuing');
  }
  return attachment;
}

/** Maximum concurrent attachment file reads/decodes/writes during portable backup export or import. */
export const ATTACHMENT_IO_CONCURRENCY = 4;

async function verifyAttachmentRecord(root, record) {
  attachmentPath(root, record);
  const format = formatFor(record);
  const bytes = await documentBytes({ dataBase64: record.dataBase64 }, format, ORIGINAL_MAX_BYTES);
  if (bytesHash(bytes) !== record.hash || bytes.length !== record.bytes || !record.path.endsWith(`.${format}`)) {
    throw new Error('Original attachment backup hash or size mismatch');
  }
  return format;
}

export async function exportAttachments(root, documents, options) {
  if (options?.mode === 'figures') return exportFigureAttachments(root);
  const attachments = new Map();
  for (const document of documents || []) for (const version of document.versions || [])
    if (version.attachment) attachments.set(version.attachment.path, version.attachment);
  const exported = await mapWithConcurrency([...attachments.values()], ATTACHMENT_IO_CONCURRENCY, async attachment => {
    let bytes;
    try {
      bytes = await documentBytes({ path: attachmentPath(root, attachment) }, attachment.format, ORIGINAL_MAX_BYTES);
    } catch (error) {
      // Missing original on disk (e.g. deleted before a restore-point rollback, #1367-2): skip so export still succeeds;
      // hash/size tampering or non-ENOENT I/O errors continue to throw.
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
    if (bytesHash(bytes) !== attachment.hash || bytes.length !== attachment.bytes) throw new Error('Cannot export a changed material original');
    return { ...attachment, dataBase64: bytes.toString('base64') };
  }, { settleOnError: true });
  return exported.filter(Boolean);
}

export async function importAttachments(root, records, options) {
  if (options?.mode === 'figures') return importFigureAttachments(root, records);
  if (!Array.isArray(records)) throw new Error('Invalid original attachment backup');
  // Pass 1: validate every record with bounded concurrency without retaining decoded Buffers in memory,
  // preserving all-or-nothing atomicity before any file is written to disk.
  const formats = await mapWithConcurrency(records, ATTACHMENT_IO_CONCURRENCY, record => verifyAttachmentRecord(root, record));
  // Deduplicate by validated content-addressed path so concurrent retainOriginal workers never race on EEXIST.
  const uniqueRecords = new Map();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    if (!uniqueRecords.has(record.path)) uniqueRecords.set(record.path, { record, format: formats[i] });
  }
  // Pass 2: decode and write each unique attachment one bounded batch at a time.
  await mapWithConcurrency([...uniqueRecords.values()], ATTACHMENT_IO_CONCURRENCY, async ({ record, format }) => {
    const bytes = Buffer.from(record.dataBase64, 'base64');
    if (bytesHash(bytes) !== record.hash || bytes.length !== record.bytes) {
      throw new Error('Original attachment backup hash or size mismatch');
    }
    await retainOriginal(root, bytes, format);
  }, { settleOnError: true });
  return { restored: records.length };
}

export function figureAttachmentPath(root, attachment) {
  const parsed = parseFigureAttachmentPath(attachment?.path);
  if (!parsed || attachment.hash !== parsed.hash || (attachment.format !== undefined && attachment.format !== parsed.format)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Invalid figure attachment reference');
  }
  const figuresDir = resolve(root, 'attachments', 'figures');
  const target = resolve(root, parsed.path);
  const rel = relative(figuresDir, target);
  if (!rel || rel.startsWith('..') || rel.includes(sep) || isAbsolute(rel)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure attachment path escapes attachments/figures');
  }
  return target;
}

export async function retainFigureAttachment(root, bytes, format) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES) {
    throw createVisionError(
      'ASSET_ACCESS_DENIED',
      `Figure attachment bytes must be a Uint8Array within 1..${PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES}`,
    );
  }
  const hash = bytesHash(bytes);
  const path = figureAttachmentRelativePath(hash, format);
  const attachment = { path, hash, bytes: bytes.byteLength, format };
  const file = figureAttachmentPath(root, attachment);
  await mkdir(dirname(file), { recursive: true });
  try { await writeFile(file, bytes, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (bytesHash(await readFile(file)) !== hash) {
      throw createVisionError('ASSET_ACCESS_DENIED', 'The retained figure attachment has changed; restore the figure attachment before continuing');
    }
  }
  return attachment;
}

export async function exportFigureAttachments(root) {
  const dir = join(root, 'attachments', 'figures');
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if (error?.code === 'ENOENT') return []; throw error; }
  const files = entries.filter(entry => entry.isFile()).sort((a, b) => a.name.localeCompare(b.name));
  const exported = [];
  for (const entry of files) {
    const parsed = parseFigureAttachmentPath(`attachments/figures/${entry.name}`);
    if (!parsed) continue;
    const file = figureAttachmentPath(root, parsed);
    let bytes;
    try {
      const handle = await open(file, 'r');
      try {
        const info = await handle.stat();
        if (!info.isFile() || info.size < 1 || info.size > PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES) {
          throw createVisionError(
            'ASSET_ACCESS_DENIED',
            `Figure attachment size (${info.size} bytes) must be within 1..${PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES}`,
          );
        }
        const buf = Buffer.alloc(info.size);
        let offset = 0;
        while (offset < info.size) {
          const { bytesRead } = await handle.read(buf, offset, info.size - offset, offset);
          if (!bytesRead) break;
          offset += bytesRead;
        }
        bytes = buf.subarray(0, offset);
      } finally { await handle.close(); }
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    if (bytes.length < 1 || bytes.length > PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES || bytesHash(bytes) !== parsed.hash) {
      throw createVisionError('ASSET_ACCESS_DENIED', 'Cannot export a changed figure attachment');
    }
    exported.push({ path: parsed.path, hash: parsed.hash, bytes: bytes.length, format: parsed.format, dataBase64: bytes.toString('base64') });
  }
  return exported;
}

export async function importFigureAttachments(root, records) {
  if (!Array.isArray(records)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Invalid figure attachment backup');
  }
  const verified = records.map(record => {
    const decoded = decodeAndVerifyFigureAttachment(record);
    figureAttachmentPath(root, decoded);
    return decoded;
  });
  for (const { data, format } of verified) await retainFigureAttachment(root, data, format);
  return { restored: verified.length };
}

export function retainedAttachmentPaths(documents) {
  const retained = new Set();
  for (const document of documents || []) for (const version of document.versions || [])
    if (version.attachment?.path) retained.add(version.attachment.path);
  return retained;
}

const LOCKED_ATTACHMENT_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);

export async function pruneAttachments(root, documents, { paths, unlinkFile = unlink } = {}) {
  const retained = retainedAttachmentPaths(documents);
  let pruned = 0, skipped = 0;
  const tryUnlink = async filePath => {
    try {
      await unlinkFile(filePath);
      pruned++;
    } catch (error) {
      if (error?.code === 'ENOENT') return;
      if (LOCKED_ATTACHMENT_CODES.has(error?.code)) { skipped++; return; }
      throw error;
    }
  };
  if (Array.isArray(paths)) {
    for (const relativePath of new Set(paths)) {
      if (typeof relativePath !== 'string' || !ATTACHMENT.test(relativePath) || retained.has(relativePath)) continue;
      await tryUnlink(join(root, relativePath));
    }
    return skipped ? { pruned, skipped } : { pruned };
  }
  const dir = join(root, 'attachments', 'materials');
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return { pruned: 0 }; throw error; }
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const relativePath = `attachments/materials/${entry.name}`;
    if (!ATTACHMENT.test(relativePath) || retained.has(relativePath)) continue;
    await tryUnlink(join(dir, entry.name));
  }
  return skipped ? { pruned, skipped } : { pruned };
}

export function filenameFor(input, format) { return basename(input.filename || input.path || `document.${format}`); }
export const mimeFor = format => MIME[format];
