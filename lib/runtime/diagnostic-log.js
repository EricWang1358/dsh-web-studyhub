/**
 * Structured diagnostic error logger for server/runtime modules (#2005).
 * Zero dependencies so both host code and the job kernel (`lib/jobs/*`) can
 * emit correlated `[studyhub:<module>]` errors without pulling in domain code.
 */

/** @typedef {string | readonly unknown[]} Redactions */
/** @typedef {{name?: unknown, message?: unknown, code?: unknown, timeoutMs?: unknown}} ErrorFields */
/** @typedef {Error & {code?: unknown, timeoutMs?: unknown}} LoggedError */
/** @typedef {{module?: unknown, requestId?: unknown, action?: unknown, jobId?: unknown, code?: unknown,
 * message?: unknown, error?: unknown, meta?: unknown, logger?: (line: string, record: Record<string, unknown>) => void}} LogInput */

const MAX_MESSAGE_LENGTH = 500;
const MAX_FIELD_LENGTH = 128;
const MAX_MODULE_LENGTH = 64;
const DEFAULT_REQUEST_ID = 'none';
const RESERVED_META_KEYS = new Set([
  'module',
  'requestId',
  'jobId',
  'action',
  'code',
  'message',
  'errorName',
  'errorMessage',
]);

const URL_USERINFO = /\/\/[^/?#\s"'<>]+@/g;
const URL_SECRET_PARAM = /([?&](?:(?:api|access|refresh|id|auth|client|x-goog-api|x-api)[_-]?)?(?:key|token|secret|password|passwd|auth|sig|signature)=)[^&#\s"'<>]+/gi;
const KEY_VALUE_SECRET = /((?<![\w-])(?:[A-Za-z0-9]+[_-]){0,4}(?:password|passwd|secret\w*|token|api[_-]?key|authorization)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)[^\s"',;}&]+/gi;
const BEARER_TOKEN = /\b(Bearer\s+)[^\s"',;}&]+/gi;
const PREFIXED_API_KEY = /(?<![\w-])(?:sk|pk|rk|ghp|gho|gsk|hf|xox[abp])[-_][A-Za-z0-9_-]{12,}/g;
const GOOGLE_API_KEY = /(?<![\w-])AIza[0-9A-Za-z_-]{16,}/g;
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]{5,})?\b/g;
const MIN_LITERAL_SECRET_LENGTH = 8;

/** @param {unknown} value */
export function redactDiagnosticSecrets(value) {
  if (value === null || value === undefined) return '';
  let raw;
  try {
    raw = typeof value === 'string' ? value : String(value);
  } catch {
    return '[Unprintable]';
  }
  return raw
    .replace(URL_USERINFO, '//***@')
    .replace(URL_SECRET_PARAM, '$1***')
    .replace(KEY_VALUE_SECRET, '$1***')
    .replace(BEARER_TOKEN, '$1***')
    .replace(JWT_TOKEN, '***')
    .replace(PREFIXED_API_KEY, '***')
    .replace(GOOGLE_API_KEY, '***');
}

/** @param {unknown} secrets */
function normalizeLiteralSecrets(secrets) {
  if (!secrets) return [];
  const list = typeof secrets === 'string' ? [secrets] : Array.isArray(secrets) ? secrets : [];
  if (list.length === 0) return [];
  return [...new Set(
    list
      .filter((item) => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length >= MIN_LITERAL_SECRET_LENGTH),
  )].sort((a, b) => b.length - a.length);
}

/**
 * Redacts explicit literal secrets (trimmed length >= 8, plus URL-encoded form)
 * before applying canonical pattern-based redaction (`redactDiagnosticSecrets`).
 * Always call before `.slice(...)` so truncation cannot split a secret past regex bounds.
 */
/** @param {unknown} value @param {Redactions} [secrets] */
export function redactSecretText(value, secrets = []) {
  if (value === null || value === undefined) return '';
  let text;
  try {
    text = typeof value === 'string' ? value : String(value);
  } catch {
    return '[Unprintable]';
  }
  if (text) {
    for (const secret of normalizeLiteralSecrets(secrets)) {
      if (text.includes(secret)) text = text.split(secret).join('***');
      const encoded = encodeURIComponent(secret);
      if (encoded !== secret && encoded.length >= MIN_LITERAL_SECRET_LENGTH && text.includes(encoded)) {
        text = text.split(encoded).join('***');
      }
    }
  }
  return redactDiagnosticSecrets(text);
}

/**
 * Redacts secret strings inside a non-2xx provider error response body
 * (`string`, `{ message }`, `{ error: string }`, or `{ error: { message, status, details } }`).
 */
/** @param {unknown} body @param {Redactions} [secrets] */
export function redactErrorBody(body, secrets = []) {
  if (typeof body === 'string') return redactSecretText(body, secrets);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  /** @type {Record<string, unknown>} */
  const next = { ...body };
  if (typeof next.message === 'string') next.message = redactSecretText(next.message, secrets);
  if (typeof next.error === 'string') {
    next.error = redactSecretText(next.error, secrets);
  } else if (next.error && typeof next.error === 'object' && !Array.isArray(next.error)) {
    /** @type {Record<string, unknown>} */
    const error = { ...next.error };
    if (typeof error.message === 'string') error.message = redactSecretText(error.message, secrets);
    if (typeof error.status === 'string') error.status = redactSecretText(error.status, secrets);
    if (Array.isArray(error.details)) {
      error.details = error.details.map(/** @param {{fieldViolations?: unknown} | null} item */ (item) => {
        if (!item || typeof item !== 'object' || !Array.isArray(item.fieldViolations)) return item;
        return {
          ...item,
          fieldViolations: item.fieldViolations.map(/** @param {{field?: unknown, description?: unknown} | null} violation */ (violation) => (
            violation && typeof violation === 'object'
              ? {
                ...violation,
                ...(typeof violation.field === 'string' ? { field: redactSecretText(violation.field, secrets) } : {}),
                ...(typeof violation.description === 'string' ? { description: redactSecretText(violation.description, secrets) } : {}),
              }
              : violation
          )),
        };
      });
    }
    next.error = error;
  }
  return next;
}

/**
 * Returns a redacted copy of a caught transport/network error while preserving
 * `name`, `code`, and redacted `cause` (`name`, `code`, `timeoutMs`) for retry/timeout logic.
 */
/** @param {unknown} value @param {Redactions} [secrets] */
export function redactTransportError(value, secrets = []) {
  const error = /** @type {(ErrorFields & {resourceAdmission?: unknown, cause?: ErrorFields | null}) | null | undefined} */ (value);
  if (!error || error?.name === 'AbortError' || error?.resourceAdmission) return error;
  /** @type {LoggedError} */
  const wrapped = new Error(redactSecretText(error?.message || error, secrets));
  if (typeof error?.name === 'string' && error.name) wrapped.name = error.name;
  if (error?.code !== undefined) wrapped.code = typeof error.code === 'string' ? redactSecretText(error.code, secrets) : error.code;
  if (error?.cause !== undefined) {
    /** @type {LoggedError} */
    const cause = new Error(redactSecretText(error.cause?.message || error.cause, secrets));
    if (typeof error.cause?.name === 'string' && error.cause.name) cause.name = error.cause.name;
    if (error.cause?.code !== undefined) cause.code = typeof error.cause.code === 'string' ? redactSecretText(error.cause.code, secrets) : error.cause.code;
    if (error.cause?.timeoutMs !== undefined) cause.timeoutMs = error.cause.timeoutMs;
    wrapped.cause = cause;
  }
  return wrapped;
}

/** @param {unknown} value */
function cleanText(value, limit = MAX_MESSAGE_LENGTH) {
  const redacted = redactDiagnosticSecrets(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!redacted) return '';
  return redacted.length > limit ? `${redacted.slice(0, Math.max(1, limit - 1))}…` : redacted;
}

/** @param {unknown} value */
function cleanModule(value) {
  const cleaned = cleanText(value, MAX_MODULE_LENGTH).replace(/[\s[\]]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'unknown';
}

/** @param {unknown} value */
function cleanToken(value, limit = MAX_FIELD_LENGTH) {
  return cleanText(value, limit).replace(/\s+/g, '_');
}

/** @param {unknown} value */
function safeJsonPreview(value, limit = MAX_MESSAGE_LENGTH) {
  const seen = new WeakSet();
  try {
    const serialized = JSON.stringify(value, (_key, entry) => {
      if (typeof entry === 'bigint') return `${entry}n`;
      if (typeof entry === 'symbol') return String(entry);
      if (typeof entry === 'function') return '[Function]';
      if (entry && typeof entry === 'object') {
        if (seen.has(entry)) return '[Circular]';
        seen.add(entry);
      }
      return entry;
    });
    return cleanText(serialized ?? '', limit);
  } catch {
    return '[Unserializable]';
  }
}

/** @param {object} target @param {string} key */
function safeReadProp(target, key) {
  try {
    return /** @type {Record<string, unknown>} */ (target)?.[key];
  } catch {
    return undefined;
  }
}

/** @param {unknown} error */
function describeError(error) {
  if (error === undefined) return null;
  if (error === null) return { name: '', message: 'null', code: '' };
  if (typeof error === 'string') return { name: '', message: cleanText(error), code: '' };
  if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
    return { name: '', message: cleanText(String(error)), code: '' };
  }
  if (typeof error === 'symbol') {
    return { name: '', message: cleanText(Symbol.prototype.toString.call(error)), code: '' };
  }
  if (typeof error !== 'object') {
    return { name: '', message: cleanText(typeof error), code: '' };
  }
  const rawName = safeReadProp(error, 'name');
  const rawMessage = safeReadProp(error, 'message');
  const rawCode = safeReadProp(error, 'code');
  const name = typeof rawName === 'string' ? cleanToken(rawName, 64) : '';
  let message = rawMessage !== undefined && rawMessage !== null ? cleanText(rawMessage) : '';
  const code = (typeof rawCode === 'string' || typeof rawCode === 'number') ? cleanToken(String(rawCode), 64) : '';
  if (!message) {
    const preview = safeJsonPreview(error);
    if (preview && preview !== '{}' && preview !== '[]') message = preview;
  }
  return { name, message, code };
}

/** @param {unknown} meta */
function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {};
  /** @type {Record<string, boolean | number | string>} */
  const result = {};
  let entries;
  try {
    entries = Object.entries(meta);
  } catch {
    return result;
  }
  for (const [rawKey, rawValue] of entries) {
    if (rawValue === undefined || rawValue === null) continue;
    const key = cleanToken(rawKey, 40);
    if (!key || RESERVED_META_KEYS.has(key)) continue;
    if (typeof rawValue === 'boolean') {
      result[key] = rawValue;
    } else if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
      result[key] = rawValue;
    } else if (typeof rawValue === 'string') {
      const cleaned = cleanText(rawValue, MAX_FIELD_LENGTH);
      if (cleaned) result[key] = cleaned;
    }
  }
  return result;
}

/** @param {LogInput} options */
export function formatErrorLog(options) {
  const opts = options && typeof options === 'object' ? options : {};
  const moduleName = cleanModule(opts.module);
  const requestId = cleanToken(opts.requestId, MAX_FIELD_LENGTH) || DEFAULT_REQUEST_ID;
  const action = cleanToken(opts.action, MAX_FIELD_LENGTH);
  const jobId = cleanToken(opts.jobId, MAX_FIELD_LENGTH);
  const errorInfo = Object.prototype.hasOwnProperty.call(opts, 'error') ? describeError(opts.error) : null;
  const code = cleanToken(opts.code, 64) || errorInfo?.code || '';
  const cleanMessage = cleanText(opts.message);
  const meta = sanitizeMeta(opts.meta);

  const errorText = errorInfo
    ? (errorInfo.name && errorInfo.name !== 'Error' && errorInfo.message && !errorInfo.message.startsWith(`${errorInfo.name}:`)
      ? cleanText(`${errorInfo.name}: ${errorInfo.message}`)
      : (errorInfo.message || errorInfo.name))
    : '';

  const tags = [`[studyhub:${moduleName}]`, `requestId=${requestId}`];
  if (action) tags.push(`action=${action}`);
  if (jobId) tags.push(`jobId=${jobId}`);
  if (code) tags.push(`code=${code}`);
  for (const [key, value] of Object.entries(meta)) {
    tags.push(`${key}=${typeof value === 'string' ? cleanToken(value, MAX_FIELD_LENGTH) : String(value)}`);
  }

  let body = '';
  if (cleanMessage && errorText) {
    body = cleanMessage.endsWith(':') ? `${cleanMessage} ${errorText}` : `${cleanMessage}: ${errorText}`;
  } else {
    body = cleanMessage || errorText;
  }

  const line = body ? `${tags.join(' ')} ${body}` : tags.join(' ');
  const record = {
    module: moduleName,
    requestId,
    ...(action ? { action } : {}),
    ...(jobId ? { jobId } : {}),
    ...(code ? { code } : {}),
    ...(cleanMessage ? { message: cleanMessage } : {}),
    ...(errorInfo?.name ? { errorName: errorInfo.name } : {}),
    ...(errorInfo?.message ? { errorMessage: errorInfo.message } : {}),
    ...meta,
  };
  return { line, record };
}

/** @param {LogInput} options */
export function logError(options) {
  let formatted;
  try {
    formatted = formatErrorLog(options);
  } catch {
    formatted = {
      line: '[studyhub:unknown] requestId=none diagnostic log formatting failed',
      record: { module: 'unknown', requestId: DEFAULT_REQUEST_ID, message: 'diagnostic log formatting failed' },
    };
  }
  try {
    const customLogger = options && typeof options === 'object' ? options.logger : undefined;
    if (typeof customLogger === 'function') {
      customLogger(formatted.line, formatted.record);
    } else if (typeof console !== 'undefined' && typeof console?.error === 'function') {
      console.error(formatted.line, formatted.record);
    }
  } catch {
    /* Diagnostic logging must never throw into callers. */
  }
  return formatted;
}
