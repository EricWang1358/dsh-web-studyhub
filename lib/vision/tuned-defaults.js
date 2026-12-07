// @ts-check
/* Single-source locked hyperparameters for Luxury Vision (Phase 0.5).
   Pure browser-safe leaf module: zero Node built-ins, zero lib/contexts/*, lib/jobs/*, or ui/* imports.
   Aligned with docs/plans/luxury-image-recognition/02-algo-eval-tuning.md §3.3. */

/**
 * @typedef {{
 *   maxNodesWithoutCrop: number,
 *   minBranchesForCrop: number,
 *   minConfidenceWithoutCrop: number,
 * }} ExpCSecondaryThresholds
 *
 * @typedef {{
 *   arm: 'exp-b' | 'exp-c',
 *   resolutionEdge: 768 | 1024 | 1536,
 *   viewMode: 'dual-view' | 'crop-only' | 'full-page',
 *   contextParagraphs: 0 | 1 | 2 | 4,
 *   tauDhash: number,
 *   sInfoLow: number,
 *   sInfoHigh: number,
 *   triageBatchMode: 'single-512px-low' | '2x2-contact-sheet',
 *   triageMinConfidence: number,
 *   routingPolicy: 'r1' | 'r2' | 'r3',
 *   stage1ReasoningEffort: 'low' | 'medium',
 *   topKPolicy: 'chapter-stratified' | 'global',
 *   defaultTopK: number,
 *   expCSecondaryThresholds: Readonly<ExpCSecondaryThresholds>,
 *   maxCropsPerPortion: number,
 *   maxHeaderScanBytes: number,
 * }} TunedVisionDefaults
 */

/** @type {Readonly<TunedVisionDefaults>} */
export const TUNED_VISION_DEFAULTS = Object.freeze({
  arm: 'exp-c',
  resolutionEdge: 1024,
  viewMode: 'dual-view',
  contextParagraphs: 2,
  tauDhash: 6,
  sInfoLow: 0.22,
  sInfoHigh: 0.55,
  triageBatchMode: 'single-512px-low',
  triageMinConfidence: 0.65,
  routingPolicy: 'r2',
  stage1ReasoningEffort: 'low',
  topKPolicy: 'chapter-stratified',
  defaultTopK: 40,
  expCSecondaryThresholds: Object.freeze({
    maxNodesWithoutCrop: 8,
    minBranchesForCrop: 3,
    minConfidenceWithoutCrop: 0.85,
  }),
  maxCropsPerPortion: 2,
  maxHeaderScanBytes: 65536,
});

/**
 * Return a frozen vision config by merging optional partial overrides onto `TUNED_VISION_DEFAULTS`.
 * @param {Partial<Omit<TunedVisionDefaults, 'expCSecondaryThresholds'>> & {
 *   expCSecondaryThresholds?: Partial<ExpCSecondaryThresholds>,
 * }} [overrides]
 * @returns {Readonly<TunedVisionDefaults>}
 */
export function resolveTunedVisionConfig(overrides = {}) {
  if (!overrides || typeof overrides !== 'object') return TUNED_VISION_DEFAULTS;
  const secondary = overrides.expCSecondaryThresholds && typeof overrides.expCSecondaryThresholds === 'object'
    ? Object.freeze({ ...TUNED_VISION_DEFAULTS.expCSecondaryThresholds, ...overrides.expCSecondaryThresholds })
    : TUNED_VISION_DEFAULTS.expCSecondaryThresholds;
  return Object.freeze({
    ...TUNED_VISION_DEFAULTS,
    ...overrides,
    expCSecondaryThresholds: secondary,
  });
}

/**
 * Deterministic canonical JSON serializer (recursively sorted object keys) shared across
 * Fast-Path 0 and VLM extract-IR baseline digests (`02-algo-eval-tuning.md §2.2`).
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const rec = /** @type {Record<string, unknown>} */ (value);
  const keys = Object.keys(rec).filter((k) => rec[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(',')}}`;
}
