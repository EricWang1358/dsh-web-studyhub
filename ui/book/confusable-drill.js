// @ts-check

const escapeRe = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/;

/**
 * Pure 0-token masker for 「速查页 › 易混概念」 opt-in self-check (`settings.book.confusableDrill`).
 * Replaces pair concept names inside table cells before reveal so learners identify concepts by
 * "when to use / key difference / common mistake" cues first. Leading/trailing ASCII word characters
 * enforce word boundaries so single letters ("A" vs "an array") or mixed labels ("(foo) bar" vs "barbie") stay safe.
 *
 * @param {string} text
 * @param {string[]} names
 * @param {string} [placeholder]
 * @returns {string}
 */
export function maskConceptNames(text, names, placeholder = '___') {
  const input = String(text ?? '');
  if (!input || !Array.isArray(names) || !names.length) return input;
  const cleaned = [...new Set(names.map((n) => String(n ?? '').trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  if (!cleaned.length) return input;
  const parts = cleaned.map((term) => {
    const escaped = escapeRe(term);
    const lead = ASCII_WORD_CHAR.test(term[0]) ? '\\b' : '';
    const tail = ASCII_WORD_CHAR.test(term[term.length - 1]) ? '\\b' : '';
    return `${lead}${escaped}${tail}`;
  });
  const pattern = new RegExp(parts.join('|'), 'gi');
  return input.replace(pattern, placeholder);
}

/** Supported self-check mask modes on C001 confusable tables (`settings.book.confusableDrill`). */
export const CONFUSABLE_MASK_MODES = Object.freeze(['names', 'difference', 'mistake', 'match']);

/** Pick one distinguishable clue that still has something to say after masking. */
export function confusableCue(pair) {
  if (pair?.names?.length !== 2) return null;
  const candidates = (pair.rows || []).filter(row => ['when', 'difference', 'mistake'].includes(row.aspect)).flatMap(row => {
    const clues = row.cells.map(cell => maskConceptNames(cell, pair.names).trim());
    if (clues[0] === clues[1]) return [];
    return clues.slice(0, 2).flatMap((text, answer) => /[\p{L}\p{N}]/u.test(text) ? [{ aspect: row.aspect, text, answer }] : []);
  });
  const seed = [...String(pair.id)].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return candidates.length ? candidates[seed % candidates.length] : null;
}

/** True when at least one confusable pair contains a row for `aspect`. */
export const hasConfusableAspect = (confusables, aspect) => Array.isArray(confusables)
  && confusables.some(pair => Array.isArray(pair?.rows) && pair.rows.some(row => row?.aspect === aspect));

/**
 * Mask one cell of a C001 confusable table according to `mode`:
 * - `'names'`: masks concept names inside every cell (original #1145 behavior);
 * - `'difference'` / `'mistake'`: keeps concept names visible and masks the target column's cells before reveal.
 */
export function maskConfusableCell({ aspect, cell, names, mode = 'names', placeholder = '___' }) {
  if (mode === 'names') return maskConceptNames(cell, names, placeholder);
  return aspect === mode ? placeholder : String(cell ?? '');
}
