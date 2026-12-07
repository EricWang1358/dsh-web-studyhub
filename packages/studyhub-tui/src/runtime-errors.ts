/**
 * Safe runtime error formatting, secret redaction, and process-level error guards
 * for StudyHub TUI (#2014).
 *
 * Kept free of React/Ink imports so CLI fast-paths and fatal handlers can use it directly.
 */
import type { UiLanguage } from './types/contracts.js';

export interface FormatRuntimeErrorOptions {
  maxLength?: number;
  fallback?: string;
  ascii?: boolean;
}

export interface ProcessLike {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  on(event: 'uncaughtException', listener: (error: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'uncaughtException', listener: (error: unknown) => void): unknown;
  stderr?: { write: (chunk: string) => unknown };
  exit?: (code?: number) => unknown;
}

export interface ProcessErrorGuardOptions {
  processObj?: ProcessLike;
  onUnhandledRejection?: (formatted: string, reason: unknown) => void;
  onUncaughtException?: (formatted: string, error: unknown) => void | Promise<void>;
  formatRejection?: (reason: unknown) => string;
  formatException?: (error: unknown) => string;
  exit?: (code: number) => void;
}

export interface ProcessErrorGuardHandle {
  dispose: () => void;
}

export interface RuntimeErrorStoreSlice {
  preferences: { language: UiLanguage; asciiMode?: boolean };
  setLastError: (err: string | null) => void;
  notify: (text: string, tone?: 'info' | 'success' | 'warning' | 'error', source?: string) => void;
}

export interface StoreProcessErrorGuardParams {
  getStore: () => RuntimeErrorStoreSlice;
  onUncaughtException?: () => void | Promise<void>;
  processObj?: ProcessLike;
  exit?: (code: number) => void;
}

/**
 * Secret redaction patterns mirrored from `lib/runtime/diagnostic-log.js`
 * (`redactDiagnosticSecrets`, #2005) rather than statically imported from `lib/`:
 * `packages/studyhub-tui/src/` forbids static `lib/` imports (enforced by
 * `tests/cli-args.test.mjs` and esbuild `external: ['../../lib/*']`), and
 * `formatRuntimeError`/`redactRuntimeSecrets` must remain synchronous for React
 * `getDerivedStateFromError` and fatal `uncaughtException` handlers before async
 * host loading completes.
 */
const URL_USERINFO = /\/\/[^/\s@]+@/g;
const URL_SECRET_PARAM =
  /([?&](?:(?:api|access|refresh|id|auth|client|x-goog-api|x-api)[_-]?)?(?:key|token|secret|password|passwd|auth|sig|signature)=)[^&#\s"'<>]+/gi;
const KEY_VALUE_SECRET =
  /((?<![\w-])(?:[A-Za-z0-9]+[_-]){0,4}(?:(?:access|refresh|id|auth|session|bearer|csrf|client|app|webhook|signing|jwt|user|admin|db|proxy)?(?:password|passwd|secret\w*|token)|(?:api|private|secret|signing|access|auth|client)[_-]?key|authorization)["']?\s*[:=]\s*["']?(?:(?:Bearer|Basic|Token)\s+)?)[^\s"',;}&]+/gi;
const BEARER_TOKEN = /\b(Bearer\s+)[^\s"',;}&]+/gi;
const JWT_TOKEN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]{5,})?\b/g;
const PREFIXED_API_KEY = /(?<![\w-])(?:sk|pk|rk|ghp|gho|gsk|hf|xox[abp])[-_][A-Za-z0-9_-]{10,}/g;
const GOOGLE_API_KEY = /(?<![\w-])AIza[0-9A-Za-z_-]{16,}/g;

export function redactRuntimeSecrets(text: string): string {
  return text
    .replace(URL_USERINFO, '//[REDACTED]@')
    .replace(URL_SECRET_PARAM, '$1[REDACTED]')
    .replace(KEY_VALUE_SECRET, '$1[REDACTED]')
    .replace(BEARER_TOKEN, '$1[REDACTED]')
    .replace(JWT_TOKEN, '[REDACTED]')
    .replace(PREFIXED_API_KEY, '[REDACTED]')
    .replace(GOOGLE_API_KEY, '[REDACTED]');
}

function safeExtractRawText(reason: unknown): string {
  if (reason === null || reason === undefined) return '';
  if (typeof reason === 'string') return reason;
  if (typeof reason === 'number' || typeof reason === 'boolean' || typeof reason === 'bigint') {
    return String(reason);
  }
  if (typeof reason === 'symbol') {
    return reason.description ? `Symbol(${reason.description})` : 'Symbol()';
  }
  if (typeof reason === 'function') {
    return reason.name ? `[Function: ${reason.name}]` : '[Function]';
  }

  if (typeof reason === 'object') {
    try {
      const maybeMsg = (reason as { message?: unknown }).message;
      if (typeof maybeMsg === 'string' && maybeMsg.trim()) {
        return maybeMsg;
      }
    } catch {
      // Ignore hostile getters on thrown objects
    }

    if (reason instanceof Error) {
      try {
        const name = typeof reason.name === 'string' ? reason.name.trim() : '';
        let code = '';
        try {
          const rawCode = (reason as { code?: unknown }).code;
          if (typeof rawCode === 'string' && rawCode.trim()) {
            code = rawCode.trim();
          } else if (typeof rawCode === 'number' && Number.isFinite(rawCode)) {
            code = String(rawCode);
          }
        } catch {
          // Ignore hostile code getter
        }
        if (name && code) return `${name} (${code})`;
        if (code) return code;
        if (name) return name;
      } catch {
        // Ignore hostile getters
      }
    }

    try {
      const serialized = JSON.stringify(reason);
      if (serialized && serialized !== '{}' && serialized !== '[]') {
        return serialized;
      }
    } catch {
      // Ignore circular references or throwing toJSON/getters
    }

    try {
      const toStr = (reason as { toString?: unknown }).toString;
      if (typeof toStr === 'function') {
        const rendered = Reflect.apply(toStr, reason, []);
        if (typeof rendered === 'string' && rendered !== '[object Object]') {
          return rendered;
        }
      }
    } catch {
      // Ignore throwing toString()
    }
  }

  return '';
}

export function formatRuntimeError(reason: unknown, options: FormatRuntimeErrorOptions = {}): string {
  const maxLength = options.maxLength ?? 240;
  const fallback = options.fallback ?? 'Unknown error';
  const ellipsis = options.ascii ? '...' : '…';

  const raw = safeExtractRawText(reason);
  const collapsed = redactRuntimeSecrets(raw).replace(/\s+/g, ' ').trim();
  if (!collapsed) return fallback;

  if (maxLength > 0 && collapsed.length > maxLength) {
    const keep = Math.max(0, maxLength - ellipsis.length);
    return `${collapsed.slice(0, keep)}${ellipsis}`;
  }
  return collapsed;
}

export function formatUnhandledRejectionNotice(reason: unknown, lang: UiLanguage, ascii = false): string {
  const detail = formatRuntimeError(reason, {
    maxLength: 180,
    ascii,
    fallback: lang === 'en' ? 'Unknown background error' : '未知后台异常',
  });
  return lang === 'en' ? `Background task error: ${detail}` : `后台任务异常：${detail}`;
}

export function formatStartupFailureMessage(
  reason: unknown,
  lang: UiLanguage,
  ascii = false,
): { title: string; detail: string; hint: string } {
  return {
    title: lang === 'en' ? 'StudyHub TUI startup failed' : 'StudyHub TUI 启动失败',
    detail: formatRuntimeError(reason, {
      maxLength: 240,
      ascii,
      fallback: lang === 'en' ? 'Unknown startup error' : '未知启动错误',
    }),
    hint: lang === 'en' ? 'Press Ctrl+C to exit.' : '按 Ctrl+C 退出。',
  };
}

export function formatFatalExitMessage(reason: unknown, lang: UiLanguage = 'en'): string {
  const detail = formatRuntimeError(reason, {
    maxLength: 320,
    ascii: true,
    fallback: lang === 'en' ? 'Unknown fatal error' : '未知致命错误',
  });
  return lang === 'en' ? `StudyHub TUI fatal error: ${detail}\n` : `StudyHub TUI 发生致命错误：${detail}\n`;
}

export function createStoreProcessErrorGuardOptions(
  params: StoreProcessErrorGuardParams,
): ProcessErrorGuardOptions {
  return {
    processObj: params.processObj,
    exit: params.exit,
    formatRejection: (reason) => {
      const store = params.getStore();
      return formatUnhandledRejectionNotice(
        reason,
        store.preferences.language,
        Boolean(store.preferences.asciiMode),
      );
    },
    onUnhandledRejection: (notice) => {
      const store = params.getStore();
      store.setLastError(notice);
      store.notify(notice, 'error', 'runtime');
    },
    formatException: (err) => formatFatalExitMessage(err, params.getStore().preferences.language),
    onUncaughtException: params.onUncaughtException ? () => params.onUncaughtException?.() : undefined,
  };
}

export function installTuiProcessErrorGuards(options: ProcessErrorGuardOptions = {}): ProcessErrorGuardHandle {
  const proc: ProcessLike = options.processObj ?? process;
  let disposed = false;
  let handlingFatal = false;

  const invokeExit = (code: number) => {
    try {
      if (options.exit) {
        options.exit(code);
      } else {
        proc.exit?.(code);
      }
    } catch {
      // Ignore exit hook errors
    }
  };

  const writeFatalStderr = (message: string) => {
    try {
      const line = message.endsWith('\n') ? message : `${message}\n`;
      proc.stderr?.write(line);
    } catch {
      // Ignore broken stderr pipe
    }
  };

  const handleRejection = (reason: unknown) => {
    let formatted: string;
    try {
      formatted = options.formatRejection ? options.formatRejection(reason) : formatRuntimeError(reason);
    } catch {
      formatted = 'Unknown error';
    }
    try {
      options.onUnhandledRejection?.(formatted, reason);
    } catch {
      // Never rethrow from unhandledRejection guard
    }
  };

  const handleException = (error: unknown) => {
    if (handlingFatal) return;
    handlingFatal = true;

    let formatted: string;
    try {
      formatted = options.formatException ? options.formatException(error) : formatFatalExitMessage(error);
    } catch {
      formatted = 'StudyHub TUI fatal error: Unknown fatal error\n';
    }

    const finalize = () => {
      writeFatalStderr(formatted);
      invokeExit(1);
    };

    if (!options.onUncaughtException) {
      finalize();
      return;
    }

    try {
      const result = options.onUncaughtException(formatted, error);
      if (result && typeof (result as PromiseLike<void>).then === 'function') {
        void Promise.resolve(result).then(
          () => finalize(),
          () => finalize(),
        );
        return;
      }
    } catch {
      // Proceed to stderr output and exit even if cleanup throws
    }
    finalize();
  };

  proc.on('unhandledRejection', handleRejection);
  proc.on('uncaughtException', handleException);

  return {
    dispose: () => {
      if (disposed) return;
      disposed = true;
      proc.off('unhandledRejection', handleRejection);
      proc.off('uncaughtException', handleException);
    },
  };
}
