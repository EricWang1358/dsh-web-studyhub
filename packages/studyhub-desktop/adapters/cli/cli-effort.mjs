import { chooseEffort, isEffortPreference } from '../../../../lib/model-effort.js';

/**
 * The reasoning level a CLI (agy, codex) is started with for one call. StudyHub asks for a relative strength ('lowest' … 'highest', lib/model-effort.js) or
 * 'default'; on DSH that strength is mapped onto the levels the model offers and 'default' leaves the host's own level. Here the CLI's levels are `levels`
 * and the host's own level is the one the learner chose for this CLI in Settings (`configured`):
 *   a level the CLI names → that level; a strength → the nearest of the CLI's levels (the one mapping of lib/model-effort.js);
 *   'default', nothing, or a name the CLI does not know → `configured` (it must not fall back to the CLI's own default).
 * @param {readonly string[]} levels
 * @param {unknown} requested
 * @param {string} configured
 * @returns {string}
 */
export function cliEffort(levels, requested, configured) {
  const wanted = typeof requested === 'string' ? requested.trim() : '';
  if (levels.includes(wanted)) return wanted;
  if (wanted !== 'default' && isEffortPreference(wanted)) return chooseEffort(levels.map((id) => ({ id })), wanted).id ?? configured;
  return configured;
}
