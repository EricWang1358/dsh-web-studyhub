import { randomUUID } from "node:crypto";

export const id = () => randomUUID();

// Windows editors may prefix UTF-8 files with a BOM; JSON content stays strict.
/** @param {string} text @returns {unknown} */
export const parseStoredJson = (text) =>
  JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** @param {unknown} v @param {string} label */
export const required = (v, label) => {
  if (typeof v !== "string" || !v.trim())
    throw new Error(`${label} is required`);
  return v.trim();
};

/** A missing record. The code lets callers (and the UI, through the host) tell it
 * from other failures without matching the message text. */
/** @param {string} message */
export const notFound = (message) => Object.assign(new Error(message), { code: "not-found" });

/**
 * Throw an Error annotated with a machine-readable `code`.
 * @param {string} message
 * @param {string} code
 * @returns {never}
 */
export function fail(message, code) {
  throw Object.assign(new Error(message), { code });
}

/**
 * Build an Error with a `code` property and optional truthy `cause`.
 * @param {string} code
 * @param {string} message
 * @param {unknown} [cause]
 * @returns {Error & { code: string }}
 */
export function codedError(code, message, cause) {
  return Object.assign(new Error(message, cause ? { cause } : undefined), { code });
}

/**
 * Clamp `value` inclusively between `min` and `max` (propagates `NaN` like `Math.min`/`Math.max`).
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** @template {{id?: unknown}} Item @param {readonly Item[]} items @param {unknown} id @param {string} label */
export const get = (items, id, label) => {
  const found = items.find((x) => x.id === id);
  if (!found) throw notFound(`${label} not found`);
  return found;
};
