/* Regression tests for Issue #2283: paged PDF weak-network recovery, Retry remount,
   permanent vs transient error classification, 40 Hz (25ms) timer spin elimination,
   and bounded I/O stall timeouts (openRenderer, pageSize, renderWithinBudget). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals, click } from './helpers/react-harness.mjs';

const han = /[\u3400-\u9fff]/;

const stubPdfjsPlugin = {
  name: 'stub-pdfjs-weak-net',
  setup(builder) {
    builder.onResolve({ filter: /^pdfjs-dist\// }, args => ({ path: args.path, namespace: 'stub-pdfjs' }));
    builder.onLoad({ filter: /.*/, namespace: 'stub-pdfjs' }, () => ({
      contents: 'export const getDocument = () => ({}); export const WorkerMessageHandler = {}; export class TextLayer {}',
      loader: 'js',
    }));
  },
};

async function loadPdfUi() {
  return loadInteractiveUi(`
    export { default as PdfOriginal } from './ui/document-preview/reader/PdfOriginal.jsx';
    export { default as PdfPageView } from './ui/document-preview/peek/PdfPageView.jsx';
    export * from './ui/document-preview/peek/paged-original.js';
    export * from './ui/document-preview/peek/peek-logic.js';
    export { setUiLanguage } from './ui/i18n.js';
  `, { plugins: [stubPdfjsPlugin] });
}

/** Deterministic virtual clock + timer controller (no wall-clock sleeps). */
function createFakeTimers() {
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const prevNow = performance.now.bind(performance);
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  const recordedDelays = [];

  performance.now = () => now;
  globalThis.setTimeout = (fn, delay = 0, ...args) => {
    const ms = Math.max(0, Number(delay) || 0);
    const id = nextId++;
    recordedDelays.push(ms);
    timers.set(id, { id, due: now + ms, delay: ms, fn, args });
    return id;
  };
  globalThis.clearTimeout = id => { timers.delete(id); };

  const flushMicrotasks = async (rounds = 8) => {
    for (let i = 0; i < rounds; i += 1) await Promise.resolve();
  };

  const advanceTo = async (targetMs, { maxSteps = 2000 } = {}) => {
    let steps = 0;
    while (steps < maxSteps) {
      let next = null;
      for (const entry of timers.values()) {
        if (entry.due <= targetMs && (!next || entry.due < next.due || (entry.due === next.due && entry.id < next.id))) {
          next = entry;
        }
      }
      if (!next) break;
      steps += 1;
      timers.delete(next.id);
      now = Math.max(now, next.due);
      next.fn(...next.args);
      await flushMicrotasks();
    }
    now = Math.max(now, targetMs);
    await flushMicrotasks();
    return steps;
  };

  const advanceBy = (deltaMs, opts) => advanceTo(now + deltaMs, opts);

  const restore = () => {
    timers.clear();
    performance.now = prevNow;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  };

  return {
    get now() { return now; },
    get size() { return timers.size; },
    get recordedDelays() { return recordedDelays; },
    advanceTo,
    advanceBy,
    flushMicrotasks,
    restore,
  };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function makeRenderer(overrides = {}) {
  return {
    numPages: 10,
    cachedPageSize: () => null,
    assetStats: () => ({ totalMs: 0, active: 0 }),
    pageSize: async () => ({ width: 600, height: 800 }),
    render: async () => ({ width: 600, height: 800, close() {} }),
    textLayer: async () => null,
    destroy() {},
    ...overrides,
  };
}

const findButtonByText = (mounted, label) => mounted.find(n => n.type === 'button' && mounted.text(n).includes(label));
const findInlineMessage = mounted => mounted.find(n => typeof n.props?.className === 'string' && n.props.className.includes('sh-inline'));
const hasSpinner = mounted => Boolean(mounted.find(n => typeof n.props?.className === 'string' && n.props.className.includes('sh-loading')));
const pagedMeta = (documentId, totalPages = 10) => ({ documentId, revision: 'rev-1', totalPages, bytes: 80 * 1024 * 1024 });
const baseSettings = () => ({ zoom: 1, native: false, slow: false, keepSinglePage: false });

test('paged PDF: chunk import failure stops spinner, shows honest transient error with Retry, and recovers on Retry (zh & en)', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadPdfUi();
    const { PdfOriginal, PdfPageView, pagedFileUrl, setUiLanguage } = ui.exports;
    setUiLanguage('zh');

    const pagedUrl = pagedFileUrl(async () => ({ status: 'ok' }), pagedMeta('doc-chunk-fail'));

    let chunkAttempts = 0;
    const renderedPages = [];
    const loadPagePeek = async () => {
      chunkAttempts += 1;
      if (chunkAttempts === 1) throw new Error('Failed to fetch dynamically imported module');
      return { PdfPageView };
    };
    const openRenderer = async () => makeRenderer({
      render: async p => { renderedPages.push(p); return { width: 600, height: 800, close() {} }; },
    });

    const settings = baseSettings();
    const mounted = ui.mount(() => ui.React.createElement(PdfOriginal, {
      fileUrl: pagedUrl, title: 'Big.pdf', page: 1, total: 10, settings,
      onPage: () => {}, onSettings: change => Object.assign(settings, change), loadPagePeek, openRenderer,
    }));

    try {
      await mounted.flush(8);
      assert.equal(chunkAttempts, 1);
      assert.equal(hasSpinner(mounted), false, 'failed paged PDF must not spin LoadingState forever');
      assert.equal(mounted.find(n => n.type === 'iframe'), null, 'paged PDF never renders iframe');
      const alert = findInlineMessage(mounted);
      assert.ok(alert, 'renders InlineMessage on failure');
      assert.equal(alert.props.role, 'alert', 'paged failure uses error tone (role=alert)');
      const zhText = mounted.text(alert);
      assert.match(zhText, /加载失败|网络/);
      assert.doesNotMatch(zhText, /被移走或改动/, 'network/chunk error must not falsely blame a moved file');
      const retryBtn = findButtonByText(mounted, '重试');
      assert.ok(retryBtn, 'transient chunk failure offers Retry button');

      // English check while in failed state.
      setUiLanguage('en');
      mounted.rerender();
      const enAlertText = mounted.text(findInlineMessage(mounted));
      assert.doesNotMatch(enAlertText, han, 'English transient error has no untranslated Chinese');
      assert.ok(findButtonByText(mounted, 'Retry'), 'English Retry button present');
      setUiLanguage('zh');
      mounted.rerender();

      // Click Retry -> re-runs loadPagePeek, mounts PdfPageView, and draws page 1.
      await mounted.act(() => click(findButtonByText(mounted, '重试')));
      await mounted.flush(10);
      assert.equal(chunkAttempts, 2, 'Retry re-runs dynamic PagePeek import');
      assert.equal(findInlineMessage(mounted), null, 'error clears after successful retry');
      assert.deepEqual(renderedPages, [1], 'page 1 renders after recovery');
    } finally {
      mounted.unmount();
      setUiLanguage('zh');
    }
  });
});

test('paged PDF: mid-session drop with fake timers destroys dead renderer immediately and Retry opens fresh renderer', async () => {
  const clock = createFakeTimers();
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadPdfUi();
      const { PdfOriginal, PdfPageView, pagedFileUrl, setUiLanguage } = ui.exports;
      setUiLanguage('zh');

      const pagedUrl = pagedFileUrl(async () => ({ status: 'ok' }), pagedMeta('doc-mid-drop-fake'));

      let openCalls = 0;
      let destroyCalls = 0;
      let failPage2 = true;
      const rendered = [];

      const openRenderer = async () => {
        openCalls += 1;
        let dead = false;
        return makeRenderer({
          render: async p => {
            if (dead) throw new Error('Renderer already destroyed');
            if (p === 2 && failPage2) { dead = true; throw new TypeError('Failed to fetch'); }
            rendered.push(p);
            return { width: 600, height: 800, close() {} };
          },
          destroy() { destroyCalls += 1; dead = true; },
        });
      };

      let currentPage = 1;
      const settings = baseSettings();
      const renderEl = () => ui.React.createElement(PdfOriginal, {
        fileUrl: pagedUrl, title: 'Big.pdf', page: currentPage, total: 10, settings,
        onPage: next => { currentPage = next; }, onSettings: change => Object.assign(settings, change),
        loadPagePeek: async () => ({ PdfPageView }), openRenderer,
      });

      const mounted = ui.mount(renderEl);
      try {
        await mounted.flush(10);
        assert.equal(openCalls, 1);
        assert.deepEqual(rendered, [1]);

        currentPage = 2;
        mounted.rerender(renderEl());
        await clock.advanceBy(200);
        await mounted.flush(10);

        assert.equal(destroyCalls, 1, 'unmounting dead PdfPageView immediately destroys the dead renderer');
        assert.equal(hasSpinner(mounted), false, 'no infinite spinner after mid-session drop');
        assert.equal(mounted.find(n => n.props?.className === 'reader-pdf-view'), null, 'dead PdfPageView is unmounted');
        const alert = findInlineMessage(mounted);
        assert.ok(alert);
        assert.equal(alert.props.role, 'alert');
        assert.match(mounted.text(alert), /加载失败|网络/);
        const retryBtn = findButtonByText(mounted, '重试');
        assert.ok(retryBtn, 'mid-session network drop offers Retry');

        // Recover network and click Retry -> mounts brand-new PdfPageView and calls openRenderer #2.
        failPage2 = false;
        await mounted.act(() => click(retryBtn));
        await mounted.flush(12);
        assert.equal(openCalls, 2, 'Retry creates a fresh renderer instead of reusing the dead one');
        assert.equal(findInlineMessage(mounted), null);
        assert.deepEqual(rendered, [1, 2], 'page 2 renders after fresh renderer opens');
      } finally {
        mounted.unmount();
      }
    });
  } finally {
    clock.restore();
  }
});

test('paged PDF: permanent host refusals omit Retry while retryable host refusals offer Retry and clear stale failure', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadPdfUi();
    const { PdfOriginal, PdfPageView, pagedFileUrl, pagedFailure, pagedFailureInfo, clearPagedFailure, setUiLanguage } = ui.exports;
    setUiLanguage('zh');

    // Permanent reasons: encrypted, page-too-big, file-too-large -> NO Retry button.
    for (const [reason, pattern] of [['encrypted', /加密/], ['page-too-big', /太大/], ['file-too-large', /2 GB/]]) {
      const url = pagedFileUrl(async () => ({ status: 'unavailable', reason }), pagedMeta(`doc-${reason}`, 20));
      const openRenderer = async source => { await source.fetchRange(0, 65536); };
      const mounted = ui.mount(() => ui.React.createElement(PdfOriginal, {
        fileUrl: url, title: `${reason}.pdf`, page: 1, total: 20, settings: baseSettings(),
        onPage: () => {}, onSettings: () => {}, loadPagePeek: async () => ({ PdfPageView }), openRenderer,
      }));
      try {
        await mounted.flush(10);
        const info = pagedFailureInfo(url);
        assert.equal(info?.reason, reason);
        assert.equal(info?.permanent, true, `${reason} must be classified as permanent`);
        assert.match(pagedFailure(url), pattern, 'pagedFailure stays backward-compatible');
        assert.equal(hasSpinner(mounted), false, `${reason} stops spinner`);
        const alert = findInlineMessage(mounted);
        assert.ok(alert);
        assert.equal(alert.props.role, 'alert');
        assert.match(mounted.text(alert), pattern);
        assert.equal(findButtonByText(mounted, '重试'), null, `permanent refusal (${reason}) must NOT show futile Retry button`);
      } finally {
        mounted.unmount();
      }
    }

    // Retryable host refusal (missing): shows host message + Retry; Retry clears stale failure & recovers.
    let hostMode = 'missing';
    const url = pagedFileUrl(async () => {
      if (hostMode === 'missing') return { status: 'unavailable', reason: 'missing' };
      throw new TypeError('Failed to fetch');
    }, pagedMeta('doc-missing-retry', 20));

    let attempt = 0;
    const rendered = [];
    const openRenderer = async source => {
      attempt += 1;
      if (attempt <= 2) await source.fetchRange(0, 65536);
      return makeRenderer({
        numPages: 20,
        render: async p => { rendered.push(p); return { width: 600, height: 800, close() {} }; },
      });
    };

    const mounted = ui.mount(() => ui.React.createElement(PdfOriginal, {
      fileUrl: url, title: 'Missing.pdf', page: 1, total: 20, settings: baseSettings(),
      onPage: () => {}, onSettings: () => {}, loadPagePeek: async () => ({ PdfPageView }), openRenderer,
    }));

    try {
      await mounted.flush(10);
      assert.equal(pagedFailureInfo(url)?.reason, 'missing');
      assert.equal(pagedFailureInfo(url)?.permanent, false);
      assert.match(mounted.text(findInlineMessage(mounted)), /被移走或改动/);
      const retry1 = findButtonByText(mounted, '重试');
      assert.ok(retry1, 'missing host refusal allows Retry after restoring file');

      // Retry #1 hits transient network failure: stale 'missing' host failure MUST be cleared!
      hostMode = 'network';
      await mounted.act(() => click(retry1));
      await mounted.flush(10);
      assert.equal(pagedFailure(url), '', 'Retry cleared stale host refusal');
      assert.equal(pagedFailureInfo(url), null);
      assert.match(mounted.text(findInlineMessage(mounted)), /加载失败|网络/, 'shows transient network copy instead of stale missing copy');

      // Retry #2 succeeds!
      const retry2 = findButtonByText(mounted, '重试');
      await mounted.act(() => click(retry2));
      await mounted.flush(10);
      assert.equal(findInlineMessage(mounted), null);
      assert.deepEqual(rendered, [1]);

      // Direct clearPagedFailure unit check.
      clearPagedFailure(url);
      assert.equal(pagedFailure(url), '');
    } finally {
      mounted.unmount();
    }
  });
});

test('renderWithinBudget avoids 25ms timer spin during slow I/O, times out cleanly at IO_STALL_MS, closes late bitmap, and preserves slow CPU detection', async () => {
  const clock = createFakeTimers();
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadPdfUi();
      const { PdfOriginal, PdfPageView, pagedFileUrl, IO_STALL_MS, IO_POLL_MS, setUiLanguage } = ui.exports;
      setUiLanguage('zh');
      assert.equal(IO_STALL_MS, 15000);
      assert.equal(IO_POLL_MS, 250);

      // 1. Hung I/O fetch with default IO_STALL_MS: coarse 250ms polling (no 25ms spin!), fails with io-timeout, closes late bitmap.
      const pagedUrl = pagedFileUrl(async () => ({ status: 'ok' }), pagedMeta('doc-io-hang', 5));

      const hungRender = deferred();
      let renderAborted = false;
      let slowCalls = 0;
      let lateBitmapClosed = 0;
      let openAttempt = 0;

      const openRenderer = async () => {
        openAttempt += 1;
        return makeRenderer({
          numPages: 5,
          assetStats: () => (openAttempt === 1 ? { totalMs: 0, active: 1 } : { totalMs: 0, active: 0 }),
          render: async (_p, { signal }) => {
            if (openAttempt === 1) {
              signal?.addEventListener('abort', () => { renderAborted = true; }, { once: true });
              return hungRender.promise;
            }
            return { width: 600, height: 800, close() {} };
          },
        });
      };

      const settings = baseSettings();
      const mounted = ui.mount(() => ui.React.createElement(PdfOriginal, {
        fileUrl: pagedUrl, title: 'SlowNet.pdf', page: 1, total: 5, settings,
        onPage: () => {}, onSettings: change => { if (change.slow) slowCalls += 1; Object.assign(settings, change); },
        loadPagePeek: async () => ({ PdfPageView }), openRenderer,
      }));

      try {
        await mounted.flush(10);
        const delaysBefore = clock.recordedDelays.length;

        // Advance to 14500ms: still waiting, polled at coarse IO_POLL_MS (250ms), ZERO 25ms timer spin!
        await clock.advanceBy(14500);
        await mounted.flush(6);
        const pollDelays = clock.recordedDelays.slice(delaysBefore);
        assert.equal(pollDelays.filter(d => d === 25).length, 0, `must not spin at 25ms during active I/O (got ${JSON.stringify(pollDelays.slice(0, 10))})`);
        assert.ok(pollDelays.every(d => d >= IO_POLL_MS), 'active I/O polls at coarse IO_POLL_MS');
        assert.ok(pollDelays.length <= 65, `expected ~58 coarse polls over 14.5s, got ${pollDelays.length}`);
        assert.equal(findInlineMessage(mounted), null, 'not timed out before IO_STALL_MS');

        // Cross IO_STALL_MS (15000ms): times out cleanly!
        await clock.advanceBy(600);
        await mounted.flush(10);
        assert.equal(renderAborted, true, 'gate.cancelAll() aborts render signal on io-timeout');
        assert.equal(slowCalls, 0, 'hung I/O must not trigger CPU slow-page banner');
        const alert = findInlineMessage(mounted);
        assert.ok(alert, 'io-timeout shows error InlineMessage');
        assert.equal(alert.props.role, 'alert');
        assert.match(mounted.text(alert), /超时/, 'timeout shows specific timeout message');
        assert.ok(findButtonByText(mounted, '重试'), 'timeout offers Retry');

        // Verify EN timeout message has zero Chinese.
        setUiLanguage('en');
        mounted.rerender();
        const enTimeout = mounted.text(findInlineMessage(mounted));
        assert.match(enTimeout, /timed out/i);
        assert.doesNotMatch(enTimeout, han);
        setUiLanguage('zh');
        mounted.rerender();

        // Late-resolving bitmap after io-timeout MUST be closed (C33).
        hungRender.resolve({ width: 600, height: 800, close() { lateBitmapClosed += 1; } });
        await clock.flushMicrotasks();
        assert.equal(lateBitmapClosed, 1, 'late-resolving bitmap after io-timeout is closed immediately');

        // Click Retry -> opens attempt #2 and recovers!
        await mounted.act(() => click(findButtonByText(mounted, '重试')));
        await mounted.flush(10);
        assert.equal(openAttempt, 2);
        assert.equal(findInlineMessage(mounted), null);
      } finally {
        mounted.unmount();
        setUiLanguage('zh');
      }

      // 2. Slow I/O (2000ms) followed by slow CPU (1300ms) -> still triggers onSlow (CPU budget preserved!).
      let activeIo = 1;
      let totalIoMs = 0;
      const slowCpuRender = deferred();
      let cpuSlowCount = 0;
      let cpuFailCount = 0;
      const mountedSlow = ui.mount(() => ui.React.createElement(PdfPageView, {
        loadBytes: async () => new Uint8Array([1]),
        openRenderer: async () => makeRenderer({ numPages: 3, assetStats: () => ({ totalMs: totalIoMs, active: activeIo }), render: () => slowCpuRender.promise }),
        page: 1,
        totalPages: 3,
        ioTimeoutMs: 15000,
        onSlow: () => { cpuSlowCount += 1; },
        onFail: () => { cpuFailCount += 1; },
      }));
      try {
        await mountedSlow.flush(10);
        await clock.advanceBy(2000);
        assert.equal(cpuSlowCount, 0, 'slow I/O does not falsely fire onSlow');
        assert.equal(cpuFailCount, 0);
        activeIo = 0;
        totalIoMs = 2000;
        await clock.advanceBy(1300);
        await mountedSlow.flush(8);
        assert.equal(cpuSlowCount, 1, 'CPU work exceeding SLOW_PAGE_MS after I/O finishes still triggers onSlow');
        assert.equal(cpuFailCount, 0);
      } finally {
        mountedSlow.unmount();
      }

      // 3. budgetMs = Infinity (keepSinglePage: true) STILL enforces finite ioTimeoutMs!
      let infTimeoutErr = null;
      const mountedInf = ui.mount(() => ui.React.createElement(PdfPageView, {
        loadBytes: async () => new Uint8Array([1]),
        openRenderer: async () => makeRenderer({ numPages: 3, assetStats: () => ({ totalMs: 0, active: 1 }), render: () => new Promise(() => {}) }),
        page: 1,
        totalPages: 3,
        budgetMs: Infinity,
        ioTimeoutMs: 1000,
        onFail: err => { infTimeoutErr = err; },
      }));
      try {
        await mountedInf.flush(10);
        await clock.advanceBy(1100);
        await mountedInf.flush(6);
        assert.equal(infTimeoutErr?.code, 'io-timeout', 'ioTimeoutMs still bounds hung I/O even when budgetMs is Infinity');
      } finally {
        mountedInf.unmount();
      }
    });
  } finally {
    clock.restore();
  }
});

test('PdfPageView bounds initial openRenderer and pageSize hangs with ioTimeoutMs and destroys late-resolving renderer', async () => {
  const clock = createFakeTimers();
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadPdfUi();
      const { PdfPageView } = ui.exports;

      // 1. openRenderer hangs past ioTimeoutMs -> calls onFail(ioTimeoutError) and destroys late-resolving renderer.
      const openDef = deferred();
      let failErr = null;
      let lateDestroyed = 0;
      const mountedOpen = ui.mount(() => ui.React.createElement(PdfPageView, {
        loadBytes: async () => new Uint8Array([1]),
        openRenderer: () => openDef.promise,
        page: 1,
        totalPages: 5,
        ioTimeoutMs: 1200,
        onFail: err => { failErr = err; },
      }));
      try {
        await mountedOpen.flush(6);
        await clock.advanceBy(1100);
        assert.equal(failErr, null, 'does not timeout early');
        await clock.advanceBy(200);
        await mountedOpen.flush(6);
        assert.equal(failErr?.code, 'io-timeout', 'hung openRenderer times out with code io-timeout');

        // Late resolution after timeout MUST destroy the opened renderer (C33).
        openDef.resolve({ numPages: 5, destroy() { lateDestroyed += 1; } });
        await clock.flushMicrotasks();
        assert.equal(lateDestroyed, 1, 'late-resolving openRenderer is destroyed cleanly');
      } finally {
        mountedOpen.unmount();
      }

      // 2. Unmounting while openRenderer is in flight clears timer and destroys late-resolving renderer.
      const unmountDef = deferred();
      let unmountDestroyed = 0;
      let unmountFail = 0;
      const mountedCancel = ui.mount(() => ui.React.createElement(PdfPageView, {
        loadBytes: async () => new Uint8Array([1]),
        openRenderer: () => unmountDef.promise,
        page: 1,
        totalPages: 5,
        ioTimeoutMs: 1200,
        onFail: () => { unmountFail += 1; },
      }));
      await mountedCancel.flush(6);
      mountedCancel.unmount();
      assert.equal(clock.size, 0, 'unmounting clears openRenderer timeout timer');
      unmountDef.resolve({ numPages: 5, destroy() { unmountDestroyed += 1; } });
      await clock.flushMicrotasks();
      assert.equal(unmountDestroyed, 1, 'late-resolving openRenderer after unmount is destroyed');
      assert.equal(unmountFail, 0);

      // 3. pageSize hangs past ioTimeoutMs -> calls onFail(ioTimeoutError).
      let sizeErr = null;
      const mountedSize = ui.mount(() => ui.React.createElement(PdfPageView, {
        loadBytes: async () => new Uint8Array([1]),
        openRenderer: async () => makeRenderer({ numPages: 5, pageSize: () => new Promise(() => {}), render: () => new Promise(() => {}) }),
        page: 1,
        totalPages: 5,
        ioTimeoutMs: 900,
        onFail: err => { sizeErr = err; },
      }));
      try {
        await mountedSize.flush(10);
        await clock.advanceBy(950);
        await mountedSize.flush(6);
        assert.equal(sizeErr?.code, 'io-timeout', 'hung pageSize times out with code io-timeout');
      } finally {
        mountedSize.unmount();
      }
    });
  } finally {
    clock.restore();
  }
});

test('non-paged PDF preserves existing fallback to native browser iframe viewer on failure', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadPdfUi();
    const { PdfOriginal, setUiLanguage } = ui.exports;
    setUiLanguage('zh');

    const mounted = ui.mount(() => ui.React.createElement(PdfOriginal, {
      fileUrl: 'blob:http://localhost/small.pdf',
      title: 'Small.pdf',
      page: 3,
      total: 10,
      settings: { zoom: 1, native: false, slow: false, keepSinglePage: false },
      onPage: () => {},
      onSettings: () => {},
      loadPagePeek: async () => { throw new Error('chunk error'); },
    }));
    try {
      await mounted.flush(10);
      const frame = mounted.find(n => n.type === 'iframe');
      assert.ok(frame, 'non-paged PDF falls back to native browser iframe');
      assert.equal(frame.props.src, 'blob:http://localhost/small.pdf#page=3');
      const notice = findInlineMessage(mounted);
      assert.ok(notice);
      assert.equal(notice.props.role, 'status', 'non-paged fallback keeps info tone');
      assert.match(mounted.text(notice), /已换成浏览器的查看器/);
      assert.equal(findButtonByText(mounted, '重试'), null);
    } finally {
      mounted.unmount();
    }
  });
});

test('PdfPageView page turn during pending pageSize or signal-ignoring render never deadlocks inFlight', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadPdfUi();
    const { PdfPageView } = ui.exports;

    // 1. pageSize(1) still pending when turning to page 2 -> page 2 renders cleanly without deadlock.
    const size1 = deferred();
    const renderedSize = [];
    let page = 1;
    const renderSizeEl = () => ui.React.createElement(PdfPageView, {
      loadBytes: async () => new Uint8Array([1]),
      openRenderer: async () => makeRenderer({
        pageSize: p => (p === 1 ? size1.promise : Promise.resolve({ width: 600, height: 800 })),
        render: async p => { renderedSize.push(p); return { width: 600, height: 800, close() {} }; },
      }),
      page,
      totalPages: 10,
      coalesceMs: 0,
      ioTimeoutMs: 5000,
    });
    const m1 = ui.mount(renderSizeEl);
    try {
      await m1.flush(8);
      page = 2;
      m1.rerender(renderSizeEl());
      await m1.flush(12);
      assert.deepEqual(renderedSize, [2], 'cancelling pending pageSize settles job1 so page 2 renders');
    } finally {
      m1.unmount();
    }

    // 2. render(1) ignores abort signal when turning to page 2 -> page 2 renders and late bitmap 1 closes.
    const render1 = deferred();
    const renderedAbort = [];
    let lateClosed = 0;
    let p2 = 1;
    const renderAbortEl = () => ui.React.createElement(PdfPageView, {
      loadBytes: async () => new Uint8Array([1]),
      openRenderer: async () => makeRenderer({
        render: p => (p === 1 ? render1.promise : Promise.resolve({ width: 600, height: 800, close() {} }).then(b => { renderedAbort.push(p); return b; })),
      }),
      page: p2,
      totalPages: 10,
      coalesceMs: 0,
      ioTimeoutMs: 5000,
    });
    const m2 = ui.mount(renderAbortEl);
    try {
      await m2.flush(8);
      p2 = 2;
      m2.rerender(renderAbortEl());
      await m2.flush(12);
      assert.deepEqual(renderedAbort, [2], 'abort listener unblocks renderWithinBudget when rawRender ignores signal');
      render1.resolve({ width: 600, height: 800, close() { lateClosed += 1; } });
      await m2.flush(4);
      assert.equal(lateClosed, 1, 'late bitmap from cancelled turn 1 is closed');
    } finally {
      m2.unmount();
    }
  });
});

test('PdfOriginal recovers on fileUrl switch after chunk failure, page turn away from page-too-big, and isolates stale host refusal from io-timeout', async () => {
  const clock = createFakeTimers();
  try {
    await withBrowserGlobals(async () => {
      const ui = await loadPdfUi();
      const { PdfOriginal, PdfPageView, pagedFileUrl, setUiLanguage } = ui.exports;
      setUiLanguage('zh');

      // 1. Switch fileUrl after chunk import failure -> re-runs loadPagePeek instead of spinning forever.
      const urlA = pagedFileUrl(async () => ({ status: 'ok' }), { documentId: 'doc-switch-a', revision: 'r1', totalPages: 5, bytes: 80 * 1024 * 1024 });
      const urlB = pagedFileUrl(async () => ({ status: 'ok' }), { documentId: 'doc-switch-b', revision: 'r1', totalPages: 5, bytes: 80 * 1024 * 1024 });
      let chunkCalls = 0;
      const renderedB = [];
      let activeUrl = urlA;
      const settings = { zoom: 1, native: false, slow: false, keepSinglePage: false };
      const renderSwitch = () => ui.React.createElement(PdfOriginal, {
        fileUrl: activeUrl, title: 'Switch.pdf', page: 1, total: 5, settings, onPage: () => {}, onSettings: () => {},
        loadPagePeek: async () => { chunkCalls += 1; if (chunkCalls === 1) throw new Error('chunk fail'); return { PdfPageView }; },
        openRenderer: async () => makeRenderer({ numPages: 5, render: async p => { renderedB.push(p); return { width: 600, height: 800, close() {} }; } }),
      });
      const mSwitch = ui.mount(renderSwitch);
      try {
        await mSwitch.flush(8);
        assert.equal(chunkCalls, 1);
        assert.ok(findInlineMessage(mSwitch));
        activeUrl = urlB;
        mSwitch.rerender(renderSwitch());
        await mSwitch.flush(12);
        assert.equal(chunkCalls, 2, 'switching fileUrl re-triggers loadPagePeek');
        assert.equal(hasSpinner(mSwitch), false);
        assert.deepEqual(renderedB, [1]);
      } finally {
        mSwitch.unmount();
      }

      // 2. Per-page page-too-big on page 2 omits Retry, then turning to page 3 recovers.
      const urlBig = pagedFileUrl(async () => ({ status: 'unavailable', reason: 'page-too-big' }), {
        documentId: 'doc-page-too-big', revision: 'r1', totalPages: 5, bytes: 80 * 1024 * 1024,
      });
      let activePage = 2;
      const renderedBig = [];
      const renderBig = () => ui.React.createElement(PdfOriginal, {
        fileUrl: urlBig, title: 'BigPage.pdf', page: activePage, total: 5, settings, onPage: () => {}, onSettings: () => {},
        loadPagePeek: async () => ({ PdfPageView }),
        openRenderer: async source => {
          if (activePage === 2) await source.fetchRange(0, 65536);
          return makeRenderer({ numPages: 5, render: async p => { renderedBig.push(p); return { width: 600, height: 800, close() {} }; } });
        },
      });
      const mBig = ui.mount(renderBig);
      try {
        await mBig.flush(10);
        assert.match(mBig.text(findInlineMessage(mBig)), /太大/);
        assert.equal(findButtonByText(mBig, '重试'), null, 'page-too-big omits Retry on page 2');
        activePage = 3;
        mBig.rerender(renderBig());
        await mBig.flush(12);
        assert.equal(findInlineMessage(mBig), null, 'turning to page 3 clears page-too-big error');
        assert.deepEqual(renderedBig, [3], 'page 3 renders cleanly');
      } finally {
        mBig.unmount();
      }

      // 3. Stale host failure recorded before io-timeout must NOT mask timeout copy.
      const urlStale = pagedFileUrl(async () => ({ status: 'unavailable', reason: 'missing' }), {
        documentId: 'doc-stale-timeout', revision: 'r1', totalPages: 5, bytes: 80 * 1024 * 1024,
      });
      const mStale = ui.mount(() => ui.React.createElement(PdfOriginal, {
        fileUrl: urlStale, title: 'Stale.pdf', page: 1, total: 5, settings, onPage: () => {}, onSettings: () => {},
        ioTimeoutMs: 400,
        loadPagePeek: async () => ({ PdfPageView }),
        openRenderer: async source => { source.recordFailure('missing'); return new Promise(() => {}); },
      }));
      try {
        await mStale.flush(6);
        await clock.advanceBy(500);
        await mStale.flush(8);
        const staleText = mStale.text(findInlineMessage(mStale));
        assert.match(staleText, /超时/, 'io-timeout shows timeout copy even if a stale host refusal existed');
        assert.doesNotMatch(staleText, /被移走或改动/);
      } finally {
        mStale.unmount();
      }
    });
  } finally {
    clock.restore();
  }
});
