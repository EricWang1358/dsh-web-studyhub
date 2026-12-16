/**
 * A check throws on an invalid input. Derive the reader's result from the checks themselves
 * so adding a field changes both what we inspect and what consumers can read.
 * @template T
 * @typedef {(value: unknown, path: string) => asserts value is T} Check
 */
/** @typedef {{ required: boolean, validate: (value: unknown, path: string) => void }} Field */
/** @template {Field} F @typedef {F['validate'] extends Check<infer T> ? T : never} Checked */
/**
 * Required fields have a value. A required key may instead be present with null.
 * Other optional fields can be omitted or null.
 * @template {Record<string, Field>} F
 * @template {keyof F} [K=never]
 * @typedef {{ [P in keyof F as F[P]['required'] extends true ? P : never]: Checked<F[P]> }
 *   & { [P in K]: Checked<F[P]> | null }
 *   & { [P in keyof F as F[P]['required'] extends true ? never : P extends K ? never : P]?: Checked<F[P]> | null }} CheckedRecord
 */
/** @typedef {{ [key: string]: JsonValue }} JsonMap */
/** @typedef {JsonValue[]} JsonList */
/** @typedef {string | number | boolean | null | JsonMap | JsonList} JsonValue */

/** @param {unknown} value */
export function rejectActiveJsonValues(value, key = '(root)') {
  if (typeof value === 'function') throw new TypeError(`plainData field ${key} cannot contain a function`);
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new TypeError('plainData must contain plain JSON objects');
  }
  for (const [field, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (descriptor.get || descriptor.set) throw new TypeError(`plainData field ${field} cannot contain an accessor`);
    rejectActiveJsonValues(descriptor.value, field);
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
/** @param {unknown} value */
const isMissing = (value) => value === undefined || value === null;
/** @type {(message: string) => never} */
export const failShape = (message) => { throw new TypeError(message); };

/** @type {Check<string>} */
export const checkWord = (value, path) => {
  if (typeof value !== 'string' || value.length < 1) failShape(`${path} expected string length >= 1`);
};
/** @type {Check<string>} */
export const checkString = (value, path) => {
  if (typeof value !== 'string') failShape(`${path} expected string`);
};
/** @type {Check<boolean>} */
export const checkBoolean = (value, path) => {
  if (typeof value !== 'boolean') failShape(`${path} expected boolean`);
};
/** @returns {Check<number>} */
export const checkInteger = (minimum = 0) => (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < minimum) {
    failShape(`${path} expected integer >= ${minimum}`);
  }
};
/** @param {number} minimum @param {number} maximum @returns {Check<number>} */
export const checkFiniteRange = (minimum, maximum) => (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    failShape(`${path} expected finite number in [${minimum}, ${maximum}]`);
  }
};
/** @template {string} T @param {readonly T[]} values @returns {Check<T>} */
export const checkOneOf = (values) => (value, path) => {
  /** @type {readonly unknown[]} */
  const choices = values;
  if (!choices.includes(value)) failShape(`${path} expected one of ${values.join(' | ')}`);
};
/** @template {string | number} T @param {T} expected @returns {Check<T>} */
export const checkConst = (expected) => (value, path) => {
  if (value !== expected) failShape(`${path} expected ${String(expected)}`);
};
/** @type {Check<string>} */
export const checkTimestamp = (value, path) => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) failShape(`${path}: invalid observed timestamp`);
};

/** @param {unknown} value @param {string} path */
function checkJsonValue(value, path) {
  if (value === null) return;
  const kind = typeof value;
  if (kind === 'string' || kind === 'boolean') return;
  if (kind === 'number') {
    if (!Number.isFinite(value)) failShape(`${path}: number must be finite`);
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) checkJsonValue(value[index], `${path}[${index}]`);
    return;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const entry = value[key];
      if (entry === undefined || typeof entry === 'symbol' || typeof entry === 'bigint') {
        failShape(`plainData field ${key || '(root)'} must contain JSON values`);
      }
      checkJsonValue(entry, `${path}.${key}`);
    }
    return;
  }
  failShape(`plainData field ${path} must contain JSON values`);
}

/** @param {unknown} value @param {string} path @returns {asserts value is JsonMap} */
export function checkPlainData(value, path) {
  if (!isPlainObject(value)) failShape(`${path} expected object`);
  checkJsonValue(value, path);
}

/**
 * @template T
 * @template {boolean} [R=true]
 * @param {Check<T>} itemValidator
 * @param {{requiredItem?: R}} [options]
 * @returns {Check<Array<R extends true ? T : T | null | undefined>>}
 */
export const checkArray = (itemValidator, { requiredItem } = {}) => (value, path) => {
  if (!Array.isArray(value)) failShape(`${path} expected array`);
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (isMissing(item)) {
      if (requiredItem === undefined || requiredItem) failShape(`${path}[${index}] missing required value`);
      continue;
    }
    itemValidator(item, `${path}[${index}]`);
  }
};

/**
 * @template {Record<string, Field>} F
 * @template {keyof F & string} [K=never]
 * @param {unknown} value
 * @param {string} path
 * @param {F} fields
 * @param {{closed?: boolean, requiredKeys?: readonly K[]}} [options]
 * @returns {asserts value is CheckedRecord<F, K>}
 */
export function checkRecord(value, path, fields, { closed = false, requiredKeys = [] } = {}) {
  if (!isPlainObject(value)) failShape(`${path} expected object`);
  if (closed) {
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(fields, key)) failShape(`unknown metadata field: ${key}`);
    }
  }
  for (const key of requiredKeys) {
    if (!Object.hasOwn(value, key) || value[key] === undefined) failShape(`missing required field: ${key}`);
  }
  for (const [key, spec] of Object.entries(fields)) {
    const entry = value[key];
    if (isMissing(entry)) {
      if (spec.required) failShape(`${path}.${key} missing required value`);
      continue;
    }
    spec.validate(entry, `${path}.${key}`);
  }
}

/**
 * @template {Record<string, Field>} F
 * @template {keyof F & string} [K=never]
 * @param {F} fields
 * @param {{closed?: boolean, requiredKeys?: readonly K[]}} [options]
 * @returns {Check<CheckedRecord<F, K>>}
 */
export const recordOf = (fields, options) => (value, path) => checkRecord(value, path, fields, options);

/** @template T @param {Check<T>} validate @returns {{required: true, validate: Check<T>}} */
export const req = (validate) => ({ required: true, validate });
/** @template T @param {Check<T>} validate @returns {{required: false, validate: Check<T>}} */
export const opt = (validate) => ({ required: false, validate });
