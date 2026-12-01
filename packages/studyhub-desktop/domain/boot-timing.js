// @ts-check

/**
 * Pure cold-start phase telemetry for StudyHub Desktop.
 * Whitelists fixed numeric phase keys only (zero PII, zero paths, zero Node imports).
 */

/** @typedef {'windowReadyMs' | 'handshakeReceivedMs' | 'serverListeningMs' | 'importsLoadedMs' | 'hostReadyMs' | 'sidecarReadyMs' | 'i18nReadyMs' | 'bootstrapReadyMs' | 'bootMetaReadyMs' | 'appMountedMs' | 'firstInteractiveMs'} BootMetricKey */

/** @type {readonly BootMetricKey[]} */
export const SIDECAR_BOOT_KEYS = Object.freeze([
  'handshakeReceivedMs',
  'serverListeningMs',
  'importsLoadedMs',
  'hostReadyMs',
  'sidecarReadyMs',
]);

/** @type {readonly BootMetricKey[]} */
export const FRONTEND_BOOT_KEYS = Object.freeze([
  'windowReadyMs',
  'i18nReadyMs',
  'bootstrapReadyMs',
  'bootMetaReadyMs',
  'appMountedMs',
  'firstInteractiveMs',
]);

/** @type {readonly BootMetricKey[]} */
export const BOOT_METRIC_KEYS = Object.freeze([
  'windowReadyMs',
  'handshakeReceivedMs',
  'serverListeningMs',
  'importsLoadedMs',
  'hostReadyMs',
  'sidecarReadyMs',
  'i18nReadyMs',
  'bootstrapReadyMs',
  'bootMetaReadyMs',
  'appMountedMs',
  'firstInteractiveMs',
]);

const ALLOWED_KEYS = new Set(/** @type {readonly string[]} */ (BOOT_METRIC_KEYS));

/**
 * Convert a raw duration into a nonnegative integer ms, or null if invalid/skewed.
 * @param {unknown} value
 * @returns {number | null}
 */
function sanitizeMs(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.round(value);
}

/**
 * Sanitize an untrusted timing record down to whitelisted nonnegative integer phase durations.
 * @param {unknown} input
 * @returns {Partial<Record<BootMetricKey, number>>}
 */
export function summarizeBootTimings(input) {
  /** @type {Record<string, number>} */
  const out = {};
  if (!input || typeof input !== 'object') return Object.freeze(out);
  const source = /** @type {Record<string, unknown>} */ (input);
  for (const key of BOOT_METRIC_KEYS) {
    const ms = sanitizeMs(source[key]);
    if (ms !== null) out[key] = ms;
  }
  return Object.freeze(out);
}

/**
 * Format a compact, PII-free stderr profile line for `STUDYHUB_BOOT_PROFILE=1`.
 * @param {unknown} input
 * @returns {string}
 */
export function formatBootProfileLine(input) {
  const clean = /** @type {Record<string, number>} */ (summarizeBootTimings(input));
  const parts = BOOT_METRIC_KEYS
    .filter((key) => typeof clean[key] === 'number')
    .map((key) => `${key}=${clean[key]}`);
  return `[studyhub-desktop] boot-profile ${parts.join(' ')}`.trim();
}

/**
 * Create an attempt-guarded monotonic boot phase timer.
 * Drops stale-attempt writes, unknown keys, and negative clock skew.
 * @param {{ now?: () => number, attempt?: number, originMs?: number }} [options]
 */
export function createBootTimer({ now = () => Date.now(), attempt = 0, originMs } = {}) {
  let currentAttempt = attempt;
  let origin = typeof originMs === 'number' && Number.isFinite(originMs) ? originMs : now();
  /** @type {Record<string, number>} */
  let recorded = {};

  /**
   * @param {number | undefined} expected
   * @returns {boolean}
   */
  const matchesAttempt = (expected) => expected === undefined || expected === currentAttempt;

  /**
   * Record a single whitelisted phase delta relative to this attempt's origin.
   * First valid mark per phase wins within an attempt.
   * @param {string} phase
   * @param {{ attempt?: number, at?: number }} [meta]
   * @returns {number | null}
   */
  function mark(phase, meta = {}) {
    if (!ALLOWED_KEYS.has(phase) || !matchesAttempt(meta.attempt)) return null;
    if (Object.hasOwn(recorded, phase)) return recorded[phase];
    const timestamp = typeof meta.at === 'number' ? meta.at : now();
    const delta = sanitizeMs(timestamp - origin);
    if (delta === null) return null;
    recorded[phase] = delta;
    return delta;
  }

  /**
   * Merge whitelisted external timings (e.g., sidecar or native window timings) into this attempt.
   * @param {unknown} partial
   * @param {{ attempt?: number }} [meta]
   */
  function merge(partial, meta = {}) {
    if (!matchesAttempt(meta.attempt)) return;
    const clean = /** @type {Record<string, number>} */ (summarizeBootTimings(partial));
    for (const key of Object.keys(clean)) {
      if (!Object.hasOwn(recorded, key)) recorded[key] = clean[key];
    }
  }

  /**
   * Clear prior attempt timings and start a fresh attempt (e.g., on boot retry).
   * @param {number} nextAttempt
   * @param {number} [nextOriginMs]
   */
  function reset(nextAttempt, nextOriginMs) {
    currentAttempt = nextAttempt;
    origin = typeof nextOriginMs === 'number' && Number.isFinite(nextOriginMs) ? nextOriginMs : now();
    recorded = {};
  }

  return Object.freeze({
    mark,
    merge,
    reset,
    snapshot: () => summarizeBootTimings(recorded),
  });
}
