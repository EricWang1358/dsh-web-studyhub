// @ts-check
import { hasOptions } from '../../card-kinds.js';
import { REVIEW_DIMENSIONS } from './review-severity.js';

/** @typedef {typeof REVIEW_DIMENSIONS[number]} Dimension */
/** @typedef {{id: string, kind: string}} Candidate */
/** @typedef {{cardId: string, dimension: Dimension, code: keyof typeof RULES, severity: 'blocker' | 'suggestion', text: string}} Finding */

// Each code is tied to its own dimension. An incorrect answer cannot be
// reported as optional polish, even if the prose sounds reassuring.
const RULES = /** @type {const} */ ({
  FACT_ERROR: 'sourceSupport',
  QUOTE_FORMAT: 'sourceSupport',
  ANSWER_LEAK: 'answerLeak',
  MISSING_CONTEXT: 'selfContained',
  BAD_OPTION: 'optionQuality',
  LOW_VALUE: 'learningValue',
  EXPLANATION: 'explanationQuality',
  WORDING: null,
});
const statuses = 'pass|fail|suggest';
export const REVIEW_SHAPE = {
  schemaVersion: 2,
  checks: [{
    cardId: 'exact candidate id',
    ...Object.fromEntries(REVIEW_DIMENSIONS.map(key => [key, key === 'optionQuality' ? statuses + '|na' : statuses])),
    explanation: 'concrete evidence for this verdict, including what reasoning the explanation teaches',
  }],
  findings: [{
    cardId: 'exact candidate id',
    dimension: REVIEW_DIMENSIONS.join('|'),
    code: Object.keys(RULES).join('|'),
    severity: 'blocker|suggestion',
    text: 'one actionable finding',
  }],
  summary: 'brief assessment',
};

const codes = Object.entries(RULES).filter(([, key]) => key).map(([code, key]) => code + '=' + key).join(', ');
const wire = {
  schemaVersion: REVIEW_SHAPE.schemaVersion,
  checks: [{ cardId: '<id>', explanation: '<derive the result first, then compare with the given answer>',
    ...Object.fromEntries(REVIEW_DIMENSIONS.map(key => [key, 'pass'])) }],
  findings: [],
  summary: '<brief review>',
};
export const REVIEW_INSTRUCTIONS = `Solve each question from the original evidence before judging the proposed answer. In explanation state what the rule implies and compare this with the given answer. An authentic quote does not excuse a contradiction. Check whether a student can copy the answer directly from the hint.
Return one JSON object, replacing placeholders and changing verdicts as needed. Each card gets ONE check with its exact ID, explanation and all six statuses.
${JSON.stringify(wire)}
Use pass, fail or suggest. Only optionQuality without options can be na. For pass and na write NO findings. If all pass, findings must stay empty.
For EACH fail append one finding to findings: {"cardId":"<id>","dimension":"sourceSupport","code":"FACT_ERROR","severity":"blocker","text":"<specific problem>"}. Match the dimension to the code: ${codes}. For EACH suggest use the same fields with code WORDING and severity suggestion. Use no legacy issues or suggestions arrays.`;

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
/** @param {unknown} value @returns {value is string} */
const text = value => typeof value === 'string' && !!value.trim();
/** @param {unknown} value */
export const versioned = value => record(value) && ('schemaVersion' in value || 'findings' in value);

/** @param {unknown} raw @returns {raw is Finding} */
function validFinding(raw) {
  if (!record(raw) || !text(raw.cardId) || !text(raw.text) || !text(raw.code) || !Object.hasOwn(RULES, raw.code)) return false;
  if (Object.keys(raw).length !== 5 || !REVIEW_DIMENSIONS.some(key => key === raw.dimension)) return false;
  if (raw.code === 'WORDING') return raw.severity === 'suggestion';
  return raw.severity === 'blocker' && RULES[/** @type {keyof typeof RULES} */ (raw.code)] === raw.dimension;
}

/**
 * Decode a whole response before keeping any verdict. The wire version is
 * separate from the stored audit version. Only the legacy check fields enter
 * the audit. The typed findings stay attached to this round, including when
 * a partial legacy reply required a re-ask for just the remaining cards.
 * @param {unknown} value
 * @param {Candidate[]} cards
 */
export function decodeReview(value, cards) {
  if (!record(value) || value.schemaVersion !== REVIEW_SHAPE.schemaVersion ||
      !Array.isArray(value.findings) || !Array.isArray(value.checks) || value.checks.length !== cards.length ||
      typeof value.summary !== 'string' || Object.keys(value).length !== 4) return null;

  const expected = new Map(cards.map(card => [card.id, card]));
  if (expected.size !== cards.length) return null;
  /** @type {Map<string, Map<Dimension, string>>} */
  const verdicts = new Map();
  /** @type {Finding[]} */
  const structuredFindings = [];
  for (const item of value.findings) {
    if (!validFinding(item) || !expected.has(item.cardId)) return null;
    const byDimension = verdicts.get(item.cardId) ?? new Map();
    const status = item.severity === 'blocker' ? 'fail' : 'suggest';
    if (byDimension.has(item.dimension) && byDimension.get(item.dimension) !== status) return null;
    byDimension.set(item.dimension, status);
    verdicts.set(item.cardId, byDimension);
    structuredFindings.push(item);
  }

  for (const row of value.checks) {
    if (!record(row) || !text(row.cardId) || !text(row.explanation) ||
        Object.keys(row).length !== REVIEW_DIMENSIONS.length + 2) return null;
    const card = expected.get(row.cardId);
    if (!card) return null;
    expected.delete(row.cardId);
    for (const key of REVIEW_DIMENSIONS) {
      const verdict = verdicts.get(row.cardId)?.get(key);
      if (row[key] === 'na' && key === 'optionQuality' && !hasOptions(card.kind) && !verdict) continue;
      if (row[key] !== (verdict ?? 'pass')) return null;
    }
  }
  return { issues: [], suggestions: [], checks: value.checks, summary: value.summary, structuredFindings };
}

/** Keep the machine marker through routing. Attach model text only after
 * attribution, since explanations can mention other questions.
 * @param {string} marker @param {string} id @param {Finding[] | undefined} findings */
export function reviewReason(marker, id, findings) {
  const details = findings?.filter(item => item.cardId === id && item.severity === 'blocker' &&
    marker === `${id}: ${item.dimension} failed or was not checked`);
  return details?.length ? details.map(f => f.text).join(' ').slice(0, 300) : marker;
}
