// @ts-check
import { mergePracticeSettings, resolvePracticeSettings } from "../../practice-settings.js";

/** @typedef {import("../../contracts/store-contract.js").PracticeSettings} PracticeSettings */
/** @typedef {{settings: {practice?: PracticeSettings}}} PracticeSettingsState */

/** @param {PracticeSettingsState} state @param {unknown} [args] @returns {PracticeSettings} */
export function setPracticeSettings(state, args = {}) {
  const { settings } = state;
  const patch = (/** @type {{patch?: unknown}} */ (args)).patch;
  return (settings.practice = mergePracticeSettings(settings.practice, patch));
}

/** @param {PracticeSettingsState} state @returns {PracticeSettings} */
export function resetPracticeSettings({ settings }) {
  const { fixPhrases } = resolvePracticeSettings(settings.practice);
  if (fixPhrases) settings.practice = mergePracticeSettings(undefined, { fixPhrases });
  else delete settings.practice;
  return resolvePracticeSettings(settings.practice);
}
