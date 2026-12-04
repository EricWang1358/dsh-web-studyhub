// Behavioral tests for StudyHub TUI runtime error guards & ErrorBoundaries (#2014).
// Run: node --test packages/studyhub-tui/tests/runtime-error-guard.test.mjs
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { render } from 'ink';
import React from 'react';
import { tsImport } from 'tsx/esm/api';

const here = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(here, '..', 'dist');
const distFiles = (await readdir(distDir)).filter((f) => f.endsWith('.mjs') && f !== 'cli.mjs');
const { ViewErrorBoundary, RootErrorBoundary, StartupFailureBanner } = await import(
  pathToFileURL(join(distDir, 'App.mjs')).href
);

let useTuiStore = null;
for (const f of distFiles) {
  if (f.startsWith('store-') || f.startsWith('chunk-')) {
    const mod = await import(pathToFileURL(join(distDir, f)).href);
    if (!useTuiStore && typeof mod.useTuiStore?.getState === 'function') {
      useTuiStore = mod.useTuiStore;
    }
  }
}
assert.ok(useTuiStore, 'dist/ must export useTuiStore');

const {
  createStoreProcessErrorGuardOptions,
  formatRuntimeError,
  formatUnhandledRejectionNotice,
  formatStartupFailureMessage,
  formatFatalExitMessage,
  installTuiProcessErrorGuards,
} = await tsImport('../src/runtime-errors.ts', import.meta.url);

function createMockTty() {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = 90;
  stdout.rows = 24;
  const chunks = [];
  stdout.on('data', (c) => chunks.push(c.toString('utf8')));
  return {
    stdin,
    stdout,
    output: () => chunks.join(''),
  };
}

async function settle(ms = 40) {
  await new Promise((done) => setTimeout(done, ms));
  await new Promise((done) => setImmediate(done));
}

describe('1. formatRuntimeError & bilingual formatters', () => {
  test('handles Error, falsy primitives, null-prototype, throwing toString, circular refs, secrets, and length cap', () => {
    assert.equal(formatRuntimeError(new Error('Line1\n   Line2\tLine3')), 'Line1 Line2 Line3');
    assert.equal(formatRuntimeError('', { fallback: 'Fallback' }), 'Fallback');
    assert.equal(formatRuntimeError(null, { fallback: 'Fallback' }), 'Fallback');
    assert.equal(formatRuntimeError(undefined, { fallback: 'Fallback' }), 'Fallback');
    assert.equal(formatRuntimeError(0), '0');
    assert.equal(formatRuntimeError(false), 'false');

    const emptyNullProto = Object.create(null);
    assert.equal(formatRuntimeError(emptyNullProto, { fallback: 'NullProtoFallback' }), 'NullProtoFallback');

    const msgNullProto = Object.create(null);
    msgNullProto.message = 'null-proto boom';
    assert.equal(formatRuntimeError(msgNullProto), 'null-proto boom');

    const throwingToString = {
      toString() {
        throw new Error('toString exploded');
      },
    };
    assert.equal(formatRuntimeError(throwingToString, { fallback: 'SafeFallback' }), 'SafeFallback');

    const circular = {};
    circular.self = circular;
    assert.equal(formatRuntimeError(circular, { fallback: 'CircularFallback' }), 'CircularFallback');

    const leaky = new Error(
      'Auth failed with sk-proj-superSecret9999, key AIzaSyD1234567890abcdef and Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload',
    );
    const redacted = formatRuntimeError(leaky);
    assert.equal(redacted.includes('sk-proj-superSecret9999'), false);
    assert.equal(redacted.includes('AIzaSyD1234567890abcdef'), false);
    assert.equal(redacted.includes('eyJhbGciOiJIUzI1NiJ9.payload'), false);
    assert.match(redacted, /\[REDACTED\]/);
    assert.match(redacted, /Bearer \[REDACTED\]/);

    const longText = 'x'.repeat(100);
    const cappedUnicode = formatRuntimeError(longText, { maxLength: 20, ascii: false });
    assert.equal(cappedUnicode.length, 20);
    assert.ok(cappedUnicode.endsWith('…'));

    const cappedAscii = formatRuntimeError(longText, { maxLength: 20, ascii: true });
    assert.equal(cappedAscii.length, 20);
    assert.ok(cappedAscii.endsWith('...'));
  });

  test('formats bilingual unhandled rejection, startup failure, and fatal exit messages', () => {
    assert.match(formatUnhandledRejectionNotice(new Error('disk full'), 'en'), /^Background task error: disk full$/);
    assert.match(formatUnhandledRejectionNotice(new Error('disk full'), 'zh'), /^后台任务异常：disk full$/);

    const enBoot = formatStartupFailureMessage('', 'en', true);
    assert.equal(enBoot.title, 'StudyHub TUI startup failed');
    assert.equal(enBoot.detail, 'Unknown startup error');
    assert.match(enBoot.hint, /Ctrl\+C/);

    const zhBoot = formatStartupFailureMessage(null, 'zh', false);
    assert.equal(zhBoot.title, 'StudyHub TUI 启动失败');
    assert.equal(zhBoot.detail, '未知启动错误');
    assert.match(zhBoot.hint, /Ctrl\+C/);

    const fatal = formatFatalExitMessage(new Error('fatal sk-secret-12345'), 'en');
    assert.equal(fatal.includes('sk-secret-12345'), false);
    assert.match(fatal, /^StudyHub TUI fatal error: fatal \[REDACTED\]\n$/);
  });

  test('redacts diagnostic secret shapes across formatRuntimeError and formatFatalExitMessage', () => {
    const cases = [
      { input: 'api_key=abcd1234efgh5678', leaked: ['abcd1234efgh5678'] },
      { input: 'password=hunter2 failed', leaked: ['hunter2'] },
      { input: 'Authorization: Basic dXNlcjpwYXNz', leaked: ['dXNlcjpwYXNz'] },
      { input: 'https://u:pw@host/x?key=ABCDEF123456', leaked: ['u:pw', 'ABCDEF123456'] },
      { input: 'token: ghp_abcdefghijklmnopqrstuvwx', leaked: ['ghp_abcdefghijklmnopqrstuvwx'] },
      { input: 'standalone ghp_abcdefghijklmnopqrstuvwx gsk_1234567890abcdef hf_1234567890abcdef', leaked: ['ghp_abcdefghijklmnopqrstuvwx', 'gsk_1234567890abcdef', 'hf_1234567890abcdef'] },
      {
        input: 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
        leaked: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
      },
      { input: 'x-api-key: zzzzzzzzzzzz', leaked: ['zzzzzzzzzzzz'] },
    ];

    for (const { input, leaked } of cases) {
      const formatted = formatRuntimeError(new Error(input));
      const fatal = formatFatalExitMessage(new Error(input), 'en');
      for (const secret of leaked) {
        assert.equal(formatted.includes(secret), false, `formatRuntimeError leaked ${secret} in: ${formatted}`);
        assert.equal(fatal.includes(secret), false, `formatFatalExitMessage leaked ${secret} in: ${fatal}`);
      }
      assert.match(formatted, /\[REDACTED\]/);
      assert.match(fatal, /\[REDACTED\]/);
    }
  });

  test('preserves error code when Error or subclass has an empty message', () => {
    assert.equal(formatRuntimeError(Object.assign(new Error(''), { code: 'ENOENT' })), 'Error (ENOENT)');

    class CustomIoError extends Error {
      constructor() {
        super('');
        this.name = 'CustomIoError';
        this.code = 'EACCES';
      }
    }
    assert.equal(formatRuntimeError(new CustomIoError()), 'CustomIoError (EACCES)');
    assert.equal(formatRuntimeError(new Error('')), 'Error');

    const hostileCodeErr = new Error('');
    Object.defineProperty(hostileCodeErr, 'code', {
      get() {
        throw new Error('getter exploded');
      },
    });
    assert.equal(formatRuntimeError(hostileCodeErr), 'Error');
  });
});

describe('2. ViewErrorBoundary hardening against falsy & null-prototype throws', () => {
  test('catches empty-string throw and recovers via [r] without blanking or crashing', async () => {
    useTuiStore.getState().setPreferences({ asciiMode: true, language: 'en' });
    const tty = createMockTty();
    let shouldThrow = true;
    let resets = 0;

    function FalsyBomb() {
      if (shouldThrow) throw '';
      return React.createElement('ink-text', null, 'Recovered From Empty Throw');
    }

    const app = render(
      React.createElement(
        ViewErrorBoundary,
        {
          page: 'review',
          lang: 'en',
          isActive: true,
          onReset: () => {
            resets += 1;
          },
          onGoLibrary: () => {},
        },
        React.createElement(FalsyBomb),
      ),
      { stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stdout, debug: true, exitOnCtrlC: false },
    );

    try {
      await settle();
      const firstOut = tty.output();
      assert.match(firstOut, /View Error/);
      assert.match(firstOut, /Unknown view rendering error/);

      shouldThrow = false;
      tty.stdin.write('r');
      await settle();
      assert.equal(resets, 1);
      assert.match(tty.output(), /Recovered From Empty Throw/);
    } finally {
      app.unmount();
      useTuiStore.getState().setPreferences({ asciiMode: false, language: 'zh' });
    }
  });

  test('catches Object.create(null) throw cleanly without TypeError and recovers via [r]', async () => {
    useTuiStore.getState().setPreferences({ asciiMode: true, language: 'en' });
    const tty = createMockTty();
    let shouldThrow = true;

    function NullProtoBomb() {
      if (shouldThrow) throw Object.create(null);
      return React.createElement('ink-text', null, 'Recovered From NullProto');
    }

    const app = render(
      React.createElement(
        ViewErrorBoundary,
        {
          page: 'notes',
          lang: 'en',
          isActive: true,
          onReset: () => {},
          onGoLibrary: () => {},
        },
        React.createElement(NullProtoBomb),
      ),
      { stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stdout, debug: true, exitOnCtrlC: false },
    );

    try {
      await settle();
      const out = tty.output();
      assert.match(out, /View Error/);
      assert.match(out, /Unknown view rendering error/);
      assert.equal(out.includes('Cannot convert object to primitive value'), false);

      shouldThrow = false;
      tty.stdin.write('r');
      await settle();
      assert.match(tty.output(), /Recovered From NullProto/);
    } finally {
      app.unmount();
      useTuiStore.getState().setPreferences({ asciiMode: false, language: 'zh' });
    }
  });
});

describe('3. RootErrorBoundary crash recovery & bilingual copy', () => {
  test('catches falsy root crash in zh, recovers on [r], and exits cleanly on Ctrl+C in en', async () => {
    const ttyZh = createMockTty();
    let shouldThrowZh = true;
    let retries = 0;

    function RootBombZh() {
      if (shouldThrowZh) throw '';
      return React.createElement('ink-text', null, 'Root Recovered ZH');
    }

    const appZh = render(
      React.createElement(
        RootErrorBoundary,
        {
          lang: 'zh',
          asciiMode: false,
          onRetry: () => {
            retries += 1;
          },
          onExit: () => {},
        },
        React.createElement(RootBombZh),
      ),
      { stdin: ttyZh.stdin, stdout: ttyZh.stdout, stderr: ttyZh.stdout, debug: true, exitOnCtrlC: false },
    );

    try {
      await settle();
      const zhOut = ttyZh.output();
      assert.match(zhOut, /StudyHub TUI 渲染异常/);
      assert.match(zhOut, /未知应用渲染错误/);
      assert.match(zhOut, /按 \[r\] 重试界面/);

      shouldThrowZh = false;
      ttyZh.stdin.write('r');
      await settle();
      assert.equal(retries, 1);
      assert.match(ttyZh.output(), /Root Recovered ZH/);
    } finally {
      appZh.unmount();
    }

    const ttyEn = createMockTty();
    let exitCount = 0;

    function RootBombEn() {
      throw new Error('root exploded with sk-leak-abcdef123');
    }

    const appEn = render(
      React.createElement(
        RootErrorBoundary,
        {
          lang: 'en',
          asciiMode: true,
          onExit: () => {
            exitCount += 1;
          },
        },
        React.createElement(RootBombEn),
      ),
      { stdin: ttyEn.stdin, stdout: ttyEn.stdout, stderr: ttyEn.stdout, debug: true, exitOnCtrlC: false },
    );

    try {
      await settle();
      const enOut = ttyEn.output();
      assert.match(enOut, /StudyHub TUI Crash Recovery/);
      assert.match(enOut, /root exploded with \[REDACTED\]/);
      assert.equal(enOut.includes('sk-leak-abcdef123'), false);
      assert.match(enOut, /Press \[r\] to retry, or Ctrl\+C to exit safely\./);

      ttyEn.stdin.write('\x03');
      await settle();
      assert.equal(exitCount, 1);
    } finally {
      appEn.unmount();
    }
  });
});

describe('4. installTuiProcessErrorGuards lifecycle & re-entry safety', () => {
  test('routes unhandledRejection to notice callback without exiting, restores terminal once on uncaughtException, and disposes cleanly', async () => {
    const emitter = new EventEmitter();
    const stderrChunks = [];
    const exitCodes = [];
    const mockProc = {
      on: (event, listener) => emitter.on(event, listener),
      off: (event, listener) => emitter.off(event, listener),
      stderr: { write: (chunk) => stderrChunks.push(chunk) },
      exit: (code) => exitCodes.push(code),
    };

    const notices = [];
    let cleanupCalls = 0;

    const handle = installTuiProcessErrorGuards({
      processObj: mockProc,
      formatRejection: (reason) => formatUnhandledRejectionNotice(reason, 'en', true),
      onUnhandledRejection: (notice) => notices.push(notice),
      formatException: (err) => formatFatalExitMessage(err, 'en'),
      onUncaughtException: async () => {
        cleanupCalls += 1;
        await new Promise((r) => setTimeout(r, 10));
      },
    });

    assert.equal(emitter.listenerCount('unhandledRejection'), 1);
    assert.equal(emitter.listenerCount('uncaughtException'), 1);

    // Unhandled rejections produce user notices and do NOT exit or run fatal cleanup.
    emitter.emit('unhandledRejection', new Error('network timeout sk-secret-9999'));
    emitter.emit('unhandledRejection', Object.create(null));
    assert.equal(notices.length, 2);
    assert.equal(notices[0], 'Background task error: network timeout [REDACTED]');
    assert.equal(notices[1], 'Background task error: Unknown background error');
    assert.equal(cleanupCalls, 0);
    assert.deepEqual(exitCodes, []);

    // Re-entrant / repeated uncaughtException runs cleanup and exits exactly once.
    emitter.emit('uncaughtException', new Error('fatal boom AIzaSy1234567890abcd'));
    emitter.emit('uncaughtException', new Error('second boom ignored'));
    await settle(30);

    assert.equal(cleanupCalls, 1);
    assert.deepEqual(exitCodes, [1]);
    assert.equal(stderrChunks.length, 1);
    assert.match(stderrChunks[0], /StudyHub TUI fatal error: fatal boom \[REDACTED\]/);
    assert.equal(stderrChunks[0].includes('AIzaSy1234567890abcd'), false);

    // dispose() cleanly detaches both listeners and is idempotent.
    handle.dispose();
    handle.dispose();
    assert.equal(emitter.listenerCount('unhandledRejection'), 0);
    assert.equal(emitter.listenerCount('uncaughtException'), 0);
  });

  test('createStoreProcessErrorGuardOptions routes rejections to useTuiStore and awaits cleanup on fatal exception', async () => {
    const prevLang = useTuiStore.getState().preferences.language;
    const prevAscii = useTuiStore.getState().preferences.asciiMode;
    useTuiStore.getState().setPreferences({ language: 'zh', asciiMode: false });
    useTuiStore.getState().setLastError(null);
    useTuiStore.getState().clearToastHistory();

    const emitter = new EventEmitter();
    const stderrChunks = [];
    const exitCodes = [];
    const mockProc = {
      on: (event, listener) => emitter.on(event, listener),
      off: (event, listener) => emitter.off(event, listener),
      stderr: { write: (chunk) => stderrChunks.push(chunk) },
      exit: (code) => exitCodes.push(code),
    };

    let resolveDispose;
    let disposeCompleted = false;
    const handle = installTuiProcessErrorGuards(
      createStoreProcessErrorGuardOptions({
        processObj: mockProc,
        getStore: () => useTuiStore.getState(),
        onUncaughtException: () =>
          new Promise((resolve) => {
            resolveDispose = () => {
              disposeCompleted = true;
              resolve();
            };
          }),
      }),
    );

    try {
      emitter.emit('unhandledRejection', new Error('request failed with api_key=abcd1234efgh5678'));
      const afterZh = useTuiStore.getState();
      assert.equal(afterZh.lastError, '后台任务异常：request failed with api_key=[REDACTED]');
      assert.equal(afterZh.lastError.includes('abcd1234efgh5678'), false);
      assert.equal(afterZh.toastHistory[0]?.tone, 'error');
      assert.equal(afterZh.toastHistory[0]?.source, 'runtime');
      assert.equal(afterZh.toastHistory[0]?.text, afterZh.lastError);
      assert.deepEqual(exitCodes, []);

      useTuiStore.getState().setPreferences({ language: 'en', asciiMode: true });
      emitter.emit('uncaughtException', new Error('fatal https://u:pw@host/x?key=ABCDEF123456'));
      await settle(15);
      // Must wait for async cleanup/dispose to finish before calling exit(1).
      assert.equal(disposeCompleted, false);
      assert.deepEqual(exitCodes, []);

      resolveDispose();
      await settle(15);
      assert.equal(disposeCompleted, true);
      assert.deepEqual(exitCodes, [1]);
      assert.equal(stderrChunks.length, 1);
      assert.equal(stderrChunks[0].includes('u:pw'), false);
      assert.equal(stderrChunks[0].includes('ABCDEF123456'), false);
      assert.match(stderrChunks[0], /StudyHub TUI fatal error: fatal https:\/\/\[REDACTED\]@host\/x\?key=\[REDACTED\]/);
    } finally {
      handle.dispose();
      useTuiStore.getState().setLastError(null);
      useTuiStore.getState().clearToastHistory();
      useTuiStore.getState().setPreferences({ language: prevLang, asciiMode: prevAscii });
    }
  });
});

describe('5. StartupFailureBanner bilingual rendering', () => {
  test('renders bilingual startup failure banner with redacted detail and Ctrl+C hint', async () => {
    const ttyZh = createMockTty();
    const appZh = render(
      React.createElement(StartupFailureBanner, { reason: '', lang: 'zh', asciiMode: false }),
      { stdin: ttyZh.stdin, stdout: ttyZh.stdout, stderr: ttyZh.stdout, debug: true, exitOnCtrlC: false },
    );
    try {
      await settle();
      const outZh = ttyZh.output();
      assert.match(outZh, /StudyHub TUI 启动失败: 未知启动错误/);
      assert.match(outZh, /按 Ctrl\+C 退出/);
    } finally {
      appZh.unmount();
    }

    const ttyEn = createMockTty();
    const appEn = render(
      React.createElement(StartupFailureBanner, {
        reason: new Error('boot failed x-api-key: zzzzzzzzzzzz'),
        lang: 'en',
        asciiMode: true,
      }),
      { stdin: ttyEn.stdin, stdout: ttyEn.stdout, stderr: ttyEn.stdout, debug: true, exitOnCtrlC: false },
    );
    try {
      await settle();
      const outEn = ttyEn.output();
      assert.match(outEn, /StudyHub TUI startup failed: boot failed x-api-key: \[REDACTED\]/);
      assert.equal(outEn.includes('zzzzzzzzzzzz'), false);
      assert.match(outEn, /Press Ctrl\+C to exit\./);
    } finally {
      appEn.unmount();
    }
  });
});
