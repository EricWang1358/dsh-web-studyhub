import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';
import { TOUR_STEPS, tourKeyAction } from '../ui/tour/steps.js';

const noop = () => {};

function makeEl(label, opts = {}) {
  const {
    tagName = 'DIV',
    attrs = {},
    disabled = false,
    hidden = false,
    tabIndex,
    isContentEditable = false,
    visible = true,
    contains = null,
    closest = null,
    querySelectorAll = null,
    matchesSelector = null,
    rect = { left: 40, top: 40, right: 240, bottom: 80, width: 200, height: 40 },
    style = {},
    computedStyle = null,
    compareDocumentPosition = null,
  } = opts;
  const attrMap = new Map(Object.entries(attrs));
  const styleProps = new Map();
  const el = {
    label,
    tagName,
    disabled,
    hidden,
    isContentEditable,
    isConnected: true,
    focusCalls: 0,
    style: {
      ...style,
      getPropertyValue: (k) => styleProps.get(k) || '',
      setProperty: (k, v) => { styleProps.set(k, String(v)); },
      removeProperty: (k) => { styleProps.delete(k); },
    },
    dataset: {},
    offsetWidth: rect.width,
    offsetHeight: rect.height,
    clientWidth: rect.width,
    clientHeight: rect.height,
    classList: {
      contains: (cls) => String(attrMap.get('class') || '').split(/\s+/).includes(cls),
    },
    ...(tabIndex !== undefined ? { tabIndex } : {}),
    focus(options) {
      el.focusCalls += 1;
      el.lastFocusOptions = options;
      if (globalThis.document) globalThis.document.activeElement = el;
    },
    getAttribute(name) {
      return attrMap.has(name) ? String(attrMap.get(name)) : null;
    },
    hasAttribute(name) {
      return attrMap.has(name);
    },
    setAttribute(name, value) {
      attrMap.set(name, String(value));
    },
    removeAttribute(name) {
      attrMap.delete(name);
    },
    contains(target) {
      if (typeof contains === 'function') return contains(target, el);
      return target === el;
    },
    closest(sel) {
      if (typeof closest === 'function') return closest(sel, el);
      return null;
    },
    querySelector: () => null,
    querySelectorAll(sel) {
      if (typeof querySelectorAll === 'function') return querySelectorAll(sel, el);
      return [];
    },
    matchesSelector(sel) {
      if (typeof matchesSelector === 'function') return matchesSelector(sel, el);
      return false;
    },
    getBoundingClientRect: () => ({ ...rect }),
    getClientRects: () => (visible ? [{ ...rect }] : []),
    ...(computedStyle ? { _computedStyle: computedStyle } : {}),
    ...(compareDocumentPosition ? { compareDocumentPosition } : {}),
    addEventListener: noop,
    removeEventListener: noop,
  };
  return el;
}

function makeKeyEvent(key, extra = {}) {
  return {
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    isComposing: false,
    keyCode: key === 'Escape' ? 27 : key === 'Tab' ? 9 : 0,
    defaultPrevented: false,
    propagationStopped: false,
    target: extra.target ?? makeEl('event-target'),
    nativeEvent: extra.nativeEvent || {},
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...extra,
  };
}

async function withTourDom(run) {
  const captureListeners = new Map();
  const bubbleListeners = new Map();
  const overlayNodes = [];
  const docBody = makeEl('document.body', { tagName: 'BODY' });
  const docRoot = makeEl('document.documentElement', { tagName: 'HTML' });

  const bucket = (map, type) => {
    let list = map.get(type);
    if (!list) { list = []; map.set(type, list); }
    return list;
  };

  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = noop;

  try {
    await withBrowserGlobals(async () => {
      const dispatchDocKey = (key, extra = {}) => {
        const ev = makeKeyEvent(key, {
          target: extra.target ?? globalThis.document.activeElement ?? docBody,
          ...extra,
        });
        for (const fn of [...(captureListeners.get('keydown') || [])]) {
          fn(ev);
          if (ev.propagationStopped) return ev;
        }
        for (const fn of [...(bubbleListeners.get('keydown') || [])]) {
          fn(ev);
          if (ev.propagationStopped) return ev;
        }
        return ev;
      };

      await run({ dispatchDocKey, overlayNodes, docBody, docRoot });
    }, {
      document: {
        activeElement: docBody,
        body: docBody,
        documentElement: docRoot,
        addEventListener(type, fn, opts) {
          const cap = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
          const list = bucket(cap ? captureListeners : bubbleListeners, type);
          if (!list.includes(fn)) list.push(fn);
        },
        removeEventListener(type, fn, opts) {
          const cap = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
          const list = bucket(cap ? captureListeners : bubbleListeners, type);
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        },
        querySelector(sel) {
          return overlayNodes.find((n) => n.matchesSelector?.(sel)) || null;
        },
        querySelectorAll(sel) {
          return overlayNodes.filter((n) => n.matchesSelector?.(sel));
        },
      },
      getComputedStyle(node) {
        return node?._computedStyle || { zoom: '1', overflowY: 'auto', display: 'block', visibility: 'visible' };
      },
    });
  } finally {
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCancel;
  }
}

const ui = await loadInteractiveUi(`
  export { default as Tour, TourPopover } from './ui/tour/Tour.jsx';
  export { pushDialog } from './ui/components/dialog-stack.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

test('1. focus-trap helper filters visible tabbable controls and traps Tab/Shift+Tab cleanly', async () => {
  const { focusableIn, trapTabInContainer } = await import('../ui/components/focus-trap.js');

  await withTourDom(async ({ docBody }) => {
    const firstBtn = makeEl('first-btn', { tagName: 'BUTTON', tabIndex: 0 });
    const midBtn = makeEl('mid-btn', { tagName: 'BUTTON', tabIndex: 0 });
    const lastBtn = makeEl('last-btn', { tagName: 'BUTTON', tabIndex: 0 });
    const disabledBtn = makeEl('disabled-btn', { tagName: 'BUTTON', disabled: true, attrs: { disabled: '' } });
    const negTabBtn = makeEl('neg-tab', { tagName: 'BUTTON', tabIndex: -1, attrs: { tabindex: '-1' } });
    const hiddenBtn = makeEl('hidden-btn', { tagName: 'BUTTON', hidden: true });
    const inertBtn = makeEl('inert-btn', { tagName: 'BUTTON', closest: (sel) => (sel.includes('[inert]') ? {} : null) });
    const displayNoneBtn = makeEl('display-none', { tagName: 'BUTTON', computedStyle: { display: 'none', visibility: 'visible' } });
    const visHiddenBtn = makeEl('vis-hidden', { tagName: 'BUTTON', computedStyle: { display: 'block', visibility: 'hidden' } });
    const zeroRectBtn = makeEl('zero-rect', { tagName: 'BUTTON', visible: false });
    const closedDetails = { open: false, parentElement: null, closest: (sel) => (sel === 'details' ? closedDetails : null) };
    const collapsedChild = makeEl('collapsed-child', {
      tagName: 'BUTTON',
      closest: (sel) => (sel === 'details' ? closedDetails : null),
    });
    const summaryEl = makeEl('summary-el', {
      tagName: 'SUMMARY',
      closest: (sel) => (sel === 'details' ? closedDetails : sel === 'summary' ? summaryEl : null),
    });
    summaryEl.parentElement = closedDetails;
    const innerDetails = { open: false, parentElement: closedDetails, closest: (sel) => (sel === 'details' ? innerDetails : null) };
    const nestedSummary = makeEl('nested-summary', {
      tagName: 'SUMMARY',
      closest: (sel) => (sel === 'details' ? innerDetails : sel === 'summary' ? nestedSummary : null),
    });
    nestedSummary.parentElement = innerDetails;
    const closedFocusableDetails = makeEl('focusable-details', {
      tagName: 'DETAILS',
      tabIndex: 0,
      closest: (sel) => (sel === 'details' ? closedFocusableDetails : null),
    });
    closedFocusableDetails.open = false;
    closedFocusableDetails.parentElement = null;
    const fieldsetDisabledBtn = makeEl('fieldset-disabled-btn', { tagName: 'BUTTON', tabIndex: 0 });
    fieldsetDisabledBtn.matches = (sel) => sel === ':disabled';

    const allCandidates = [
      firstBtn, disabledBtn, fieldsetDisabledBtn, negTabBtn, hiddenBtn, inertBtn, displayNoneBtn,
      visHiddenBtn, zeroRectBtn, collapsedChild, summaryEl, nestedSummary, closedFocusableDetails, midBtn, lastBtn,
    ];
    const container = makeEl('modal-card', {
      tabIndex: -1,
      querySelectorAll: () => allCandidates,
      contains: (target) => target === container || allCandidates.includes(target),
    });

    assert.deepEqual(focusableIn(container), [firstBtn, summaryEl, closedFocusableDetails, midBtn, lastBtn]);

    // Tab on last -> wraps to first.
    lastBtn.focus();
    const wrapFwd = makeKeyEvent('Tab');
    assert.equal(trapTabInContainer(wrapFwd, container), true);
    assert.equal(wrapFwd.defaultPrevented, true);
    assert.equal(globalThis.document.activeElement, firstBtn);

    // Shift+Tab on first -> wraps to last.
    firstBtn.focus();
    const wrapBack = makeKeyEvent('Tab', { shiftKey: true });
    assert.equal(trapTabInContainer(wrapBack, container), true);
    assert.equal(wrapBack.defaultPrevented, true);
    assert.equal(globalThis.document.activeElement, lastBtn);

    // Tab on middle control -> native browser Tab proceeds untouched.
    midBtn.focus();
    const midTab = makeKeyEvent('Tab');
    assert.equal(trapTabInContainer(midTab, container), false);
    assert.equal(midTab.defaultPrevented, false);

    // Focus outside container -> Tab pulls into first, Shift+Tab pulls into last.
    globalThis.document.activeElement = docBody;
    const pullFwd = makeKeyEvent('Tab');
    assert.equal(trapTabInContainer(pullFwd, container), true);
    assert.equal(pullFwd.defaultPrevented, true);
    assert.equal(globalThis.document.activeElement, firstBtn);

    container.focus();
    const pullBack = makeKeyEvent('Tab', { shiftKey: true });
    assert.equal(trapTabInContainer(pullBack, container), true);
    assert.equal(pullBack.defaultPrevented, true);
    assert.equal(globalThis.document.activeElement, lastBtn);

    // Modified Tab (Ctrl/Meta/Alt) is ignored.
    lastBtn.focus();
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const modTab = makeKeyEvent('Tab', mod);
      assert.equal(trapTabInContainer(modTab, container), false);
      assert.equal(modTab.defaultPrevented, false);
    }

    // Empty container -> prevents Tab escape and focuses container itself.
    const emptyContainer = makeEl('empty-card', { tabIndex: -1, querySelectorAll: () => [] });
    globalThis.document.activeElement = docBody;
    const emptyTab = makeKeyEvent('Tab');
    assert.equal(trapTabInContainer(emptyTab, emptyContainer), true);
    assert.equal(emptyTab.defaultPrevented, true);
    assert.equal(globalThis.document.activeElement, emptyContainer);
  });
});

test('2. tourKeyAction guards null events, defaultPrevented, and CJK IME composition', () => {
  assert.equal(tourKeyAction(null), null);
  assert.equal(tourKeyAction(undefined), null);
  assert.equal(tourKeyAction({ key: 'Escape', defaultPrevented: true }), null);
  assert.equal(tourKeyAction({ key: 'ArrowRight', defaultPrevented: true }), null);
  assert.equal(tourKeyAction({ key: 'Escape', isComposing: true }), null);
  assert.equal(tourKeyAction({ key: 'ArrowRight', isComposing: true }), null);
  assert.equal(tourKeyAction({ key: 'ArrowLeft', nativeEvent: { isComposing: true } }), null);
  assert.equal(tourKeyAction({ key: 'Escape', keyCode: 229 }), null);
  assert.equal(tourKeyAction({ key: 'ArrowRight', nativeEvent: { keyCode: 229 } }), null);
  assert.equal(tourKeyAction({ key: 'ArrowRight' }), 'next');
  assert.equal(tourKeyAction({ key: 'ArrowLeft' }), 'back');
  assert.equal(tourKeyAction({ key: 'Escape' }), 'close');
});

test('3. Centred tour step sets aria-modal="true" and traps Tab (respecting tooltips vs blocking overlays); anchored step stays non-modal', async () => {
  const { React, mount, exports: { Tour, setUiLanguage } } = ui;
  setUiLanguage('zh');
  const welcome = TOUR_STEPS.find((s) => s.id === 'welcome');
  const nav = TOUR_STEPS.find((s) => s.id === 'nav');

  await withTourDom(async ({ dispatchDocKey, overlayNodes, docBody }) => {
    const appRoot = makeEl('study-app');
    let stepId = 'welcome';
    const mounted = mount(() => React.createElement(Tour, {
      steps: [welcome, nav],
      stepId,
      rootRef: { current: appRoot },
      sampleLoaded: true,
      onEnter: noop,
      onMove: noop,
      onClose: noop,
      onFinish: noop,
    }));

    try {
      const dialogNode = () => mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog');
      assert.equal(dialogNode().props['aria-modal'], 'true', 'centred step must set aria-modal="true"');

      const popoverEl = dialogNode().ref.current;
      const closeBtn = makeEl('tour-close', { tagName: 'BUTTON', tabIndex: 0 });
      const skipBtn = makeEl('tour-skip', { tagName: 'BUTTON', tabIndex: 0 });
      const nextBtn = makeEl('tour-next', { tagName: 'BUTTON', tabIndex: 0 });
      const buttons = [closeBtn, skipBtn, nextBtn];
      popoverEl.querySelectorAll = () => buttons;
      popoverEl.contains = (target) => target === popoverEl || buttons.includes(target);
      popoverEl.getClientRects = () => [{ left: 100, top: 100, right: 460, bottom: 320, width: 360, height: 220 }];

      // Tab from last button wraps to first.
      nextBtn.focus();
      const wrapFwd = dispatchDocKey('Tab');
      assert.equal(wrapFwd.defaultPrevented, true, 'Tab at last button wraps inside centred Tour');
      assert.equal(globalThis.document.activeElement, closeBtn);

      // Shift+Tab from first button wraps to last.
      closeBtn.focus();
      const wrapBack = dispatchDocKey('Tab', { shiftKey: true });
      assert.equal(wrapBack.defaultPrevented, true, 'Shift+Tab at first button wraps inside centred Tour');
      assert.equal(globalThis.document.activeElement, nextBtn);

      // Tab when focus escaped to background pulls focus back into first button.
      globalThis.document.activeElement = docBody;
      const pulled = dispatchDocKey('Tab');
      assert.equal(pulled.defaultPrevented, true, 'Tab from outside pulls focus into centred Tour');
      assert.equal(globalThis.document.activeElement, closeBtn);

      // Visible Tooltip (even with .sh-popover class, as Tooltip.jsx renders) does NOT disable Tab trap.
      const tooltipEl = makeEl('open-tooltip', {
        tagName: 'SPAN',
        attrs: { role: 'tooltip', class: 'sh-popover sh-tooltip' },
        matchesSelector: (sel) => sel.includes('[role="tooltip"]') || sel.includes('.sh-popover'),
      });
      overlayNodes.push(tooltipEl);
      nextBtn.focus();
      const tabWithTooltip = dispatchDocKey('Tab');
      assert.equal(tabWithTooltip.defaultPrevented, true, 'Tab trap stays active while a Tooltip is visible');
      assert.equal(globalThis.document.activeElement, closeBtn);
      overlayNodes.length = 0;

      // Visible blocking overlay (.sh-menu / .sh-pop__popup / inner dialog[open]) yields Tab to that overlay.
      const blockingCases = [
        makeEl('open-menu', { attrs: { class: 'sh-menu' }, matchesSelector: (sel) => sel.includes('.sh-menu') }),
        makeEl('open-select', { attrs: { class: 'sh-pop__popup' }, matchesSelector: (sel) => sel.includes('.sh-pop__popup') }),
        makeEl('inner-dialog', { tagName: 'DIALOG', attrs: { open: '' }, matchesSelector: (sel) => sel.includes('dialog[open]') }),
      ];
      for (const blocker of blockingCases) {
        overlayNodes.push(blocker);
        nextBtn.focus();
        const ev = dispatchDocKey('Tab');
        assert.equal(ev.defaultPrevented, false, `Tab trap yields to blocking overlay ${blocker.label}`);
        overlayNodes.length = 0;
      }

      // Anchored step: aria-modal="false" and Tab is NOT trapped.
      stepId = 'nav';
      mounted.rerender();
      assert.equal(dialogNode().props['aria-modal'], 'false', 'anchored spotlight step keeps aria-modal="false"');
      const anchoredEl = dialogNode().ref.current;
      anchoredEl.querySelectorAll = () => buttons;
      anchoredEl.contains = (target) => target === anchoredEl || buttons.includes(target);
      nextBtn.focus();
      const anchoredTab = dispatchDocKey('Tab');
      assert.equal(anchoredTab.defaultPrevented, false, 'anchored spotlight step does not trap Tab');
    } finally {
      mounted.unmount();
    }
  });
});

test('4. Escape inside portalled top.dialog (SourceReaderDialog) closes Tour and prevents enclosing dialog cancel, while yielding to other dialogs and editable inputs', async () => {
  const { React, mount, exports: { Tour, pushDialog, setUiLanguage } } = ui;
  setUiLanguage('zh');
  const docStep = TOUR_STEPS.find((s) => s.id === 'document');

  await withTourDom(async ({ dispatchDocKey, overlayNodes, docRoot }) => {
    const appRoot = makeEl('study-app');
    let readerDialog = null;
    const readerToolBtn = makeEl('source-tools-btn', {
      tagName: 'BUTTON',
      closest: (sel) => (sel.includes('dialog') ? readerDialog : null),
    });
    const readerInput = makeEl('reader-find-input', {
      tagName: 'INPUT',
      closest: (sel) => (sel.includes('input') ? readerInput : sel.includes('dialog') ? readerDialog : null),
    });
    const otherDialog = makeEl('other-modal-dialog', { tagName: 'DIALOG', attrs: { open: '' } });
    const otherDialogBtn = makeEl('other-dialog-btn', {
      tagName: 'BUTTON',
      closest: (sel) => (sel.includes('dialog') ? otherDialog : null),
    });
    const hostComposer = makeEl('host-chat-composer', { tagName: 'DIV' });

    let popoverEl = null;
    readerDialog = makeEl('SourceReaderDialog', {
      tagName: 'DIALOG',
      attrs: { open: '' },
      contains: (target) => target === readerDialog || target === readerToolBtn || target === readerInput || target === popoverEl,
      matchesSelector: (sel) => sel.includes('dialog[open]'),
    });
    overlayNodes.push(readerDialog);

    const closedReasons = [];
    const popDialog = pushDialog({ dialog: readerDialog });
    const mounted = mount(() => React.createElement(Tour, {
      steps: [docStep],
      stepId: 'document',
      rootRef: { current: appRoot },
      sampleLoaded: true,
      onEnter: noop,
      onMove: noop,
      onClose: (reason) => closedReasons.push(reason),
      onFinish: noop,
    }));

    try {
      const dialogNode = mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog');
      popoverEl = dialogNode.ref.current;
      popoverEl.getClientRects = () => [{ left: 100, top: 100, right: 460, bottom: 320, width: 360, height: 220 }];

      // Focus sits inside enclosing SourceReaderDialog outside TourPopover -> Escape pauses Tour and stops propagation + prevents default.
      readerToolBtn.focus();
      const escInReader = dispatchDocKey('Escape');
      assert.equal(escInReader.defaultPrevented, true, 'Escape inside enclosing top.dialog calls preventDefault so <dialog> stays open');
      assert.equal(escInReader.propagationStopped, true, 'Escape inside enclosing top.dialog stops propagation');
      assert.deepEqual(closedReasons, ['escape']);

      // Focus inside editable input in top.dialog -> yields.
      readerInput.focus();
      const escInInput = dispatchDocKey('Escape');
      assert.equal(escInInput.defaultPrevented, false);
      assert.equal(closedReasons.length, 1);

      // Focus inside a DIFFERENT dialog that does not contain TourPopover -> yields.
      otherDialogBtn.focus();
      const escInOtherDialog = dispatchDocKey('Escape');
      assert.equal(escInOtherDialog.defaultPrevented, false);
      assert.equal(closedReasons.length, 1);

      // Focus outside appRoot and outside top.dialog (e.g. host chat) -> yields.
      hostComposer.focus();
      const escOutside = dispatchDocKey('Escape');
      assert.equal(escOutside.defaultPrevented, false);
      assert.equal(closedReasons.length, 1);

      // Focus on documentElement -> closes Tour.
      globalThis.document.activeElement = docRoot;
      const escOnRoot = dispatchDocKey('Escape');
      assert.equal(escOnRoot.defaultPrevented, true);
      assert.equal(escOnRoot.propagationStopped, true);
      assert.deepEqual(closedReasons, ['escape', 'escape']);
    } finally {
      mounted.unmount();
      popDialog();
    }
  });
});

test('5. Escape yields to visible tooltips and overlays above Tour on both TourPopover.onKeyDown and document keydown', async () => {
  const { React, mount, exports: { Tour, setUiLanguage } } = ui;
  setUiLanguage('zh');
  const welcome = TOUR_STEPS.find((s) => s.id === 'welcome');

  await withTourDom(async ({ dispatchDocKey, overlayNodes, docBody }) => {
    const appRoot = makeEl('study-app');
    const closedReasons = [];
    const mounted = mount(() => React.createElement(Tour, {
      steps: [welcome],
      stepId: 'welcome',
      rootRef: { current: appRoot },
      sampleLoaded: true,
      onEnter: noop,
      onMove: noop,
      onClose: (reason) => closedReasons.push(reason),
      onFinish: noop,
    }));

    try {
      const dialogNode = () => mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog');
      const popoverEl = dialogNode().ref.current;
      popoverEl.getClientRects = () => [{ left: 100, top: 100, right: 460, bottom: 320, width: 360, height: 220 }];

      const overlays = [
        makeEl('tooltip-with-popover', {
          tagName: 'SPAN',
          attrs: { role: 'tooltip', class: 'sh-popover sh-tooltip' },
          matchesSelector: (sel) => sel.includes('[role="tooltip"]') || sel.includes('.sh-popover'),
        }),
        makeEl('standalone-tooltip', {
          tagName: 'DIV',
          attrs: { role: 'tooltip' },
          matchesSelector: (sel) => sel.includes('[role="tooltip"]'),
        }),
        makeEl('popover-panel', { attrs: { class: 'sh-popover' }, matchesSelector: (sel) => sel.includes('.sh-popover') }),
        makeEl('menu-panel', { attrs: { class: 'sh-menu' }, matchesSelector: (sel) => sel.includes('.sh-menu') }),
        makeEl('select-popup', { attrs: { class: 'sh-pop__popup' }, matchesSelector: (sel) => sel.includes('.sh-pop__popup') }),
        makeEl('shortcut-sheet', { attrs: { class: 'shortcut-sheet' }, matchesSelector: (sel) => sel.includes('.shortcut-sheet') }),
        makeEl('inline-confirm', { attrs: { class: 'sh-confirm' }, matchesSelector: (sel) => sel.includes('.sh-confirm') }),
      ];

      for (const layer of overlays) {
        overlayNodes.push(layer);
        globalThis.document.activeElement = docBody;

        const docEsc = dispatchDocKey('Escape');
        assert.equal(docEsc.defaultPrevented, false, `document Escape yields to ${layer.label}`);

        const popEsc = makeKeyEvent('Escape', { target: popoverEl });
        dialogNode().props.onKeyDown(popEsc);
        assert.equal(popEsc.defaultPrevented, false, `TourPopover onKeyDown yields to ${layer.label}`);
        assert.equal(closedReasons.length, 0, `${layer.label} prevents Tour double-dismiss`);

        overlayNodes.length = 0;
      }

      // Decorative aria-hidden point tooltip (.sh-popover.sh-tooltip.sh-tooltip--point) and visibility:hidden popover MUST NOT block Escape.
      const nonBlockingLayers = [
        makeEl('decorative-point-tooltip', {
          tagName: 'SPAN',
          attrs: { class: 'sh-popover sh-tooltip sh-tooltip--point', 'aria-hidden': 'true' },
          matchesSelector: (sel) => sel.includes('.sh-popover'),
        }),
        makeEl('visibility-hidden-popover', {
          tagName: 'DIV',
          attrs: { class: 'sh-popover' },
          computedStyle: { display: 'block', visibility: 'hidden' },
          matchesSelector: (sel) => sel.includes('.sh-popover'),
        }),
      ];
      for (const nonBlocking of nonBlockingLayers) {
        overlayNodes.push(nonBlocking);
        globalThis.document.activeElement = docBody;
        const countBefore = closedReasons.length;
        const docEsc = dispatchDocKey('Escape');
        assert.equal(docEsc.defaultPrevented, true, `document Escape ignores non-blocking ${nonBlocking.label}`);
        assert.equal(closedReasons.length, countBefore + 1);

        const popEsc = makeKeyEvent('Escape', { target: popoverEl });
        dialogNode().props.onKeyDown(popEsc);
        assert.equal(popEsc.defaultPrevented, true, `TourPopover onKeyDown ignores non-blocking ${nonBlocking.label}`);
        assert.equal(closedReasons.length, countBefore + 2);
        overlayNodes.length = 0;
      }

      // Already defaultPrevented Escape on TourPopover.onKeyDown must be ignored.
      const beforePrePrevented = closedReasons.length;
      const prePrevented = makeKeyEvent('Escape', { target: popoverEl, defaultPrevented: true });
      dialogNode().props.onKeyDown(prePrevented);
      assert.equal(prePrevented.propagationStopped, false);
      assert.equal(closedReasons.length, beforePrePrevented);

      // Same Escape event through TourPopover.onKeyDown then native document bubble: closes ONCE and calls nativeEvent.stopPropagation().
      let nativeStopped = false;
      const beforeSingle = closedReasons.length;
      const cleanPopEsc = makeKeyEvent('Escape', {
        target: popoverEl,
        nativeEvent: { stopPropagation() { nativeStopped = true; } },
      });
      dialogNode().props.onKeyDown(cleanPopEsc);
      assert.equal(cleanPopEsc.defaultPrevented, true);
      assert.equal(cleanPopEsc.propagationStopped, true);
      assert.equal(nativeStopped, true, 'TourPopover.onKeyDown stops native DOM propagation to document/window');
      // Even if a test or host dispatches the same defaultPrevented event on document, Tour does not double-close.
      dispatchDocKey('Escape', { target: popoverEl, defaultPrevented: cleanPopEsc.defaultPrevented });
      assert.equal(closedReasons.length, beforeSingle + 1, 'Escape inside TourPopover closes Tour exactly once');
    } finally {
      mounted.unmount();
    }
  });
});

test('6. CJK IME composition (isComposing / keyCode 229) is guarded on TourPopover.onKeyDown and document keydown', async () => {
  const { React, mount, exports: { Tour, setUiLanguage } } = ui;
  setUiLanguage('zh');
  const steps = TOUR_STEPS.slice(0, 3);

  await withTourDom(async ({ dispatchDocKey, docBody }) => {
    const appRoot = makeEl('study-app');
    const calls = [];
    const mounted = mount(() => React.createElement(Tour, {
      steps,
      stepId: steps[1].id,
      rootRef: { current: appRoot },
      sampleLoaded: true,
      onEnter: noop,
      onMove: (dir) => calls.push(`move:${dir}`),
      onClose: (reason) => calls.push(`close:${reason}`),
      onFinish: () => calls.push('finish'),
    }));

    try {
      const dialogNode = mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog');
      const popoverEl = dialogNode.ref.current;
      globalThis.document.activeElement = docBody;

      const imeVariants = [
        { isComposing: true },
        { nativeEvent: { isComposing: true } },
        { keyCode: 229 },
        { nativeEvent: { keyCode: 229 } },
      ];

      for (const ime of imeVariants) {
        const docEsc = dispatchDocKey('Escape', ime);
        assert.equal(docEsc.defaultPrevented, false);

        for (const key of ['Escape', 'ArrowRight', 'ArrowLeft']) {
          const popEv = makeKeyEvent(key, { target: popoverEl, ...ime });
          dialogNode.props.onKeyDown(popEv);
          assert.equal(popEv.defaultPrevented, false, `TourPopover must ignore IME ${key}`);
        }
      }
      assert.deepEqual(calls, [], 'IME events must trigger zero tour moves or closes');
    } finally {
      mounted.unmount();
    }
  });
});
