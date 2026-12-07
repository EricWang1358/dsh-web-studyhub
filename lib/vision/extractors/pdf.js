// @ts-check
/* Pure JS/Node PDF XObject probe and PageRasterPort orchestrator (PR 1.1).
   Zero native C++ deps, zero ui/ or browser DOM imports.
   Never fabricates raster output: when neither converter crops nor a usable
   PageRasterPort (nor direct JPEG XObjects) exist, honestly returns
   status: 'unrenderable' + errorCode: 'UNRENDERABLE_HEADLESS'. */

import { VISION_ERROR_CODES, PAGE_RASTER_PORT_METHODS, assertPort, createPageRasterPort, createVisionError } from '../ports.js';
import { scanImageHeader } from '../header-scan.js';
import { VISION_FIGURE_MIME_TYPES } from '../schema.js';
import { TUNED_VISION_DEFAULTS } from '../tuned-defaults.js';

const DEFAULT_MAX_PROBE_BYTES = 32 * 1024 * 1024;
const DEFAULT_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const DEFAULT_LOW_TEXT_THRESHOLD = 80;
const FS_PROMISES_SPECIFIER = 'node:fs/promises';
const latin1Decoder = new TextDecoder('latin1');
const RASTER_MIME_SET = new Set(VISION_FIGURE_MIME_TYPES);
/** @type {import('../ports.js').VisionErrorCode} */
const UNRENDERABLE_HEADLESS = /** @type {import('../ports.js').VisionErrorCode} */ (
  VISION_ERROR_CODES.find((code) => code === 'UNRENDERABLE_HEADLESS') || 'UNRENDERABLE_HEADLESS'
);

/**
 * @typedef {'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'} FigureMimeType
 * @typedef {import('../ports.js').VisionErrorCode} VisionErrorCode
 * @typedef {import('../ports.js').PageRasterPort} PageRasterPort
 * @typedef {import('../ports.js').RasterRenderRequest} RasterRenderRequest
 * @typedef {import('../ports.js').RasterRenderResult} RasterRenderResult
 * @typedef {{
 *   figureId: string, page: number, sourceFormat: 'pdf',
 *   extractionPath: 'converter-crop' | 'zip-media' | 'webview-raster' | 'pdf-xobject' | 'fast-path-0',
 *   mimeType: FigureMimeType | null, caption: string, bbox: { x: number, y: number, w: number, h: number } | null,
 *   contextBefore: string, contextAfter: string, loadBytes: (() => Promise<Uint8Array | null>) | null,
 *   nativeVector: boolean, structuralScaffoldHint: Record<string, unknown> | null,
 *   relativePath?: string | null, rawType?: string, width?: number | null, height?: number | null,
 *   fastPath0?: Record<string, unknown> | null, status?: 'ok' | 'unrenderable' | 'failed',
 *   errorCode?: VisionErrorCode | null,
 * }} CandidateFigure
 * @typedef {{
 *   objectId: string, page: number | null, width: number | null, height: number | null,
 *   filter: string | null, colorSpace: string | null, bitsPerComponent: number | null,
 *   directExtractable: boolean, streamStart: number | null, streamEnd: number | null,
 * }} PdfXObjectInfo
 * @typedef {{ page: number, xobjectCount: number, directJpegCount: number, ownChars: number | null, isLikelyScanned: boolean, needsRaster: boolean }} PdfPageProbe
 * @typedef {{ isPdf: boolean, truncated: boolean, totalPages: number, hasXObjects: boolean, xobjects: PdfXObjectInfo[], pages: PdfPageProbe[] }} PdfProbeResult
 */

/** @param {Uint8Array} bytes @returns {FigureMimeType | null} */
function verifyRasterBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return null;
  const scan = scanImageHeader(bytes);
  if (!scan.mimeType || !RASTER_MIME_SET.has(/** @type {FigureMimeType} */ (scan.mimeType))) return null;
  if (scan.mimeType === 'image/jpeg' && (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)) return null;
  return /** @type {FigureMimeType} */ (scan.mimeType);
}

/** @param {Partial<CandidateFigure> & Pick<CandidateFigure, 'figureId' | 'page' | 'extractionPath'>} fields @returns {CandidateFigure} */
function makePdfCandidate(fields) {
  return {
    sourceFormat: 'pdf', mimeType: null, caption: '', bbox: null, contextBefore: '', contextAfter: '',
    loadBytes: null, nativeVector: false, structuralScaffoldHint: null, relativePath: null,
    rawType: 'page-raster', width: null, height: null, fastPath0: null, status: 'ok', errorCode: null,
    ...fields,
  };
}

/** @param {Array<string | { page?: number, text?: string }> | undefined} pageTexts @returns {Map<number, string>} */
function normalizePageTexts(pageTexts) {
  /** @type {Map<number, string>} */
  const map = new Map();
  if (!Array.isArray(pageTexts)) return map;
  for (let i = 0; i < pageTexts.length; i += 1) {
    const item = pageTexts[i];
    if (typeof item === 'string') map.set(i + 1, item);
    else if (item && typeof item === 'object') {
      const page = Number.isInteger(item.page) && /** @type {number} */ (item.page) >= 1 ? /** @type {number} */ (item.page) : i + 1;
      map.set(page, typeof item.text === 'string' ? item.text : '');
    }
  }
  return map;
}

/** @param {string} dict @param {string} name @returns {number | null} */
function readPdfInt(dict, name) {
  const m = new RegExp(`/${name}\\s+(\\d+)\\b`).exec(dict);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** @param {string} dict @returns {string | null} */
function readPdfFilter(dict) {
  const arr = /\/Filter\s*\[\s*\/([A-Za-z0-9]+)/.exec(dict);
  if (arr) return arr[1];
  const single = /\/Filter\s*\/([A-Za-z0-9]+)/.exec(dict);
  return single ? single[1] : null;
}

/**
 * Pure JS lightweight probe for PDF XObjects (`/Subtype /Image`) and low-text scanned pages.
 * Zero native C++ deps; scans up to `maxProbeBytes` (default 32 MiB).
 * @param {Uint8Array} bytes
 * @param {{ maxProbeBytes?: number, pageTexts?: Array<string | { page?: number, text?: string }>, lowTextThreshold?: number }} [options]
 * @returns {PdfProbeResult}
 */
export function probePdfBytes(bytes, options = {}) {
  const maxProbeBytes = options.maxProbeBytes ?? DEFAULT_MAX_PROBE_BYTES;
  const lowTextThreshold = options.lowTextThreshold ?? DEFAULT_LOW_TEXT_THRESHOLD;
  const textByPage = normalizePageTexts(options.pageTexts);

  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 5) {
    return { isPdf: false, truncated: false, totalPages: 0, hasXObjects: false, xobjects: [], pages: [] };
  }
  const truncated = bytes.byteLength > maxProbeBytes;
  const slice = truncated ? bytes.subarray(0, maxProbeBytes) : bytes;
  const raw = latin1Decoder.decode(slice);
  const headerIdx = raw.indexOf('%PDF-');
  if (headerIdx < 0 || headerIdx > 1024) {
    return { isPdf: false, truncated, totalPages: 0, hasXObjects: false, xobjects: [], pages: [] };
  }

  /** @type {Map<string, { body: string, bodyStart: number }>} */
  const objects = new Map();
  /** @type {Array<{ objectId: string, body: string }>} */
  const pageObjects = [];
  /** @type {Map<string, PdfXObjectInfo>} */
  const xobjectById = new Map();
  let declaredPagesCount = 0;

  const objRe = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = objRe.exec(raw)) !== null) {
    const objectId = `${m[1]} ${m[2]}`;
    const bodyStart = m.index + m[0].length;
    const endIdx = raw.indexOf('endobj', bodyStart);
    if (endIdx < 0) break;
    const body = raw.slice(bodyStart, endIdx);
    objects.set(objectId, { body, bodyStart });

    if (/\/Type\s*\/Pages\b/.test(body)) {
      const count = readPdfInt(body, 'Count');
      if (count !== null && count > declaredPagesCount) declaredPagesCount = count;
    } else if (/\/Type\s*\/Page\b(?!s)/.test(body)) {
      pageObjects.push({ objectId, body });
    }

    if (/\/Subtype\s*\/Image\b/.test(body)) {
      const streamRel = body.indexOf('stream');
      const dict = streamRel >= 0 ? body.slice(0, streamRel) : body;
      const filter = readPdfFilter(dict);
      const colorSpaceMatch = /\/ColorSpace\s*\/([A-Za-z0-9]+)/.exec(dict);
      let streamStart = null;
      let streamEnd = null;
      if (streamRel >= 0) {
        let sPos = streamRel + 6;
        if (body[sPos] === '\r' && body[sPos + 1] === '\n') sPos += 2;
        else if (body[sPos] === '\n' || body[sPos] === '\r') sPos += 1;
        const endStreamRel = body.lastIndexOf('endstream');
        if (endStreamRel > sPos) {
          let ePos = endStreamRel;
          while (ePos > sPos && (body[ePos - 1] === '\n' || body[ePos - 1] === '\r')) ePos -= 1;
          streamStart = bodyStart + sPos;
          streamEnd = bodyStart + ePos;
        }
      }
      xobjectById.set(objectId, {
        objectId, page: null, width: readPdfInt(dict, 'Width'), height: readPdfInt(dict, 'Height'),
        filter, colorSpace: colorSpaceMatch ? colorSpaceMatch[1] : null, bitsPerComponent: readPdfInt(dict, 'BitsPerComponent'),
        directExtractable: filter === 'DCTDecode' && streamStart !== null && streamEnd !== null && streamEnd > streamStart,
        streamStart, streamEnd,
      });
    }
    objRe.lastIndex = endIdx + 6;
  }

  /** @type {Map<number, PdfXObjectInfo[]>} */
  const xobjectsByPage = new Map();
  /** @type {Map<number, boolean>} */
  const pageHasTextOps = new Map();
  for (let i = 0; i < pageObjects.length; i += 1) {
    const pageNum = i + 1;
    const pageBody = pageObjects[i].body;
    const sources = [pageBody];
    const resRef = /\/Resources\s+(\d+)\s+(\d+)\s+R\b/.exec(pageBody);
    if (resRef) {
      const resObj = objects.get(`${resRef[1]} ${resRef[2]}`);
      if (resObj) sources.push(resObj.body);
    }
    const xobjRef = /\/XObject\s+(\d+)\s+(\d+)\s+R\b/.exec(sources.join('\n'));
    if (xobjRef) {
      const xObj = objects.get(`${xobjRef[1]} ${xobjRef[2]}`);
      if (xObj) sources.push(xObj.body);
    }
    /** @type {PdfXObjectInfo[]} */
    const found = [];
    for (const ref of sources.join('\n').matchAll(/(\d+)\s+(\d+)\s+R\b/g)) {
      const xo = xobjectById.get(`${ref[1]} ${ref[2]}`);
      if (xo && !found.includes(xo)) {
        if (xo.page === null) xo.page = pageNum;
        found.push(xo);
      }
    }
    xobjectsByPage.set(pageNum, found);
    const contentRef = /\/Contents\s+(\d+)\s+(\d+)\s+R\b/.exec(pageBody);
    if (contentRef) {
      const cObj = objects.get(`${contentRef[1]} ${contentRef[2]}`);
      pageHasTextOps.set(pageNum, Boolean(cObj && /\b(?:Tj|TJ)\b/.test(cObj.body)));
    }
  }

  const totalPages = Math.max(pageObjects.length, declaredPagesCount, textByPage.size);
  for (const xo of xobjectById.values()) {
    if (xo.page === null && totalPages >= 1) {
      xo.page = 1;
      const list = xobjectsByPage.get(1) || [];
      if (!list.includes(xo)) { list.push(xo); xobjectsByPage.set(1, list); }
    }
  }

  /** @type {PdfPageProbe[]} */
  const pages = [];
  for (let p = 1; p <= totalPages; p += 1) {
    const xos = xobjectsByPage.get(p) || [];
    const directJpegCount = xos.filter((xo) => xo.directExtractable).length;
    const ownChars = textByPage.has(p)
      ? String(textByPage.get(p) || '').replace(/\s+/g, '').length
      : (pageHasTextOps.get(p) === false ? 0 : null);
    const isLikelyScanned = (ownChars !== null && ownChars < lowTextThreshold) && (xos.length > 0 || pageHasTextOps.get(p) === false);
    const needsRaster = isLikelyScanned || xos.some((xo) => !xo.directExtractable) || xos.length === 0;
    pages.push({ page: p, xobjectCount: xos.length, directJpegCount, ownChars, isLikelyScanned, needsRaster });
  }

  const xobjects = [...xobjectById.values()];
  return { isPdf: true, truncated, totalPages, hasXObjects: xobjects.length > 0, xobjects, pages };
}

/**
 * Bounded file-based PDF probe reading at most `maxProbeBytes`.
 * @param {string} filePath
 * @param {{ maxProbeBytes?: number, pageTexts?: Array<string | { page?: number, text?: string }>, lowTextThreshold?: number }} [options]
 * @returns {Promise<{ bytes: Uint8Array, probe: PdfProbeResult }>}
 */
export async function probePdfFile(filePath, options = {}) {
  const maxProbeBytes = options.maxProbeBytes ?? DEFAULT_MAX_PROBE_BYTES;
  const { open } = await import(FS_PROMISES_SPECIFIER);
  const handle = await open(filePath, 'r');
  try {
    const info = await handle.stat();
    const toRead = Math.min(info.size, maxProbeBytes);
    const buf = new Uint8Array(toRead);
    let filled = 0;
    while (filled < toRead) {
      const { bytesRead } = await handle.read(buf, filled, toRead - filled, filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    const bytes = filled === toRead ? buf : buf.subarray(0, filled);
    return { bytes, probe: probePdfBytes(bytes, options) };
  } finally {
    await handle.close();
  }
}

/**
 * Validate a host-injected `PageRasterPort` using `assertPort` + `createPageRasterPort`
 * and inspect whether it can actually rasterize PDF pages.
 * @param {PageRasterPort | null | undefined} port
 * @returns {{ port: Readonly<PageRasterPort> | null, usable: boolean, backend: 'browser-canvas' | 'cli' | 'headless-xobject' | 'none', canRenderRegion: boolean }}
 */
export function inspectPageRasterPort(port) {
  if (port == null) return { port: null, usable: false, backend: 'none', canRenderRegion: false };
  assertPort(port, 'PageRasterPort', PAGE_RASTER_PORT_METHODS);
  const facade = createPageRasterPort(port);
  const caps = facade.capabilities();
  const backend = caps?.backend ?? 'none';
  const usable = Boolean(caps && caps.canRenderPdf === true && backend !== 'none');
  const canRenderRegion = Boolean(usable && caps.canRenderRegion === true && typeof facade.renderRegion === 'function');
  return { port: facade, usable, backend: usable ? backend : 'none', canRenderRegion };
}

/**
 * Rasterize a single PDF page (or region) via a validated `PageRasterPort`.
 * Honestly returns `UNRENDERABLE_HEADLESS` when raster capability is absent or returns null,
 * and `IMAGE_PAYLOAD_REJECTED` when `undecoded > 0` or raster magic/size validation fails.
 * @param {PageRasterPort | null | undefined} port
 * @param {RasterRenderRequest} request
 * @param {{ maxImageBytes?: number }} [options]
 * @returns {Promise<
 *   | { status: 'ok', errorCode: null, result: RasterRenderResult & { mimeType: FigureMimeType } }
 *   | { status: 'unrenderable', errorCode: VisionErrorCode, result: null }
 *   | { status: 'failed', errorCode: VisionErrorCode, result: null, reason: string }
 * >}
 */
export async function rasterizePdfPage(port, request, options = {}) {
  const maxImageBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const inspected = inspectPageRasterPort(port);
  if (!inspected.usable || !inspected.port) return { status: 'unrenderable', errorCode: UNRENDERABLE_HEADLESS, result: null };
  const useRegion = Boolean(request.regionBbox && inspected.canRenderRegion && typeof inspected.port.renderRegion === 'function');
  const rendered = useRegion ? await inspected.port.renderRegion?.(request) : await inspected.port.renderPage(request);
  if (!rendered || !(rendered.bytes instanceof Uint8Array) || rendered.bytes.byteLength === 0) {
    return { status: 'unrenderable', errorCode: UNRENDERABLE_HEADLESS, result: null };
  }
  if (typeof rendered.undecoded === 'number' && rendered.undecoded > 0) {
    return { status: 'failed', errorCode: 'IMAGE_PAYLOAD_REJECTED', result: null, reason: `PDF page ${request.page} had ${rendered.undecoded} undecoded image(s)` };
  }
  if (rendered.bytes.byteLength > maxImageBytes) {
    return { status: 'failed', errorCode: 'IMAGE_PAYLOAD_REJECTED', result: null, reason: `Rasterized page exceeds maxImageBytes (${rendered.bytes.byteLength} > ${maxImageBytes})` };
  }
  const verifiedMime = verifyRasterBytes(rendered.bytes);
  if (!verifiedMime) {
    return { status: 'failed', errorCode: 'IMAGE_PAYLOAD_REJECTED', result: null, reason: `Rasterized page ${request.page} did not produce valid raster image bytes` };
  }
  const scan = scanImageHeader(rendered.bytes);
  return {
    status: 'ok',
    errorCode: null,
    result: { ...rendered, mimeType: verifiedMime, width: rendered.width || scan.width || 0, height: rendered.height || scan.height || 0 },
  };
}

/**
 * Orchestrate PDF figure extraction across converter crops, host-injected `PageRasterPort`,
 * and pure-JS direct JPEG XObject probing. Never fabricates success when headless & unrenderable.
 * @param {string | Uint8Array | {
 *   filePath?: string, bytes?: Uint8Array, totalPages?: number,
 *   pageTexts?: Array<string | { page?: number, text?: string }>, converterCrops?: CandidateFigure[],
 * }} source
 * @param {{
 *   pageRasterPort?: PageRasterPort | null, pages?: number[], converterCrops?: CandidateFigure[],
 *   pageTexts?: Array<string | { page?: number, text?: string }>, totalPages?: number,
 *   maxEdge?: number, format?: 'image/jpeg' | 'image/png' | 'image/webp', quality?: number,
 *   lowTextThreshold?: number, maxImageBytes?: number, maxProbeBytes?: number,
 *   extractDirectJpegXObjects?: boolean, eagerRaster?: boolean,
 * }} [options]
 */
export async function extractPdfFigures(source, options = {}) {
  const maxEdge = options.maxEdge ?? TUNED_VISION_DEFAULTS.resolutionEdge;
  const format = options.format ?? 'image/png';
  const quality = options.quality;
  const maxImageBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const extractDirectJpegXObjects = options.extractDirectJpegXObjects !== false;
  const eagerRaster = options.eagerRaster === true;

  const rasterInfo = inspectPageRasterPort(options.pageRasterPort);
  const srcObj = source && typeof source === 'object' && !(source instanceof Uint8Array) ? source : null;
  const pageTexts = options.pageTexts ?? srcObj?.pageTexts;
  const textByPage = normalizePageTexts(pageTexts);
  const converterCrops = Array.isArray(options.converterCrops)
    ? options.converterCrops
    : (Array.isArray(srcObj?.converterCrops) ? srcObj.converterCrops : []);

  /** @type {Uint8Array | null} */
  let pdfBytes = null;
  /** @type {string | null} */
  let pdfFilePath = null;
  /** @type {PdfProbeResult | null} */
  let probe = null;
  const probeOpts = { maxProbeBytes: options.maxProbeBytes, pageTexts, lowTextThreshold: options.lowTextThreshold };
  if (typeof source === 'string') { pdfFilePath = source; ({ bytes: pdfBytes, probe } = await probePdfFile(source, probeOpts)); }
  else if (source instanceof Uint8Array) { pdfBytes = source; probe = probePdfBytes(source, probeOpts); }
  else if (srcObj?.filePath) { pdfFilePath = srcObj.filePath; ({ bytes: pdfBytes, probe } = await probePdfFile(srcObj.filePath, probeOpts)); }
  else if (srcObj?.bytes instanceof Uint8Array) { pdfBytes = srcObj.bytes; probe = probePdfBytes(srcObj.bytes, probeOpts); }

  const maxCropPage = converterCrops.reduce((mx, c) => (Number.isInteger(c.page) && c.page > mx ? c.page : mx), 0);
  const totalPages = Math.max(Number(options.totalPages ?? srcObj?.totalPages ?? 0) || 0, probe?.totalPages ?? 0, textByPage.size, maxCropPage);
  const targetPages = Array.isArray(options.pages) && options.pages.length > 0
    ? [...new Set(options.pages.filter((p) => Number.isInteger(p) && p >= 1))].sort((a, b) => a - b)
    : Array.from({ length: totalPages }, (_, i) => i + 1);

  /** @type {Map<number, CandidateFigure[]>} */
  const cropsByPage = new Map();
  for (const crop of converterCrops) {
    if (!crop || !Number.isInteger(crop.page) || crop.page < 1) continue;
    const list = cropsByPage.get(crop.page) || [];
    list.push(crop);
    cropsByPage.set(crop.page, list);
  }

  /** @type {CandidateFigure[]} */
  const candidates = [];
  /** @type {Array<{ page: number, status: 'ok' | 'unrenderable' | 'failed', errorCode: VisionErrorCode | null, figureIds: string[] }>} */
  const pageReports = [];
  /** @type {number[]} */
  const unrenderablePages = [];
  let usedConverter = false;
  let usedRaster = false;
  let usedXObject = false;

  for (const page of targetPages) {
    const contextBefore = textByPage.get(page) || '';
    const pageCrops = cropsByPage.get(page) || [];
    if (pageCrops.length > 0) {
      usedConverter = true;
      candidates.push(...pageCrops);
      pageReports.push({ page, status: 'ok', errorCode: null, figureIds: pageCrops.map((c) => c.figureId) });
      continue;
    }

    if (rasterInfo.usable && rasterInfo.port) {
      const figureId = `fig-p${page}-raster-1`;
      /** @type {RasterRenderRequest} */
      const req = { page, maxEdge, format, ...(quality !== undefined ? { quality } : {}) };
      if (eagerRaster) {
        const outcome = await rasterizePdfPage(rasterInfo.port, req, { maxImageBytes });
        if (outcome.status !== 'ok') {
          if (outcome.status === 'unrenderable') unrenderablePages.push(page);
          pageReports.push({ page, status: outcome.status, errorCode: outcome.errorCode, figureIds: [] });
          continue;
        }
        usedRaster = true;
        const cachedBytes = outcome.result.bytes;
        candidates.push(makePdfCandidate({
          figureId, page, extractionPath: 'webview-raster', mimeType: outcome.result.mimeType,
          contextBefore, width: outcome.result.width || null, height: outcome.result.height || null,
          loadBytes: async () => cachedBytes,
        }));
      } else {
        usedRaster = true;
        const boundPort = rasterInfo.port;
        candidates.push(makePdfCandidate({
          figureId, page, extractionPath: 'webview-raster', mimeType: format, contextBefore,
          loadBytes: async () => {
            const outcome = await rasterizePdfPage(boundPort, req, { maxImageBytes });
            if (outcome.status === 'ok') return outcome.result.bytes;
            if (outcome.status === 'unrenderable') return null;
            throw createVisionError(outcome.errorCode, outcome.reason);
          },
        }));
      }
      pageReports.push({ page, status: 'ok', errorCode: null, figureIds: [figureId] });
      continue;
    }

    const directJpegs = extractDirectJpegXObjects && probe && (pdfBytes || pdfFilePath)
      ? probe.xobjects.filter((xo) => xo.page === page && xo.directExtractable && xo.streamStart !== null && xo.streamEnd !== null)
      : [];
    if (directJpegs.length > 0 && (pdfBytes || pdfFilePath)) {
      usedXObject = true;
      const filePathRef = pdfFilePath;
      /** @type {string[]} */
      const ids = [];
      directJpegs.forEach((xo, idx) => {
        const figureId = `fig-p${page}-xobj-${idx + 1}`;
        ids.push(figureId);
        const start = /** @type {number} */ (xo.streamStart);
        const end = /** @type {number} */ (xo.streamEnd);
        const spanLen = Math.max(0, end - start);
        const xoCopy = !filePathRef && pdfBytes && spanLen <= maxImageBytes ? new Uint8Array(pdfBytes.subarray(start, end)) : null;
        candidates.push(makePdfCandidate({
          figureId, page, extractionPath: 'pdf-xobject', mimeType: 'image/jpeg', contextBefore,
          rawType: 'pdf-xobject', width: xo.width, height: xo.height,
          loadBytes: async () => {
            if (spanLen === 0) return null;
            if (spanLen > maxImageBytes) {
              throw createVisionError('IMAGE_PAYLOAD_REJECTED', `PDF XObject exceeds maxImageBytes (${spanLen} > ${maxImageBytes})`);
            }
            let slice = xoCopy;
            if (!slice && filePathRef) {
              const { open } = await import(FS_PROMISES_SPECIFIER);
              const handle = await open(filePathRef, 'r');
              try {
                const buf = new Uint8Array(spanLen);
                let filled = 0;
                while (filled < spanLen) {
                  const { bytesRead } = await handle.read(buf, filled, spanLen - filled, start + filled);
                  if (bytesRead === 0) break;
                  filled += bytesRead;
                }
                slice = filled === spanLen ? buf : buf.subarray(0, filled);
              } finally {
                await handle.close();
              }
            }
            if (!slice || slice.byteLength === 0) return null;
            if (!verifyRasterBytes(slice)) {
              throw createVisionError('IMAGE_PAYLOAD_REJECTED', `PDF XObject ${xo.objectId} is not a valid JPEG stream`);
            }
            return slice;
          },
        }));
      });
      pageReports.push({ page, status: 'ok', errorCode: null, figureIds: ids });
      continue;
    }

    unrenderablePages.push(page);
    pageReports.push({ page, status: 'unrenderable', errorCode: UNRENDERABLE_HEADLESS, figureIds: [] });
  }
  pdfBytes = null;

  /** @type {'browser-canvas' | 'cli' | 'headless-xobject' | 'converter-crop' | 'none'} */
  const backend = usedRaster ? rasterInfo.backend : (usedConverter ? 'converter-crop' : (usedXObject ? 'headless-xobject' : 'none'));
  /** @type {'ok' | 'partial' | 'unrenderable' | 'failed'} */
  const status = candidates.length === 0 ? 'unrenderable' : (unrenderablePages.length > 0 ? 'partial' : 'ok');
  const errorCode = status === 'ok' ? null : UNRENDERABLE_HEADLESS;

  return { sourceFormat: /** @type {'pdf'} */ ('pdf'), status, errorCode, backend, totalPages, probe, candidates, pages: pageReports, unrenderablePages };
}
