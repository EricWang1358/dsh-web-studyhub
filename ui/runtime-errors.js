/* Shared browser/runtime error formatting, normalization, noise filtering, host isolation,
   and window listener guard (#2006). Pure ui/ module: zero lib/ imports and safe in plain Node. */

import { logError, redactDiagnosticSecrets } from './diagnostic-log.js';

export const DEFAULT_DETAIL_LIMIT = 2000;
export const DEFAULT_DEDUPE_MS = 3000;

const MAX_RECENT_ENTRIES = 64;
const MAX_SERIALIZE_DEPTH = 6;
const MAX_SERIALIZE_KEYS = 40;

const RESIZE_OBSERVER_NOISE_RE = /ResizeObserver loop (?:limit exceeded|completed with undelivered notifications)/i;
const SCRIPT_ERROR_RE = /^Script error\.?$/i;

const CHUNK_ERROR_RE = new RegExp(
  [
    'Failed to fetch dynamically imported module',
    'error loading dynamically imported module',
    'Importing a module script failed',
    'Loading (?:CSS )?chunk [\\w.-]+ failed',
    'Unable to preload CSS',
    'Failed to fetch module',
    'Cannot find module [\'"`]\\./client\\.',
    'missing (?:emitted )?chunk',
  ].join('|'),
  'i',
);

const STUDYHUB_DIRECT_ORIGIN_RE = /dsh-daily-flashcard|studyhub/i;
const STUDYHUB_CLIENT_CHUNK_RE = /(?:^|[\\/\s(@])client(?:\.[A-Za-z0-9._-]+)?\.js(?=$|[?#:)\s])/i;
const FOREIGN_SCOPED_PACKAGE_RE = /@(?!ericwang1358\/dsh-daily-flashcard\b)[^/\s]+\/[^/\s]+/i;

function clamp(text, maxLength = DEFAULT_DETAIL_LIMIT) {
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : DEFAULT_DETAIL_LIMIT;
  if (text.length <= limit) return text;
  if (limit === 1) return '…';
  return `${text.slice(0, limit - 1)}…`;
}

function redactAndClamp(text, maxLength = DEFAULT_DETAIL_LIMIT) {
  return clamp(redactDiagnosticSecrets(text), maxLength);
}

function safeProp(obj, key) {
  if (obj === null || obj === undefined) return undefined;
  try {
    return obj[key];
  } catch {
    return undefined;
  }
}

function safeToString(value) {
  try {
    if (typeof value === 'symbol') return Symbol.prototype.toString.call(value);
    if (typeof value === 'object' && value !== null) {
      const fn = safeProp(value, 'toString');
      if (typeof fn === 'function' && fn !== Object.prototype.toString) {
        const text = fn.call(value);
        if (typeof text === 'string' && text && text !== '[object Object]') return text;
      }
      return '';
    }
    return String(value);
  } catch {
    return '';
  }
}

function toJsonSafe(value, seen, depth) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'undefined') return undefined;
  if (typeof value === 'symbol') return safeToString(value) || 'Symbol';
  if (typeof value === 'function') return value.name ? `[Function: ${value.name}]` : '[Function]';
  if (typeof value !== 'object') return safeToString(value) || typeof value;

  if (seen.has(value)) return '[Circular]';
  if (depth >= MAX_SERIALIZE_DEPTH) return '[MaxDepth]';

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const limit = Math.min(value.length, MAX_SERIALIZE_KEYS);
      const out = [];
      for (let i = 0; i < limit; i += 1) {
        let item;
        try { item = value[i]; } catch { item = '[Unreadable]'; }
        out.push(toJsonSafe(item, seen, depth + 1));
      }
      if (value.length > limit) out.push(`…+${value.length - limit}`);
      return out;
    }

    let keys;
    try { keys = Object.keys(value); } catch { return '[Unserializable object]'; }

    const out = {};
    const limit = Math.min(keys.length, MAX_SERIALIZE_KEYS);
    for (let i = 0; i < limit; i += 1) {
      const key = keys[i];
      let prop;
      try { prop = value[key]; } catch { prop = '[Unreadable]'; }
      const converted = toJsonSafe(prop, seen, depth + 1);
      if (converted !== undefined) out[key] = converted;
    }
    if (keys.length > limit) out['…'] = `+${keys.length - limit} keys`;
    return out;
  } finally {
    seen.delete(value);
  }
}

function safeJsonStringify(value) {
  try {
    const safe = toJsonSafe(value, new WeakSet(), 0);
    const json = JSON.stringify(safe);
    return typeof json === 'string' ? json : '';
  } catch {
    return '[Unserializable object]';
  }
}

function safeErrorDetailInner(value, maxLength, includeStack, depth) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return redactAndClamp(value, maxLength);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return clamp(String(value), maxLength);
  }
  if (typeof value === 'symbol') return redactAndClamp(safeToString(value) || 'Symbol', maxLength);
  if (typeof value === 'function') {
    const name = safeProp(value, 'name');
    return redactAndClamp(typeof name === 'string' && name ? `[Function: ${name}]` : '[Function]', maxLength);
  }
  if (typeof value !== 'object') return redactAndClamp(safeToString(value) || typeof value, maxLength);
  if (depth >= MAX_SERIALIZE_DEPTH) return '[MaxDepth]';

  const message = safeProp(value, 'message');
  const stack = safeProp(value, 'stack');
  const name = safeProp(value, 'name');

  if (includeStack && typeof stack === 'string' && stack.trim()) {
    return redactAndClamp(stack, maxLength);
  }

  if (message !== undefined && message !== null && message !== '') {
    const msgText = safeErrorDetailInner(message, maxLength, false, depth + 1);
    if (msgText) return clamp(msgText, maxLength);
  }

  if (typeof name === 'string' && name.trim()) {
    return redactAndClamp(name.trim(), maxLength);
  }

  if (typeof stack === 'string' && stack.trim()) {
    return redactAndClamp(stack, maxLength);
  }

  const json = safeJsonStringify(value);
  if (json && json !== '{}') return redactAndClamp(json, maxLength);

  const custom = safeToString(value);
  if (custom) return redactAndClamp(custom, maxLength);

  return redactAndClamp(json || '[Unserializable object]', maxLength);
}

/**
 * Safely convert any thrown or rejected value to a bounded diagnostic string.
 * Never throws, even for Object.create(null), circular structures, Symbols, or throwing getters/toString().
 */
export function safeErrorDetail(value, { maxLength = DEFAULT_DETAIL_LIMIT, includeStack = false } = {}) {
  try {
    return safeErrorDetailInner(value, maxLength, includeStack, 0);
  } catch {
    return '[Unserializable error]';
  }
}

function falsyDetailLabel(value) {
  if (value === null) return 'Unknown error (null)';
  if (value === undefined) return 'Unknown error (undefined)';
  if (value === '') return 'Unknown error (empty string)';
  return `Unknown error (${safeErrorDetail(value) || typeof value})`;
}

/**
 * Normalize any thrown/rejected value (including falsy values like "", null, undefined, 0, false)
 * into a truthy record so error boundaries and runtime guards never loop on falsy errors.
 */
export function normalizeThrownError(value) {
  const rawDetail = safeErrorDetail(value);
  const detail = rawDetail || falsyDetailLabel(value);

  const rawName = value && typeof value === 'object' ? safeProp(value, 'name') : undefined;
  const trimmedName = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : '';
  const name = trimmedName ? redactDiagnosticSecrets(trimmedName) : 'Error';

  let error;
  if (value instanceof Error) {
    const rawMessage = safeProp(value, 'message');
    const rawStack = safeProp(value, 'stack');
    const rawCode = safeProp(value, 'code');
    const safeMessage = typeof rawMessage === 'string' ? redactDiagnosticSecrets(rawMessage) : '';
    const safeStack = typeof rawStack === 'string' ? redactDiagnosticSecrets(rawStack) : '';
    const safeCode = typeof rawCode === 'string' ? redactDiagnosticSecrets(rawCode) : rawCode;
    const hasSecret = (typeof rawMessage === 'string' && safeMessage !== rawMessage)
      || (typeof rawStack === 'string' && safeStack !== rawStack)
      || (trimmedName && name !== trimmedName)
      || (typeof rawCode === 'string' && safeCode !== rawCode);
    if (hasSecret) {
      error = new Error(typeof rawMessage === 'string' ? safeMessage : detail);
      if (name !== 'Error') error.name = name;
      if (rawCode !== undefined) {
        try { error.code = safeCode; } catch { /* ignore */ }
      }
      const requestId = safeProp(value, 'requestId');
      if (requestId !== undefined) {
        try { error.requestId = requestId; } catch { /* ignore */ }
      }
      if (safeStack.trim()) {
        try { error.stack = safeStack; } catch { /* ignore read-only stack */ }
      }
    } else {
      error = value;
    }
  } else {
    error = new Error(detail);
    if (name !== 'Error') error.name = name;
    const rawStack = value && typeof value === 'object' ? safeProp(value, 'stack') : undefined;
    if (typeof rawStack === 'string' && rawStack.trim()) {
      try { error.stack = redactDiagnosticSecrets(rawStack); } catch { /* ignore read-only stack */ }
    }
  }

  const stack = safeProp(error, 'stack');
  const isChunkError = name === 'ChunkLoadError'
    || CHUNK_ERROR_RE.test(detail)
    || (typeof stack === 'string' && CHUNK_ERROR_RE.test(stack));

  return { error, detail, isChunkError, name };
}

function stackFrameLines(stack) {
  const frames = [];
  for (const line of stack.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (
      /^at\s+/i.test(trimmed)
      || /@[^\s]+:\d+/.test(trimmed)
      || /(?:https?:\/\/|file:\/\/|\/|\\)[^\s]*\.[a-z]{2,4}(?::\d+)?/i.test(trimmed)
    ) {
      frames.push(trimmed);
    }
  }
  return frames;
}

function eventOriginParts(event) {
  const filename = safeProp(event, 'filename');
  const errorObj = safeProp(event, 'error');
  const reasonObj = safeProp(event, 'reason');
  const errorStack = safeProp(errorObj, 'stack');
  const reasonStack = safeProp(reasonObj, 'stack');

  const parts = [];
  if (typeof filename === 'string' && filename.trim()) parts.push(filename.trim());
  if (typeof errorStack === 'string' && errorStack.trim()) parts.push(...stackFrameLines(errorStack));
  if (typeof reasonStack === 'string' && reasonStack.trim()) parts.push(...stackFrameLines(reasonStack));
  return parts;
}

function matchesStudyHubOrigin(parts) {
  for (const part of parts) {
    if (STUDYHUB_DIRECT_ORIGIN_RE.test(part)) return true;
    const lines = part.split(/\r?\n/);
    for (const line of lines) {
      if (STUDYHUB_CLIENT_CHUNK_RE.test(line) && !FOREIGN_SCOPED_PACKAGE_RE.test(line)) {
        return true;
      }
    }
  }
  return false;
}

function eventMessageText(event) {
  const msg = safeProp(event, 'message');
  if (typeof msg === 'string' && msg) return msg;
  const errorObj = safeProp(event, 'error');
  if (errorObj !== undefined && errorObj !== null) return safeErrorDetail(errorObj);
  const reasonObj = safeProp(event, 'reason');
  if (reasonObj !== undefined && reasonObj !== null) return safeErrorDetail(reasonObj);
  return '';
}

/**
 * Returns true for benign browser noise (ResizeObserver loop notices, opaque cross-origin
 * "Script error.") and, in `scope === 'host'`, for errors/rejections whose filename/stack
 * clearly originate outside StudyHub.
 */
export function shouldIgnoreRuntimeError(event, { scope = 'host' } = {}) {
  if (!event || typeof event !== 'object') return false;

  const message = eventMessageText(event);
  if (message && RESIZE_OBSERVER_NOISE_RE.test(message)) return true;

  const rawError = safeProp(event, 'error');
  const lineno = safeProp(event, 'lineno');
  if (message && SCRIPT_ERROR_RE.test(message.trim()) && !rawError && (lineno === 0 || lineno === undefined || lineno === null)) {
    return true;
  }

  if (scope === 'host') {
    const origins = eventOriginParts(event);
    if (origins.length > 0 && !matchesStudyHubOrigin(origins)) {
      return true;
    }
  }

  return false;
}

function extractEventPayload(source, event) {
  if (source === 'unhandledrejection') return safeProp(event, 'reason');
  const err = safeProp(event, 'error');
  if (err !== undefined && err !== null) return err;
  const msg = safeProp(event, 'message');
  if (typeof msg === 'string' && msg) return msg;
  return err;
}

/**
 * Install window `error` + `unhandledrejection` listeners with re-entrancy protection,
 * flood deduplication, host isolation, and scoped `preventDefault()`.
 * Returns an idempotent `dispose()` cleanup function.
 */
export function installRuntimeErrorGuard({
  target = typeof globalThis !== 'undefined' ? globalThis.window : undefined,
  scope = 'host',
  onError,
  dedupeMs = DEFAULT_DEDUPE_MS,
  now = () => Date.now(),
  logger = console,
} = {}) {
  if (!target || typeof target.addEventListener !== 'function' || typeof target.removeEventListener !== 'function') {
    return () => {};
  }

  let disposed = false;
  let handling = false;
  const recent = new Map();

  const pruneRecent = (ts) => {
    if (recent.size <= MAX_RECENT_ENTRIES) return;
    for (const [key, seenAt] of recent.entries()) {
      if (ts - seenAt >= dedupeMs) recent.delete(key);
    }
    if (recent.size > MAX_RECENT_ENTRIES) {
      const oldest = recent.keys().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }
  };

  const handle = (source, event) => {
    if (disposed || handling) return;
    if (shouldIgnoreRuntimeError(event, { scope })) return;

    const origins = eventOriginParts(event);
    const ownedByStudyHub = scope === 'standalone' || (origins.length > 0 && matchesStudyHubOrigin(origins));
    if (source === 'unhandledrejection' && ownedByStudyHub) {
      const prevent = safeProp(event, 'preventDefault');
      if (typeof prevent === 'function') {
        try { prevent.call(event); } catch { /* ignore */ }
      }
    }

    const rawPayload = extractEventPayload(source, event);
    const record = normalizeThrownError(rawPayload);
    const ts = now();
    const fingerprint = `${source}:${record.name}:${record.detail}`;

    if (dedupeMs > 0) {
      const last = recent.get(fingerprint);
      if (last !== undefined && ts - last < dedupeMs) return;
      recent.set(fingerprint, ts);
      pruneRecent(ts);
    }

    const emitLog = (line, logRecord) => logger?.error?.(line, logRecord);

    handling = true;
    try {
      logError({
        module: 'ui/runtime-errors',
        requestId: safeProp(rawPayload, 'requestId') || safeProp(record.error, 'requestId'),
        message: `[study-runtime] ${source}:`,
        error: record.error,
        meta: { source, scope },
        logger: emitLog,
      });
      onError?.({
        ...record,
        source,
        scope,
        timestamp: ts,
      });
    } catch (handlerError) {
      logError({
        module: 'ui/runtime-errors',
        requestId: safeProp(handlerError, 'requestId'),
        message: '[study-runtime] error handler failed:',
        error: handlerError,
        meta: { source, scope },
        logger: emitLog,
      });
    } finally {
      handling = false;
    }
  };

  const onWindowError = (event) => handle('error', event);
  const onUnhandledRejection = (event) => handle('unhandledrejection', event);

  target.addEventListener('error', onWindowError);
  target.addEventListener('unhandledrejection', onUnhandledRejection);

  return function dispose() {
    if (disposed) return;
    disposed = true;
    recent.clear();
    try { target.removeEventListener('error', onWindowError); } catch { /* ignore */ }
    try { target.removeEventListener('unhandledrejection', onUnhandledRejection); } catch { /* ignore */ }
  };
}
