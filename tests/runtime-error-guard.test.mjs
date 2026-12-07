import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);

async function loadModules() {
  const compiled = await build({
    stdin: {
      contents: `
        export * from './ui/runtime-errors.js';
        export { failureText } from './ui/failure.js';
        export { errorText, CrashFallback, ErrorState } from './ui/components/ErrorState.jsx';
        export { default as StudyBoundary } from './ui/host/StudyBoundary.jsx';
        export { setUiLanguage } from './ui/i18n.js';
      `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom'],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
  return mod.exports;
}

function createFakeTarget() {
  const listeners = new Map();
  return {
    listeners,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
    },
  };
}

const HAN = /[\u3400-\u9fff]/;
const EMOJI = /[☀-➿\u{1f300}-\u{1faff}]/u;

test('safeErrorDetail handles Error, plain/circular/null-proto/throwing objects, primitives, symbols, and bounds length', async () => {
  const { safeErrorDetail } = await loadModules();

  assert.equal(safeErrorDetail(new Error('boom')), 'boom');
  assert.equal(safeErrorDetail(new Error('')), 'Error');
  assert.equal(safeErrorDetail('plain text'), 'plain text');
  assert.equal(safeErrorDetail({ message: 'wrapped message' }), 'wrapped message');
  assert.equal(safeErrorDetail({ code: 500 }), '{"code":500}');
  assert.equal(safeErrorDetail(404), '404');
  assert.equal(safeErrorDetail(0), '0');
  assert.equal(safeErrorDetail(false), 'false');
  assert.equal(safeErrorDetail(null), '');
  assert.equal(safeErrorDetail(undefined), '');
  assert.equal(safeErrorDetail(''), '');
  assert.equal(safeErrorDetail(Symbol('tok')), 'Symbol(tok)');

  const nullProto = Object.create(null);
  assert.equal(safeErrorDetail(nullProto), '{}');

  const nullProtoWithKey = Object.assign(Object.create(null), { status: 503 });
  assert.equal(safeErrorDetail(nullProtoWithKey), '{"status":503}');

  const circular = { code: 500 };
  circular.self = circular;
  const circOut = safeErrorDetail(circular);
  assert.match(circOut, /"code":500/);
  assert.match(circOut, /\[Circular\]/);

  const throwingToString = { toString() { throw new Error('toString boom'); } };
  assert.doesNotThrow(() => safeErrorDetail(throwingToString));
  assert.ok(safeErrorDetail(throwingToString).length > 0);

  const throwingGetter = {
    get message() { throw new Error('getter boom'); },
    get a() { throw new Error('prop boom'); },
    toString() { throw new Error('toString boom'); },
  };
  assert.doesNotThrow(() => safeErrorDetail(throwingGetter));
  assert.ok(safeErrorDetail(throwingGetter).length > 0);

  const stackOnly = { stack: 'Error: raw\n    at fn (client.js:1:1)' };
  assert.match(safeErrorDetail(stackOnly), /raw/);

  const huge = 'x'.repeat(5000);
  const bounded = safeErrorDetail(huge);
  assert.ok(bounded.length <= 2000, `expected bounded length <= 2000, got ${bounded.length}`);
  assert.match(bounded, /…$/);
});

test('normalizeThrownError converts any falsy or exotic thrown value into a truthy record with chunk detection', async () => {
  const { normalizeThrownError } = await loadModules();

  for (const falsy of ['', null, undefined, 0, false]) {
    const rec = normalizeThrownError(falsy);
    assert.ok(rec, `record must be truthy for ${String(falsy)}`);
    assert.ok(rec.error instanceof Error, `record.error must be an Error for ${String(falsy)}`);
    assert.ok(rec.detail.length > 0, `record.detail must be non-empty for ${String(falsy)}`);
    assert.equal(typeof rec.name, 'string');
    assert.equal(rec.isChunkError, false);
  }

  const nullProto = Object.create(null);
  const recNullProto = normalizeThrownError(nullProto);
  assert.ok(recNullProto.error instanceof Error);
  assert.equal(recNullProto.detail, '{}');

  const chunkErr = new TypeError('Failed to fetch dynamically imported module: https://dsh.local/client.abc.js');
  const recChunk = normalizeThrownError(chunkErr);
  assert.equal(recChunk.error, chunkErr);
  assert.equal(recChunk.isChunkError, true);
  assert.equal(recChunk.name, 'TypeError');

  const namedChunk = Object.assign(new Error('Loading chunk 42 failed'), { name: 'ChunkLoadError' });
  assert.equal(normalizeThrownError(namedChunk).isChunkError, true);
});

test('shouldIgnoreRuntimeError filters ResizeObserver, cross-origin Script error, and enforces host isolation', async () => {
  const { shouldIgnoreRuntimeError } = await loadModules();

  // Benign ResizeObserver warnings ignored in every scope
  for (const scope of ['host', 'standalone']) {
    assert.equal(shouldIgnoreRuntimeError({ message: 'ResizeObserver loop limit exceeded' }, { scope }), true);
    assert.equal(shouldIgnoreRuntimeError({ message: 'ResizeObserver loop completed with undelivered notifications.' }, { scope }), true);
    assert.equal(shouldIgnoreRuntimeError({ message: 'Script error.', error: null, lineno: 0 }, { scope }), true);
  }

  // Real Error whose message happens to say "Script error." is NOT ignored in standalone
  assert.equal(
    shouldIgnoreRuntimeError({ message: 'Script error.', error: new Error('Script error.'), lineno: 12 }, { scope: 'standalone' }),
    false,
  );

  // Host isolation: ignore unrelated host scripts / stacks / other plugins
  const hostBugErr = new Error('Host bug');
  hostBugErr.stack = 'Error: Host bug\n    at boot (https://dsh.local/assets/host-shell.js:10:4)';
  assert.equal(
    shouldIgnoreRuntimeError(
      { message: 'Host bug', filename: 'https://dsh.local/assets/host-shell.js', lineno: 10, error: hostBugErr },
      { scope: 'host' },
    ),
    true,
  );
  const hostMentionsStudyHub = new Error('Host failed to sync studyhub metadata');
  hostMentionsStudyHub.stack = 'Error: Host failed to sync studyhub metadata\n    at sync (https://dsh.local/assets/host-shell.js:22:8)';
  assert.equal(
    shouldIgnoreRuntimeError(
      { message: hostMentionsStudyHub.message, filename: 'https://dsh.local/assets/host-shell.js', lineno: 22, error: hostMentionsStudyHub },
      { scope: 'host' },
    ),
    true,
  );
  const hostRejectionErr = new Error('Other plugin failed');
  hostRejectionErr.stack = 'Error: Other plugin failed\n    at run (https://dsh.local/plugins/@other/plugin/client.js:12:4)';
  assert.equal(
    shouldIgnoreRuntimeError({ type: 'unhandledrejection', reason: hostRejectionErr }, { scope: 'host' }),
    true,
  );

  // Host isolation: capture StudyHub-owned filenames and stacks
  const studyCrashErr = new Error('StudyHub crash');
  studyCrashErr.stack = 'Error: StudyHub crash\n    at render (https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.workspace.js:44:2)';
  assert.equal(
    shouldIgnoreRuntimeError(
      {
        message: 'StudyHub crash',
        filename: 'https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.workspace.js',
        lineno: 44,
        error: studyCrashErr,
      },
      { scope: 'host' },
    ),
    false,
  );
  const studyStackErr = new Error('Chunk boom');
  studyStackErr.stack = 'Error: Chunk boom\n    at Seat (http://localhost:3000/client.abc123.js:18:9)';
  assert.equal(
    shouldIgnoreRuntimeError({ type: 'unhandledrejection', reason: studyStackErr }, { scope: 'host' }),
    false,
  );
  const studyhubPathErr = new Error('Desktop boom');
  studyhubPathErr.stack = 'Error: Desktop boom\n    at mount (file:///app/studyhub/ui/App.jsx:5:1)';
  assert.equal(
    shouldIgnoreRuntimeError({ type: 'unhandledrejection', reason: studyhubPathErr }, { scope: 'host' }),
    false,
  );

  // Standalone captures non-benign errors regardless of filename/stack
  assert.equal(
    shouldIgnoreRuntimeError({ message: 'Standalone fail', filename: 'http://127.0.0.1/main.js', lineno: 3, error: new Error('Standalone fail') }, { scope: 'standalone' }),
    false,
  );
});

test('installRuntimeErrorGuard deduplicates floods, guards re-entrancy, scopes preventDefault, and cleans up on dispose', async () => {
  const { installRuntimeErrorGuard } = await loadModules();

  const target = createFakeTarget();
  const captured = [];
  const logged = [];
  let clock = 1000;

  const dispose = installRuntimeErrorGuard({
    target,
    scope: 'host',
    dedupeMs: 3000,
    now: () => clock,
    logger: { error: (...args) => logged.push(args) },
    onError: (rec) => {
      captured.push(rec);
      // Re-entrant dispatch while already handling must be suppressed
      if (rec.detail === 'trigger-reentry') {
        target.dispatch('error', {
          message: 'nested error',
          filename: 'https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.js',
          error: new Error('nested error'),
        });
      }
    },
  });

  // 1. Unrelated host rejection: ignored, preventDefault NOT called
  let hostPrevented = false;
  const foreignErr = new Error('foreign');
  foreignErr.stack = 'Error: foreign\n    at main (https://dsh.local/app.js:1:1)';
  target.dispatch('unhandledrejection', {
    type: 'unhandledrejection',
    reason: foreignErr,
    preventDefault() { hostPrevented = true; },
  });
  assert.equal(captured.length, 0);
  assert.equal(hostPrevented, false);

  // 2. StudyHub-owned rejection: captured, preventDefault IS called, logged once
  let studyPrevented = false;
  const ownedErr = new Error('owned rejection');
  ownedErr.stack = 'Error: owned rejection\n    at Seat (https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.workspace.js:9:3)';
  target.dispatch('unhandledrejection', {
    type: 'unhandledrejection',
    reason: ownedErr,
    preventDefault() { studyPrevented = true; },
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].source, 'unhandledrejection');
  assert.equal(captured[0].detail, 'owned rejection');
  assert.equal(studyPrevented, true);
  assert.equal(logged.length, 1);

  // 3. Duplicate within dedupeMs window is suppressed
  clock = 2500;
  target.dispatch('unhandledrejection', {
    type: 'unhandledrejection',
    reason: ownedErr,
    preventDefault() {},
  });
  assert.equal(captured.length, 1, 'duplicate within dedupeMs must not re-fire onError');

  // 4. After dedupeMs passes, same error fires again
  clock = 4500;
  target.dispatch('unhandledrejection', {
    type: 'unhandledrejection',
    reason: ownedErr,
    preventDefault() {},
  });
  assert.equal(captured.length, 2);

  // 5. Re-entrancy guard blocks synchronous nested error dispatch
  clock = 9000;
  target.dispatch('error', {
    message: 'trigger-reentry',
    filename: 'https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.js',
    error: new Error('trigger-reentry'),
  });
  assert.equal(captured.length, 3);
  assert.equal(captured[2].detail, 'trigger-reentry');

  // 6. Ambiguous host rejection (no stack/filename): captured without swallowing via preventDefault
  let ambiguousPrevented = false;
  clock = 15000;
  target.dispatch('unhandledrejection', {
    type: 'unhandledrejection',
    reason: Object.create(null),
    preventDefault() { ambiguousPrevented = true; },
  });
  assert.equal(captured.length, 4);
  assert.equal(ambiguousPrevented, false, 'host mode must not preventDefault when origin is unknown');

  // 7. dispose() removes both listeners and is idempotent
  dispose();
  dispose();
  assert.equal(target.listeners.get('error')?.size ?? 0, 0);
  assert.equal(target.listeners.get('unhandledrejection')?.size ?? 0, 0);

  clock = 20000;
  target.dispatch('unhandledrejection', {
    type: 'unhandledrejection',
    reason: ownedErr,
    preventDefault() {},
  });
  assert.equal(captured.length, 4, 'no callbacks after dispose()');
});

test('failureText, errorText, and CrashFallback never throw on exotic objects and keep raw details in <details>', async () => {
  const { failureText, errorText, CrashFallback, setUiLanguage } = await loadModules();
  setUiLanguage('zh');

  const nullProto = Object.create(null);
  const circular = { code: 500 };
  circular.self = circular;
  const throwingToString = { toString() { throw new Error('cannot stringify'); } };
  const badMessage = { message: Object.create(null) };

  for (const weird of [nullProto, circular, throwingToString, badMessage, { code: 500 }]) {
    assert.doesNotThrow(() => failureText(weird));
    assert.doesNotThrow(() => errorText(weird));
    const markup = renderToStaticMarkup(React.createElement(CrashFallback, { error: weird, onRetry() {} }));
    assert.match(markup, /role="alert"/);
    assert.match(markup, /<details[\s\S]*<code class="sh-crash__raw">[^<]+<\/code>/, 'exotic error still populates <details>');
    assert.doesNotMatch(markup, EMOJI);
  }

  assert.equal(failureText(new Error('boom')), 'boom');
  assert.equal(failureText(new Error('')), 'Error');
  assert.equal(failureText(null), '');
  assert.equal(failureText(undefined), '');
  assert.equal(errorText(nullProto), '这次没有成功，也没有拿到具体原因。可以再试一次。');
  assert.equal(errorText({ code: 500 }), '这次没有成功，也没有拿到具体原因。可以再试一次。');
  assert.equal(errorText(circular), '这次没有成功，也没有拿到具体原因。可以再试一次。');
});

test('StudyBoundary handles falsy throws and localizes runtime notices in zh and en without leaking raw errors outside <details>', async () => {
  const { StudyBoundary, normalizeThrownError, setUiLanguage } = await loadModules();

  for (const falsy of [null, undefined, '', 0, false]) {
    setUiLanguage('zh');
    const derived = StudyBoundary.getDerivedStateFromError(falsy);
    assert.equal(derived.hasError, true);
    assert.ok(derived.error instanceof Error);

    const boundary = new StudyBoundary({ children: React.createElement('p', null, 'workspace') });
    boundary.state = { ...boundary.state, ...derived };
    const html = renderToStaticMarkup(boundary.render());
    assert.match(html, /sh-crash/);
    assert.match(html, /学习工作台没能显示/);
    assert.doesNotMatch(html, /workspace/, 'crashed boundary renders CrashFallback instead of looping children');
    assert.match(html, /<details[\s\S]*sh-crash__raw/);
    assert.doesNotMatch(html, EMOJI);
    assert.doesNotMatch(html, /渲染/);
  }

  // Runtime notice in zh: raw message stays strictly inside <details>, children stay mounted
  setUiLanguage('zh');
  const runtimeBoundary = new StudyBoundary({ children: React.createElement('div', { id: 'live-app' }, 'alive') });
  runtimeBoundary.state = {
    ...runtimeBoundary.state,
    runtimeError: { ...normalizeThrownError(new Error('SECRET_RAW_STACK_TOKEN')), source: 'unhandledrejection' },
  };
  const zhHtml = renderToStaticMarkup(runtimeBoundary.render());
  assert.match(zhHtml, /role="alert"/);
  assert.match(zhHtml, /id="live-app"/, 'workspace remains mounted during runtime notice');
  assert.doesNotMatch(zhHtml, EMOJI);
  assert.doesNotMatch(zhHtml, /渲染/);
  const zhBeforeDetails = zhHtml.slice(0, zhHtml.indexOf('<details'));
  assert.doesNotMatch(zhBeforeDetails, /SECRET_RAW_STACK_TOKEN/);
  assert.match(zhHtml.slice(zhHtml.indexOf('<details')), /SECRET_RAW_STACK_TOKEN/);

  // Runtime notice & chunk notice in en: zero Han characters
  setUiLanguage('en');
  const enHtml = renderToStaticMarkup(runtimeBoundary.render());
  assert.doesNotMatch(enHtml, HAN, `English runtime notice must contain zero Han characters, got: ${enHtml}`);
  assert.match(enHtml, /role="alert"/);
  assert.match(enHtml, /Reload/);
  assert.doesNotMatch(enHtml.slice(0, enHtml.indexOf('<details')), /SECRET_RAW_STACK_TOKEN/);
  assert.match(enHtml.slice(enHtml.indexOf('<details')), /SECRET_RAW_STACK_TOKEN/);

  runtimeBoundary.state = {
    ...runtimeBoundary.state,
    runtimeError: {
      ...normalizeThrownError(new TypeError('Failed to fetch dynamically imported module: ./client.chunk.js')),
      source: 'unhandledrejection',
    },
  };
  const enChunkHtml = renderToStaticMarkup(runtimeBoundary.render());
  assert.doesNotMatch(enChunkHtml, HAN, `English chunk notice must contain zero Han characters, got: ${enChunkHtml}`);
  assert.match(enChunkHtml, /Some features could not be loaded/);
});

const SECRET_PAYLOADS = [
  ['Bearer token', 'Authorization: Bearer top-secret-bearer-token-987654', ['top-secret-bearer-token-987654']],
  ['sk- API key', 'openai key sk-proj-AbCdEf0123456789XyZ0123456789 failed', ['sk-proj-AbCdEf0123456789XyZ0123456789', 'sk-proj-']],
  ['AIza API key', 'gemini key AIzaSyAbCdEf0123456789XyZ012345 failed', ['AIzaSyAbCdEf0123456789XyZ012345', 'AIzaSy']],
  ['JWT token', 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzdHVkZW50In0.c2lnbmF0dXJlMTIzNDU rejected', ['eyJhbGciOiJIUzI1NiJ9', 'c2lnbmF0dXJlMTIzNDU']],
  ['URL userinfo', 'GET https://alice:s3cr3tPass@api.example.com/v1/chat failed', ['alice:s3cr3tPass', 's3cr3tPass']],
  ['URL api_key query', 'GET https://api.example.com/v1/models?api_key=querySecretKey12345&page=1 failed', ['querySecretKey12345']],
];

test('safeErrorDetail redacts Bearer, sk-, AIza, JWT, URL user:pass@, and ?api_key= across inputs and before clamping', async () => {
  const { safeErrorDetail, CrashFallback, errorText, setUiLanguage } = await loadModules();
  setUiLanguage('zh');

  for (const [label, payload, leakedTokens] of SECRET_PAYLOADS) {
    const errWithStack = Object.assign(new Error(payload), {
      stack: `Error: ${payload}\n    at callModel (https://alice:s3cr3tPass@api.example.com/v1?api_key=querySecretKey12345:10:2)`,
    });
    const outputs = [
      safeErrorDetail(payload),
      safeErrorDetail(errWithStack),
      safeErrorDetail(errWithStack, { includeStack: true }),
      safeErrorDetail({ message: payload }),
      safeErrorDetail({ detail: payload }),
      errorText(errWithStack),
      renderToStaticMarkup(React.createElement(CrashFallback, { error: errWithStack, onRetry() {} })),
    ];
    for (const out of outputs) {
      for (const token of leakedTokens) {
        assert.ok(!out.includes(token), `${label}: leaked "${token}" in ${out}`);
      }
    }
    assert.match(safeErrorDetail(errWithStack, { includeStack: true }), /api\.example\.com/);
  }

  // Truncation-boundary guard: a secret straddling maxLength must be redacted before clamping, never half-leaked.
  const prefix = `${'p'.repeat(72)} `;
  const straddling = `${prefix}sk-proj-AbCdEf0123456789XyZ0123456789`;
  const clamped = safeErrorDetail(straddling, { maxLength: 80 });
  assert.ok(clamped.length <= 80, `expected <= 80 chars, got ${clamped.length}`);
  assert.doesNotMatch(clamped, /sk-proj/, `secret prefix leaked at truncation boundary: ${clamped}`);
  assert.equal(clamped, `${prefix}***`);

  const straddlingUrl = `${'u'.repeat(1985)} https://alice:s3cr3tPass@api.example.com/v1?api_key=querySecretKey12345`;
  const defaultClamped = safeErrorDetail(straddlingUrl);
  assert.ok(defaultClamped.length <= 2000);
  assert.doesNotMatch(defaultClamped, /alice|s3cr3tPass|querySecretKey12345/);
});

test('normalizeThrownError and installRuntimeErrorGuard redact detail, message, and stack in onError records', async () => {
  const { normalizeThrownError, installRuntimeErrorGuard } = await loadModules();

  const thrownObj = {
    name: 'ProviderError',
    message: 'Bearer secret-obj-token-42 https://bob:pw99@host.example/v1?api_key=AIzaSyObjSecret1234567890',
    stack: 'ProviderError: sk-proj-StackSecret1234567890abcdef\n    at run (https://bob:pw99@host.example/app.js:1:1)',
  };
  const normObj = normalizeThrownError(thrownObj);
  for (const leaked of ['secret-obj-token-42', 'bob:pw99', 'AIzaSyObjSecret1234567890', 'sk-proj-StackSecret1234567890abcdef']) {
    assert.ok(!normObj.detail.includes(leaked), `normalizeThrownError(obj).detail leaked ${leaked}`);
    assert.ok(!normObj.error.message.includes(leaked), `normalizeThrownError(obj).error.message leaked ${leaked}`);
    assert.ok(!String(normObj.error.stack).includes(leaked), `normalizeThrownError(obj).error.stack leaked ${leaked}`);
  }

  const chunkWithSecret = new TypeError('Failed to fetch dynamically imported module: https://bob:pw99@dsh.local/client.abc.js?api_key=AIzaSyChunkSecret1234567890');
  const normChunk = normalizeThrownError(chunkWithSecret);
  assert.equal(normChunk.isChunkError, true, 'chunk detection still works when URL had credentials');
  assert.doesNotMatch(normChunk.detail, /bob:pw99|AIzaSyChunkSecret1234567890/);
  assert.doesNotMatch(normChunk.error.message, /bob:pw99|AIzaSyChunkSecret1234567890/);

  const codeOnlySecret = Object.assign(new Error('clean message'), { code: 'sk-proj-CodeSecret1234567890' });
  const normCode = normalizeThrownError(codeOnlySecret);
  assert.doesNotMatch(String(normCode.error.code), /sk-proj-CodeSecret1234567890/);

  const target = createFakeTarget();
  const captured = [];
  const dispose = installRuntimeErrorGuard({
    target,
    scope: 'standalone',
    logger: { error() {} },
    onError: (rec) => captured.push(rec),
  });
  try {
    const err = new Error('auth failed with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.sigSecret99 and sk-live-RuntimeGuard1234567890');
    err.stack = `Error: ${err.message}\n    at fetchModel (https://alice:s3cr3t@api.example.com/v1?api_key=RuntimeQuerySecret99:4:2)`;
    target.dispatch('unhandledrejection', { type: 'unhandledrejection', reason: err, preventDefault() {} });
  } finally {
    dispose();
  }

  assert.equal(captured.length, 1);
  for (const leaked of ['eyJhbGciOiJIUzI1NiJ9', 'sigSecret99', 'sk-live-RuntimeGuard1234567890', 'alice:s3cr3t', 'RuntimeQuerySecret99']) {
    assert.ok(!captured[0].detail.includes(leaked), `onError.detail leaked ${leaked}`);
    assert.ok(!captured[0].error.message.includes(leaked), `onError.error.message leaked ${leaked}`);
    assert.ok(!String(captured[0].error.stack).includes(leaked), `onError.error.stack leaked ${leaked}`);
  }
});
