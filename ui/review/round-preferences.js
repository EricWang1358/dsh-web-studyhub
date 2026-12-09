// @ts-check
import { resolvePracticeSettings } from "../../lib/contracts/store-contract.js";
import { practiceRoundWrite } from "../settings/practice-actions.js";

/** @typedef {import("../settings/practice-actions.js").PracticeRoundChoice} PracticeRoundChoice */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeRoundRange} PracticeRoundRange */
/** @typedef {{course?: string, scope?: readonly unknown[] | null, size?: number, range?: PracticeRoundRange}} RoundPreferenceContext */

/** @param {unknown} course */
export const roundKey = (course) => (typeof course === "string" ? course : "");

/** @param {RoundPreferenceContext | null | undefined} context */
export const hasRoundScope = (context) => Array.isArray(context?.scope) && context.scope.length > 0;

/** @param {unknown} practice @param {RoundPreferenceContext} [context] @returns {PracticeRoundChoice} */
export const roundDefaults = (practice, context = {}) => ({
  size: context.size ?? resolvePracticeSettings(practice).roundSize, range: context.range ?? "mixed", chapter: null,
});

/** @param {PracticeRoundChoice} a @param {PracticeRoundChoice} b */
export const sameRound = (a, b) => a.size === b.size && a.range === b.range
  && (a.chapter?.deckId ?? "") === (b.chapter?.deckId ?? "") && (a.chapter?.topic ?? "") === (b.chapter?.topic ?? "");

/**
 * A scoped round remembers nothing. Returning to the defaults clears the saved choice for its course.
 * @param {PracticeRoundChoice} choice
 * @param {RoundPreferenceContext} [context]
 * @param {PracticeRoundChoice} [defaults]
 */
export function rememberRoundRequest(choice, context = {}, defaults = roundDefaults(undefined, context)) {
  if (hasRoundScope(context)) return null;
  return practiceRoundWrite(roundKey(context.course), sameRound(choice, defaults) ? null : choice);
}

/** @param {PracticeRoundChoice} choice @param {RoundPreferenceContext} [context] @param {PracticeRoundChoice} [defaults] */
export const rememberPatch = (choice, context, defaults) => rememberRoundRequest(choice, context, defaults)?.[1].patch ?? null;
