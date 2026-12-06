import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

async function withNavigator(nextNavigator, fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: nextNavigator,
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'navigator', prevDescriptor);
    else delete globalThis.navigator;
  }
}

function makeExecCommandDocument(domState) {
  return {
    body: {
      contains: () => false,
      addEventListener: () => {},
      removeEventListener: () => {},
      appendChild: (el) => { domState.appended.push(el); return el; },
      removeChild: (el) => { domState.removed.push(el); return el; },
    },
    createElement: (tag) => {
      const el = {
        tagName: String(tag).toUpperCase(),
        value: '',
        style: {},
        attrs: {},
        href: '',
        download: '',
        setAttribute: (k, v) => { el.attrs[k] = v; },
        focus: () => { if (globalThis.document) globalThis.document.activeElement = el; },
        select: () => { domState.selected += 1; if (globalThis.document) globalThis.document.activeElement = el; },
        setSelectionRange: () => {},
        click: () => { domState.clickedElements.push(el); },
        remove: () => { domState.removed.push(el); },
      };
      return el;
    },
    createRange: () => ({ selectNodeContents: () => {} }),
    execCommand: (cmd) => {
      if (cmd === 'copy') domState.execCalls += 1;
      if (domState.execThrows) throw new Error('execCommand blocked');
      return domState.execResult;
    },
  };
}

function createDomState({ execResult = true, execThrows = false } = {}) {
  return {
    appended: [],
    removed: [],
    clickedElements: [],
    selected: 0,
    execCalls: 0,
    execResult,
    execThrows,
  };
}

const ui = await loadInteractiveUi(`
  export { copyTextToClipboard } from './ui/clipboard.js';
  export { createCopyFeedback } from './ui/use-copy-feedback.js';
  export { deliverToChat } from './ui/hand-off/use-hand-off.js';
  export { default as HandOffSheet } from './ui/hand-off/HandOffSheet.jsx';
  export { createDesktopConfigActions } from './ui/desktop/DesktopModelSetup.jsx';
  export { TokenUsage } from './ui/TokenUsage.jsx';
  export { MarksSummarySection } from './ui/document-preview/MarksSummaryPanel.jsx';
  export { useMoreActions } from './ui/book/more-actions.js';
  export { useBookHandlers } from './ui/book/use-book-actions.js';
  export { default as VoicePackDialog } from './ui/VoicePackDialog.jsx';
  export { useReaderMarks } from './ui/document-preview/marks/useReaderMarks.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { ToastContext } from './ui/components/index.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

ui.exports.setUiLanguage('zh');

test('copyTextToClipboard SSOT handles missing/throwing/rejecting navigator.clipboard, cleans up DOM, and honors injected clipboard', async (t) => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const domState = createDomState({ execResult: true });
  await withBrowserGlobals(async () => {
    // 1. Missing navigator.clipboard -> execCommand fallback succeeds & removes textarea
    await withNavigator({ clipboard: undefined }, async () => {
      assert.equal(await ui.exports.copyTextToClipboard('lan-copy-1'), true);
      assert.equal(domState.execCalls, 1);
      assert.equal(domState.appended.at(-1).value, 'lan-copy-1');
      assert.equal(domState.appended.at(-1).attrs.readonly, '');
      assert.equal(domState.removed.length, domState.appended.length);
    });

    // 2. navigator.clipboard getter throws SecurityError -> falls back cleanly
    const throwingNav = {};
    Object.defineProperty(throwingNav, 'clipboard', {
      get() { throw new Error('SecurityError'); },
    });
    await withNavigator(throwingNav, async () => {
      assert.equal(await ui.exports.copyTextToClipboard('getter-fallback'), true);
      assert.equal(domState.appended.at(-1).value, 'getter-fallback');
      assert.equal(domState.removed.length, domState.appended.length);
    });

    // 3. navigator.clipboard.writeText rejects -> falls back to execCommand
    await withNavigator({
      clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } },
    }, async () => {
      assert.equal(await ui.exports.copyTextToClipboard('reject-fallback'), true);
      assert.equal(domState.appended.at(-1).value, 'reject-fallback');
      assert.equal(domState.removed.length, domState.appended.length);
    });

    // 4. Both fail (execCommand returns false, then throws) -> returns false & removes textarea
    domState.execResult = false;
    await withNavigator({ clipboard: undefined }, async () => {
      assert.equal(await ui.exports.copyTextToClipboard('fail-false'), false);
      assert.equal(domState.removed.length, domState.appended.length);
    });
    domState.execThrows = true;
    await withNavigator({ clipboard: undefined }, async () => {
      assert.equal(await ui.exports.copyTextToClipboard('fail-throw'), false);
      assert.equal(domState.removed.length, domState.appended.length);
    });

    // 5. Empty text -> returns false without touching DOM
    domState.execThrows = false;
    domState.execResult = true;
    const beforeEmpty = domState.appended.length;
    await withNavigator({ clipboard: undefined }, async () => {
      assert.equal(await ui.exports.copyTextToClipboard(''), false);
      assert.equal(domState.appended.length, beforeEmpty);
    });

    // 6. Explicit injected { clipboard } bypasses DOM fallback
    const written = [];
    const beforeInjected = domState.appended.length;
    assert.equal(await ui.exports.copyTextToClipboard('injected-ok', {
      clipboard: { writeText: async (text) => { written.push(text); } },
    }), true);
    assert.deepEqual(written, ['injected-ok']);
    assert.equal(await ui.exports.copyTextToClipboard('injected-deny', {
      clipboard: { writeText: async () => { throw new Error('denied'); } },
    }), false);
    assert.equal(await ui.exports.copyTextToClipboard('injected-null', { clipboard: null }), false);
    assert.equal(domState.appended.length, beforeInjected, 'injected clipboard must not fall back to DOM execCommand');
  }, { document: makeExecCommandDocument(domState) });

  assert.equal(rejections.length, 0, 'zero unhandled rejections');
});

test('createCopyFeedback delegates to copyTextToClipboard fallback when navigator.clipboard is missing or blocked, and fails honestly when both fail', async () => {
  const domState = createDomState({ execResult: true });
  await withBrowserGlobals(async () => {
    // (a) navigator.clipboard undefined + execCommand true -> succeeds & resets on timer
    const statuses = [];
    const changes = [];
    const timers = [];
    await withNavigator({ clipboard: undefined }, async () => {
      const fb = ui.exports.createCopyFeedback({
        text: 'hello',
        resetMs: 1200,
        onChange: (v) => changes.push(v),
        onStatus: (s) => statuses.push(s),
        setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
        clearTimer: () => {},
      });
      assert.equal(await fb.copy(), true);
      assert.deepEqual(statuses, ['copied']);
      assert.deepEqual(changes, [true]);
      assert.equal(domState.appended.at(-1).value, 'hello');
      assert.equal(domState.removed.length, domState.appended.length);
      assert.equal(timers.length, 1);
      timers[0].fn();
      assert.deepEqual(statuses, ['copied', 'idle']);
      assert.deepEqual(changes, [true, false]);
      fb.dispose();
    });

    // (b) navigator.clipboard.writeText rejects + execCommand true -> lazy text falls back & succeeds
    statuses.length = 0;
    await withNavigator({
      clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } },
    }, async () => {
      const fb = ui.exports.createCopyFeedback({
        text: () => 'lazy-payload',
        onStatus: (s) => statuses.push(s),
        setTimer: () => 1,
        clearTimer: () => {},
      });
      assert.equal(await fb.copy(), true);
      assert.deepEqual(statuses, ['copied']);
      assert.equal(domState.appended.at(-1).value, 'lazy-payload');
      assert.equal(domState.removed.length, domState.appended.length);
      fb.dispose();
    });

    // (c) Both fail -> resolves false, status 'failed', never 'copied', no timer scheduled
    domState.execResult = false;
    statuses.length = 0;
    changes.length = 0;
    timers.length = 0;
    await withNavigator({ clipboard: undefined }, async () => {
      const fb = ui.exports.createCopyFeedback({
        text: 'will-fail',
        onChange: (v) => changes.push(v),
        onStatus: (s) => statuses.push(s),
        setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
        clearTimer: () => {},
      });
      assert.equal(await fb.copy(), false);
      assert.deepEqual(statuses, ['failed']);
      assert.deepEqual(changes, [false]);
      assert.equal(timers.length, 0, 'failed copy must not schedule reset timer');
      assert.equal(domState.removed.length, domState.appended.length);
      fb.dispose();
    });
  }, { document: makeExecCommandDocument(domState) });
});

test('deliverToChat and Desktop openCli fall back to execCommand when navigator.clipboard is unavailable or blocked, and fail cleanly when both fail', async () => {
  const domState = createDomState({ execResult: true });
  await withBrowserGlobals(async () => {
    // deliverToChat: missing navigator.clipboard + execCommand true -> 'copied'
    await withNavigator({ clipboard: undefined }, async () => {
      const notices = [];
      const sheets = [];
      const outcome = await ui.exports.deliverToChat({
        host: null,
        prompt: '请帮我整理这道题',
        notify: (n) => notices.push(n),
        openSheet: (s) => sheets.push(s),
      });
      assert.equal(outcome, 'copied');
      assert.equal(sheets.length, 0);
      assert.equal(notices[0].receipt, 'copied');
      assert.match(domState.appended.at(-1).value, /请帮我整理这道题/);
      assert.equal(domState.removed.length, domState.appended.length);
    });

    // deliverToChat: both fail -> 'shown' (opens HandOffSheet, never false-positive 'copied')
    domState.execResult = false;
    await withNavigator({ clipboard: undefined }, async () => {
      const notices = [];
      const sheets = [];
      const outcome = await ui.exports.deliverToChat({
        host: null,
        prompt: '复制失败场景',
        notify: (n) => notices.push(n),
        openSheet: (s) => sheets.push(s),
      });
      assert.equal(outcome, 'shown');
      assert.equal(sheets.length, 1);
      assert.equal(sheets[0].mode, 'shown');
    });

    // Desktop openCli: writeText rejects + execCommand true -> opened.copied === true
    domState.execResult = true;
    const paths = { libraryRoot: '/lib', studyCliPath: '/app/study-cli.mjs', studyNodePath: '/app/node' };
    await withNavigator({
      clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } },
    }, async () => {
      const actions = ui.exports.createDesktopConfigActions({
        call: async (_action, args) => ({ ok: true, provider: args.provider }),
        refresh: async () => {},
        setConfig: () => {},
        setError: () => {},
        setWorking: () => {},
        cliPaths: () => paths,
      });
      const opened = await actions.openCli('agy');
      assert.equal(opened.copied, true);
      assert.match(domState.appended.at(-1).value, /study-cli\.mjs/);
      assert.equal(domState.removed.length, domState.appended.length);
    });

    // Desktop openCli: both fail -> opened.copied === false, CLI still opens
    domState.execResult = false;
    await withNavigator({ clipboard: undefined }, async () => {
      const actions = ui.exports.createDesktopConfigActions({
        call: async (_action, args) => ({ ok: true, provider: args.provider }),
        refresh: async () => {},
        setConfig: () => {},
        setError: () => {},
        setWorking: () => {},
        cliPaths: () => paths,
      });
      const opened = await actions.openCli('agy');
      assert.equal(opened.copied, false);
      assert.equal(opened.ok, true);
      assert.match(opened.opening, /study-cli\.mjs/);
    });
  }, { document: makeExecCommandDocument(domState) });
});

test('migrated UI components (TokenUsage, MarksSummarySection, HandOffSheet, book copy actions) honor copyTextToClipboard fallback and honest failure states', async () => {
  const { React, exports: exp } = ui;
  const h = React.createElement;
  const domState = createDomState({ execResult: true });

  await withBrowserGlobals(async () => {
    // 1. TokenUsage CopyButton: fallback succeeds -> 已复制; both fail -> 没能复制，请手动选中文字
    const usage = { uncachedInputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 80, calls: 1 };
    const tokenMount = ui.mount(() => h(exp.TokenUsage, { usage }));
    await withNavigator({ clipboard: undefined }, async () => {
      const findCopyBtn = () => tokenMount.find((n) => n.type === 'button' && n.props?.className?.includes('token-usage__copy'));
      await tokenMount.act(() => click(findCopyBtn()));
      await tokenMount.flush(4);
      assert.match(tokenMount.text(findCopyBtn()), /已复制/);
      assert.match(domState.appended.at(-1).value, /200/);

      domState.execResult = false;
      await tokenMount.act(() => click(findCopyBtn()));
      await tokenMount.flush(4);
      assert.match(tokenMount.text(findCopyBtn()), /没能复制/);
    });
    tokenMount.unmount();

    // 2. MarksSummarySection: fallback succeeds -> success toast; both fail -> warning toast
    const toasts = [];
    const toastApi = {
      show: (item) => toasts.push(item),
      success: (message) => toasts.push({ tone: 'success', message }),
      info: (message) => toasts.push({ tone: 'info', message }),
      warning: (message) => toasts.push({ tone: 'warning', message }),
      error: (message) => toasts.push({ tone: 'error', message }),
    };
    const summary = {
      title: 'Linear Algebra',
      total: 1,
      sections: [{ heading: 'Ch 1', entries: [{ id: 'm1', kind: 'mark', styleLabel: '荧光笔', quote: 'Ax = b', placed: true }] }],
    };
    const marksMount = ui.mount(() => h(exp.ToastContext.Provider, { value: toastApi }, h(exp.MarksSummarySection, { summary })));
    await withNavigator({
      clipboard: { writeText: async () => { throw new Error('denied'); } },
    }, async () => {
      domState.execResult = true;
      const copyBtn = marksMount.find((n) => n.type === 'button' && marksMount.text(n).includes('复制 Markdown'));
      await marksMount.act(() => click(copyBtn));
      await marksMount.flush(4);
      assert.deepEqual(toasts.at(-1), { tone: 'success', message: '已复制 Markdown' });
      assert.match(domState.appended.at(-1).value, /Ax = b/);

      domState.execResult = false;
      await marksMount.act(() => click(marksMount.find((n) => n.type === 'button' && marksMount.text(n).includes('复制 Markdown'))));
      await marksMount.flush(4);
      assert.deepEqual(toasts.at(-1), { tone: 'warning', message: '没能复制，请用 Ctrl+C。' });
    });
    marksMount.unmount();

    // 3. HandOffSheet: fallback succeeds -> data-copied="true" & onClosed(true); both fail -> never sets data-copied & onClosed(false)
    const closedResults = [];
    const services = { host: { capabilities: { chat: false } }, notify: () => {}, askInChat: async () => 'copied' };
    await withNavigator({
      clipboard: { writeText: async () => { throw new Error('blocked'); } },
    }, async () => {
      domState.execResult = true;
      const sheetOk = ui.mount(() => h(
        exp.StudyServicesContext.Provider,
        { value: services },
        h(exp.HandOffSheet, {
          sheet: { text: 'Hand off prompt body', mode: 'shown', lead: '', onClosed: (ok) => closedResults.push(ok) },
          onClose: () => {},
        }),
      ));
      const copyBtn = sheetOk.find((n) => n.type === 'button' && n.props?.className?.includes('sh-handoff-sheet__copy'));
      await sheetOk.act(() => click(copyBtn));
      await sheetOk.flush(4);
      assert.equal(sheetOk.find((n) => n.type === 'button' && n.props?.className?.includes('sh-handoff-sheet__copy')).props['data-copied'], true);
      assert.equal(domState.appended.at(-1).value, 'Hand off prompt body');
      const closeOkBtn = sheetOk.find((n) => n.type === 'button' && n.props?.['aria-label'] === '关闭');
      await sheetOk.act(() => click(closeOkBtn));
      sheetOk.unmount();

      domState.execResult = false;
      const sheetFail = ui.mount(() => h(
        exp.StudyServicesContext.Provider,
        { value: services },
        h(exp.HandOffSheet, {
          sheet: { text: 'Cannot copy body', mode: 'shown', lead: '', onClosed: (ok) => closedResults.push(ok) },
          onClose: () => {},
        }),
      ));
      const failBtn = sheetFail.find((n) => n.type === 'button' && n.props?.className?.includes('sh-handoff-sheet__copy'));
      await sheetFail.act(() => click(failBtn));
      await sheetFail.flush(4);
      assert.equal(sheetFail.find((n) => n.type === 'button' && n.props?.className?.includes('sh-handoff-sheet__copy')).props['data-copied'], undefined);
      const closeFailBtn = sheetFail.find((n) => n.type === 'button' && n.props?.['aria-label'] === '关闭');
      await sheetFail.act(() => click(closeFailBtn));
      sheetFail.unmount();
    });
    assert.deepEqual(closedResults, [true, false]);

    // 4. Book more-actions ('code') and use-book-actions ('copy'): fallback succeeds -> 已复制; both fail -> error notice
    const notices = [];
    let moreApi = null;
    let bookApi = null;
    function BookHarness() {
      moreApi = exp.useMoreActions({
        step: { hid: 'ch1-p1', node: { hid: 'ch1-p1', title: 'Eigenvalues', mine: '' } },
        course: 'Math',
        book: { status: 'ok', nodes: [] },
        notify: (msg) => notices.push(msg),
        aiFold: { folded: () => false, foldAll: () => {} },
        reading: { mode: 'step' },
        where: { switchReading: () => {} },
        openView: () => {},
        setDialog: () => {},
        setTodayOpen: () => {},
      });
      bookApi = exp.useBookHandlers({
        call: async () => ({}),
        act: async () => ({}),
        course: 'Math',
        notify: (msg) => notices.push(msg),
        book: { status: 'ok', files: {} },
        setBook: () => {},
        rows: [],
        reload: () => {},
        remember: () => ({}),
        ai: { openAsk: () => {}, start: () => {}, remove: () => {}, cancel: () => {}, retry: () => {}, dismiss: () => {}, restore: () => {}, forget: () => {} },
        foldAi: () => {},
      });
      return null;
    }
    const bookMount = ui.mount(() => h(exp.StudyServicesContext.Provider, { value: services }, h(BookHarness)));
    await withNavigator({ clipboard: undefined }, async () => {
      domState.execResult = true;
      await moreApi.select('code');
      assert.equal(notices.at(-1), '已复制');
      await bookApi.aiAction({ hid: 'ch1-p1' }, 'copy', { id: 'b1', body: 'AI block body' });
      assert.equal(notices.at(-1), '已复制');
      assert.equal(domState.appended.at(-1).value, 'AI block body');

      domState.execResult = false;
      await moreApi.select('code');
      assert.deepEqual(notices.at(-1), { text: '没能复制：浏览器不让写剪贴板', tone: 'error' });
      await bookApi.aiAction({ hid: 'ch1-p1' }, 'copy', { id: 'b1', body: 'AI block body' });
      assert.deepEqual(notices.at(-1), { text: '没能复制：浏览器不让写剪贴板', tone: 'error' });
    });
    bookMount.unmount();
  }, { document: makeExecCommandDocument(domState) });

  assert.equal(domState.removed.length, domState.appended.length, 'every temporary textarea is cleaned up');
});

test('copyTextToClipboard mounts into topmost dialog:modal, restores focus & selection, and fails closed when inert blocks textarea focus', async () => {
  const modal1 = { appended: [], removed: [], appendChild(el) { this.appended.push(el); return el; }, removeChild(el) { this.removed.push(el); return el; } };
  const modal2 = { appended: [], removed: [], appendChild(el) { this.appended.push(el); return el; }, removeChild(el) { this.removed.push(el); return el; } };
  const body = { appended: [], removed: [], contains: () => false, addEventListener: () => {}, removeEventListener: () => {}, appendChild(el) { this.appended.push(el); return el; }, removeChild(el) { this.removed.push(el); return el; } };

  const focusCalls = [];
  const triggerBtn = { tagName: 'BUTTON', focus: (opts) => { focusCalls.push(opts); globalThis.document.activeElement = triggerBtn; } };
  const origRange = { id: 'r1', cloneRange: () => ({ id: 'r1-clone' }) };
  const selectionOps = [];
  const fakeSelection = {
    rangeCount: 1,
    getRangeAt: () => origRange,
    removeAllRanges: () => { selectionOps.push('clear'); },
    addRange: (r) => { selectionOps.push(['add', r.id]); },
  };

  let allowTextareaFocus = true;
  let execCalls = 0;
  const doc = {
    activeElement: triggerBtn,
    body,
    querySelectorAll: (sel) => (sel === 'dialog:modal' ? [modal1, modal2] : []),
    createElement: (tag) => {
      const el = {
        tagName: String(tag).toUpperCase(),
        value: '',
        style: {},
        setAttribute: () => {},
        focus: () => { if (allowTextareaFocus) globalThis.document.activeElement = el; },
        select: () => { if (allowTextareaFocus) globalThis.document.activeElement = el; },
        setSelectionRange: () => {},
        remove: () => {},
      };
      return el;
    },
    execCommand: (cmd) => {
      if (cmd === 'copy') execCalls += 1;
      return true;
    },
  };

  await withBrowserGlobals(async () => {
    await withNavigator({ clipboard: undefined }, async () => {
      // 1. Topmost open modal <dialog> receives textarea; body untouched; focus & selection restored
      assert.equal(await ui.exports.copyTextToClipboard('inside-modal'), true);
      assert.equal(body.appended.length, 0, 'must not append to inert document.body when dialog:modal is open');
      assert.equal(modal1.appended.length, 0, 'must target topmost modal, not underlying modal');
      assert.equal(modal2.appended.length, 1);
      assert.equal(modal2.appended[0].value, 'inside-modal');
      assert.equal(modal2.removed.length, 1, 'textarea removed from modal container');
      assert.equal(execCalls, 1);
      assert.equal(globalThis.document.activeElement, triggerBtn, 'previous focus restored');
      assert.deepEqual(focusCalls.at(-1), { preventScroll: true });
      assert.deepEqual(selectionOps, ['clear', ['add', 'r1-clone']]);

      // 2. Inert/unfocusable textarea: activeElement stays on triggerBtn -> returns false without calling execCommand('copy')
      allowTextareaFocus = false;
      selectionOps.length = 0;
      const beforeExec = execCalls;
      assert.equal(await ui.exports.copyTextToClipboard('inert-blocked'), false);
      assert.equal(execCalls, beforeExec, 'must not call execCommand("copy") when textarea could not receive focus');
      assert.equal(modal2.removed.length, modal2.appended.length, 'textarea still cleaned up on inert refusal');
      assert.equal(globalThis.document.activeElement, triggerBtn);
      assert.deepEqual(selectionOps, ['clear', ['add', 'r1-clone']]);
    });
  }, { document: doc, window: { getSelection: () => fakeSelection } });
});

test('VoicePackDialog falls back to execCommand copy and falls back to .md download when both clipboard mechanisms fail', async () => {
  const { React, exports: exp } = ui;
  const h = React.createElement;
  const domState = createDomState({ execResult: true });
  const toasts = [];
  const toastApi = {
    show: (item) => toasts.push(item),
    success: (message) => toasts.push({ tone: 'success', message }),
    info: (message) => toasts.push({ tone: 'info', message }),
  };
  const createdUrls = [];
  const prevCreateUrl = URL.createObjectURL;
  const prevRevokeUrl = URL.revokeObjectURL;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  URL.createObjectURL = (blob) => { const u = `blob:vp-${createdUrls.length + 1}`; createdUrls.push({ u, blob }); return u; };
  URL.revokeObjectURL = () => {};
  globalThis.setTimeout = (fn, ms) => { scheduled.push({ fn, ms }); return scheduled.length; };
  globalThis.clearTimeout = () => {};

  try {
    await withBrowserGlobals(async () => {
      const services = {
        call: async (action) => (action === 'study.voicePack'
          ? { count: 3, markdown: '# Voice Study Pack\nQ1', filename: 'voice-math.md', course: 'Math' }
          : {}),
        notify: () => {},
        askInChat: async () => 'copied',
        host: { capabilities: { chat: false } },
      };
      const mounted = ui.mount(() => h(
        exp.StudyServicesContext.Provider,
        { value: services },
        h(exp.ToastContext.Provider, { value: toastApi }, h(exp.VoicePackDialog, { modal: { course: 'Math' }, onClose: () => {} })),
      ));
      // Trigger the 120ms debounce immediately without wall-clock sleep
      await mounted.flush(2);
      await mounted.act(() => { for (const item of scheduled.splice(0)) item.fn(); });
      await mounted.flush(4);

      const findCopyBtn = () => mounted.find((n) => n.type === 'button' && mounted.text(n).includes('复制'));
      await withNavigator({ clipboard: undefined }, async () => {
        domState.execResult = true;
        await mounted.act(() => click(findCopyBtn()));
        await mounted.flush(4);
        assert.equal(toasts.at(-1).tone, 'success');
        assert.match(toasts.at(-1).message, /已复制语音带学提示词/);
        assert.equal(domState.appended.at(-1).value, '# Voice Study Pack\nQ1');
        assert.equal(createdUrls.length, 0, 'successful fallback copy must not trigger .md download');

        domState.execResult = false;
        await mounted.act(() => click(findCopyBtn()));
        await mounted.flush(4);
        assert.equal(toasts.at(-1).tone, 'info');
        assert.match(toasts.at(-1).message, /已改为下载 \.md 文件/);
        assert.equal(createdUrls.length, 1, 'failed copy must fall back to .md download');
        assert.equal(domState.clickedElements.at(-1).download, 'voice-math.md');
      });
      mounted.unmount();
    }, { document: makeExecCommandDocument(domState) });
  } finally {
    URL.createObjectURL = prevCreateUrl;
    URL.revokeObjectURL = prevRevokeUrl;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

test('useReaderMarks copy falls back to copyTextToClipboard(capture.quote) when live selection collapsed, and copy-cite handles fallback and failure', async () => {
  const { React, exports: exp } = ui;
  const h = React.createElement;
  const domState = createDomState({ execResult: true });
  const toasts = [];
  const toastApi = { show: (item) => toasts.push(item) };

  const ownerDoc = {
    createTreeWalker: () => {
      let done = false;
      return { nextNode: () => (done ? null : (done = true, textNode)) };
    },
  };
  const pageEl = { nodeType: 1, dataset: { studyPage: '4', studySource: 's1' }, ownerDocument: ownerDoc, closest: (sel) => (sel === '[data-study-page]' ? pageEl : null), contains: () => true };
  const textNode = { nodeType: 3, data: 'Eigenvalues define invariant lines.', parentElement: pageEl };
  const container = {
    nodeType: 1,
    contains: () => true,
    closest: () => null,
    querySelectorAll: () => [],
    ownerDocument: ownerDoc,
  };
  const range = {
    startContainer: textNode,
    startOffset: 0,
    endContainer: textNode,
    endOffset: 11,
    commonAncestorContainer: pageEl,
    toString: () => 'Eigenvalues',
    cloneRange: () => range,
    comparePoint: () => 0,
    getBoundingClientRect: () => ({ left: 10, bottom: 20 }),
  };
  const liveSel = {
    rangeCount: 1,
    isCollapsed: false,
    getRangeAt: () => range,
    removeAllRanges: () => {},
    addRange: () => {},
  };

  let marksApi = null;
  function MarksHarness() {
    marksApi = exp.useReaderMarks({
      call: async () => ({ items: [], stale: [] }),
      document: { id: 'doc-1', revision: 'r1', title: 'Linear Algebra', sources: [{ id: 's1', page: 4, text: textNode.data }] },
      data: {},
      body: { current: container },
      rendered: 1,
      enabled: true,
    });
    return marksApi.menu;
  }

  await withBrowserGlobals(async () => {
    const mounted = ui.mount(() => h(exp.ToastContext.Provider, { value: toastApi }, h(MarksHarness)));
    await mounted.flush(4);

    // Open context menu while selection is active (captures capture.range + capture.quote)
    await mounted.act(() => marksApi.onContextMenu({ button: 2, clientX: 12, clientY: 24, shiftKey: false, defaultPrevented: false, preventDefault: () => {} }));
    await mounted.flush(2);
    assert.ok(marksApi.menu, 'context menu opened for active selection');

    // Now collapse the live selection (e.g. menu interaction collapsed it): copy must NOT return early on stale execCommand
    liveSel.isCollapsed = true;
    await withNavigator({ clipboard: undefined }, async () => {
      domState.execResult = true;
      await mounted.act(() => marksApi.menu.props.onSelect('copy'));
      await mounted.flush(4);
      assert.equal(domState.appended.at(-1).value, 'Eigenvalues', 'collapsed selection falls back to copyTextToClipboard(capture.quote)');
      assert.equal(toasts.length, 0, 'successful copy produces no warning toast');

      domState.execResult = false;
      await mounted.act(() => marksApi.menu.props.onSelect('copy'));
      await mounted.flush(4);
      assert.deepEqual(toasts.at(-1), { tone: 'warning', message: '没能复制，请用 Ctrl+C。' });

      // copy-cite: fallback succeeds -> 已带出处复制; both fail -> warning toast
      domState.execResult = true;
      await mounted.act(() => marksApi.menu.props.onSelect('copy-cite'));
      await mounted.flush(4);
      assert.deepEqual(toasts.at(-1), { tone: 'success', message: '已带出处复制' });
      assert.match(domState.appended.at(-1).value, /Eigenvalues/);
      assert.match(domState.appended.at(-1).value, /Linear Algebra/);

      domState.execResult = false;
      await mounted.act(() => marksApi.menu.props.onSelect('copy-cite'));
      await mounted.flush(4);
      assert.deepEqual(toasts.at(-1), { tone: 'warning', message: '没能复制，请用 Ctrl+C。' });
    });
    mounted.unmount();
  }, { document: makeExecCommandDocument(domState), window: { getSelection: () => liveSel }, getSelection: () => liveSel });
});
