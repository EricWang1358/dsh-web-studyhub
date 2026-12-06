import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { copyTextToClipboard } from '../ui/clipboard.js';
import { createCopyFeedback } from '../ui/use-copy-feedback.js';
import { click, loadInteractiveUi } from './helpers/react-harness.mjs';

function makeFakeDocument({ execResult = true, execThrows = false, onExec = null } = {}) {
  const state = {
    appended: [],
    removed: [],
    selected: 0,
    execCalls: 0,
    execResult,
    execThrows,
  };
  const doc = {
    head: { appendChild() {}, querySelector() { return null; } },
    body: {
      appendChild(el) { state.appended.push(el); return el; },
      removeChild(el) { state.removed.push(el); return el; },
    },
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    createElement(tag) {
      const node = {
        tagName: String(tag || '').toUpperCase(),
        value: '',
        style: {},
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        select() { state.selected += 1; },
        setSelectionRange() {},
        append() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        remove() { state.removed.push(this); },
        click() {},
      };
      return node;
    },
    execCommand(cmd) {
      state.execCalls += 1;
      if (onExec) return onExec(cmd, state);
      if (state.execThrows) throw new Error('execCommand blocked');
      return cmd === 'copy' ? state.execResult : false;
    },
    createTreeWalker() {
      return { nextNode() { return null; } };
    },
    createRange() {
      return { selectNodeContents() {} };
    },
    addEventListener() {},
    removeEventListener() {},
  };
  return { doc, state };
}

async function withEnv({ navigatorDescriptor = null, navigatorValue = undefined, docOptions = {} }, fn) {
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const prevNodeFilter = Object.getOwnPropertyDescriptor(globalThis, 'NodeFilter');
  const { doc, state } = makeFakeDocument(docOptions);
  const navDesc = navigatorDescriptor || {
    configurable: true,
    writable: true,
    value: navigatorValue,
  };
  Object.defineProperty(globalThis, 'navigator', navDesc);
  Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: doc });
  Object.defineProperty(globalThis, 'NodeFilter', { configurable: true, writable: true, value: { SHOW_TEXT: 4 } });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: {
      document: doc,
      getSelection: () => null,
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    },
  });
  try {
    return await fn(state, doc);
  } finally {
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
    else delete globalThis.navigator;
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    if (prevWin) Object.defineProperty(globalThis, 'window', prevWin);
    else delete globalThis.window;
    if (prevNodeFilter) Object.defineProperty(globalThis, 'NodeFilter', prevNodeFilter);
    else delete globalThis.NodeFilter;
  }
}

function throwingClipboardNavigator() {
  const nav = {};
  Object.defineProperty(nav, 'clipboard', {
    configurable: true,
    get() { throw new DOMException('Blocked in restricted WebView', 'SecurityError'); },
  });
  return nav;
}

const ui = await loadInteractiveUi(`
  export { copyTextToClipboard } from './ui/clipboard.js';
  export { deliverToChat } from './ui/hand-off/use-hand-off.js';
  export { createDesktopConfigActions } from './ui/desktop/DesktopModelSetup.jsx';
  export { useMoreActions } from './ui/book/more-actions.js';
  export { useBookHandlers } from './ui/book/use-book-actions.js';
  export { useReaderMarks } from './ui/document-preview/marks/useReaderMarks.jsx';
  export { TokenUsage } from './ui/TokenUsage.jsx';
  export { MarksSummaryDialog } from './ui/document-preview/MarksSummaryPanel.jsx';
  export { default as HandOffSheet } from './ui/hand-off/HandOffSheet.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { ToastContext } from './ui/components/index.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

const h = ui.React.createElement;
const {
  deliverToChat,
  createDesktopConfigActions,
  useMoreActions,
  useBookHandlers,
  useReaderMarks,
  TokenUsage,
  MarksSummaryDialog,
  HandOffSheet,
  StudyServicesContext,
  ToastContext,
  setUiLanguage,
} = ui.exports;

test('copyTextToClipboard handles throwing navigator.clipboard getter, missing/rejected API, both failing, empty payload, and injected { clipboard }', async () => {
  // (a) navigator.clipboard getter throws SecurityError -> falls back to execCommand('copy') and cleans up textarea
  await withEnv({ navigatorValue: throwingClipboardNavigator(), docOptions: { execResult: true } }, async (dom) => {
    const ok = await copyTextToClipboard('webview-secret-safe');
    assert.equal(ok, true, 'throwing navigator.clipboard getter falls back to execCommand');
    assert.equal(dom.execCalls, 1);
    assert.equal(dom.appended.length, 1);
    assert.equal(dom.appended[0].value, 'webview-secret-safe');
    assert.equal(dom.removed.length, 1, 'temporary textarea removed after fallback');
  });

  // (b) navigator.clipboard missing (non-HTTPS LAN) + execCommand('copy') succeeds
  await withEnv({ navigatorValue: {}, docOptions: { execResult: true } }, async (dom) => {
    const ok = await copyTextToClipboard('lan-http-copy');
    assert.equal(ok, true);
    assert.equal(dom.execCalls, 1);
    assert.equal(dom.appended[0].value, 'lan-http-copy');
    assert.equal(dom.removed.length, 1);
  });

  // (c) navigator.clipboard.writeText rejects NotAllowedError + execCommand('copy') succeeds
  await withEnv({
    navigatorValue: { clipboard: { writeText: async () => { throw new DOMException('NotAllowedError'); } } },
    docOptions: { execResult: true },
  }, async (dom) => {
    const ok = await copyTextToClipboard('rejected-api-copy');
    assert.equal(ok, true);
    assert.equal(dom.execCalls, 1);
    assert.equal(dom.appended[0].value, 'rejected-api-copy');
    assert.equal(dom.removed.length, 1);
  });

  // (d) both fail (execCommand false and execCommand throws) -> returns false and leaks 0 DOM nodes
  await withEnv({
    navigatorValue: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    docOptions: { execResult: false },
  }, async (dom) => {
    assert.equal(await copyTextToClipboard('cannot-copy'), false);
    assert.equal(dom.appended.length, 1);
    assert.equal(dom.removed.length, 1, 'textarea removed when execCommand returns false');

    dom.execThrows = true;
    assert.equal(await copyTextToClipboard('throws-copy'), false);
    assert.equal(dom.appended.length, 2);
    assert.equal(dom.removed.length, 2, 'textarea removed in finally when execCommand throws');
  });

  // (e) explicit { clipboard } option overrides navigator.clipboard and falls back when rejected/null
  await withEnv({
    navigatorValue: throwingClipboardNavigator(),
    docOptions: { execResult: true },
  }, async (dom) => {
    const written = [];
    const okCustom = await copyTextToClipboard('custom-double', {
      clipboard: { writeText: async (txt) => { written.push(txt); } },
    });
    assert.equal(okCustom, true, 'explicit { clipboard } succeeds without reading throwing navigator.clipboard');
    assert.deepEqual(written, ['custom-double']);
    assert.equal(dom.execCalls, 0);

    const okRejected = await copyTextToClipboard('custom-rejected-fallback', {
      clipboard: { writeText: async () => { throw new Error('denied'); } },
    });
    assert.equal(okRejected, true, 'rejected explicit { clipboard } falls back to execCommand');
    assert.equal(dom.execCalls, 1);
    assert.equal(dom.appended[0].value, 'custom-rejected-fallback');
    assert.equal(dom.removed.length, 1);

    dom.execResult = false;
    const failedNull = await copyTextToClipboard('null-double-fails', { clipboard: null });
    assert.equal(failedNull, false, 'explicit { clipboard: null } returns false when execCommand also fails');
    assert.equal(dom.removed.length, dom.appended.length);
  });

  // (f) empty payload returns false without invoking clipboard or execCommand
  await withEnv({
    navigatorValue: { clipboard: { writeText: async () => { throw new Error('should not be called'); } } },
    docOptions: { execResult: true },
  }, async (dom) => {
    assert.equal(await copyTextToClipboard(''), false);
    assert.equal(await copyTextToClipboard(null), false);
    assert.equal(dom.execCalls, 0);
  });
});

test('createCopyFeedback default writer uses copyTextToClipboard fallback and reports honest copied/failed statuses', async () => {
  const timers = [];
  const baseOpts = {
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
  };

  // Missing navigator.clipboard + execCommand succeeds -> copied
  await withEnv({ navigatorValue: {}, docOptions: { execResult: true } }, async (dom) => {
    const statuses = [];
    const fb = createCopyFeedback({ ...baseOpts, text: 'lan-snippet', onStatus: (s) => statuses.push(s) });
    assert.equal(await fb.copy(), true);
    assert.deepEqual(statuses, ['copied']);
    assert.equal(dom.appended[0].value, 'lan-snippet');
    assert.equal(dom.removed.length, 1);
  });

  // Rejected navigator.clipboard.writeText + execCommand succeeds -> copied
  await withEnv({
    navigatorValue: { clipboard: { writeText: async () => { throw new DOMException('NotAllowedError'); } } },
    docOptions: { execResult: true },
  }, async (dom) => {
    const statuses = [];
    const fb = createCopyFeedback({ ...baseOpts, text: 'webview-snippet', onStatus: (s) => statuses.push(s) });
    assert.equal(await fb.copy(), true);
    assert.deepEqual(statuses, ['copied']);
    assert.equal(dom.appended[0].value, 'webview-snippet');
    assert.equal(dom.removed.length, 1);
  });

  // Both fail -> failed (never copied)
  await withEnv({
    navigatorValue: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    docOptions: { execResult: false },
  }, async (dom) => {
    const statuses = [];
    const fb = createCopyFeedback({ ...baseOpts, text: 'impossible-copy', onStatus: (s) => statuses.push(s) });
    assert.equal(await fb.copy(), false);
    assert.deepEqual(statuses, ['failed']);
    assert.equal(dom.removed.length, dom.appended.length);
  });
});

test('deliverToChat and createDesktopConfigActions().openCli fall back via execCommand and surface refusal when both fail', async () => {
  setUiLanguage('zh');

  // deliverToChat: throwing navigator.clipboard getter + execCommand succeeds -> 'copied'
  await withEnv({ navigatorValue: throwingClipboardNavigator(), docOptions: { execResult: true } }, async (dom) => {
    const notices = [];
    const sheets = [];
    const result = await deliverToChat({
      host: { capabilities: { chat: false } },
      prompt: '帮我讲这道题',
      notify: (n) => notices.push(n),
      openSheet: (s) => sheets.push(s),
    });
    assert.equal(result, 'copied');
    assert.equal(sheets.length, 0);
    assert.equal(notices[0].receipt, 'copied');
    assert.match(dom.appended[0].value, /帮我讲这道题/);
    assert.equal(dom.removed.length, 1);
  });

  // deliverToChat: both fail -> 'shown' + openSheet({ mode: 'shown' })
  await withEnv({
    navigatorValue: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    docOptions: { execResult: false },
  }, async (dom) => {
    const sheets = [];
    const result = await deliverToChat({
      host: { capabilities: { chat: false } },
      prompt: '手动复制提示词',
      notify: () => {},
      openSheet: (s) => sheets.push(s),
    });
    assert.equal(result, 'shown');
    assert.equal(sheets.length, 1);
    assert.equal(sheets[0].mode, 'shown');
    assert.equal(dom.removed.length, dom.appended.length);
  });

  // DesktopModelSetup createDesktopConfigActions().openCli
  const makeActions = () => createDesktopConfigActions({
    call: async (action, args) => ({ ok: true, action, provider: args.provider }),
    refresh: () => {},
    setConfig: () => {},
    setError: () => {},
    setWorking: () => {},
    cliPaths: () => ({ libraryRoot: '/lib', studyCliPath: '/app/study-cli.mjs', studyNodePath: '/app/node' }),
  });

  await withEnv({ navigatorValue: throwingClipboardNavigator(), docOptions: { execResult: true } }, async (dom) => {
    const res = await makeActions().openCli('agy');
    assert.equal(res.copied, true, 'openCli copies opening note via execCommand fallback');
    assert.ok(res.opening.includes('study-cli.mjs'));
    assert.equal(dom.appended[0].value, res.opening);
    assert.equal(dom.removed.length, 1);
  });

  await withEnv({ navigatorValue: {}, docOptions: { execResult: false } }, async (dom) => {
    const res = await makeActions().openCli('agy');
    assert.equal(res.copied, false, 'openCli reports copied=false when both clipboard and execCommand fail');
    assert.equal(dom.removed.length, dom.appended.length);
  });
});

test('review book copy actions (more-actions & use-book-actions) use copyTextToClipboard fallback and report honest error', async () => {
  setUiLanguage('zh');

  let moreApi = null;
  let handlersApi = null;
  const notices = [];
  const step = { hid: 'h1', node: { hid: 'h1', title: '特征值', key: 'bk:h1', mine: '' } };
  const services = {
    call: async () => ({}),
    act: async () => true,
    notify: () => {},
    askInChat: () => {},
    host: {},
  };

  function Probe() {
    moreApi = useMoreActions({
      step,
      course: '线代',
      book: { status: 'ok', nodes: [] },
      notify: (msg) => notices.push(msg),
      aiFold: { folded: () => false, foldAll: () => {} },
      reading: { mode: 'step' },
      where: { switchReading: () => {} },
      openView: () => {},
      setDialog: () => {},
      setTodayOpen: () => {},
    });
    handlersApi = useBookHandlers({
      call: async () => ({}),
      act: async () => true,
      course: '线代',
      notify: (msg) => notices.push(msg),
      book: { status: 'ok', missing: [] },
      setBook: () => {},
      rows: [],
      reload: () => {},
      remember: () => {},
      ai: { openAsk: () => {}, start: () => {}, remove: () => {}, cancel: () => {}, retry: () => {}, dismiss: () => {}, restore: () => {}, forget: () => {} },
      foldAi: () => {},
    });
    return null;
  }

  await withEnv({ navigatorValue: {}, docOptions: { execResult: true } }, async (dom) => {
    const mounted = ui.mount(() => h(StudyServicesContext.Provider, { value: services }, h(Probe)));
    try {
      await mounted.flush(2);
      await moreApi.select('code');
      await handlersApi.aiAction(step.node, 'copy', { id: 'b1', body: 'AI 解释正文' });
      assert.deepEqual(notices, ['已复制', '已复制']);
      assert.equal(dom.execCalls, 2);
      assert.equal(dom.appended[1].value, 'AI 解释正文');
      assert.equal(dom.removed.length, 2);

      notices.length = 0;
      dom.execResult = false;
      await moreApi.select('code');
      await handlersApi.aiAction(step.node, 'copy', { id: 'b1', body: 'AI 解释正文' });
      assert.equal(notices.length, 2);
      assert.equal(notices[0].tone, 'error');
      assert.equal(notices[1].tone, 'error');
      assert.equal(dom.removed.length, dom.appended.length);
    } finally {
      mounted.unmount();
    }
  });
});

test('useReaderMarks copy and copy-cite fall back via execCommand and warn (never silent) when both fail', async () => {
  setUiLanguage('zh');

  let marksApi = null;
  const toasts = [];
  const toastApi = {
    show: (item) => toasts.push(item),
    success: (message) => toasts.push({ tone: 'success', message }),
    warning: (message) => toasts.push({ tone: 'warning', message }),
    error: (message) => toasts.push({ tone: 'error', message }),
  };

  // Minimal fake DOM container & selection so onContextMenu opens the real ContextMenu naturally.
  const quoteText = '拉格朗日中值定理';
  const textNode = { nodeType: 3, data: quoteText, textContent: quoteText };
  const ownerEl = {
    nodeType: 1,
    dataset: { studyPage: '12', studySource: 's1' },
    contains: (node) => node === textNode || node === ownerEl,
    closest: (sel) => (sel === '[data-study-page]' ? ownerEl : null),
  };
  textNode.parentElement = ownerEl;
  const fakeRange = {
    startContainer: textNode,
    endContainer: textNode,
    commonAncestorContainer: textNode,
    startOffset: 0,
    endOffset: quoteText.length,
    toString: () => quoteText,
    cloneRange: () => ({ ...fakeRange }),
    cloneContents: () => quoteText,
    getBoundingClientRect: () => ({ left: 10, bottom: 20 }),
    comparePoint: () => 0,
  };
  const fakeSelection = {
    rangeCount: 1,
    isCollapsed: false,
    getRangeAt: () => fakeRange,
    removeAllRanges() {},
    addRange() {},
  };

  function Probe({ bodyRef }) {
    marksApi = useReaderMarks({
      call: async () => ({ items: [], limits: { queue: 40 } }),
      document: { documentId: 'doc-1', revision: 'r1', title: '高数讲义', sources: [{ id: 's1', page: 12, text: quoteText }] },
      materialName: '高数讲义',
      body: bodyRef,
      rendered: 1,
      enabled: true,
      data: { settings: {} },
    });
    return null;
  }

  // Case 1: missing navigator.clipboard; live-selection execCommand returns false, offscreen textarea execCommand succeeds.
  await withEnv({
    navigatorValue: {},
    docOptions: {
      onExec: (cmd, state) => (cmd === 'copy' && state.appended.length > 0),
    },
  }, async (dom, doc) => {
    globalThis.window.getSelection = () => fakeSelection;
    const ownerDoc = {
      ...doc,
      createTreeWalker: () => {
        let yielded = false;
        return { nextNode: () => (yielded ? null : ((yielded = true), textNode)) };
      },
    };
    ownerEl.ownerDocument = ownerDoc;
    textNode.ownerDocument = ownerDoc;
    const container = {
      ownerDocument: ownerDoc,
      contains: (node) => node === textNode || node === ownerEl || node === container,
      querySelectorAll: () => [],
    };
    const bodyRef = { current: container };
    const mounted = ui.mount(() => h(
      ToastContext.Provider,
      { value: toastApi },
      h(StudyServicesContext.Provider, { value: { host: {} } }, h(Probe, { bodyRef })),
    ));
    try {
      await mounted.flush(3);
      await mounted.act(() => marksApi.onContextMenu({ shiftKey: false, defaultPrevented: false, clientX: 12, clientY: 24, preventDefault() {} }));
      await mounted.flush(2);
      assert.ok(marksApi.menu, 'right-click opens reader marks ContextMenu');

      // copy succeeds via offscreen textarea fallback (no warning toast)
      await mounted.act(() => marksApi.menu.props.onSelect('copy'));
      await mounted.flush(2);
      assert.equal(dom.appended.at(-1).value, quoteText);
      assert.equal(dom.removed.length, dom.appended.length);
      assert.equal(toasts.length, 0, 'successful copy emits no failure warning');

      // copy-cite succeeds via offscreen textarea fallback (shows success toast)
      await mounted.act(() => marksApi.menu.props.onSelect('copy-cite'));
      await mounted.flush(2);
      assert.match(dom.appended.at(-1).value, /拉格朗日中值定理/);
      assert.match(dom.appended.at(-1).value, /高数讲义/);
      assert.deepEqual(toasts.at(-1), { tone: 'success', message: '已带出处复制' });
      assert.equal(dom.removed.length, dom.appended.length);
    } finally {
      mounted.unmount();
    }
  });

  // Case 2: missing navigator.clipboard AND execCommand always returns false -> BOTH copy and copy-cite warn (never silent!)
  toasts.length = 0;
  await withEnv({ navigatorValue: {}, docOptions: { execResult: false } }, async (dom, doc) => {
    globalThis.window.getSelection = () => fakeSelection;
    const ownerDoc = {
      ...doc,
      createTreeWalker: () => {
        let yielded = false;
        return { nextNode: () => (yielded ? null : ((yielded = true), textNode)) };
      },
    };
    ownerEl.ownerDocument = ownerDoc;
    textNode.ownerDocument = ownerDoc;
    const container = {
      ownerDocument: ownerDoc,
      contains: (node) => node === textNode || node === ownerEl || node === container,
      querySelectorAll: () => [],
    };
    const bodyRef = { current: container };
    const mounted = ui.mount(() => h(
      ToastContext.Provider,
      { value: toastApi },
      h(StudyServicesContext.Provider, { value: { host: {} } }, h(Probe, { bodyRef })),
    ));
    try {
      await mounted.flush(3);
      await mounted.act(() => marksApi.onContextMenu({ shiftKey: false, defaultPrevented: false, clientX: 12, clientY: 24, preventDefault() {} }));
      await mounted.flush(2);
      assert.ok(marksApi.menu, 'right-click opens reader marks ContextMenu');

      await mounted.act(() => marksApi.menu.props.onSelect('copy'));
      await mounted.flush(2);
      assert.deepEqual(toasts.at(-1), { tone: 'warning', message: '没能复制，请用 Ctrl+C。' }, 'copy must warn instead of staying silent when clipboard is unavailable');

      toasts.length = 0;
      await mounted.act(() => marksApi.menu.props.onSelect('copy-cite'));
      await mounted.flush(2);
      assert.deepEqual(toasts.at(-1), { tone: 'warning', message: '没能复制，请用 Ctrl+C。' }, 'copy-cite warns when both clipboard and execCommand fail');
      assert.equal(dom.removed.length, dom.appended.length);
    } finally {
      mounted.unmount();
    }
  });
});

test('TokenUsage, MarksSummaryPanel, and HandOffSheet copy via copyTextToClipboard fallback and handle refusal honestly', async () => {
  setUiLanguage('zh');

  await withEnv({ navigatorValue: {}, docOptions: { execResult: true } }, async (dom) => {
    // 1) TokenUsage
    const tokenMounted = ui.mount(() => h(TokenUsage, { usage: { input: 120, output: 80, calls: 1 } }));
    try {
      await tokenMounted.flush(2);
      const btn = tokenMounted.find((n) => n.type === 'button' && /复制/.test(tokenMounted.text(n)));
      assert.ok(btn, 'TokenUsage renders copy button');
      await tokenMounted.act(() => click(btn));
      await tokenMounted.flush(2);
      assert.match(tokenMounted.text(), /已复制/);
      assert.equal(dom.removed.length, dom.appended.length);

      dom.execResult = false;
      await tokenMounted.act(() => click(tokenMounted.find((n) => n.type === 'button')));
      await tokenMounted.flush(2);
      assert.match(tokenMounted.text(), /没能复制，请手动选中文字/);
      assert.equal(dom.removed.length, dom.appended.length);
    } finally {
      tokenMounted.unmount();
    }

    // 2) MarksSummaryPanel
    dom.execResult = true;
    const toasts = [];
    const summary = {
      title: '操作系统',
      total: 1,
      sections: [{ heading: '第 1 页', entries: [{ id: 'e1', kind: 'mark', styleLabel: '荧光笔', quote: '互斥锁' }] }],
    };
    const panelMounted = ui.mount(() => h(
      ToastContext.Provider,
      { value: { show: (item) => toasts.push(item) } },
      h(MarksSummaryDialog, { open: true, summary, onClose: () => {} }),
    ));
    try {
      await panelMounted.flush(2);
      const copyBtn = panelMounted.find((n) => n.type === 'button' && /复制 Markdown/.test(panelMounted.text(n)));
      assert.ok(copyBtn, 'MarksSummaryPanel renders copy Markdown button');
      await panelMounted.act(() => click(copyBtn));
      await panelMounted.flush(2);
      assert.deepEqual(toasts.at(-1), { tone: 'success', message: '已复制 Markdown' });

      dom.execResult = false;
      await panelMounted.act(() => click(panelMounted.find((n) => n.type === 'button' && /复制 Markdown/.test(panelMounted.text(n)))));
      await panelMounted.flush(2);
      assert.deepEqual(toasts.at(-1), { tone: 'warning', message: '没能复制，请用 Ctrl+C。' });
      assert.equal(dom.removed.length, dom.appended.length);
    } finally {
      panelMounted.unmount();
    }

    // 3) HandOffSheet: refusal selects all (no false copied), fallback success marks copied
    dom.execResult = false;
    let selectedRanges = 0;
    const prevGetSelection = globalThis.getSelection;
    globalThis.getSelection = () => ({ removeAllRanges() {}, addRange() { selectedRanges += 1; } });
    const sheetMounted = ui.mount(() => h(
      StudyServicesContext.Provider,
      { value: { host: { capabilities: { chat: false } } } },
      h(HandOffSheet, { sheet: { text: '发给外部 AI 的完整提示词', mode: 'shown' }, onClose: () => {} }),
    ));
    try {
      await sheetMounted.flush(2);
      const copyBtn = sheetMounted.find((n) => n.type === 'button' && /sh-handoff-sheet__copy/.test(String(n.props?.className || '')));
      assert.ok(copyBtn, 'HandOffSheet renders copy button');
      await sheetMounted.act(async () => { await click(copyBtn); });
      await sheetMounted.flush(2);
      const afterFail = sheetMounted.find((n) => n.type === 'button' && /sh-handoff-sheet__copy/.test(String(n.props?.className || '')));
      assert.equal(afterFail.props['data-copied'], undefined, 'HandOffSheet does not mark copied when both fail');
      assert.equal(selectedRanges, 1, 'HandOffSheet falls back to selectAll() when both fail');

      dom.execResult = true;
      await sheetMounted.act(async () => { await click(afterFail); });
      await sheetMounted.flush(2);
      const afterSuccess = sheetMounted.find((n) => n.type === 'button' && /sh-handoff-sheet__copy/.test(String(n.props?.className || '')));
      assert.equal(afterSuccess.props['data-copied'], true, 'HandOffSheet marks copied on execCommand fallback success');
      assert.equal(dom.removed.length, dom.appended.length);
    } finally {
      if (prevGetSelection === undefined) delete globalThis.getSelection;
      else globalThis.getSelection = prevGetSelection;
      sheetMounted.unmount();
    }
  });
});

test('guardrail: zero direct navigator.clipboard access remains in ui/ outside ui/clipboard.js', () => {
  const uiRoot = join(process.cwd(), 'ui');
  const offenders = [];

  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|jsx)$/.test(entry.name)) {
        const rel = relative(process.cwd(), full).replaceAll('\\', '/');
        if (rel === 'ui/clipboard.js') continue;
        const src = readFileSync(full, 'utf8');
        if (/navigator\s*\??\.\s*clipboard/.test(src)) offenders.push(rel);
      }
    }
  }

  walk(uiRoot);
  assert.deepEqual(offenders, [], `Direct navigator.clipboard access found outside ui/clipboard.js: ${offenders.join(', ')}`);
});
