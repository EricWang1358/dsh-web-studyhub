// @ts-check
/* Streaming OOXML PowerPoint (.pptx) candidate figure extractor (PR 1.1).
   Reuses openZipStream (zero full-archive load for >40 MiB decks), detectFastPath0,
   scanImageHeader, and unified CandidateFigure contract. Zero ui/ or DOM imports. */

import { openZipStream, ZIP_STREAM_LIMITS, isSafeZipEntryName } from './zip-stream.js';
import { detectFastPath0 } from '../fast-path0.js';
import { createVisionError } from '../ports.js';
import { scanImageHeader } from '../header-scan.js';
import { VISION_FIGURE_MIME_TYPES, validateNormalizedBbox } from '../schema.js';
import { CAPTION_PREFIX_RE } from '../filter-stage1.js';
import { OfficeFileError, readZip } from '../../office/zip.js';
import { parseXml, elements, element, attr, canonicalTag, isRelationshipType, textContent } from '../../office/xml.js';
import { loneBackgrounds } from '../../contexts/materials/unread-visuals.js';

const DEFAULT_SLIDE_CX = 9144000;
const DEFAULT_SLIDE_CY = 6858000;
const DEFAULT_MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const RASTER_MIME_SET = new Set(VISION_FIGURE_MIME_TYPES);
const MIME_BY_EXT = Object.freeze({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' });
const UNSAFE_SCHEME_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\\\)/i;
const ARROW_OR_LINE_PRST_RE = /arrow|connector|^line(?:inv)?$/i;
const TITLE_PLACEHOLDERS = new Set(['title', 'ctrTitle', 'subTitle']);
const CHROME_PLACEHOLDERS = new Set(['sldNum', 'dt', 'ftr', 'hdr']);

/**
 * @typedef {'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'} FigureMimeType
 * @typedef {{ x: number, y: number, w: number, h: number }} NormalizedBbox
 * @typedef {{
 *   figureId: string, page: number, sourceFormat: 'pptx',
 *   extractionPath: 'converter-crop' | 'zip-media' | 'webview-raster' | 'pdf-xobject' | 'fast-path-0',
 *   mimeType: FigureMimeType | null, caption: string, bbox: NormalizedBbox | null,
 *   contextBefore: string, contextAfter: string, loadBytes: (() => Promise<Uint8Array | null>) | null,
 *   nativeVector: boolean, structuralScaffoldHint: Record<string, unknown> | null,
 *   relativePath?: string | null, rawType?: string, width?: number | null, height?: number | null,
 *   fastPath0?: Record<string, unknown> | null, status?: 'ok' | 'unrenderable' | 'failed',
 *   errorCode?: import('../ports.js').VisionErrorCode | null,
 * }} CandidateFigure
 * @typedef {{
 *   names: () => string[], has: (name: string) => boolean,
 *   read: (name: string, opts?: { maxBytes?: number }) => Promise<Uint8Array | null> | Uint8Array | null,
 *   text: (name: string) => Promise<string | null> | string | null,
 *   close?: () => Promise<void> | void,
 * }} ZipLike
 * @typedef {{ read: Function, stat?: Function, close?: Function }} FileHandleLike
 */

/** @param {string} name @returns {FigureMimeType | null} */
function mimeFromPath(name) {
  const dot = String(name).lastIndexOf('.');
  if (dot < 0) return null;
  const ext = String(name).slice(dot).toLowerCase();
  return Object.hasOwn(MIME_BY_EXT, ext) ? /** @type {FigureMimeType} */ (MIME_BY_EXT[ext]) : null;
}

/** @param {string} directory @param {string} target @returns {string | null} */
function resolveSafeOoxmlTarget(directory, target) {
  if (typeof target !== 'string') return null;
  const trimmed = target.trim();
  if (!trimmed || trimmed.includes('\0') || UNSAFE_SCHEME_RE.test(trimmed) || /^[A-Za-z]:/.test(trimmed)) return null;
  const normalized = trimmed.replace(/\\/g, '/');
  const parts = normalized.startsWith('/') ? [] : directory.replace(/\\/g, '/').split('/').filter(Boolean);
  for (const seg of normalized.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  const resolved = parts.join('/');
  return resolved && isSafeZipEntryName(resolved) ? resolved : null;
}

/** @param {Uint8Array} bytes @returns {FigureMimeType | null} */
function verifyRasterBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 4) return null;
  const scan = scanImageHeader(bytes);
  if (!scan.mimeType || !RASTER_MIME_SET.has(/** @type {FigureMimeType} */ (scan.mimeType))) return null;
  if (scan.mimeType === 'image/jpeg' && (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff)) return null;
  return /** @type {FigureMimeType} */ (scan.mimeType);
}

/** @param {Partial<CandidateFigure> & Pick<CandidateFigure, 'figureId' | 'page' | 'extractionPath'>} fields @returns {CandidateFigure} */
function makePptxCandidate(fields) {
  return {
    sourceFormat: 'pptx', mimeType: null, caption: '', bbox: null, contextBefore: '', contextAfter: '',
    loadBytes: null, nativeVector: false, structuralScaffoldHint: null, relativePath: null,
    rawType: 'image', width: null, height: null, fastPath0: null, status: 'ok', errorCode: null,
    ...fields,
  };
}

/** @param {Uint8Array} bytes @param {Partial<typeof ZIP_STREAM_LIMITS>} limits @returns {ZipLike} */
function openMemoryZip(bytes, limits) {
  const zip = readZip(bytes, limits);
  for (const name of zip.names()) {
    if (!isSafeZipEntryName(name)) {
      throw new OfficeFileError('corrupt', `Office file is damaged or not a valid ZIP package (unsafe entry path: ${name})`);
    }
  }
  return { names: () => zip.names(), has: (n) => zip.has(n), read: async (n) => zip.read(n), text: async (n) => zip.text(n) };
}

/**
 * Open a PPTX source without eagerly reading `ppt/media/*`.
 * @param {string | Uint8Array | { handle: FileHandleLike, ownHandle?: boolean } | ZipLike} source
 * @param {Partial<typeof ZIP_STREAM_LIMITS>} limits
 * @returns {Promise<{ zip: ZipLike, shouldClose: boolean, reopenPath: string | null }>}
 */
async function openPptxSource(source, limits) {
  if (typeof source === 'string') return { zip: await openZipStream(source, limits), shouldClose: true, reopenPath: source };
  if (source instanceof Uint8Array) return { zip: openMemoryZip(source, limits), shouldClose: false, reopenPath: null };
  if (source && typeof source === 'object' && 'handle' in source && source.handle && typeof source.handle.read === 'function') {
    return { zip: await openZipStream(/** @type {any} */ ({ handle: source.handle, ownHandle: false }), limits), shouldClose: false, reopenPath: null };
  }
  if (source && typeof source === 'object' && 'names' in source && typeof source.names === 'function' && typeof source.read === 'function' && typeof source.text === 'function') {
    return { zip: /** @type {ZipLike} */ (source), shouldClose: false, reopenPath: null };
  }
  throw new TypeError('extractPptxFigures requires a file path, Uint8Array, { handle }, or openZipStream reader');
}

/**
 * @param {ZipLike} zip
 * @param {string} part
 * @returns {Promise<Map<string, { type: string, target: string | null, external: boolean, rawTarget: string }>>}
 */
async function readRelationships(zip, part) {
  const slash = part.lastIndexOf('/');
  const dir = slash >= 0 ? part.slice(0, slash + 1) : '';
  const relsPath = `${dir}_rels/${slash >= 0 ? part.slice(slash + 1) : part}.rels`;
  const map = new Map();
  if (!zip.has(relsPath)) return map;
  const xml = await zip.text(relsPath);
  if (!xml) return map;
  for (const rel of elements(parseXml(xml), 'Relationship')) {
    const id = attr(rel, 'Id');
    if (!id) continue;
    const rawTarget = String(attr(rel, 'Target') || '');
    const external = String(attr(rel, 'TargetMode') || '').toLowerCase() === 'external';
    map.set(id, { type: String(attr(rel, 'Type') || ''), target: external ? null : resolveSafeOoxmlTarget(dir, rawTarget), external, rawTarget });
  }
  return map;
}

/** @param {any} node @param {(el: any) => void} visit */
function walkXml(node, visit) {
  if (!node || typeof node === 'string') return;
  visit(node);
  for (const child of elements(node)) walkXml(child, visit);
}

/** @param {any} txBody @returns {string} */
function readShapeText(txBody) {
  if (!txBody) return '';
  /** @type {string[]} */
  const paras = [];
  for (const p of elements(txBody, 'a:p')) {
    let line = '';
    for (const child of elements(p)) {
      const tag = canonicalTag(child);
      if (tag === 'a:r' || tag === 'a:fld') line += textContent(element(child, 'a:t'));
      else if (tag === 'a:br') line += '\n';
    }
    const clean = line.replace(/\s+/g, ' ').trim();
    if (clean) paras.push(clean);
  }
  return paras.join(' ').trim();
}

/** @param {any} node @param {number} slideCx @param {number} slideCy @returns {NormalizedBbox | null} */
function normalizedBboxOf(node, slideCx, slideCy) {
  const spPr = element(node, 'p:spPr') || element(node, 'p:grpSpPr');
  const xfrm = element(spPr, 'a:xfrm') || element(node, 'p:xfrm') || element(node, 'a:xfrm');
  const off = element(xfrm, 'a:off');
  const ext = element(xfrm, 'a:ext');
  const cx = Number(attr(ext, 'cx'));
  const cy = Number(attr(ext, 'cy'));
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || cx <= 0 || cy <= 0) return null;
  const clamp01 = (v) => Math.min(1, Math.max(0, v));
  const x = clamp01((Number(attr(off, 'x')) || 0) / slideCx);
  const y = clamp01((Number(attr(off, 'y')) || 0) / slideCy);
  const box = { x, y, w: clamp01(Math.min(cx / slideCx, 1 - x)), h: clamp01(Math.min(cy / slideCy, 1 - y)) };
  return validateNormalizedBbox(box, { minArea: 0, maxArea: 1.002 }) ? box : null;
}

/** @param {any} shape @returns {string | null} */
function placeholderType(shape) {
  const ph = element(element(element(shape, 'p:nvSpPr'), 'p:nvPr'), 'p:ph');
  return ph ? (attr(ph, 'type') ?? (attr(ph, 'idx') !== undefined ? 'body' : 'obj')) : null;
}

/** @param {any} spPr @returns {boolean} */
function hasArrowLineEnd(spPr) {
  const ln = element(spPr, 'a:ln');
  if (!ln) return false;
  const head = String(attr(element(ln, 'a:headEnd'), 'type') || 'none').toLowerCase();
  const tail = String(attr(element(ln, 'a:tailEnd'), 'type') || 'none').toLowerCase();
  return (head !== 'none' && head !== '') || (tail !== 'none' && tail !== '');
}

/** @param {any} node @returns {string[]} */
function collectBlipIds(node) {
  /** @type {string[]} */
  const ids = [];
  walkXml(node, (el) => {
    const tag = canonicalTag(el);
    if (tag === 'a:blip') {
      const id = attr(el, 'r:embed') ?? attr(el, 'r:link');
      if (id) ids.push(id);
    } else if (el.local === 'imagedata') {
      const id = attr(el, 'r:id') ?? attr(el, 'o:relid');
      if (id) ids.push(id);
    }
  });
  return ids;
}

/** @param {string} chartXml @returns {{ title: string, axes: { xLabel?: string, yLabel?: string } }} */
function parseChartMeta(chartXml) {
  const grabText = (block) => (block ? [...block.matchAll(/<a:t>([^<]+)<\/a:t>/gi)].map((m) => m[1].trim()).filter(Boolean).join(' ') : '');
  const titleMatch = /<c:title\b[^>]*>([\s\S]*?)<\/c:title>/i.exec(chartXml);
  const axTitle = (re) => {
    const ax = re.exec(chartXml);
    const t = ax ? /<c:title\b[^>]*>([\s\S]*?)<\/c:title>/i.exec(ax[1]) : null;
    const text = grabText(t?.[1]);
    return text || undefined;
  };
  const xLabel = axTitle(/<c:catAx\b[^>]*>([\s\S]*?)<\/c:catAx>/i);
  const yLabel = axTitle(/<c:valAx\b[^>]*>([\s\S]*?)<\/c:valAx>/i);
  return { title: grabText(titleMatch?.[1]), axes: { ...(xLabel ? { xLabel } : {}), ...(yLabel ? { yLabel } : {}) } };
}

/**
 * Pure slide XML analyzer extracting shapes, `p:cxnSp` connectors, unconnected arrows,
 * embedded raster references, and `<c:chart>` references for Fast-Path 0 evaluation.
 * @param {string} slideXml
 * @param {Map<string, { type: string, target: string | null, external: boolean, rawTarget: string }>} slideRels
 * @param {{ slideCx?: number, slideCy?: number }} [meta]
 */
export function analyzePptxSlideXml(slideXml, slideRels, meta = {}) {
  const slideCx = meta.slideCx && meta.slideCx > 0 ? meta.slideCx : DEFAULT_SLIDE_CX;
  const slideCy = meta.slideCy && meta.slideCy > 0 ? meta.slideCy : DEFAULT_SLIDE_CY;
  const cSld = element(parseXml(slideXml), 'p:cSld');
  const spTree = element(cSld, 'p:spTree');

  /** @type {string[]} */
  const titles = [];
  /** @type {string[]} */
  const textBlocks = [];
  /** @type {Map<string, { id: string, label: string, kind?: string, isTextBox: boolean, isTitle: boolean, isChrome: boolean, isPlaceholder: boolean }>} */
  const shapesById = new Map();
  /** @type {Array<{ fromId: string | null, toId: string | null, guard: string, reversed: boolean }>} */
  const rawConnectors = [];
  /** @type {Array<{ relId: string, bbox: NormalizedBbox | null, altText: string, area: number }>} */
  const rasterRefs = [];
  /** @type {Array<{ relId: string, bbox: NormalizedBbox | null, name: string }>} */
  const chartRefs = [];
  let unconnectedArrowShapes = 0;

  /** @param {any} container */
  const visitTree = (container) => {
    for (const child of elements(container)) {
      const tag = canonicalTag(child);
      if (tag === 'p:sp') {
        const nvSpPr = element(child, 'p:nvSpPr');
        const cNvPr = element(nvSpPr, 'p:cNvPr');
        const spPr = element(child, 'p:spPr');
        const id = String(attr(cNvPr, 'id') || '');
        const name = String(attr(cNvPr, 'name') || '');
        const phType = placeholderType(child);
        const isTitle = phType !== null && TITLE_PLACEHOLDERS.has(phType);
        const isChrome = phType !== null && CHROME_PLACEHOLDERS.has(phType);
        const isTextBox = attr(element(nvSpPr, 'p:cNvSpPr'), 'txBox') === '1';
        const prst = String(attr(element(spPr, 'a:prstGeom'), 'prst') || '');
        const label = readShapeText(element(child, 'p:txBody'));
        if (isTitle && label) titles.push(label);
        else if (!isChrome && label) textBlocks.push(label);

        const blipFill = element(spPr, 'a:blipFill');
        if (blipFill) {
          const bbox = normalizedBboxOf(child, slideCx, slideCy);
          const area = bbox ? bbox.w * bbox.h : 0;
          const altText = String(attr(cNvPr, 'descr') || attr(cNvPr, 'title') || name).trim();
          for (const relId of collectBlipIds(blipFill)) rasterRefs.push({ relId, bbox, altText, area });
        }
        if (ARROW_OR_LINE_PRST_RE.test(prst) || (!label && hasArrowLineEnd(spPr))) {
          unconnectedArrowShapes += 1;
          continue;
        }
        if (id) {
          const kind = /diamond|decision/i.test(prst) ? 'decision' : (/ellipse|oval|terminator/i.test(prst) ? 'state' : undefined);
          shapesById.set(id, { id, label: label || name || id, kind, isTextBox, isTitle, isChrome, isPlaceholder: phType !== null });
        }
      } else if (tag === 'p:cxnSp') {
        const cNvCxn = element(element(child, 'p:nvCxnSpPr'), 'p:cNvCxnSpPr');
        const ln = element(element(child, 'p:spPr'), 'a:ln');
        const head = String(attr(element(ln, 'a:headEnd'), 'type') || 'none').toLowerCase();
        const tail = String(attr(element(ln, 'a:tailEnd'), 'type') || 'none').toLowerCase();
        rawConnectors.push({
          fromId: attr(element(cNvCxn, 'a:stCxn'), 'id') ?? null,
          toId: attr(element(cNvCxn, 'a:endCxn'), 'id') ?? null,
          guard: readShapeText(element(child, 'p:txBody')),
          reversed: head !== 'none' && head !== '' && (tail === 'none' || tail === ''),
        });
      } else if (tag === 'p:pic') {
        const cNvPr = element(element(child, 'p:nvPicPr'), 'p:cNvPr');
        const altText = String(attr(cNvPr, 'descr') || attr(cNvPr, 'title') || attr(cNvPr, 'name') || '').trim();
        const bbox = normalizedBboxOf(child, slideCx, slideCy);
        const area = bbox ? bbox.w * bbox.h : 0;
        for (const relId of collectBlipIds(element(child, 'p:blipFill') || child)) rasterRefs.push({ relId, bbox, altText, area });
      } else if (tag === 'p:graphicFrame') {
        const name = String(attr(element(element(child, 'p:nvGraphicFramePr'), 'p:cNvPr'), 'name') || '').trim();
        const bbox = normalizedBboxOf(child, slideCx, slideCy);
        const data = element(element(child, 'a:graphic'), 'a:graphicData');
        if (data) {
          let foundChart = false;
          walkXml(data, (sub) => {
            if (sub.local === 'chart') {
              const relId = attr(sub, 'r:id');
              if (relId) { foundChart = true; chartRefs.push({ relId, bbox, name }); }
            }
          });
          if (!foundChart) {
            const area = bbox ? bbox.w * bbox.h : 0;
            for (const relId of collectBlipIds(data)) rasterRefs.push({ relId, bbox, altText: name, area });
          }
        }
      } else if (tag === 'p:grpSp') {
        const blipFill = element(element(child, 'p:grpSpPr'), 'a:blipFill');
        if (blipFill) {
          const bbox = normalizedBboxOf(child, slideCx, slideCy);
          for (const relId of collectBlipIds(blipFill)) rasterRefs.push({ relId, bbox, altText: '', area: bbox ? bbox.w * bbox.h : 0 });
        }
        visitTree(child);
      } else if (tag === 'mc:AlternateContent') {
        const choice = element(child, 'mc:Choice');
        const fallback = element(child, 'mc:Fallback');
        const beforeR = rasterRefs.length;
        const beforeC = chartRefs.length;
        if (choice) visitTree(choice);
        if (fallback && rasterRefs.length === beforeR && chartRefs.length === beforeC) visitTree(fallback);
      }
    }
  };
  if (spTree) visitTree(spTree);

  const bgBlip = element(element(element(element(cSld, 'p:bg'), 'p:bgPr'), 'a:blipFill'), 'a:blip');
  const bgRelId = bgBlip ? (attr(bgBlip, 'r:embed') ?? attr(bgBlip, 'r:link') ?? null) : null;

  /** @type {Set<string>} */
  const boundIds = new Set();
  /** @type {Array<{ from: string, to: string, guard?: string, directed: boolean }>} */
  const edges = [];
  let connectedCxnSp = 0;
  let unconnectedCxnSp = 0;
  for (const cxn of rawConnectors) {
    if (!cxn.fromId || !cxn.toId || !shapesById.has(cxn.fromId) || !shapesById.has(cxn.toId)) {
      unconnectedCxnSp += 1;
      continue;
    }
    connectedCxnSp += 1;
    boundIds.add(cxn.fromId);
    boundIds.add(cxn.toId);
    edges.push({ from: cxn.reversed ? cxn.toId : cxn.fromId, to: cxn.reversed ? cxn.fromId : cxn.toId, ...(cxn.guard ? { guard: cxn.guard } : {}), directed: true });
  }
  const nodes = [...boundIds].map((id) => {
    const sh = shapesById.get(id);
    return { id, label: sh?.label || id, ...(sh?.kind ? { kind: sh.kind } : {}) };
  });
  const unboundTextShapes = [...shapesById.values()].filter(
    (sh) => !sh.isTitle && !sh.isChrome && !boundIds.has(sh.id) && (sh.isTextBox || (!sh.isPlaceholder && Boolean(sh.label))),
  );
  return {
    title: titles.join(' ').trim(),
    textBlocks,
    rasterRefs,
    chartRefs,
    background: bgRelId ? { relId: bgRelId, target: slideRels.get(bgRelId)?.target ?? null } : null,
    vectorGraph: {
      cxnSp: connectedCxnSp,
      unconnectedArrowOrLineShapes: unconnectedArrowShapes + unconnectedCxnSp,
      allTextBoxesBound: connectedCxnSp > 0 && unboundTextShapes.length === 0,
      nodes,
      edges,
      textLabels: [...shapesById.values()].filter((sh) => !sh.isTitle && !sh.isChrome && sh.label).map((sh) => sh.label),
    },
  };
}

/**
 * Lazy single-entry `ppt/media/*` loader (zero eager decode; validates safety + magic bytes on demand).
 * @param {{ reopenPath: string | null, zip: ZipLike, target: string, limits: Partial<typeof ZIP_STREAM_LIMITS>, maxImageBytes: number }} params
 * @returns {() => Promise<Uint8Array | null>}
 */
function createLazyMediaLoader({ reopenPath, zip, target, limits, maxImageBytes }) {
  return async () => {
    if (!isSafeZipEntryName(target)) throw createVisionError('ASSET_ACCESS_DENIED', `Unsafe PPTX media entry path: ${target}`);
    /** @type {Uint8Array | null} */
    let raw;
    if (reopenPath !== null) {
      const reader = await openZipStream(reopenPath, limits);
      try { raw = await reader.read(target, { maxBytes: maxImageBytes }); } finally { await reader.close(); }
    } else {
      raw = await zip.read(target, { maxBytes: maxImageBytes });
    }
    if (!raw || raw.byteLength === 0) return null;
    if (raw.byteLength > maxImageBytes) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', `PPTX media entry exceeds maxImageBytes (${raw.byteLength} > ${maxImageBytes})`, { target });
    }
    const bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    if (!verifyRasterBytes(bytes)) {
      throw createVisionError('IMAGE_PAYLOAD_REJECTED', `PPTX media entry is not a valid raster image: ${target}`, { target });
    }
    return bytes;
  };
}

/**
 * Extract unified `CandidateFigure` objects from a `.pptx` file via streaming ZIP access.
 * Supports >40 MiB archives without loading `ppt/media/*` into memory during indexing.
 * @param {string | Uint8Array | { handle: FileHandleLike, ownHandle?: boolean } | ZipLike} source
 * @param {{ pages?: number[], maxImageBytes?: number, zipLimits?: Partial<typeof ZIP_STREAM_LIMITS> }} [options]
 */
export async function extractPptxFigures(source, options = {}) {
  const limits = { ...ZIP_STREAM_LIMITS, ...(options.zipLimits || {}) };
  const maxImageBytes = options.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
  const pageFilter = Array.isArray(options.pages) && options.pages.length > 0 ? new Set(options.pages) : null;
  const { zip, shouldClose, reopenPath } = await openPptxSource(source, limits);

  try {
    const presXml = await zip.text('ppt/presentation.xml');
    if (presXml === null) throw new OfficeFileError('invalid', 'Office file is damaged or not a valid PPTX file');
    const presRoot = parseXml(presXml);
    const sldSz = element(presRoot, 'p:sldSz');
    const slideCx = Number(attr(sldSz, 'cx')) || DEFAULT_SLIDE_CX;
    const slideCy = Number(attr(sldSz, 'cy')) || DEFAULT_SLIDE_CY;
    const slideEntries = elements(element(presRoot, 'p:sldIdLst'), 'p:sldId');
    if (!slideEntries.length) throw new OfficeFileError('invalid', 'Office file is damaged or not a valid PPTX file');

    const presRels = await readRelationships(zip, 'ppt/presentation.xml');
    const slides = [];
    for (let i = 0; i < slideEntries.length; i += 1) {
      const rel = presRels.get(String(attr(slideEntries[i], 'r:id') || ''));
      if (!rel || !rel.target || !isRelationshipType(rel.type, 'slide') || !zip.has(rel.target)) {
        throw new OfficeFileError('invalid', 'Office file is damaged or not a valid PPTX file');
      }
      const slideXml = await zip.text(rel.target);
      if (slideXml === null) throw new OfficeFileError('invalid', 'Office file is damaged or not a valid PPTX file');
      const slideRels = await readRelationships(zip, rel.target);
      slides.push({ page: i + 1, slideRels, analysis: analyzePptxSlideXml(slideXml, slideRels, { slideCx, slideCy }) });
    }

    const loneBgFlags = loneBackgrounds(slides.map((s) => s.analysis.background?.target ?? null));
    /** @type {CandidateFigure[]} */
    const candidates = [];
    /** @type {Array<{ page: number, title: string, ownChars: number, figureIds: string[], hasFastPath0: boolean, structuralScaffoldHint: Record<string, unknown> | null }>} */
    const pages = [];

    for (let i = 0; i < slides.length; i += 1) {
      const { page, slideRels, analysis } = slides[i];
      if (pageFilter && !pageFilter.has(page)) continue;
      const contextBefore = [analysis.title, ...analysis.textBlocks].filter(Boolean).join('\n');
      const ownChars = analysis.textBlocks.join('').replace(/\s+/g, '').length;
      const captionCandidate = analysis.textBlocks.find((line) => CAPTION_PREFIX_RE.test(line)) || '';
      /** @type {string[]} */
      const pageFigureIds = [];
      let figSeq = 0;
      let hasFastPath0 = false;
      const pushCand = (fields) => {
        const cand = makePptxCandidate({ figureId: `fig-p${page}-${++figSeq}`, page, contextBefore, ...fields });
        pageFigureIds.push(cand.figureId);
        candidates.push(cand);
      };

      /** @type {Map<string, { target: string, bbox: NormalizedBbox | null, altText: string, area: number, isUnsafe?: boolean, rawTarget?: string }>} */
      const rastersByTarget = new Map();
      for (const ref of analysis.rasterRefs) {
        const rel = slideRels.get(ref.relId);
        if (!rel || rel.external) continue;
        if (!rel.target) {
          rastersByTarget.set(`__unsafe__${ref.relId}`, { target: rel.rawTarget, bbox: ref.bbox, altText: ref.altText, area: ref.area, isUnsafe: true, rawTarget: rel.rawTarget });
          continue;
        }
        if (!zip.has(rel.target)) continue;
        const prev = rastersByTarget.get(rel.target);
        if (!prev || ref.area > prev.area) rastersByTarget.set(rel.target, { target: rel.target, bbox: ref.bbox, altText: ref.altText, area: ref.area });
      }
      if (loneBgFlags[i] && analysis.background?.target && zip.has(analysis.background.target) && !rastersByTarget.has(analysis.background.target)) {
        rastersByTarget.set(analysis.background.target, { target: analysis.background.target, bbox: { x: 0, y: 0, w: 1, h: 1 }, altText: '', area: 1 });
      }
      const embeddedRasters = [...rastersByTarget.values()].filter((r) => !r.isUnsafe).length;

      /** @type {Record<string, unknown> | null} */
      let slideScaffoldHint = null;
      const vg = analysis.vectorGraph;
      if (vg.cxnSp >= 1 || vg.unconnectedArrowOrLineShapes >= 1) {
        const fp0 = detectFastPath0({ kind: 'pptx-vector', ...vg, embeddedRasters });
        if (fp0.eligible) {
          hasFastPath0 = true;
          pushCand({ extractionPath: 'fast-path-0', nativeVector: true, caption: captionCandidate || analysis.title, rawType: 'pptx-vector', fastPath0: fp0 });
        } else {
          slideScaffoldHint = fp0.structuralScaffoldHint;
          if (embeddedRasters === 0) {
            pushCand({ extractionPath: 'webview-raster', caption: captionCandidate || analysis.title, rawType: 'pptx-composite', structuralScaffoldHint: slideScaffoldHint });
          }
        }
      }

      for (const chartRef of analysis.chartRefs) {
        const rel = slideRels.get(chartRef.relId);
        if (!rel || rel.external || !rel.target || !zip.has(rel.target)) continue;
        const chartXml = await zip.text(rel.target);
        if (!chartXml) continue;
        const chartMeta = parseChartMeta(chartXml);
        const fp0 = detectFastPath0({ kind: 'ooxml-chart', chartXml, axes: chartMeta.axes });
        if (fp0.eligible) {
          hasFastPath0 = true;
          pushCand({ extractionPath: 'fast-path-0', nativeVector: true, caption: chartMeta.title || captionCandidate || analysis.title, bbox: chartRef.bbox, relativePath: rel.target, rawType: 'chart', fastPath0: fp0 });
        } else {
          pushCand({ extractionPath: 'webview-raster', caption: chartMeta.title || captionCandidate || analysis.title, bbox: chartRef.bbox, relativePath: rel.target, rawType: 'chart', structuralScaffoldHint: fp0.structuralScaffoldHint });
        }
      }

      for (const raster of rastersByTarget.values()) {
        if (raster.isUnsafe) {
          pushCand({
            extractionPath: 'zip-media', caption: raster.altText || captionCandidate, bbox: raster.bbox,
            relativePath: raster.rawTarget ?? null, structuralScaffoldHint: slideScaffoldHint,
            status: 'failed', errorCode: 'ASSET_ACCESS_DENIED',
            loadBytes: async () => { throw createVisionError('ASSET_ACCESS_DENIED', `Unsafe PPTX relationship target: ${raster.rawTarget}`); },
          });
          continue;
        }
        pushCand({
          extractionPath: 'zip-media', mimeType: mimeFromPath(raster.target), caption: raster.altText || captionCandidate,
          bbox: raster.bbox, relativePath: raster.target, structuralScaffoldHint: slideScaffoldHint,
          loadBytes: createLazyMediaLoader({ reopenPath, zip, target: raster.target, limits, maxImageBytes }),
        });
      }

      pages.push({ page, title: analysis.title, ownChars, figureIds: pageFigureIds, hasFastPath0, structuralScaffoldHint: slideScaffoldHint });
    }

    return { sourceFormat: /** @type {'pptx'} */ ('pptx'), totalPages: slides.length, candidates, pages };
  } finally {
    if (shouldClose && typeof zip.close === 'function') await zip.close();
  }
}
