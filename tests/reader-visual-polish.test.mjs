import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseTree, walkTree } from '../scripts/qa/css-tools.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const require = createRequire(import.meta.url);
const h = React.createElement;
const noop = () => {};

async function loadUi(contents) {
  const compiled = await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react'],
    loader: { '.css': 'text' },
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
  return mod.exports;
}

const uiLib = await loadUi(`
  export { OriginalNotice } from './ui/document-preview/OriginalFile.jsx';
  export { default as PdfOriginal } from './ui/document-preview/reader/PdfOriginal.jsx';
`);

const interactiveUi = await loadInteractiveUi(`
  export { default as DocumentViewer } from './ui/document-preview/DocumentViewer.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { ToastContext } from './ui/components/Feedback.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

function readRules(relPath) {
  const source = readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const rules = [];
  walkTree(parseTree(source), (node, ancestors) => {
    if (node.kind === 'rule') rules.push({ node, ancestors });
  });
  return rules;
}

const decl = (rule, prop) => rule?.node.decls.findLast((d) => d.prop === prop)?.value ?? '';
const findRule = (rules, prelude, ancestorPrelude) => rules.find(({ node, ancestors }) => node.prelude === prelude
  && (!ancestorPrelude || ancestors.some((a) => a.prelude === ancestorPrelude)));

test('OriginalNotice renders flat without boxed inner card and uses secondary sync button', () => {
  const infoHtml = renderToStaticMarkup(h(uiLib.OriginalNotice, {
    document: { format: 'pdf', original: { mode: null, status: 'none' } },
    onAction: noop,
  }));
  assert.match(infoHtml, /class="[^"]*\bsh-inline\b[^"]*\bsh-inline--info\b/);
  assert.doesNotMatch(infoHtml, /\bsh-inline--boxed\b/);
  assert.match(infoHtml, /\bsh-inline__close\b/);

  const changedHtml = renderToStaticMarkup(h(uiLib.OriginalNotice, {
    document: {
      format: 'pdf',
      revision: 'r1',
      original: { mode: 'reference', status: 'changed', reason: 'changed', path: 'D:\\docs\\lecture.pdf' },
    },
    onAction: noop,
  }));
  assert.match(changedHtml, /class="[^"]*\bsh-inline\b[^"]*\bsh-inline--warning\b/);
  assert.doesNotMatch(changedHtml, /\bsh-inline--boxed\b/);
  const syncButton = changedHtml.match(/<button[^>]*>[^<]*同步最新文件内容[^<]*<\/button>/)?.[0] || '';
  assert.ok(syncButton, 'sync button is rendered for changed referenced original');
  assert.match(syncButton, /\bsh-btn--secondary\b/);
  assert.doesNotMatch(syncButton, /\bsh-btn--primary\b/);
});

test('PdfOriginal renders the browser viewer toggle as a quiet sm button instead of a link', () => {
  const singlePageHtml = renderToStaticMarkup(h(uiLib.PdfOriginal, {
    fileUrl: 'blob:test-pdf',
    title: 'Lecture',
    page: 1,
    total: 5,
    onPage: noop,
    settings: { zoom: 1, native: false },
    onSettings: noop,
  }));
  const toBrowserBtn = singlePageHtml.match(/<button[^>]*>[^<]*用浏览器的查看器[^<]*<\/button>/)?.[0] || '';
  assert.ok(toBrowserBtn, 'browser viewer button is rendered');
  assert.match(toBrowserBtn, /\bsh-btn--quiet\b/);
  assert.match(toBrowserBtn, /\bsh-btn--sm\b/);
  assert.doesNotMatch(toBrowserBtn, /\bsh-btn--link\b/);

  const nativeHtml = renderToStaticMarkup(h(uiLib.PdfOriginal, {
    fileUrl: 'blob:test-pdf',
    title: 'Lecture',
    page: 1,
    total: 5,
    onPage: noop,
    settings: { zoom: 1, native: true },
    onSettings: noop,
  }));
  const backBtn = nativeHtml.match(/<button[^>]*>[^<]*回到单页视图[^<]*<\/button>/)?.[0] || '';
  assert.ok(backBtn, 'single-page toggle button is rendered');
  assert.match(backBtn, /\bsh-btn--quiet\b/);
  assert.doesNotMatch(backBtn, /\bsh-btn--link\b/);
});

test('DocumentViewer aligns toolbar controls to sm height, stamps view-switch item class, and hides progress in original mode', async () => {
  const { React: R, mount, exports: { DocumentViewer, StudyServicesContext, ToastContext, setUiLanguage } } = interactiveUi;
  setUiLanguage('zh');
  await withBrowserGlobals(async () => {
    const prevCreate = URL.createObjectURL;
    const prevRevoke = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:reader-polish-pdf';
    URL.revokeObjectURL = () => {};
    try {
      const pdfBytes = Buffer.from('%PDF-1.4\n').toString('base64');
      const doc = {
        documentId: 'doc-polish',
        id: 'doc-polish',
        revision: 'r1',
        format: 'pdf',
        title: 'Linear Algebra',
        filename: 'Linear Algebra.pdf',
        originalAvailable: true,
        original: { mode: 'copy', status: 'ok', bytes: 1024, format: 'pdf' },
        sources: [{ id: 's1', text: 'Chapter 1\n\nVectors.', document: { page: 1, totalPages: 3 } }],
      };
      const call = async (action) => {
        if (action === 'materials.document.get') return doc;
        if (action === 'materials.document.bytes') return { dataBase64: pdfBytes, mime: 'application/pdf' };
        if (action === 'materials.links.list') return { links: [] };
        if (action === 'materials.annotation.list') return { items: [], stale: [] };
        if (action === 'runtime.capabilities') return [];
        if (action === 'snapshot') return { decks: [], settings: {} };
        return {};
      };
      const studyServices = { call, act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };
      const toast = { show() {}, error() {}, dismiss() {} };
      const viewer = mount(() => R.createElement(
        ToastContext.Provider,
        { value: toast },
        R.createElement(
          StudyServicesContext.Provider,
          { value: studyServices },
          R.createElement(DocumentViewer, {
            source: { id: 's1', title: 'Linear Algebra', text: 'Chapter 1\n\nVectors.', document: { format: 'pdf', page: 1, totalPages: 3 } },
            call,
            data: { sources: [], decks: [], settings: {} },
            host: {},
          }),
        ),
      ));
      try {
        // Loading placeholder for 目录 uses size="sm"
        const reservedOutline = viewer.find((node) => node.type === 'button' && node.props?.['aria-label'] === '目录' && node.props?.['data-reserved'] === '');
        assert.ok(reservedOutline, 'loading placeholder for 目录 is rendered');
        assert.match(reservedOutline.props.className, /\bsh-btn--sm\b/);

        await viewer.flush(10);

        const outlineBtn = viewer.find((node) => node.type === 'button' && node.props?.['aria-label'] === '目录');
        assert.ok(outlineBtn, 'live 目录 button is rendered');
        assert.match(outlineBtn.props.className, /\bsh-btn--sm\b/);

        const switchItems = viewer.findAll((node) => node.type === 'button' && typeof node.props?.className === 'string' && node.props.className.includes('sh-seg__item'));
        assert.equal(switchItems.length, 2, 'view switch renders two segment buttons');
        for (const item of switchItems) {
          assert.match(item.props.className, /\breader-view-switch__item\b/);
        }

        assert.ok(viewer.find((node) => node.props?.className === 'reader-progress'), 'progress track is rendered in read mode');

        const originalTab = switchItems.find((node) => viewer.text(node).includes('原始 PDF'));
        assert.ok(originalTab, '原始 PDF switch button exists');
        await viewer.act(() => click(originalTab));
        await viewer.flush(6);

        assert.equal(viewer.find((node) => node.props?.className === 'reader-progress'), null, 'progress track is omitted in original PDF mode');
      } finally {
        viewer.unmount();
      }
    } finally {
      URL.createObjectURL = prevCreate;
      URL.revokeObjectURL = prevRevoke;
    }
  });
});

test('reader CSS polish rules align section heads, calm unread placeholders, demote pdf bar, size controls, and space menu hints', () => {
  const readerRules = readRules('ui/document-preview/reader/reader.css');
  const headFlex = findRule(readerRules, ':is(.reader-section--page, .reader-section--skipped) > .reader-section__head');
  assert.equal(decl(headFlex, 'display'), 'flex');
  assert.equal(decl(headFlex, 'align-items'), 'center');
  assert.equal(decl(headFlex, 'gap'), 'var(--space-2) var(--space-3)');
  const headLabel = findRule(readerRules, ':is(.reader-section--page, .reader-section--skipped) > .reader-section__head > .reader-section__label');
  assert.equal(decl(headLabel, 'margin-bottom'), '0');

  const unread = findRule(readerRules, '.reader-unread');
  assert.equal(decl(unread, 'border'), '1px solid var(--line-soft)');
  assert.equal(decl(unread, 'border-radius'), 'var(--radius-sm)');
  assert.equal(decl(unread, 'background'), 'var(--bg-sunken)');
  assert.equal(decl(findRule(readerRules, '.reader-unread__icon'), 'color'), 'var(--text-muted)');
  assert.equal(decl(findRule(readerRules, '.reader-unread__text'), 'color'), 'var(--text-dim)');
  assert.equal(decl(findRule(readerRules, '.reader-unread__warn'), 'color'), 'var(--warn-ink)');

  const pdfBar = findRule(readerRules, '.reader-pdf-bar');
  assert.equal(decl(pdfBar, 'border-bottom'), '1px solid var(--line-soft)');
  assert.equal(decl(pdfBar, 'background'), 'var(--bg-surface)');

  const peekRules = readRules('ui/document-preview/peek/peek.css');
  assert.equal(decl(findRule(peekRules, '.reader-section__head .reader-peek'), 'margin-left'), '0');

  const slimRules = readRules('ui/document-preview/reader/reader-slim.css');
  assert.equal(
    decl(findRule(slimRules, '.reader-view-switch__item'), 'min-height'),
    'calc(var(--control-h-sm, 32px) - var(--space-1) - 2 * var(--hairline))',
  );
  const narrowMoreBtn = findRule(slimRules, '.reader-more__button', '@container reader (max-width: 520px)');
  assert.equal(decl(narrowMoreBtn, 'width'), 'var(--control-h-sm, 32px)');
  assert.equal(decl(narrowMoreBtn, 'padding-inline'), '0');

  const originalFileRules = readRules('ui/document-preview/original-file.css');
  assert.equal(decl(findRule(originalFileRules, '.original-status[data-tone="info"] > svg'), 'color'), 'var(--info)');

  const overlayRules = readRules('ui/components/overlays.css');
  assert.equal(decl(findRule(overlayRules, '.sh-menu__hint'), 'padding-inline-start'), 'var(--space-3)');
  const wrappedHint = findRule(overlayRules, '.sh-menu__item.is-hint-wrap .sh-menu__hint');
  assert.equal(decl(wrappedHint, 'color'), 'var(--text-faint)');
});
