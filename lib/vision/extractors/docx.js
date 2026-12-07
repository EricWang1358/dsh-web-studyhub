// @ts-check
/* Streaming OOXML Word (.docx) candidate figure extractor (PR 1.1).
   Reuses openZipStream (zero whole-archive decode for >40 MiB packages),
   lib/office/docx.js lazy media index, detectFastPath0 for <c:chart>,
   and scanImageHeader for lazy raster verification. Zero ui/ or DOM imports. */

import { openZipStream, ZIP_STREAM_LIMITS, isSafeZipEntryName } from './zip-stream.js';
import { detectFastPath0 } from '../fast-path0.js';
import { createVisionError } from '../ports.js';
import { scanImageHeader } from '../header-scan.js';
import { VISION_FIGURE_MIME_TYPES } from '../schema.js';
import { buildDocxMediaIndexFromParts } from '../../office/docx.js';
import { OfficeFileError, readZip } from '../../office/zip.js';

const DEFAULT_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const RASTER_MIME_SET = new Set(VISION_FIGURE_MIME_TYPES);

/**
 * @typedef {'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'} FigureMimeType
 * @typedef {{
 *   figureId: string,
 *   page: number,
 *   sourceFormat: 'docx',
 *   extractionPath: 'converter-crop' | 'zip-media' | 'webview-raster' | 'pdf-xobject' | 'fast-path-0',
 *   mimeType: FigureMimeType | null,
 *   caption: string,
 *   bbox: { x: number, y: number, w: number, h: number } | null,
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
 *   errorCode?: import('../ports.js').VisionErrorCode | null,
 * }} CandidateFigure
 *
 * @typedef {{
 *   names: () => string[],
 *   has: (name: string) => boolean,
 *   read: (name: string, opts?: { maxBytes?: number }) => Promise<Uint8Array | null> | Uint8Array | null,
 *   text: (name: string) => Promise<string | null> | string | null,
 *   stat?: (name: string) => { uncompressed: number } | null,
 *   close?: () => Promise<void> | void,
 * }} ZipLike
 * @typedef {{ read: Function, stat?: Function, close?: Function }} FileHandleLike
 */

/** @param {Uint8Array} bytes @returns {FigureMimeType | null} */
function verifyRasterBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return null;
  const scan = scanImageHeader(bytes);
  if (!scan.mimeType || !RASTER_MIME_SET.has(/** @type {FigureMimeType} */ (scan.mimeType))) return null;
  if (scan.mimeType === 'image/jpeg' && (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)) return null;
  return /** @type {FigureMimeType} */ (scan.mimeType);
}

/** @param {string} chartXml @returns {{ title: string, axes: { xLabel?: string, yLabel?: string } }} */
function parseChartMeta(chartXml) {
  const titleMatch = /<c:title\b[^>]*>([\s\S]*?)<\/c:title>/i.exec(chartXml);
  const title = titleMatch
    ? [...titleMatch[1].matchAll(/<a:t>([^<]+)<\/a:t>/gi)].map((m) => m[1].trim()).filter(Boolean).join(' ')
    : '';
  const extractAxTitle = (block) => {
    if (!block) return undefined;
    const t = /<c:title\b[^>]*>([\s\S]*?)<\/c:title>/i.exec(block);
    if (!t) return undefined;
    const text = [...t[1].matchAll(/<a:t>([^<]+)<\/a:t>/gi)].map((m) => m[1].trim()).filter(Boolean).join(' ');
    return text || undefined;
  };
  const catAxMatch = /<c:catAx\b[^>]*>([\s\S]*?)<\/c:catAx>/i.exec(chartXml);
  const valAxMatch = /<c:valAx\b[^>]*>([\s\S]*?)<\/c:valAx>/i.exec(chartXml);
  const xLabel = extractAxTitle(catAxMatch?.[1]);
  const yLabel = extractAxTitle(valAxMatch?.[1]);
  return { title, axes: { ...(xLabel ? { xLabel } : {}), ...(yLabel ? { yLabel } : {}) } };
}

/**
 * Wrap an in-memory Uint8Array/Buffer with `readZip` while enforcing `isSafeZipEntryName`.
 * @param {Uint8Array} bytes
 * @param {Partial<typeof ZIP_STREAM_LIMITS>} limits
 * @returns {ZipLike}
 */
function openMemoryZip(bytes, limits) {
  const zip = readZip(bytes, limits);
  for (const name of zip.names()) {
    if (!isSafeZipEntryName(name)) {
      throw new OfficeFileError('corrupt', `Office file is damaged or not a valid ZIP package (unsafe entry path: ${name})`);
    }
  }
  return {
    names: () => zip.names(),
    has: (name) => zip.has(name),
    read: async (name) => zip.read(name),
    text: async (name) => zip.text(name),
  };
}

/**
 * Open a DOCX archive for lazy streaming access without decompressing `word/media/*`.
 * @param {string | Uint8Array | { handle: FileHandleLike, ownHandle?: boolean } | ZipLike} source
 * @param {Partial<typeof ZIP_STREAM_LIMITS>} limits
 * @returns {Promise<{ zip: ZipLike, shouldClose: boolean, reopenPath: string | null }>}
 */
async function openDocxSource(source, limits) {
  if (typeof source === 'string') {
    const zip = await openZipStream(source, limits);
    return { zip, shouldClose: true, reopenPath: source };
  }
  if (source instanceof Uint8Array) {
    return { zip: openMemoryZip(source, limits), shouldClose: false, reopenPath: null };
  }
  if (source && typeof source === 'object' && 'handle' in source && source.handle && typeof source.handle.read === 'function') {
    const zip = await openZipStream(/** @type {any} */ ({ handle: source.handle, ownHandle: false }), limits);
    return { zip, shouldClose: false, reopenPath: null };
  }
  if (source && typeof source === 'object' && 'names' in source && typeof source.names === 'function' && typeof source.read === 'function' && typeof source.text === 'function') {
    return { zip: /** @type {ZipLike} */ (source), shouldClose: false, reopenPath: null };
  }
  throw new TypeError('extractDocxFigures requires a file path, Uint8Array, { handle }, or openZipStream reader');
}

/**
 * Build a lazy single-entry `loadBytes` callback for `word/media/*` that never eagerly decodes the archive.
 * @param {{ reopenPath: string | null, zip: ZipLike, target: string, limits: Partial<typeof ZIP_STREAM_LIMITS>, maxImageBytes: number }} params
 * @returns {() => Promise<Uint8Array | null>}
 */
function createLazyDocxMediaLoader({ reopenPath, zip, target, limits, maxImageBytes }) {
  return async () => {
    if (!isSafeZipEntryName(target)) {
      throw createVisionError('ASSET_ACCESS_DENIED', `Unsafe DOCX media entry path: ${target}`);
    }
    /** @type {Uint8Array | null} */
    let raw;
    if (reopenPath !== null) {
      const reader = await openZipStream(reopenPath, limits);
      try {
        raw = await reader.read(target, { maxBytes: maxImageBytes });
      } finally {
        await reader.close();
      }
    } else {
      raw = await zip.read(target, { maxBytes: maxImageBytes });
    }
    if (!raw || raw.byteLength === 0) return null;
    if (raw.byteLength > maxImageBytes) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', `DOCX media entry exceeds maxImageBytes (${raw.byteLength} > ${maxImageBytes})`, { target });
    }
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    if (!verifyRasterBytes(bytes)) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', `DOCX media entry is not a valid raster image: ${target}`, { target });
    }
    return bytes;
  };
}

/**
 * Extract unified `CandidateFigure` objects from a `.docx` package using streaming ZIP access
 * and `lib/office/docx.js` lazy media indexing (zero eager bitmap decode).
 * @param {string | Uint8Array | { handle: FileHandleLike, ownHandle?: boolean } | ZipLike} source
 * @param {{
 *   maxImageBytes?: number,
 *   includeUnreferencedMedia?: boolean,
 *   zipLimits?: Partial<typeof ZIP_STREAM_LIMITS>,
 * }} [options]
 */
export async function extractDocxFigures(source, options = {}) {
  const limits = { ...ZIP_STREAM_LIMITS, ...(options.zipLimits || {}) };
  const maxImageBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const includeUnreferencedMedia = options.includeUnreferencedMedia !== false;
  const { zip, shouldClose, reopenPath } = await openDocxSource(source, limits);

  try {
    if (!zip.has('word/document.xml')) {
      throw new OfficeFileError('invalid', 'Office file is damaged or not a valid DOCX file');
    }
    const documentXml = await zip.text('word/document.xml');
    if (documentXml === null) {
      throw new OfficeFileError('invalid', 'Office file is damaged or not a valid DOCX file');
    }
    const relsXml = zip.has('word/_rels/document.xml.rels') ? await zip.text('word/_rels/document.xml.rels') : null;
    const statFn = typeof zip.stat === 'function' ? (name) => zip.stat?.(name) ?? null : null;
    const mediaIndex = buildDocxMediaIndexFromParts({
      names: zip.names(),
      relsXml,
      documentXml,
      stat: statFn,
    });

    /** @type {CandidateFigure[]} */
    const candidates = [];
    /** @type {Map<number, number>} */
    const seqByPage = new Map();
    const nextFigureId = (page) => {
      const next = (seqByPage.get(page) || 0) + 1;
      seqByPage.set(page, next);
      return `fig-p${page}-${next}`;
    };

    // 1. OOXML <c:chart> parts evaluated through Fast-Path 0.
    for (const chart of mediaIndex.charts) {
      if (!isSafeZipEntryName(chart.target) || !zip.has(chart.target)) continue;
      const chartXml = await zip.text(chart.target);
      if (!chartXml) continue;
      const meta = parseChartMeta(chartXml);
      const fp0 = detectFastPath0({ kind: 'ooxml-chart', chartXml, axes: meta.axes });
      const page = Number.isInteger(chart.page) && chart.page >= 1 ? chart.page : 1;
      const figureId = nextFigureId(page);
      if (fp0.eligible) {
        candidates.push({
          figureId,
          page,
          sourceFormat: 'docx',
          extractionPath: 'fast-path-0',
          mimeType: null,
          caption: meta.title || chart.caption || '',
          bbox: null,
          contextBefore: chart.contextBefore || '',
          contextAfter: chart.contextAfter || '',
          loadBytes: null,
          nativeVector: true,
          structuralScaffoldHint: null,
          relativePath: chart.target,
          rawType: 'chart',
          width: null,
          height: null,
          fastPath0: fp0,
          status: 'ok',
          errorCode: null,
        });
      } else {
        candidates.push({
          figureId,
          page,
          sourceFormat: 'docx',
          extractionPath: 'webview-raster',
          mimeType: null,
          caption: meta.title || chart.caption || '',
          bbox: null,
          contextBefore: chart.contextBefore || '',
          contextAfter: chart.contextAfter || '',
          loadBytes: null,
          nativeVector: false,
          structuralScaffoldHint: fp0.structuralScaffoldHint,
          relativePath: chart.target,
          rawType: 'chart',
          width: null,
          height: null,
          fastPath0: null,
          status: 'ok',
          errorCode: null,
        });
      }
    }

    // 2. Lazy word/media/* candidates (zero eager decompression).
    for (const entry of mediaIndex.media) {
      if (!zip.has(entry.target)) continue;
      const mimeType = entry.mimeType && RASTER_MIME_SET.has(/** @type {FigureMimeType} */ (entry.mimeType))
        ? /** @type {FigureMimeType} */ (entry.mimeType)
        : null;
      const refs = entry.references.length > 0
        ? entry.references
        : (includeUnreferencedMedia
            ? [{ relId: entry.relIds[0] || '', page: 1, paragraphIndex: -1, caption: '', altText: '', contextBefore: '', contextAfter: '', extent: null }]
            : []);

      for (const ref of refs) {
        const page = Number.isInteger(ref.page) && ref.page >= 1 ? ref.page : 1;
        const figureId = nextFigureId(page);
        candidates.push({
          figureId,
          page,
          sourceFormat: 'docx',
          extractionPath: 'zip-media',
          mimeType,
          caption: ref.caption || ref.altText || '',
          bbox: null,
          contextBefore: ref.contextBefore || '',
          contextAfter: ref.contextAfter || '',
          loadBytes: createLazyDocxMediaLoader({ reopenPath, zip, target: entry.target, limits, maxImageBytes }),
          nativeVector: false,
          structuralScaffoldHint: null,
          relativePath: entry.target,
          rawType: 'image',
          width: null,
          height: null,
          fastPath0: null,
          status: 'ok',
          errorCode: null,
        });
      }
    }

    return {
      sourceFormat: /** @type {'docx'} */ ('docx'),
      hasImages: mediaIndex.hasImages,
      mediaIndex,
      candidates,
    };
  } finally {
    if (shouldClose && typeof zip.close === 'function') await zip.close();
  }
}
