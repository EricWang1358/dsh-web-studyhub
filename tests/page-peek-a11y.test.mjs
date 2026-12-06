import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const rendererStubPlugin = {
  name: 'stub-peek-renderer',
  setup(builder) {
    builder.onResolve({ filter: /\/renderer\.js$/ }, () => ({
      path: 'stub-peek-renderer',
      namespace: 'peek-a11y-stub',
    }));
    builder.onLoad({ filter: /.*/, namespace: 'peek-a11y-stub' }, () => ({
      contents: `
        export const createPeekRenderer = async () => ({
          numPages: 10,
          pageSize: async () => ({ width: 600, height: 800 }),
          render: async () => ({ width: 600, height: 800, close() {} }),
          destroy() {},
        });
        export const isCancelled = () => false;
      `,
      loader: 'js',
    }));
  },
};

const ui = await loadInteractiveUi(`
  export { default as PagePeek } from './ui/document-preview/peek/PagePeek.jsx';
  export { default as Dialog } from './ui/components/Dialog.jsx';
  export { useDismiss } from './ui/components/use-dismiss.js';
  export { pushDialog, topDialog } from './ui/components/dialog-stack.js';
`, { plugins: [rendererStubPlugin] });

function makeElement(label, { contains = null, rect = { left: 200, top: 120, right: 620, bottom: 640, width: 420, height: 520 } } = {}) {
  const el = {
    label,
    isConnected: true,
    focusCalls: 0,
    style: {},
    dataset: {},
    offsetWidth: rect.width,
    clientWidth: rect.width,
    clientHeight: rect.height,
    focus() {
      el.focusCalls += 1;
      globalThis.document.activeElement = el;
    },
    contains(target) {
      if (typeof contains === 'function') return contains(target);
      return target === el;
    },
    closest: () => null,
    matches: () => false,
    getBoundingClientRect: () => ({ ...rect }),
    getClientRects: () => [{ ...rect }],
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    getAttribute: () => null,
  };
  return el;
}

async function withPeekDom(run) {
  const captureListeners = new Map();
  const bubbleListeners = new Map();
  const overlayNodes = [];
  const docBody = makeElement('document.body');
  const docRoot = makeElement('document.documentElement');

  const bucket = (map, type) => {
    let list = map.get(type);
    if (!list) { list = []; map.set(type, list); }
    return list;
  };

  await withBrowserGlobals(async () => {
    const dispatchDocEvent = (type, init = {}) => {
      const ev = {
        type,
        key: '',
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        isComposing: false,
        keyCode: 0,
        defaultPrevented: false,
        propagationStopped: false,
        target: globalThis.document.activeElement || docBody,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this.propagationStopped = true; },
        ...init,
      };
      for (const fn of [...(captureListeners.get(type) || [])]) {
        fn(ev);
      }
      if (!ev.propagationStopped) {
        for (const fn of [...(bubbleListeners.get(type) || [])]) {
          fn(ev);
        }
      }
      return ev;
    };

    await run({ dispatchDocEvent, overlayNodes, docBody, docRoot });
  }, {
    document: {
      activeElement: docBody,
      body: docBody,
      documentElement: docRoot,
      addEventListener(type, fn, capture) {
        const list = bucket(capture ? captureListeners : bubbleListeners, type);
        if (!list.includes(fn)) list.push(fn);
      },
      removeEventListener(type, fn, capture) {
        const list = bucket(capture ? captureListeners : bubbleListeners, type);
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      querySelector(sel) {
        return overlayNodes.find(n => n.matchesSelector?.(sel)) || null;
      },
      querySelectorAll(sel) {
        return overlayNodes.filter(n => n.matchesSelector?.(sel));
      },
    },
    window: {
      innerWidth: 1200,
      innerHeight: 800,
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
    },
  });
}

function makeReadyProps(overrides = {}) {
  return {
    page: 3,
    totalPages: 10,
    status: { kind: 'ok' },
    loadBytes: async () => new Uint8Array([1, 2, 3]),
    openRenderer: async () => ({
      numPages: 10,
      pageSize: async () => ({ width: 600, height: 800 }),
      render: async () => ({ width: 600, height: 800, close() {} }),
      destroy() {},
    }),
    onClose() {},
    ...overrides,
  };
}

function makeKeyEvent(key, extra = {}) {
  const ev = {
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    keyCode: key === 'Escape' ? 27 : 0,
    defaultPrevented: false,
    propagationStopped: false,
    target: { matches: () => false, isContentEditable: false },
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...extra,
  };
  return ev;
}

test('PagePeek mounts focus in useLayoutEffect and restores focus on close only when focus is inside or lost', async () => {
  const { React, mount, exports: { PagePeek, pushDialog } } = ui;

  await withPeekDom(async ({ docBody }) => {
    const opener = makeElement('peek-opener');
    opener.focus();

    let activeDuringSiblingLayout = null;
    function LayoutProbe() {
      React.useLayoutEffect(() => {
        activeDuringSiblingLayout = globalThis.document.activeElement;
      }, []);
      return null;
    }

    let show = true;
    const mounted = mount(() => (show
      ? React.createElement(React.Fragment, null,
        React.createElement(PagePeek, { page: 2, totalPages: 5, status: { kind: 'none' }, onClose() {} }),
        React.createElement(LayoutProbe),
      )
      : null));

    const panelNode = mounted.find(n => n.props?.className === 'page-peek');
    assert.ok(panelNode?.ref?.current, 'panel ref attached');
    const panelEl = panelNode.ref.current;
    assert.equal(activeDuringSiblingLayout, panelEl, 'mount focus runs in useLayoutEffect before sibling layout completes');
    assert.equal(globalThis.document.activeElement, panelEl);

    // Closing while focus is inside .page-peek restores focus to opener.
    show = false;
    mounted.rerender();
    assert.equal(globalThis.document.activeElement, opener, 'restores focus to opener when closing from inside PagePeek');

    // Re-open inside an enclosing SourceReaderDialog: closing when focus fell back to document.body still restores opener.
    const readerDialog = makeElement('SourceReaderDialog', { contains: () => true });
    const popReader = pushDialog({ dialog: readerDialog });
    try {
      opener.focus();
      show = true;
      mounted.rerender();
      globalThis.document.activeElement = docBody;
      show = false;
      mounted.rerender();
      assert.equal(globalThis.document.activeElement, opener, 'restores focus to opener inside enclosing SourceReaderDialog when activeElement is body');
    } finally {
      popReader();
    }

    // Non-modal: user moved focus to another external reader control before unmount -> MUST NOT hijack focus back to opener.
    const externalControl = makeElement('reader-paragraph-button');
    opener.focus();
    show = true;
    mounted.rerender();
    externalControl.focus();
    const openerBeforeExternalClose = opener.focusCalls;
    show = false;
    mounted.rerender();
    assert.equal(globalThis.document.activeElement, externalControl, 'unmounting after focus moved to external reader control preserves external focus');
    assert.equal(opener.focusCalls, openerBeforeExternalClose, 'opener.focus() is not called when focus is outside PagePeek');

    // onAttach -> newly opened <OriginalDialog> (higher Dialog on dialog-stack) takes focus -> MUST NOT hijack focus back to opener.
    const modalDialog = makeElement('OriginalDialog', { contains: () => false });
    const modalInput = makeElement('original-file-input');
    opener.focus();
    show = true;
    mounted.rerender();
    const popModal = pushDialog({ dialog: modalDialog });
    try {
      modalInput.focus();
      const openerBeforeModalUnmount = opener.focusCalls;
      show = false;
      mounted.rerender();
      assert.equal(globalThis.document.activeElement, modalInput, 'unmounting while a higher <Dialog> is open keeps focus inside the modal');
      assert.equal(opener.focusCalls, openerBeforeModalUnmount, 'does not rip focus back to inert opener behind <OriginalDialog>');
    } finally {
      popModal();
    }

    // Even if activeElement fell to document.body while a higher <Dialog> is on stack, PagePeek MUST NOT focus inert opener behind the modal.
    opener.focus();
    show = true;
    mounted.rerender();
    const popModal2 = pushDialog({ dialog: modalDialog });
    try {
      globalThis.document.activeElement = docBody;
      const openerBeforeBlockedBody = opener.focusCalls;
      show = false;
      mounted.rerender();
      assert.equal(opener.focusCalls, openerBeforeBlockedBody, 'blocked by higher dialog on stack even when activeElement is body');
    } finally {
      popModal2();
    }

    // Mounting PagePeek while a higher <Dialog> is already open MUST NOT steal focus out of that higher <Dialog>.
    const popPreOpenModal = pushDialog({ dialog: modalDialog });
    try {
      modalInput.focus();
      show = true;
      mounted.rerender();
      assert.equal(globalThis.document.activeElement, modalInput, 'mount does not steal focus from an already-open higher <Dialog>');
      show = false;
      mounted.rerender();
      assert.equal(globalThis.document.activeElement, modalInput, 'unmount does not steal focus from the already-open higher <Dialog>');
    } finally {
      popPreOpenModal();
    }

    mounted.unmount();
  });
});

test('PagePeek uses shared useDismiss Escape layering, preserves outside clicks, and stops Escape leaking to enclosing Dialog or SourceColumn', async () => {
  const { React, mount, exports: { PagePeek, useDismiss, pushDialog } } = ui;

  await withPeekDom(async ({ dispatchDocEvent, overlayNodes, docBody }) => {
    let peekClosed = 0;
    let tooltipClosed = 0;
    let tooltipOpen = false;

    function StackedTooltip({ open }) {
      const ref = React.useRef(null);
      useDismiss({ open, refs: ref, escapeAnywhere: true, onClose: reason => { if (reason === 'escape') tooltipClosed += 1; } });
      return open ? React.createElement('div', { ref, className: 'sh-tooltip', role: 'tooltip' }, 'tip') : null;
    }

    const mounted = mount(() => React.createElement(
      React.Fragment,
      null,
      React.createElement(PagePeek, { page: 2, totalPages: 5, status: { kind: 'none' }, onClose: () => { peekClosed += 1; } }),
      React.createElement(StackedTooltip, { open: tooltipOpen }),
    ));

    try {
      const panelEl = mounted.find(n => n.props?.className === 'page-peek').ref.current;
      const readerText = makeElement('reader-text-paragraph');

      // 1. Outside pointerdown keeps PagePeek open (non-modal side-by-side reading).
      dispatchDocEvent('pointerdown', { target: readerText });
      assert.equal(peekClosed, 0, 'outside pointerdown leaves non-modal PagePeek open');

      // 2. Escape while focus is outside .page-peek (reader text / document.body) closes PagePeek and prevents enclosing Dialog cancel.
      const readerEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: readerText });
      assert.equal(peekClosed, 1, 'Escape from reader text closes PagePeek');
      assert.equal(readerEsc.defaultPrevented, true, 'Escape calls preventDefault so enclosing SourceReaderDialog stays open');
      assert.equal(readerEsc.propagationStopped, true, 'Escape stops propagation to enclosing layers');

      const bodyEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: docBody });
      assert.equal(peekClosed, 2, 'Escape from document.body closes PagePeek');
      assert.equal(bodyEsc.defaultPrevented, true);

      // 3. IME Escape (isComposing / keyCode 229) and already-prevented Escape on document MUST NOT close PagePeek or preventDefault.
      const imeDocEsc = dispatchDocEvent('keydown', { key: 'Escape', isComposing: true, target: panelEl });
      const imeDoc229 = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 229, target: panelEl });
      dispatchDocEvent('keydown', { key: 'Escape', defaultPrevented: true, target: panelEl });
      assert.equal(peekClosed, 2, 'IME composing or defaultPrevented Escape does not close PagePeek');
      assert.equal(imeDocEsc.defaultPrevented, false, 'IME composing Escape is not prevented by PagePeek');
      assert.equal(imeDoc229.defaultPrevented, false, 'keyCode 229 Escape is not prevented by PagePeek');

      // 3b. Active sibling reader controls that own Escape (FindBar, InlineConfirm, non-empty filter input, .tr-ask, [data-inline-run], .pdf-page-bar, contentEditable) keep 1st Escape; next Escape after closing/clearing closes PagePeek.
      const makeSiblingTarget = (label, { closestMatch = null, matchesTag = false, value = '', isContentEditable = false } = {}) => ({
        ...makeElement(label),
        value,
        isContentEditable,
        closest: sel => (closestMatch && sel.includes(closestMatch) ? { label: closestMatch } : null),
        matches: sel => (matchesTag && sel.includes('input')),
      });

      const findInput = makeSiblingTarget('find-bar-input', { closestMatch: '.reader-find', matchesTag: true, value: 'graph' });
      const findEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: findInput });
      assert.equal(peekClosed, 2, 'Escape inside FindBar (.reader-find) yields to FindBar');
      assert.equal(findEsc.defaultPrevented, false, 'FindBar receives un-prevented Escape');

      const confirmBtn = makeSiblingTarget('inline-confirm-cancel', { closestMatch: '.sh-confirm' });
      const confirmEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: confirmBtn });
      assert.equal(peekClosed, 2, 'Escape inside InlineConfirm (.sh-confirm) yields to InlineConfirm');
      assert.equal(confirmEsc.defaultPrevented, false, 'InlineConfirm receives un-prevented Escape');

      const filterInput = makeSiblingTarget('outline-filter-input', { matchesTag: true, value: 'chapter 3' });
      const filterEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: filterInput });
      assert.equal(peekClosed, 2, 'Escape inside non-empty filter input yields to input clear');
      assert.equal(filterEsc.defaultPrevented, false, 'non-empty filter input receives un-prevented Escape');

      // Once the filter input is cleared (value === ''), the next Escape closes PagePeek.
      filterInput.value = '';
      const clearedFilterEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: filterInput });
      assert.equal(peekClosed, 3, '2nd Escape after clearing filter input closes PagePeek');
      assert.equal(clearedFilterEsc.defaultPrevented, true);

      // Additional sibling Escape owners (.tr-ask, [data-inline-run], .pdf-page-bar, contentEditable) also yield cleanly.
      for (const sibling of [
        makeSiblingTarget('retranslate-ask', { closestMatch: '.tr-ask' }),
        makeSiblingTarget('inline-run', { closestMatch: '[data-inline-run]' }),
        makeSiblingTarget('pdf-page-box', { closestMatch: '.pdf-page-bar' }),
        makeSiblingTarget('editable-note', { isContentEditable: true }),
      ]) {
        const siblingEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: sibling });
        assert.equal(peekClosed, 3, `Escape inside ${sibling.label} yields`);
        assert.equal(siblingEsc.defaultPrevented, false, `${sibling.label} receives un-prevented Escape`);
      }

      // 4. Stacked newer useDismiss overlay (Tooltip/Popover): 1st Escape closes top overlay only, 2nd Escape closes PagePeek.
      tooltipOpen = true;
      mounted.rerender();
      const firstLayeredEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: readerText });
      assert.equal(tooltipClosed, 1, '1st Escape closes newer stacked useDismiss overlay');
      assert.equal(peekClosed, 3, '1st Escape does not close PagePeek beneath newer overlay');
      assert.equal(firstLayeredEsc.defaultPrevented, true);

      tooltipOpen = false;
      mounted.rerender();
      const secondLayeredEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: readerText });
      assert.equal(peekClosed, 4, '2nd Escape closes PagePeek once top overlay is gone');
      assert.equal(secondLayeredEsc.defaultPrevented, true);

      // 5. Higher <Dialog> on dialog-stack.js (does not contain PagePeek): 1st Escape yields to higher Dialog, 2nd closes PagePeek.
      const higherModal = makeElement('HigherDialog', { contains: () => false });
      const popHigher = pushDialog({ dialog: higherModal });
      mounted.rerender();
      try {
        const modalEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: higherModal });
        assert.equal(peekClosed, 4, 'Escape while a higher <Dialog> is open does NOT close PagePeek');
        assert.equal(modalEsc.defaultPrevented, false, 'PagePeek yields Escape cleanly to the higher <Dialog>');
      } finally {
        popHigher();
      }
      mounted.rerender();
      const afterModalEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: readerText });
      assert.equal(peekClosed, 5, 'Escape closes PagePeek after higher <Dialog> closes');
      assert.equal(afterModalEsc.defaultPrevented, true);

      // 6. Enclosing SourceReaderDialog (contains PagePeek): Escape still closes PagePeek and prevents closing SourceReaderDialog.
      const enclosingReader = makeElement('SourceReaderDialog', { contains: target => target === panelEl });
      const popEnclosing = pushDialog({ dialog: enclosingReader });
      mounted.rerender();
      try {
        const insideReaderEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: readerText });
        assert.equal(peekClosed, 6, 'Escape closes PagePeek inside enclosing SourceReaderDialog');
        assert.equal(insideReaderEsc.defaultPrevented, true, 'prevents Escape from closing enclosing SourceReaderDialog');
      } finally {
        popEnclosing();
      }

      // 7. Open Select/Combobox popup (.sh-pop__popup:not([data-closed])) owns Escape first on both document and .page-peek.
      const openSelectPopup = { matchesSelector: sel => sel.includes('.sh-pop__popup') };
      overlayNodes.push(openSelectPopup);
      try {
        const popupDocEsc = dispatchDocEvent('keydown', { key: 'Escape', keyCode: 27, target: panelEl });
        assert.equal(peekClosed, 6, 'open Select popup owns Escape on document capture');
        assert.equal(popupDocEsc.defaultPrevented, false);

        const popupBubbleEsc = makeKeyEvent('Escape');
        mounted.find(n => n.props?.className === 'page-peek').props.onKeyDown(popupBubbleEsc);
        assert.equal(peekClosed, 6, 'open Select popup owns Escape on .page-peek bubble');
        assert.equal(popupBubbleEsc.defaultPrevented, false);
      } finally {
        overlayNodes.length = 0;
      }
    } finally {
      mounted.unmount();
    }
  });
});

test('PagePeek inside SourceColumn closes on Escape without triggering ancestor focus jump', async () => {
  const { React, mount, exports: { PagePeek } } = ui;

  await withPeekDom(async () => {
    let peekClosed = 0;
    let jumpedToQuestion = 0;

    const sourceColumnOnKeyDown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      jumpedToQuestion += 1;
    };

    const mounted = mount(() => React.createElement(
      'aside',
      { className: 'source-column', onKeyDown: sourceColumnOnKeyDown },
      React.createElement(PagePeek, { page: 1, totalPages: 4, status: { kind: 'none' }, onClose: () => { peekClosed += 1; } }),
    ));

    try {
      const peekNode = mounted.find(n => n.props?.className === 'page-peek');
      const asideNode = mounted.find(n => n.props?.className === 'source-column');

      // React bubble path from .page-peek up to SourceColumn <aside>.
      const ev = makeKeyEvent('Escape');
      peekNode.props.onKeyDown(ev);
      if (!ev.propagationStopped) asideNode.props.onKeyDown(ev);
      assert.equal(peekClosed, 1, 'PagePeek closes on Escape inside SourceColumn');
      assert.equal(ev.defaultPrevented, true);
      assert.equal(ev.propagationStopped, true);
      assert.equal(jumpedToQuestion, 0, 'SourceColumn does not steal focus back to question card');

      // IME Escape inside .page-peek must NOT close PagePeek.
      const imeEv = makeKeyEvent('Escape', { isComposing: true });
      peekNode.props.onKeyDown(imeEv);
      assert.equal(peekClosed, 1, 'IME Escape on .page-peek does not close PagePeek');
      assert.equal(imeEv.defaultPrevented, false);

      const ime229 = makeKeyEvent('Escape', { keyCode: 229 });
      peekNode.props.onKeyDown(ime229);
      assert.equal(peekClosed, 1, 'keyCode 229 Escape on .page-peek does not close PagePeek');
      assert.equal(ime229.defaultPrevented, false);
    } finally {
      mounted.unmount();
    }
  });
});

test('PagePeek onKeyDown and onGripKey ignore browser shortcuts, defaultPrevented, and IME while preserving unmodified and Shift controls', async () => {
  const { React, mount, exports: { PagePeek } } = ui;

  await withPeekDom(async () => {
    let closed = 0;
    const mounted = mount(() => React.createElement(PagePeek, makeReadyProps({ onClose: () => { closed += 1; } })));

    try {
      await mounted.flush(8);
      const getPeek = () => mounted.find(n => n.props?.className === 'page-peek');
      const getWhere = () => mounted.text(mounted.find(n => n.props?.className === 'page-peek__where'));
      const getZoom = () => mounted.text(mounted.find(n => n.props?.className === 'page-peek__zoom'));
      const getGrip = dir => mounted.find(n => String(n.props?.className || '').includes(`page-peek__grip--${dir}`));

      assert.equal(getPeek().props['data-phase'], 'ready', 'PagePeek loaded to ready phase');
      assert.equal(getWhere(), '第 3 / 10 页');
      assert.equal(getZoom(), '100%');

      const panelEl = getPeek().ref.current;
      const initialStyle = { left: panelEl.style.left, top: panelEl.style.top, width: panelEl.style.width, height: panelEl.style.height };

      // 1. Browser shortcuts, defaultPrevented, and IME in onKeyDown MUST be ignored (never prevented, never mutate state).
      const ignoredPanelKeys = [
        makeKeyEvent('0', { ctrlKey: true }),
        makeKeyEvent('0', { metaKey: true }),
        makeKeyEvent('-', { ctrlKey: true }),
        makeKeyEvent('-', { metaKey: true }),
        makeKeyEvent('=', { ctrlKey: true }),
        makeKeyEvent('=', { metaKey: true }),
        makeKeyEvent('+', { ctrlKey: true }),
        makeKeyEvent('ArrowLeft', { altKey: true }),
        makeKeyEvent('ArrowRight', { altKey: true }),
        makeKeyEvent('PageUp', { ctrlKey: true }),
        makeKeyEvent('PageDown', { metaKey: true }),
        makeKeyEvent('ArrowRight', { defaultPrevented: true }),
        makeKeyEvent('+', { defaultPrevented: true }),
        makeKeyEvent('Escape', { defaultPrevented: true }),
        makeKeyEvent('ArrowRight', { isComposing: true }),
        makeKeyEvent('ArrowLeft', { keyCode: 229 }),
        makeKeyEvent('+', { isComposing: true }),
        makeKeyEvent('-', { keyCode: 229 }),
        makeKeyEvent('0', { nativeEvent: { isComposing: true } }),
        makeKeyEvent('Escape', { isComposing: true }),
        makeKeyEvent('Escape', { keyCode: 229 }),
      ];

      for (const ev of ignoredPanelKeys) {
        const wasPrevented = ev.defaultPrevented;
        await mounted.act(() => getPeek().props.onKeyDown(ev));
        if (!wasPrevented) {
          assert.equal(ev.defaultPrevented, false, `onKeyDown must not hijack ${JSON.stringify({ key: ev.key, ctrl: ev.ctrlKey, meta: ev.metaKey, alt: ev.altKey, composing: ev.isComposing, keyCode: ev.keyCode })}`);
        }
      }
      assert.equal(getWhere(), '第 3 / 10 页', 'ignored shortcuts/IME did not change page');
      assert.equal(getZoom(), '100%', 'ignored shortcuts/IME did not change zoom');
      assert.equal(closed, 0, 'ignored Escape did not close PagePeek');

      // 2. Unmodified paging/zoom and Shift++ continue to work cleanly.
      const nextEv = makeKeyEvent('ArrowRight');
      await mounted.act(() => getPeek().props.onKeyDown(nextEv));
      assert.equal(nextEv.defaultPrevented, true);
      assert.equal(getWhere(), '第 4 / 10 页');

      const prevEv = makeKeyEvent('ArrowLeft');
      await mounted.act(() => getPeek().props.onKeyDown(prevEv));
      assert.equal(prevEv.defaultPrevented, true);
      assert.equal(getWhere(), '第 3 / 10 页');

      const shiftPlusEv = makeKeyEvent('+', { shiftKey: true });
      await mounted.act(() => getPeek().props.onKeyDown(shiftPlusEv));
      assert.equal(shiftPlusEv.defaultPrevented, true);
      assert.equal(getZoom(), '150%', 'Shift++ still zooms in');

      const minusEv = makeKeyEvent('-');
      await mounted.act(() => getPeek().props.onKeyDown(minusEv));
      assert.equal(minusEv.defaultPrevented, true);
      assert.equal(getZoom(), '100%');

      const eqEv = makeKeyEvent('=');
      await mounted.act(() => getPeek().props.onKeyDown(eqEv));
      assert.equal(eqEv.defaultPrevented, true);
      assert.equal(getZoom(), '150%');

      const zeroEv = makeKeyEvent('0');
      await mounted.act(() => getPeek().props.onKeyDown(zeroEv));
      assert.equal(zeroEv.defaultPrevented, true);
      assert.equal(getZoom(), '100%', 'unmodified 0 resets zoom to fit');

      const pageDownEv = makeKeyEvent('PageDown');
      await mounted.act(() => getPeek().props.onKeyDown(pageDownEv));
      assert.equal(pageDownEv.defaultPrevented, true);
      assert.equal(getWhere(), '第 4 / 10 页', 'unmodified PageDown advances page');

      const pageUpEv = makeKeyEvent('PageUp');
      await mounted.act(() => getPeek().props.onKeyDown(pageUpEv));
      assert.equal(pageUpEv.defaultPrevented, true);
      assert.equal(getWhere(), '第 3 / 10 页', 'unmodified PageUp goes back one page');

      const editableEv = makeKeyEvent('ArrowRight', { target: { matches: () => false, isContentEditable: true } });
      await mounted.act(() => getPeek().props.onKeyDown(editableEv));
      assert.equal(editableEv.defaultPrevented, false, 'contentEditable target is not hijacked');
      assert.equal(getWhere(), '第 3 / 10 页');

      // 3. Browser shortcuts, defaultPrevented, and IME on resize grips MUST be ignored.
      const seGrip = getGrip('se');
      const nwGrip = getGrip('nw');
      assert.ok(seGrip && nwGrip, 'both resize grips rendered in ready phase');

      const ignoredGripKeys = [
        makeKeyEvent('ArrowLeft', { altKey: true }),
        makeKeyEvent('ArrowRight', { altKey: true }),
        makeKeyEvent('ArrowUp', { ctrlKey: true }),
        makeKeyEvent('ArrowDown', { metaKey: true }),
        makeKeyEvent('ArrowRight', { defaultPrevented: true }),
        makeKeyEvent('ArrowLeft', { isComposing: true }),
        makeKeyEvent('ArrowDown', { keyCode: 229 }),
        makeKeyEvent('ArrowUp', { nativeEvent: { isComposing: true } }),
      ];

      for (const ev of ignoredGripKeys) {
        const wasPrevented = ev.defaultPrevented;
        seGrip.props.onKeyDown(ev);
        nwGrip.props.onKeyDown(ev);
        if (!wasPrevented) {
          assert.equal(ev.defaultPrevented, false, `onGripKey must not hijack ${JSON.stringify({ key: ev.key, ctrl: ev.ctrlKey, meta: ev.metaKey, alt: ev.altKey, composing: ev.isComposing, keyCode: ev.keyCode })}`);
        }
      }
      assert.deepEqual(
        { left: panelEl.style.left, top: panelEl.style.top, width: panelEl.style.width, height: panelEl.style.height },
        initialStyle,
        'ignored grip keys did not resize panel',
      );

      // 4. Unmodified ArrowRight (24px) and Shift+ArrowRight (64px coarse) still resize cleanly.
      const widthBefore = parseInt(panelEl.style.width, 10);
      const stepEv = makeKeyEvent('ArrowRight');
      seGrip.props.onKeyDown(stepEv);
      assert.equal(stepEv.defaultPrevented, true);
      assert.equal(stepEv.propagationStopped, true);
      assert.equal(parseInt(panelEl.style.width, 10), widthBefore + 24, 'unmodified ArrowRight resizes by 24px');

      const coarseEv = makeKeyEvent('ArrowRight', { shiftKey: true });
      seGrip.props.onKeyDown(coarseEv);
      assert.equal(coarseEv.defaultPrevented, true);
      assert.equal(coarseEv.propagationStopped, true);
      assert.equal(parseInt(panelEl.style.width, 10), widthBefore + 24 + 64, 'Shift+ArrowRight resizes by 64px');
    } finally {
      mounted.unmount();
    }
  });
});
