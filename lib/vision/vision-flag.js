// @ts-check
/* Independent kill-switch for Luxury Vision mode.
   Zero dependency on lib/runtime-config.js or lib/experimental.js. */

export const LUXURY_VISION_DISABLE_ENV = 'STUDYHUB_DISABLE_LUXURY_VISION';

const defaultEnv = () => /** @type {{ process?: { env?: Record<string, string | undefined> } }} */ (globalThis).process?.env;

/**
 * Return `true` only when `STUDYHUB_DISABLE_LUXURY_VISION === '1'`.
 * @param {Record<string, string | undefined>} [env]
 * @returns {boolean}
 */
export function isLuxuryVisionDisabled(env = defaultEnv()) {
  return Boolean(env && env[LUXURY_VISION_DISABLE_ENV] === '1');
}

/**
 * Resolve effective vision mode after applying the independent kill-switch.
 * Invalid modes fall back to `'default'`. When disabled, `'luxury'` downgrades to `'default'`.
 * @param {unknown} mode
 * @param {Record<string, string | undefined>} [env]
 * @returns {'default' | 'luxury' | 'off'}
 */
export function resolveEffectiveVisionMode(mode, env = defaultEnv()) {
  const normalized = mode === 'default' || mode === 'luxury' || mode === 'off' ? mode : 'default';
  if (isLuxuryVisionDisabled(env) && normalized === 'luxury') return 'default';
  return normalized;
}
