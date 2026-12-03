/**
 * Browser-side structured diagnostic error logger (#2005).
 * Pure browser ESM with zero server/Node/lib imports so it can be inlined
 * cleanly into `ui/host.jsx` without adding synchronous chunk dependencies
 * or expanding `tests/fixtures/ui-lib-allow-list.txt`.
 */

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

const URL_USERINFO = /\/\/[^/\s@]+@/g;
const URL_SECRET_PARAM = /([?&](?:(?:api|access|refresh|id|auth|client|x-goog-api|x-api)[_-]?)?(?:key|token|secret|password|passwd|auth|sig|signature)=)[^&#\s"'<>]+/gi;
const KEY_VALUE_SECRET = /((?<![\w-])(?:[A-Za-z0-9]+[_-]){0,4}(?:password|passwd|secret\w*|token|api[_-]?key|authorization)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)[^\s"',;}&]+/gi;
const BEARER_TOKEN = /\b(Bearer\s+)[^\s"',;}&]+/gi;
const PREFIXED_API_KEY = /(?<![\w-])(?:sk|pk|rk|ghp|gho|gsk|hf|xox[abp])[-_][A-Za-z0-9_-]{12,}/g;
const GOOGLE_API_KEY = /(?<![\w-])AIza[0-9A-Za-z_-]{16,}/g;
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]{5,})?\b/g;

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

function cleanText(value, limit = MAX_MESSAGE_LENGTH) {
  const redacted = redactDiagnosticSecrets(value)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!redacted) return '';
  return redacted.length > limit ? `${redacted.slice(0, Math.max(1, limit - 1))}…` : redacted;
}

function cleanModule(value) {
  const cleaned = cleanText(value, MAX_MODULE_LENGTH).replace(/[\s[\]]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'unknown';
}

function cleanToken(value, limit = MAX_FIELD_LENGTH) {
  return cleanText(value, limit).replace(/\s+/g, '_');
}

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

function safeReadProp(target, key) {
  try {
    return target?.[key];
  } catch {
    return undefined;
  }
}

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

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {};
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
