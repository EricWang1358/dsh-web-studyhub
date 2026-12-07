// @ts-check
/* Zero-native-dependency two-stage visual gate & deduplication (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero lib/contexts/*, lib/jobs/*, or ui/* imports.
   Re-exports Fast-Path 0 (`detectFastPath0`) and bounded header-scan helpers (`scanImageHeader`),
   plus implements Stage 1A and Stage 1B (02-algo-eval-tuning.md §1). */

import { isPlainObject } from '../shared/primitives.js';
import { detectFastPath0 } from './fast-path0.js';
import {
  MAX_HEADER_SCAN_BYTES,
  INITIAL_HEADER_SLICE_BYTES,
  scanImageHeader,
  scanImageHeaderIncremental,
} from './header-scan.js';
import { sha256Hex, SHA256_HEX_RE } from './schema.js';
import { TUNED_VISION_DEFAULTS } from './tuned-defaults.js';

export {
  detectFastPath0,
  MAX_HEADER_SCAN_BYTES,
  INITIAL_HEADER_SLICE_BYTES,
  scanImageHeader,
  scanImageHeaderIncremental,
};

export const CAPTION_PREFIX_RE = /^(?:(?:Fig(?:ure)?|Chart|Diagram|Table|Eq(?:uation)?)\b|[图表式])/i;
export const CONTEXT_REF_RE = /(?:如图|见图|下图|上图|Fig\.?\s*\d+|Diagram\s*\d+)/i;

const SMALL_ICON_MIN_EDGE = 96;
const SMALL_ICON_MIN_AREA = 16384;
const THIN_STRIP_MAX_ASPECT = 8.0;
const THIN_STRIP_MIN_ASPECT = 0.125;
const EQUATION_STRIP_MIN_HEIGHT = 28;
const EQUATION_STRIP_MAX_HEIGHT = 160;
const MARGIN_BAND_TOP = 0.12;
const MARGIN_BAND_BOTTOM = 0.88;
const MARGIN_MAX_AREA = 0.06;
const MARGIN_POS_TOLERANCE = 0.02;
const MARGIN_MIN_PAGES = 3;

/** @param {number} value @param {number} lo @param {number} hi */
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

/** @param {{ x: number, y: number, w: number, h: number } | null | undefined} bbox */
function isMarginCandidate(bbox) {
  if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number' || typeof bbox.w !== 'number' || typeof bbox.h !== 'number') {
    return false;
  }
  const area = bbox.w * bbox.h;
  return (bbox.y < MARGIN_BAND_TOP || bbox.y > MARGIN_BAND_BOTTOM) && area > 0 && area < MARGIN_MAX_AREA;
}

/**
 * Stage 1A pure-JS deterministic filter:
 * - Bounded header scan (<= 64 KiB) with fail-open invariant on unknown dimensions.
 * - SHA-256 exact dedup + repeat-asset (`>= max(3, ceil(0.15 * totalPages))` pages).
 * - Margin-logo clustering (`(y < 0.12 || y > 0.88) && area < 0.06` across `>= 3` pages within `±0.02`).
 * - Small-icon & thin-strip guards with `[C21]` single-line equation strip exemption.
 * @param {Array<Record<string, unknown>>} assets
 * @param {{ totalPages?: number, maxHeaderScanBytes?: number }} [opts]
 */
export function runStage1A(assets, opts = {}) {
  const list = Array.isArray(assets) ? assets : [];
  const maxScanBytes = opts.maxHeaderScanBytes ?? TUNED_VISION_DEFAULTS.maxHeaderScanBytes;

  let inferredPages = 1;
  const enriched = list.map((asset, idx) => {
    const id = typeof asset.id === 'string' && asset.id.trim() ? asset.id.trim() : `asset-${idx + 1}`;
    const page = Number.isInteger(asset.page) && /** @type {number} */ (asset.page) >= 1
      ? /** @type {number} */ (asset.page)
      : 1;
    if (page > inferredPages) inferredPages = page;

    let width = typeof asset.width === 'number' && Number.isFinite(asset.width) && asset.width > 0 ? asset.width : null;
    let height = typeof asset.height === 'number' && Number.isFinite(asset.height) && asset.height > 0 ? asset.height : null;
    let mimeType = typeof asset.mimeType === 'string' ? asset.mimeType : null;
    let scanLimitExceeded = false;
    let corrupted = false;

    if ((width === null || height === null) && asset.bytes instanceof Uint8Array) {
      const scan = scanImageHeader(asset.bytes, { maxScanBytes });
      width = scan.width;
      height = scan.height;
      mimeType = scan.mimeType ?? mimeType;
      scanLimitExceeded = scan.scanLimitExceeded;
      corrupted = scan.corrupted;
    }

    let sha256 = typeof asset.sha256 === 'string' && SHA256_HEX_RE.test(asset.sha256) ? asset.sha256 : null;
    if (!sha256 && asset.bytes instanceof Uint8Array) sha256 = sha256Hex(asset.bytes);

    return {
      index: idx,
      id,
      page,
      asset,
      sha256,
      width,
      height,
      mimeType,
      scanLimitExceeded,
      corrupted,
      bbox: isPlainObject(asset.bbox)
        ? /** @type {{ x: number, y: number, w: number, h: number }} */ (asset.bbox)
        : null,
    };
  });

  const totalPages = Math.max(1, Number(opts.totalPages) || inferredPages);
  const repeatThreshold = Math.max(3, Math.ceil(0.15 * totalPages));

  /** @type {Map<string, Set<number>>} */
  const pagesByHash = new Map();
  /** @type {Map<string, Set<number>>} */
  const bgPagesByHash = new Map();
  for (const item of enriched) {
    if (!item.sha256) continue;
    if (!pagesByHash.has(item.sha256)) pagesByHash.set(item.sha256, new Set());
    pagesByHash.get(item.sha256).add(item.page);
    if (item.asset.isSlideBackground === true) {
      if (!bgPagesByHash.has(item.sha256)) bgPagesByHash.set(item.sha256, new Set());
      bgPagesByHash.get(item.sha256).add(item.page);
    }
  }

  const marginLogoIndices = new Set();
  const marginCandidates = enriched.filter((item) => isMarginCandidate(item.bbox));
  for (const item of marginCandidates) {
    const b1 = /** @type {{ x: number, y: number, w: number, h: number }} */ (item.bbox);
    const matchingPages = new Set([item.page]);
    for (const other of marginCandidates) {
      const b2 = /** @type {{ x: number, y: number, w: number, h: number }} */ (other.bbox);
      if (
        Math.abs(b1.x - b2.x) <= MARGIN_POS_TOLERANCE
        && Math.abs(b1.y - b2.y) <= MARGIN_POS_TOLERANCE
        && Math.abs(b1.w - b2.w) <= MARGIN_POS_TOLERANCE
        && Math.abs(b1.h - b2.h) <= MARGIN_POS_TOLERANCE
      ) {
        matchingPages.add(other.page);
      }
    }
    if (matchingPages.size >= MARGIN_MIN_PAGES) marginLogoIndices.add(item.index);
  }

  /** @type {Map<string, string>} */
  const firstIdByHash = new Map();

  return enriched.map((item) => {
    const base = {
      id: item.id,
      page: item.page,
      sha256: item.sha256,
      width: item.width,
      height: item.height,
      mimeType: item.mimeType,
      scanLimitExceeded: item.scanLimitExceeded,
      corrupted: item.corrupted,
      failOpen: false,
      duplicateOf: /** @type {string | null} */ (null),
      asset: item.asset,
    };

    if (item.sha256) {
      const distinctPages = pagesByHash.get(item.sha256)?.size ?? 0;
      const bgPages = bgPagesByHash.get(item.sha256)?.size ?? 0;
      if (distinctPages >= repeatThreshold || (item.asset.isSlideBackground === true && bgPages >= 2)) {
        return { ...base, keep: false, decision: 'decorative', reason: 'decorative:repeat-asset' };
      }
      const firstId = firstIdByHash.get(item.sha256);
      if (firstId) {
        return { ...base, keep: false, decision: 'duplicate', reason: 'duplicate:exact-sha256', duplicateOf: firstId };
      }
      firstIdByHash.set(item.sha256, item.id);
    }

    if (marginLogoIndices.has(item.index)) {
      return { ...base, keep: false, decision: 'decorative', reason: 'decorative:margin-logo' };
    }

    // Fail-open invariant: unknown dimensions NEVER become decorative:too-small or decorative:thin-strip
    if (item.width === null || item.height === null) {
      return { ...base, keep: true, decision: 'core-candidate', reason: 'fail-open:unknown-dimensions', failOpen: true };
    }

    const w = item.width;
    const h = item.height;
    const caption = typeof item.asset.caption === 'string' ? item.asset.caption.trim() : '';
    const hasCaptionPrefix = caption.length > 0 && CAPTION_PREFIX_RE.test(caption);
    const isEquation = item.asset.type === 'equation';
    const aspect = w / h;
    const isThinStrip = aspect > THIN_STRIP_MAX_ASPECT || aspect < THIN_STRIP_MIN_ASPECT;
    const isEquationStripExempt = (
      (aspect > THIN_STRIP_MAX_ASPECT && h >= EQUATION_STRIP_MIN_HEIGHT && h <= EQUATION_STRIP_MAX_HEIGHT)
      || isEquation
      || hasCaptionPrefix
    );

    if (isThinStrip) {
      return isEquationStripExempt
        ? { ...base, keep: true, decision: 'stage1a-pass', reason: 'exempt:equation-strip' }
        : { ...base, keep: false, decision: 'decorative', reason: 'decorative:thin-strip' };
    }

    const isTooSmall = Math.min(w, h) < SMALL_ICON_MIN_EDGE || (w * h) < SMALL_ICON_MIN_AREA;
    if (isTooSmall && !hasCaptionPrefix && !isEquation) {
      return { ...base, keep: false, decision: 'decorative', reason: 'decorative:too-small' };
    }

    return { ...base, keep: true, decision: 'stage1a-pass', reason: 'stage1a:pass' };
  });
}

/**
 * Compute 64-bit dHash (16-char lowercase hex) from a 9x8 RGBA (288B) or grayscale (72B) buffer.
 * @param {Uint8Array | Uint8ClampedArray} pixels9x8
 * @returns {string}
 */
export function computeDhash64(pixels9x8) {
  if (!(pixels9x8 instanceof Uint8Array) && !(pixels9x8 instanceof Uint8ClampedArray)) {
    throw new TypeError('computeDhash64 expects a Uint8Array or Uint8ClampedArray');
  }
  const isRgba = pixels9x8.length >= 9 * 8 * 4;
  if (!isRgba && pixels9x8.length < 9 * 8) {
    throw new RangeError('computeDhash64 requires at least 72 grayscale bytes or 288 RGBA bytes');
  }
  /** @param {number} x @param {number} y */
  const luma = (x, y) => {
    const idx = y * 9 + x;
    if (!isRgba) return pixels9x8[idx];
    const off = idx * 4;
    return 0.299 * pixels9x8[off] + 0.587 * pixels9x8[off + 1] + 0.114 * pixels9x8[off + 2];
  };
  let bits = 0n;
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      if (luma(x, y) > luma(x + 1, y)) bits |= 1n << BigInt(y * 8 + x);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

/**
 * Hamming distance (0..64) between two 64-bit dHash hex strings or BigInts.
 * @param {string | bigint} hashA
 * @param {string | bigint} hashB
 * @returns {number}
 */
export function dhashHammingDistance(hashA, hashB) {
  const a = typeof hashA === 'bigint' ? hashA : BigInt(`0x${String(hashA).replace(/^0x/i, '')}`);
  const b = typeof hashB === 'bigint' ? hashB : BigInt(`0x${String(hashB).replace(/^0x/i, '')}`);
  let diff = (a ^ b) & 0xffffffffffffffffn;
  let dist = 0;
  while (diff > 0n) {
    diff &= diff - 1n;
    dist += 1;
  }
  return dist;
}

/**
 * Progressive-build slide dedup (`[C50]`): adjacent pages (`page_{k+1} - page_k === 1`)
 * with `d_H <= tauDhash` retain the frame with highest `eNorm` (ties -> latest page),
 * marking prior frames `supersededBy`.
 * @template {{ id: string, page: number, dhash?: string | bigint | null, eNorm?: number | null, keep?: boolean, decision?: string, reason?: string }} T
 * @param {T[]} items
 * @param {{ tauDhash?: number }} [opts]
 * @returns {Array<T & { supersededBy: string | null, decision?: string, reason?: string }>}
 */
export function dedupProgressiveBuilds(items, { tauDhash = TUNED_VISION_DEFAULTS.tauDhash } = {}) {
  /** @type {Array<T & { supersededBy: string | null, decision?: string, reason?: string }>} */
  const list = items.map((item) => ({ ...item, supersededBy: null }));
  const eligible = list
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => item.keep !== false && item.dhash != null)
    .sort((a, b) => a.item.page - b.item.page || a.idx - b.idx);

  const visited = new Set();
  for (let i = 0; i < eligible.length; i += 1) {
    if (visited.has(i)) continue;
    const chain = [eligible[i]];
    visited.add(i);
    let tail = eligible[i];
    for (let j = i + 1; j < eligible.length; j += 1) {
      if (visited.has(j)) continue;
      const cand = eligible[j];
      if (cand.item.page === tail.item.page) continue;
      if (cand.item.page > tail.item.page + 1) break;
      if (dhashHammingDistance(/** @type {string | bigint} */ (tail.item.dhash), /** @type {string | bigint} */ (cand.item.dhash)) <= tauDhash) {
        chain.push(cand);
        visited.add(j);
        tail = cand;
      }
    }
    if (chain.length < 2) continue;
    let keeper = chain[0];
    for (let k = 1; k < chain.length; k += 1) {
      const curE = typeof chain[k].item.eNorm === 'number' ? chain[k].item.eNorm : -1;
      const bestE = typeof keeper.item.eNorm === 'number' ? keeper.item.eNorm : -1;
      if (curE > bestE || (curE === bestE && chain[k].item.page > keeper.item.page)) keeper = chain[k];
    }
    for (const member of chain) {
      if (member === keeper) continue;
      member.item.keep = false;
      member.item.supersededBy = keeper.item.id;
      member.item.decision = 'superseded';
      member.item.reason = 'stage1b:progressive-build-superseded';
    }
  }
  return list;
}

/**
 * 32x32 BT.601 luminance Shannon entropy normalized to `[0, 1]` (`K = 64`, `H_max = 6.0`).
 * @param {Uint8Array | Uint8ClampedArray} rgba32
 * @returns {number}
 */
export function computeHNormFromRgba32(rgba32) {
  if (!(rgba32 instanceof Uint8Array) && !(rgba32 instanceof Uint8ClampedArray)) {
    throw new TypeError('computeHNormFromRgba32 expects a Uint8Array or Uint8ClampedArray');
  }
  if (rgba32.length < 4096) throw new RangeError('computeHNormFromRgba32 requires 32*32*4 = 4096 RGBA bytes');
  const counts = new Uint32Array(64);
  for (let i = 0; i < 1024; i += 1) {
    const off = i * 4;
    const y = 0.299 * rgba32[off] + 0.587 * rgba32[off + 1] + 0.114 * rgba32[off + 2];
    counts[clamp(Math.floor(y / 4), 0, 63)] += 1;
  }
  let h = 0;
  for (let b = 0; b < 64; b += 1) {
    if (counts[b] > 0) {
      const p = counts[b] / 1024;
      h -= p * Math.log2(p);
    }
  }
  return clamp(h / 6.0, 0, 1);
}

/**
 * 3x3 Sobel strong-edge density over inner 30x30 pixels of a 32x32 RGBA buffer (`G > 0.25`, cap `0.35`).
 * @param {Uint8Array | Uint8ClampedArray} rgba32
 * @returns {number}
 */
export function computeENormFromRgba32(rgba32) {
  if (!(rgba32 instanceof Uint8Array) && !(rgba32 instanceof Uint8ClampedArray)) {
    throw new TypeError('computeENormFromRgba32 expects a Uint8Array or Uint8ClampedArray');
  }
  if (rgba32.length < 4096) throw new RangeError('computeENormFromRgba32 requires 32*32*4 = 4096 RGBA bytes');
  const gray = new Float64Array(1024);
  for (let i = 0; i < 1024; i += 1) {
    const off = i * 4;
    gray[i] = (0.299 * rgba32[off] + 0.587 * rgba32[off + 1] + 0.114 * rgba32[off + 2]) / 255;
  }
  let strong = 0;
  for (let y = 1; y <= 30; y += 1) {
    for (let x = 1; x <= 30; x += 1) {
      const tl = gray[(y - 1) * 32 + x - 1], tc = gray[(y - 1) * 32 + x], tr = gray[(y - 1) * 32 + x + 1];
      const ml = gray[y * 32 + x - 1], mr = gray[y * 32 + x + 1];
      const bl = gray[(y + 1) * 32 + x - 1], bc = gray[(y + 1) * 32 + x], br = gray[(y + 1) * 32 + x + 1];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      if (Math.hypot(gx, gy) > 0.25) strong += 1;
    }
  }
  return clamp((strong / 900) / 0.35, 0, 1);
}

/**
 * Piecewise normalized area score `A_norm` (`bbox == null` -> `0.50` neutral prior).
 * @param {{ x?: number, y?: number, w: number, h: number } | null | undefined} bbox
 * @returns {number}
 */
export function computeANorm(bbox) {
  if (bbox == null) return 0.5;
  const r = Number(bbox.w) * Number(bbox.h);
  if (!Number.isFinite(r) || r < 0.02) return 0;
  if (r < 0.05) return ((r - 0.02) / 0.03) * 0.5;
  if (r <= 0.85) return 1.0;
  return Math.max(0.2, 1.0 - ((r - 0.85) / 0.15) * 0.8);
}

/**
 * Composite visual structure score `V_composite ∈ {0, 0.5, 1.0}`.
 * @param {unknown} meta
 * @returns {0 | 0.5 | 1}
 */
export function computeVComposite(meta) {
  if (!meta || typeof meta !== 'object') return 0;
  const rec = /** @type {Record<string, unknown>} */ (meta);
  if (
    rec.hasCxnSp === true
    || (typeof rec.cxnSp === 'number' && rec.cxnSp >= 1)
    || rec.hasSmartArt === true
    || rec.hasChart === true
    || (Array.isArray(rec.omittedVisuals) && rec.omittedVisuals.length >= 2)
  ) return 1;
  if (rec.hasImages === true && rec.sparseText === true) return 0.5;
  return 0;
}

/**
 * Caption or ±1 paragraph reference indicator `B_caption ∈ {0, 1}`.
 * @param {{ caption?: string, contextBefore?: string, contextAfter?: string }} [input]
 * @returns {0 | 1}
 */
export function hasCaptionOrRef({ caption = '', contextBefore = '', contextAfter = '' } = {}) {
  if (typeof caption === 'string' && CAPTION_PREFIX_RE.test(caption.trim())) return 1;
  if (typeof contextBefore === 'string' && CONTEXT_REF_RE.test(contextBefore)) return 1;
  if (typeof contextAfter === 'string' && CONTEXT_REF_RE.test(contextAfter)) return 1;
  return 0;
}

/**
 * Composite information density score `S_info ∈ [0, 1]` (or `null` when headless).
 * @param {{ hNorm: number | null | undefined, eNorm: number | null | undefined, bCaption: number, aNorm: number, vComposite: number }} signals
 * @returns {number | null}
 */
export function computeSInfo({ hNorm, eNorm, bCaption, aNorm, vComposite }) {
  if (hNorm == null || eNorm == null || !Number.isFinite(hNorm) || !Number.isFinite(eNorm)) return null;
  return clamp(0.25 * hNorm + 0.30 * eNorm + 0.20 * bCaption + 0.15 * aNorm + 0.10 * vComposite, 0, 1);
}

/**
 * Stage 1B classifier with headless degradation (`H_norm = null, E_norm = null`).
 * @param {{ hNorm?: number | null, eNorm?: number | null, bCaption?: number, aNorm?: number, vComposite?: number, sInfo?: number | null, failOpen?: boolean }} signals
 * @param {{ sInfoLow?: number, sInfoHigh?: number }} [opts]
 */
export function classifyStage1B(signals, opts = {}) {
  const sInfoLow = opts.sInfoLow ?? TUNED_VISION_DEFAULTS.sInfoLow;
  const sInfoHigh = opts.sInfoHigh ?? TUNED_VISION_DEFAULTS.sInfoHigh;
  const bCaption = signals.bCaption ? 1 : 0;
  const vComposite = typeof signals.vComposite === 'number' ? signals.vComposite : 0;
  const aNorm = typeof signals.aNorm === 'number' ? signals.aNorm : 0.5;
  const hNorm = signals.hNorm ?? null;
  const eNorm = signals.eNorm ?? null;

  if (signals.failOpen === true && (hNorm === null || eNorm === null)) {
    return { decision: /** @type {'core-candidate'} */ ('core-candidate'), keep: true, needsTriage: false, sInfo: null, reason: 'fail-open:unknown-dimensions' };
  }

  const sInfo = typeof signals.sInfo === 'number' && Number.isFinite(signals.sInfo)
    ? signals.sInfo
    : computeSInfo({ hNorm, eNorm, bCaption, aNorm, vComposite });
  if (sInfo === null || hNorm === null || eNorm === null) {
    return (bCaption === 1 || vComposite >= 0.5)
      ? { decision: /** @type {'core-candidate'} */ ('core-candidate'), keep: true, needsTriage: false, sInfo: null, reason: 'headless:promote-core' }
      : { decision: /** @type {'triage-gray'} */ ('triage-gray'), keep: true, needsTriage: true, sInfo: null, reason: 'headless:triage-gray' };
  }

  if (sInfo < sInfoLow && bCaption === 0) {
    return { decision: /** @type {'decorative'} */ ('decorative'), keep: false, needsTriage: false, sInfo, reason: 'stage1b:low-sinfo' };
  }
  if (sInfo >= sInfoHigh || (bCaption === 1 && eNorm >= 0.15)) {
    return { decision: /** @type {'core-candidate'} */ ('core-candidate'), keep: true, needsTriage: false, sInfo, reason: 'stage1b:high-sinfo' };
  }
  return { decision: /** @type {'triage-gray'} */ ('triage-gray'), keep: true, needsTriage: true, sInfo, reason: 'stage1b:triage-gray' };
}

/**
 * Select Top-K candidates via `'chapter-stratified'` round-robin or `'global'` ranking.
 * @template {{ id?: string, page?: number, chapter?: string, section?: string, sInfo?: number | null, keep?: boolean }} T
 * @param {T[]} items
 * @param {{ topK?: number, policy?: 'chapter-stratified' | 'global' }} [opts]
 * @returns {T[]}
 */
export function selectChapterStratifiedTopK(items, {
  topK = TUNED_VISION_DEFAULTS.defaultTopK,
  policy = TUNED_VISION_DEFAULTS.topKPolicy,
} = {}) {
  const candidates = (Array.isArray(items) ? items : []).filter((item) => item.keep !== false);
  const limit = Math.max(0, Math.trunc(Number(topK) || 0));
  if (limit === 0) return [];
  if (candidates.length <= limit) return [...candidates];

  /** @param {T} a @param {T} b */
  const scoreDesc = (a, b) => {
    const sa = typeof a.sInfo === 'number' ? a.sInfo : 0.5;
    const sb = typeof b.sInfo === 'number' ? b.sInfo : 0.5;
    if (sb !== sa) return sb - sa;
    return (a.page ?? 0) - (b.page ?? 0) || String(a.id ?? '').localeCompare(String(b.id ?? ''));
  };

  if (policy === 'global') return [...candidates].sort(scoreDesc).slice(0, limit);

  /** @type {Map<string, T[]>} */
  const buckets = new Map();
  for (const item of candidates) {
    const key = String(item.chapter || item.section || 'default');
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  }
  for (const bucket of buckets.values()) bucket.sort(scoreDesc);

  /** @type {T[]} */
  const selected = [];
  const chapterBuckets = [...buckets.values()];
  let round = 0;
  while (selected.length < limit) {
    let added = false;
    for (const bucket of chapterBuckets) {
      if (round < bucket.length) {
        selected.push(bucket[round]);
        added = true;
        if (selected.length >= limit) break;
      }
    }
    if (!added) break;
    round += 1;
  }
  return selected;
}

/**
 * Full Stage 1 pipeline: Stage 1A + Stage 1B + progressive-build dedup + optional Top-K cap.
 * @param {Array<Record<string, unknown>>} assets
 * @param {{
 *   totalPages?: number,
 *   maxHeaderScanBytes?: number,
 *   imageSignalPort?: { detectSignals: (input: { bytes: Uint8Array, mimeType?: string }) => Promise<Record<string, unknown>> } | null,
 *   tauDhash?: number,
 *   sInfoLow?: number,
 *   sInfoHigh?: number,
 *   topK?: number | null,
 *   topKPolicy?: 'chapter-stratified' | 'global',
 * }} [opts]
 */
export async function filterAssetsStage1(assets, opts = {}) {
  const stage1a = runStage1A(assets, { totalPages: opts.totalPages, maxHeaderScanBytes: opts.maxHeaderScanBytes });

  const enriched = [];
  for (const entry of stage1a) {
    if (!entry.keep) {
      enriched.push({ ...entry, hNorm: null, eNorm: null, bCaption: 0, aNorm: 0.5, vComposite: 0, sInfo: null, dhash: null, needsTriage: false });
      continue;
    }
    const raw = entry.asset;
    let hNorm = typeof raw.hNorm === 'number' ? raw.hNorm : null;
    let eNorm = typeof raw.eNorm === 'number' ? raw.eNorm : null;
    let dhash = typeof raw.dhash === 'string' || typeof raw.dhash === 'bigint' ? raw.dhash : null;

    if ((hNorm === null || eNorm === null) && (raw.rgba32 instanceof Uint8Array || raw.rgba32 instanceof Uint8ClampedArray)) {
      hNorm = computeHNormFromRgba32(raw.rgba32);
      eNorm = computeENormFromRgba32(raw.rgba32);
    }
    if (dhash === null && (raw.rgba9x8 instanceof Uint8Array || raw.rgba9x8 instanceof Uint8ClampedArray)) {
      dhash = computeDhash64(raw.rgba9x8);
    }
    if ((hNorm === null || eNorm === null) && opts.imageSignalPort && raw.bytes instanceof Uint8Array) {
      const sig = await opts.imageSignalPort.detectSignals({ bytes: raw.bytes, mimeType: entry.mimeType ?? undefined });
      if (sig && typeof sig === 'object') {
        if (typeof sig.colorEntropy === 'number' && Number.isFinite(sig.colorEntropy)) hNorm = clamp(sig.colorEntropy, 0, 1);
        if (typeof sig.edgeDensity === 'number' && Number.isFinite(sig.edgeDensity)) eNorm = clamp(sig.edgeDensity, 0, 1);
        if (dhash === null && (typeof sig.dhash === 'string' || typeof sig.dhash === 'bigint')) dhash = sig.dhash;
      }
    }

    const bCaption = hasCaptionOrRef({
      caption: typeof raw.caption === 'string' ? raw.caption : '',
      contextBefore: typeof raw.contextBefore === 'string' ? raw.contextBefore : '',
      contextAfter: typeof raw.contextAfter === 'string' ? raw.contextAfter : '',
    });
    const aNorm = computeANorm(isPlainObject(raw.bbox) ? /** @type {{ w: number, h: number }} */ (raw.bbox) : null);
    const vComposite = computeVComposite(isPlainObject(raw.pageMeta) ? raw.pageMeta : raw);

    enriched.push({
      ...entry,
      chapter: typeof raw.chapter === 'string' ? raw.chapter : undefined,
      section: typeof raw.section === 'string' ? raw.section : undefined,
      hNorm,
      eNorm,
      bCaption,
      aNorm,
      vComposite,
      dhash,
      sInfo: /** @type {number | null} */ (null),
      needsTriage: false,
    });
  }

  const deduped = dedupProgressiveBuilds(enriched, { tauDhash: opts.tauDhash });
  const classified = deduped.map((item) => {
    if (!item.keep) return item;
    return { ...item, ...classifyStage1B(item, { sInfoLow: opts.sInfoLow, sInfoHigh: opts.sInfoHigh }) };
  });

  const keptPool = classified.filter((item) => item.keep);
  const selected = opts.topK != null
    ? selectChapterStratifiedTopK(keptPool, { topK: opts.topK, policy: opts.topKPolicy })
    : keptPool;

  return {
    items: classified,
    selected,
    kept: keptPool,
    coreCandidates: classified.filter((item) => item.decision === 'core-candidate'),
    triage: classified.filter((item) => item.decision === 'triage-gray'),
    decorative: classified.filter((item) => item.decision === 'decorative'),
    superseded: classified.filter((item) => item.decision === 'superseded'),
  };
}
