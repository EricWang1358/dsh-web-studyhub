import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const h = React.createElement;
const noop = () => {};

const staticUi = await loadUi(`
  export { Hint } from './ui/components/Hint.jsx';
  export { default as LiveCorrectionLine } from './ui/LiveCorrectionLine.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const renderHtml = (el) => renderToStaticMarkup(el);

test('Hint sets role="alert" only for error tone while preserving caller overrides', () => {
  const errHtml = renderHtml(h(staticUi.Hint, { tone: 'error', id: 'err-hint' }, '导出失败'));
  assert.match(errHtml, /data-tone="error"/);
  assert.match(errHtml, /role="alert"/);

  for (const tone of [undefined, 'neutral', 'info', 'success', 'warning', 'accent', 'unknown-tone']) {
    const html = renderHtml(h(staticUi.Hint, tone ? { tone } : {}, '提示文字'));
    assert.doesNotMatch(html, /\brole=/, `non-error Hint(${String(tone)}) must not set role`);
  }

  const overrideHtml = renderHtml(h(staticUi.Hint, { tone: 'error', role: 'status' }, '降级提示'));
  assert.match(overrideHtml, /data-tone="error"/);
  assert.match(overrideHtml, /role="status"/);
  assert.doesNotMatch(overrideHtml, /role="alert"/);
});

test('LiveCorrectionLine uses role="alert" for error and keeps role="status" for paused notice', () => {
  staticUi.setUiLanguage('zh');
  const errHtml = renderHtml(h(staticUi.LiveCorrectionLine, {
    correction: { running: false, paused: null, covered: 2, pending: 1, skipped: 0, error: '模型请求超时' },
    total: 3,
    polished: 1,
    active: true,
    busy: false,
    lock: false,
    onRetry: noop,
    onSettings: noop,
  }));
  assert.match(errHtml, /<span[^>]*class="live-correction-error"[^>]*role="alert"[^>]*>模型请求超时<\/span>/);
  assert.doesNotMatch(errHtml, /role="status"/);

  const pausedHtml = renderHtml(h(staticUi.LiveCorrectionLine, {
    correction: { running: false, paused: 'transient', covered: 2, pending: 1, skipped: 0, error: '' },
    total: 3,
    polished: 1,
    active: false,
    busy: false,
    lock: false,
    onRetry: noop,
    onSettings: noop,
  }));
  assert.match(pausedHtml, /<span[^>]*class="live-correction-error"[^>]*role="status"[^>]*>/);
  assert.doesNotMatch(pausedHtml, /role="alert"/);

  const bothHtml = renderHtml(h(staticUi.LiveCorrectionLine, {
    correction: { running: false, paused: 'format', covered: 1, pending: 1, skipped: 1, error: '格式校验失败' },
    total: 2,
    polished: 0,
    active: false,
    busy: false,
    lock: false,
    onRetry: noop,
    onSettings: noop,
  }));
  assert.match(bothHtml, /<span[^>]*class="live-correction-error"[^>]*role="alert"[^>]*>格式校验失败<\/span>/);
  assert.doesNotMatch(bothHtml, /role="status"/);
});

test('BookCheatSheet, BookExport, LocalImagePicker, and DeskPlayStrip emit role="alert" on error states', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { setUiLanguage } from './ui/i18n.js';
      export { default as BookCheatSheet } from './ui/book/BookCheatSheet.jsx';
      export { default as BookExport } from './ui/book/BookExport.jsx';
      export { default as LocalImagePicker } from './ui/LocalImagePicker.jsx';
      export { default as DeskPlayStrip } from './ui/desk-play/DeskPlayStrip.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
    `);
    ui.exports.setUiLanguage('zh');
    const hI = ui.React.createElement;
    const baseServices = {
      call: async () => ({}),
      act: async () => undefined,
      busy: false,
      notify: noop,
      askInChat: noop,
      host: {},
      openSettings: noop,
      navigate: noop,
      openModal: noop,
    };

    // 1. BookCheatSheet error state renders Hint(tone="error") with role="alert"
    const brokenBook = {
      status: 'ok',
      title: 'Test Book',
      get nodes() {
        throw new Error('速查表数据异常');
      },
    };
    const cheatView = ui.mount(() => hI(ui.exports.StudyServicesContext.Provider, { value: baseServices },
      hI(ui.exports.BookCheatSheet, { book: brokenBook, onGo: noop })));
    try {
      await cheatView.flush(4);
      const cheatHint = cheatView.find((n) => n.props?.['data-tone'] === 'error' && String(n.props?.className || '').includes('sh-hint'));
      assert.ok(cheatHint, 'BookCheatSheet renders error Hint');
      assert.equal(cheatHint.props.role, 'alert');
      assert.match(ui.textOf(cheatHint), /速查表数据异常/);
    } finally {
      cheatView.unmount();
    }

    // 2. BookExport error state renders Hint(tone="error") with role="alert"
    const failingExportServices = {
      ...baseServices,
      call: async (action) => {
        if (action === 'course.book.export') throw new Error('导出服务不可用');
        return {};
      },
    };
    const exportErrView = ui.mount(() => hI(ui.exports.StudyServicesContext.Provider, { value: failingExportServices },
      hI(ui.exports.BookExport, { course: 'SA', onClose: noop })));
    try {
      await exportErrView.flush(4);
      const exportHint = exportErrView.find((n) => n.props?.['data-tone'] === 'error' && String(n.props?.className || '').includes('sh-hint'));
      assert.ok(exportHint, 'BookExport renders error Hint on export rejection');
      assert.equal(exportHint.props.role, 'alert');
      assert.match(ui.textOf(exportHint), /导出服务不可用/);
    } finally {
      exportErrView.unmount();
    }

    // BookExport ready estimate stays role="status", not role="alert"
    const okExportServices = {
      ...baseServices,
      call: async (action) => {
        if (action === 'course.book.export') {
          return {
            status: 'ok',
            filename: 'sa.md',
            text: '# SA',
            questions: 2,
            estimate: { pages: 8, book: 8, withAnswers: 10, rows: 30, columns: 28 },
          };
        }
        return {};
      },
    };
    const exportOkView = ui.mount(() => hI(ui.exports.StudyServicesContext.Provider, { value: okExportServices },
      hI(ui.exports.BookExport, { course: 'SA', onClose: noop })));
    try {
      await exportOkView.flush(4);
      const estimateBox = exportOkView.find((n) => String(n.props?.className || '').includes('book-export__estimate'));
      assert.ok(estimateBox);
      assert.equal(estimateBox.props.role, 'status');
      assert.equal(exportOkView.find((n) => String(n.props?.className || '').includes('sh-hint') && n.props?.role === 'alert'), null);
    } finally {
      exportOkView.unmount();
    }

    // 3. LocalImagePicker error state renders InlineMessage(tone="error") with role="alert" & sh-inline--error
    const pickerView = ui.mount(() => hI(ui.exports.LocalImagePicker, { onInsert: noop }));
    try {
      const fileInput = pickerView.find((n) => n.type === 'input' && n.props?.type === 'file');
      assert.ok(fileInput);
      await pickerView.act(async () => {
        await fileInput.props.onChange({
          target: {
            files: [{ name: 'bad.svg', type: 'image/svg+xml', size: 12, arrayBuffer: async () => new ArrayBuffer(12) }],
            value: 'C:\\fakepath\\bad.svg',
          },
        });
      });
      await pickerView.flush(4);
      const alertNode = pickerView.find((n) => String(n.props?.className || '').includes('sh-inline'));
      assert.ok(alertNode, 'LocalImagePicker renders InlineMessage on invalid image');
      assert.match(alertNode.props.className, /\bsh-inline--error\b/);
      assert.equal(alertNode.props.role, 'alert');
      assert.match(ui.textOf(alertNode), /PNG/);
    } finally {
      pickerView.unmount();
    }

    // 4. DeskPlayStrip renders role="alert" on drawError (both rejection and empty deck) and polite slip when valid
    const deck = { id: 'd1', title: '计组', count: 1, available: 1 };
    const stripData = { root: '/lib-a11y', revision: 1, decks: [deck], attempts: [] };

    const rejectServices = {
      ...baseServices,
      call: async (action) => {
        if (action === 'deck.get') throw new Error('network down');
        return {};
      },
    };
    const stripErrView = ui.mount(() => hI(ui.exports.StudyServicesContext.Provider, { value: rejectServices },
      hI(ui.exports.DeskPlayStrip, { data: stripData, onPracticeDeck: noop })));
    try {
      const drawBtn = stripErrView.find((n) => n.type === 'button' && ui.textOf(n).includes('抽一签'));
      await stripErrView.act(() => click(drawBtn));
      await stripErrView.flush(4);
      const errEl = stripErrView.find((n) => String(n.props?.className || '').includes('desk-play__error'));
      assert.ok(errEl, 'DeskPlayStrip renders .desk-play__error when deck.get rejects');
      assert.equal(errEl.props.role, 'alert');
      assert.match(ui.textOf(errEl), /没能读取这张卡/);
    } finally {
      stripErrView.unmount();
    }

    const emptyServices = {
      ...baseServices,
      call: async (action) => (action === 'deck.get' ? { ...deck, cards: [] } : {}),
    };
    const stripEmptyView = ui.mount(() => hI(ui.exports.StudyServicesContext.Provider, { value: emptyServices },
      hI(ui.exports.DeskPlayStrip, { data: stripData, onPracticeDeck: noop })));
    try {
      const drawBtn = stripEmptyView.find((n) => n.type === 'button' && ui.textOf(n).includes('抽一签'));
      await stripEmptyView.act(() => click(drawBtn));
      await stripEmptyView.flush(4);
      const errEl = stripEmptyView.find((n) => String(n.props?.className || '').includes('desk-play__error'));
      assert.ok(errEl, 'DeskPlayStrip renders .desk-play__error when no drawable cards');
      assert.equal(errEl.props.role, 'alert');
      assert.match(ui.textOf(errEl), /没有可抽的卡/);
    } finally {
      stripEmptyView.unmount();
    }

    const okDeckServices = {
      ...baseServices,
      call: async (action) => (action === 'deck.get'
        ? { ...deck, cards: [{ id: 'c1', kind: 'flashcard', prompt: '什么是流水线？', answer: '重叠执行' }] }
        : {}),
    };
    const stripOkView = ui.mount(() => hI(ui.exports.StudyServicesContext.Provider, { value: okDeckServices },
      hI(ui.exports.DeskPlayStrip, { data: stripData, onPracticeDeck: noop })));
    try {
      const drawBtn = stripOkView.find((n) => n.type === 'button' && ui.textOf(n).includes('抽一签'));
      await stripOkView.act(() => click(drawBtn));
      await stripOkView.flush(4);
      const slipEl = stripOkView.find((n) => String(n.props?.className || '').includes('desk-play-slip'));
      assert.ok(slipEl, 'DeskPlayStrip renders slip when card is drawn');
      assert.equal(slipEl.props['aria-live'], 'polite');
      assert.equal(stripOkView.find((n) => n.props?.role === 'alert'), null);
    } finally {
      stripOkView.unmount();
    }
  });
});
