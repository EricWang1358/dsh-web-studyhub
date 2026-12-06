import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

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

async function withFindViewer(run, { width = 420, enclosingDialog = true } = {}) {
  const { React, mount, exports: { DocumentViewer, ToastContext, setUiLanguage } } = interactiveViewer;
  const docListeners = new Set();
  const resizeObservers = [];
  const overlayState = {
    enclosingDialogEl: null,
    innerDialog: false,
    menu: false,
    popover: false,
    selectPopup: false,
    tooltip: false,
    confirm: false,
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

        const viewerEl = viewerNode().ref.current;
        const scrollerEl = scrollerNode().ref.current;
        const insideViewer = new Set([viewerEl, scrollerEl]);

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

        viewerEl.contains = (target) => target === viewerEl || insideViewer.has(target);
        viewerEl.closest = (sel) => {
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
          insideViewer,
          overlayState,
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
        querySelectorAll(sel) {
          const out = [];
          const mkLayer = (tagName, role = null) => ({
            tagName,
            hidden: false,
            hasAttribute: (attr) => tagName === 'DIALOG' && attr === 'open',
            getAttribute: (attr) => (attr === 'role' ? role : null),
            contains: () => false,
            closest: () => null,
            getClientRects: () => [{ width: 240, height: 120 }],
          });
          if (overlayState.enclosingDialogEl && sel.includes('dialog')) out.push(overlayState.enclosingDialogEl);
          if (overlayState.panelEl && sel.includes('dialog')) out.push(overlayState.panelEl);
          if (overlayState.innerDialog && sel.includes('dialog')) out.push(mkLayer('DIALOG', 'dialog'));
          if (overlayState.menu && sel.includes('.sh-menu')) out.push(mkLayer('DIV', 'menu'));
          if (overlayState.popover && sel.includes('.sh-popover')) out.push(mkLayer('DIV'));
          if (overlayState.selectPopup && sel.includes('.sh-pop__popup')) out.push(mkLayer('DIV'));
          if (overlayState.tooltip && sel.includes('tooltip')) out.push(mkLayer('SPAN', 'tooltip'));
          if (overlayState.confirm && sel.includes('.sh-confirm')) out.push(mkLayer('DIV'));
          return out;
        },
      },
    });
  } finally {
    globalThis.Node = prevNode;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
}

test('1) Ctrl+F synchronously focuses and selects FindBar input on commit without waiting for requestAnimationFrame (420px and 1280px)', async () => {
  for (const width of [420, 1280]) {
    await withFindViewer(async ({ scrollerEl, findBarNode, findInputNode, dispatchViewerKey }) => {
      scrollerEl.focus();
      assert.equal(globalThis.document.activeElement, scrollerEl);

      // Spy on focus/select via prototype-less element assignment by intercepting the first commit:
      // react-harness creates fresh element stubs with focus() that sets document.activeElement, so
      // check activeElement immediately after Ctrl+F while requestAnimationFrame is stubbed to a no-op!
      const openEv = await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.equal(openEv.prevented, true, `${width}px: Ctrl+F calls preventDefault`);
      assert.ok(findBarNode(), `${width}px: FindBar mounts on Ctrl+F`);
      const inputEl = findInputNode().ref.current;
      assert.ok(inputEl, `${width}px: FindBar input ref attached`);
      assert.equal(globalThis.document.activeElement, inputEl, `${width}px: FindBar input receives focus synchronously on commit without rAF`);

      // Re-triggering Ctrl+F while FindBar is already open and focus moved to scroller re-focuses and re-selects input synchronously.
      let selectCalls = 0;
      inputEl.select = () => { selectCalls += 1; };
      scrollerEl.focus();
      assert.equal(globalThis.document.activeElement, scrollerEl);

      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.equal(globalThis.document.activeElement, inputEl, `${width}px: repeat Ctrl+F synchronously restores focus to FindBar input`);
      assert.equal(selectCalls, 1, `${width}px: repeat Ctrl+F selects input text synchronously`);
    }, { width });
  }
});

test('2) Escape closes FindBar and isolates enclosing SourceReaderDialog even when focus sits outside FindBar (scroller, dialog, body)', async () => {
  for (const width of [420, 1280]) {
    await withFindViewer(async ({ scrollerEl, dialogEl, findBarNode, dispatchViewerKey, dispatchDocKey }) => {
      // Open FindBar via Ctrl+F, then move focus back to .reader-scroll (reproducing pre-focus or user-clicked-text state).
      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.ok(findBarNode(), `${width}px: FindBar is open`);
      scrollerEl.focus();

      // Escape dispatched on viewer (bubbled from .reader-scroll) closes FindBar and prevents enclosing <dialog> cancel.
      const escFromScroller = await dispatchViewerKey('Escape', { target: scrollerEl });
      assert.equal(escFromScroller.prevented, true, `${width}px: Escape from scroller prevents enclosing dialog cancel`);
      assert.equal(escFromScroller.stopped, true, `${width}px: Escape from scroller stops propagation`);
      assert.equal(findBarNode(), null, `${width}px: FindBar closes`);
      assert.equal(globalThis.document.activeElement, scrollerEl, `${width}px: focus returns to scroller`);

      // Second Escape once FindBar is closed is NOT intercepted, so enclosing SourceReaderDialog can close normally.
      const escAfterClose = await dispatchViewerKey('Escape', { target: scrollerEl });
      assert.equal(escAfterClose.prevented, false, `${width}px: Escape passes through once FindBar is closed`);

      // Re-open FindBar and dispatch document-level Escape with target on enclosing <dialog> (outside .study-document-viewer).
      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.ok(findBarNode());
      const escFromDialog = await dispatchDocKey('Escape', { target: dialogEl });
      assert.equal(escFromDialog.prevented, true, `${width}px: document Escape from enclosing dialog closes FindBar instead of closing reader`);
      assert.equal(findBarNode(), null);

      // Re-open FindBar and dispatch document-level Escape with target on document.body.
      await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
      assert.ok(findBarNode());
      const escFromBody = await dispatchDocKey('Escape', { target: globalThis.document.body });
      assert.equal(escFromBody.prevented, true, `${width}px: document Escape from body closes FindBar`);
      assert.equal(findBarNode(), null);
    }, { width });
  }
});

test('3) FindBar Escape layering: guards IME/defaultPrevented, yields to narrow drawers and overlays', async () => {
  await withFindViewer(async ({ mounted, scrollerEl, findBarNode, insideViewer, overlayState, dispatchViewerKey, dispatchDocKey }) => {
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.ok(findBarNode(), 'FindBar opens');

    // IME composition and already-prevented Escape never close FindBar.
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

    // Yields to every higher overlay above FindBar.
    for (const key of ['innerDialog', 'menu', 'popover', 'selectPopup', 'tooltip', 'confirm']) {
      overlayState[key] = true;
      const ev1 = await dispatchViewerKey('Escape', { target: scrollerEl });
      const ev2 = await dispatchDocKey('Escape', { target: scrollerEl });
      assert.equal(ev1.prevented, false, `viewer Escape yields to ${key}`);
      assert.equal(ev2.prevented, false, `document Escape yields to ${key}`);
      assert.ok(findBarNode(), `FindBar stays open while ${key} is visible`);
      overlayState[key] = false;
    }

    // Narrow drawer (目录) opened while FindBar is open takes Escape FIRST; second Escape closes FindBar.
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
    assert.equal(firstEsc.prevented, true, 'first Escape closes narrow drawer');
    assert.equal(outlinePanel(), null, 'narrow drawer closed');
    assert.ok(findBarNode(), 'FindBar stays open after closing narrow drawer');
    insideViewer.delete(overlayState.panelEl);
    overlayState.panelEl = null;

    const secondEsc = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(secondEsc.prevented, true, 'second Escape closes FindBar');
    assert.equal(findBarNode(), null, 'FindBar closed on second Escape');

    const thirdEsc = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(thirdEsc.prevented, false, 'third Escape passes through to enclosing dialog');
  }, { width: 420, enclosingDialog: true });
});

test('4) Docked DocumentViewer (no enclosing dialog): FindBar Escape stays scoped to viewer and never steals Escape from sibling panes', async () => {
  await withFindViewer(async ({ scrollerEl, findBarNode, dispatchViewerKey, dispatchDocKey }) => {
    await dispatchViewerKey('f', { ctrlKey: true, target: scrollerEl });
    assert.ok(findBarNode(), 'FindBar opens in docked viewer');

    const externalPaneEl = {
      tagName: 'TEXTAREA',
      closest: () => null,
      contains: () => false,
    };
    const outsideEsc = await dispatchDocKey('Escape', { target: externalPaneEl });
    assert.equal(outsideEsc.prevented, false, 'docked FindBar does not steal Escape from sibling pane');
    assert.ok(findBarNode(), 'FindBar remains open when Escape belongs to sibling pane');

    const insideEsc = await dispatchDocKey('Escape', { target: scrollerEl });
    assert.equal(insideEsc.prevented, true, 'Escape inside docked viewer closes FindBar');
    assert.equal(findBarNode(), null, 'FindBar closes on in-scope Escape');
  }, { width: 420, enclosingDialog: false });
});
