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

export const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isMissing = (value) => value === undefined || value === null;
export const failShape = (message) => { throw new TypeError(message); };

export const checkWord = (value, path) => {
  if (typeof value !== 'string' || value.length < 1) failShape(`${path} expected string length >= 1`);
};
export const checkString = (value, path) => {
  if (typeof value !== 'string') failShape(`${path} expected string`);
};
export const checkBoolean = (value, path) => {
  if (typeof value !== 'boolean') failShape(`${path} expected boolean`);
};
export const checkInteger = (minimum = 0) => (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value < minimum) {
    failShape(`${path} expected integer >= ${minimum}`);
  }
};
export const checkFiniteRange = (minimum, maximum) => (value, path) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    failShape(`${path} expected finite number in [${minimum}, ${maximum}]`);
  }
};
export const checkOneOf = (values) => (value, path) => {
  if (!values.includes(value)) failShape(`${path} expected one of ${values.join(' | ')}`);
};
export const checkConst = (expected) => (value, path) => {
  if (value !== expected) failShape(`${path} expected ${String(expected)}`);
};
export const checkTimestamp = (value, path) => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) failShape(`${path}: invalid observed timestamp`);
};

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
  if (kind === 'object') {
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

export function checkPlainData(value, path) {
  if (!isPlainObject(value)) failShape(`${path} expected object`);
  checkJsonValue(value, path);
}

export const checkArray = (itemValidator, { requiredItem = true } = {}) => (value, path) => {
  if (!Array.isArray(value)) failShape(`${path} expected array`);
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    if (isMissing(item)) {
      if (requiredItem) failShape(`${path}[${index}] missing required value`);
      continue;
    }
    itemValidator(item, `${path}[${index}]`);
  }
};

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

export const req = (validate) => ({ required: true, validate });
export const opt = (validate) => ({ required: false, validate });
