import { coverageRequested, GENERATION_KINDS, GOAL_QUESTIONS_MAX, isCoverageLevel } from '../request-options.js';
import { COVERAGE, CONTINUE, GOAL, PART, POINTS, RUN } from './messages.js';

/* The checks of what `generate` was asked, each pure, in the order the caller makes them: which refusal a request gets when it has several things wrong is part of the contract.
   `say(zh, en)` words a refusal. Nothing here reads the library but what it is handed. */

/**
 * @typedef {(...messages: string[]) => string} Say
 * @typedef {{
 *   extraSourceIds?: unknown,
 *   coverage?: unknown,
 *   documentId?: unknown,
 *   mergeTargetId?: unknown,
 *   partOf?: unknown,
 *   draftVersion?: unknown,
 *   coverageLevel?: unknown,
 *   kind?: unknown,
 *   count?: unknown,
 *   autoComplete?: unknown,
 *   tokenBudget?: unknown,
 * }} RawGenerationOptions
 * @typedef {{previous?: object | null, extraIds?: readonly string[] | null, publishTarget?: boolean, coverageAsked?: unknown}} CoverageContext
 * @typedef {{
 *   editingDeckId?: unknown,
 *   draftVersion?: unknown,
 *   editorial?: {generation?: {sourceIds?: {length: number} | null} | null, requested?: unknown} | null,
 * }} ContinuationDraft
 */

/**
 * @param {Say} say
 * @param {readonly string[]} pair
 * @returns {never}
 */
export const refuse = (say, pair) => { throw new Error(say(...pair)); };
/** @param {unknown} value */
const given = value => value !== undefined && value !== null;
/** @param {unknown} value */
const isBoolean = value => typeof value === 'boolean';
/**
 * @param {unknown} value
 * @returns {value is string[]}
 */
const isStringList = value => Array.isArray(value) && value.every(item => typeof item === 'string');
/** @param {unknown} value */
const isBudget = value => typeof value === 'number' && Number.isInteger(value) && value >= 1000;
/**
 * @param {unknown} value
 * @param {(value: unknown) => boolean} ok
 */
const optional = (value, ok) => value === undefined || ok(value);

/**
 * Null when no extra sources were named. A malformed list or its elements are filtered before the caller validates the sources.
 * @param {RawGenerationOptions} a
 * @returns {string[] | null}
 */
export function extraIdsOf(a) {
  if (a.extraSourceIds === undefined) return null;
  /** @type {unknown[]} */
  const ids = Array.isArray(a.extraSourceIds) ? a.extraSourceIds : [];
  return [...new Set(ids.filter(item => typeof item === 'string'))];
}

/** @param {unknown} value */
const coverageFields = value => value !== null && typeof value === 'object'
  ? /** @type {Record<string, unknown>} */ (value) : null;

/**
 * The legacy null and falsy values are preserved. Knowledge-point requests default to one manual round.
 * @param {RawGenerationOptions} a
 * @returns {unknown}
 */
export const coverageAskedOf = a => {
  if (a.coverage === undefined || a.coverage === null) return null;
  const fields = coverageFields(a.coverage);
  return fields?.pointIds !== undefined ? { manual: true, autoComplete: false, ...fields } : a.coverage;
};

/** @param {unknown} coverage */
export const coverageRunRequested = coverage => coverageFields(coverage)?.run === true;

/** @param {RawGenerationOptions} a */
export const partAskedOf = a => given(a.documentId);

/** @param {unknown} id */
const namesDocument = id => typeof id === 'string' && !!id.trim();
/** @param {unknown} partOf */
const namesDeck = partOf => partOf === undefined || (typeof partOf === 'string' && !!partOf);
/**
 * @param {RawGenerationOptions} a
 * @param {CoverageContext} context
 */
const makesNewDraft = (a, { previous, extraIds, publishTarget }) => !previous && !extraIds && !publishTarget && a.mergeTargetId === undefined;

/**
 * @param {RawGenerationOptions} a
 * @param {CoverageContext & {say: Say}} asked
 */
export function checkPartArgs(a, asked) {
  const { coverageAsked, say } = asked;
  if (!namesDocument(a.documentId)) refuse(say, PART.documentId);
  if (!makesNewDraft(a, asked)) refuse(say, PART.makesNewDraft);
  if (!coverageAsked || coverageFields(coverageAsked)?.run !== undefined) refuse(say, PART.needsCoverage);
  if (!namesDeck(a.partOf)) refuse(say, PART.partOf);
}

const COVERAGE_KEYS = ['sectionIds', 'pointIds', 'run', 'autoComplete', 'tokenBudget', 'manual'];
/** @param {Record<string, unknown>} coverage */
const manualFits = coverage => /** @param {unknown} manual */ manual => isBoolean(manual)
  && (!manual || Array.isArray(coverage.sectionIds) || Array.isArray(coverage.pointIds));
/** @param {Record<string, unknown>} coverage */
const coverageShapeHolds = coverage => !Array.isArray(coverage) && Object.keys(coverage).every(key => COVERAGE_KEYS.includes(key))
  && optional(coverage.sectionIds, isStringList) && optional(coverage.run, isBoolean) && optional(coverage.autoComplete, isBoolean)
  && optional(coverage.manual, manualFits(coverage)) && optional(coverage.tokenBudget, isBudget);
/** The most knowledge points one request names (a round holds at most ROUND_LIMIT questions anyway). */
export const POINT_IDS_MAX = 200;
/**
 * An explicit list of knowledge points asks for one separate round.
 * @param {Record<string, unknown>} coverage
 */
const pointsShapeHold = coverage => isStringList(coverage.pointIds) && coverage.pointIds.length >= 1 && coverage.pointIds.length <= POINT_IDS_MAX
  && coverage.sectionIds === undefined && coverage.run === undefined && coverage.autoComplete !== true && coverage.manual !== false;

/** @param {CoverageContext & {partAsked?: boolean, say: Say}} context */
export function checkCoverageArgs({ previous, partAsked, extraIds, publishTarget, coverageAsked, say }) {
  const coverage = coverageFields(coverageAsked);
  const coursePoints = !previous && !partAsked && coverage?.pointIds !== undefined;
  if ((!previous && !partAsked && !coursePoints) || (coursePoints && publishTarget)) refuse(say, COVERAGE.needsDraft);
  if (extraIds) refuse(say, COVERAGE.notWithExtra);
  if (!coverage || !coverageShapeHolds(coverage)) refuse(say, COVERAGE.shape);
  if (coverage.pointIds !== undefined && (partAsked || !pointsShapeHold(coverage))) refuse(say, POINTS.shape);
}

/** @param {{runAsked?: boolean, coverageAsked?: unknown, plannedSpec?: {rounds?: readonly unknown[]} | null, say: Say}} context */
export function checkRunArgs({ runAsked, coverageAsked, plannedSpec, say }) {
  if (!runAsked) return;
  if (coverageFields(coverageAsked)?.sectionIds !== undefined) refuse(say, RUN.notWithSections);
  if (!plannedSpec?.rounds?.length) refuse(say, RUN.noPlan);
}

/**
 * A draft can be continued when it says how it was made, and it is the version the learner saw.
 * @param {RawGenerationOptions} a
 * @param {ContinuationDraft} previous
 */
export function checkContinuation(a, previous) {
  const generation = previous.editorial?.generation;
  if (previous.editingDeckId || !generation?.sourceIds?.length || !Number.isInteger(previous.editorial?.requested)) throw new Error(CONTINUE.noRecord);
  if (!Number.isInteger(a.draftVersion) || a.draftVersion !== previous.draftVersion) throw new Error(CONTINUE.stale);
}

/**
 * @param {RawGenerationOptions} a
 * @param {Say} say
 */
export const checkLevel = (a, say) => { if (given(a.coverageLevel) && !isCoverageLevel(a.coverageLevel)) refuse(say, GOAL.level); };

/**
 * A new draft from sources that is asked for a coverage level or for more than one round runs by a plan.
 * @param {RawGenerationOptions} a
 * @param {CoverageContext} context
 */
export const wantsCoverageOf = (a, { previous, extraIds, coverageAsked, publishTarget }) =>
  !previous && !extraIds && !coverageAsked && !publishTarget && a.kind !== 'case' && coverageRequested(a);

/**
 * @param {RawGenerationOptions} a
 * @param {Say} say
 */
export function checkGoal(a, say) {
  if (given(a.count) && (typeof a.count !== 'number' || !Number.isInteger(a.count) || a.count < 1 || a.count > GOAL_QUESTIONS_MAX)) refuse(say, GOAL.count(GOAL_QUESTIONS_MAX));
  if (a.autoComplete !== undefined && !isBoolean(a.autoComplete)) refuse(say, GOAL.autoComplete);
  if (a.tokenBudget !== undefined && !isBudget(a.tokenBudget)) refuse(say, GOAL.tokenBudget);
}

const KINDS = [...GENERATION_KINDS, 'case'];
/** @param {unknown} kind */
export const checkKind = kind => { if (kind && (typeof kind !== 'string' || !KINDS.includes(kind))) throw new Error('Unknown question kind'); };

const CONSTRAINTS = ['topicNoAnswer', 'hintNoAnswer', 'oneTargetPerStem', 'optionsSameAxis'];
/** @param {unknown} constraints */
const constraintsHold = constraints => !!constraints && typeof constraints === 'object' && !Array.isArray(constraints)
  && Object.entries(constraints).every(([key, value]) => CONSTRAINTS.includes(key) && isBoolean(value));
/** @param {unknown} constraints */
export function checkConstraints(constraints) {
  if (constraints !== undefined && !constraintsHold(constraints))
    throw new Error('constraints accepts boolean topicNoAnswer, hintNoAnswer, oneTargetPerStem and optionsSameAxis only');
}
