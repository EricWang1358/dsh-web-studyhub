// @ts-check
/* Pure JS multi-vendor image token estimator and M6 normalized token metric (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero hardcoded USD prices.
   Aligned with docs/plans/luxury-image-recognition/02-algo-eval-tuning.md §3.2 (M6). */

import { TUNED_VISION_DEFAULTS } from './tuned-defaults.js';

export const VISION_TOKEN_PROVIDERS = Object.freeze(['gemini', 'openai', 'anthropic']);

/**
 * M6 normalized token weights:
 * NormTok/100p = (uncachedIn + 0.1 * cacheRead + 4 * (visibleOut + reasoningTokens)) / pages * 100
 */
export const NORMALIZED_TOKEN_WEIGHTS = Object.freeze({
  uncachedIn: 1,
  cacheRead: 0.1,
  visibleOut: 4,
  reasoningTokens: 4,
});

const OPENAI_LOW_DETAIL_TOKENS = 85;
const OPENAI_BASE_TOKENS = 85;
const OPENAI_TILE_TOKENS = 170;
const OPENAI_MAX_BOX = 2048;
const OPENAI_SHORT_SIDE_CAP = 768;
const OPENAI_TILE_SIZE = 512;

const GEMINI_SMALL_EDGE = 384;
const GEMINI_TILE_SIZE = 768;
const GEMINI_TILE_TOKENS = 258;

const ANTHROPIC_MAX_EDGE = 1568;
const ANTHROPIC_MAX_PIXELS = 1_150_000;
const ANTHROPIC_PIXELS_PER_TOKEN = 750;
const ANTHROPIC_LOW_EDGE = 512;

/**
 * Normalize a provider/model hint to one of `'gemini' | 'openai' | 'anthropic'`.
 * Unknown custom providers fall back to `'openai'` tile estimation.
 * @param {unknown} provider
 * @returns {'gemini' | 'openai' | 'anthropic'}
 */
export function normalizeVisionProvider(provider) {
  const raw = String(provider ?? 'openai').trim().toLowerCase();
  if (raw.includes('gemini') || raw.includes('google') || raw.includes('vertex')) return 'gemini';
  if (raw.includes('anthropic') || raw.includes('claude')) return 'anthropic';
  return 'openai';
}

/**
 * Downscale `(width, height)` so the longest edge does not exceed `resolutionEdge`.
 * Never upscales. When `resolutionEdge` is `'native'`, `null`, `undefined`, or `<= 0`, returns original dimensions.
 * @param {number} width
 * @param {number} height
 * @param {number | 'native' | null | undefined} [resolutionEdge]
 * @returns {{ width: number, height: number }}
 */
export function scaleDimensionsToMaxEdge(width, height, resolutionEdge) {
  const w = Math.max(1, Math.round(Number(width)));
  const h = Math.max(1, Math.round(Number(height)));
  if (resolutionEdge === 'native' || resolutionEdge == null) return { width: w, height: h };
  const cap = Number(resolutionEdge);
  if (!Number.isFinite(cap) || cap <= 0) return { width: w, height: h };
  const maxSide = Math.max(w, h);
  if (maxSide <= cap) return { width: w, height: h };
  const ratio = cap / maxSide;
  return {
    width: Math.max(1, Math.round(w * ratio)),
    height: Math.max(1, Math.round(h * ratio)),
  };
}

/**
 * Estimate image input tokens with effective dimensions and tile breakdown.
 * @param {{
 *   provider?: string,
 *   width?: number | null,
 *   height?: number | null,
 *   resolutionEdge?: number | 'native' | null,
 *   detail?: 'low' | 'high' | 'auto',
 * }} [input]
 * @returns {{
 *   provider: 'gemini' | 'openai' | 'anthropic',
 *   tokens: number,
 *   effectiveWidth: number,
 *   effectiveHeight: number,
 *   tiles: number,
 * }}
 */
export function estimateImageTokensDetailed({
  provider = 'openai',
  width,
  height,
  resolutionEdge = TUNED_VISION_DEFAULTS.resolutionEdge,
  detail = 'high',
} = {}) {
  const resolvedProvider = normalizeVisionProvider(provider);
  const normalizedDetail = detail === 'low' ? 'low' : 'high';
  const fallbackEdge = normalizedDetail === 'low'
    ? 512
    : (typeof resolutionEdge === 'number' && Number.isFinite(resolutionEdge) && resolutionEdge > 0
      ? resolutionEdge
      : TUNED_VISION_DEFAULTS.resolutionEdge);

  const validW = typeof width === 'number' && Number.isFinite(width) && width > 0 ? width : fallbackEdge;
  const validH = typeof height === 'number' && Number.isFinite(height) && height > 0 ? height : fallbackEdge;

  const scaled = scaleDimensionsToMaxEdge(validW, validH, resolutionEdge);
  let effW = scaled.width;
  let effH = scaled.height;

  if (resolvedProvider === 'openai') {
    if (normalizedDetail === 'low') {
      return {
        provider: 'openai',
        tokens: OPENAI_LOW_DETAIL_TOKENS,
        effectiveWidth: effW,
        effectiveHeight: effH,
        tiles: 1,
      };
    }
    const fitBox = scaleDimensionsToMaxEdge(effW, effH, OPENAI_MAX_BOX);
    effW = fitBox.width;
    effH = fitBox.height;
    const minSide = Math.min(effW, effH);
    if (minSide > OPENAI_SHORT_SIDE_CAP) {
      const ratio = OPENAI_SHORT_SIDE_CAP / minSide;
      effW = Math.max(1, Math.round(effW * ratio));
      effH = Math.max(1, Math.round(effH * ratio));
    }
    const tiles = Math.ceil(effW / OPENAI_TILE_SIZE) * Math.ceil(effH / OPENAI_TILE_SIZE);
    return {
      provider: 'openai',
      tokens: OPENAI_BASE_TOKENS + tiles * OPENAI_TILE_TOKENS,
      effectiveWidth: effW,
      effectiveHeight: effH,
      tiles,
    };
  }

  if (resolvedProvider === 'gemini') {
    if (normalizedDetail === 'low' || (effW <= GEMINI_SMALL_EDGE && effH <= GEMINI_SMALL_EDGE)) {
      return {
        provider: 'gemini',
        tokens: GEMINI_TILE_TOKENS,
        effectiveWidth: effW,
        effectiveHeight: effH,
        tiles: 1,
      };
    }
    const tiles = Math.ceil(effW / GEMINI_TILE_SIZE) * Math.ceil(effH / GEMINI_TILE_SIZE);
    return {
      provider: 'gemini',
      tokens: tiles * GEMINI_TILE_TOKENS,
      effectiveWidth: effW,
      effectiveHeight: effH,
      tiles,
    };
  }

  // Anthropic Claude vision estimation: max edge 1568, max ~1.15MP, ceil(pixels / 750)
  if (normalizedDetail === 'low') {
    const lowFit = scaleDimensionsToMaxEdge(effW, effH, ANTHROPIC_LOW_EDGE);
    effW = lowFit.width;
    effH = lowFit.height;
  }
  const edgeFit = scaleDimensionsToMaxEdge(effW, effH, ANTHROPIC_MAX_EDGE);
  effW = edgeFit.width;
  effH = edgeFit.height;
  const pixels = effW * effH;
  if (pixels > ANTHROPIC_MAX_PIXELS) {
    const ratio = Math.sqrt(ANTHROPIC_MAX_PIXELS / pixels);
    effW = Math.max(1, Math.round(effW * ratio));
    effH = Math.max(1, Math.round(effH * ratio));
  }
  const tokens = Math.max(1, Math.ceil((effW * effH) / ANTHROPIC_PIXELS_PER_TOKEN));
  return {
    provider: 'anthropic',
    tokens,
    effectiveWidth: effW,
    effectiveHeight: effH,
    tiles: 1,
  };
}

/**
 * Pure JS multi-vendor (Gemini / OpenAI / Anthropic) image input token estimator.
 * @param {{
 *   provider?: string,
 *   width?: number | null,
 *   height?: number | null,
 *   resolutionEdge?: number | 'native' | null,
 *   detail?: 'low' | 'high' | 'auto',
 * }} [input]
 * @returns {number}
 */
export function estimateImageTokens(input = {}) {
  return estimateImageTokensDetailed(input).tokens;
}

/**
 * Estimate combined image tokens for `dual-view` (`crop@resolutionEdge + fullPage@pageEdge`).
 * @param {{
 *   provider?: string,
 *   cropWidth?: number | null,
 *   cropHeight?: number | null,
 *   pageWidth?: number | null,
 *   pageHeight?: number | null,
 *   resolutionEdge?: number | 'native' | null,
 *   pageEdge?: number,
 *   detail?: 'low' | 'high' | 'auto',
 * }} [input]
 * @returns {number}
 */
export function estimateDualViewImageTokens({
  provider = 'openai',
  cropWidth,
  cropHeight,
  pageWidth,
  pageHeight,
  resolutionEdge = TUNED_VISION_DEFAULTS.resolutionEdge,
  pageEdge = 512,
  detail = 'high',
} = {}) {
  const cropTokens = estimateImageTokens({
    provider,
    width: cropWidth,
    height: cropHeight,
    resolutionEdge,
    detail,
  });
  const pageTokens = estimateImageTokens({
    provider,
    width: pageWidth,
    height: pageHeight,
    resolutionEdge: pageEdge,
    detail: 'low',
  });
  return cropTokens + pageTokens;
}

/**
 * Assert a non-negative finite token count.
 * @param {unknown} value
 * @param {string} name
 * @returns {number}
 */
function assertTokenCount(value, name) {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number`);
  }
  return value;
}

/**
 * Compute raw weighted normalized tokens (explicitly including `reasoningTokens`, zero USD prices).
 * Formula: `uncachedIn + 0.1 * cacheRead + 4 * (visibleOut + reasoningTokens)`
 * @param {{
 *   uncachedIn?: number,
 *   cacheRead?: number,
 *   visibleOut?: number,
 *   reasoningTokens?: number,
 * }} [usage]
 * @returns {number}
 */
export function computeNormalizedTokens({
  uncachedIn = 0,
  cacheRead = 0,
  visibleOut = 0,
  reasoningTokens = 0,
} = {}) {
  const uIn = assertTokenCount(uncachedIn, 'uncachedIn');
  const cRead = assertTokenCount(cacheRead, 'cacheRead');
  const vOut = assertTokenCount(visibleOut, 'visibleOut');
  const rTok = assertTokenCount(reasoningTokens, 'reasoningTokens');
  return (
    uIn * NORMALIZED_TOKEN_WEIGHTS.uncachedIn
    + cRead * NORMALIZED_TOKEN_WEIGHTS.cacheRead
    + vOut * NORMALIZED_TOKEN_WEIGHTS.visibleOut
    + rTok * NORMALIZED_TOKEN_WEIGHTS.reasoningTokens
  );
}

/**
 * M6 normalized token cost per 100 pages:
 * `(uncachedIn + 0.1 * cacheRead + 4 * (visibleOut + reasoningTokens)) / pages * 100`
 * Pure token metric, explicit `reasoningTokens`, zero hardcoded USD prices.
 * @param {{
 *   uncachedIn?: number,
 *   cacheRead?: number,
 *   visibleOut?: number,
 *   reasoningTokens?: number,
 *   pages: number,
 * }} input
 * @returns {number}
 */
export function computeNormalizedTokensPer100Pages({
  uncachedIn = 0,
  cacheRead = 0,
  visibleOut = 0,
  reasoningTokens = 0,
  pages,
}) {
  if (typeof pages !== 'number' || !Number.isFinite(pages) || pages <= 0) {
    throw new RangeError('pages must be a positive finite number');
  }
  const normalized = computeNormalizedTokens({ uncachedIn, cacheRead, visibleOut, reasoningTokens });
  return (normalized / pages) * 100;
}
