import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { readZip } from './office/zip.js';
import { createVisionError } from './vision/ports.js';
import { extractConvertedFigures, hasValidRasterMagic, resolveSafeFigurePath, validateSafeFigurePath } from './vision/converted-figures.js';

/* Reading MinerU's result archive (cloud conversion) and putting the pieces of a book back together (local or cloud).
   The target is the one format the importer already reads, MinerU's content_list (lib/converted-document.js):
   the flat v1 list whose items carry a 0-based `page_idx`, or the v2 list of pages. Each piece counts its pages from 0;
   merging moves them to their place in the book. Images are not kept: StudyHub imports the text and the captions only
   (the importer drops the pictures), so only their names are prefixed per piece, to stay unique in the merged list. */

export class MineruResultError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'MineruResultError'; this.code = code; Object.assign(this, extra); }
}

const MB = 1024 * 1024;
const V1 = /(?:^|\/)(?:[^/]*_)?content_list\.json$/i;
const V2 = /(?:^|\/)(?:[^/]*_)?content_list_v2\.json$/i;

/**
 * The content list inside a MinerU result archive: { format: 'v1' | 'v2', content, images: [names], entry (the archive file it was read from) }.
 * The flat v1 list (content_list.json or <name>_content_list.json: the official API names it <uuid>_content_list.json) is preferred over
 * content_list_v2.json; full.md (no page numbers), <uuid>_model.json and layout.json are never read.
 */
export function readResultZip(bytes, opts = {}) {
  let zip;
  try { zip = readZip(bytes, { maxEntryBytes: 256 * MB, maxTotalBytes: 512 * MB, maxEntries: 5000 }); }
  catch { throw new MineruResultError('bad-zip', 'MinerU 返回的压缩包读不出来（可能下载不完整）。请重试这一段。'); }
  const names = zip.names();
  const v1 = names.find(name => V1.test(name)), v2 = v1 ? undefined : names.find(name => V2.test(name));
  const name = v1 || v2;
  if (!name) throw new MineruResultError('no-content-list', 'MinerU 的解析结果里没有带页码的 content_list.json，没法按页保存。请重试这一段。');
  let content;
  try { content = JSON.parse(zip.text(name)); } catch { throw new MineruResultError('bad-content-list', 'MinerU 的解析结果读不出来（content_list.json 不是有效的 JSON）。请重试这一段。'); }
  if (!Array.isArray(content)) throw new MineruResultError('bad-content-list', 'MinerU 的解析结果读不出来（content_list.json 的格式不对）。请重试这一段。');
  const images = names.filter(entry => /(?:^|\/)images\/[^/]+$/i.test(entry));
  const wantFigures = opts?.collectFigures === true || opts?.visionMode === 'luxury' || (typeof opts?.stageDir === 'string' && opts.stageDir.trim() !== '');
  if (!wantFigures) {
    return { format: v1 ? 'v1' : 'v2', content, images, entry: name };
  }
  const stageDir = typeof opts.stageDir === 'string' && opts.stageDir.trim() ? opts.stageDir : null;
  let stagedImages, rejectedImages;
  if (stageDir) {
    mkdirSync(stageDir, { recursive: true });
    stagedImages = [];
    rejectedImages = [];
    const candidates = names.filter(entry => !entry.endsWith('/') && (/(?:^|\/)images\//i.test(entry) || /\.(?:png|jpe?g|webp|gif|svg)$/i.test(entry)));
    for (const entry of candidates) {
      const check = validateSafeFigurePath(stageDir, entry, { requireExists: false });
      if (!check.ok) {
        if (opts.strict === true) throw createVisionError('ASSET_ACCESS_DENIED', check.reason, { entry });
        rejectedImages.push({ entry, errorCode: 'ASSET_ACCESS_DENIED', reason: check.reason });
        continue;
      }
      const raw = zip.read(entry);
      if (!raw) continue;
      const mimeType = hasValidRasterMagic(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
      if (!mimeType) {
        const reason = `Archive image entry failed raster magic-byte check: ${entry}`;
        if (opts.strict === true) throw createVisionError('IMAGE_PAYLOAD_REJECTED', reason, { entry });
        rejectedImages.push({ entry, errorCode: 'IMAGE_PAYLOAD_REJECTED', reason });
        continue;
      }
      const dest = resolveSafeFigurePath(stageDir, check.safeRelativePath, { requireExists: false });
      mkdirSync(dirname(dest.resolvedPath), { recursive: true });
      writeFileSync(dest.resolvedPath, raw);
      stagedImages.push({ entry, relativePath: dest.safeRelativePath, resolvedPath: dest.resolvedPath, mimeType, bytes: raw.byteLength });
    }
  }
  let figureRoot = stageDir ?? opts?.rootDir ?? null;
  if (stageDir) {
    const entrySubdir = posix.dirname(name.replace(/\\/g, '/'));
    if (entrySubdir && entrySubdir !== '.') {
      const subProbe = validateSafeFigurePath(stageDir, `${entrySubdir}/_probe.png`, { requireExists: false });
      if (subProbe.ok && existsSync(dirname(subProbe.resolvedPath))) figureRoot = dirname(subProbe.resolvedPath);
    }
  }
  const figures = extractConvertedFigures(content, { converter: 'mineru', rootDir: figureRoot });
  return { format: v1 ? 'v1' : 'v2', content, images, entry: name, figures, ...(stageDir ? { stagedImages, rejectedImages } : {}) };
}



const range = (from, to) => (from === to ? `${from}` : `${from}–${to}`);
const prefixImage = (value, prefix) => (typeof value === 'string' && /^images\//i.test(value) ? `${prefix}/${value}` : value);

function prefixDeep(value, prefix) {
  if (Array.isArray(value)) return value.map(entry => prefixDeep(entry, prefix));
  if (value && typeof value === 'object') {
    const copy = {};
    for (const [key, entry] of Object.entries(value)) copy[key] = (key === 'img_path' || key === 'path') ? prefixImage(entry, prefix) : prefixDeep(entry, prefix);
    return copy;
  }
  return value;
}

/**
 * One content list of the whole book. chunks: [{ index, startPage, endPage, format, content }] (1-based, inclusive, in the
 * original book); `totalPages` is the page count of the original PDF. Resolves { format, content, pages, warnings }.
 * Throws MineruResultError: missing-chunk (names the pages without a result), bad-plan (overlap), mixed-formats,
 * page-mismatch (a piece reports a page outside its own range).
 */
export function mergeChunkResults({ totalPages, chunks, collectFigures = false, visionMode = 'default', rootDir = null }) {
  const ordered = [...chunks].sort((a, b) => a.startPage - b.startPage);
  let expected = 1;
  for (const piece of ordered) {
    if (!(piece.endPage >= piece.startPage) || piece.startPage < expected) throw new MineruResultError('bad-plan', `PDF 的分段重叠了（第 ${range(piece.startPage, piece.endPage)} 页），没法合并。`);
    if (piece.startPage > expected) throw new MineruResultError('missing-chunk', `缺少第 ${range(expected, piece.startPage - 1)} 页的解析结果，没法合并成整本书。请重试没完成的分段。`, { pages: range(expected, piece.startPage - 1) });
    expected = piece.endPage + 1;
  }
  if (expected - 1 < totalPages) throw new MineruResultError('missing-chunk', `缺少第 ${range(expected, totalPages)} 页的解析结果，没法合并成整本书。请重试没完成的分段。`, { pages: range(expected, totalPages) });
  if (expected - 1 > totalPages) throw new MineruResultError('bad-plan', `分段超出了这个 PDF 的页数（共 ${totalPages} 页）。`);
  const formats = new Set(ordered.map(piece => piece.format));
  if (formats.size > 1) throw new MineruResultError('mixed-formats', '各段的解析结果格式不一致，没法合并。请重试这本书。');
  const format = ordered[0]?.format ?? 'v1';
  const outOfRange = piece => new MineruResultError('page-mismatch', `第 ${range(piece.startPage, piece.endPage)} 页这一段的解析结果里出现了超出这一段页数的页码，没法合并。请重试这一段。`);
  const warnings = [];

  const wantFigures = collectFigures === true || visionMode === 'luxury';
  if (format === 'v2') {
    const pages = Array.from({ length: totalPages }, () => []);
    for (const piece of ordered) {
      const length = piece.endPage - piece.startPage + 1;
      if (!Array.isArray(piece.content) || piece.content.length > length) throw outOfRange(piece);
      piece.content.forEach((page, offset) => { pages[piece.startPage - 1 + offset] = prefixDeep(Array.isArray(page) ? page : [], `c${piece.index + 1}`); });
    }
    return { format, content: pages, pages: totalPages, warnings, ...(wantFigures ? { figures: extractConvertedFigures(pages, { converter: 'mineru', rootDir, totalPages }) } : {}) };
  }

  const items = [];
  let highest = -1;
  for (const piece of ordered) {
    const length = piece.endPage - piece.startPage + 1, offset = piece.startPage - 1, prefix = `c${piece.index + 1}`;
    for (const item of Array.isArray(piece.content) ? piece.content : []) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const index = Number(item.page_idx);
      if (!Number.isInteger(index) || index < 0) continue;
      if (index >= length) throw outOfRange(piece);
      const copy = { ...item, page_idx: index + offset };
      if (typeof copy.img_path === 'string') copy.img_path = prefixImage(copy.img_path, prefix);
      items.push(copy);
      highest = Math.max(highest, copy.page_idx);
    }
  }
  // The importer takes a book's length from its highest page_idx. An invisible marker on the last page keeps the original
  // page count when the final pages have no text (a blank page, a full-page picture); the importer drops this block type.
  if (highest < totalPages - 1) items.push({ type: 'discarded', text: '', page_idx: totalPages - 1, studyhub: 'page-count' });
  return { format, content: items, pages: totalPages, warnings, ...(wantFigures ? { figures: extractConvertedFigures(items, { converter: 'mineru', rootDir, totalPages }) } : {}) };
}
