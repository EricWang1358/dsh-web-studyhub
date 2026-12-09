import { normalizeGenerationRules, sameGenerationRules } from '../../lib/contracts/generation-contract.js';

/* The unsaved 出题守则 of a form that edits them (课程设置, and 创建题组 › 定制), as plain data. */

/** `draft` after what is saved went from `before` to `after` elsewhere (设为本课守则, a merge): the learner's lines stay, and a rule saved meanwhile joins them. */
export function mergeSavedRules(draft = [], before = [], after = []) {
  const had = new Set(before);
  return normalizeGenerationRules([...draft, ...after.filter(rule => !had.has(rule))]);
}

/** Would saving `draft` change what is saved? A blank line is not a change. */
export const rulesDirty = (draft, saved) => !sameGenerationRules(draft, saved);

/** The draft once the saved rules moved from `before` to `after`: an untouched draft is what is saved now, an edited one is merged. */
export const rebaseRules = (draft, before, after) => (rulesDirty(draft, before) ? mergeSavedRules(draft, before, after) : [...after]);
