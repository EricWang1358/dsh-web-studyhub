// @ts-check
/* Pure unidirectional contracts and error taxonomy for Luxury Vision leaf modules.
   Zero reverse dependencies: never imports lib/contexts/*, lib/jobs/*, ui/*, or Node I/O. */

/**
 * Canonical machine-readable error codes for Vision runtime, cache, extraction, and access boundaries.
 * Single source of truth aligned with 04-architecture-runtime-refactor.md §3.1.
 */
export const VISION_ERROR_CODES = Object.freeze([
  'VISION_UNSUPPORTED',
  'VISION_DISABLED_BY_FLAG',
  'VISION_BUDGET_EXCEEDED',
  'IMAGE_PAYLOAD_REJECTED',
  'VISION_RATE_LIMITED',
  'VISION_TIMEOUT',
  'VISION_CIRCUIT_OPEN',
  'ORIGINAL_UNAVAILABLE',
  'UNRENDERABLE_HEADLESS',
  'CORRUPT_IR_CACHE',
  'UNSUPPORTED_IR_VERSION',
  'RERUN_CONFLICT',
  'ASSET_ACCESS_DENIED',
]);

/** @typedef {(typeof VISION_ERROR_CODES)[number]} VisionErrorCode */

const VISION_ERROR_CODE_SET = new Set(VISION_ERROR_CODES);

/**
 * Create a coded Error carrying a verified `VisionErrorCode` and optional structured metadata.
 * @param {VisionErrorCode} code
 * @param {string} message
 * @param {Record<string, unknown>} [extra]
 * @returns {Error & { code: VisionErrorCode } & Record<string, unknown>}
 */
export function createVisionError(code, message, extra = {}) {
  if (!VISION_ERROR_CODE_SET.has(code)) {
    throw new TypeError(`Unknown VisionErrorCode: ${String(code)}`);
  }
  return Object.assign(new Error(message), extra, { code });
}

/**
 * Verify that `port` is a non-null object implementing every method in `requiredMethods`.
 * @param {unknown} port
 * @param {string} portName
 * @param {readonly string[]} requiredMethods
 */
export function assertPort(port, portName, requiredMethods) {
  if (!port || typeof port !== 'object') {
    throw new TypeError(`${portName} must be an object`);
  }
  const record = /** @type {Record<string, unknown>} */ (port);
  const missing = requiredMethods.filter((method) => typeof record[method] !== 'function');
  if (missing.length > 0) {
    throw new TypeError(`${portName} is missing required method(s): ${missing.join(', ')}`);
  }
}

/** @typedef {{ width: number | null, height: number | null, mimeType?: string | null, edgeDensity?: number, colorEntropy?: number, textCoverage?: number }} ImageSignalResult */

/**
 * Pure image signal detection port (Stage 1A/1B pixel/header metadata without coupling to a host implementation).
 * @typedef {{
 *   detectSignals: (input: { bytes: Uint8Array, mimeType?: string }) => Promise<ImageSignalResult>,
 *   dispose?: () => Promise<void> | void,
 * }} ImageSignalPort
 */

export const IMAGE_SIGNAL_PORT_METHODS = Object.freeze(['detectSignals']);

/**
 * Wrap and validate an `ImageSignalPort` implementation behind a frozen contract facade.
 * @param {ImageSignalPort} impl
 * @returns {Readonly<ImageSignalPort>}
 */
export function createImageSignalPort(impl) {
  assertPort(impl, 'ImageSignalPort', IMAGE_SIGNAL_PORT_METHODS);
  return Object.freeze({
    detectSignals: (input) => impl.detectSignals(input),
    ...(typeof impl.dispose === 'function' ? { dispose: () => impl.dispose?.() } : {}),
  });
}

/** @typedef {{ page: number, maxEdge?: number, format?: 'image/jpeg' | 'image/png' | 'image/webp', quality?: number, regionBbox?: { x: number, y: number, w: number, h: number } }} RasterRenderRequest */
/** @typedef {{ bytes: Uint8Array, mimeType: string, width: number, height: number, undecoded?: number }} RasterRenderResult */
/** @typedef {{ canRenderPdf: boolean, canRenderRegion?: boolean, backend: 'browser-canvas' | 'cli' | 'headless-xobject' | 'none' }} PageRasterCapabilities */

/**
 * Page rasterization port implemented by browser/WebView canvas or headless CLI adapters.
 * @typedef {{
 *   capabilities: () => PageRasterCapabilities,
 *   renderPage: (request: RasterRenderRequest) => Promise<RasterRenderResult | null>,
 *   renderRegion?: (request: RasterRenderRequest) => Promise<RasterRenderResult | null>,
 *   dispose?: () => Promise<void> | void,
 * }} PageRasterPort
 */

export const PAGE_RASTER_PORT_METHODS = Object.freeze(['capabilities', 'renderPage']);

/**
 * Wrap and validate a `PageRasterPort` implementation behind a frozen contract facade.
 * @param {PageRasterPort} impl
 * @returns {Readonly<PageRasterPort>}
 */
export function createPageRasterPort(impl) {
  assertPort(impl, 'PageRasterPort', PAGE_RASTER_PORT_METHODS);
  return Object.freeze({
    capabilities: () => impl.capabilities(),
    renderPage: (request) => impl.renderPage(request),
    ...(typeof impl.renderRegion === 'function' ? { renderRegion: (request) => impl.renderRegion?.(request) ?? Promise.resolve(null) } : {}),
    ...(typeof impl.dispose === 'function' ? { dispose: () => impl.dispose?.() } : {}),
  });
}

/**
 * Vision IR and cached raster asset store port (implemented by `lib/vision/asset-cache.js`).
 * @typedef {{
 *   getIr: (cacheKey: string) => Promise<Record<string, unknown> | null>,
 *   putIr: (cacheKey: string, payload: Record<string, unknown>) => Promise<{ path: string, bytes: number }>,
 *   deleteIr: (cacheKey: string) => Promise<boolean>,
 *   getAsset: (sha256: string) => Promise<{ bytes: Uint8Array, mimeType: string, ext: string, path: string } | null>,
 *   putAsset: (bytes: Uint8Array) => Promise<{ sha256: string, mimeType: string, ext: string, path: string, bytes: number }>,
 *   prune: () => Promise<{ evicted: number, skipped: number, totalBytes: number }>,
 *   stats: () => Promise<{ cacheRoot: string, totalBytes: number, maxBytes: number, entryCount: number }>,
 * }} VisionAssetStorePort
 */

export const VISION_ASSET_STORE_PORT_METHODS = Object.freeze([
  'getIr',
  'putIr',
  'deleteIr',
  'getAsset',
  'putAsset',
  'prune',
  'stats',
]);

/**
 * Wrap and validate a `VisionAssetStorePort` implementation behind a frozen contract facade.
 * @param {VisionAssetStorePort} impl
 * @returns {Readonly<VisionAssetStorePort>}
 */
export function createVisionAssetStorePort(impl) {
  assertPort(impl, 'VisionAssetStorePort', VISION_ASSET_STORE_PORT_METHODS);
  return Object.freeze({
    getIr: (cacheKey) => impl.getIr(cacheKey),
    putIr: (cacheKey, payload) => impl.putIr(cacheKey, payload),
    deleteIr: (cacheKey) => impl.deleteIr(cacheKey),
    getAsset: (sha256) => impl.getAsset(sha256),
    putAsset: (bytes) => impl.putAsset(bytes),
    prune: () => impl.prune(),
    stats: () => impl.stats(),
  });
}
