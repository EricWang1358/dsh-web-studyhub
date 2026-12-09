// @ts-check

/** @typedef {import("../../lib/contracts/store-contract.js").PracticeSettingsPatch} PracticeSettingsPatch */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeSettings} PracticeSettings */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeDefaults} PracticeDefaults */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeSettingsSetRequest} PracticeSettingsSetRequest */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeSettingsResetRequest} PracticeSettingsResetRequest */
/** @typedef {import("../../lib/contracts/store-contract.js").SavedPracticeRound} SavedPracticeRound */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeRoundChapter} PracticeRoundChapter */
/** @typedef {Omit<SavedPracticeRound, "chapter"> & {chapter?: PracticeRoundChapter | null}} PracticeRoundChoice */
/** @typedef {{lastRounds: Record<string, SavedPracticeRound | null>}} RememberedRoundPatch */
/** @typedef {import("../../lib/contracts/store-contract.js").PracticeSettingsSetRequest<RememberedRoundPatch>} RememberedRoundRequest */

/**
 * @template {PracticeSettingsPatch} Patch
 * @param {Patch} patch
 * @returns {import("../../lib/contracts/store-contract.js").PracticeSettingsSetRequest<Patch>}
 */
const practiceSettingsWrite = (patch) => ["settings.practice.set", { patch }];

/**
 * The Settings pane optimistically overlays only the preference fields it edits.
 * @param {PracticeSettings} current
 * @param {Partial<PracticeDefaults>} patch
 * @returns {[...PracticeSettingsSetRequest, shown: PracticeSettings]}
 */
export function practiceDefaultsChange(current, patch) {
  return [...practiceSettingsWrite(patch), { ...current, ...patch }];
}

/** @param {boolean} active */
export function togglePracticeAutopilot(active) {
  const next = !active;
  return { next, request: practiceSettingsWrite({ autopilot: next }) };
}

/** @param {readonly string[]} phrases */
export const practiceFixPhrasesWrite = (phrases) => practiceSettingsWrite({ fixPhrases: phrases });

/** @param {number} roundSize */
export const practiceRoundDefaultWrite = (roundSize) => practiceSettingsWrite({ roundSize });

/** @returns {PracticeSettingsResetRequest} */
export const practiceSettingsReset = () => ["settings.practice.reset", {}];

/**
 * Serialize the chosen round as the host stores it. A choice without a chapter omits the chapter field.
 * @param {string} course
 * @param {PracticeRoundChoice | null} choice
 * @returns {RememberedRoundRequest}
 */
export function practiceRoundWrite(course, choice) {
  const round = choice && { size: choice.size, range: choice.range, ...(choice.chapter ? { chapter: { ...choice.chapter } } : {}) };
  return practiceSettingsWrite({ lastRounds: { [course]: round } });
}
