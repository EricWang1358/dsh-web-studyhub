/* MinerU converted-document figure extractor (PR 1.1).
   Consumes `lib/vision/converted-figures.js` and a MinerU output directory or content_list JSON,
   returning per-page unified `CandidateFigure[]` with lazy `loadBytes()` and strict realpath containment.
   Zero ui/ imports, zero eager full-frame image decoding. */

import { realpathSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { isPlainObject } from '../../shared/primitives.js';
import { extractConvertedFigures, groupFiguresByPage, resolveSafeFigurePath } from '../converted-figures.js';
import { createVisionError } from '../ports.js';

const V1_JSON_RE = /^(?:[^/]*_)?content_list\.json$/i;
const V2_JSON_RE = /^(?:[^/]*_)?content_list_v2\.json$/i;
const JSON_EXT = Object.freeze(['.json']);

/** @typedef {import('../converted-figures.js').CandidateFigure} CandidateFigure */

/**
 * Infer MinerU content_list format ('v1' | 'v2' | 'unknown') and page count.
 * @param {unknown} parsed
 * @returns {{ format: 'v1' | 'v2' | 'unknown', inferredPages: number }}
 */
function inspectMineruContent(parsed) {
  if (!Array.isArray(parsed)) return { format: 'unknown', inferredPages: 0 };
  const isV1 = parsed.some((item) => isPlainObject(item) && 'page_idx' in item && 'type' in item);
  if (isV1) {
    let maxPage = 0;
    for (const item of parsed) {
      if (isPlainObject(item) && Number.isInteger(item.page_idx) && Number(item.page_idx) >= 0) {
        maxPage = Math.max(maxPage, Number(item.page_idx) + 1);
      }
    }
    return { format: 'v1', inferredPages: maxPage };
  }
  const isV2 = parsed.length > 0 && parsed.every(Array.isArray);
  if (isV2) return { format: 'v2', inferredPages: parsed.length };
  return { format: 'unknown', inferredPages: 0 };
}

/**
 * Safely discover and parse `content_list.json` / `*_content_list.json` (preferring v1 over v2)
 * inside `rootDir` without following symlinks escaping `rootDir`.
 * @param {string} rootDir
 * @returns {Promise<{ path: string, relativePath: string, format: 'v1' | 'v2', content: unknown[] } | null>}
 */
export async function discoverMineruContentList(rootDir) {
  if (typeof rootDir !== 'string' || !rootDir.trim() || rootDir.includes('\0')) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'MinerU rootDir must be a non-empty string');
  }
  let rootReal;
  try {
    rootReal = realpathSync(path.resolve(rootDir));
  } catch (err) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'MinerU rootDir does not exist or cannot be resolved', { cause: err });
  }

  /** @type {Array<{ rel: string, kind: 'v1' | 'v2' }>} */
  const candidates = [];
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
      if (!entry.isFile()) continue;
      if (V1_JSON_RE.test(entry.name)) candidates.push({ rel, kind: 'v1' });
      else if (V2_JSON_RE.test(entry.name)) candidates.push({ rel, kind: 'v2' });
    }
  }
  await walk('', 0);
  if (!candidates.length) return null;

  candidates.sort((a, b) => (a.kind === b.kind ? a.rel.localeCompare(b.rel) : a.kind === 'v1' ? -1 : 1));
  const chosen = candidates[0];
  const resolved = resolveSafeFigurePath(rootReal, chosen.rel, { allowedExtensions: JSON_EXT, requireExists: true });
  const rawText = await readFile(resolved.resolvedPath, 'utf8');
  const parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  if (!Array.isArray(parsed)) {
    throw new TypeError(`MinerU content list is not an array: ${resolved.safeRelativePath}`);
  }
  return {
    path: resolved.resolvedPath,
    relativePath: resolved.safeRelativePath,
    format: chosen.kind,
    content: parsed,
  };
}

/**
 * Extract MinerU candidate figures into unified `CandidateFigure[]` with per-page grouping and lazy `loadBytes()`.
 * Rejects `../`, absolute paths, external URLs, and symlink escapes via `ASSET_ACCESS_DENIED`.
 * @param {unknown} input
 * @param {{
 *   rootDir?: string | null,
 *   contentListPath?: string | null,
 *   totalPages?: number,
 *   strict?: boolean,
 * }} [options]
 * @returns {Promise<{
 *   sourceFormat: 'mineru',
 *   format: 'v1' | 'v2' | 'unknown',
 *   rootDir: string | null,
 *   totalPages: number,
 *   figures: CandidateFigure[],
 *   pages: Array<{ page: number, figures: CandidateFigure[] }>,
 * }>}
 */
export async function extractMineruFigures(input, options = {}) {
  let effectiveRoot = typeof options.rootDir === 'string' && options.rootDir.trim() ? options.rootDir : null;
  let contentListPath = typeof options.contentListPath === 'string' && options.contentListPath.trim() ? options.contentListPath : null;
  let totalPagesOpt = options.totalPages;
  const strict = options.strict === true;
  /** @type {unknown} */
  let rawContent = input;

  if (isPlainObject(input)) {
    const obj = /** @type {Record<string, unknown>} */ (input);
    if (!effectiveRoot && typeof obj.rootDir === 'string' && obj.rootDir.trim()) effectiveRoot = obj.rootDir;
    if (!contentListPath && typeof obj.contentListPath === 'string' && obj.contentListPath.trim()) contentListPath = obj.contentListPath;
    if (totalPagesOpt === undefined && typeof obj.totalPages === 'number') totalPagesOpt = obj.totalPages;
    rawContent = obj.content ?? obj.contentList ?? null;
  } else if (typeof input === 'string') {
    const trimmed = input.replace(/^\uFEFF/, '').trimStart();
    if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) {
      const st = await stat(input).catch(() => null);
      if (st?.isDirectory()) {
        effectiveRoot = effectiveRoot ?? input;
        rawContent = null;
      }
    }
  }

  let figureRoot = effectiveRoot;
  if (rawContent == null && contentListPath) {
    if (!effectiveRoot) {
      throw createVisionError('ASSET_ACCESS_DENIED', 'rootDir is required when loading contentListPath');
    }
    const safeJson = resolveSafeFigurePath(effectiveRoot, contentListPath, { allowedExtensions: JSON_EXT, requireExists: true });
    rawContent = JSON.parse((await readFile(safeJson.resolvedPath, 'utf8')).replace(/^\uFEFF/, ''));
    figureRoot = path.dirname(safeJson.resolvedPath);
  } else if (rawContent == null && effectiveRoot) {
    const discovered = await discoverMineruContentList(effectiveRoot);
    if (discovered) {
      rawContent = discovered.content;
      figureRoot = path.dirname(discovered.path);
    } else {
      rawContent = [];
    }
  }

  let parsed = rawContent;
  if (typeof rawContent === 'string') {
    try { parsed = JSON.parse(rawContent.replace(/^\uFEFF/, '').trimStart()); } catch { parsed = []; }
  }
  const { format, inferredPages } = inspectMineruContent(parsed);
  const totalPages = typeof totalPagesOpt === 'number' && Number.isInteger(totalPagesOpt) && totalPagesOpt > 0
    ? totalPagesOpt
    : inferredPages;

  const figures = extractConvertedFigures(parsed ?? [], {
    converter: 'mineru',
    rootDir: figureRoot,
    totalPages: totalPages > 0 ? totalPages : undefined,
  });

  if (strict) {
    const denied = figures.find((fig) => fig.errorCode === 'ASSET_ACCESS_DENIED');
    if (denied) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Unsafe MinerU figure path on page ${denied.page}`);
    }
  }

  return {
    sourceFormat: 'mineru',
    format,
    rootDir: figureRoot ? path.resolve(figureRoot) : null,
    totalPages,
    figures,
    pages: groupFiguresByPage(figures),
  };
}

/**
 * Convenience helper returning MinerU candidate figures for a single 1-based page.
 * @param {unknown} input
 * @param {number} page
 * @param {{ rootDir?: string | null, contentListPath?: string | null, totalPages?: number, strict?: boolean }} [options]
 * @returns {Promise<CandidateFigure[]>}
 */
export async function extractMineruPageFigures(input, page, options = {}) {
  if (!Number.isInteger(page) || page < 1) {
    throw new RangeError(`page must be a positive integer (got ${String(page)})`);
  }
  const result = await extractMineruFigures(input, options);
  return result.figures.filter((fig) => fig.page === page);
}
