/* The reader's seam for an original too big to send whole: the file URL it holds is either a blob of the whole file, or a marker for a PAGED original; whatever draws a page
   (the 原始 PDF view, 看原页, the picture for 发给主会话) asks the seam for "the bytes", and for a paged original gets a page source, drawn one page at a time through
   materials.document.pages. Pure logic with stand-ins for the backend and for pdf.js. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const compiled = await build({ stdin: { contents: `
  export * from './ui/document-preview/peek/paged-original.js';
  export { createPagedRenderer } from './ui/document-preview/peek/paged-renderer.js';
  export { createPeekRenderer } from './ui/document-preview/peek/renderer.js';
  export { renderPageImages } from './ui/document-preview/peek/page-image.js';`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', loader: { '.css': 'text', '.json': 'json' }, logLevel: 'silent' });
const module = { exports: {} };
new Function('require', 'module', 'exports', 'globalThis', compiled.outputFiles[0].text)(createRequire(import.meta.url), module, module.exports, globalThis);
const lib = module.exports;

const PAGED = { documentId: 'doc-1', revision: 'rev-1', mime: 'application/pdf', filename: 'Textbook.pdf', totalPages: 513 };

/** A backend that answers materials.document.pages with the page number as the "PDF". */
function backend({ numPages = 513, refuse = {} } = {}) {
  const asked = [];
  const call = async (action, args) => {
    asked.push([action, args]);
    if (args.from === 99999) return { status: 'unavailable', reason: 'missing' };
    if (refuse[args.from]) return { status: 'unavailable', reason: refuse[args.from] };
    return { status: 'ok', dataBase64: Buffer.from(`page-${args.from}`).toString('base64'), mime: 'application/pdf', pages: { from: args.from, to: args.to }, numPages };
  };
  return { asked, call };
}

/** A stand-in for createPeekRenderer: opens bytes that say which page they are, draws a "bitmap" naming it. */
function fakeOpen() {
  const opened = [], destroyed = [];
  const open = async bytes => {
    const name = Buffer.from(bytes).toString();
    opened.push(name);
    return { numPages: 1, assetStats: () => ({ totalMs: 5, active: 0 }), cachedPageSize: () => null,
      pageSize: async () => ({ width: 612, height: 792, of: name }), render: async (number, options) => ({ bitmap: name, number, scale: options?.scale }),
      textLayer: async (number, options) => ({ layer: name, number, options }), destroy: async () => { destroyed.push(name); } };
  };
  return { open, opened, destroyed };
}

test('a paged original is a marker URL that gives back a page source, not bytes; a normal URL still gives its bytes', async () => {
  const { call } = backend();
  const url = lib.pagedFileUrl(call, PAGED);
  assert.equal(lib.isPagedUrl(url), true);
  assert.equal(lib.isPagedUrl('blob:http://localhost/abc'), false);
  assert.equal(lib.isPagedUrl(''), false);
  const source = await lib.originalBytes(url);
  assert.equal(source.kind, 'pages');
  assert.equal(source.total, 513);
  const previous = globalThis.fetch;
  globalThis.fetch = async () => ({ arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer });
  try { assert.deepEqual([...await lib.originalBytes('blob:http://localhost/abc')], [1, 2, 3]); } finally { globalThis.fetch = previous; }
  assert.equal(await lib.originalBytes('studyhub-pages:forgotten'), null, 'a marker nobody registered has no bytes');
});

test('a page of the source is asked for by number, one page at a time, and comes back as bytes', async () => {
  const world = backend();
  const source = await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED));
  const bytes = await source.fetchPage(42);
  assert.equal(Buffer.from(bytes).toString(), 'page-42');
  assert.deepEqual(world.asked, [['materials.document.pages', { documentId: 'doc-1', revision: 'rev-1', from: 42, to: 42 }]]);
  await assert.rejects(source.fetchPage(99999), /打不开/, 'a missing original is said, not drawn blank');
});

test('the paged renderer answers like the one of a whole file: the page count, the size, the drawing, the words; each page opens its own small PDF', async () => {
  const world = backend(), fake = fakeOpen();
  const source = await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED));
  const renderer = await lib.createPagedRenderer(source, fake.open);
  assert.equal(renderer.numPages, 513);
  assert.deepEqual(await renderer.render(7, { scale: 1.5 }), { bitmap: 'page-7', number: 1, scale: 1.5 }, 'the single-page PDF is drawn as its page 1');
  assert.deepEqual(await renderer.pageSize(7), { width: 612, height: 792 });
  assert.deepEqual(renderer.cachedPageSize(7), { width: 612, height: 792 });
  const words = await renderer.textLayer(7, { scale: 1 });
  assert.equal(words.number, 1);
  assert.deepEqual(world.asked.map(([, args]) => args.from), [1, 7], 'page 1 tells the real page count; one request then served the drawing, the size and the words of page 7');
  assert.deepEqual(fake.opened, ['page-1', 'page-7']);
  assert.equal(typeof renderer.assetStats().totalMs, 'number');
});

test('only a few pages stay open: the oldest is closed, and everything is closed with the renderer', async () => {
  const world = backend(), fake = fakeOpen();
  const renderer = await lib.createPagedRenderer(await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED)), fake.open);
  for (const page of [1, 2, 3, 4, 5, 6]) await renderer.render(page, {});
  assert.ok(fake.opened.length === 6);
  assert.ok(fake.destroyed.length >= 3, `older pages are closed (${fake.destroyed.length})`);
  assert.ok(fake.opened.length - fake.destroyed.length <= 3, 'never many pages open at once');
  await renderer.render(6, {});
  assert.equal(fake.opened.length, 6, 'a page just drawn is not fetched again');
  await renderer.destroy();
  assert.equal(fake.opened.length, fake.destroyed.length);
});

test('two draws of one page at the same moment fetch it once', async () => {
  const world = backend(), fake = fakeOpen();
  const renderer = await lib.createPagedRenderer(await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED)), fake.open);
  await Promise.all([renderer.render(9, {}), renderer.pageSize(9), renderer.textLayer(9, {})]);
  assert.equal(world.asked.length, 2, 'page 1 for the count, page 9 once');
  assert.equal(fake.opened.length, 2);
});

test('the page count is the file\'s own, from the host\'s answer, so an edition that differs from the text is found out like with a whole file', async () => {
  const world = backend({ numPages: 498 }), fake = fakeOpen();
  const renderer = await lib.createPagedRenderer(await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED)), fake.open);
  assert.equal(renderer.numPages, 498, 'not the 513 the text has');
  await renderer.destroy();
});

test('a page the host cannot give is said in plain words, whatever the reason, and no renderer is made of it', async () => {
  for (const [reason, words] of [['encrypted', /加密/], ['page-too-big', /太大/], ['file-too-large', /2 GB/], ['missing', /打不开/], ['changed', /打不开/]]) {
    const world = backend({ refuse: { 1: reason } }), url = lib.pagedFileUrl(world.call, PAGED);
    await assert.rejects(lib.createPagedRenderer(await lib.originalBytes(url), fakeOpen().open), words, reason);
    assert.match(lib.pagedFailure(url), words, `what the view says of ${reason}`);
  }
});

test('the picture of a page for 发给主会话 is not made when its page cannot be had (never a blank picture as evidence)', async () => {
  const world = backend({ refuse: { 1: 'encrypted' } }), source = await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED));
  await assert.rejects(lib.renderPageImages({ pages: [218], totalPages: 513, loadBytes: async () => source, openRenderer: async given => lib.createPagedRenderer(given, fakeOpen().open),
    encode: async () => { throw new Error('a picture was made'); } }), /加密/);
});

test('createPeekRenderer takes a page source as it takes bytes (the 原始 PDF view, 看原页 and the picture of a page all open it this way)', async () => {
  const world = backend();
  const source = await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED));
  const opened = await lib.createPeekRenderer(source, { pdfjs: { getDocument: () => ({ promise: Promise.resolve({ numPages: 1 }), destroy: async () => {} }) } });
  assert.equal(opened.numPages, 513);
  await opened.destroy();
});

test('the picture of a page for 发给主会话 is drawn from a paged original too', async () => {
  const world = backend(), fake = fakeOpen();
  const source = await lib.originalBytes(lib.pagedFileUrl(world.call, PAGED));
  const encoded = [];
  const files = await lib.renderPageImages({ pages: [218], totalPages: 513, loadBytes: async () => source,
    openRenderer: async given => lib.createPagedRenderer(given, fake.open),
    encode: async (bitmap, name) => { encoded.push(bitmap); return { name }; } });
  assert.equal(files.length, 1);
  assert.deepEqual(encoded.map(item => item.bitmap), ['page-218']);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function trackUnhandledRejections(fn) {
  const rejections = [];
  const onRejection = reason => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    await fn();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(rejections.length, 0, `unexpected unhandledRejection(s): ${rejections.map(r => String(r?.message || r)).join('; ')}`);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
}

function createFakeTimers() {
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  let now = 0, nextId = 1;
  const timers = new Map();
  globalThis.setTimeout = (fn, delay = 0, ...args) => {
    const ms = Math.max(0, Number(delay) || 0);
    const id = nextId++;
    timers.set(id, { id, due: now + ms, fn, args });
    return id;
  };
  globalThis.clearTimeout = id => { timers.delete(id); };
  const flush = async (rounds = 6) => { for (let i = 0; i < rounds; i += 1) await Promise.resolve(); };
  const advanceBy = async deltaMs => {
    const target = now + deltaMs;
    while (true) {
      let next = null;
      for (const entry of timers.values()) {
        if (entry.due <= target && (!next || entry.due < next.due || (entry.due === next.due && entry.id < next.id))) next = entry;
      }
      if (!next) break;
      timers.delete(next.id);
      now = Math.max(now, next.due);
      next.fn(...next.args);
      await flush();
    }
    now = Math.max(now, target);
    await flush();
  };
  const restore = () => {
    timers.clear();
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  };
  return { get size() { return timers.size; }, advanceBy, restore };
}

test('originalBytes rejects HTTP 4xx/5xx errors with status, cancels body, and never reads arrayBuffer', async () => {
  await trackUnhandledRejections(async () => {
    assert.equal(lib.DEFAULT_ORIGINAL_FETCH_TIMEOUT_MS, 30_000);
    assert.equal(await lib.originalBytes(''), null);
    assert.equal(await lib.originalBytes(null), null);
    assert.equal(await lib.originalBytes(undefined), null);

    for (const status of [404, 503]) {
      let cancelled = 0;
      let arrayBufferCalls = 0;
      const fetchMock = async () => ({
        ok: false,
        status,
        body: { cancel: async () => { cancelled += 1; } },
        arrayBuffer: async () => {
          arrayBufferCalls += 1;
          return new TextEncoder().encode(`<html>${status}</html>`).buffer;
        },
      });
      await assert.rejects(
        () => lib.originalBytes('https://example.invalid/doc.pdf', { fetch: fetchMock }),
        err => err instanceof Error && err.status === status && err.message.includes(String(status)),
        `HTTP ${status} must reject with status`,
      );
      assert.equal(cancelled, 1, `HTTP ${status} must cancel response body`);
      assert.equal(arrayBufferCalls, 0, `HTTP ${status} must never call arrayBuffer()`);
    }

    // Null/missing response or throwing body.cancel() still rejects cleanly with status.
    await assert.rejects(
      () => lib.originalBytes('https://example.invalid/null.pdf', { fetch: async () => null }),
      err => err instanceof Error && err.status === 0,
    );
    await assert.rejects(
      () => lib.originalBytes('https://example.invalid/locked.pdf', {
        fetch: async () => ({
          ok: false,
          status: 500,
          body: { cancel: () => Promise.reject(new TypeError('locked')) },
          arrayBuffer: async () => { throw new Error('must not be called'); },
        }),
      }),
      err => err instanceof Error && err.status === 500,
    );
  });
});

test('originalBytes honors pre-aborted signal without calling fetch', async () => {
  await trackUnhandledRejections(async () => {
    let fetchCalls = 0;
    const fetchMock = async () => { fetchCalls += 1; return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) }; };

    const ac = new AbortController();
    const reason = Object.assign(new Error('user navigated away'), { code: 'nav-away' });
    ac.abort(reason);
    await assert.rejects(
      () => lib.originalBytes('https://example.invalid/a.pdf', { signal: ac.signal, fetch: fetchMock }),
      err => err === reason,
    );
    assert.equal(fetchCalls, 0, 'pre-aborted signal must not invoke fetch');

    await assert.rejects(
      () => lib.originalBytes('https://example.invalid/a.pdf', { signal: { aborted: true }, fetch: fetchMock }),
      err => err instanceof Error && err.name === 'AbortError',
    );
    assert.equal(fetchCalls, 0);
  });
});

test('originalBytes aborts pending fetch and pending arrayBuffer mid-flight, cancels body, and leaks zero listeners or timers', async () => {
  await trackUnhandledRejections(async () => {
    const clock = createFakeTimers();
    try {
      // 1. Mid-flight abort during pending fetch (signal-ignoring mock + late response body cancel).
      const fetchGate = deferred();
      let seenSignal = null;
      let lateCancelled = 0;
      const ac1 = new AbortController();
      const reason1 = new Error('cancelled during fetch');
      const p1 = lib.originalBytes('https://example.invalid/slow-fetch.pdf', {
        signal: ac1.signal,
        timeoutMs: 5000,
        fetch: (_url, init) => { seenSignal = init?.signal; return fetchGate.promise; },
      });
      assert.ok(seenSignal instanceof AbortSignal, 'fetch receives an AbortSignal');
      assert.equal(clock.size, 1, 'timeout timer armed while in flight');
      ac1.abort(reason1);
      await assert.rejects(() => p1, err => err === reason1);
      assert.equal(seenSignal.aborted, true, 'downstream fetch signal is aborted');
      assert.equal(clock.size, 0, 'timeout timer cleaned up on abort');
      fetchGate.resolve({ ok: true, body: { cancel: () => { lateCancelled += 1; } }, arrayBuffer: async () => new ArrayBuffer(0) });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(lateCancelled, 1, 'late-resolving fetch response body is cancelled');

      // 2. Mid-flight abort during pending arrayBuffer().
      const bodyGate = deferred();
      let bodyCancelled = 0;
      const ac2 = new AbortController();
      const reason2 = new Error('cancelled during body');
      const p2 = lib.originalBytes('https://example.invalid/slow-body.pdf', {
        signal: ac2.signal,
        timeoutMs: 5000,
        fetch: async () => ({
          ok: true,
          body: { cancel: () => { bodyCancelled += 1; } },
          arrayBuffer: () => bodyGate.promise,
        }),
      });
      await new Promise(resolve => setImmediate(resolve));
      ac2.abort(reason2);
      await assert.rejects(() => p2, err => err === reason2);
      assert.equal(bodyCancelled, 1, 'pending arrayBuffer abort cancels response body');
      assert.equal(clock.size, 0, 'timeout timer cleaned up after body abort');
      bodyGate.reject(new Error('late body error'));

      // 3. Normal ok:true completion removes caller signal listener and clears timer.
      let added = 0, removed = 0;
      const spySignal = {
        aborted: false,
        addEventListener: (_type, fn) => { added += 1; spySignal._fn = fn; },
        removeEventListener: (_type, fn) => { if (fn === spySignal._fn) removed += 1; },
      };
      const bytes = await lib.originalBytes('https://example.invalid/ok.pdf', {
        signal: spySignal,
        timeoutMs: 5000,
        fetch: async () => ({ ok: true, status: 200, arrayBuffer: async () => new Uint8Array([9, 8, 7]).buffer }),
      });
      assert.deepEqual([...bytes], [9, 8, 7]);
      assert.equal(added, 1);
      assert.equal(removed, 1, 'caller abort listener removed in finally');
      assert.equal(clock.size, 0, 'timeout timer cleared on normal completion');
    } finally {
      clock.restore();
    }
  });
});

test('originalBytes times out stalled fetch and stalled arrayBuffer with TimeoutError, cancels body, and leaves zero active timers', async () => {
  await trackUnhandledRejections(async () => {
    const clock = createFakeTimers();
    try {
      // 1. Stalled fetch (virtual clock: exact boundary, zero flake).
      let fetchSignal = null;
      let lateBodyCancel = 0;
      const hungFetch = deferred();
      const pFetch = lib.originalBytes('https://example.invalid/hang-fetch.pdf', {
        timeoutMs: 250,
        fetch: (_url, init) => { fetchSignal = init?.signal; return hungFetch.promise; },
      });
      let fetchSettled = false;
      pFetch.then(() => { fetchSettled = true; }, () => { fetchSettled = true; });
      await clock.advanceBy(249);
      assert.equal(fetchSettled, false, 'does not time out before timeoutMs');
      await clock.advanceBy(1);
      await assert.rejects(() => pFetch, err => err instanceof Error && err.name === 'TimeoutError' && err.code === 'io-timeout');
      assert.equal(fetchSignal.aborted, true, 'timeout aborts downstream fetch signal');
      assert.equal(clock.size, 0, 'zero active timers after fetch timeout');
      hungFetch.resolve({ ok: true, body: { cancel: () => { lateBodyCancel += 1; } }, arrayBuffer: async () => new ArrayBuffer(0) });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(lateBodyCancel, 1);

      // 2. Stalled arrayBuffer() (virtual clock).
      let bodyCancelled = 0;
      const pBody = lib.originalBytes('https://example.invalid/hang-body.pdf', {
        timeoutMs: 120,
        fetch: async () => ({
          ok: true,
          body: { cancel: () => { bodyCancelled += 1; } },
          arrayBuffer: () => new Promise(() => {}),
        }),
      });
      await new Promise(resolve => setImmediate(resolve));
      await clock.advanceBy(120);
      await assert.rejects(() => pBody, err => err instanceof Error && err.name === 'TimeoutError' && err.code === 'io-timeout');
      assert.equal(bodyCancelled, 1, 'body timeout cancels response body');
      assert.equal(clock.size, 0, 'zero active timers after body timeout');

      // 3. Non-positive or infinite timeoutMs creates zero timers.
      const okBytes = await lib.originalBytes('https://example.invalid/unbounded.pdf', {
        timeoutMs: Infinity,
        fetch: async () => ({ arrayBuffer: async () => new Uint8Array([4, 5]).buffer }),
      });
      assert.deepEqual([...okBytes], [4, 5]);
      assert.equal(clock.size, 0);

      // 4. Paged URL bypasses fetch even when fetch would throw.
      const world = backend();
      const pagedUrl = lib.pagedFileUrl(world.call, PAGED);
      const pagedSource = await lib.originalBytes(pagedUrl, {
        fetch: async () => { throw new Error('must not call fetch for paged URL'); },
      });
      assert.equal(pagedSource.kind, 'pages');
    } finally {
      clock.restore();
    }

    // 5. Real-timer smoke check against non-resolving mock (no upper-bound wall-clock assertion, zero real network).
    let realBodyCancelled = 0;
    await assert.rejects(
      () => lib.originalBytes('https://example.invalid/real-timeout.pdf', {
        timeoutMs: 30,
        fetch: async () => ({
          ok: true,
          body: { cancel: () => { realBodyCancelled += 1; } },
          arrayBuffer: () => new Promise(() => {}),
        }),
      }),
      err => err instanceof Error && err.name === 'TimeoutError',
    );
    assert.equal(realBodyCancelled, 1);
  });
});

test('PdfOriginal aborts in-flight originalBytes fetch on unmount and on fileUrl switch', async () => {
  await trackUnhandledRejections(async () => {
    await withBrowserGlobals(async () => {
      const stubPdfjs = {
        name: 'stub-pdfjs-paged-original',
        setup(builder) {
          builder.onResolve({ filter: /^pdfjs-dist\// }, args => ({ path: args.path, namespace: 'stub-pdfjs' }));
          builder.onLoad({ filter: /.*/, namespace: 'stub-pdfjs' }, () => ({
            contents: 'export const getDocument = () => ({}); export const WorkerMessageHandler = {}; export class TextLayer {}',
            loader: 'js',
          }));
        },
      };
      const ui = await loadInteractiveUi(`
        export { default as PdfOriginal } from './ui/document-preview/reader/PdfOriginal.jsx';
        export { default as PdfPageView } from './ui/document-preview/peek/PdfPageView.jsx';
      `, { plugins: [stubPdfjs] });
      const { PdfOriginal, PdfPageView } = ui.exports;

      const prevFetch = globalThis.fetch;
      const seen = [];
      globalThis.fetch = (url, init) => {
        seen.push({ url, signal: init?.signal });
        return new Promise(() => {});
      };
      try {
        let currentUrl = 'blob:http://localhost/doc-a.pdf';
        const settings = { zoom: 1, native: false, slow: false, keepSinglePage: false };
        const renderEl = () => ui.React.createElement(PdfOriginal, {
          fileUrl: currentUrl,
          title: 'Doc.pdf',
          page: 1,
          total: 5,
          settings,
          onPage: () => {},
          onSettings: () => {},
          loadPagePeek: async () => ({ PdfPageView }),
          openRenderer: async () => ({ numPages: 5, destroy() {} }),
        });

        const mounted = ui.mount(renderEl);
        try {
          await mounted.flush(8);
          assert.equal(seen.length, 1);
          assert.equal(seen[0].url, 'blob:http://localhost/doc-a.pdf');
          assert.equal(seen[0].signal?.aborted, false);

          // Switching fileUrl aborts the first fetch and starts a fresh non-aborted fetch.
          currentUrl = 'blob:http://localhost/doc-b.pdf';
          mounted.rerender(renderEl());
          await mounted.flush(8);
          assert.equal(seen[0].signal?.aborted, true, 'switching fileUrl aborts prior in-flight originalBytes');
          assert.equal(seen.length, 2);
          assert.equal(seen[1].url, 'blob:http://localhost/doc-b.pdf');
          assert.equal(seen[1].signal?.aborted, false, 'new fileUrl starts with a live signal');
        } finally {
          mounted.unmount();
        }
        assert.equal(seen[1].signal?.aborted, true, 'unmounting PdfOriginal aborts in-flight originalBytes');
      } finally {
        globalThis.fetch = prevFetch;
      }
    });
  });
});
