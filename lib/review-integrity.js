// The model's review applies to the card content it saw, not to later edits.
// This module stays browser-safe so the draft editor can show the state before saving.
import { draftRulesChanged } from "./course-rules.js";

/** @typedef {{hi: number, lo: number, len: number}} FingerprintHasher */
/** @typedef {Record<string, unknown>} ReviewCard */
/** @typedef {{cards?: readonly (ReviewCard & {id: string})[], editorial?: {reviewedCards?: Record<string, unknown>} | null}} ReviewedDraft */
/** @typedef {{unchanged: number, changed: number, total: number}} ReviewedStatus */
/** @typedef {import("./course-rules.js").RulesDraft} RulesDraft */

const REVIEW_FIELDS = [
  "kind", "topic", "objective", "prompt", "answer", "hint", "explanation",
  "misconception", "citations", "options", "rubric", "cloze", "followUp", "debrief", "answerCard",
];
const SORTED_REVIEW_FIELDS = [...REVIEW_FIELDS].sort();
const SORTED_TASK_REVIEW_FIELDS = [...REVIEW_FIELDS, "rubricCriteria", "marks"].sort();
const ANSWER_CARD_PLACE_FIELDS = new Set(["signals", "facts", "concepts"]);

/** Recursively sort object keys and omit undefined properties for deterministic JSON hashing.
 * @param {unknown} value
 * @returns {unknown}
 */
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const record = /** @type {Record<string, unknown>} */ (value);
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => [key, canonical(record[key])]),
    );
  }
  return value;
}

const FNV_PRIME_LO = 0x1b3;
const TWO_POW_32 = 0x100000000;

function createFnv1aHasher() {
  return { hi: 0xcbf29ce4, lo: 0x84222325, len: 0 };
}

/** @param {FingerprintHasher} h @param {number} code */
function feedCode(h, code) {
  const lo = (h.lo ^ code) >>> 0;
  // lo * 0x1b3 <= 1.868e12 < 2^53 (exact in IEEE-754 float64); prime is 2^40 + 0x1b3.
  const prodLo = lo * FNV_PRIME_LO;
  const nextLo = prodLo >>> 0;
  const carry = (prodLo - nextLo) / TWO_POW_32;
  h.hi = (Math.imul(h.hi, FNV_PRIME_LO) + (lo << 8) + carry) >>> 0;
  h.lo = nextLo;
  h.len += 1;
}

/** @param {FingerprintHasher} h @param {string} str */
function feedRaw(h, str) {
  let hi = h.hi;
  let lo = h.lo;
  const n = str.length;
  for (let i = 0; i < n; i++) {
    lo = (lo ^ str.charCodeAt(i)) >>> 0;
    const prodLo = lo * FNV_PRIME_LO;
    const nextLo = prodLo >>> 0;
    const carry = (prodLo - nextLo) / TWO_POW_32;
    hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + carry) >>> 0;
    lo = nextLo;
  }
  h.hi = hi;
  h.lo = lo;
  h.len += n;
}

/** @param {FingerprintHasher} h @param {string} str */
function feedQuotedString(h, str) {
  const savedHi = h.hi;
  const savedLo = h.lo;
  const savedLen = h.len;
  let hi = savedHi;
  let lo = savedLo;
  let added = 1;
  // Opening quote '"' (0x22)
  lo = (lo ^ 0x22) >>> 0;
  let prodLo = lo * FNV_PRIME_LO;
  let nextLo = prodLo >>> 0;
  hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + (prodLo - nextLo) / TWO_POW_32) >>> 0;
  lo = nextLo;

  const n = str.length;
  for (let i = 0; i < n; i++) {
    const c = str.charCodeAt(i);
    let esc = 0;
    if (c < 0x20 || c === 0x22 || c === 0x5c || (c >= 0xd800 && c <= 0xdfff)) {
      if (c === 0x22) esc = 0x22;
      else if (c === 0x5c) esc = 0x5c;
      else if (c === 0x0a) esc = 0x6e;
      else if (c === 0x0d) esc = 0x72;
      else if (c === 0x09) esc = 0x74;
      else if (c === 0x08) esc = 0x62;
      else if (c === 0x0c) esc = 0x66;
      else {
        h.hi = savedHi;
        h.lo = savedLo;
        h.len = savedLen;
        feedRaw(h, JSON.stringify(str));
        return;
      }
      // Feed '\\' (0x5c) then escaped char
      lo = (lo ^ 0x5c) >>> 0;
      prodLo = lo * FNV_PRIME_LO;
      nextLo = prodLo >>> 0;
      hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + (prodLo - nextLo) / TWO_POW_32) >>> 0;
      lo = nextLo;

      lo = (lo ^ esc) >>> 0;
      prodLo = lo * FNV_PRIME_LO;
      nextLo = prodLo >>> 0;
      hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + (prodLo - nextLo) / TWO_POW_32) >>> 0;
      lo = nextLo;
      added += 2;
      continue;
    }
    lo = (lo ^ c) >>> 0;
    prodLo = lo * FNV_PRIME_LO;
    nextLo = prodLo >>> 0;
    hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + (prodLo - nextLo) / TWO_POW_32) >>> 0;
    lo = nextLo;
    added += 1;
  }

  // Closing quote '"' (0x22)
  lo = (lo ^ 0x22) >>> 0;
  prodLo = lo * FNV_PRIME_LO;
  nextLo = prodLo >>> 0;
  hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + (prodLo - nextLo) / TWO_POW_32) >>> 0;
  lo = nextLo;
  h.hi = hi;
  h.lo = lo;
  h.len += added + 1;
}

/** @param {string} key */
function isArrayIndexKey(key) {
  const n = key.length;
  if (n === 0 || n > 10) return false;
  const c0 = key.charCodeAt(0);
  if (c0 === 48) return n === 1;
  if (c0 < 49 || c0 > 57) return false;
  let value = c0 - 48;
  for (let i = 1; i < n; i++) {
    const c = key.charCodeAt(i);
    if (c < 48 || c > 57) return false;
    value = value * 10 + (c - 48);
  }
  return value <= 0xfffffffe;
}

/** @param {unknown} value */
function isOmittedPropertyValue(value) {
  return value === undefined || typeof value === "function" || typeof value === "symbol";
}

/** @param {object} obj */
function canonicalKeys(obj) {
  const keys = Object.keys(obj);
  const len = keys.length;
  if (len <= 1) return keys;
  // Match ECMA-262 OwnPropertyKeys order of Object.fromEntries(Object.keys(obj).sort()...):
  // array-index keys stay first in ascending numeric order, followed by lexicographically sorted string keys.
  if (!isArrayIndexKey(keys[0])) {
    for (let i = 1; i < len; i++) {
      if (keys[i - 1] > keys[i]) {
        keys.sort();
        break;
      }
    }
    return keys;
  }
  let split = 1;
  while (split < len && isArrayIndexKey(keys[split])) split += 1;
  if (len - split > 1) {
    const tail = keys.slice(split).sort();
    for (let i = 0; i < tail.length; i++) keys[split + i] = tail[i];
  }
  return keys;
}

// Where a citation's quote stands in its source (citation.at = { start, end }) is stamped by the pipeline AFTER the review (lib/card-places.js stampPlaces, called from lib/batch.js
// once a part has passed its review): derived position metadata, not content the reviewer judged. The quote and the sourceId stay in the fingerprint, so a changed passage still
// reads as an edit; a selection (the learner's own pick) also stays. Only the key `at` of a citation is left out.
// The 分析题答案卡 (lib/answer-card.js) is judged as content too, but where its quotes stand (`at` of a signal, a fact or a concept) is derived the same way.
/** @param {FingerprintHasher} h @param {unknown} value @param {{omitAt?: boolean, answerCardRoot?: boolean}} [options] */
function feedCanonicalValue(h, value, { omitAt = false, answerCardRoot = false } = {}) {
  if (value === null) { feedRaw(h, "null"); return; }
  const type = typeof value;
  if (typeof value === "string") { feedQuotedString(h, value); return; }
  if (type === "number") { feedRaw(h, Number.isFinite(value) ? String(value) : "null"); return; }
  if (type === "boolean") { feedRaw(h, value ? "true" : "false"); return; }
  if (typeof value !== "object") { feedRaw(h, "null"); return; }
  if (Array.isArray(value)) {
    feedCode(h, 0x5b); // '['
    for (let i = 0; i < value.length; i++) {
      if (i > 0) feedCode(h, 0x2c); // ','
      const elem = value[i];
      if (isOmittedPropertyValue(elem)) feedRaw(h, "null");
      else feedCanonicalValue(h, elem);
    }
    feedCode(h, 0x5d); // ']'
    return;
  }
  feedCode(h, 0x7b); // '{'
  const record = /** @type {Record<string, unknown>} */ (value);
  const keys = canonicalKeys(record);
  let wrote = false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (omitAt && key === "at") continue;
    const prop = record[key];
    if (isOmittedPropertyValue(prop)) continue;
    if (wrote) feedCode(h, 0x2c); // ','
    wrote = true;
    feedQuotedString(h, key);
    feedCode(h, 0x3a); // ':'
    if (answerCardRoot && ANSWER_CARD_PLACE_FIELDS.has(key) && Array.isArray(prop)) {
      feedPlaceStrippedArray(h, prop);
    } else {
      feedCanonicalValue(h, prop);
    }
  }
  feedCode(h, 0x7d); // '}'
}

/** @param {FingerprintHasher} h @param {readonly unknown[]} list */
function feedPlaceStrippedArray(h, list) {
  feedCode(h, 0x5b); // '['
  for (let i = 0; i < list.length; i++) {
    if (i > 0) feedCode(h, 0x2c); // ','
    const item = list[i];
    if (isOmittedPropertyValue(item)) feedRaw(h, "null");
    else if (item && typeof item === "object" && !Array.isArray(item)) feedCanonicalValue(h, item, { omitAt: true });
    else feedCanonicalValue(h, item);
  }
  feedCode(h, 0x5d); // ']'
}

/** @param {ReviewCard} card @param {{places: boolean}} options */
function fingerprintOf(card, { places }) {
  const fields = card?.kind === "task" ? SORTED_TASK_REVIEW_FIELDS : SORTED_REVIEW_FIELDS;
  // Streaming canonical JSON + FNV-1a over UTF-16 code units. This is a change detector, not an auth token.
  const h = createFnv1aHasher();
  feedCode(h, 0x7b); // '{'
  let wrote = false;
  for (let i = 0; i < fields.length; i++) {
    const key = fields[i];
    const value = card[key];
    if (isOmittedPropertyValue(value)) continue;
    if (wrote) feedCode(h, 0x2c); // ','
    wrote = true;
    feedQuotedString(h, key);
    feedCode(h, 0x3a); // ':'
    if (key === "citations" && !places && Array.isArray(value)) {
      feedPlaceStrippedArray(h, value);
    } else if (key === "answerCard" && value && typeof value === "object" && !Array.isArray(value)) {
      feedCanonicalValue(h, value, { answerCardRoot: true });
    } else {
      feedCanonicalValue(h, value);
    }
  }
  feedCode(h, 0x7d); // '}'
  return `${h.len}:${h.hi.toString(16).padStart(8, "0")}${h.lo.toString(16).padStart(8, "0")}`;
}

/** @param {ReviewCard} card */
export const reviewedCardFingerprint = (card) => fingerprintOf(card, { places: false });

/**
 * What marks written before the position was left out used to be: the same content with each citation's `at` included. A mark made after the position was stamped (a repair, the
 * publication check, a card taken over from a bank) carries it, and the card it was made for still matches it, so it must not turn into "edited" overnight.
 * @param {ReviewCard} card
 */
export const legacyReviewedCardFingerprint = (card) => fingerprintOf(card, { places: true });

/**
 * Is this card what the review saw? `mark` is the fingerprint stored for the card (draft.editorial.reviewedCards[card.id]). True when it matches the card's fingerprint, or, for a mark
 * written before the position was left out, the card exactly as it was then. Any other difference is an edit after the review.
 * @param {unknown} mark
 * @param {ReviewCard | null | undefined} card
 */
export function cardMatchesReview(mark, card) {
  if (typeof mark !== "string" || !card) return false;
  if (mark === reviewedCardFingerprint(card)) return true;
  if (Array.isArray(card.citations) && card.citations.some((citation) => citation && typeof citation === "object" && "at" in citation)
    && mark === legacyReviewedCardFingerprint(card)) return true;
  // An answer card added to a reviewed question afterwards (on request, with its own checks and independent review) is not an edit of what the review saw.
  if (card.answerCard === undefined) return false;
  const { answerCard: _added, ...before } = card;
  return cardMatchesReview(mark, before);
}

// A committed deck is deep-frozen, so what its cards fingerprint to cannot change: the snapshot asks for every deck on every
// changed poll, and the fingerprint (canonical JSON of each card) was a third of the snapshot's own time. A draft being edited is
// not frozen and is always recomputed.
/** @type {WeakMap<ReviewedDraft, ReviewedStatus | null>} */
const statusOfFrozen = new WeakMap();
/** @param {ReviewedDraft} draft */
export function reviewedCardStatus(draft) {
  const frozen = Object.isFrozen(draft) && Object.isFrozen(draft.cards) && Object.isFrozen(draft.editorial);
  if (frozen && statusOfFrozen.has(draft)) return statusOfFrozen.get(draft);
  const marks = draft.editorial?.reviewedCards;
  let status = null;
  if (marks && typeof marks === "object" && !Array.isArray(marks)) {
    const cards = draft.cards || [];
    const unchanged = cards.filter((card) => cardMatchesReview(marks[card.id], card)).length;
    status = { unchanged, changed: cards.length - unchanged, total: cards.length };
  }
  if (frozen) statusOfFrozen.set(draft, status);
  return status;
}

/**
 * Does a draft's stored review credential still match its current effective generation requirements and reference materials (#851 / #852)?
 * Legacy drafts that predate `reviewedRequirementsDigest` remain valid unless stored reference materials were deleted or modified.
 * `currentCourseRules`: the course's 出题守则 now (#889); when they are what changed, the reason says so ('course-rules-changed') so the page can tell the learner.
 * @param {RulesDraft | null | undefined} draft
 * @param {{currentRequirementsDigest?: string | null, referenceResolution?: {missingIds?: readonly string[], modifiedIds?: readonly string[]} | null, currentCourseRules?: unknown}} [options]
 */
export function draftRequirementsMatchReview(draft, { currentRequirementsDigest, referenceResolution, currentCourseRules } = {}) {
  if (referenceResolution?.missingIds?.length) {
    return { valid: false, reason: "reference-missing", missingIds: referenceResolution.missingIds, modifiedIds: referenceResolution.modifiedIds || [] };
  }
  if (referenceResolution?.modifiedIds?.length) {
    return { valid: false, reason: "reference-modified", missingIds: [], modifiedIds: referenceResolution.modifiedIds };
  }
  const reviewedDigest = draft?.editorial?.reviewedRequirementsDigest;
  if (typeof reviewedDigest === "string" && reviewedDigest && typeof currentRequirementsDigest === "string" && currentRequirementsDigest && reviewedDigest !== currentRequirementsDigest) {
    const reason = currentCourseRules !== undefined && draftRulesChanged(draft, currentCourseRules) ? "course-rules-changed" : "requirements-changed";
    return { valid: false, reason, missingIds: [], modifiedIds: [] };
  }
  return { valid: true, reason: null, missingIds: [], modifiedIds: [] };
}
