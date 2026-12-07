/* Shared path-security sanitizer and converter figure indexer for Luxury Vision (PR 1.1).
   Single owner of local figure path containment (`resolveSafeFigurePath`, `validateSafeFigurePath`)
   reused by mineru-merge, mineru, marker, markdown, and latex extractors.
   Zero ui/ imports, zero mutation of page.text. */

import { lstatSync, realpathSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isPlainObject } from '../shared/primitives.js';
import { scanImageHeader } from './header-scan.js';
import { createVisionError } from './ports.js';
import { validateNormalizedBbox } from './schema.js';

export const ALLOWED_FIGURE_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

const EXTENSION_TO_MIME = Object.freeze(/** @type {Record<string, 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'>} */ ({
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
}));

const MAX_CONTEXT_CHARS = 400;
const MAX_FIGURE_READ_BYTES = 64 * 1024 * 1024;
const URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;
const PAGE_MARKER_RE = /<!--\s*page\s*[:=]?\s*(\d+)\s*-->/gi;
const MARKER_LINE_RE = /^\{(\d+)\}-{20,}[ \t]*$/gm;
const MINERU_DROP_RE = /^(?:header|footer|page_number|aside_text|page_aside_text|discarded|header_image|footer_image|page_aside)$/i;
const IMAGE_BLOCK_TYPE_RE = /^(?:image|figure|chart|picture)$/i;
const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)\r\n]+)\)/g;
const HTML_IMG_RE = /<img\b([^>]*)>/gi;

/** @typedef {import('./ports.js').VisionErrorCode} VisionErrorCode */
/** @typedef {{ x: number, y: number, w: number, h: number }} NormalizedBbox */
/**
 * @typedef {{
 *   figureId: string,
 *   page: number,
 *   sourceFormat: 'pptx' | 'pdf' | 'mineru' | 'marker' | 'docx' | 'markdown' | 'latex',
 *   extractionPath: 'converter-crop' | 'zip-media' | 'webview-raster' | 'pdf-xobject' | 'fast-path-0',
 *   mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null,
 *   caption: string,
 *   bbox: NormalizedBbox | null,
 *   contextBefore: string,
 *   contextAfter: string,
 *   loadBytes: (() => Promise<Uint8Array | null>) | null,
 *   nativeVector: boolean,
 *   structuralScaffoldHint: Record<string, unknown> | null,
 *   relativePath?: string | null,
 *   rawType?: string,
 *   width?: number | null,
 *   height?: number | null,
 *   fastPath0?: Record<string, unknown> | null,
 *   status?: 'ok' | 'unrenderable' | 'failed',
 *   errorCode?: VisionErrorCode | null,
 * }} CandidateFigure
 */

const canonicalPathKey = (root) => (process.platform === 'win32' ? path.resolve(root).toLowerCase() : path.resolve(root));

/** @param {string} rootReal @param {string} targetReal @returns {boolean} */
function isStrictlyInside(rootReal, targetReal) {
  const rel = path.relative(canonicalPathKey(rootReal), canonicalPathKey(targetReal));
  return Boolean(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/** @param {unknown} err @returns {string | undefined} */
const errorCodeOf = (err) => (err && typeof err === 'object' ? /** @type {{ code?: string }} */ (err).code : undefined);

/**
 * Resolve `targetPath` via `realpathSync`, walking up to the deepest existing ancestor when
 * `requireExists` is false so symlinked parent directories escaping `rootDir` are still caught.
 * @param {string} targetPath
 * @returns {string}
 */
function resolveRealWithMissingTail(targetPath) {
  const missingSegments = [];
  let cursor = path.resolve(targetPath);
  while (true) {
    try {
      const lstat = lstatSync(cursor);
      let realCursor;
      try { realCursor = realpathSync(cursor); } catch (err) {
        throw createVisionError('ASSET_ACCESS_DENIED', lstat.isSymbolicLink() ? 'Broken symlink in figure path' : 'Cannot resolve path', { cause: err });
      }
      return missingSegments.length ? path.join(realCursor, ...missingSegments.reverse()) : realCursor;
    } catch (err) {
      if (errorCodeOf(err) === 'ASSET_ACCESS_DENIED') throw err;
      if (errorCodeOf(err) !== 'ENOENT') throw createVisionError('ASSET_ACCESS_DENIED', 'Unable to inspect figure path', { cause: err });
      const parent = path.dirname(cursor);
      if (parent === cursor) throw createVisionError('ASSET_ACCESS_DENIED', 'Root filesystem anchor missing for figure path');
      missingSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

/** Normalize and lexically validate a relative figure path before touching the filesystem. */
export function validateLexicalFigurePath(candidatePath, allowedExtensions = ALLOWED_FIGURE_EXTENSIONS) {
  if (typeof candidatePath !== 'string') throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path must be a non-empty string');
  if (candidatePath.includes('\0') || /[\r\n]/.test(candidatePath)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path contains forbidden control characters');
  }
  const trimmed = candidatePath.trim();
  if (!trimmed) throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path must not be empty');
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'UNC and protocol-relative figure paths are forbidden');
  }
  if (WINDOWS_DRIVE_RE.test(trimmed) || URI_SCHEME_RE.test(trimmed)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'External URLs, data URIs, and drive paths are forbidden');
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || path.posix.isAbsolute(trimmed) || path.win32.isAbsolute(trimmed)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Absolute figure paths are forbidden');
  }
  if (/%2e/i.test(trimmed)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Encoded traversal segments are not allowed in figure paths');
  }
  /** @type {string[]} */
  const segments = [];
  for (const seg of trimmed.split(/[\\/]/)) {
    if (!seg || seg === '.') continue;
    if (seg === '..') throw createVisionError('ASSET_ACCESS_DENIED', 'Parent directory traversal (..) is forbidden in figure paths');
    segments.push(seg);
  }
  if (!segments.length) throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path resolves to empty relative path');

  const safeRelativePath = segments.join('/');
  const ext = path.posix.extname(safeRelativePath).toLowerCase();
  const allowedSet = new Set((allowedExtensions || ALLOWED_FIGURE_EXTENSIONS).map((e) => String(e).toLowerCase()));
  if (!ext || !allowedSet.has(ext)) {
    throw createVisionError('ASSET_ACCESS_DENIED', `Disallowed figure extension: ${ext || '(none)'}`);
  }
  return { safeRelativePath, segments, ext, mimeType: EXTENSION_TO_MIME[ext] ?? null };
}

/**
 * Resolve a relative figure path safely inside `rootDir` (fail-closed `ASSET_ACCESS_DENIED`).
 * @param {string} rootDir
 * @param {string} candidatePath
 * @param {{ allowedExtensions?: readonly string[], requireExists?: boolean }} [options]
 * @returns {{ safeRelativePath: string, resolvedPath: string, ext: string, mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null }}
 */
export function resolveSafeFigurePath(rootDir, candidatePath, {
  allowedExtensions = ALLOWED_FIGURE_EXTENSIONS,
  requireExists = true,
} = {}) {
  if (typeof rootDir !== 'string' || !rootDir.trim() || rootDir.includes('\0')) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure rootDir must be a non-empty string without null bytes');
  }
  const lexical = validateLexicalFigurePath(candidatePath, allowedExtensions);
  const rootResolved = path.resolve(rootDir);
  const candidateResolved = path.resolve(rootResolved, ...lexical.segments);
  if (!isStrictlyInside(rootResolved, candidateResolved)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path escapes rootDir lexically');
  }

  if (requireExists) {
    let rootReal;
    let targetReal;
    try {
      rootReal = realpathSync(rootResolved);
      targetReal = realpathSync(candidateResolved);
    } catch (err) {
      throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path does not exist or cannot be resolved inside rootDir', { cause: err });
    }
    if (!isStrictlyInside(rootReal, targetReal)) throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path escapes rootDir via symlink');
    let st;
    try { st = statSync(targetReal); } catch (err) { throw createVisionError('ASSET_ACCESS_DENIED', 'Unable to stat resolved figure path', { cause: err }); }
    if (!st.isFile()) throw createVisionError('ASSET_ACCESS_DENIED', 'Resolved figure path is not a regular file');
    return { safeRelativePath: lexical.safeRelativePath, resolvedPath: targetReal, ext: lexical.ext, mimeType: lexical.mimeType };
  }

  const rootReal = resolveRealWithMissingTail(rootResolved);
  const targetReal = resolveRealWithMissingTail(candidateResolved);
  if (!isStrictlyInside(rootReal, targetReal)) throw createVisionError('ASSET_ACCESS_DENIED', 'Figure path escapes rootDir via symlink');
  try {
    if (!lstatSync(targetReal).isFile()) throw createVisionError('ASSET_ACCESS_DENIED', 'Existing target at figure path is not a regular file');
  } catch (err) {
    if (errorCodeOf(err) === 'ASSET_ACCESS_DENIED') throw err;
    if (errorCodeOf(err) !== 'ENOENT') throw createVisionError('ASSET_ACCESS_DENIED', 'Unable to inspect target figure path', { cause: err });
  }
  return { safeRelativePath: lexical.safeRelativePath, resolvedPath: targetReal, ext: lexical.ext, mimeType: lexical.mimeType };
}

/**
 * Non-throwing wrapper around `resolveSafeFigurePath`.
 * @param {string} rootDir
 * @param {string} candidatePath
 * @param {{ allowedExtensions?: readonly string[], requireExists?: boolean }} [opts]
 * @returns {{ ok: true, safeRelativePath: string, resolvedPath: string, ext: string, mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null } | { ok: false, errorCode: 'ASSET_ACCESS_DENIED', reason: string }}
 */
export function validateSafeFigurePath(rootDir, candidatePath, opts) {
  try {
    return { ok: true, ...resolveSafeFigurePath(rootDir, candidatePath, opts) };
  } catch (err) {
    return { ok: false, errorCode: 'ASSET_ACCESS_DENIED', reason: err instanceof Error ? err.message : 'Asset access denied' };
  }
}

/** @param {string} text */
const clipContext = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CONTEXT_CHARS);

/** @param {unknown} value */
function extractStringList(value) {
  if (Array.isArray(value)) return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  return typeof value === 'string' && value.trim() ? [value.trim()] : [];
}

/** @param {unknown} rawBbox @param {unknown} pageSize @returns {NormalizedBbox | null} */
function normalizeFigureBbox(rawBbox, pageSize = null) {
  if (isPlainObject(rawBbox) && validateNormalizedBbox(rawBbox, { minArea: 0, maxArea: 1.002 })) {
    const b = /** @type {NormalizedBbox} */ (rawBbox);
    return { x: b.x, y: b.y, w: b.w, h: b.h };
  }
  if (Array.isArray(rawBbox) && rawBbox.length === 4 && rawBbox.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [x0, y0, x1, y1] = rawBbox;
    if (x1 <= x0 || y1 <= y0 || x0 < 0 || y0 < 0) return null;
    let bbox = null;
    if (x1 <= 1.001 && y1 <= 1.001) {
      bbox = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    } else if (Array.isArray(pageSize) && pageSize.length >= 2 && Number(pageSize[0]) > 0 && Number(pageSize[1]) > 0) {
      const pw = Number(pageSize[0]);
      const ph = Number(pageSize[1]);
      bbox = { x: x0 / pw, y: y0 / ph, w: (x1 - x0) / pw, h: (y1 - y0) / ph };
    }
    return bbox && validateNormalizedBbox(bbox, { minArea: 0, maxArea: 1.002 }) ? bbox : null;
  }
  return null;
}

/** Verify raster magic bytes (including JPEG 3rd-byte 0xFF). @param {Uint8Array} bytes */
export function hasValidRasterMagic(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return null;
  const mimeType = scanImageHeader(bytes).mimeType;
  if (!mimeType) return null;
  if (mimeType === 'image/jpeg' && (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)) return null;
  return /** @type {'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'} */ (mimeType);
}

/** Create a lazy byte loader that re-validates path containment and size/magic limits on every read. */
export function createLazyFigureLoader(rootDir, candidatePath, { allowedExtensions = ALLOWED_FIGURE_EXTENSIONS } = {}) {
  return async () => {
    const { resolvedPath } = resolveSafeFigurePath(rootDir, candidatePath, { allowedExtensions, requireExists: true });
    const st = statSync(resolvedPath);
    if (st.size <= 0 || st.size > MAX_FIGURE_READ_BYTES) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', `Figure byte size out of bounds (${st.size})`, { candidatePath });
    }
    const buf = await readFile(resolvedPath);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    if (!hasValidRasterMagic(bytes)) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', 'Figure failed raster image magic-byte verification', { candidatePath });
    }
    return bytes;
  };
}

/**
 * Build a unified `CandidateFigure` object with fail-closed path & symlink validation.
 * @param {{
 *   figureId: string, page: number, sourceFormat: CandidateFigure['sourceFormat'], rawPath: string | null,
 *   rootDir: string | null, caption: string, bbox: NormalizedBbox | null,
 *   contextBefore: string, contextAfter: string, rawType: string,
 * }} params
 * @returns {CandidateFigure}
 */
function buildCandidateFigure({ figureId, page, sourceFormat, rawPath, rootDir, caption, bbox, contextBefore, contextAfter, rawType }) {
  const base = {
    figureId, page, sourceFormat, extractionPath: /** @type {const} */ ('converter-crop'),
    caption, bbox, contextBefore, contextAfter, nativeVector: false, structuralScaffoldHint: null,
    rawType, width: null, height: null,
  };
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ...base, mimeType: null, relativePath: null, loadBytes: null, status: 'unrenderable', errorCode: null };
  }
  if (rootDir) {
    const check = validateSafeFigurePath(rootDir, rawPath, { requireExists: false });
    if (!check.ok) {
      return {
        ...base, mimeType: null, relativePath: null, status: 'failed', errorCode: 'ASSET_ACCESS_DENIED',
        loadBytes: async () => { throw createVisionError('ASSET_ACCESS_DENIED', check.reason); },
      };
    }
    return { ...base, mimeType: check.mimeType, relativePath: check.safeRelativePath, status: 'ok', errorCode: null, loadBytes: createLazyFigureLoader(rootDir, rawPath) };
  }
  try {
    const lexical = validateLexicalFigurePath(rawPath, ALLOWED_FIGURE_EXTENSIONS);
    return { ...base, mimeType: lexical.mimeType, relativePath: lexical.safeRelativePath, status: 'ok', errorCode: null, loadBytes: null };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Asset access denied';
    return {
      ...base, mimeType: null, relativePath: null, status: 'failed', errorCode: 'ASSET_ACCESS_DENIED',
      loadBytes: async () => { throw createVisionError('ASSET_ACCESS_DENIED', reason); },
    };
  }
}

/** @param {Record<string, unknown>} block */
function mineruBlockPath(block) {
  if (typeof block.img_path === 'string' && block.img_path.trim()) return block.img_path;
  if (typeof block.image_source === 'string' && block.image_source.trim()) return block.image_source;
  if (isPlainObject(block.image_source) && typeof block.image_source.path === 'string') return block.image_source.path;
  if (isPlainObject(block.content)) {
    const c = /** @type {Record<string, unknown>} */ (block.content);
    if (typeof c.img_path === 'string' && c.img_path.trim()) return c.img_path;
    if (typeof c.image_source === 'string' && c.image_source.trim()) return c.image_source;
    if (isPlainObject(c.image_source) && typeof c.image_source.path === 'string') return c.image_source.path;
  }
  return IMAGE_BLOCK_TYPE_RE.test(String(block.type || '')) && typeof block.path === 'string' && block.path.trim() ? block.path : null;
}

/** @param {Record<string, unknown>} block */
function mineruBlockText(block) {
  if (typeof block.text === 'string' && block.text.trim()) return block.text.trim();
  if (isPlainObject(block.content)) {
    const c = /** @type {Record<string, unknown>} */ (block.content);
    for (const key of ['paragraph_content', 'title_content', 'text']) {
      if (typeof c[key] === 'string' && c[key].trim()) return c[key].trim();
      if (Array.isArray(c[key])) {
        const joined = c[key].map((s) => (isPlainObject(s) && typeof s.content === 'string' ? s.content : '')).join('');
        if (joined.trim()) return joined.trim();
      }
    }
  }
  return '';
}

/** @param {Record<string, unknown>} block */
function mineruBlockCaption(block) {
  const c = isPlainObject(block.content) ? /** @type {Record<string, unknown>} */ (block.content) : null;
  return [
    ...extractStringList(block.image_caption), ...extractStringList(block.image_footnote),
    ...extractStringList(block.table_caption), ...extractStringList(block.caption),
    ...(c ? [...extractStringList(c.image_caption), ...extractStringList(c.image_footnote), ...extractStringList(c.caption)] : []),
  ].join(' ').trim();
}

/** @param {unknown[]} raw @param {{ v2: boolean, rootDir: string | null }} opts @returns {CandidateFigure[]} */
function indexMineruFigures(raw, { v2, rootDir }) {
  /** @type {Map<number, Array<Record<string, unknown>>>} */
  const byPage = new Map();
  if (v2) {
    raw.forEach((pageBlocks, idx) => { if (Array.isArray(pageBlocks)) byPage.set(idx + 1, pageBlocks.filter(isPlainObject)); });
  } else {
    for (const entry of raw) {
      if (!isPlainObject(entry)) continue;
      const idx = Number(entry.page_idx);
      if (!Number.isInteger(idx) || idx < 0) continue;
      const page = idx + 1;
      let list = byPage.get(page);
      if (!list) byPage.set(page, (list = []));
      list.push(entry);
    }
  }
  /** @type {CandidateFigure[]} */
  const figures = [];
  for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
    const blocks = byPage.get(page) || [];
    const texts = blocks.map((b) => (MINERU_DROP_RE.test(String(b.type || '')) || IMAGE_BLOCK_TYPE_RE.test(String(b.type || '')) ? '' : mineruBlockText(b)));
    let pageFigIndex = 0;
    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      const type = String(block.type || 'image');
      if (MINERU_DROP_RE.test(type)) continue;
      const rawPath = mineruBlockPath(block);
      if (!IMAGE_BLOCK_TYPE_RE.test(type) && !rawPath) continue;
      pageFigIndex += 1;
      const c = isPlainObject(block.content) ? /** @type {Record<string, unknown>} */ (block.content) : null;
      figures.push(buildCandidateFigure({
        figureId: `mineru-p${page}-f${pageFigIndex}`, page, sourceFormat: 'mineru', rawPath, rootDir,
        caption: mineruBlockCaption(block), bbox: normalizeFigureBbox(block.bbox ?? c?.bbox, block.page_size ?? c?.page_size),
        contextBefore: clipContext(texts.slice(Math.max(0, i - 2), i).filter(Boolean).join(' ')),
        contextAfter: clipContext(texts.slice(i + 1, i + 3).filter(Boolean).join(' ')), rawType: type,
      }));
    }
  }
  return figures;
}

/** @param {string} target */
function stripMarkdownTitle(target) {
  const trimmed = target.trim();
  if (trimmed.startsWith('<')) {
    const close = trimmed.indexOf('>');
    if (close > 1) return trimmed.slice(1, close).trim();
  }
  const spaceIdx = trimmed.search(/\s+["']/);
  return spaceIdx > 0 ? trimmed.slice(0, spaceIdx).trim() : trimmed;
}

/** @param {string} attrs */
function parseHtmlImg(attrs) {
  const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
  return { rawPath: (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim(), caption: (altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? '').trim() };
}

/** @param {string} text @param {{ kind: 'marker-paginated' | 'page-markers', rootDir: string | null }} opts @returns {CandidateFigure[]} */
function indexMarkdownFigures(text, { kind, rootDir }) {
  const normalized = String(text ?? '').replace(/\r\n?/g, '\n');
  const pattern = kind === 'marker-paginated' ? MARKER_LINE_RE : PAGE_MARKER_RE;
  pattern.lastIndex = 0;
  const matches = [...normalized.matchAll(pattern)];
  /** @type {Map<number, string>} */
  const pageBodies = new Map();
  if (!matches.length) {
    if (normalized.trim()) pageBodies.set(1, normalized);
  } else {
    const zeroBased = Math.min(...matches.map((m) => Number(m[1]))) === 0;
    const preamble = normalized.slice(0, matches[0].index);
    for (let i = 0; i < matches.length; i += 1) {
      const page = zeroBased ? Number(matches[i][1]) + 1 : Number(matches[i][1]);
      if (!Number.isInteger(page) || page < 1) continue;
      const start = (matches[i].index ?? 0) + matches[i][0].length;
      const end = i + 1 < matches.length ? matches[i + 1].index : normalized.length;
      let body = normalized.slice(start, end);
      if (i === 0 && preamble.trim()) body = `${preamble}\n\n${body}`;
      pageBodies.set(page, pageBodies.has(page) ? `${pageBodies.get(page)}\n\n${body}` : body);
    }
  }
  const sourceFormat = kind === 'marker-paginated' ? 'marker' : 'markdown';
  /** @type {CandidateFigure[]} */
  const figures = [];
  for (const page of [...pageBodies.keys()].sort((a, b) => a - b)) {
    const body = pageBodies.get(page) || '';
    /** @type {Array<{ index: number, length: number, rawPath: string, caption: string }>} */
    const hits = [];
    MD_IMAGE_RE.lastIndex = 0;
    for (const m of body.matchAll(MD_IMAGE_RE)) hits.push({ index: m.index ?? 0, length: m[0].length, rawPath: stripMarkdownTitle(m[2]), caption: m[1].trim() });
    HTML_IMG_RE.lastIndex = 0;
    for (const m of body.matchAll(HTML_IMG_RE)) {
      const parsed = parseHtmlImg(m[1]);
      if (parsed.rawPath) hits.push({ index: m.index ?? 0, length: m[0].length, ...parsed });
    }
    hits.sort((a, b) => a.index - b.index);
    hits.forEach((hit, idx) => {
      figures.push(buildCandidateFigure({
        figureId: `${sourceFormat}-p${page}-f${idx + 1}`, page, sourceFormat, rawPath: hit.rawPath, rootDir,
        caption: hit.caption, bbox: null, rawType: 'image',
        contextBefore: clipContext(body.slice(Math.max(0, hit.index - MAX_CONTEXT_CHARS), hit.index)),
        contextAfter: clipContext(body.slice(hit.index + hit.length, hit.index + hit.length + MAX_CONTEXT_CHARS)),
      }));
    });
  }
  return figures;
}

/**
 * Index MinerU (`content_list` v1/v2) or Marker/paged-Markdown candidate figures into unified `CandidateFigure[]`.
 * Pure indexing with lazy `loadBytes()`, never mutating `page.text`.
 * @param {unknown} input
 * @param {{ converter?: 'mineru' | 'marker' | 'generic' | string, rootDir?: string | null, totalPages?: number }} [options]
 * @returns {CandidateFigure[]}
 */
export function extractConvertedFigures(input, { converter, rootDir = null, totalPages } = {}) {
  let parsed = input;
  if (typeof input === 'string') {
    const trimmed = input.replace(/^\uFEFF/, '').trimStart();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try { parsed = JSON.parse(trimmed); } catch { parsed = input; }
    }
  }
  let figures = /** @type {CandidateFigure[]} */ ([]);
  if (Array.isArray(parsed)) {
    const isV1 = parsed.some((item) => isPlainObject(item) && 'page_idx' in item && 'type' in item);
    const isV2 = !isV1 && parsed.length > 0 && parsed.every(Array.isArray);
    if (isV1 || isV2 || converter === 'mineru') figures = indexMineruFigures(parsed, { v2: isV2, rootDir });
  } else if (typeof parsed === 'string') {
    MARKER_LINE_RE.lastIndex = 0;
    PAGE_MARKER_RE.lastIndex = 0;
    const hasMarkerLines = MARKER_LINE_RE.test(parsed);
    const hasPageMarkers = PAGE_MARKER_RE.test(parsed);
    if (hasMarkerLines || (converter === 'marker' && !hasPageMarkers)) {
      figures = indexMarkdownFigures(parsed, { kind: 'marker-paginated', rootDir });
    } else if (hasPageMarkers || converter === 'generic') {
      figures = indexMarkdownFigures(parsed, { kind: 'page-markers', rootDir });
    }
  }
  if (typeof totalPages === 'number' && Number.isInteger(totalPages) && totalPages > 0) {
    return figures.filter((fig) => fig.page >= 1 && fig.page <= totalPages);
  }
  return figures;
}

/**
 * Group candidate figures by ascending 1-based page number.
 * @param {CandidateFigure[]} figures
 * @returns {Array<{ page: number, figures: CandidateFigure[] }>}
 */
export function groupFiguresByPage(figures) {
  /** @type {Map<number, CandidateFigure[]>} */
  const byPage = new Map();
  for (const fig of figures) {
    let bucket = byPage.get(fig.page);
    if (!bucket) byPage.set(fig.page, (bucket = []));
    bucket.push(fig);
  }
  return [...byPage.keys()].sort((a, b) => a - b).map((page) => ({ page, figures: byPage.get(page) || [] }));
}
