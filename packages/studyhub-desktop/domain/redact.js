// @ts-check

const DEFAULT_DETAIL_LIMIT = 300;
const MIN_PREFIX_SECRET_LENGTH = 16;
const SECRET_PREFIX_LENGTH = 12;
const MAX_CAUSE_DEPTH = 3;

const URL_USERINFO = /(\/\/)[^\s/@"'<>]+@/g;
const URL_SECRET_PARAM = /([?&](?:(?:api|access|refresh|id|auth|client|x-goog-api|x-api|x-amz)[_-]?)?(?:key|token|secret|password|passwd|auth|sig|signature|credential)=)[^&#\s"'<>]+/gi;
const JSON_SECRET_FIELD = /("[\w-]*(?:api[_-]?key|apiKey|authorization|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|client[_-]?secret|x-api-key|secret(?:[_-]?key)?|token|password|passwd)"\s*:\s*")(?:\\.|[^"\\])+(")/gi;
const AUTH_HEADER_SECRET = /\b((?:Proxy-)?Authorization["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)[^\s"',;}\]\r\n]+/gi;
const BEARER_TOKEN = /\b(Bearer\s+)[^\s"',;}\]\r\n]+/gi;
const BASIC_BASE64_TOKEN = /\b(Basic\s+)(?=[A-Za-z0-9+/]{12,}={0,2}(?![A-Za-z0-9+/=]))(?![A-Z]?[a-z]+(?![A-Za-z0-9+/=]))[A-Za-z0-9+/]{12,}={0,2}/g;
const KEY_VALUE_SECRET = /((?<![\w-])(?:[A-Za-z0-9]+[_-]){0,4}(?:password|passwd|client[_-]?secret|secret(?:[_-]?key)?|access[_-]?token|refresh[_-]?token|auth[_-]?token|id[_-]?token|token|api[_-]?key|apikey)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)[^\s"',;}\]\r\n&]+/gi;
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]{5,})?\b/g;
const PREFIXED_API_KEY = /(?<![\w-])(?:github_pat_[A-Za-z0-9_]{12,}|(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|gsk|hf|xox[abp])[-_][A-Za-z0-9_-]{10,})/g;
const GOOGLE_API_KEY = /(?<![\w-])AIza[0-9A-Za-z_-]{16,}/g;

/**
 * Redact API keys, Bearer/Basic/header credentials, URL userinfo, secret query params,
 * JSON/KV credential fields, JWTs, and explicit key + prefix from error/diagnostic text.
 * @param {unknown} text
 * @param {string} [secret]
 * @returns {string}
 */
export function redactSecret(text, secret = '') {
  let clean;
  try {
    clean = String(text ?? '');
  } catch {
    return '[Unprintable]';
  }
  clean = clean
    .replace(URL_USERINFO, '$1••••@')
    .replace(URL_SECRET_PARAM, '$1••••')
    .replace(JSON_SECRET_FIELD, '$1••••$2')
    .replace(AUTH_HEADER_SECRET, '$1••••')
    .replace(BEARER_TOKEN, '$1••••')
    .replace(BASIC_BASE64_TOKEN, '$1••••')
    .replace(KEY_VALUE_SECRET, '$1••••')
    .replace(JWT_TOKEN, '••••')
    .replace(PREFIXED_API_KEY, '••••')
    .replace(GOOGLE_API_KEY, '••••');

  const key = typeof secret === 'string' ? secret.trim() : '';
  if (key) {
    clean = clean.split(key).join('••••');
    if (key.length >= MIN_PREFIX_SECRET_LENGTH) {
      clean = clean.split(key.slice(0, SECRET_PREFIX_LENGTH)).join('••••');
    }
  }
  return clean;
}

/**
 * Safely read an own or prototype property without letting hostile getters throw.
 * @param {unknown} target
 * @param {string} key
 * @returns {unknown}
 */
function safeReadProp(target, key) {
  if (target === null || target === undefined || typeof target !== 'object') return undefined;
  try {
    return /** @type {Record<string, unknown>} */ (target)[key];
  } catch {
    return undefined;
  }
}

/**
 * Read a string/number property safely and return a redacted, clipped token (or undefined).
 * @param {unknown} error
 * @param {string} key
 * @param {string} secret
 * @returns {string | undefined}
 */
function readRedactedToken(error, key, secret) {
  const raw = safeReadProp(error, key);
  if (typeof raw !== 'string' && typeof raw !== 'number') return undefined;
  const trimmed = String(raw).trim();
  return trimmed ? clipDetail(redactSecret(trimmed, secret), 64) : undefined;
}

/**
 * Extract the primary redacted message text for one error object.
 * @param {object} error
 * @param {string} secret
 * @returns {string}
 */
function primaryErrorText(error, secret) {
  const rawMessage = safeReadProp(error, 'message');
  if (rawMessage !== undefined && rawMessage !== null) {
    const text = clipDetail(redactSecret(rawMessage, secret));
    if (text) return text;
  }
  const name = readRedactedToken(error, 'name', secret);
  return name && name !== 'Error' ? name : '';
}

/**
 * Extract a bounded, single-line, secret-redacted error summary including nested `cause` chains.
 * @param {unknown} error
 * @param {string} secret
 * @param {WeakSet<object>} seen
 * @param {number} depth
 * @returns {string}
 */
function extractRedactedMessage(error, secret, seen, depth) {
  if (error === null || error === undefined) return '';
  if (typeof error !== 'object') return clipDetail(redactSecret(error, secret));
  if (seen.has(error)) return '';
  seen.add(error);

  const main = primaryErrorText(error, secret);
  if (depth >= MAX_CAUSE_DEPTH) return main;
  const cause = safeReadProp(error, 'cause');
  const causeMsg = cause === undefined || cause === null ? '' : extractRedactedMessage(cause, secret, seen, depth + 1);
  if (!causeMsg || main.includes(causeMsg)) return main;
  return main ? `${main} (cause: ${causeMsg})` : `cause: ${causeMsg}`;
}

/**
 * Serialize a plain/hostile object safely into a bounded text preview without throwing.
 * @param {object} value
 * @returns {string}
 */
function safeObjectPreview(value) {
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
    return typeof serialized === 'string' && serialized ? serialized : '[Unserializable]';
  } catch {
    return '[Unserializable]';
  }
}

/**
 * Produce a redacted, plain error descriptor suitable for structured diagnostic logging.
 * Preserves `name`, `code`, and redacted `message` (with nested `cause` context) while stripping raw stacks.
 * Never returns the raw unredacted error object.
 * @param {unknown} error
 * @param {string} [secret]
 * @returns {unknown}
 */
export function redactErrorForLog(error, secret = '') {
  if (error === null || error === undefined) return error;
  if (typeof error !== 'object') return redactSecret(error, secret);
  const name = readRedactedToken(error, 'name', secret);
  const code = readRedactedToken(error, 'code', secret);
  const message = extractRedactedMessage(error, secret, new WeakSet(), 0);
  if (!name && !code && !message) {
    return { message: clipDetail(redactSecret(safeObjectPreview(error), secret)) || '[Unserializable]' };
  }
  return { ...(name ? { name } : {}), ...(code ? { code } : {}), ...(message ? { message } : {}) };
}

/**
 * Return the last 4 characters of a stored secret for non-sensitive UI display.
 * @param {string} [secret]
 * @returns {string}
 */
export function keyLast4(secret = '') {
  const key = typeof secret === 'string' ? secret.trim() : '';
  if (!key) return '';
  return key.length <= 4 ? key : key.slice(-4);
}

/**
 * Collapse whitespace and cap diagnostic text length.
 * @param {unknown} text
 * @param {number} [limit]
 * @returns {string}
 */
export function clipDetail(text, limit = DEFAULT_DETAIL_LIMIT) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
}
