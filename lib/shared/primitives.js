// @ts-check
/* Pure, browser-safe zero-dependency primitive helpers shared across lib/ modules (#2044). */

/**
 * Return strict boolean `true` for non-null, non-array objects (plain objects, null-prototype objects,
 * and built-in object instances), and strict `false` for arrays, `null`, `undefined`, and primitives.
 * @param {unknown} value
 * @returns {boolean}
 */
export const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * Deduplicate an iterable in first-seen order using SameValueZero semantics (`Set`).
 * Accepts `null`/`undefined` as empty (`[]`); throws `TypeError` on non-iterables.
 * @template T
 * @param {Iterable<T> | null | undefined} values
 * @returns {T[]}
 */
export const unique = (values) => [...new Set(values)];

/** @type {Map<string, string>} */
const courseKeys = new Map();
/**
 * Canonical course-name key: NFKC compatibility folding, collapsed whitespace, trimmed.
 * Non-strings return `''`. Pure results are cached up to 4096 entries.
 * @param {unknown} name
 * @returns {string}
 */
export const courseKey = (name) => {
  if (typeof name !== 'string') return '';
  let key = courseKeys.get(name);
  if (key === undefined) {
    key = name.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (courseKeys.size >= 4096) courseKeys.clear();
    courseKeys.set(name, key);
  }
  return key;
};

/**
 * Sum `pick(item)` over `list` starting from `0`.
 * @template T
 * @param {readonly T[]} list
 * @param {(item: T) => number} pick
 * @returns {number}
 */
export const sumBy = (list, pick) => list.reduce((sum, item) => sum + pick(item), 0);
