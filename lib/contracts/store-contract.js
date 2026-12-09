// @ts-check
// Browser-safe preferences read from the host snapshot and patched through the system RPC.

/** @typedef {(typeof import("../practice-settings.js").NEW_CARD_ORDERS)[number]} PracticeCardOrder */
/** @typedef {(typeof import("../practice-settings.js").ROUND_RANGES)[number]} PracticeRoundRange */
/** @typedef {{deckId: string, topic: string}} PracticeRoundChapter */
/** @typedef {{size: number, range: PracticeRoundRange, chapter?: PracticeRoundChapter}} SavedPracticeRound */
/** @typedef {{autopilot: boolean, roundSize: number, newCardOrder: PracticeCardOrder, debrief: boolean, rereadMarks: boolean,
 *   leechFailures: number, leechWindow: number, leechRate: number}} PracticeDefaults */
/** @typedef {import("../practice-settings.js").PracticeOptIn} PracticeOptIn */
/**
 * Practice preferences accepted by settings.practice.set. Null clears the named opt-in, the phrase list,
 * or remembered rounds. In lastRounds, null for a single course clears just that course.
 * @typedef {Partial<PracticeDefaults & Record<PracticeOptIn, boolean | null> & {
 *   fixPhrases: readonly string[] | null, lastRounds: Readonly<Record<string, SavedPracticeRound | null>> | null
 * }>} PracticeSettingsPatch
 */
/**
 * Resolved host snapshot and settings response. Reset forgets remembered rounds and preferences, and preserves saved fix phrases.
 * @typedef {PracticeDefaults & Partial<Record<PracticeOptIn, true>> & {
 *   fixPhrases?: readonly string[], lastRounds?: Readonly<Record<string, SavedPracticeRound>>
 * } & Record<string, unknown>} PracticeSettings
 */
/**
 * @template {PracticeSettingsPatch} [Patch=PracticeSettingsPatch]
 * @typedef {[action: "settings.practice.set", args: {patch: Patch}]} PracticeSettingsSetRequest
 */
/** @typedef {[action: "settings.practice.reset", args: Record<string, never>]} PracticeSettingsResetRequest */

export {
  NEW_CARD_ORDERS, PRACTICE_DEFAULTS, ROUND_SIZE_LIMITS, isRoundSize,
  freshRoundCount, leechLimits, leechMisses, resolvePracticeSettings,
} from "../practice-settings.js";

export { FIX_PHRASE_LIMITS, addFixPhrase, canAddFixPhrase, removeFixPhrase } from "../fix-phrases.js";
export { defaults as scheduleDefaults } from "../contexts/study/fsrs-read.js";

export {
  BOOK_DEFAULTS, COVERAGE_DEFAULT, CRUNCH_MINUTES, CRUNCH_WINDOW, PAGE_LIMIT_MAX, bookConfusableDrill,
  bookCoverage, bookInlinePractice, crunchMinutes, crunchWindow, resolveBookSettings,
} from "../book-settings.js";
