/* Marker converted-document figure extractor (PR 1.1).
   Consumes `lib/vision/converted-figures.js` and Marker Markdown / image output directories,
   returning per-page unified `CandidateFigure[]` with lazy `loadBytes()` and strict realpath containment.
   Zero ui/ imports, zero eager full-frame image decoding. */

import { realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { isPlainObject } from '../../shared/primitives.js';
import { ALLOWED_FIGURE_EXTENSIONS, extractConvertedFigures, groupFiguresByPage, resolveSafeFigurePath } from '../converted-figures.js';
import { createVisionError } from '../ports.js';

const MD_EXT = Object.freeze(['.md', '.markdown']);
const MARKER_LINE_RE = /^\{(\d+)\}-{20,}[ \t]*$/gm;
const PAGE_MARKER_RE = /<!--\s*page\s*[:=]?\s*(\d+)\s*-->/gi;
const MARKER_IMAGE_PAGE_RE = /(?:^|\/)_page_(\d+)_(?:Picture|Figure|Chart|Table)_\d+/i;

/** @typedef {import('../converted-figures.js').CandidateFigure} CandidateFigure */

/**
 * Infer Marker vs generic converter kind and total pages from paginated Markdown.
 * @param {string} markdown
 * @returns {{ converter: 'marker' | 'generic', inferredPages: number }}
 */
function inspectMarkerMarkdown(markdown) {
  const text = String(markdown ?? '').replace(/\r\n?/g, '\n');
  MARKER_LINE_RE.lastIndex = 0;
  const markerNums = [...text.matchAll(MARKER_LINE_RE)].map((m) => Number(m[1]));
  if (markerNums.length) {
    const zeroBased = Math.min(...markerNums) === 0;
    const maxPage = Math.max(...markerNums.map((n) => (zeroBased ? n + 1 : n)));
    return { converter: 'marker', inferredPages: maxPage };
  }
  PAGE_MARKER_RE.lastIndex = 0;
  const pageNums = [...text.matchAll(PAGE_MARKER_RE)].map((m) => Number(m[1]));
  if (pageNums.length) {
    const zeroBased = Math.min(...pageNums) === 0;
    const maxPage = Math.max(...pageNums.map((n) => (zeroBased ? n + 1 : n)));
    return { converter: 'generic', inferredPages: maxPage };
  }
  return { converter: 'marker', inferredPages: text.trim() ? 1 : 0 };
}

/**
 * Safely discover and read the primary `.md` file inside a Marker output directory
 * without following symlinks escaping `rootDir`.
 * @param {string} rootDir
 * @returns {Promise<{ path: string, relativePath: string, markdown: string } | null>}
 */
export async function discoverMarkerMarkdown(rootDir) {
  if (typeof rootDir !== 'string' || !rootDir.trim() || rootDir.includes('\0')) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Marker rootDir must be a non-empty string');
  }
  let rootReal;
  try {
    rootReal = realpathSync(path.resolve(rootDir));
  } catch (err) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Marker rootDir does not exist or cannot be resolved', { cause: err });
  }

  /** @type {string[]} */
  const mdFiles = [];
  async function walk(relDir, depth) {
    if (depth > 3) return;
    const absDir = relDir ? path.join(rootReal, relDir) : rootReal;
    const entries = await readdir(absDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(rel, depth + 1);
        continue;
      }
      if (entry.isFile() && /\.(?:md|markdown)$/i.test(entry.name)) mdFiles.push(rel);
    }
  }
  await walk('', 0);
  if (!mdFiles.length) return null;

  mdFiles.sort((a, b) => a.localeCompare(b));
  const resolved = resolveSafeFigurePath(rootReal, mdFiles[0], { allowedExtensions: MD_EXT, requireExists: true });
  const markdown = await readFile(resolved.resolvedPath, 'utf8');
  return { path: resolved.resolvedPath, relativePath: resolved.safeRelativePath, markdown };
}

/**
 * Index unreferenced extracted image files inside `imageRoot` (e.g., from `parseMarkerWindow` `imageOutDir`).
 * @param {string} imageRoot
 * @param {Set<string>} seenRelativePaths
 * @returns {Promise<CandidateFigure[]>}
 */
async function indexRemainingImageFiles(imageRoot, seenRelativePaths) {
  /** @type {string[]} */
  const files = [];
  async function walk(relDir, depth) {
    if (depth > 3) return;
    const absDir = relDir ? path.join(imageRoot, relDir) : imageRoot;
    const entries = await readdir(absDir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(rel, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.posix.extname(entry.name).toLowerCase();
      if (ALLOWED_FIGURE_EXTENSIONS.includes(ext)) files.push(rel);
    }
  }
  await walk('', 0);
  files.sort((a, b) => a.localeCompare(b));

  /** @type {CandidateFigure[]} */
  const extras = [];
  for (const rel of files) {
    if (seenRelativePaths.has(rel)) continue;
    const pageMatch = MARKER_IMAGE_PAGE_RE.exec(rel);
    const page = pageMatch ? Number(pageMatch[1]) + 1 : 1;
    const [fig] = extractConvertedFigures(`![](${rel})`, { converter: 'marker', rootDir: imageRoot });
    if (!fig) continue;
    extras.push({
      ...fig,
      figureId: `marker-p${page}-disk-${extras.length + 1}`,
      page,
      sourceFormat: 'marker',
      contextBefore: '',
      contextAfter: '',
    });
  }
  return extras;
}

/**
 * Extract Marker candidate figures into unified `CandidateFigure[]` with per-page grouping and lazy `loadBytes()`.
 * Rejects `../`, absolute paths, external URLs, and symlink escapes via `ASSET_ACCESS_DENIED`.
 * @param {unknown} input
 * @param {{
 *   rootDir?: string | null,
 *   imageDir?: string | null,
 *   markdownPath?: string | null,
 *   totalPages?: number,
 *   includeUnreferencedImages?: boolean,
 *   strict?: boolean,
 * }} [options]
 * @returns {Promise<{
 *   sourceFormat: 'marker',
 *   converter: 'marker' | 'generic',
 *   rootDir: string | null,
 *   totalPages: number,
 *   figures: CandidateFigure[],
 *   pages: Array<{ page: number, figures: CandidateFigure[] }>,
 * }>}
 */
export async function extractMarkerFigures(input, options = {}) {
  let effectiveRoot = typeof options.rootDir === 'string' && options.rootDir.trim() ? options.rootDir : null;
  let imageRoot = typeof options.imageDir === 'string' && options.imageDir.trim() ? options.imageDir : null;
  let markdownPath = typeof options.markdownPath === 'string' && options.markdownPath.trim() ? options.markdownPath : null;
  let totalPagesOpt = options.totalPages;
  const strict = options.strict === true;
  /** @type {string | null} */
  let markdown = null;

  if (isPlainObject(input)) {
    const obj = /** @type {Record<string, unknown>} */ (input);
    if (!effectiveRoot && typeof obj.rootDir === 'string' && obj.rootDir.trim()) effectiveRoot = obj.rootDir;
    if (!imageRoot && typeof obj.imageDir === 'string' && obj.imageDir.trim()) imageRoot = obj.imageDir;
    if (!markdownPath && typeof obj.markdownPath === 'string' && obj.markdownPath.trim()) markdownPath = obj.markdownPath;
    if (totalPagesOpt === undefined && typeof obj.totalPages === 'number') totalPagesOpt = obj.totalPages;
    if (typeof obj.markdown === 'string') markdown = obj.markdown;
  } else if (typeof input === 'string') {
    if (!/[\r\n]|!\[|<img\b|\{\d+\}-{20,}|<!--\s*page/i.test(input)) {
      const st = await stat(input).catch(() => null);
      if (st?.isDirectory()) effectiveRoot = effectiveRoot ?? input;
      else markdown = input;
    } else {
      markdown = input;
    }
  }

  let assetRoot = imageRoot ?? effectiveRoot;
  if (markdown === null && markdownPath) {
    const anchor = effectiveRoot ?? assetRoot;
    if (!anchor) throw createVisionError('ASSET_ACCESS_DENIED', 'rootDir is required when loading markdownPath');
    const safeMd = resolveSafeFigurePath(anchor, markdownPath, { allowedExtensions: MD_EXT, requireExists: true });
    markdown = await readFile(safeMd.resolvedPath, 'utf8');
    if (!imageRoot) assetRoot = path.dirname(safeMd.resolvedPath);
  } else if (markdown === null && effectiveRoot) {
    const discovered = await discoverMarkerMarkdown(effectiveRoot);
    if (discovered) {
      markdown = discovered.markdown;
      if (!imageRoot) assetRoot = path.dirname(discovered.path);
    } else {
      markdown = '';
    }
  }

  const text = markdown ?? '';
  const { converter, inferredPages } = inspectMarkerMarkdown(text);
  const totalPages = typeof totalPagesOpt === 'number' && Number.isInteger(totalPagesOpt) && totalPagesOpt > 0
    ? totalPagesOpt
    : inferredPages;

  let figures = extractConvertedFigures(text, {
    converter,
    rootDir: assetRoot,
    totalPages: totalPages > 0 ? totalPages : undefined,
  }).map((fig) => ({ ...fig, sourceFormat: /** @type {const} */ ('marker') }));

  if (options.includeUnreferencedImages === true && assetRoot) {
    const seen = new Set(figures.map((fig) => fig.relativePath).filter(Boolean));
    const extras = await indexRemainingImageFiles(assetRoot, /** @type {Set<string>} */ (seen));
    figures = [...figures, ...(totalPages > 0 ? extras.filter((f) => f.page <= totalPages) : extras)];
  }

  if (strict) {
    const denied = figures.find((fig) => fig.errorCode === 'ASSET_ACCESS_DENIED');
    if (denied) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Unsafe Marker figure path on page ${denied.page}`);
    }
  }

  return {
    sourceFormat: 'marker',
    converter,
    rootDir: assetRoot ? path.resolve(assetRoot) : null,
    totalPages,
    figures,
    pages: groupFiguresByPage(figures),
  };
}

/**
 * Convenience helper returning Marker candidate figures for a single 1-based page.
 * @param {unknown} input
 * @param {number} page
 * @param {{ rootDir?: string | null, imageDir?: string | null, markdownPath?: string | null, totalPages?: number, includeUnreferencedImages?: boolean, strict?: boolean }} [options]
 * @returns {Promise<CandidateFigure[]>}
 */
export async function extractMarkerPageFigures(input, page, options = {}) {
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError(`page must be a positive integer (got ${String(page)})`);
  }
  const result = await extractMarkerFigures(input, options);
  return result.figures.filter((fig) => fig.page === page);
}
