// @ts-check

const DEFAULT_FALLBACK = 'Unexpected error';
const DEFAULT_MAX_LENGTH = 500;
const MAX_CAUSE_DEPTH = 4;
const MAX_AGGREGATE_ERRORS = 3;
const DEFAULT_CLEANUP_TIMEOUT_MS = 2000;

/** @type {WeakMap<object, () => void>} */
const installedGuards = new WeakMap();

/**
 * Safely read a property from an arbitrary value without throwing if a getter explodes.
 * @param {unknown} obj
 * @param {string} key
 * @returns {unknown}
 */
function safeRead(obj, key) {
  if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) return undefined;
  try {
    return /** @type {Record<string, unknown>} */ (obj)[key];
  } catch {
    return undefined;
  }
}

/**
 * Safely convert a primitive or object to string without crashing on Object.create(null) or throwing toString().
 * @param {unknown} value
 * @returns {string}
 */
function safeToString(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (typeof value === 'symbol') return value.description ? `Symbol(${value.description})` : 'Symbol()';
  if (typeof value === 'function') return value.name ? `[Function ${value.name}]` : '[Function]';
  try {
    const fn = safeRead(value, 'toString');
    if (typeof fn === 'function') {
      const str = fn.call(value);
      if (typeof str === 'string' && str !== '[object Object]') return str;
    }
  } catch {
    /* ignore hostile toString */
  }
  return '';
}

/**
 * Redact common credential/token patterns so secrets never leak to stderr, HTTP responses, or worker error payloads.
 * @param {string} text
 * @returns {string}
 */
function redactSecrets(text, maxScanLength = DEFAULT_MAX_LENGTH * 8) {
  let out = text.length > maxScanLength ? text.slice(0, maxScanLength) : text;
  // URL embedded credentials: scheme://user:pass@host or scheme://TOKEN@host -> scheme://[REDACTED]@host
  out = out.replace(/\b([a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi, '$1[REDACTED]@');
  // Bearer / Basic schemes
  out = out.replace(/\b(Bearer|Basic)\s+[^\s"',;}\]\r\n]+/gi, '$1 [REDACTED]');
  // Authorization headers without Bearer/Basic prefix
  out = out.replace(/\b(authorization\s*:\s*)(?!(?:Bearer|Basic)\s+\[REDACTED\])[^\s"',;}\]\r\n]+/gi, '$1[REDACTED]');
  // OpenAI / Anthropic / DeepSeek style sk-... API keys (start of token only, so paths like desk-foo are untouched)
  out = out.replace(/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]');
  // JSON credential fields
  out = out.replace(/("[\w-]*(?:api[_-]?key|apiKey|authorization|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|token|secret|password|passwd)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2');
  // Query string, env var, header, or key=value credential parameters (supports prefixes like STUDY_API_KEY=, x-api-key:, and quoted values)
  out = out.replace(/(?<![A-Za-z0-9])([\w-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|token|secret|password|passwd))(\s*[=:]\s*)(?!\[REDACTED\])(?:"[^"]*"|'[^']*'|[^\s&,;}\]\r\n]+)/gi, '$1$2[REDACTED]');
  return out;
}

/**
 * Strip embedded stack trace lines and collapse newlines/whitespace into a clean single line.
 * @param {string} text
 * @returns {string}
 */
function stripStackAndCollapse(text) {
  const withoutStack = text.split(/\r?\n\s+at\s+/)[0] || '';
  return withoutStack.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Bound string length cleanly with an ellipsis when truncated.
 * @param {string} text
 * @param {number} maxLength
 * @returns {string}
 */
function clampText(text, maxLength) {
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3)}...`;
}

/**
 * Extract a concise single-line message from an error value with cycle and depth guards.
 * @param {unknown} error
 * @param {{ includeCode: boolean, depth: number, seen: WeakSet<object> }} state
 * @returns {string}
 */
function extractErrorText(error, state) {
  if (error === null || error === undefined) return '';
  if (typeof error !== 'object') return stripStackAndCollapse(safeToString(error));

  const obj = /** @type {object} */ (error);
  if (state.seen.has(obj)) return '';
  state.seen.add(obj);

  const rawCode = safeRead(obj, 'code');
  const code = (typeof rawCode === 'string' || typeof rawCode === 'number') ? String(rawCode).trim() : '';

  const rawMessage = safeRead(obj, 'message');
  let mainText = typeof rawMessage === 'string' ? stripStackAndCollapse(rawMessage) : '';

  if (!mainText) {
    const altError = safeRead(obj, 'error');
    if (typeof altError === 'string') mainText = stripStackAndCollapse(altError);
    else if (altError && typeof altError === 'object' && state.depth < MAX_CAUSE_DEPTH) {
      mainText = extractErrorText(altError, { ...state, depth: state.depth + 1 });
    }
  }

  if (!mainText) {
    const rawName = safeRead(obj, 'name');
    const fallbackStr = stripStackAndCollapse(safeToString(obj));
    if (fallbackStr) mainText = fallbackStr;
    else if (typeof rawName === 'string' && rawName.trim() && rawName !== 'Error') mainText = rawName.trim();
  }

  let combined = mainText;
  let causeText = '';

  if (state.depth < MAX_CAUSE_DEPTH) {
    const rawErrors = safeRead(obj, 'errors');
    if (Array.isArray(rawErrors) && rawErrors.length > 0) {
      const childTexts = [];
      for (const child of rawErrors.slice(0, MAX_AGGREGATE_ERRORS)) {
        const childText = extractErrorText(child, { ...state, depth: state.depth + 1 });
        if (childText) childTexts.push(childText);
      }
      if (childTexts.length > 0) {
        const group = `(${childTexts.join('; ')})`;
        combined = combined ? `${combined} ${group}` : group;
      }
    }

    const cause = safeRead(obj, 'cause');
    if (cause !== undefined && cause !== null) {
      const nextCause = extractErrorText(cause, { ...state, depth: state.depth + 1 });
      if (nextCause && !mainText.includes(nextCause)) causeText = nextCause;
    }
  }

  if (causeText) {
    combined = combined ? `${combined}: caused by: ${causeText}` : `caused by: ${causeText}`;
  }
  combined = combined.trim();
  if (state.includeCode && code && (!combined || !combined.includes(code))) {
    combined = combined ? `[${code}] ${combined}` : `[${code}]`;
  }
  return combined;
}

/**
 * Format any thrown value into a single bounded, stack-free, secret-redacted human-readable string.
 * @param {unknown} error
 * @param {{ fallback?: string, maxLength?: number, includeCode?: boolean }} [options]
 * @returns {string}
 */
export function formatRuntimeError(error, { fallback = DEFAULT_FALLBACK, maxLength = DEFAULT_MAX_LENGTH, includeCode = true } = {}) {
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : DEFAULT_MAX_LENGTH;
  const scanCap = Math.max(limit * 8, DEFAULT_MAX_LENGTH * 8);
  const safeFallback = clampText(redactSecrets(stripStackAndCollapse(String(fallback || DEFAULT_FALLBACK)), scanCap) || DEFAULT_FALLBACK, limit);
  const extracted = extractErrorText(error, { includeCode: Boolean(includeCode), depth: 0, seen: new WeakSet() });
  if (!extracted) return safeFallback;
  const cleaned = redactSecrets(stripStackAndCollapse(extracted), scanCap);
  return cleaned ? clampText(cleaned, limit) : safeFallback;
}

/**
 * Validate whether a value represents an integer TCP/UDP port in [0, 65535].
 * Accepts integers and trimmed base-10 integer strings (e.g. "4321", "0").
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidPort(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= 65535;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return false;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 65535;
  }
  return false;
}

/**
 * @typedef {{
 *   on: (event: string, listener: (error: unknown) => void) => unknown,
 *   off: (event: string, listener: (error: unknown) => void) => unknown,
 * }} ProcessErrorTarget
 */

/**
 * @typedef {{
 *   stderr?: { write?: (chunk: string) => unknown },
 *   exit?: (code?: number) => unknown,
 * } & ProcessErrorTarget} RuntimeProcessLike
 */

/** @returns {RuntimeProcessLike} */
function defaultRuntimeProcess() {
  return /** @type {RuntimeProcessLike} */ (/** @type {Record<string, unknown>} */ (globalThis).process);
}

/**
 * Install idempotent, non-reentrant `uncaughtException` and `unhandledRejection` guards on `target`.
 * Returns a `dispose()` function that removes the exact listeners cleanly.
 * @param {{
 *   name?: string,
 *   onFatal?: (error: unknown, kind: 'uncaughtException' | 'unhandledRejection') => unknown,
 *   exitCode?: number,
 *   stderr?: { write?: (chunk: string) => unknown },
 *   exit?: (code: number) => unknown,
 *   target?: ProcessErrorTarget,
 *   cleanupTimeoutMs?: number,
 * }} [options]
 * @returns {() => void}
 */
export function installProcessErrorGuards({
  name = 'process',
  onFatal,
  exitCode = 1,
  stderr = defaultRuntimeProcess()?.stderr,
  exit = (code) => defaultRuntimeProcess()?.exit?.(code),
  target = defaultRuntimeProcess(),
  cleanupTimeoutMs = DEFAULT_CLEANUP_TIMEOUT_MS,
} = {}) {
  if (installedGuards.has(target)) return () => {};

  const label = String(name || 'process').trim() || 'process';
  const code = Number.isInteger(exitCode) ? exitCode : 1;
  const timeoutMs = Number.isFinite(cleanupTimeoutMs) && cleanupTimeoutMs >= 0
    ? Math.floor(cleanupTimeoutMs)
    : DEFAULT_CLEANUP_TIMEOUT_MS;

  let handling = false;
  let exited = false;
  let disposed = false;

  const finishExit = () => {
    if (exited) return;
    exited = true;
    try {
      exit(code);
    } catch {
      /* ignore exit handler error */
    }
  };

  /** @param {'uncaughtException' | 'unhandledRejection'} kind */
  const makeHandler = (kind) => (error) => {
    if (handling) return;
    handling = true;

    let formatted = `Unhandled ${kind}`;
    try {
      formatted = formatRuntimeError(error, { fallback: formatted });
    } catch {
      /* keep literal fallback so finishExit always runs */
    }
    try {
      stderr?.write?.(`[${label}] Fatal ${kind}: ${formatted}\n`);
    } catch {
      /* ignore broken stderr pipe */
    }

    if (typeof onFatal !== 'function') {
      finishExit();
      return;
    }

    let maybePromise;
    try {
      maybePromise = onFatal(error, kind);
    } catch {
      finishExit();
      return;
    }

    if (!maybePromise || typeof /** @type {{ then?: unknown }} */ (maybePromise).then !== 'function') {
      finishExit();
      return;
    }

    // Keep the timer ref'd (it is bounded by timeoutMs and cleared on settle) so a never-settling
    // onFatal promise still forces exit(code) instead of letting Node exit early with code 0.
    const timer = setTimeout(finishExit, timeoutMs);
    Promise.resolve(maybePromise).then(
      () => {
        clearTimeout(timer);
        finishExit();
      },
      () => {
        clearTimeout(timer);
        finishExit();
      },
    );
  };

  const onUncaughtException = makeHandler('uncaughtException');
  const onUnhandledRejection = makeHandler('unhandledRejection');

  target.on('uncaughtException', onUncaughtException);
  target.on('unhandledRejection', onUnhandledRejection);

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    target.off('uncaughtException', onUncaughtException);
    target.off('unhandledRejection', onUnhandledRejection);
    if (installedGuards.get(target) === dispose) {
      installedGuards.delete(target);
    }
  };

  installedGuards.set(target, dispose);
  return dispose;
}
