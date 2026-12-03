import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';
import React from 'react';
import ReactDOM from 'react-dom';
import { buildHostClient, buildPreview } from '../scripts/build.mjs';
import { buildDesktopUi } from '../packages/studyhub-desktop/scripts/build-ui.mjs';
import { productionLogStripOptions } from '../scripts/production-log-strip.mjs';
import {
  formatErrorLog as formatServerErrorLog,
  logError as logServerError,
  redactDiagnosticSecrets as redactServerSecrets,
} from '../lib/runtime/diagnostic-log.js';
import {
  formatErrorLog as formatUiErrorLog,
  logError as logUiError,
  redactDiagnosticSecrets as redactUiSecrets,
} from '../ui/diagnostic-log.js';
import { createHostHandler, installTransport } from '../lib/host.js';
import { createJobCleanup } from '../lib/job-cleanup.js';
import { checkLedger } from '../lib/audio-job.js';

const root = fileURLToPath(new URL('../', import.meta.url));

function captureConsoleError(fn) {
  const calls = [];
  const original = console.error;
  console.error = (...args) => {
    calls.push(args);
  };
  const restore = () => {
    console.error = original;
  };
  try {
    const out = fn(calls);
    if (out && typeof out.then === 'function') {
      return out.finally(restore);
    }
    restore();
    return out;
  } catch (error) {
    restore();
    throw error;
  }
}

test('productionLogStripOptions strips debug/log/trace/info and debugger in production (minified & readable) while preserving error/warn and dev logs', async () => {
  const fixtureCode = [
    "import { logError } from './ui/diagnostic-log.js';",
    'export function exerciseDiagnostics(tag) {',
    '  console.debug("DBG_SENTINEL_" + tag);',
    '  console.log("LOG_SENTINEL_" + tag);',
    '  console.info("INFO_SENTINEL_" + tag);',
    '  console.trace("TRACE_SENTINEL_" + tag);',
    '  debugger;',
    '  console.warn("WARN_SENTINEL_" + tag);',
    '  console.error("ERR_SENTINEL_" + tag);',
    '  logError({ module: "ui/smoke", requestId: "req-" + tag, message: "diag-ok" });',
    '  return tag;',
    '}',
  ].join('\n');

  const buildVariant = async ({ minify, production }) => {
    const result = await build({
      stdin: { contents: fixtureCode, resolveDir: root, loader: 'js' },
      absWorkingDir: root,
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'browser',
      minify,
      ...productionLogStripOptions(production),
    });
    return result.outputFiles[0].text;
  };

  const [prodMinified, prodReadable, devBundle] = await Promise.all([
    buildVariant({ minify: true, production: true }),
    buildVariant({ minify: false, production: true }),
    buildVariant({ minify: false, production: false }),
  ]);

  for (const [label, bundle] of [['prod-minified', prodMinified], ['prod-readable', prodReadable]]) {
    assert.doesNotMatch(bundle, /DBG_SENTINEL_/, `${label} must strip console.debug`);
    assert.doesNotMatch(bundle, /LOG_SENTINEL_/, `${label} must strip console.log`);
    assert.doesNotMatch(bundle, /INFO_SENTINEL_/, `${label} must strip console.info`);
    assert.doesNotMatch(bundle, /TRACE_SENTINEL_/, `${label} must strip console.trace`);
    assert.doesNotMatch(bundle, /\bdebugger\b/, `${label} must strip debugger statements`);
    assert.match(bundle, /WARN_SENTINEL_/, `${label} must preserve console.warn`);
    assert.match(bundle, /ERR_SENTINEL_/, `${label} must preserve console.error`);
    assert.match(bundle, /\[studyhub:/, `${label} must preserve structured logError prefix`);

    const emitted = { debug: [], log: [], info: [], trace: [], warn: [], error: [] };
    const mod = { exports: {} };
    vm.runInNewContext(bundle, {
      module: mod,
      exports: mod.exports,
      console: {
        debug: (...args) => emitted.debug.push(args),
        log: (...args) => emitted.log.push(args),
        info: (...args) => emitted.info.push(args),
        trace: (...args) => emitted.trace.push(args),
        warn: (...args) => emitted.warn.push(args),
        error: (...args) => emitted.error.push(args),
      },
    });
    assert.equal(mod.exports.exerciseDiagnostics('run1'), 'run1');
    assert.equal(emitted.debug.length, 0, `${label} must not emit console.debug at runtime`);
    assert.equal(emitted.log.length, 0, `${label} must not emit console.log at runtime`);
    assert.equal(emitted.info.length, 0, `${label} must not emit console.info at runtime`);
    assert.equal(emitted.trace.length, 0, `${label} must not emit console.trace at runtime`);
    assert.equal(emitted.warn.length, 1, `${label} must still emit console.warn`);
    assert.equal(emitted.warn[0][0], 'WARN_SENTINEL_run1');
    assert.equal(emitted.error.length, 2, `${label} must still emit console.error and logError`);
    assert.equal(emitted.error[0][0], 'ERR_SENTINEL_run1');
    assert.match(emitted.error[1][0], /\[studyhub:ui\/smoke\] requestId=req-run1 diag-ok/);
  }

  assert.match(prodReadable, /function exerciseDiagnostics\(/, 'readable production build retains function name for profiling');

  assert.match(devBundle, /DBG_SENTINEL_/, 'dev mode preserves console.debug');
  assert.match(devBundle, /LOG_SENTINEL_/, 'dev mode preserves console.log');
  assert.match(devBundle, /INFO_SENTINEL_/, 'dev mode preserves console.info');
  assert.match(devBundle, /TRACE_SENTINEL_/, 'dev mode preserves console.trace');
  assert.match(devBundle, /\bdebugger\b/, 'dev mode preserves debugger statements');
});

test('real production client builds (host, preview prod & readable, desktop UI) preserve structured error diagnostics and emit zero debugger statements', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studyhub-prod-log-strip-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const hostResult = await buildHostClient({ outdir: join(dir, 'host'), write: false });
  const hostEntry = hostResult.outputFiles.find((file) => basename(file.path) === 'client.js');
  const hostAllJs = hostResult.outputFiles.map((file) => file.text).join('\n');
  assert.ok(hostEntry, 'buildHostClient emits client.js');
  assert.match(hostEntry.text, /ui\/host/, 'client.js keeps ui/host diagnostic module tag');
  assert.match(hostEntry.text, /console\.error/, 'client.js keeps console.error for boot diagnostics');
  assert.match(hostAllJs, /ui\/page-boundary/, 'host chunks keep page-boundary diagnostic tag');
  assert.match(hostAllJs, /ui\/study-boundary/, 'host chunks keep study-boundary diagnostic tag');
  assert.doesNotMatch(hostAllJs, /\bdebugger;/, 'host production bundle emits zero debugger statements');

  const [previewProd, previewReadable] = await Promise.all([
    buildPreview({ outdir: join(dir, 'preview-prod'), write: false, production: true }),
    buildPreview({ outdir: join(dir, 'preview-readable'), write: false, production: true, readable: true }),
  ]);
  for (const [label, built] of [['preview-prod', previewProd], ['preview-readable', previewReadable]]) {
    const appJs = built.outputFiles.find((file) => basename(file.path) === 'app.js')?.text || '';
    assert.ok(appJs.length > 0, `${label} emits app.js`);
    assert.match(appJs, /ui\/page-boundary/, `${label} keeps page-boundary diagnostic tag`);
    assert.match(appJs, /console\.error/, `${label} keeps console.error`);
    assert.doesNotMatch(appJs, /\bdebugger;/, `${label} emits zero debugger statements`);
  }

  const desktopOut = join(dir, 'desktop');
  const desktopFiles = await buildDesktopUi({ outdir: desktopOut, production: true });
  const desktopJsFiles = desktopFiles.filter((item) => item.relPath.endsWith('.js'));
  assert.ok(desktopJsFiles.length > 0, 'buildDesktopUi emits JS files');
  const desktopJs = (await Promise.all(
    desktopJsFiles.map((item) => readFile(resolve(desktopOut, item.relPath), 'utf8')),
  )).join('\n');
  assert.match(desktopJs, /ui\/study-boundary/, 'desktop production bundle keeps study-boundary diagnostic tag');
  assert.match(desktopJs, /console\.error/, 'desktop production bundle keeps console.error');
  assert.doesNotMatch(desktopJs, /\bdebugger;/, 'desktop production bundle emits zero debugger statements');
});

test('server and browser diagnostic loggers format module + requestId, redact secrets, bound length, and never throw', () => {
  const secretInput = [
    'Upstream failed',
    'openai=sk-live-secret1234567890abcdef',
    'gemini=AIzaSySecretKey1234567890abcdef',
    'groq=gsk_1234567890abcdef123456',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig12345',
    'url=https://user:pass@generativelanguage.googleapis.com/v1/models?key=AIzaSyQuerySecret123456789&token=tok_secret_999&page=2',
  ].join(' ');

  const suites = [
    ['server', { formatErrorLog: formatServerErrorLog, logError: logServerError, redact: redactServerSecrets }],
    ['browser', { formatErrorLog: formatUiErrorLog, logError: logUiError, redact: redactUiSecrets }],
  ];

  const snapshots = {};
  for (const [label, api] of suites) {
    const redacted = api.redact(secretInput);
    for (const leaked of [
      'sk-live-secret1234567890abcdef',
      'AIzaSySecretKey1234567890abcdef',
      'gsk_1234567890abcdef123456',
      'eyJhbGciOiJIUzI1NiJ9',
      'user:pass',
      'AIzaSyQuerySecret123456789',
      'tok_secret_999',
    ]) {
      assert.ok(!redacted.includes(leaked), `${label} redactor must strip ${leaked}`);
    }
    assert.match(redacted, /\?key=\*\*\*&token=\*\*\*&page=2/, `${label} keeps URL path and safe params`);

    const formatted = api.formatErrorLog({
      module: 'host',
      requestId: 'req-abc-123',
      action: 'review.answer',
      jobId: 'job-7',
      code: 'upstream-failed',
      message: `line1\nline2 ${secretInput}`,
      error: Object.assign(new TypeError(`bad token Bearer raw-bearer-secret-42`), { code: 'ignored-by-explicit' }),
      meta: { boundary: 'PageBoundary', attempt: 2, ok: false, secretHint: 'sk-meta-secret1234567890' },
    });
    snapshots[label] = formatted;
    assert.match(formatted.line, /^\[studyhub:host\] requestId=req-abc-123 action=review\.answer jobId=job-7 code=upstream-failed/);
    assert.ok(!formatted.line.includes('\n'), `${label} collapses newlines`);
    assert.ok(!formatted.line.includes('raw-bearer-secret-42'), `${label} redacts error message secrets`);
    assert.ok(!formatted.line.includes('sk-meta-secret1234567890'), `${label} redacts meta secrets`);
    assert.equal(formatted.record.module, 'host');
    assert.equal(formatted.record.requestId, 'req-abc-123');
    assert.equal(formatted.record.action, 'review.answer');
    assert.equal(formatted.record.jobId, 'job-7');
    assert.equal(formatted.record.code, 'upstream-failed');
    assert.equal(formatted.record.boundary, 'PageBoundary');
    assert.equal(formatted.record.attempt, 2);

    const fallback = api.formatErrorLog({ module: '  ', requestId: '   ', message: 'x'.repeat(1200) });
    assert.match(fallback.line, /^\[studyhub:unknown\] requestId=none /);
    assert.equal(fallback.record.module, 'unknown');
    assert.equal(fallback.record.requestId, 'none');
    assert.ok(fallback.record.message.length <= 500, `${label} bounds message length`);
    assert.ok(fallback.record.message.endsWith('…'), `${label} marks truncated message`);

    const circular = { kind: 'loop' };
    circular.self = circular;
    const throwingGetter = {};
    Object.defineProperty(throwingGetter, 'message', {
      enumerable: true,
      get() { throw new Error('getter boom'); },
    });

    for (const weird of [null, undefined, 'raw-string', 404, false, Symbol('sym'), circular, throwingGetter]) {
      const captured = [];
      const result = api.logError({
        module: 'resilience',
        error: weird,
        logger: (...args) => captured.push(args),
      });
      assert.equal(captured.length, 1, `${label} emits for weird error ${String(typeof weird)}`);
      assert.match(result.line, /^\[studyhub:resilience\] requestId=none/);
    }

    assert.doesNotThrow(() => {
      api.logError({
        module: 'sink-fail',
        requestId: 'req-sink',
        message: 'sink explodes',
        logger: () => { throw new Error('console exploded'); },
      });
    }, `${label} survives throwing logger`);

    assert.doesNotThrow(() => {
      captureConsoleError(() => {
        console.error = () => { throw new Error('global console.error exploded'); };
        api.logError({ module: 'global-fail', requestId: 'req-global', error: new Error('boom') });
      });
    }, `${label} survives throwing global console.error`);
  }

  assert.deepEqual(snapshots.browser, snapshots.server, 'browser and server diagnostic loggers stay behaviorally identical');
});

test('createHostHandler and installTransport correlate rpcId/requestId in structured console.error while preserving response shape', async () => {
  await captureConsoleError(async (logs) => {
    const handle = createHostHandler({ sessions: new Map() }, {});
    const directResult = await handle('call', {
      sessionId: 'missing-session',
      action: 'snapshot',
      requestId: 'req-direct-42',
      args: {},
    });
    assert.deepEqual(directResult, {
      ok: false,
      error: {
        code: 'STUDY_ERROR',
        message: 'Session workspace is unavailable',
        details: {},
      },
    });
    const hostLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:host]') && line.includes('requestId=req-direct-42'));
    assert.ok(hostLog, 'direct host error emits structured [studyhub:host] log with requestId');
    assert.match(hostLog[0], /action=snapshot/);
    assert.match(hostLog[0], /code=STUDY_ERROR/);
    assert.equal(hostLog[1]?.module, 'host');
    assert.equal(hostLog[1]?.requestId, 'req-direct-42');
    assert.equal(hostLog[1]?.action, 'snapshot');
    assert.equal(hostLog[1]?.code, 'STUDY_ERROR');

    let registeredRoute = null;
    const ctx = {
      sessions: new Map(),
      effect: (fn) => fn(),
      get: (name) => (name === 'connection' ? {
        fetch: {
          register(route) {
            registeredRoute = route;
            return () => {};
          },
        },
      } : undefined),
      inject: (_deps, fn) => fn(ctx),
    };
    installTransport(ctx, {}, undefined);
    assert.ok(registeredRoute, 'installTransport registers /api/study-workspace/call route');

    const response = await registeredRoute.fetch(new Request('http://localhost/api/study-workspace/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        type: 'client-request',
        rpcId: 'rpc-trace-99',
        method: 'study-workspace/call',
        payload: { sessionId: 'missing-session', action: 'binding.get', args: {} },
      }),
    }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      type: 'server-response',
      rpcId: 'rpc-trace-99',
      result: {
        ok: false,
        error: {
          code: 'STUDY_ERROR',
          message: 'Session workspace is unavailable',
          details: {},
        },
      },
    });
    const rpcLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:host]') && line.includes('requestId=rpc-trace-99'));
    assert.ok(rpcLog, 'installTransport propagates rpcId as requestId into structured [studyhub:host] error log');
    assert.match(rpcLog[0], /action=binding\.get/);
    assert.equal(rpcLog[1]?.requestId, 'rpc-trace-99');
  });
});

test('background cleanup and audio usage ledger emit structured error context with module, jobId, and redaction', async () => {
  await captureConsoleError(async (logs) => {
    const cleanup = createJobCleanup({
      retire: async () => '/tmp/retired-batch-7',
      purge: async () => {
        throw new Error('EACCES removing https://api.example.com/item?token=secret-cleanup-token');
      },
    });
    await cleanup.dismissBatch('/tmp/root', 'batch-7');
    await cleanup.idle();
    const cleanupLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:job-cleanup]'));
    assert.ok(cleanupLog, 'jobCleanup emits [studyhub:job-cleanup] error log');
    assert.match(cleanupLog[0], /jobId=batch-7/);
    assert.match(cleanupLog[0], /\[study\] background cleanup failed/);
    assert.ok(!cleanupLog[0].includes('secret-cleanup-token'), 'jobCleanup redacts secret query token');

    const job = { id: 'audio-job-99', requestId: 'req-audio-9' };
    checkLedger(job, { meter: { recorded: 0, unrecorded: 0 } }, { free: { requests: 1 } });
    const ledgerLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:audio-job]'));
    assert.ok(ledgerLog, 'checkLedger emits [studyhub:audio-job] error log');
    assert.match(ledgerLog[0], /requestId=req-audio-9/);
    assert.match(ledgerLog[0], /jobId=audio-job-99/);
    assert.match(ledgerLog[0], /\[study\] audio usage:/);
  });
});

test('PageBoundary, StudyBoundary, ui/host apply, and installRuntimeErrorGuard emit structured diagnostic error context with requestId and redaction', async () => {
  const bundle = await build({
    stdin: {
      contents: [
        "export { PageBoundary } from './ui/app/page-boundary.jsx';",
        "export { default as StudyBoundary } from './ui/host/StudyBoundary.jsx';",
        "export { apply } from './ui/host.jsx';",
        "export { installRuntimeErrorGuard } from './ui/runtime-errors.js';",
      ].join('\n'),
      resolveDir: root,
      loader: 'js',
    },
    absWorkingDir: root,
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    external: ['react', 'react-dom'],
    jsx: 'transform',
    loader: { '.css': 'empty', '.woff': 'empty', '.woff2': 'empty', '.ttf': 'empty' },
    ...productionLogStripOptions(true),
  });
  const mod = { exports: {} };
  const requireShim = (spec) => {
    if (spec === 'react') return React;
    if (spec === 'react-dom') return ReactDOM;
    throw new Error(`Unexpected runtime require: ${spec}`);
  };
  vm.runInNewContext(bundle.outputFiles[0].text, {
    module: mod,
    exports: mod.exports,
    require: requireShim,
    console,
    setTimeout,
    clearTimeout,
  });
  const { PageBoundary, StudyBoundary, apply, installRuntimeErrorGuard } = mod.exports;

  captureConsoleError((logs) => {
    const pageBoundary = new PageBoundary({ page: 'review', requestId: 'req-ui-page-1' });
    pageBoundary.componentDidCatch(new TypeError('render failed with Bearer secret-ui-bearer-123'));
    const pageLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:ui/page-boundary]'));
    assert.ok(pageLog, 'PageBoundary logs [studyhub:ui/page-boundary]');
    assert.match(pageLog[0], /requestId=req-ui-page-1/);
    assert.match(pageLog[0], /boundary=PageBoundary/);
    assert.match(pageLog[0], /page=review/);
    assert.match(pageLog[0], /\[study-workspace\] page render failed:/);
    assert.ok(!pageLog[0].includes('secret-ui-bearer-123'), 'PageBoundary redacts Bearer token');

    const studyBoundary = new StudyBoundary({ requestId: 'req-ui-study-2' });
    studyBoundary.componentDidCatch(new Error('crash with key AIzaSyUiBoundarySecret1234567890'));
    const studyLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:ui/study-boundary]'));
    assert.ok(studyLog, 'StudyBoundary logs [studyhub:ui/study-boundary]');
    assert.match(studyLog[0], /requestId=req-ui-study-2/);
    assert.match(studyLog[0], /boundary=StudyBoundary/);
    assert.match(studyLog[0], /\[study-workspace\] render failed:/);
    assert.ok(!studyLog[0].includes('AIzaSyUiBoundarySecret1234567890'), 'StudyBoundary redacts API key');

    const bootErr = Object.assign(new Error('slot boom sk-host-boot-secret1234567890'), { requestId: 'req-ui-host-3' });
    assert.doesNotThrow(() => {
      apply({
        effect() { throw bootErr; },
      });
    }, 'ui/host apply never throws out to DSH boot');
    const hostBootLog = logs.find(([line]) => typeof line === 'string' && line.includes('[studyhub:ui/host]'));
    assert.ok(hostBootLog, 'ui/host logs [studyhub:ui/host] on degraded activation');
    assert.match(hostBootLog[0], /requestId=req-ui-host-3/);
    assert.match(hostBootLog[0], /StudyHub: host activation degraded without blocking DSH boot/);
    assert.ok(!hostBootLog[0].includes('sk-host-boot-secret1234567890'), 'ui/host redacts API key');

    const listeners = new Map();
    const fakeWindow = {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
    };
    const runtimeLogs = [];
    const runtimeRecords = [];
    const dispose = installRuntimeErrorGuard({
      target: fakeWindow,
      scope: 'standalone',
      logger: { error: (...args) => runtimeLogs.push(args) },
      onError: (rec) => runtimeRecords.push(rec),
    });
    try {
      const rejection = Object.assign(
        new Error('async boom https://api.example.com/v1?key=AIzaSyRuntimeSecret1234567890'),
        { requestId: 'req-ui-runtime-4' },
      );
      for (const fn of listeners.get('unhandledrejection') || []) {
        fn({ type: 'unhandledrejection', reason: rejection, preventDefault() {} });
      }
    } finally {
      dispose();
    }
    assert.equal(runtimeRecords.length, 1, 'installRuntimeErrorGuard forwards one normalized record');
    assert.equal(runtimeLogs.length, 1, 'installRuntimeErrorGuard emits exactly one structured log');
    assert.match(runtimeLogs[0][0], /^\[studyhub:ui\/runtime-errors\] requestId=req-ui-runtime-4 /);
    assert.match(runtimeLogs[0][0], /source=unhandledrejection/);
    assert.match(runtimeLogs[0][0], /scope=standalone/);
    assert.match(runtimeLogs[0][0], /\[study-runtime\] unhandledrejection:/);
    assert.ok(!runtimeLogs[0][0].includes('AIzaSyRuntimeSecret1234567890'), 'installRuntimeErrorGuard redacts API key in logs');
    assert.equal(runtimeLogs[0][1]?.module, 'ui/runtime-errors');
    assert.equal(runtimeLogs[0][1]?.requestId, 'req-ui-runtime-4');
  });
});
