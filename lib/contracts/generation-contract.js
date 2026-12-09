// @ts-check
/* The browser's generation request, routing and settings boundary. */
export {
  BASIC_KINDS, GENERATION_DIFFICULTIES, GENERATION_LANGUAGES, GENERATION_LEARNER_LEVELS, GENERATION_NOTATIONS,
  GENERATION_SETTINGS_DEFAULTS, GENERATION_SETTINGS_LIMITS, UNLIMITED_TIMEOUT_KEYS, clampConcurrency, effectiveConcurrencyLimit,
  kindsOfLegacyKind, legacyKindOf, normalizeGenerationSettings, registerHostConcurrencyCap, requestKinds, resolveGenerationRequest,
  splitCount, validateGenerationPatch,
} from '../generation-settings.js';
export { writesInOnePass } from '../one-pass/route.js';

/** @typedef {import('../generation-settings.js').GenerationRequest} GenerationRequest */
/** @typedef {import('../generation-settings.js').GenerationRequestKinds} GenerationRequestKinds */
