import { failureText } from './failure.js';

const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ERR_NETWORK',
  'ERR_INTERNET_DISCONNECTED',
  'ECONNRESET',
]);
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'ECONNABORTED']);
const TIMEOUT_STATUSES = new Set([502, 503, 504]);

const RAW_PREFIX = /^(?:(?:TypeError|DOMException|TimeoutError|AbortError|Error)\s*:\s*|StudyHub sidecar returned\s+)?/i;
const NETWORK_MESSAGE = new RegExp(
  `${RAW_PREFIX.source}(?:failed to fetch(?:\\b|$)|fetch failed(?:\\b|$)|load failed(?:\\b|$)|networkerror\\b|network request failed(?:\\b|$)|(?:connect\\s+|getaddrinfo\\s+)?(?:econnrefused|enotfound|eai_again|err_network|err_internet_disconnected|econnreset)\\b|net::err_(?:internet_disconnected|network_changed|name_not_resolved|connection_refused|connection_reset|failed)\\b)`,
  'i',
);
const TIMEOUT_MESSAGE = new RegExp(
  `${RAW_PREFIX.source}(?:timeouterror(?:\\b|$)|(?:the operation (?:was )?)?aborted due to timeout(?:\\b|$)|(?:the )?request timed? ?out(?:\\b|$)|(?:operation |connection |connect |read |socket )?timed out(?:\\b|$)|(?:connect\\s+)?etimedout\\b|(?:http|status)\\s*[:=]?\\s*50[234](?:\\b|$)|50[234]\\s+(?:bad gateway|service unavailable|gateway time-?out)\\b)`,
  'i',
);
const HAS_HAN = /[\u3400-\u9fff]/;

export const TRANSPORT_ERROR_KEYS = Object.freeze({
  network: '检查网络后重试。',
  timeout: '请求超时，请检查网络后重试。',
});
export const PAYLOAD_TOO_LARGE_KEY = '请求体超过单次传输上限，请刷新页面后重试（备份文件会自动分片上传）。';

let registeredUi = null;

/** Let the UI i18n layer register ui() without pulling English JSON catalogues into Node-only callers. */
export function registerUiTranslator(translate) {
  if (typeof translate === 'function') registeredUi = translate;
}

/**
 * Create a localized `payload-too-large` error for HTTP 413 responses across Web and Desktop transports.
 * @param {unknown} [cause]
 * @returns {Error & { code: string, cause?: unknown }}
 */
export function createPayloadTooLargeError(cause) {
  const message = registeredUi ? registeredUi(PAYLOAD_TOO_LARGE_KEY) : PAYLOAD_TOO_LARGE_KEY;
  return Object.assign(new Error(message), {
    code: 'payload-too-large',
    ...(cause !== undefined ? { cause } : {}),
  });
}

/** Classify raw offline/network or timeout/gateway failures without hijacking localized domain errors. */
export function classifyTransportFailure(failure) {
  if (!failure) return null;
  const raw = failureText(failure);
  const causeMessage = String(failure?.cause?.message || '');
  if (HAS_HAN.test(raw) || HAS_HAN.test(causeMessage)) return null;
  const name = String(failure?.name || failure?.cause?.name || '');
  const code = String(failure?.code || failure?.cause?.code || '').toUpperCase();
  const status = Number(failure?.status ?? failure?.statusCode);
  if (name === 'TimeoutError' || TIMEOUT_CODES.has(code) || TIMEOUT_STATUSES.has(status)) return 'timeout';
  if (NETWORK_CODES.has(code)) return 'network';
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (TIMEOUT_MESSAGE.test(trimmed)) return 'timeout';
  if (NETWORK_MESSAGE.test(trimmed)) return 'network';
  return null;
}

let registeredFormatter = null;

/** Let the UI async layer plug in localized friendlyErrorMessage without pulling i18n/React into Node-only callers. */
export function registerTransportErrorFormatter(formatter) {
  if (typeof formatter === 'function') registeredFormatter = formatter;
}

/** Format a failure using the registered UI formatter when loaded, else plain-Node fallback copy. */
export function formatTransportFailure(failure) {
  if (registeredFormatter) return registeredFormatter(failure);
  const kind = classifyTransportFailure(failure);
  return kind ? TRANSPORT_ERROR_KEYS[kind] : failureText(failure);
}
