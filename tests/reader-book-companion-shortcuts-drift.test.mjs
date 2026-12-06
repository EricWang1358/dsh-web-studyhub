import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { shortcutAction } from '../ui/review/session-logic.js';
import { buildLessonTemplateRuntimeJs } from '../lib/companion-template/template-runtime.js';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';
import { extractDtKeyStrings, extractKbdTokens, parseShortcutSectionRows } from './helpers/shortcut-docs.mjs';

const noop = () => {};
const HAN = /[\u3400-\u9FFF]/;

const uiMod = await loadUi(`
  export { default as ShortcutHelp } from './ui/ShortcutHelp.jsx';
  export { handleBookFindShortcut, isBookFindShortcut, selectedBookFindQuery } from './ui/book/BookPage.jsx';
  export { ENGLISH_SOURCES, mergeCatalogues, setUiLanguage, uiCatalogue } from './ui/i18n.js';
`);
Object.assign(uiMod.uiCatalogue(), uiMod.mergeCatalogues(uiMod.ENGLISH_SOURCES).catalogue);

let interactiveModPromise;
const loadReaderInteractiveMod = () => (interactiveModPromise ??= loadInteractiveUi(`
  export { default as useBilingual } from './ui/document-preview/translation/useBilingual.jsx';
  export { default as DocumentViewer } from './ui/document-preview/DocumentViewer.jsx';
  export { default as PagePeek, PdfPageView } from './ui/document-preview/peek/PagePeek.jsx';
  export { default as StudyImage } from './ui/StudyImage.jsx';
`));

const classesOf = (node) => String(node?.props?.className || '').split(/\s+/).filter(Boolean);
const renderHelp = (page, lang) => {
  uiMod.setUiLanguage(lang);
  return renderToStaticMarkup(React.createElement(uiMod.ShortcutHelp, { page, onClose: noop }));
};

test('Review Book Ctrl+F and Cmd+F live find handler aligns with ShortcutHelp, docs/coach, and docs/review-book', async () => {
  let opens = 0;
  let prevented = 0;
  const makeEvent = (overrides = {}) => ({
    key: 'f',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault() { prevented += 1; },
    ...overrides,
  });

  assert.equal(uiMod.isBookFindShortcut({ ctrlKey: true, key: 'f' }), true);
  assert.equal(uiMod.isBookFindShortcut({ metaKey: true, key: 'F' }), true);
  assert.equal(uiMod.isBookFindShortcut({ ctrlKey: true, altKey: true, key: 'f' }), false);

  assert.equal(uiMod.handleBookFindShortcut(makeEvent({ ctrlKey: true }), { view: 'read', ready: true, inOverlay: false, onOpen: () => { opens += 1; } }), true);
  assert.equal(uiMod.handleBookFindShortcut(makeEvent({ metaKey: true, key: 'F' }), { view: 'read', ready: true, inOverlay: false, onOpen: () => { opens += 1; } }), true);
  assert.equal(opens, 2);
  assert.equal(prevented, 2);

  for (const [ev, opts] of [
    [makeEvent({ ctrlKey: true }), { view: 'edit', ready: true, inOverlay: false }],
    [makeEvent({ ctrlKey: true }), { view: 'read', ready: false, inOverlay: false }],
    [makeEvent({ ctrlKey: true }), { view: 'read', ready: true, inOverlay: true }],
    [makeEvent({ ctrlKey: true, defaultPrevented: true }), { view: 'read', ready: true, inOverlay: false }],
  ]) {
    assert.equal(uiMod.handleBookFindShortcut(ev, { ...opts, onOpen: () => { opens += 1; } }), false);
  }
  assert.equal(opens, 2, 'guarded cases must not trigger book find');

  await withBrowserGlobals(async () => {
    assert.equal(uiMod.selectedBookFindQuery(), 'theorem');
  }, { window: { getSelection: () => ({ toString: () => '  theorem  ' }) } });
  await withBrowserGlobals(async () => {
    assert.equal(uiMod.selectedBookFindQuery(), '');
  }, { window: { getSelection: () => ({ toString: () => 'line1\nline2' }) } });

  try {
    const zh = renderHelp('book', 'zh');
    assert.ok(extractKbdTokens(zh).includes('Ctrl+F') && extractKbdTokens(zh).includes('⌘F'), 'ShortcutHelp(book) zh lists Ctrl+F / ⌘F');
    assert.match(zh, /复习全书：在书里找/, 'ShortcutHelp(book) zh shows Review book find copy');
    assert.doesNotMatch(zh, /阅读资料时：在文中查找|<kbd>P<\/kbd>/, 'ShortcutHelp(book) omits reader-only shortcuts');

    const en = renderHelp('book', 'en');
    assert.doesNotMatch(en.replace(/<[^>]+>/g, ' '), HAN, 'ShortcutHelp(book) en has zero Han characters');
    assert.ok(extractKbdTokens(en).includes('Ctrl+F') && extractKbdTokens(en).includes('⌘F'), 'ShortcutHelp(book) en lists Ctrl+F / ⌘F');
    assert.match(en, /Review book: find in the book/, 'ShortcutHelp(book) en shows Review book find copy');
    assert.doesNotMatch(en, /Reading a material: find in text|<kbd>P<\/kbd>/, 'ShortcutHelp(book) en omits reader-only shortcuts');

    // Scope & uniqueness invariants across all pages: no duplicate row keys, no reader rows on exam
    for (const page of ['review', 'exam', 'book', 'sources', 'library']) {
      const html = renderHelp(page, 'zh');
      const dtKeys = extractDtKeyStrings(html);
      assert.equal(new Set(dtKeys).size, dtKeys.length, `ShortcutHelp(${page}) has zero duplicate row keys`);
      if (page !== 'book') {
        const tokens = extractKbdTokens(html);
        assert.equal(new Set(tokens).size, tokens.length, `ShortcutHelp(${page}) has zero duplicate <kbd> badges`);
      }
      if (page === 'exam') {
        const tokens = extractKbdTokens(html);
        for (const readerKey of ['P', '[', ']', 'Ctrl+F', '⌘F', 'Alt+←', 'Alt+T', 'Alt+Enter']) {
          assert.equal(tokens.includes(readerKey), false, `ShortcutHelp(exam) omits reader key ${readerKey}`);
        }
      }
    }
  } finally {
    uiMod.setUiLanguage('zh');
  }

  const [coachEn, coachZh, bookEn, bookZh] = await Promise.all([
    readFile(new URL('../docs/coach.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/coach.zh-CN.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/review-book.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/review-book.zh-CN.md', import.meta.url), 'utf8'),
  ]);

  const coachBookEn = parseShortcutSectionRows(coachEn, '### Review book', { stopAtSubheading: true }).flatMap((r) => r.tokens);
  const coachBookZh = parseShortcutSectionRows(coachZh, '### 复习全书', { stopAtSubheading: true }).flatMap((r) => r.tokens);
  assert.ok(coachBookEn.includes('Ctrl+F') && coachBookEn.includes('⌘F'), 'docs/coach.md Review book lists Ctrl+F / ⌘F');
  assert.ok(coachBookZh.includes('Ctrl+F') && coachBookZh.includes('⌘F'), 'docs/coach.zh-CN.md 复习全书 lists Ctrl+F / ⌘F');

  const contentsLineEn = bookEn.split(/\r?\n/).find((l) => l.startsWith('| Contents |')) || '';
  const contentsLineZh = bookZh.split(/\r?\n/).find((l) => l.startsWith('| 目录 |')) || '';
  assert.ok(contentsLineEn.includes('Ctrl+F') && contentsLineEn.includes('⌘F'), 'docs/review-book.md Contents mentions Ctrl+F / ⌘F');
  assert.ok(contentsLineZh.includes('Ctrl+F') && contentsLineZh.includes('⌘F'), 'docs/review-book.zh-CN.md 目录 mentions Ctrl+F / ⌘F');
});

test('Practice undo Cmd+Z live shortcutAction aligns with ShortcutHelp and docs/coach', async () => {
  const ctx = {
    inside: true,
    modalOpen: false,
    page: 'review',
    run: { id: 'r1', mode: 'path', undoable: true, card: { id: 'c1', kind: 'quiz', options: [] } },
    busy: false,
    shortcutHelp: false,
    endAsked: false,
    markingTerms: false,
  };
  const ev = (extra = {}) => ({
    key: 'z',
    code: 'KeyZ',
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    inEditable: false,
    onButton: false,
    ...extra,
  });

  assert.deepEqual(shortcutAction(ev({ metaKey: true }), ctx), { cancelAuto: true, preventDefault: true, action: { type: 'undo' } });
  assert.deepEqual(shortcutAction(ev({ ctrlKey: true }), ctx)?.action, { type: 'undo' });
  assert.deepEqual(shortcutAction(ev(), ctx)?.action, { type: 'undo' });
  assert.equal(shortcutAction(ev({ metaKey: true, altKey: true }), ctx), null);
  assert.equal(shortcutAction(ev({ metaKey: true, shiftKey: true }), ctx), null);
  assert.equal(shortcutAction(ev({ metaKey: true }), { ...ctx, run: { ...ctx.run, mode: 'exam' } }), null);

  try {
    assert.ok(extractKbdTokens(renderHelp('review', 'zh')).includes('⌘Z'), 'ShortcutHelp(review) zh includes ⌘Z');
    const en = renderHelp('review', 'en');
    assert.doesNotMatch(en.replace(/<[^>]+>/g, ' '), HAN, 'ShortcutHelp(review) en has zero Han characters');
    assert.ok(extractKbdTokens(en).includes('⌘Z'), 'ShortcutHelp(review) en includes ⌘Z');
  } finally {
    uiMod.setUiLanguage('zh');
  }

  const [coachEn, coachZh] = await Promise.all([
    readFile(new URL('../docs/coach.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/coach.zh-CN.md', import.meta.url), 'utf8'),
  ]);
  assert.ok(parseShortcutSectionRows(coachEn, '### Practice', { stopAtSubheading: true }).flatMap((r) => r.tokens).includes('⌘Z'));
  assert.ok(parseShortcutSectionRows(coachZh, '### 练习与复习', { stopAtSubheading: true }).flatMap((r) => r.tokens).includes('⌘Z'));
});

test('Document Reader Alt+T, Alt+Enter, Alt+Left, and Ctrl+F/Cmd+F live handlers align with ShortcutHelp and docs/coach', async () => {
  const viewerListeners = new Map();
  const translateCalls = [];
  const docStub = {
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        className: '',
        dataset: {},
        style: {},
        title: '',
        tabIndex: 0,
        type: '',
        firstChild: null,
        isConnected: true,
        setAttribute() {},
        append(child) { this.firstChild = child; },
        after() {},
        remove() {},
      };
    },
    createTreeWalker(root) {
      let emitted = false;
      return {
        nextNode() {
          if (emitted) return null;
          emitted = true;
          return { nodeType: 3, data: root._text };
        },
      };
    },
  };
  const viewerNode = {
    addEventListener(type, fn) { (viewerListeners.get(type) || viewerListeners.set(type, new Set()).get(type)).add(fn); },
    removeEventListener(type, fn) { viewerListeners.get(type)?.delete(fn); },
  };
  const paragraphNode = {
    _text: 'Quantum mechanics describes nature at atomic scales.',
    dataset: {},
    ownerDocument: docStub,
    closest: () => null,
    append() {},
    after() {},
    getBoundingClientRect: () => ({ top: 100, bottom: 140 }),
  };
  const bodyNode = {
    ownerDocument: docStub,
    closest: (sel) => (sel === '.study-document-viewer' ? viewerNode : null),
    querySelectorAll: (sel) => (sel.includes('.reader-p') ? [paragraphNode] : []),
    addEventListener() {},
    removeEventListener() {},
  };
  const scrollerNode = {
    clientWidth: 900,
    getBoundingClientRect: () => ({ top: 0, bottom: 600, width: 900, height: 600 }),
  };

  await withBrowserGlobals(async () => {
    const prevRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
    const mod = await loadReaderInteractiveMod();
    try {
      // 1. Live useBilingual Alt+T
      const bilingualCall = async (action, payload) => {
        if (action === 'materials.translation.list') {
          return { target: 'zh', targetSource: 'default', glossary: [], modelAvailable: true, items: [], stale: [] };
        }
        if (action === 'materials.translation.translate') {
          translateCalls.push(payload);
          return { results: [{ index: 0, key: payload.passages[0].key || 'k1', status: 'ok', text: '量子力学描述原子尺度。' }] };
        }
        return {};
      };
      const baseProps = {
        call: bilingualCall,
        document: { documentId: 'doc-1', revision: 'r1' },
        source: { id: 's1' },
        view: 'read',
        paged: false,
        narrow: false,
        body: { current: bodyNode },
        scroller: { current: scrollerNode },
        rendered: 1,
        outline: [],
        activeId: null,
        chapterLevel: null,
        enabled: true,
        batchEnabled: false,
      };
      const hook = mod.mountHook((props) => mod.exports.useBilingual(props), baseProps);
      try {
        await hook.flush(6);
        assert.equal(hook.current.supported, true, 'useBilingual becomes supported');
        let prevented = 0;
        for (const fn of viewerListeners.get('keydown') || []) {
          fn({ key: 't', altKey: true, ctrlKey: false, metaKey: false, preventDefault() { prevented += 1; } });
        }
        await hook.flush(4);
        assert.equal(prevented, 1, 'Alt+T calls preventDefault');
        assert.equal(translateCalls.length, 1, 'Alt+T triggers translation on visible paragraph');

        hook.rerender({ ...baseProps, view: 'original' });
        await hook.flush(3);
        for (const fn of viewerListeners.get('keydown') || []) {
          fn({ key: 't', altKey: true, ctrlKey: false, metaKey: false, preventDefault() { prevented += 1; } });
        }
        await hook.flush(3);
        assert.equal(translateCalls.length, 1, 'Alt+T stays inactive in original view');
      } finally {
        hook.unmount();
      }

      // 2. Live DocumentViewer Alt+Enter, Ctrl+F / Cmd+F, and Alt+←
      let rereadDone = 0;
      const sources = Array.from({ length: 25 }, (_, i) => ({
        id: `s${i + 1}`,
        title: 'Alpha Doc',
        format: 'pdf',
        document: { page: i + 1 },
        text: `Page ${i + 1} content.`,
      }));
      const dvCall = async (action) => {
        if (action === 'runtime.capabilities') return [];
        if (action === 'materials.document.get') {
          return {
            id: 'doc-1',
            revision: 'r1',
            format: 'pdf',
            original: { status: 'none' },
            sources: sources.map((s) => ({ id: s.id, document: s.document, text: s.text })),
          };
        }
        if (action === 'materials.links.list') return { links: [] };
        if (action === 'materials.annotation.list') return { items: [], stale: [] };
        if (action === 'materials.translation.list') return null;
        return {};
      };
      const mounted = mod.mount(() => mod.React.createElement(mod.exports.DocumentViewer, {
        source: sources[0],
        initialMode: 'text',
        call: dvCall,
        data: { decks: [], sources },
        reread: { position: 1, total: 1, onDone: () => { rereadDone += 1; } },
      }));
      try {
        await mounted.flush(8);
        const viewer = mounted.find((n) => classesOf(n).includes('study-document-viewer'));
        assert.ok(viewer, 'DocumentViewer mounts .study-document-viewer');

        let altEnterPrevented = false;
        viewer.props.onKeyDown(syntheticEvent({
          key: 'Enter',
          altKey: true,
          ctrlKey: false,
          metaKey: false,
          target: { closest: () => null },
          preventDefault() { altEnterPrevented = true; },
        }));
        assert.equal(altEnterPrevented, true);
        assert.equal(rereadDone, 1, 'Alt+Enter calls reread.onDone');

        assert.equal(mounted.find((n) => classesOf(n).includes('reader-find')), null, 'FindBar starts closed');
        await mounted.act(async () => {
          viewer.props.onKeyDown(syntheticEvent({ key: 'f', ctrlKey: true, metaKey: false, altKey: false, target: { closest: () => null } }));
        });
        await mounted.flush(3);
        assert.ok(mounted.find((n) => classesOf(n).includes('reader-find')), 'Ctrl+F opens FindBar');

        await mounted.act(async () => {
          mounted.find((n) => classesOf(n).includes('reader-find')).props.onKeyDown(syntheticEvent({ key: 'Escape' }));
        });
        await mounted.flush(3);
        assert.equal(mounted.find((n) => classesOf(n).includes('reader-find')), null, 'Escape closes FindBar');

        await mounted.act(async () => {
          mounted.find((n) => classesOf(n).includes('study-document-viewer')).props.onKeyDown(syntheticEvent({
            key: 'f',
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            target: { closest: () => null },
          }));
        });
        await mounted.flush(3);
        assert.ok(mounted.find((n) => classesOf(n).includes('reader-find')), 'Cmd+F opens FindBar');
        await mounted.act(async () => {
          mounted.find((n) => classesOf(n).includes('reader-find')).props.onKeyDown(syntheticEvent({ key: 'Escape' }));
        });
        await mounted.flush(3);

        const toggleOutlineBtn = mounted.find((n) => n.type === 'button' && classesOf(n).includes('reader-toolbar__icon-btn'));
        if (toggleOutlineBtn && !mounted.find((n) => classesOf(n).includes('reader-outline'))) {
          await mounted.act(async () => { toggleOutlineBtn.props.onClick(syntheticEvent()); });
          await mounted.flush(4);
        }
        const ch2Btn = mounted.findAll((n) => n.type === 'button' && classesOf(n).includes('reader-outline__link'))
          .find((btn) => mounted.text(btn).includes('21'));
        assert.ok(ch2Btn, 'Outline lists chapter 2');
        await mounted.act(async () => { ch2Btn.props.onClick(syntheticEvent()); });
        await mounted.flush(6);
        assert.match(mounted.text(), /Page 21 content\./);
        assert.ok(mounted.find((n) => classesOf(n).includes('reader-jump-back')), 'Chapter jump arms returnSpot');

        let altLeftPrevented = false;
        await mounted.act(async () => {
          mounted.find((n) => classesOf(n).includes('study-document-viewer')).props.onKeyDown(syntheticEvent({
            key: 'ArrowLeft',
            altKey: true,
            ctrlKey: false,
            metaKey: false,
            shiftKey: false,
            target: { closest: () => null },
            preventDefault() { altLeftPrevented = true; },
          }));
        });
        await mounted.flush(6);
        assert.equal(altLeftPrevented, true);
        assert.match(mounted.text(), /Page 1 content\./, 'Alt+← jumps back to chapter 1');
      } finally {
        mounted.unmount();
      }
    } finally {
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = prevRaf;
    }
  });

  try {
    for (const lang of ['zh', 'en']) {
      const html = renderHelp('sources', lang);
      if (lang === 'en') {
        assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), HAN, 'ShortcutHelp(sources) en has zero Han characters');
        assert.match(html, /mark “Re-read done”/, 'ShortcutHelp(sources) en aligns with Re-read done label');
      } else {
        assert.match(html, /标为「已重读」/, 'ShortcutHelp(sources) zh aligns with 已重读 label');
      }
      const tokens = extractKbdTokens(html);
      for (const expected of ['Ctrl+F', '⌘F', 'Alt+←', 'Alt+T', 'Alt+Enter']) {
        assert.ok(tokens.includes(expected), `ShortcutHelp(sources) ${lang} lists ${expected}`);
      }
    }
  } finally {
    uiMod.setUiLanguage('zh');
  }

  const [coachEn, coachZh] = await Promise.all([
    readFile(new URL('../docs/coach.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/coach.zh-CN.md', import.meta.url), 'utf8'),
  ]);
  const readerEnRows = parseShortcutSectionRows(coachEn, '### Reader and sources', { stopAtSubheading: true });
  const readerZhRows = parseShortcutSectionRows(coachZh, '### 阅读资料与资料列表', { stopAtSubheading: true });
  const readerEn = readerEnRows.flatMap((r) => r.tokens);
  const readerZh = readerZhRows.flatMap((r) => r.tokens);
  for (const required of ['Ctrl+F', '⌘F', 'Alt+←', 'Alt+T', 'Alt+Enter']) {
    assert.ok(readerEn.includes(required), `docs/coach.md Reader and sources lists ${required}`);
    assert.ok(readerZh.includes(required), `docs/coach.zh-CN.md 阅读资料与资料列表 lists ${required}`);
  }
  const altEnterEn = readerEnRows.find((r) => r.tokens.includes('Alt+Enter'));
  const altEnterZh = readerZhRows.find((r) => r.tokens.includes('Alt+Enter'));
  assert.doesNotMatch(altEnterEn.action, /\(text view\)/i, 'Alt+Enter in docs/coach.md is not restricted to text view');
  assert.doesNotMatch(altEnterZh.action, /（正文视图）/, 'Alt+Enter in docs/coach.zh-CN.md is not restricted to text view');
});

test('PagePeek, PdfPageView, and StudyImage live PageUp/PageDown, Arrow, and +/-/=/0 keys align with docs/coach', async () => {
  await withBrowserGlobals(async () => {
    const mod = await loadReaderInteractiveMod();
    const fakePdfRenderer = () => ({
      numPages: 3,
      pageSize: async () => ({ width: 200, height: 300 }),
      render: async () => ({ width: 20, height: 30, close() {} }),
      textLayer: async () => {},
      destroy() {},
    });

    // 1. PagePeek: PageDown/PageUp, ArrowRight/ArrowLeft at 100% zoom vs >100% zoom, +/-/=/0 zoom
    const peek = mod.mount(() => mod.React.createElement(mod.exports.PagePeek, {
      page: 1,
      totalPages: 3,
      status: { kind: 'ok' },
      loadBytes: async () => new Uint8Array([1, 2, 3]),
      openRenderer: async () => fakePdfRenderer(),
      onClose: noop,
    }));
    try {
      await peek.flush(8);
      const peekDialog = () => peek.find((n) => n.props?.role === 'dialog');
      for (const [key, pattern, label] of [
        ['PageDown', /2 \/ 3/, 'PageDown advances PagePeek page'],
        ['PageUp', /1 \/ 3/, 'PageUp retreats PagePeek page'],
        ['ArrowRight', /2 \/ 3/, 'ArrowRight advances PagePeek page at 100% zoom'],
        ['ArrowLeft', /1 \/ 3/, 'ArrowLeft retreats PagePeek page at 100% zoom'],
        ['+', /150%/, '+ zooms in PagePeek'],
        ['ArrowRight', /1 \/ 3/, 'ArrowRight does not turn PagePeek page when zoomed > 100%'],
        ['ArrowLeft', /1 \/ 3/, 'ArrowLeft does not turn PagePeek page when zoomed > 100%'],
        ['-', /100%/, '- zooms out PagePeek'],
        ['=', /150%/, '= zooms in PagePeek'],
        ['0', /100%/, '0 resets PagePeek zoom'],
      ]) {
        await peek.act(async () => {
          peekDialog().props.onKeyDown(syntheticEvent({ key, target: {} }));
        });
        await peek.flush(4);
        assert.match(peek.text(), pattern, label);
      }
    } finally {
      peek.unmount();
    }

    // 2. PdfPageView (Original PDF view): PageDown / PageUp step pages
    const seenPages = [];
    function PdfHost() {
      const [pdfPage, setPdfPage] = mod.React.useState(1);
      return mod.React.createElement(
        'div',
        { 'data-pdf-host-page': pdfPage },
        mod.React.createElement(mod.exports.PdfPageView, {
          page: pdfPage,
          totalPages: 3,
          coalesceMs: 0,
          loadBytes: async () => new Uint8Array([1, 2, 3]),
          openRenderer: async () => fakePdfRenderer(),
          onPage: (next) => {
            seenPages.push(next);
            setPdfPage(next);
          },
        }),
      );
    }
    const pdf = mod.mount(() => mod.React.createElement(PdfHost));
    try {
      await pdf.flush(8);
      const host = () => pdf.find((n) => n.props && 'data-pdf-host-page' in n.props);
      const region = () => pdf.find((n) => classesOf(n).includes('reader-pdf-view'));
      assert.equal(host().props['data-pdf-host-page'], 1, 'PdfPageView starts at page 1');
      await pdf.act(async () => { region().props.onKeyDown(syntheticEvent({ key: 'PageDown' })); });
      await pdf.flush(4);
      assert.equal(host().props['data-pdf-host-page'], 2, 'PdfPageView PageDown advances to page 2');
      await pdf.act(async () => { region().props.onKeyDown(syntheticEvent({ key: 'PageUp' })); });
      await pdf.flush(4);
      assert.equal(host().props['data-pdf-host-page'], 1, 'PdfPageView PageUp retreats to page 1');
      assert.deepEqual(seenPages, [2, 1], 'PdfPageView invokes onPage for PageDown and PageUp');
    } finally {
      pdf.unmount();
    }

    // 3. StudyImage lightbox: +/-/=/0 zoom
    const img = mod.mount(() => mod.React.createElement(mod.exports.StudyImage, {
      src: 'https://example.com/figure.png',
      alt: 'Figure',
      interactive: true,
    }));
    try {
      await img.act(async () => {
        img.find((n) => classesOf(n).includes('md-image-open')).props.onClick(syntheticEvent({ currentTarget: { focus() {} } }));
      });
      await img.flush(3);
      assert.match(img.text(), /100%/);
      const keyWrap = () => img.find((n) => n.type === 'span' && typeof n.props?.onKeyDown === 'function');
      for (const [key, pattern, label] of [
        ['+', /125%/, '+ zooms in StudyImage'],
        ['-', /100%/, '- zooms out StudyImage'],
        ['=', /125%/, '= zooms in StudyImage'],
        ['0', /100%/, '0 resets StudyImage zoom'],
      ]) {
        await img.act(async () => { keyWrap().props.onKeyDown(syntheticEvent({ key, altKey: false })); });
        await img.flush(2);
        assert.match(img.text(), pattern, label);
      }
    } finally {
      img.unmount();
    }
  }, {
    document: { querySelector: (sel) => (sel === '.study-app' ? {} : null) },
  });

  const [coachEn, coachZh] = await Promise.all([
    readFile(new URL('../docs/coach.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/coach.zh-CN.md', import.meta.url), 'utf8'),
  ]);
  const readerEn = parseShortcutSectionRows(coachEn, '### Reader and sources', { stopAtSubheading: true }).flatMap((r) => r.tokens);
  const readerZh = parseShortcutSectionRows(coachZh, '### 阅读资料与资料列表', { stopAtSubheading: true }).flatMap((r) => r.tokens);
  for (const required of ['PageUp', 'PageDown', '+', '=', '-', '0']) {
    assert.ok(readerEn.includes(required), `docs/coach.md Reader and sources lists ${required}`);
    assert.ok(readerZh.includes(required), `docs/coach.zh-CN.md 阅读资料与资料列表 lists ${required}`);
  }
});

function bootCompanionStage(lang) {
  const docListeners = new Map(), byId = new Map();
  let activeElement = null;
  class StubEl {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.attrs = new Map();
      this.classes = new Set();
      this.children = [];
      this.style = {};
      this.dataset = {};
      this.textContent = '';
      this.hidden = false;
      this.classList = {
        add: (...ns) => ns.filter(Boolean).forEach((n) => this.classes.add(n)),
        remove: (...ns) => ns.forEach((n) => this.classes.delete(n)),
        toggle: (n, f) => (f === undefined ? (this.classes.has(n) ? this.classes.delete(n) : this.classes.add(n)) : (f ? this.classes.add(n) : this.classes.delete(n))),
        contains: (n) => this.classes.has(n),
      };
    }
    get className() { return [...this.classes].join(' '); }
    set className(v) { this.classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
      if (name === 'id') byId.set(String(value), this);
      if (name === 'hidden') this.hidden = true;
    }
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
    addEventListener() {}
    removeEventListener() {}
    append(...kids) { for (const k of kids) if (k) this.children.push(...(k._isFrag ? k.children : [k])); }
    prepend(...kids) { for (const k of [...kids].reverse()) if (k) this.children.unshift(k); }
    replaceChildren(...kids) { this.children = []; this.append(...kids); }
    remove() {}
    contains() { return false; }
    querySelectorAll(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : null;
      const out = [];
      const walk = (n) => {
        for (const ch of n.children || []) if (ch instanceof StubEl) {
          if (cls && ch.classList.contains(cls)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest() { return null; }
    focus() { activeElement = this; }
    scrollIntoView() {}
  }
  const mk = (tag, id, cls = '') => { const el = new StubEl(tag); if (cls) el.className = cls; if (id) el.setAttribute('id', id); return el; };
  const body = mk('body'), htmlEl = mk('html'), topTools = mk('div', null, 'top__tools');
  const count = mk('span', 'count', 'num'), notes = mk('button', 'notes', 'tool'), notesList = mk('ul', 'notes-list', 'notes__list');
  notesList.hidden = true;
  topTools.append(count, notes, notesList, mk('button', 'theme', 'tool'));
  body.append(mk('div', 'title'), mk('nav', 'beats'), topTools, mk('main', 'stage', 'stage'), mk('footer', null, 'voice'), mk('p', 'line'), mk('p', 'key'), mk('button', 'prev'), mk('button', 'next'));
  htmlEl.append(body);
  mk('script', 'lesson-data').textContent = JSON.stringify({
    id: `kbd-parity-${lang}`,
    title: lang === 'en' ? 'Shortcut Parity' : '快捷键一致',
    language: lang,
    beats: [{ id: 'b1', label: lang === 'en' ? 'Start' : '引入' }],
    slides: [1, 2, 3].map((n) => ({ title: `S${n}`, beat: 'b1', blocks: [{ t: 'text', md: `Body ${n}` }] })),
  });
  mk('script', 'sh-companion-boot').textContent = JSON.stringify({ channelToken: `tok-kbd-${lang}`, theme: 'light' });
  const doc = {
    body,
    documentElement: htmlEl,
    get activeElement() { return activeElement; },
    set activeElement(el) { activeElement = el; },
    getElementById: (id) => byId.get(id) ?? null,
    querySelector: (sel) => (sel === '.top__tools' ? topTools : body.querySelector(sel)),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    createElement: (tag) => new StubEl(tag),
    createElementNS: (_ns, tag) => new StubEl(tag),
    createDocumentFragment: () => ({ _isFrag: true, children: [], append(...k) { this.children.push(...k); } }),
    createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener: (type, fn) => { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); },
    removeEventListener() {},
  };
  new vm.Script(buildLessonTemplateRuntimeJs(lang)).runInContext(vm.createContext({
    window: { innerWidth: 1024, innerHeight: 768, parent: { postMessage() {} }, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }), getSelection: () => ({ toString: () => '', rangeCount: 0 }) },
    document: doc,
    location: { hash: '' },
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => { fn(); return 0; },
    setTimeout: () => 0,
    clearTimeout() {},
  }));
  const dispatchKey = (key) => {
    const ev = { type: 'keydown', target: body, key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const fn of docListeners.get('keydown') || []) fn(ev);
    return ev;
  };
  return { byId, dispatchKey };
}

test('Interactive Companion live PageUp/PageDown navigation matches #kbd-pop and docs/companions', async () => {
  for (const lang of ['en', 'zh']) {
    const { byId, dispatchKey } = bootCompanionStage(lang);
    const count = byId.get('count');
    const kbdPop = byId.get('kbd-pop');
    assert.equal(count.textContent, '1 / 3');

    dispatchKey('PageDown');
    assert.equal(count.textContent, '2 / 3', `${lang}: PageDown advances slide`);
    dispatchKey('PageUp');
    assert.equal(count.textContent, '1 / 3', `${lang}: PageUp retreats slide`);

    const kbdKeys = kbdPop.querySelectorAll('.kbd__keys').map((el) => el.textContent);
    const kbdDescs = kbdPop.querySelectorAll('.kbd__desc').map((el) => el.textContent);
    if (lang === 'en') {
      for (const text of [...kbdKeys, ...kbdDescs]) assert.doesNotMatch(text, HAN, 'en #kbd-pop has zero Han characters');
    }
    assert.ok(kbdKeys.includes('Space / → / PageDown'), `${lang}: #kbd-pop lists Space / → / PageDown`);
    assert.ok(kbdKeys.includes('← / PageUp'), `${lang}: #kbd-pop lists ← / PageUp`);
    for (const key of ['g', 'Shift + ←/→', 'Esc', '?']) {
      assert.ok(kbdKeys.includes(key), `${lang}: #kbd-pop lists ${key}`);
    }
  }

  const [compEn, compZh] = await Promise.all([
    readFile(new URL('../docs/companions.md', import.meta.url), 'utf8'),
    readFile(new URL('../docs/companions.zh-CN.md', import.meta.url), 'utf8'),
  ]);
  for (const [label, docText] of [['docs/companions.md', compEn], ['docs/companions.zh-CN.md', compZh]]) {
    for (const token of ['Space / → / PageDown', '← / PageUp', '`g`', 'Shift + ←/→', '`Esc`', '`?`']) {
      assert.ok(docText.includes(token), `${label} documents companion shortcut ${token}`);
    }
  }
});
