import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const interactiveViewer = await loadInteractiveUi(`
  export { default as DocumentViewer } from './ui/document-preview/DocumentViewer.jsx';
  export { ToastContext } from './ui/components/Feedback.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

function makeDoc(pages = 3) {
  return {
    documentId: 'doc-find-escape',
    id: 'doc-find-escape',
    revision: 'r1',
    format: 'pdf',
    originalAvailable: false,
    title: 'Macro.pdf',
    filename: 'Macro.pdf',
    sources: Array.from({ length: pages }, (_, i) => ({
      id: `p${i + 1}`,
      text: `Heading ${i + 1}\n\nParagraph one explains the multiplier.`,
      document: { page: i + 1, totalPages: pages },
    })),
  };
}

function makeCall(doc) {
  return async (action) => {
    if (action === 'materials.document.get') return doc;
    if (action === 'materials.links.list') return { links: [] };
    if (action === 'materials.annotation.list') return { items: [], stale: [] };
    if (action === 'runtime.capabilities') return [];
    if (action === 'bank.decks.list') return { decks: [{ id: 'd1', title: 'Macro' }] };
    if (action === 'snapshot') return { decks: [{ id: 'd1', title: 'Macro' }], settings: {} };
    return {};
  };
}

function makeKeyEvent(key, extra = {}) {
  let prevented = Boolean(extra.defaultPrevented);
  let stopped = false;
  const event = {
    key,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: key === 'Escape' ? 27 : 0,
    defaultPrevented: prevented,
    target: extra.target || globalThis.document.body,
    ...extra,
    preventDefault() {
      prevented = true;
      this.defaultPrevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
  };
  return {
    event,
    get prevented() { return prevented; },
    get stopped() { return stopped; },
  };
}

function makeLayer({
  tagName = 'DIV',
  role = null,
  ariaModal = null,
  classes = [],
  anchorEl = null,
  containsFn = null,
} = {}) {
  const classSet = new Set(classes);
  const layer = {
    tagName,
    hidden: false,
    classList: { contains: (cls) => classSet.has(cls) },
    hasAttribute: (attr) => (tagName === 'DIALOG' && attr === 'open'),
    getAttribute: (attr) => (attr === 'role' ? role : attr === 'aria-modal' ? ariaModal : null),
    contains: (node) => (containsFn ? containsFn(node) : node === layer),
    closest: (sel) => {
      if (anchorEl && sel.includes('.sh-popover-anchor')) return anchorEl;
      if (sel.includes('dialog') && (tagName === 'DIALOG' || role === 'dialog')) return layer;
      return null;
    },
    getClientRects: () => [{ width: 240, height: 120 }],
  };
  return layer;
}

async function withFindViewer(run, { width = 420, enclosingDialog = true, bodyText = null } = {}) {
  const { React, mount, exports: { DocumentViewer, ToastContext, setUiLanguage } } = interactiveViewer;
  const docListeners = new Set();
  const resizeObservers = [];
  const overlayState = {
    enclosingDialogEl: null,
    innerDialog: false,
    menu: false,
    popover: null,
    selectPopup: false,
    tooltip: false,
    explainCard: false,
    pagePeek: null,
    confirm: null,
    panelEl: null,
  };

  const prevNode = globalThis.Node;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.Node = { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 };
  // Never run rAF callbacks so any fix that relies on requestAnimationFrame for FindBar focus fails deterministically.
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  try {
    await withBrowserGlobals(async () => {
      globalThis.ResizeObserver = class FakeResizeObserver {
        constructor(cb) { this.cb = cb; this.targets = new Set(); resizeObservers.push(this); }
        observe(target) { this.targets.add(target); }
        disconnect() { this.targets.clear(); }
      };
      setUiLanguage('zh');
      const doc = makeDoc();
      const call = makeCall(doc);
      const data = { root: 'lib-1', decks: [{ id: 'd1', title: 'Macro' }], sources: doc.sources, model: { ready: true } };
      const toast = { show() {}, dismiss() {} };

      const mounted = mount(() => React.createElement(
        ToastContext.Provider,
        { value: toast },
        React.createElement(DocumentViewer, { source: doc.sources[0], call, data }),
      ));

      try {
        await mounted.flush(8);
        const viewerNode = () => mounted.find((n) => String(n.props?.className || '').includes('study-document-viewer'));
        const scrollerNode = () => mounted.find((n) => String(n.props?.className || '').includes('reader-scroll'));
        const findBarNode = () => mounted.find((n) => n.type === 'div' && n.props?.className === 'reader-find');
        const findInputNode = () => mounted.find((n) => n.type === 'input' && n.props?.className === 'reader-find__input');
        const findCountNode = () => mounted.find((n) => n.type === 'small' && n.props?.className === 'reader-find__count');

        const viewerEl = viewerNode().ref.current;
        const scrollerEl = scrollerNode().ref.current;
        const insideViewer = new Set([viewerEl, scrollerEl]);
        let hiddenAncestor = false;

        const dialogEl = enclosingDialog ? {
          tagName: 'DIALOG',
          hidden: false,
          isConnected: true,
          hasAttribute: (attr) => attr === 'open',
          getAttribute: (attr) => (attr === 'role' ? 'dialog' : null),
          contains: (target) => target === dialogEl || target === viewerEl || insideViewer.has(target),
          closest: (sel) => (sel.includes('dialog') ? dialogEl : null),
          getClientRects: () => [{ width: 900, height: 700 }],
        } : null;
        overlayState.enclosingDialogEl = dialogEl;

        viewerEl.hidden = false;
        viewerEl.contains = (target) => target === viewerEl || insideViewer.has(target);
        viewerEl.closest = (sel) => {
          if (hiddenAncestor && sel.includes('[hidden]')) return { hidden: true };
          if (dialogEl && sel.includes('dialog')) return dialogEl;
          if (sel.includes('.study-document-viewer')) return viewerEl;
          return null;
        };

        scrollerEl.focusCalls = 0;
        scrollerEl.focus = () => {
          scrollerEl.focusCalls += 1;
          globalThis.document.activeElement = scrollerEl;
        };
        scrollerEl.closest = (sel) => {
          if (dialogEl && sel.includes('dialog')) return dialogEl;
          if (sel.includes('.study-document-viewer')) return viewerEl;
          return null;
        };

        viewerEl.clientWidth = width;
        await mounted.act(() => {
          for (const obs of resizeObservers) {
            if (obs.targets.has(viewerEl)) obs.cb();
          }
        });

        const dispatchViewerKey = async (key, extra = {}) => {
          const rec = makeKeyEvent(key, extra);
          await mounted.act(() => {
            viewerNode().props.onKeyDown(rec.event);
          });
          return rec;
        };

        const dispatchDocKey = async (key, extra = {}) => {
          const rec = makeKeyEvent(key, extra);
          await mounted.act(() => {
            for (const fn of [...docListeners]) fn(rec.event);
          });
          return rec;
        };

        await run({
          mounted,
          viewerNode,
          viewerEl,
          scrollerEl,
          dialogEl,
          findBarNode,
          findInputNode,
          findCountNode,
          insideViewer,
          overlayState,
          setHiddenAncestor: (v) => { hiddenAncestor = v; },
          dispatchViewerKey,
          dispatchDocKey,
        });
      } finally {
        mounted.unmount();
      }
    }, {
      document: {
        addEventListener(type, fn) { if (type === 'keydown') docListeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'keydown') docListeners.delete(fn); },
        createTreeWalker() {
          let yielded = false;
          return {
            nextNode() {
              if (yielded || !bodyText) return null;
              yielded = true;
              return { textContent: bodyText, parentElement: { closest: () => null } };
            },
          };
        },
        createRange() {
          return {
            setStart() {},
            setEnd() {},
            getBoundingClientRect: () => ({ top: 100, bottom: 120, left: 0, right: 80, width: 80, height: 20 }),
            getClientRects: () => [{ top: 100, bottom: 120, left: 0, right: 80, width: 80, height: 20 }],
          };
        },
        querySelectorAll(sel) {
          const out = [];
          const has = (token) => sel.includes(token);
          if (overlayState.enclosingDialogEl && has('dialog')) out.push(overlayState.enclosingDialogEl);
          if (overlayState.panelEl && has('dialog')) out.push(overlayState.panelEl);
          if (overlayState.innerDialog && has('dialog')) out.push(makeLayer({ tagName: 'DIALOG', role: 'dialog', ariaModal: 'true' }));
          if (overlayState.menu && has('.sh-menu')) out.push(makeLayer({ tagName: 'DIV', role: 'menu', classes: ['sh-menu'] }));
          if (overlayState.popover && (has('.sh-popover') || has('[role="dialog"]'))) out.push(overlayState.popover);
          if (overlayState.selectPopup && has('.sh-pop__popup')) out.push(makeLayer({ tagName: 'DIV', classes: ['sh-pop__popup'] }));
          if (overlayState.tooltip && has('tooltip')) out.push(makeLayer({ tagName: 'SPAN', role: 'tooltip', classes: ['sh-popover', 'sh-tooltip'] }));
          if (overlayState.explainCard && has('tooltip')) out.push(makeLayer({ tagName: 'DIV', role: 'tooltip', classes: ['reader-explain'] }));
          if (overlayState.pagePeek && (has('.page-peek') || has('[role="dialog"]'))) out.push(overlayState.pagePeek);
          if (overlayState.confirm && has('.sh-confirm')) out.push(overlayState.confirm);
          return out;
        },
      },
    });
  } finally {
    if (prevNode === undefined) delete globalThis.Node; else globalThis.Node = prevNode;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame; else globalThis.cancelAnimationFrame = prevCancelRaf;
  }
}

test('1) Ctrl+F synchronously focuses/selects FindBar input without rAF and repeat Ctrl+F preserves query & match index', async () => {
  for (const width of [420, 1280]) {
    await withFindViewer(async ({ mounted, scrollerEl, findBarNode, findInputNode, findCountNode, dispatchViewerKey }) => {
      scrollerEl.focus();
      assert.equal(globalThis.document.activeElement, scrollerEl);

      const openEv = await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.equal(openEv.prevented, true, `${width}px: Ctrl+F calls preventDefault`);
      assert.ok(findBarNode(), `${width}px: FindBar mounts on Ctrl+F`);
      const inputEl = findInputNode().ref.current;
      assert.ok(inputEl, `${width}px: FindBar input ref attached`);
      assert.equal(globalThis.document.activeElement, inputEl, `${width}px: FindBar input receives focus synchronously on commit without rAF`);

      // Type a query with 3 hits and advance to match 2 / 3.
      await mounted.act(() => {
        findInputNode().props.onChange({ target: { value: 'multiplier' } });
      });
      assert.equal(textOf(findCountNode()), '1 / 3', `${width}px: initial match is 1 / 3`);
      await mounted.act(() => {
        findInputNode().props.onKeyDown(makeKeyEvent('Enter', { target: inputEl }).event);
      });
      assert.equal(textOf(findCountNode()), '2 / 3', `${width}px: Enter steps to 2 / 3`);

      // Repeat Ctrl+F while already open: re-focuses & re-selects synchronously WITHOUT resetting query or match index.
      let selectCalls = 0;
      inputEl.select = () => { selectCalls += 1; };
      scrollerEl.focus();
      assert.equal(globalThis.document.activeElement, scrollerEl);

      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.equal(globalThis.document.activeElement, inputEl, `${width}px: repeat Ctrl+F synchronously restores focus to FindBar input`);
      assert.equal(selectCalls, 1, `${width}px: repeat Ctrl+F selects input text synchronously`);
      assert.equal(findInputNode().props.value, 'multiplier', `${width}px: repeat Ctrl+F preserves existing query`);
      assert.equal(textOf(findCountNode()), '2 / 3', `${width}px: repeat Ctrl+F preserves active match index 2 / 3`);
    }, { width, bodyText: 'First multiplier, second multiplier, third multiplier.' });
  }
});

test('2) Escape closes FindBar and isolates enclosing SourceReaderDialog even when focus sits outside FindBar (scroller, dialog, body)', async () => {
  for (const width of [420, 1280]) {
    await withFindViewer(async ({ scrollerEl, dialogEl, findBarNode, dispatchViewerKey, dispatchDocKey }) => {
      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.ok(findBarNode(), `${width}px: FindBar is open`);
      scrollerEl.focus();

      const escFromScroller = await dispatchViewerKey('Escape', { target: scrollerEl });
      assert.equal(escFromScroller.prevented, true, `${width}px: Escape from scroller prevents enclosing dialog cancel`);
      assert.equal(escFromScroller.stopped, true, `${width}px: Escape from scroller stops propagation`);
      assert.equal(findBarNode(), null, `${width}px: FindBar closes`);
      assert.equal(globalThis.document.activeElement, scrollerEl, `${width}px: focus returns to scroller`);

      const escAfterClose = await dispatchViewerKey('Escape', { target: scrollerEl });
      assert.equal(escAfterClose.prevented, false, `${width}px: Escape passes through once FindBar is closed`);

      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.ok(findBarNode());
      const escFromDialog = await dispatchDocKey('Escape', { target: dialogEl });
      assert.equal(escFromDialog.prevented, true, `${width}px: document Escape from enclosing dialog closes FindBar instead of closing reader`);
      assert.equal(findBarNode(), null);

      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.ok(findBarNode());
      const escFromBody = await dispatchDocKey('Escape', { target: globalThis.document.body });
      assert.equal(escFromBody.prevented, true, `${width}px: document Escape from body closes FindBar`);
      assert.equal(findBarNode(), null);
    }, { width });
  }
});

test('3) FindBar Escape layering: guards IME/defaultPrevented, yields to modal overlays & narrow drawers, ignores hover .reader-explain', async () => {
  await withFindViewer(async ({ mounted, scrollerEl, findBarNode, insideViewer, overlayState, dispatchViewerKey, dispatchDocKey }) => {
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.ok(findBarNode(), 'FindBar opens');

    for (const extra of [
      { isComposing: true },
      { nativeEvent: { isComposing: true } },
      { keyCode: 229 },
      { nativeEvent: { keyCode: 229 } },
      { defaultPrevented: true },
    ]) {
      await dispatchViewerKey('Escape', { target: scrollerEl, ...extra });
      await dispatchDocKey('Escape', { target: scrollerEl, ...extra });
      assert.ok(findBarNode(), `FindBar stays open on guarded Escape (${JSON.stringify(extra)})`);
    }

    // Yields to global/modal layers above FindBar.
    for (const key of ['innerDialog', 'menu', 'selectPopup', 'tooltip']) {
      overlayState[key] = true;
      const ev1 = await dispatchViewerKey('Escape', { target: scrollerEl });
      const ev2 = await dispatchDocKey('Escape', { target: scrollerEl });
      assert.equal(ev1.prevented, false, `viewer Escape yields to ${key}`);
      assert.equal(ev2.prevented, false, `document Escape yields to ${key}`);
      assert.ok(findBarNode(), `FindBar stays open while ${key} is visible`);
      overlayState[key] = false;
    }

    // Pure hover .reader-explain (role="tooltip", no Escape handler) must NOT block FindBar or narrow drawer Escape.
    overlayState.explainCard = true;
    const escWithExplain = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(escWithExplain.prevented, true, 'Escape closes FindBar even while .reader-explain hover card is visible');
    assert.equal(findBarNode(), null, 'FindBar closes cleanly under .reader-explain');

    // Re-open FindBar + narrow drawer under .reader-explain: first Escape closes narrow drawer, second closes FindBar.
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    const outlineBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '目录');
    assert.ok(outlineBtn, '目录 trigger exists');
    await mounted.act(() => click(outlineBtn));
    const outlinePanel = () => mounted.find((n) => n.type === 'nav' && String(n.props?.className || '').includes('reader-outline'));
    assert.ok(outlinePanel(), 'narrow 目录 drawer opens over FindBar');
    overlayState.panelEl = outlinePanel().ref.current;
    insideViewer.add(overlayState.panelEl);
    overlayState.panelEl.getClientRects = () => [{ width: 280, height: 600 }];
    overlayState.panelEl.contains = (target) => target === overlayState.panelEl;
    overlayState.panelEl.closest = (sel) => (sel.includes('dialog') ? overlayState.panelEl : null);

    const firstEsc = await dispatchDocKey('Escape', { target: overlayState.panelEl });
    assert.equal(firstEsc.prevented, true, 'first Escape closes narrow drawer even while .reader-explain is visible');
    assert.equal(outlinePanel(), null, 'narrow drawer closed');
    assert.ok(findBarNode(), 'FindBar stays open after closing narrow drawer');
    insideViewer.delete(overlayState.panelEl);
    overlayState.panelEl = null;
    overlayState.explainCard = false;

    const secondEsc = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(secondEsc.prevented, true, 'second Escape closes FindBar');
    assert.equal(findBarNode(), null, 'FindBar closed on second Escape');

    const thirdEsc = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(thirdEsc.prevented, false, 'third Escape passes through to enclosing dialog');
  }, { width: 420, enclosingDialog: true });
});

test('4) Non-modal sibling layers (.page-peek, .sh-confirm, .sh-popover): yield only when they own Escape, otherwise FindBar prevents dialog close', async () => {
  await withFindViewer(async ({ scrollerEl, findBarNode, overlayState, dispatchViewerKey, dispatchDocKey }) => {
    // 4a. PagePeek (role="dialog" aria-modal="false"): yields when target is inside PagePeek; closes FindBar when target is on scroller.
    const peekChild = { closest: (sel) => (sel.includes('dialog') ? overlayState.pagePeek : null) };
    overlayState.pagePeek = makeLayer({
      tagName: 'DIV',
      role: 'dialog',
      ariaModal: 'false',
      classes: ['page-peek'],
      containsFn: (n) => n === overlayState.pagePeek || n === peekChild,
    });
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.equal((await dispatchDocKey('Escape', { target: peekChild })).prevented, false, 'yields when target is inside PagePeek');
    assert.ok(findBarNode(), 'FindBar stays open when PagePeek owns Escape');
    const escOnScrollerWithPeek = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(escOnScrollerWithPeek.prevented, true, 'closes FindBar when PagePeek is open but focus is on scroller');
    assert.equal(findBarNode(), null);
    overlayState.pagePeek = null;

    // 4b. InlineConfirm (.sh-confirm): yields when target is inside .sh-confirm; closes FindBar when target is on scroller.
    const confirmBtn = { closest: () => null };
    overlayState.confirm = makeLayer({
      tagName: 'DIV',
      classes: ['sh-confirm'],
      containsFn: (n) => n === overlayState.confirm || n === confirmBtn,
    });
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.equal((await dispatchDocKey('Escape', { target: confirmBtn })).prevented, false, 'yields when target is inside InlineConfirm');
    assert.ok(findBarNode());
    const escOnScrollerWithConfirm = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(escOnScrollerWithConfirm.prevented, true, 'closes FindBar when InlineConfirm is unfocused on scroller');
    assert.equal(findBarNode(), null);
    overlayState.confirm = null;

    // 4c. Non-modal Popover (.sh-popover): yields when target is inside .sh-popover-anchor or body; closes FindBar when focus moved to scroller.
    const popTrigger = { closest: () => null };
    const popChild = { closest: (sel) => (sel.includes('dialog') ? overlayState.popover : null) };
    const popAnchor = { contains: (n) => n === popAnchor || n === popTrigger || n === overlayState.popover || n === popChild };
    overlayState.popover = makeLayer({
      tagName: 'DIV',
      role: 'dialog',
      classes: ['sh-popover'],
      anchorEl: popAnchor,
      containsFn: (n) => n === overlayState.popover || n === popChild,
    });
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.equal((await dispatchDocKey('Escape', { target: popChild })).prevented, false, 'yields when target is inside Popover panel');
    assert.equal((await dispatchDocKey('Escape', { target: popTrigger })).prevented, false, 'yields when target is on Popover trigger inside anchor');
    assert.equal((await dispatchDocKey('Escape', { target: globalThis.document.body })).prevented, false, 'yields when target is body (useDismiss handles it)');
    assert.ok(findBarNode(), 'FindBar stays open while Popover owns Escape');
    const escOnScrollerWithPopover = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(escOnScrollerWithPopover.prevented, true, 'closes FindBar when focus left Popover anchor onto scroller');
    assert.equal(findBarNode(), null);
    overlayState.popover = null;
  }, { width: 1280, enclosingDialog: true });
});

test('5) Docked DocumentViewer (no enclosing dialog): never steals Escape from body/sibling panes or when hidden/collapsed', async () => {
  await withFindViewer(async ({ viewerEl, scrollerEl, findBarNode, setHiddenAncestor, dispatchViewerKey, dispatchDocKey }) => {
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.ok(findBarNode(), 'FindBar opens in docked viewer');
    const focusBefore = scrollerEl.focusCalls;

    const externalPaneEl = { tagName: 'TEXTAREA', closest: () => null, contains: () => false };
    for (const [label, target] of [
      ['sibling pane textarea', externalPaneEl],
      ['document.body', globalThis.document.body],
      ['document.documentElement', globalThis.document.documentElement],
    ]) {
      const ev = await dispatchDocKey('Escape', { target });
      assert.equal(ev.prevented, false, `docked FindBar does not steal Escape from ${label}`);
      assert.ok(findBarNode(), `FindBar remains open on Escape from ${label}`);
      assert.equal(scrollerEl.focusCalls, focusBefore, `docked FindBar does not steal focus into scroller on Escape from ${label}`);
    }

    // Hidden viewer (direct hidden or collapsed SourceColumn ancestor) must never intercept Escape.
    viewerEl.hidden = true;
    assert.equal((await dispatchDocKey('Escape', { target: scrollerEl })).prevented, false, 'hidden viewer does not intercept Escape');
    assert.ok(findBarNode(), 'FindBar stays mounted when hidden viewer ignores Escape');
    assert.equal(scrollerEl.focusCalls, focusBefore, 'hidden viewer does not steal focus');
    viewerEl.hidden = false;

    setHiddenAncestor(true);
    assert.equal((await dispatchDocKey('Escape', { target: scrollerEl })).prevented, false, 'viewer inside collapsed hidden ancestor does not intercept Escape');
    assert.ok(findBarNode());
    assert.equal(scrollerEl.focusCalls, focusBefore);
    setHiddenAncestor(false);

    // Visible docked viewer with target inside viewer closes FindBar cleanly.
    const insideEsc = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(insideEsc.prevented, true, 'Escape inside visible docked viewer closes FindBar');
    assert.equal(findBarNode(), null, 'FindBar closes on in-scope Escape');
    assert.equal(scrollerEl.focusCalls, focusBefore + 1, 'focus returns to scroller when FindBar closes in-scope');
  }, { width: 420, enclosingDialog: false });
});
