// @ts-check
/* The browser's generation request, including options, defaults and routing. */
export {
  BASIC_KINDS, GENERATION_DIFFICULTIES, GENERATION_LANGUAGES, GENERATION_LEARNER_LEVELS, GENERATION_NOTATIONS,
  GENERATION_SETTINGS_DEFAULTS, GENERATION_SETTINGS_LIMITS, UNLIMITED_TIMEOUT_KEYS, clampConcurrency, effectiveConcurrencyLimit,
  kindsOfLegacyKind, legacyKindOf, normalizeGenerationSettings, registerHostConcurrencyCap, requestKinds, resolveGenerationRequest,
  splitCount, validateGenerationPatch,
} from '../generation-settings.js';
export { writesInOnePass } from '../one-pass/route.js';
export { autoCompleteOf, DEFAULT_LEVEL, densityOf, isLevel, levelOf, LEVELS, LIMITS as COVERAGE_PLAN_LIMITS, ROUND_LIMIT, STRENGTH } from '../coverage-strength.js';
export {
  costRatio, DEFAULT_CELL, DENSITIES, DEPTHS, depthApplies, depthOf, performanceOfDepth, PRESETS, presetCell, presetOf, settingsOfCell,
} from '../contexts/generation/presets.js';
export {
  detectRequirementConflicts, MODULE_INSTRUCTION_MAX, normalizeModuleOverrides, TEMPLATE_NAME_MAX, withCourseRules,
} from '../generation-modules.js';

/** @typedef {import('../generation-settings.js').GenerationRequest} GenerationRequest */
/** @typedef {import('../generation-settings.js').GenerationRequestKinds} GenerationRequestKinds */
