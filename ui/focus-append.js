/* Pure focus-phrase helpers shared between 创建题组 (ui/generate-form.js) and page/modal entry points without pulling the full generate form into first load. */

const SEPARATOR = '；';
const parts = (text) => String(text || '').split(/[；;\n]/).map((item) => item.trim()).filter(Boolean);
export const focusIncludes = (text, item) => parts(text).includes(String(item).trim());

/** Add one or more focus phrases to the box once each; the learner's own words stay. */
export function appendFocus(text, item) {
  if (Array.isArray(item)) return item.reduce((acc, entry) => appendFocus(acc, entry), String(text || ''));
  const phrase = String(item || '').trim();
  if (!phrase || focusIncludes(text, phrase)) return String(text || '');
  const current = String(text || '').trim();
  return current ? `${current.replace(/[；;]$/, '')}${SEPARATOR}${phrase}` : phrase;
}
