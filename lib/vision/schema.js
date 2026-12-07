// @ts-check
/* Single-source pure schema, ID, forward-version guard, and portable attachment
   validators for Luxury Vision (Phase 0 PR 0.4).
   Pure browser-safe leaf module: zero Node built-ins, zero lib/contexts/*, lib/jobs/*, or ui/* imports. */

import { isPlainObject } from '../shared/primitives.js';
import { VISION_ERROR_CODES, createVisionError } from './ports.js';

export const VISUAL_IR_SCHEMA_VERSION = 1;
export const MAX_VISUAL_IR_PAGE = 999999;

export const VISION_ARCHETYPES = Object.freeze([
  'flowchart',
  'sequence',
  'state',
  'chart_plot',
  'table_bit_layout',
  'formula',
  'spatial_schematic',
]);

export const VISION_MODES = Object.freeze(['default', 'luxury', 'off']);
export const VISION_SCOPES = Object.freeze(['core', 'all']);
export const VISION_PAGE_STATUSES = Object.freeze(['ok', 'partial', 'unrenderable', 'failed']);
export const VISION_FIGURE_STATUSES = Object.freeze(['ok', 'degraded', 'failed']);
export const VISION_EXTRACTION_PATHS = Object.freeze([
  'converter-crop',
  'zip-media',
  'webview-raster',
  'pdf-xobject',
  'fast-path-0',
]);
export const VISION_VIEW_MODES = Object.freeze(['crop', 'dual-view', 'full-page', 'fast-path-0']);
export const VISION_FIGURE_MIME_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export const PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES = 262144;
export const PORTABLE_FIGURE_ATTACHMENT_FORMATS = Object.freeze(['png', 'jpg', 'webp', 'gif']);
export const PORTABLE_FIGURE_ATTACHMENT_PATH_RE = /^attachments\/figures\/([a-f0-9]{64})\.(png|jpg|webp|gif)$/;
export const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export const NORMALIZED_BBOX_MIN_AREA = 0.01;
export const NORMALIZED_BBOX_MAX_AREA = 0.80;
export const NORMALIZED_BBOX_EDGE_EPSILON = 1.001;

const ARCHETYPE_SET = new Set(VISION_ARCHETYPES);
const PAGE_STATUS_SET = new Set(VISION_PAGE_STATUSES);
const FIGURE_STATUS_SET = new Set(VISION_FIGURE_STATUSES);
const EXTRACTION_PATH_SET = new Set(VISION_EXTRACTION_PATHS);
const VIEW_MODE_SET = new Set(VISION_VIEW_MODES);
const MIME_TYPE_SET = new Set(VISION_FIGURE_MIME_TYPES);
const FORMAT_SET = new Set(PORTABLE_FIGURE_ATTACHMENT_FORMATS);
const ERROR_CODE_SET = new Set(VISION_ERROR_CODES);
const GRAPH_NODE_KINDS = new Set(['start', 'end', 'decision', 'state', 'actor']);
const CHART_SCALES = new Set(['linear', 'log']);
const EXTREMA_KINDS = new Set(['min', 'max', 'inflection']);

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

const utf8Encoder = new TextEncoder();

/**
 * Pure-JS FIPS 180-4 SHA-256 returning a lowercase 64-char hex digest.
 * Shared across Node and browser bundles without importing `node:crypto`.
 * @param {string | Uint8Array} input
 * @returns {string}
 */
export function sha256Hex(input) {
  const data = typeof input === 'string' ? utf8Encoder.encode(input) : input;
  if (!(data instanceof Uint8Array)) {
    throw new TypeError('sha256Hex input must be a string or Uint8Array');
  }
  const bitLen = data.length * 8;
  const paddedLen = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array(SHA256_INIT);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  let hex = '';
  for (let i = 0; i < 8; i += 1) {
    hex += h[i].toString(16).padStart(8, '0');
  }
  return hex;
}

const isNonEmptyString = (value) => typeof value === 'string' && value.trim().length > 0;
const isPositivePage = (value) => Number.isSafeInteger(value) && value >= 1;
const isUnitNumber = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

function assertRecord(value, fieldName) {
  if (!isPlainObject(value)) throw new TypeError(`${fieldName} must be a plain object`);
  return /** @type {Record<string, unknown>} */ (value);
}

function assertArrayMap(value, fieldName, mapFn) {
  if (!Array.isArray(value)) throw new TypeError(`${fieldName} must be an array`);
  return value.map((item, i) => mapFn(item, `${fieldName}[${i}]`));
}

function assertEnum(value, allowed, fieldName) {
  if (typeof value !== 'string' || !allowed.has(value)) throw new TypeError(`${fieldName} is invalid`);
  return value;
}

function assertSha256Hex(value, fieldName) {
  if (typeof value !== 'string' || !SHA256_HEX_RE.test(value)) {
    throw new TypeError(`${fieldName} must be a 64-char lowercase hex SHA-256 digest`);
  }
  return value;
}

function assertIsoTimestamp(value, fieldName) {
  const iso = assertNonEmptyString(value, fieldName);
  if (!Number.isFinite(Date.parse(iso))) throw new TypeError(`${fieldName} must be a valid ISO timestamp`);
  return iso;
}

function copyBbox(value, fieldName, bounds) {
  if (!validateNormalizedBbox(value, bounds)) throw new TypeError(`${fieldName} must be a valid NormalizedBbox`);
  const b = /** @type {{ x: number, y: number, w: number, h: number }} */ (value);
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

function assertNonEmptyString(value, fieldName) {
  if (!isNonEmptyString(value)) throw new TypeError(`${fieldName} must be a non-empty string`);
  return value.trim();
}

function assertUnitNumber(value, fieldName) {
  if (!isUnitNumber(value)) throw new TypeError(`${fieldName} must be a finite number in [0, 1]`);
  return value;
}

function assertPositivePage(value, fieldName = 'page') {
  if (!isPositivePage(value) || value > MAX_VISUAL_IR_PAGE) {
    throw new TypeError(`${fieldName} must be an integer in 1..${MAX_VISUAL_IR_PAGE}`);
  }
  return value;
}

function assertString(value, fieldName) {
  if (typeof value !== 'string') throw new TypeError(`${fieldName} must be a string`);
  return value;
}

function assertRawNonEmptyString(value, fieldName) {
  if (!isNonEmptyString(value)) throw new TypeError(`${fieldName} must be a non-empty string`);
  return value;
}

function assertStringList(value, fieldName) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new TypeError(`${fieldName} must be an array of strings`);
  }
  return [...value];
}

function assertFiniteNumber(value, fieldName) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${fieldName} must be a finite number`);
  return value;
}

function assertAxisValue(value, fieldName) {
  if (typeof value !== 'string' && !(typeof value === 'number' && Number.isFinite(value))) {
    throw new TypeError(`${fieldName} must be a string or finite number`);
  }
  return value;
}

function assertStringArray(value, fieldName) {
  if (!Array.isArray(value) || value.some((item) => !isNonEmptyString(item))) {
    throw new TypeError(`${fieldName} must be an array of non-empty strings`);
  }
  return value.map((item) => item.trim());
}

/**
 * Deterministic collision-free page shard ID compatible with `lib/store.js` 48-char `safeName`.
 * Format: `vir_p${String(page).padStart(4, '0')}_${sha256Hex(`${documentId}\0${baseRevision}`).slice(0, 16)}`.
 * @param {string} documentId
 * @param {string} baseRevision
 * @param {number} page
 * @returns {string}
 */
export function visualIrPageId(documentId, baseRevision, page) {
  if (typeof documentId !== 'string' || !documentId.trim() || documentId.includes('\0')) {
    throw new TypeError('documentId must be a non-empty string without null bytes');
  }
  if (typeof baseRevision !== 'string' || !baseRevision.trim() || baseRevision.includes('\0')) {
    throw new TypeError('baseRevision must be a non-empty string without null bytes');
  }
  assertPositivePage(page, 'page');
  const docRevHash = sha256Hex(`${documentId}\0${baseRevision}`).slice(0, 16);
  return `vir_p${String(page).padStart(4, '0')}_${docRevHash}`;
}

/**
 * Return `true` when `record` carries a `schemaVersion` newer than `VISUAL_IR_SCHEMA_VERSION`.
 * @param {unknown} record
 * @returns {boolean}
 */
export function isUnsupportedVisualIrVersion(record) {
  return (
    isPlainObject(record) &&
    typeof /** @type {Record<string, unknown>} */ (record).schemaVersion === 'number' &&
    Number.isFinite(/** @type {Record<string, unknown>} */ (record).schemaVersion) &&
    /** @type {number} */ (/** @type {Record<string, unknown>} */ (record).schemaVersion) > VISUAL_IR_SCHEMA_VERSION
  );
}

function leafName(file) {
  const parts = String(file ?? 'visualIr').split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : 'visualIr';
}

/**
 * Forward version guard matching `lib/atomic-json.js#unsupportedVersionError` semantics.
 * Refuses to overwrite bytes written by a newer release (`schemaVersion > 1`).
 * @template T
 * @param {T} record
 * @param {string} [file]
 * @returns {T}
 */
export function assertSupportedVisualIrSchema(record, file = 'visualIr') {
  if (isUnsupportedVisualIrVersion(record)) {
    const version = /** @type {{ schemaVersion: number }} */ (/** @type {unknown} */ (record)).schemaVersion;
    const name = leafName(file);
    const message = `${name} 由更新的版本写入（${String(version)}，这个版本读 ${String(VISUAL_IR_SCHEMA_VERSION)}），为免丢失没有覆盖它；请升级后再用 / Existing ${name} was written by a newer version (${String(version)}; this one reads ${String(VISUAL_IR_SCHEMA_VERSION)}); refusing to overwrite it`;
    throw createVisionError('UNSUPPORTED_IR_VERSION', message, {
      version,
      supported: VISUAL_IR_SCHEMA_VERSION,
      jsonCode: 'json-unsupported-version',
    });
  }
  return record;
}

/**
 * Validate a `NormalizedBbox` `{ x, y, w, h }`.
 * Default bounds enforce `0<=x,y,w,h<=1 && x+w<=1.001 && y+h<=1.001 && 0.01<=w*h<=0.80`.
 * @param {unknown} bbox
 * @param {{ minArea?: number, maxArea?: number }} [bounds]
 * @returns {boolean}
 */
export function validateNormalizedBbox(bbox, { minArea = NORMALIZED_BBOX_MIN_AREA, maxArea = NORMALIZED_BBOX_MAX_AREA } = {}) {
  if (!isPlainObject(bbox)) return false;
  const { x, y, w, h } = /** @type {Record<string, unknown>} */ (bbox);
  if (!isUnitNumber(x) || !isUnitNumber(y) || !isUnitNumber(w) || !isUnitNumber(h)) return false;
  const nx = /** @type {number} */ (x);
  const ny = /** @type {number} */ (y);
  const nw = /** @type {number} */ (w);
  const nh = /** @type {number} */ (h);
  if (nx + nw > NORMALIZED_BBOX_EDGE_EPSILON + 1e-12 || ny + nh > NORMALIZED_BBOX_EDGE_EPSILON + 1e-12) return false;
  const area = nw * nh;
  return nw > 0 && nh > 0 && area >= minArea && area <= maxArea;
}

/**
 * Validate and return a normalized `CardFigureRefV1` object. Throws on invalid fields.
 * @param {unknown} ref
 */
export function normalizeCardFigureRef(ref) {
  const raw = assertRecord(ref, 'CardFigureRefV1');
  const out = {
    figureId: assertNonEmptyString(raw.figureId, 'figureId'),
    documentId: assertNonEmptyString(raw.documentId, 'documentId'),
    revision: assertNonEmptyString(raw.revision, 'revision'),
    page: assertPositivePage(raw.page, 'page'),
    assetSha256: assertSha256Hex(raw.assetSha256, 'assetSha256'),
    archetype: assertEnum(raw.archetype, ARCHETYPE_SET, 'archetype'),
    irDigest: assertNonEmptyString(raw.irDigest, 'irDigest'),
  };
  if (raw.assertionIds !== undefined) out.assertionIds = assertStringArray(raw.assertionIds, 'assertionIds');
  if (raw.assertionQuote !== undefined) out.assertionQuote = assertString(raw.assertionQuote, 'assertionQuote');
  if (raw.regionBbox !== undefined) out.regionBbox = copyBbox(raw.regionBbox, 'regionBbox');
  if (raw.bboxConfidence !== undefined) out.bboxConfidence = assertUnitNumber(raw.bboxConfidence, 'bboxConfidence');
  if (raw.highlightPath !== undefined) out.highlightPath = assertString(raw.highlightPath, 'highlightPath');
  if (raw.highlightNodeIds !== undefined) out.highlightNodeIds = assertStringArray(raw.highlightNodeIds, 'highlightNodeIds');
  if (raw.caption !== undefined) out.caption = assertString(raw.caption, 'caption');
  return out;
}

/**
 * Validate `CardFigureRefV1`, throwing on invalid input and returning `true` when valid.
 * @param {unknown} ref
 * @returns {true}
 */
export function validateCardFigureRef(ref) {
  normalizeCardFigureRef(ref);
  return true;
}

function normalizeAssertionItem(item, label) {
  const raw = assertRecord(item, label);
  const out = { id: assertNonEmptyString(raw.id, `${label}.id`), statement: assertString(raw.statement, `${label}.statement`) };
  if (raw.regionBbox !== undefined) out.regionBbox = copyBbox(raw.regionBbox, `${label}.regionBbox`);
  if (raw.bboxConfidence !== undefined) out.bboxConfidence = assertUnitNumber(raw.bboxConfidence, `${label}.bboxConfidence`);
  if (raw.highlightPath !== undefined) out.highlightPath = assertString(raw.highlightPath, `${label}.highlightPath`);
  return out;
}

function normalizeGraphPayload(raw, label, archetype) {
  const mermaid = assertRawNonEmptyString(raw.mermaid, `${label}.mermaid`);
  const g = assertRecord(raw.graph, `${label}.graph`);
  const nodes = assertArrayMap(g.nodes, `${label}.graph.nodes`, (item, itemLabel) => {
    const n = assertRecord(item, itemLabel);
    return {
      id: assertNonEmptyString(n.id, `${itemLabel}.id`),
      label: assertString(n.label, `${itemLabel}.label`),
      ...(n.kind !== undefined ? { kind: assertEnum(n.kind, GRAPH_NODE_KINDS, `${itemLabel}.kind`) } : {}),
    };
  });
  const edges = assertArrayMap(g.edges, `${label}.graph.edges`, (item, itemLabel) => {
    const e = assertRecord(item, itemLabel);
    if (typeof e.directed !== 'boolean') throw new TypeError(`${itemLabel}.directed must be a boolean`);
    return {
      from: assertNonEmptyString(e.from, `${itemLabel}.from`),
      to: assertNonEmptyString(e.to, `${itemLabel}.to`),
      ...(e.guard !== undefined ? { guard: assertString(e.guard, `${itemLabel}.guard`) } : {}),
      directed: e.directed,
    };
  });
  return { archetype, mermaid, graph: { nodes, edges } };
}

function normalizeChartPlotPayload(raw, label) {
  const ax = assertRecord(raw.axes, `${label}.axes`);
  const axes = {
    xLabel: assertString(ax.xLabel, `${label}.axes.xLabel`),
    ...(ax.xUnit !== undefined ? { xUnit: assertString(ax.xUnit, `${label}.axes.xUnit`) } : {}),
    yLabel: assertString(ax.yLabel, `${label}.axes.yLabel`),
    ...(ax.yUnit !== undefined ? { yUnit: assertString(ax.yUnit, `${label}.axes.yUnit`) } : {}),
    ...(ax.scale !== undefined ? { scale: assertEnum(ax.scale, CHART_SCALES, `${label}.axes.scale`) } : {}),
  };
  const series = assertArrayMap(raw.series, `${label}.series`, (item, sLabel) => {
    const s = assertRecord(item, sLabel);
    return {
      name: assertString(s.name, `${sLabel}.name`),
      points: assertArrayMap(s.points, `${sLabel}.points`, (pt, pLabel) => {
        const p = assertRecord(pt, pLabel);
        return { x: assertAxisValue(p.x, `${pLabel}.x`), y: assertFiniteNumber(p.y, `${pLabel}.y`) };
      }),
    };
  });
  const extrema = assertArrayMap(raw.extrema, `${label}.extrema`, (item, eLabel) => {
    const ex = assertRecord(item, eLabel);
    return {
      series: assertString(ex.series, `${eLabel}.series`),
      kind: assertEnum(ex.kind, EXTREMA_KINDS, `${eLabel}.kind`),
      x: assertAxisValue(ex.x, `${eLabel}.x`),
      y: assertFiniteNumber(ex.y, `${eLabel}.y`),
    };
  });
  const trends = assertStringList(raw.trends, `${label}.trends`);
  const readouts = assertArrayMap(raw.readouts, `${label}.readouts`, (item, rLabel) => {
    const r = assertRecord(item, rLabel);
    return { label: assertString(r.label, `${rLabel}.label`), value: assertString(r.value, `${rLabel}.value`) };
  });
  return { archetype: 'chart_plot', axes, series, extrema, trends, readouts };
}

function normalizeSpatialSchematicPayload(raw, label) {
  const components = assertArrayMap(raw.components, `${label}.components`, (item, cLabel) => {
    const c = assertRecord(item, cLabel);
    return {
      id: assertNonEmptyString(c.id, `${cLabel}.id`),
      label: assertString(c.label, `${cLabel}.label`),
      ...(c.bbox !== undefined ? { bbox: copyBbox(c.bbox, `${cLabel}.bbox`, { minArea: 0, maxArea: 1.002 }) } : {}),
    };
  });
  const spatialRelations = assertArrayMap(raw.spatialRelations, `${label}.spatialRelations`, (item, rLabel) => {
    const r = assertRecord(item, rLabel);
    return {
      subject: assertNonEmptyString(r.subject, `${rLabel}.subject`),
      relation: assertNonEmptyString(r.relation, `${rLabel}.relation`),
      object: assertNonEmptyString(r.object, `${rLabel}.object`),
    };
  });
  const callouts = assertArrayMap(raw.callouts, `${label}.callouts`, (item, coLabel) => {
    const co = assertRecord(item, coLabel);
    return {
      marker: assertString(co.marker, `${coLabel}.marker`),
      targetId: assertNonEmptyString(co.targetId, `${coLabel}.targetId`),
      description: assertString(co.description, `${coLabel}.description`),
    };
  });
  return { archetype: 'spatial_schematic', components, spatialRelations, callouts };
}

function normalizePayload(payload, label) {
  const raw = assertRecord(payload, label);
  const archetype = assertEnum(raw.archetype, ARCHETYPE_SET, `${label}.archetype`);
  if (archetype === 'flowchart' || archetype === 'sequence' || archetype === 'state') {
    return normalizeGraphPayload(raw, label, archetype);
  }
  if (archetype === 'chart_plot') return normalizeChartPlotPayload(raw, label);
  if (archetype === 'table_bit_layout') {
    const markdownTable = assertRawNonEmptyString(raw.markdownTable, `${label}.markdownTable`);
    const invariants = assertStringList(raw.invariants, `${label}.invariants`);
    if (raw.bitWidth !== undefined && (!Number.isSafeInteger(raw.bitWidth) || /** @type {number} */ (raw.bitWidth) < 1)) {
      throw new TypeError(`${label}.bitWidth must be a positive integer`);
    }
    return { archetype, markdownTable, ...(raw.bitWidth !== undefined ? { bitWidth: raw.bitWidth } : {}), invariants };
  }
  if (archetype === 'formula') {
    const latex = assertRawNonEmptyString(raw.latex, `${label}.latex`);
    const variables = assertArrayMap(raw.variables, `${label}.variables`, (item, vLabel) => {
      const v = assertRecord(item, vLabel);
      return {
        symbol: assertNonEmptyString(v.symbol, `${vLabel}.symbol`),
        meaning: assertString(v.meaning, `${vLabel}.meaning`),
        ...(v.unit !== undefined ? { unit: assertString(v.unit, `${vLabel}.unit`) } : {}),
      };
    });
    return {
      archetype,
      latex,
      variables,
      ...(raw.derivationSteps !== undefined ? { derivationSteps: assertStringList(raw.derivationSteps, `${label}.derivationSteps`) } : {}),
    };
  }
  return normalizeSpatialSchematicPayload(raw, label);
}

function normalizeBaseline(baseline, label) {
  const raw = assertRecord(baseline, label);
  return {
    confidence: assertUnitNumber(raw.confidence, `${label}.confidence`),
    summary1L: assertString(raw.summary1L, `${label}.summary1L`),
    assertions: assertArrayMap(raw.assertions, `${label}.assertions`, normalizeAssertionItem),
    payload: normalizePayload(raw.payload, `${label}.payload`),
    digest: assertNonEmptyString(raw.digest, `${label}.digest`),
  };
}

function normalizeFigureEntry(figure, label) {
  const raw = assertRecord(figure, label);
  const out = {
    figureId: assertNonEmptyString(raw.figureId, `${label}.figureId`),
    assetSha256: assertSha256Hex(raw.assetSha256, `${label}.assetSha256`),
    mimeType: assertEnum(raw.mimeType, MIME_TYPE_SET, `${label}.mimeType`),
    page: assertPositivePage(raw.page, `${label}.page`),
    extractionPath: assertEnum(raw.extractionPath, EXTRACTION_PATH_SET, `${label}.extractionPath`),
    viewMode: assertEnum(raw.viewMode, VIEW_MODE_SET, `${label}.viewMode`),
    status: assertEnum(raw.status, FIGURE_STATUS_SET, `${label}.status`),
  };
  if (raw.caption !== undefined) out.caption = assertString(raw.caption, `${label}.caption`);
  if (raw.bbox !== undefined) {
    out.bbox = raw.bbox === null ? null : copyBbox(raw.bbox, `${label}.bbox`, { minArea: 0, maxArea: 1.002 });
  }
  if (raw.bboxConfidence !== undefined) {
    out.bboxConfidence = raw.bboxConfidence === null ? null : assertUnitNumber(raw.bboxConfidence, `${label}.bboxConfidence`);
  }
  if (raw.sInfo !== undefined) {
    out.sInfo = raw.sInfo === null ? null : assertUnitNumber(raw.sInfo, `${label}.sInfo`);
  }
  if (raw.errorCode !== undefined) out.errorCode = assertEnum(raw.errorCode, ERROR_CODE_SET, `${label}.errorCode`);
  if (raw.vlmBaseline !== undefined || raw.status !== 'failed') {
    out.vlmBaseline = normalizeBaseline(raw.vlmBaseline, `${label}.vlmBaseline`);
  }
  if (raw.userOverride !== undefined) {
    const ov = assertRecord(raw.userOverride, `${label}.userOverride`);
    out.userOverride = {
      editedAt: assertIsoTimestamp(ov.editedAt, `${label}.userOverride.editedAt`),
      overrideDigest: assertNonEmptyString(ov.overrideDigest, `${label}.userOverride.overrideDigest`),
      ...(ov.summary1L !== undefined ? { summary1L: assertString(ov.summary1L, `${label}.userOverride.summary1L`) } : {}),
      ...(ov.assertions !== undefined ? { assertions: assertArrayMap(ov.assertions, `${label}.userOverride.assertions`, normalizeAssertionItem) } : {}),
      ...(ov.payload !== undefined ? { payload: normalizePayload(ov.payload, `${label}.userOverride.payload`) } : {}),
    };
  }
  return out;
}

/**
 * Validate and normalize a `VisualIrPageV1` record, calling `assertSupportedVisualIrSchema` first.
 * @param {unknown} record
 * @param {{ requireId?: boolean }} [options]
 */
export function normalizeVisualIrPage(record, { requireId = false } = {}) {
  assertSupportedVisualIrSchema(record);
  const raw = assertRecord(record, 'VisualIrPageV1');
  if (raw.schemaVersion !== VISUAL_IR_SCHEMA_VERSION) {
    throw new TypeError(`schemaVersion must equal ${VISUAL_IR_SCHEMA_VERSION}`);
  }
  const documentId = assertNonEmptyString(raw.documentId, 'documentId');
  const baseRevision = assertNonEmptyString(raw.baseRevision, 'baseRevision');
  const page = assertPositivePage(raw.page, 'page');
  const expectedId = visualIrPageId(documentId, baseRevision, page);
  if (raw.id !== undefined) {
    if (raw.id !== expectedId) throw new TypeError(`VisualIrPageV1 id mismatch: expected ${expectedId}`);
  } else if (requireId) {
    throw new TypeError(`VisualIrPageV1 id is required and must equal ${expectedId}`);
  }
  return {
    id: expectedId,
    schemaVersion: VISUAL_IR_SCHEMA_VERSION,
    documentId,
    baseRevision,
    page,
    status: assertEnum(raw.status, PAGE_STATUS_SET, 'status'),
    ...(raw.errorCode !== undefined ? { errorCode: assertEnum(raw.errorCode, ERROR_CODE_SET, 'errorCode') } : {}),
    figures: assertArrayMap(raw.figures, 'figures', normalizeFigureEntry),
    updatedAt: assertIsoTimestamp(raw.updatedAt, 'updatedAt'),
  };
}

/**
 * Validate `VisualIrPageV1` (including forward-version guard and explicit `id`), throwing on failure.
 * @param {unknown} record
 * @returns {true}
 */
export function validateVisualIrPage(record) {
  normalizeVisualIrPage(record, { requireId: true });
  return true;
}

/**
 * Check whether `relativePath` is a safe portable figure attachment path (anti-traversal + strict regex).
 * @param {unknown} relativePath
 * @returns {boolean}
 */
export function isSafeFigureAttachmentPath(relativePath) {
  if (typeof relativePath !== 'string') return false;
  if (relativePath.includes('\0') || relativePath.includes('..') || relativePath.includes('\\')) return false;
  return PORTABLE_FIGURE_ATTACHMENT_PATH_RE.test(relativePath);
}

/**
 * Parse a safe portable figure attachment relative path into `{ path, hash, format }`, or `null` if unsafe/invalid.
 * @param {unknown} relativePath
 * @returns {{ path: string, hash: string, format: string } | null}
 */
export function parseFigureAttachmentPath(relativePath) {
  if (!isSafeFigureAttachmentPath(relativePath)) return null;
  const path = /** @type {string} */ (relativePath);
  const match = PORTABLE_FIGURE_ATTACHMENT_PATH_RE.exec(path);
  return match ? { path, hash: match[1], format: match[2] } : null;
}

/**
 * Build a validated relative path `attachments/figures/<sha256>.<format>`.
 * @param {string} assetSha256
 * @param {string} format
 * @returns {string}
 */
export function figureAttachmentRelativePath(assetSha256, format) {
  if (typeof assetSha256 !== 'string' || !SHA256_HEX_RE.test(assetSha256)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'assetSha256 must be a 64-char lowercase hex SHA-256 digest');
  }
  if (typeof format !== 'string' || !FORMAT_SET.has(format)) {
    throw createVisionError('ASSET_ACCESS_DENIED', `Figure attachment format must be one of: ${PORTABLE_FIGURE_ATTACHMENT_FORMATS.join(', ')}`);
  }
  return `attachments/figures/${assetSha256}.${format}`;
}

function decodeCanonicalBase64(encoded) {
  if (typeof encoded !== 'string' || !encoded.length || encoded.length % 4 !== 0 || !BASE64_RE.test(encoded)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Invalid figure attachment dataBase64');
  }
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const length = (encoded.length / 4) * 3 - padding;
  if (length < 1 || length > PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES) {
    throw createVisionError(
      'ASSET_ACCESS_DENIED',
      `Figure attachment size (${length} bytes) must be within 1..${PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES}`,
    );
  }
  const last = BASE64_ALPHABET.indexOf(encoded[encoded.length - padding - 1]);
  if ((padding === 2 && (last & 15)) || (padding === 1 && (last & 3))) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Non-canonical figure attachment base64 padding');
  }
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Decode, validate, and SHA-256 verify a `PortableFigureAttachmentV1` record (fail-closed).
 * @param {unknown} record
 * @returns {{ path: string, hash: string, bytes: number, format: string, dataBase64: string, data: Uint8Array }}
 */
export function decodeAndVerifyFigureAttachment(record) {
  if (!isPlainObject(record)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'PortableFigureAttachmentV1 must be a plain object');
  }
  const raw = /** @type {Record<string, unknown>} */ (record);
  const parsed = parseFigureAttachmentPath(raw.path);
  if (!parsed) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Invalid or unsafe figure attachment path');
  }
  if (typeof raw.hash !== 'string' || !SHA256_HEX_RE.test(raw.hash) || raw.hash !== parsed.hash) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure attachment hash must match 64-hex SHA-256 in path');
  }
  if (typeof raw.format !== 'string' || !FORMAT_SET.has(raw.format) || raw.format !== parsed.format) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure attachment format must match path extension');
  }
  if (!Number.isSafeInteger(raw.bytes) || /** @type {number} */ (raw.bytes) < 1 || /** @type {number} */ (raw.bytes) > PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES) {
    throw createVisionError(
      'ASSET_ACCESS_DENIED',
      `Figure attachment bytes must be an integer in 1..${PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES}`,
    );
  }
  const data = decodeCanonicalBase64(raw.dataBase64);
  if (data.byteLength !== raw.bytes) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure attachment byte length mismatch');
  }
  const actualHash = sha256Hex(data);
  if (actualHash !== raw.hash) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Figure attachment SHA-256 mismatch');
  }
  return {
    path: parsed.path,
    hash: raw.hash,
    bytes: /** @type {number} */ (raw.bytes),
    format: raw.format,
    dataBase64: /** @type {string} */ (raw.dataBase64),
    data,
  };
}

/**
 * Validate and return a normalized `PortableFigureAttachmentV1` object (fail-closed).
 * @param {unknown} record
 * @returns {{ path: string, hash: string, bytes: number, format: string, dataBase64: string }}
 */
export function normalizePortableFigureAttachment(record) {
  const { path, hash, bytes, format, dataBase64 } = decodeAndVerifyFigureAttachment(record);
  return { path, hash, bytes, format, dataBase64 };
}

/**
 * Validate `PortableFigureAttachmentV1` (fail-closed), returning `true` on success.
 * @param {unknown} record
 * @returns {true}
 */
export function validatePortableFigureAttachment(record) {
  decodeAndVerifyFigureAttachment(record);
  return true;
}

/**
 * Validate a list of `PortableFigureAttachmentV1` records (fail-closed), returning normalized records.
 * @param {unknown} records
 * @returns {Array<{ path: string, hash: string, bytes: number, format: string, dataBase64: string }>}
 */
export function verifyPortableFigureAttachmentsBackup(records) {
  if (!Array.isArray(records)) {
    throw createVisionError('ASSET_ACCESS_DENIED', 'Invalid figure attachments backup: expected an array');
  }
  return records.map((record) => normalizePortableFigureAttachment(record));
}

/**
 * Build the `portableMaterials` backup envelope (`format: 'study-materials-backup/v1'`).
 * Ensures `figureAttachments` stays nested inside `portableMaterials` for `v5.6.5` rollback safety.
 * @param {{
 *   attachments?: Array<Record<string, unknown>>,
 *   referencedOriginals?: Array<Record<string, unknown>>,
 *   missingAttachments?: number,
 *   figureAttachments?: Array<{ path: string, hash: string, bytes: number, format: string, dataBase64: string }>,
 * }} [input]
 */
export function buildPortableMaterialsBackup({
  attachments = [],
  referencedOriginals = [],
  missingAttachments = 0,
  figureAttachments = [],
} = {}) {
  return {
    format: 'study-materials-backup/v1',
    attachments,
    referencedOriginals,
    ...(missingAttachments ? { missingAttachments } : {}),
    ...(figureAttachments.length ? { figureAttachments } : {}),
  };
}
