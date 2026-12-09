import { GENERATE_KIND_IDS } from '../../card-kinds.js';

/** Legacy mixed is a persisted request kind alongside the current basic kinds. */
export const GENERATION_KINDS = Object.freeze([...GENERATE_KIND_IDS, 'mixed']);
export const GENERATION_COVERAGE_LEVELS = Object.freeze(/** @type {const} */ (['lean', 'standard', 'full']));

/** The cap for an entire coverage request and the maximum planned per round. */
export const GOAL_QUESTIONS_MAX = 500;
export const ROUND_LIMIT = 30;

/**
 * @param {unknown} value
 * @returns {value is (typeof GENERATION_COVERAGE_LEVELS)[number]}
 */
export const isCoverageLevel = value => (/** @type {readonly unknown[]} */ (GENERATION_COVERAGE_LEVELS)).includes(value);

/**
 * A count beyond one round or an explicit coverage level asks for a coverage plan.
 * @param {{coverageLevel?: unknown, count?: unknown} | null} [args]
 */
export function coverageRequested(args) {
  if (isCoverageLevel(args?.coverageLevel)) return true;
  const count = args?.count;
  return typeof count === 'number' && Number.isInteger(count) && count > ROUND_LIMIT;
}
