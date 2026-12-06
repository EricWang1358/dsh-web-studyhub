/* Regression tests for Issue #2347: DocumentViewer weak-network open path
   (non-critical links.list isolation, document.bytes timeout degradation + retry,
   stale-response / ObjectURL race safety, downloadOriginalBytes guard, and
   fast base64 byte decoding without per-byte callback overhead). */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeBase64Bytes,
  decodeBase64ViaAtob,
  downloadOriginalBytes,
  loadReaderDocument,
} from '../ui/document-preview/document-load.js';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const han = /[\u3400-\u9fff]/;

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

async function trackUnhandledRejections(fn) {
  const rejections = [];
  const onRejection = (reason) => rejections.push(reason);
  process.on('unhandledRejection', onRejection);
  try {
    await fn(rejections);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(rejections.length, 0, `unexpected unhandledRejection(s): ${rejections.map((r) => String(r?.message || r)).join('; ')}`);
  } finally {
    process.off('unhandledRejection', onRejection);
  }
}

const stubDepsPlugin = {
  name: 'stub-reader-heavy-deps',
  setup(builder) {
    builder.onResolve({ filter: /^dompurify$/ }, () => ({ path: 'dompurify-stub', namespace: 'dompurify-stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'dompurify-stub' }, () => ({ contents: 'export default { sanitize: (s) => s };', loader: 'js' }));
    builder.onResolve({ filter: /^pdfjs-dist\// }, (args) => ({ path: args.path, namespace: 'stub-pdfjs' }));
    builder.onLoad({ filter: /.*/, namespace: 'stub-pdfjs' }, () => ({
      contents: 'export const GlobalWorkerOptions = {}; export const getDocument = () => ({}); export const WorkerMessageHandler = {}; export class TextLayer {}',
      loader: 'js',
    }));
  },
};

const interactiveViewer = await loadInteractiveUi(`
  export { default as DocumentViewer } from './ui/document-preview/DocumentViewer.jsx';
  export { issueOf } from './ui/document-preview/original-file.js';
  export { ToastContext } from './ui/components/Feedback.jsx';
  export { setUiLanguage, uiMessage } from './ui/i18n.js';
`, { plugins: [stubDepsPlugin] });

test('decodeBase64Bytes and decodeBase64ViaAtob round-trip full 0..255 byte sweep and multi-KB binary buffer', () => {
  const expected = new Uint8Array(256 + 16384);
  for (let i = 0; i < 256; i += 1) expected[i] = i;
  for (let i = 256; i < expected.length; i += 1) expected[i] = (i * 73 + 19) & 0xff;
  const b64 = Buffer.from(expected).toString('base64');

  const ref = new Uint8Array(Buffer.from(b64, 'base64'));
  const prevUint8From = Uint8Array.from;
  let uint8FromCalls = 0;
  Uint8Array.from = (...args) => { uint8FromCalls += 1; return prevUint8From(...args); };
  try {
    assert.deepEqual(decodeBase64ViaAtob(b64), ref);
    assert.equal(uint8FromCalls, 0, 'decodeBase64ViaAtob must not invoke per-byte Uint8Array.from');
  } finally {
    Uint8Array.from = prevUint8From;
  }
  assert.deepEqual(decodeBase64Bytes(b64), ref);
  assert.deepEqual(decodeBase64Bytes(''), new Uint8Array(0));

  for (const invalid of [null, undefined, 123, {}]) {
    assert.throws(() => decodeBase64Bytes(invalid), TypeError);
    assert.throws(() => decodeBase64ViaAtob(invalid), TypeError);
  }

  // Exercise native Uint8Array.fromBase64 branch when present.
  const prevFromBase64 = Uint8Array.fromBase64;
  let nativeCalls = 0;
  Uint8Array.fromBase64 = (input) => {
    nativeCalls += 1;
    return new Uint8Array(Buffer.from(input, 'base64'));
  };
  try {
    const out = decodeBase64Bytes(b64);
    assert.equal(nativeCalls, 1);
    assert.deepEqual(out, expected);
  } finally {
    if (prevFromBase64 === undefined) delete Uint8Array.fromBase64;
    else Uint8Array.fromBase64 = prevFromBase64;
  }
});

test('non-critical materials.links.list rejection never clobbers loaded document or triggers unhandledRejection', async () => {
  await trackUnhandledRejections(async () => {
    const fullMd = '# Full Lecture\n\nComplete markdown body from original bytes.';
    const doc = {
      id: 'doc-1',
      documentId: 'doc-1',
      revision: 'r1',
      format: 'md',
      originalAvailable: true,
      sources: [{ id: 's1', text: 'short snippet' }],
    };
    const call = async (action) => {
      if (action === 'materials.document.get') return doc;
      if (action === 'materials.document.bytes') {
        return { mime: 'text/markdown', dataBase64: Buffer.from(fullMd, 'utf8').toString('base64') };
      }
      if (action === 'materials.links.list') throw new TypeError('Failed to fetch');
      return {};
    };

    const result = await loadReaderDocument({ call, source: { id: 's1', text: '' } });
    assert.equal(result.cancelled, false);
    assert.equal(result.document, doc);
    assert.equal(result.content, fullMd);
    assert.deepEqual(result.links, []);
    assert.equal(result.error, '');
    assert.equal(result.retryable, false);
  });
});

test('materials.document.bytes TimeoutError degrades to value.sources stored text with localized error and 0 unhandled rejections', async () => {
  await trackUnhandledRejections(async () => {
    const doc = {
      id: 'doc-2',
      documentId: 'doc-2',
      revision: 'r2',
      format: 'pdf',
      originalAvailable: true,
      sources: [
        { id: 'p1', text: 'Stored page 1 text from value.sources.' },
        { id: 'p2', text: 'Stored page 2 text from value.sources.' },
      ],
    };
    const call = async (action) => {
      if (action === 'materials.document.get') return doc;
      if (action === 'materials.links.list') throw new TypeError('Failed to fetch');
      if (action === 'materials.document.bytes') {
        throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      }
      return {};
    };

    // Pass source.text === '' to verify fallback reads value.sources, not source.text.
    const result = await loadReaderDocument({ call, source: { id: 'p2', text: '' } });
    assert.equal(result.cancelled, false);
    assert.equal(result.document, doc);
    assert.equal(result.content, 'Stored page 2 text from value.sources.');
    assert.equal(result.fileUrl, '');
    assert.deepEqual(result.links, []);
    assert.equal(result.error, '请求超时，请检查网络后重试。');
    assert.equal(result.retryable, true);
  });
});

test('materials.document.bytes missing dataBase64 without reason degrades cleanly, while reason preserves OriginalNotice state', async () => {
  const doc = {
    id: 'doc-3',
    documentId: 'doc-3',
    revision: 'r1',
    format: 'txt',
    originalAvailable: true,
    original: { mode: 'reference', path: '/tmp/book.txt', status: 'ok' },
    sources: [{ id: 's1', text: 'Stored text fallback.' }],
  };

  const malformed = await loadReaderDocument({
    call: async (action) => {
      if (action === 'materials.document.get') return doc;
      if (action === 'materials.links.list') return { links: [] };
      if (action === 'materials.document.bytes') return {};
      return {};
    },
    source: { id: 's1', text: '' },
  });
  assert.equal(malformed.document, doc);
  assert.equal(malformed.content, 'Stored text fallback.');
  assert.ok(malformed.error.length > 0);
  assert.equal(malformed.retryable, true);

  const missingWithReason = await loadReaderDocument({
    call: async (action) => {
      if (action === 'materials.document.get') return doc;
      if (action === 'materials.links.list') return { links: [] };
      if (action === 'materials.document.bytes') return { reason: 'missing', path: '/tmp/book.txt' };
      return {};
    },
    source: { id: 's1', text: '' },
  });
  assert.equal(missingWithReason.document.originalAvailable, false);
  assert.equal(missingWithReason.document.original.status, 'missing');
  assert.equal(missingWithReason.content, 'Stored text fallback.');
  assert.equal(missingWithReason.error, '');
  assert.equal(missingWithReason.retryable, false);

  const tooLarge = await loadReaderDocument({
    call: async (action) => {
      if (action === 'materials.document.get') return doc;
      if (action === 'materials.links.list') return { links: [] };
      if (action === 'materials.document.bytes') return { reason: 'too-large', path: '/tmp/book.txt' };
      return {};
    },
    source: { id: 's1', text: '' },
  });
  assert.equal(tooLarge.document.originalAvailable, false);
  assert.equal(tooLarge.document.original.status, 'ok');
  assert.equal(tooLarge.document.original.tooLargeForReader, true);
  assert.equal(interactiveViewer.exports.issueOf(tooLarge.document.original), null, 'too-large never raises a changed/missing OriginalNotice');
  assert.equal(tooLarge.content, 'Stored text fallback.');
  assert.equal(tooLarge.error, '');
  assert.equal(tooLarge.retryable, false);
});

test('rapid source switch / cancel prevents stale overwrite and revokes ObjectURL if cancelled mid-flight', async () => {
  await trackUnhandledRejections(async () => {
    const bytesGate = deferred();
    const linksGate = deferred();
    let cancelled = false;
    const created = [];
    const revoked = [];

    const doc = {
      id: 'doc-pdf',
      documentId: 'doc-pdf',
      revision: 'r1',
      format: 'pdf',
      originalAvailable: true,
      sources: [{ id: 'p1', text: 'Page 1' }],
    };
    const loadPromise = loadReaderDocument({
      call: async (action) => {
        if (action === 'materials.document.get') return doc;
        if (action === 'materials.document.bytes') return bytesGate.promise;
        if (action === 'materials.links.list') return linksGate.promise;
        return {};
      },
      source: { id: 'p1', text: '' },
      isCancelled: () => cancelled,
      createObjectUrl: () => {
        const url = `blob:pdf-${created.length + 1}`;
        created.push(url);
        return url;
      },
      revokeObjectUrl: (url) => revoked.push(url),
    });

    // Resolve bytes while still active -> ObjectURL created, then cancel before linksPromise finishes.
    await new Promise((resolve) => setImmediate(resolve));
    bytesGate.resolve({ mime: 'application/pdf', dataBase64: Buffer.from('%PDF-1.4').toString('base64') });
    await new Promise((resolve) => setImmediate(resolve));
    cancelled = true;
    linksGate.resolve({ links: [{ id: 'l1' }] });

    const result = await loadPromise;
    assert.equal(result.cancelled, true);
    assert.deepEqual(revoked, created, 'any ObjectURL created before late cancel is revoked');
  });
});

test('downloadOriginalBytes rejects missing dataBase64 without decoding "undefined" and formats transport errors', async () => {
  const { setUiLanguage, uiMessage } = interactiveViewer.exports;
  const doc = { id: 'doc-dl', documentId: 'doc-dl', revision: 'r1', format: 'docx' };
  await assert.rejects(
    () => downloadOriginalBytes({
      call: async () => ({ reason: 'missing' }),
      document: doc,
    }),
    (err) => err instanceof Error && err.reason === 'missing' && err.message === '这份资料没有原文件。',
  );

  // Verify zero Han characters in English mode for missing original copy.
  setUiLanguage('en');
  try {
    await assert.rejects(
      () => downloadOriginalBytes({ call: async () => ({ reason: 'missing' }), document: doc }),
      (err) => {
        const rendered = uiMessage(err.message);
        return !han.test(rendered) && rendered === 'This material has no original file.';
      },
    );
  } finally {
    setUiLanguage('zh');
  }

  await assert.rejects(
    () => downloadOriginalBytes({ call: async () => ({}), document: doc }),
    (err) => err instanceof Error && err.reason === undefined && err.message.length > 0,
  );

  await assert.rejects(
    () => downloadOriginalBytes({
      call: async () => { throw new TypeError('Failed to fetch'); },
      document: doc,
    }),
    (err) => err instanceof Error && err.message === '检查网络后重试。',
  );

  const payload = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
  const ok = await downloadOriginalBytes({
    call: async () => ({ mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', dataBase64: Buffer.from(payload).toString('base64') }),
    document: doc,
  });
  assert.deepEqual(ok.data, payload);
  assert.equal(ok.mime, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
});

test('mounted DocumentViewer recovers from document.get failure via Retry button and isolates links.list failure', async () => {
  const { React, mount, exports: { DocumentViewer, ToastContext, setUiLanguage } } = interactiveViewer;
  await trackUnhandledRejections(async () => {
    await withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const prevGetSelection = globalThis.window.getSelection;
      globalThis.window.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => '' });
      try {
        let getCalls = 0;
        let failGet = true;
        let failLinks = false;
        const doc = {
          id: 'doc-ui',
          documentId: 'doc-ui',
          revision: 'r1',
          format: 'md',
          originalAvailable: true,
          title: 'Weak Net Note',
          sources: [{ id: 's1', text: 'Fallback snippet' }],
        };
        const fullMd = '# Recovered Heading\n\nRecovered body content from original bytes.';
        const call = async (action) => {
          if (action === 'materials.document.get') {
            getCalls += 1;
            if (failGet) throw new TypeError('Failed to fetch');
            return doc;
          }
          if (action === 'materials.document.bytes') {
            return { mime: 'text/markdown', dataBase64: Buffer.from(fullMd, 'utf8').toString('base64') };
          }
          if (action === 'materials.links.list') {
            if (failLinks) throw new TypeError('Failed to fetch');
            return { links: [] };
          }
          if (action === 'materials.annotation.list') return { items: [], stale: [] };
          if (action === 'materials.marks.list') return { items: [], stale: [], limits: { queue: 40 } };
          if (action === 'runtime.capabilities') return [];
          return {};
        };

        const toast = { show() {}, error() {}, dismiss() {} };
        const mounted = mount(() => React.createElement(
          ToastContext.Provider,
          { value: toast },
          React.createElement(DocumentViewer, {
            source: { id: 's1', title: 'Weak Net Note', text: '' },
            call,
            data: { root: 'lib-1', decks: [], sources: doc.sources, model: { ready: true } },
          }),
        ));
        try {
          await mounted.flush(10);
          assert.equal(getCalls, 1);

          const errorBanner = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-inline--error'));
          assert.ok(errorBanner, 'renders localized error InlineMessage on initial open failure');
          assert.ok(textOf(errorBanner).includes('检查网络后重试。'), 'shows localized transport error instead of raw Failed to fetch');
          assert.ok(!textOf(errorBanner).includes('Failed to fetch'));

          const retryBtn = mounted.find((n) => n.type === 'button' && textOf(n).trim() === '重试', errorBanner);
          assert.ok(retryBtn, 'error InlineMessage offers Retry button');

          // Also test English localization on error + Retry button.
          setUiLanguage('en');
          await mounted.flush(4);
          const enError = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-inline--error'));
          assert.doesNotMatch(textOf(enError), han);
          assert.ok(textOf(enError).includes('Retry'));
          setUiLanguage('zh');

          // Retry with document.get + document.bytes succeeding while links.list fails!
          failGet = false;
          failLinks = true;
          await mounted.act(() => click(retryBtn));
          await mounted.flush(10);

          assert.equal(getCalls, 2, 'clicking Retry re-runs document load');
          assert.equal(mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-inline--error')), null, 'error clears after successful retry even when links.list fails');
          const bodyHtml = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('reader-html'));
          assert.ok(bodyHtml && String(bodyHtml.props.dangerouslySetInnerHTML?.__html || '').includes('Recovered body content from original bytes.'), 'full document content stays rendered despite links.list failure');
        } finally {
          mounted.unmount();
        }
      } finally {
        globalThis.window.getSelection = prevGetSelection;
        setUiLanguage('zh');
      }
    });
  });
});

test('mounted DocumentViewer ignores stale slow response after rapid source switch and revokes old ObjectURL', async () => {
  const { React, mount, exports: { DocumentViewer, ToastContext, setUiLanguage } } = interactiveViewer;
  await trackUnhandledRejections(async () => {
    await withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const prevCreate = URL.createObjectURL;
      const prevRevoke = URL.revokeObjectURL;
      const prevGetSelection = globalThis.window.getSelection;
      const created = [], revoked = [];
      URL.createObjectURL = () => { const u = `blob:pdf-${created.length + 1}`; created.push(u); return u; };
      URL.revokeObjectURL = (u) => { revoked.push(u); };
      globalThis.window.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => '' });
      try {
        const slowDocGate = deferred();
        const docB = { id: 'doc-b', documentId: 'doc-b', revision: 'rb', format: 'md', originalAvailable: false, sources: [{ id: 'sb', text: 'Source B fresh content' }] };
        const docA = { id: 'doc-a', documentId: 'doc-a', revision: 'ra', format: 'pdf', originalAvailable: true, sources: [{ id: 'sa', text: 'Stale PDF A' }] };
        const call = async (action, args) => {
          if (action === 'materials.document.get') return args.sourceId === 'sa' ? slowDocGate.promise : docB;
          if (action === 'materials.links.list') return { links: [] };
          if (action === 'materials.annotation.list') return { items: [], stale: [] };
          if (action === 'materials.marks.list') return { items: [], stale: [], limits: { queue: 40 } };
          if (action === 'runtime.capabilities') return [];
          return {};
        };
        const toast = { show() {}, error() {}, dismiss() {} };
        let currentSource = { id: 'sa', title: 'Doc A', text: '' };
        const mounted = mount(() => React.createElement(
          ToastContext.Provider,
          { value: toast },
          React.createElement(DocumentViewer, { source: currentSource, call, data: { root: 'lib-1', decks: [], sources: [], model: { ready: true } } }),
        ));
        try {
          await mounted.flush(4);
          currentSource = { id: 'sb', title: 'Doc B', text: '' };
          mounted.rerender();
          await mounted.flush(8);
          slowDocGate.resolve(docA);
          await mounted.flush(6);
          const bodyHtml = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('reader-html'));
          assert.ok(bodyHtml && String(bodyHtml.props.dangerouslySetInnerHTML?.__html || '').includes('Source B fresh content'), 'source B stays rendered after stale A resolves');
          assert.deepEqual(created, [], 'stale A never creates an ObjectURL after switch');
          assert.deepEqual(revoked, []);
        } finally {
          mounted.unmount();
        }
        } finally {
          URL.createObjectURL = prevCreate;
          URL.revokeObjectURL = prevRevoke;
          globalThis.window.getSelection = prevGetSelection;
        }
      });
    });
});

test('mounted DocumentViewer renders body promptly while links.list hangs and omits Retry on download failure', async () => {
  const { React, mount, exports: { DocumentViewer, ToastContext, setUiLanguage } } = interactiveViewer;
  await trackUnhandledRejections(async () => {
    await withBrowserGlobals(async () => {
      setUiLanguage('zh');
      const prevGetSelection = globalThis.window.getSelection;
      globalThis.window.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => '' });
      try {
        const linksGate = deferred();
        const doc = {
          id: 'doc-hol',
          documentId: 'doc-hol',
          revision: 'r1',
          format: 'docx',
          originalAvailable: true,
          title: 'Lecture Slides',
          sources: [{ id: 's1', text: 'Stored DOCX body text visible immediately.' }],
        };
        const call = async (action) => {
          if (action === 'materials.document.get') return doc;
          if (action === 'materials.links.list') return linksGate.promise;
          if (action === 'materials.document.bytes') return { reason: 'missing' };
          if (action === 'materials.annotation.list') return { items: [], stale: [] };
          if (action === 'materials.marks.list') return { items: [], stale: [], limits: { queue: 40 } };
          if (action === 'runtime.capabilities') return [];
          return {};
        };
        const toast = { show() {}, error() {}, dismiss() {} };
        const mounted = mount(() => React.createElement(
          ToastContext.Provider,
          { value: toast },
          React.createElement(DocumentViewer, { source: { id: 's1', title: 'Lecture Slides', text: '' }, call, data: { root: 'lib-1', decks: [], sources: doc.sources, model: { ready: true } } }),
        ));
        try {
          await mounted.flush(6);
          assert.equal(mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-loading')), null, 'body is ready without waiting for slow links.list');
          assert.ok(mounted.text(mounted.tree).includes('Stored DOCX body text visible immediately.'), 'body text renders while links.list is still pending');
          linksGate.resolve({ links: [] });
          await mounted.flush(4);

          const moreBtn = mounted.find((n) => n.type === 'button' && (n.props?.['aria-label'] === '更多' || textOf(n).includes('更多')));
          assert.ok(moreBtn, '更多 button renders');
          await mounted.act(() => click(moreBtn));
          const dlItem = mounted.find((n) => n.type === 'button' && textOf(n).includes('下载原文件'));
          assert.ok(dlItem, '下载原文件 menu item renders');
          await mounted.act(() => click(dlItem));
          await mounted.flush(4);

          const dlErr = mounted.find((n) => typeof n.props?.className === 'string' && n.props.className.includes('sh-inline--error'));
          assert.ok(dlErr && textOf(dlErr).includes('这份资料没有原文件。'), 'surfaces download failure message');
          assert.equal(mounted.find((n) => n.type === 'button' && textOf(n).trim() === '重试', dlErr), null, 'download failure must not show load Retry button');
        } finally {
          mounted.unmount();
        }
      } finally {
        globalThis.window.getSelection = prevGetSelection;
        setUiLanguage('zh');
      }
    });
  });
});
