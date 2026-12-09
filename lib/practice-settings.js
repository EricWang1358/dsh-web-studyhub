// @ts-check
/* Personal defaults for the daily practice: the one pure contract the Settings pane, the practice session and the host share (browser-safe, its only import the pure lib/fix-phrases.js).
   Stored as `settings.practice` in the library settings, a new optional key: it is absent until the learner saves, and a release that does not
   know it keeps it untouched. Nothing here starts a model call.
   fixPhrases (lib/fix-phrases.js): the learner's own reusable 修题 phrases, an optional key like pageLimit in lib/book-settings.js: absent until one is saved, and `null`
   (or an empty list) in a patch takes it away. 恢复默认 keeps them: they are the learner's words, not a default.
   lastRounds (#1010): the last 本轮设置 chosen in each course, {[course name]: {size, range, chapter?}}, another optional key; a patch's `null` for one course takes it away,
   and 恢复默认 forgets them all. A round's size is bounded here and only here (ROUND_SIZE_LIMITS): the popover, review.start and the settings all validate with it. */
import { normalizeFixPhrases, validateFixPhrases } from './fix-phrases.js';
import { preserveUnknownKeys } from './contexts/system/preserve-unknown-keys.js';
import { isPlainObject } from './shared/primitives.js';
const object = /** @type {(value: unknown) => value is Record<string, unknown>} */ (isPlainObject);
/** @typedef {import("./contracts/store-contract.js").PracticeDefaults} PracticeDefaults */
/** @typedef {import("./contracts/store-contract.js").PracticeSettings} PracticeSettings */
/** @typedef {import("./contracts/store-contract.js").PracticeSettingsPatch} PracticeSettingsPatch */
/** @typedef {import("./contracts/store-contract.js").SavedPracticeRound} SavedPracticeRound */
/** @typedef {(typeof PRACTICE_OPT_IN_KEYS)[number]} PracticeOptIn */

export const NEW_CARD_ORDERS = Object.freeze(/** @type {const} */ (['reading', 'focus', 'shuffle']));
/** @type {Readonly<PracticeDefaults>} */
export const PRACTICE_DEFAULTS = Object.freeze({
  autopilot: false, // after a passed question the next one opens by itself, with a short countdown the learner can stop
  roundSize: 20,    // questions in one daily round (the home card's 「N 题待学」 and the round it starts)
  newCardOrder: 'reading', // 'reading' (source p.1 -> p.N default) | 'focus' (focus topics first) | 'shuffle' (interleaved)
  debrief: true,    // the result page's 本轮点评 asks the light model for one sentence; off: the same card from rules only, no model call
  rereadMarks: true, // 今日 「重读 N 段」: highlighter and bold marks in weak sections come back on the home (lib/contexts/library/mark-reread.js); off: no line, no call
  // 顽固题 (lib/leech.js): a question is a leech when it was failed this many times in all, or when this share (per cent) of its latest `leechWindow` attempts failed
  leechFailures: 4,
  leechWindow: 5,
  leechRate: 60,
});
/** The kinds a round can be limited to (review.start `only`): 到期, 新题, 错题. No limit at all is the mixed day (due, then wrong, then new). */
export const ROUND_ONLY = Object.freeze(/** @type {const} */ (['due', 'new', 'wrong']));
export const ROUND_RANGES = Object.freeze(/** @type {const} */ (['mixed', ...ROUND_ONLY]));
/** The most courses whose last round is remembered (the oldest goes first) and the longest name or topic kept. */
export const LAST_ROUND_LIMITS = Object.freeze({ courses: 40, text: 120 });
/** The whole-number settings and their inclusive limits; every other key is a switch. */
export const PRACTICE_LIMITS = Object.freeze({
  roundSize: Object.freeze({ min: 5, max: 50 }),
  leechFailures: Object.freeze({ min: 2, max: 20 }),
  leechWindow: Object.freeze({ min: 3, max: 20 }),
  leechRate: Object.freeze({ min: 50, max: 100 }),
});

/** @param {keyof typeof PRACTICE_LIMITS} key @param {unknown} value @returns {value is number} */
const inLimits = (key, value) => typeof value === 'number' && Number.isInteger(value) && value >= PRACTICE_LIMITS[key].min && value <= PRACTICE_LIMITS[key].max;
/** @param {unknown} value @returns {value is number} */
const validSize = value => inLimits('roundSize', value);
/** How many questions one round may hold: the bounds of 每轮题数, which review.start's `size` and the 本轮设置 popover use too (one number, one place). */
export const ROUND_SIZE_LIMITS = PRACTICE_LIMITS.roundSize;
export const isRoundSize = validSize;
/** `value` as a round size, or the same refusal wherever it came from.
 * @param {unknown} value
 */
export function checkedRoundSize(value) {
  if (!validSize(value)) throw new Error(`请选择 ${ROUND_SIZE_LIMITS.min}–${ROUND_SIZE_LIMITS.max} 题一轮`);
  return value;
}
/** How many new questions a round of new questions (review.start {mode: 'new', count}) takes: any whole number up to the longest round; the page asks for exactly the settings' number.
 * @param {unknown} value
 */
export function checkedNewCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1 || count > ROUND_SIZE_LIMITS.max) throw new Error(`请选择 1–${ROUND_SIZE_LIMITS.max} 道新题`);
  return count;
}
/** `value` as a kind of question to limit a round to (undefined: not limited).
 * @param {unknown} value
 */
export function checkedRoundOnly(value) {
  if (value === undefined) return undefined;
  if (!(/** @type {readonly unknown[]} */ (ROUND_ONLY)).includes(value)) throw new Error('本轮范围应为到期（due）、新题（new）或错题（wrong）');
  return /** @type {(typeof ROUND_ONLY)[number]} */ (value);
}

/** @param {unknown} value @returns {value is string} */
const textOf = value => typeof value === 'string' && value.length > 0 && value.length <= LAST_ROUND_LIMITS.text;
/** @param {unknown} value */
const chapterOf = value => object(value) && textOf(value.deckId) && textOf(value.topic) ? { deckId: value.deckId, topic: value.topic } : null;
/** @param {unknown} value @returns {SavedPracticeRound | null} */
function lastRoundOf(value) {
  if (!object(value) || !validSize(value.size) || !(/** @type {readonly unknown[]} */ (ROUND_RANGES)).includes(value.range)) return null;
  const chapter = value.chapter === undefined ? undefined : chapterOf(value.chapter);
  if (chapter === null) return null;
  const range = /** @type {SavedPracticeRound["range"]} */ (value.range);
  return { size: value.size, range, ...(chapter ? { chapter } : {}) };
}
/** @param {string} key */
const roundKeyOk = key => key !== '__proto__' && key.length <= LAST_ROUND_LIMITS.text;
/** Forgiving read of the remembered rounds: a corrupt course costs only itself; undefined when none is left.
 * @param {unknown} raw
 * @returns {Record<string, SavedPracticeRound> | undefined}
 */
function normalizeLastRounds(raw) {
  const rounds = Object.entries(object(raw) ? raw : {}).flatMap(([key, value]) => { const round = roundKeyOk(key) ? lastRoundOf(value) : null; return round ? [[key, round]] : []; });
  return rounds.length ? Object.fromEntries(rounds.slice(-LAST_ROUND_LIMITS.courses)) : undefined;
}
/** Strict read of a patch: `null` forgets all, an object sets or (value `null`) forgets single courses.
 * @param {unknown} value
 * @returns {Record<string, SavedPracticeRound | null> | null}
 */
function checkedLastRounds(value) {
  if (value === null) return null;
  if (!object(value)) throw new Error('Invalid practice setting: lastRounds');
  return Object.fromEntries(Object.entries(value).map(([key, round]) => {
    if (!roundKeyOk(key)) throw new Error('Invalid practice setting: lastRounds');
    const checked = round === null ? null : lastRoundOf(round);
    if (round !== null && !checked) throw new Error('Invalid practice setting: lastRounds');
    return [key, checked];
  }));
}
/** The saved rounds with a patch applied; the course just chosen moves to the end (the newest).
 * @param {PracticeSettings["lastRounds"]} current
 * @param {NonNullable<PracticeSettingsPatch["lastRounds"]> | null} patch
 * @returns {PracticeSettings["lastRounds"]}
 */
function mergeLastRounds(current, patch) {
  if (patch === null) return undefined;
  const rounds = new Map(Object.entries(current || {}));
  for (const [key, round] of Object.entries(patch)) { rounds.delete(key); if (round) rounds.set(key, round); }
  return rounds.size ? Object.fromEntries([...rounds].slice(-LAST_ROUND_LIMITS.courses)) : undefined;
}
/** @param {string} key @param {unknown} value */
const valid = (key, value) => key === 'newCardOrder'
  ? (/** @type {readonly unknown[]} */ (NEW_CARD_ORDERS)).includes(value)
  : Object.hasOwn(PRACTICE_LIMITS, key) ? inLimits(/** @type {keyof typeof PRACTICE_LIMITS} */ (key), value) : typeof value === 'boolean';

/** The opt-in switches: absent until turned on (stored only as `true`), and a patch's `null` takes them away. The one list normalize, validate and merge all read. */
const PRACTICE_OPT_IN_KEYS = Object.freeze(/** @type {const} */ ([
  'studyChainRecipes', 'examPostmortemBridge', 'companionSlideCheck', 'readerDoubtLedger',
  'wrongbookClinic', 'lookBackBlindRecall', 'notesPracticeBridge', 'outlineGapLens',
]));
const PRACTICE_OPTIONAL_KEYS = new Set([...PRACTICE_OPT_IN_KEYS, 'fixPhrases', 'lastRounds']);

/** Forgiving read of an old or corrupt saved object; valid siblings and unknown future keys survive.
 * @param {unknown} raw
 * @returns {PracticeSettings}
 */
export function normalizePracticeSettings(raw) {
  const source = object(raw) ? raw : {};
  const fixPhrases = normalizeFixPhrases(source.fixPhrases), lastRounds = normalizeLastRounds(source.lastRounds);
  const normalized = { ...PRACTICE_DEFAULTS,
    ...Object.fromEntries(Object.keys(PRACTICE_DEFAULTS).filter(key => valid(key, source[key])).map(key => [key, source[key]])),
    ...Object.fromEntries(PRACTICE_OPT_IN_KEYS.filter(key => source[key] === true).map(key => [key, true])),
    ...(fixPhrases.length ? { fixPhrases } : {}), ...(lastRounds ? { lastRounds } : {}) };
  return preserveUnknownKeys(raw, normalized, PRACTICE_OPTIONAL_KEYS);
}
/** What a consumer reads: the full settings, whether or not the learner ever saved (`saved` is undefined until then).
 * @param {unknown} [saved]
 */
export const resolvePracticeSettings = saved => normalizePracticeSettings(saved);

/** The three numbers from the library's practice settings (`settings.practice`, absent until the learner saved); the defaults when there are none.
 * @param {unknown} [practice]
 */
export function leechLimits(practice) {
  const { leechFailures, leechWindow, leechRate } = resolvePracticeSettings(practice);
  return { failures: leechFailures, window: leechWindow, rate: leechRate };
}

/** How many misses in the latest window make a question a leech (3 with the defaults), for the words that say the rule.
 * @param {{window: number, rate: number}} limits
 */
export const leechMisses = ({ window, rate }) => Math.ceil((window * rate) / 100);
export const companionSlideCheck = saved => normalizePracticeSettings(saved).companionSlideCheck === true;
export const readerDoubtLedger = saved => saved?.readerDoubtLedger === true;

const checkedPhrases = value => { try { return validateFixPhrases(value); } catch (cause) { throw new Error(`Invalid practice setting: fixPhrases (${cause.message})`); } };

/** Strict explicit patch: a wrong value must fail before the library changes.
 * @param {unknown} patch
 * @returns {PracticeSettingsPatch}
 */
export function validatePracticePatch(patch) {
  if (!object(patch)) throw new Error('practice settings must be an object');
  const result = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'fixPhrases') { result[key] = value === null ? null : checkedPhrases(value); continue; }
    if (key === 'lastRounds') { result[key] = checkedLastRounds(value); continue; }
    if ((/** @type {readonly string[]} */ (PRACTICE_OPT_IN_KEYS)).includes(key)) {
      if (value !== null && typeof value !== 'boolean') throw new Error(`Invalid practice setting: ${key}`);
      result[key] = value;
      continue;
    }
    if (!Object.hasOwn(PRACTICE_DEFAULTS, key)) throw new Error(`Unknown practice setting: ${key}`);
    if (!valid(key, value)) throw new Error(`Invalid practice setting: ${key}`);
    result[key] = value;
  }
  return result;
}

/** @param {unknown} saved @param {unknown} patch @returns {PracticeSettings} */
export function mergePracticeSettings(saved, patch) {
  const base = normalizePracticeSettings(saved), { lastRounds, ...rest } = validatePracticePatch(patch);
  const next = { ...base, ...rest };
  for (const key of PRACTICE_OPT_IN_KEYS) if (!next[key]) delete next[key];
  if (!next.fixPhrases?.length) delete next.fixPhrases;
  if (lastRounds !== undefined) {
    const rounds = mergeLastRounds(base.lastRounds, lastRounds);
    if (rounds) next.lastRounds = rounds; else delete next.lastRounds;
  }
  return /** @type {PracticeSettings} */ (next);
}

export const wrongbookClinic = saved => saved?.wrongbookClinic === true;
export const lookBackBlindRecall = saved => saved?.lookBackBlindRecall === true;
export const notesPracticeBridge = saved => saved?.notesPracticeBridge === true;

/** The two limits of a daily round (lib/mastery.js planPath): the session holds `size` questions, at most half of them new (20 -> 10, as it always was). */
export const roundLimits = size => {
  const limit = validSize(size) ? size : PRACTICE_DEFAULTS.roundSize;
  return { limit, newLimit: Math.ceil(limit / 2) };
};

/** How many questions a round of NEW questions takes: the new-question limit of the learner's round (10 of the default 20), the 「新题最多 N 道」 of 设置 › 练习与复习节奏.
    One number for the home's 学新题, 「继续下一批新题」 on the result page, 发布并开始练, the host's focus.fresh and review.start {mode: 'new'} without a count (#1009). */
export const freshRoundCount = saved => roundLimits(resolvePracticeSettings(saved).roundSize).newLimit;

/** Opt-in situation-aware study-chain recipes in 找功能 when browsing with an empty query (设置 › 练习与复习节奏, default off). */
export const studyChainRecipes = saved => saved?.studyChainRecipes === true;
/** Opt-in written exam postmortem split & per-item source/practice bridge (设置 › 练习与复习节奏, default off). */
export const examPostmortemBridge = saved => saved?.examPostmortemBridge === true;
/** Opt-in: outline gap lens & zero-card quick generate links in 总纲 (default off). */
export const outlineGapLens = saved => saved?.outlineGapLens === true;
