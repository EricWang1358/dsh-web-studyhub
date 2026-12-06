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
    documentId: 'doc-narrow-a11y',
    id: 'doc-narrow-a11y',
    revision: 'r1',
    format: 'pdf',
    originalAvailable: false,
    title: 'Algorithms.pdf',
    filename: 'Algorithms.pdf',
    sources: Array.from({ length: pages }, (_, i) => ({
      id: `p${i + 1}`,
      text: `Page ${i + 1} algorithms content.`,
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
    if (action === 'bank.decks.list') return { decks: [{ id: 'd1', title: 'Algorithms' }] };
    if (action === 'snapshot') return { decks: [{ id: 'd1', title: 'Algorithms' }], settings: {} };
    return {};
  };
}

function makeFocusableEl(label, {
  disabled = false,
  tabIndex = 0,
  hidden = false,
  inert = false,
  collapsedDetails = false,
  dialogClosest = () => null,
} = {}) {
  const el = {
    label,
    disabled,
    tabIndex,
    hidden,
    isConnected: true,
    hasAttribute: (attr) => (attr === 'disabled' ? disabled : attr === 'hidden' ? hidden : false),
    getAttribute: (attr) => (attr === 'tabindex' ? String(tabIndex) : null),
    closest: (sel) => {
      if (sel.includes('[hidden]') && hidden) return el;
      if (sel.includes('[inert]') && inert) return el;
      if (sel === 'details' && collapsedDetails) return { open: false };
      if (sel.includes('dialog')) return dialogClosest();
      return null;
    },
    getClientRects: () => (hidden ? [] : [{ width: 100, height: 24 }]),
    focus() { globalThis.document.activeElement = el; },
    compareDocumentPosition: () => 0,
  };
  return el;
}

async function withNarrowViewer(run, { language = 'zh', initialWidth = 420, pages = 3, viewerProps = {}, wrap = null } = {}) {
  const { React, mount, exports: { DocumentViewer, ToastContext, setUiLanguage } } = interactiveViewer;
  const docListeners = new Set();
  const resizeObservers = [];
  const overlayState = {
    enclosingDialog: null,
    innerDialog: false,
    selectPopup: false,
    popover: false,
    tooltip: false,
    panelEl: null,
  };
  const prevNode = globalThis.Node;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.Node = { DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};

  try {
    await withBrowserGlobals(async () => {
      globalThis.ResizeObserver = class FakeResizeObserver {
        constructor(cb) { this.cb = cb; this.targets = new Set(); resizeObservers.push(this); }
        observe(target) { this.targets.add(target); }
        disconnect() { this.targets.clear(); }
      };
      setUiLanguage(language);
      const doc = makeDoc(pages);
      const call = makeCall(doc);
      const data = { root: 'lib-1', decks: [{ id: 'd1', title: 'Algorithms' }], sources: doc.sources, model: { ready: true } };
      const toast = { show() {}, dismiss() {} };
      const mounted = mount(() => {
        const viewerEl = React.createElement(DocumentViewer, {
          source: doc.sources[0],
          call,
          data,
          ...viewerProps,
        });
        return React.createElement(
          ToastContext.Provider,
          { value: toast },
          wrap ? wrap(React, viewerEl) : viewerEl,
        );
      });

      try {
        await mounted.flush(8);

        const setWidth = async (width) => {
          const viewerNode = mounted.find((n) => String(n.props?.className || '').includes('study-document-viewer'));
          assert.ok(viewerNode?.ref?.current, 'viewer root ref attached');
          viewerNode.ref.current.clientWidth = width;
          await mounted.act(() => {
            for (const obs of resizeObservers) {
              if (obs.targets.has(viewerNode.ref.current)) obs.cb();
            }
          });
        };

        await setWidth(initialWidth);

        const dispatchDocKey = (key, {
          shiftKey = false,
          altKey = false,
          ctrlKey = false,
          metaKey = false,
          isComposing = false,
          keyCode = key === 'Tab' ? 9 : key === 'Escape' ? 27 : 0,
          defaultPrevented = false,
          target = globalThis.document.activeElement || globalThis.document.body,
        } = {}) => {
          let prevented = defaultPrevented;
          let stopped = false;
          const ev = {
            key,
            shiftKey,
            altKey,
            ctrlKey,
            metaKey,
            isComposing,
            keyCode,
            defaultPrevented,
            target,
            preventDefault() { prevented = true; this.defaultPrevented = true; },
            stopPropagation() { stopped = true; },
          };
          for (const fn of [...docListeners]) fn(ev);
          return { prevented, stopped };
        };

        await run({ mounted, setWidth, dispatchDocKey, overlayState });
      } finally {
        mounted.unmount();
      }
    }, {
      document: {
        addEventListener(type, fn) { if (type === 'keydown') docListeners.add(fn); },
        removeEventListener(type, fn) { if (type === 'keydown') docListeners.delete(fn); },
        querySelectorAll(sel) {
          const out = [];
          if (overlayState.enclosingDialog && sel.includes('dialog')) {
            out.push(overlayState.enclosingDialog);
          }
          if (overlayState.panelEl && sel.includes('dialog')) {
            out.push(overlayState.panelEl);
          }
          if (overlayState.innerDialog && sel.includes('dialog')) {
            out.push({
              tagName: 'DIALOG',
              hidden: false,
              hasAttribute: (attr) => attr === 'open',
              getAttribute: () => null,
              contains: () => false,
              closest: () => null,
              getClientRects: () => [{ width: 400, height: 300 }],
            });
          }
          if (overlayState.selectPopup && sel.includes('.sh-pop__popup')) {
            out.push({
              tagName: 'DIV',
              hidden: false,
              hasAttribute: () => false,
              getAttribute: () => null,
              contains: () => false,
              closest: () => null,
              getClientRects: () => [{ width: 180, height: 120 }],
            });
          }
          if (overlayState.popover && sel.includes('.sh-popover')) {
            out.push({
              tagName: 'DIV',
              hidden: false,
              hasAttribute: () => false,
              getAttribute: () => null,
              contains: () => false,
              closest: () => null,
              getClientRects: () => [{ width: 220, height: 140 }],
            });
          }
          if (overlayState.tooltip && (sel.includes('.sh-popover') || sel.includes('tooltip'))) {
            out.push({
              tagName: 'SPAN',
              hidden: false,
              hasAttribute: () => false,
              getAttribute: (attr) => (attr === 'role' ? 'tooltip' : null),
              contains: () => false,
              closest: () => null,
              getClientRects: () => [{ width: 120, height: 24 }],
            });
          }
          return out;
        },
      },
    });
  } finally {
    if (prevNode === undefined) delete globalThis.Node;
    else globalThis.Node = prevNode;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCancelRaf;
  }
}

function findOutlineTrigger(mounted, label = '目录') {
  return mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === label && !n.props?.disabled);
}

function findMoreTrigger(mounted, label = '更多') {
  return mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === label);
}

function findOutlinePanel(mounted) {
  return mounted.find((n) => n.type === 'nav' && String(n.props?.className || '').includes('reader-outline'));
}

function findToolsPanel(mounted) {
  return mounted.find((n) => n.type === 'aside' && String(n.props?.className || '').includes('reader-tools'));
}

function findScrim(mounted) {
  return mounted.find((n) => String(n.props?.className || '').includes('reader-scrim'));
}

test('1) Narrow 目录 drawer: modal dialog ARIA, initial focus entry, non-focusable scrim, and wide mode parity', async () => {
  await withNarrowViewer(async ({ mounted, setWidth }) => {
    const triggerClosed = findOutlineTrigger(mounted);
    assert.ok(triggerClosed, '目录 trigger button rendered');
    assert.equal(triggerClosed.props['aria-haspopup'], 'dialog', 'narrow 目录 trigger declares aria-haspopup="dialog"');
    assert.equal(triggerClosed.props['aria-expanded'], false, 'narrow 目录 trigger starts aria-expanded=false');

    await mounted.act(() => click(triggerClosed));

    const triggerOpen = findOutlineTrigger(mounted);
    assert.equal(triggerOpen.props['aria-expanded'], true, 'narrow 目录 trigger sets aria-expanded=true when open');

    const outlinePanel = findOutlinePanel(mounted);
    assert.ok(outlinePanel, 'OutlinePanel rendered when narrow 目录 is open');
    assert.equal(outlinePanel.props.role, 'dialog', 'narrow .reader-outline has role="dialog"');
    assert.equal(outlinePanel.props['aria-modal'], 'true', 'narrow .reader-outline has aria-modal="true"');
    assert.equal(outlinePanel.props.tabIndex, -1, 'narrow .reader-outline has tabIndex=-1');
    assert.equal(outlinePanel.props['aria-label'], '目录', 'zh ARIA label is 目录');
    assert.ok(outlinePanel.ref?.current, 'OutlinePanel attaches DOM ref');
    assert.equal(globalThis.document.activeElement, outlinePanel.ref.current, 'opening narrow 目录 moves initial focus into drawer');

    const scrim = findScrim(mounted);
    assert.ok(scrim, 'narrow .reader-scrim rendered');
    assert.equal(scrim.type, 'div', '.reader-scrim renders as non-focusable div backdrop, not button');
    assert.equal(scrim.props['aria-hidden'], 'true', '.reader-scrim is aria-hidden="true"');
    assert.equal(typeof scrim.props.onClick, 'function', '.reader-scrim stays clickable to dismiss');

    // Switch to wide mode (1200px): non-modal <nav>/<aside> semantics preserved.
    await setWidth(1200);
    const wideTrigger = findOutlineTrigger(mounted);
    assert.equal(wideTrigger.props['aria-haspopup'], undefined, 'wide 目录 trigger omits aria-haspopup="dialog"');
    assert.equal(wideTrigger.props['aria-expanded'], undefined, 'wide 目录 trigger omits aria-expanded');
    assert.equal(typeof wideTrigger.props['aria-pressed'], 'boolean', 'wide 目录 trigger keeps aria-pressed');

    let wideOutline = findOutlinePanel(mounted);
    if (!wideOutline) {
      await mounted.act(() => click(wideTrigger));
      wideOutline = findOutlinePanel(mounted);
    }
    assert.ok(wideOutline, 'wide OutlinePanel rendered');
    assert.equal(wideOutline.props.role, undefined, 'wide .reader-outline keeps plain <nav> semantics');
    assert.equal(wideOutline.props['aria-modal'], undefined, 'wide .reader-outline has no aria-modal');
    assert.equal(wideOutline.props.tabIndex, undefined, 'wide .reader-outline has no tabIndex=-1');
    assert.equal(findScrim(mounted), null, 'wide mode renders no scrim');

    const wideTools = findToolsPanel(mounted);
    assert.ok(wideTools, 'wide tools aside rendered');
    assert.equal(wideTools.props.role, undefined, 'wide .reader-tools keeps plain <aside> semantics');
    assert.equal(wideTools.props['aria-modal'], undefined, 'wide .reader-tools has no aria-modal');
  });

  // Bilingual English check for modal ARIA labels.
  await withNarrowViewer(async ({ mounted }) => {
    const trigger = findOutlineTrigger(mounted, 'Contents');
    assert.ok(trigger, 'en Contents trigger rendered');
    await mounted.act(() => click(trigger));
    const outlinePanel = findOutlinePanel(mounted);
    assert.equal(outlinePanel.props.role, 'dialog');
    assert.equal(outlinePanel.props['aria-label'], 'Contents', 'en ARIA label uses ui() -> Contents');
  }, { language: 'en' });
});

test('2) Narrow 目录 drawer: Tab / Shift+Tab focus trap, tooltip tolerance, and inner overlay yield', async () => {
  await withNarrowViewer(async ({ mounted, dispatchDocKey, overlayState }) => {
    await mounted.act(() => click(findOutlineTrigger(mounted)));
    const outlinePanel = findOutlinePanel(mounted);
    const panelEl = outlinePanel.ref.current;
    assert.ok(panelEl, 'outline panel ref attached');

    const firstEl = makeFocusableEl('outline-first', { dialogClosest: () => panelEl });
    const disabledEl = makeFocusableEl('outline-disabled', { disabled: true, dialogClosest: () => panelEl });
    const hiddenEl = makeFocusableEl('outline-hidden', { hidden: true, dialogClosest: () => panelEl });
    const inertEl = makeFocusableEl('outline-inert', { inert: true, dialogClosest: () => panelEl });
    const collapsedEl = makeFocusableEl('outline-collapsed', { collapsedDetails: true, dialogClosest: () => panelEl });
    const negTabEl = makeFocusableEl('outline-neg', { tabIndex: -1, dialogClosest: () => panelEl });
    const lastEl = makeFocusableEl('outline-last', { dialogClosest: () => panelEl });
    const children = [firstEl, disabledEl, hiddenEl, inertEl, collapsedEl, negTabEl, lastEl];

    panelEl.querySelectorAll = () => children;
    panelEl.contains = (node) => node === panelEl || children.includes(node);
    panelEl.closest = (sel) => (sel.includes('dialog') ? panelEl : null);
    panelEl.getClientRects = () => [{ width: 320, height: 600 }];
    overlayState.panelEl = panelEl;

    // Enclosing SourceReaderDialog (<dialog open>) must NOT break Tab trapping inside the drawer.
    const enclosingDialog = {
      tagName: 'DIALOG',
      hidden: false,
      hasAttribute: (attr) => attr === 'open',
      getAttribute: () => null,
      contains: (node) => node === enclosingDialog || node === panelEl || children.includes(node),
      closest: () => enclosingDialog,
      getClientRects: () => [{ width: 420, height: 800 }],
    };
    overlayState.enclosingDialog = enclosingDialog;

    // 1. From panel itself, Tab enters first visible focusable.
    globalThis.document.activeElement = panelEl;
    assert.equal(dispatchDocKey('Tab', { target: panelEl }).prevented, true, 'Tab from panel moves into first focusable');
    assert.equal(globalThis.document.activeElement, firstEl);

    // 2. Shift+Tab from first wraps to last (skipping disabled/hidden/inert/collapsed/tabindex=-1).
    assert.equal(dispatchDocKey('Tab', { shiftKey: true, target: firstEl }).prevented, true, 'Shift+Tab from first wraps to last');
    assert.equal(globalThis.document.activeElement, lastEl);

    // 3. Tab from last wraps to first — even when a row <Tooltip role="tooltip"> is visible.
    overlayState.tooltip = true;
    assert.equal(dispatchDocKey('Tab', { target: lastEl }).prevented, true, 'Tab stays trapped with visible tooltip');
    assert.equal(globalThis.document.activeElement, firstEl);
    assert.equal(dispatchDocKey('Tab', { shiftKey: true, target: firstEl }).prevented, true, 'Shift+Tab stays trapped with visible tooltip');
    assert.equal(globalThis.document.activeElement, lastEl);
    overlayState.tooltip = false;

    // 4. Focus stranded behind scrim (.reader-scroll) is pulled back into the drawer on Tab/Shift+Tab.
    const behindScrim = makeFocusableEl('reader-scroll', { dialogClosest: () => enclosingDialog });
    globalThis.document.activeElement = behindScrim;
    assert.equal(dispatchDocKey('Tab', { target: behindScrim }).prevented, true, 'Tab from behind scrim pulls focus into drawer');
    assert.equal(globalThis.document.activeElement, firstEl);
    globalThis.document.activeElement = behindScrim;
    assert.equal(dispatchDocKey('Tab', { shiftKey: true, target: behindScrim }).prevented, true, 'Shift+Tab from behind scrim pulls to last');
    assert.equal(globalThis.document.activeElement, lastEl);

    // 5. Yields to an inner nested dialog[open] and to a .sh-pop__popup:not([data-closed]).
    overlayState.innerDialog = true;
    globalThis.document.activeElement = lastEl;
    assert.equal(dispatchDocKey('Tab', { target: lastEl }).prevented, false, 'Tab yields to inner nested dialog[open]');
    assert.equal(globalThis.document.activeElement, lastEl);
    overlayState.innerDialog = false;

    overlayState.selectPopup = true;
    assert.equal(dispatchDocKey('Tab', { target: lastEl }).prevented, false, 'Tab yields to open .sh-pop__popup');
    assert.equal(globalThis.document.activeElement, lastEl);
    overlayState.selectPopup = false;
  });
});

test('3) Narrow 目录 drawer: Escape IME/overlay guards, enclosing SourceReaderDialog isolation, scrim restore, and jumpTo no-restore', async () => {
  await withNarrowViewer(async ({ mounted, dispatchDocKey, overlayState }) => {
    const trigger = findOutlineTrigger(mounted);
    const triggerEl = trigger.ref.current;
    assert.ok(triggerEl, '目录 trigger ref attached');

    await mounted.act(() => click(trigger));
    const panelEl = findOutlinePanel(mounted).ref.current;
    panelEl.contains = (node) => node === panelEl;
    panelEl.closest = (sel) => (sel.includes('dialog') ? panelEl : null);
    panelEl.getClientRects = () => [{ width: 320, height: 600 }];
    overlayState.panelEl = panelEl;

    const enclosingDialog = {
      tagName: 'DIALOG',
      hidden: false,
      hasAttribute: (attr) => attr === 'open',
      getAttribute: () => null,
      contains: (node) => node === enclosingDialog || node === panelEl || node === triggerEl,
      closest: () => enclosingDialog,
      getClientRects: () => [{ width: 420, height: 800 }],
    };
    overlayState.enclosingDialog = enclosingDialog;

    // 1. IME composition Escape (isComposing or keyCode 229) must NOT close drawer.
    await mounted.act(() => {
      assert.equal(dispatchDocKey('Escape', { isComposing: true, target: panelEl }).prevented, false);
      assert.equal(dispatchDocKey('Escape', { keyCode: 229, target: panelEl }).prevented, false);
      assert.equal(dispatchDocKey('Escape', { defaultPrevented: true, target: panelEl }).prevented, true);
    });
    assert.ok(findOutlinePanel(mounted), 'IME / defaultPrevented Escape leaves 目录 drawer open');

    // 2. Escape yields to visible tooltip, .sh-pop__popup, .sh-popover, and nested dialog[open].
    for (const key of ['tooltip', 'selectPopup', 'popover', 'innerDialog']) {
      overlayState[key] = true;
      await mounted.act(() => {
        const res = dispatchDocKey('Escape', { target: panelEl });
        assert.equal(res.prevented, false, `Escape yields when ${key} is visible`);
      });
      assert.ok(findOutlinePanel(mounted), `drawer stays open when ${key} handles Escape`);
      overlayState[key] = false;
    }

    // 3. Document-level Escape (even when target is document.body inside enclosing <dialog open>) closes ONLY drawer & restores focus.
    let escResult;
    await mounted.act(() => {
      escResult = dispatchDocKey('Escape', { target: globalThis.document.body });
    });
    assert.equal(escResult.prevented, true, 'Escape calls preventDefault() so enclosing SourceReaderDialog stays open');
    assert.equal(escResult.stopped, true, 'Escape calls stopPropagation()');
    assert.equal(findOutlinePanel(mounted), null, 'narrow 目录 drawer closes on document Escape');
    assert.equal(globalThis.document.activeElement, triggerEl, 'Escape restores focus to 目录 trigger button');

    // 4. Scrim click closes drawer and restores focus to 目录 trigger button.
    await mounted.act(() => click(findOutlineTrigger(mounted)));
    assert.ok(findOutlinePanel(mounted), 'drawer re-opens');
    await mounted.act(() => click(findScrim(mounted)));
    assert.equal(findOutlinePanel(mounted), null, 'scrim click closes narrow 目录 drawer');
    assert.equal(globalThis.document.activeElement, triggerEl, 'scrim click restores focus to 目录 trigger button');

    // 5. Selecting an outline heading (jumpTo) closes drawer WITHOUT pulling focus back to 目录 trigger.
    await mounted.act(() => click(findOutlineTrigger(mounted)));
    const outlineLink = mounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('reader-outline__link'));
    assert.ok(outlineLink, 'outline heading link rendered');
    const readerFocusMarker = { label: 'post-jump-focus', isConnected: true };
    globalThis.document.activeElement = readerFocusMarker;
    await mounted.act(() => click(outlineLink));
    assert.equal(findOutlinePanel(mounted), null, 'selecting heading closes narrow 目录 drawer');
    assert.notEqual(globalThis.document.activeElement, triggerEl, 'jumpTo must NOT pull focus back to 目录 trigger');
  });
});

test('4) Narrow 学习工具 drawer: modal dialog ARIA, initial focus, Tab trap, Escape isolation, and focus restore to 更多', async () => {
  await withNarrowViewer(async ({ mounted, dispatchDocKey, overlayState }) => {
    const moreTrigger = findMoreTrigger(mounted);
    assert.ok(moreTrigger, '更多 trigger button rendered');
    const moreEl = moreTrigger.ref.current;
    assert.ok(moreEl, '更多 trigger ref attached');

    // Closed tools aside must NOT carry modal dialog attributes while hidden.
    const closedTools = findToolsPanel(mounted);
    assert.ok(closedTools, 'tools aside mounted');
    assert.equal(closedTools.props.hidden, true, 'tools aside starts hidden in narrow mode');
    assert.equal(closedTools.props.role, undefined, 'hidden tools aside must not advertise role="dialog"');
    assert.equal(closedTools.props['aria-modal'], undefined, 'hidden tools aside must not advertise aria-modal');

    // Open 更多 menu -> click 学习工具.
    await mounted.act(() => click(moreTrigger));
    const toolsItem = mounted.find((n) => n.type === 'button' && textOf(n).includes('学习工具'));
    assert.ok(toolsItem, '学习工具 menu item rendered');
    await mounted.act(() => click(toolsItem));

    const openTools = findToolsPanel(mounted);
    assert.equal(openTools.props.hidden, false, 'tools aside visible when open');
    assert.equal(openTools.props.role, 'dialog', 'narrow open .reader-tools has role="dialog"');
    assert.equal(openTools.props['aria-modal'], 'true', 'narrow open .reader-tools has aria-modal="true"');
    assert.equal(openTools.props.tabIndex, -1, 'narrow open .reader-tools has tabIndex=-1');
    assert.equal(openTools.props['aria-label'], '学习工具');

    const toolsEl = openTools.ref?.current;
    assert.ok(toolsEl, 'tools aside attaches DOM ref');
    assert.equal(globalThis.document.activeElement, toolsEl, 'opening narrow 学习工具 moves focus into drawer');

    const scrim = findScrim(mounted);
    assert.ok(scrim && scrim.type === 'div' && scrim.props['aria-hidden'] === 'true', 'scrim rendered as aria-hidden div');

    // Wire focusables inside .reader-tools and enclosing SourceReaderDialog.
    const firstBtn = makeFocusableEl('tools-first', { dialogClosest: () => toolsEl });
    const lastBtn = makeFocusableEl('tools-last', { dialogClosest: () => toolsEl });
    toolsEl.querySelectorAll = () => [firstBtn, lastBtn];
    toolsEl.contains = (node) => node === toolsEl || node === firstBtn || node === lastBtn;
    toolsEl.closest = (sel) => (sel.includes('dialog') ? toolsEl : null);
    toolsEl.getClientRects = () => [{ width: 320, height: 600 }];
    overlayState.panelEl = toolsEl;
    overlayState.enclosingDialog = {
      tagName: 'DIALOG',
      hidden: false,
      hasAttribute: (attr) => attr === 'open',
      getAttribute: () => null,
      contains: (node) => node === overlayState.enclosingDialog || node === toolsEl || node === firstBtn || node === lastBtn || node === moreEl,
      closest: () => overlayState.enclosingDialog,
      getClientRects: () => [{ width: 420, height: 800 }],
    };

    // Tab / Shift+Tab focus trap inside 学习工具.
    globalThis.document.activeElement = toolsEl;
    assert.equal(dispatchDocKey('Tab', { target: toolsEl }).prevented, true);
    assert.equal(globalThis.document.activeElement, firstBtn);
    assert.equal(dispatchDocKey('Tab', { shiftKey: true, target: firstBtn }).prevented, true);
    assert.equal(globalThis.document.activeElement, lastBtn);
    assert.equal(dispatchDocKey('Tab', { target: lastBtn }).prevented, true);
    assert.equal(globalThis.document.activeElement, firstBtn);

    // IME composition & Select popup Escape guards.
    await mounted.act(() => {
      assert.equal(dispatchDocKey('Escape', { isComposing: true, target: firstBtn }).prevented, false);
    });
    assert.equal(findToolsPanel(mounted).props.hidden, false, 'IME Escape keeps 学习工具 open');

    overlayState.selectPopup = true;
    await mounted.act(() => {
      assert.equal(dispatchDocKey('Escape', { target: firstBtn }).prevented, false);
    });
    assert.equal(findToolsPanel(mounted).props.hidden, false, 'Select popup Escape yields and keeps 学习工具 open');
    overlayState.selectPopup = false;

    // Document-level Escape closes 学习工具 (not enclosing dialog) and restores focus to 更多 button.
    let escResult;
    await mounted.act(() => {
      escResult = dispatchDocKey('Escape', { target: overlayState.enclosingDialog });
    });
    assert.equal(escResult.prevented, true, 'Escape calls preventDefault() for enclosing dialog isolation');
    assert.equal(escResult.stopped, true, 'Escape calls stopPropagation()');
    assert.equal(findToolsPanel(mounted).props.hidden, true, 'Escape closes narrow 学习工具 drawer');
    assert.equal(findToolsPanel(mounted).props.role, undefined, 'closed 学习工具 clears role="dialog"');
    assert.equal(globalThis.document.activeElement, moreEl, 'Escape restores focus to 更多 trigger button');

    // Reopen 学习工具 and dismiss via scrim click -> restores focus to 更多 button.
    await mounted.act(() => click(findMoreTrigger(mounted)));
    await mounted.act(() => click(mounted.find((n) => n.type === 'button' && textOf(n).includes('学习工具'))));
    assert.equal(findToolsPanel(mounted).props.hidden, false);
    await mounted.act(() => click(findScrim(mounted)));
    assert.equal(findToolsPanel(mounted).props.hidden, true, 'scrim click closes narrow 学习工具 drawer');
    assert.equal(globalThis.document.activeElement, moreEl, 'scrim click restores focus to 更多 trigger button');
  });

  // Bilingual English check for 学习工具 ARIA label.
  await withNarrowViewer(async ({ mounted }) => {
    await mounted.act(() => click(findMoreTrigger(mounted, 'More')));
    const toolsItem = mounted.find((n) => n.type === 'button' && textOf(n).includes('Study tools'));
    assert.ok(toolsItem, 'en Study tools item rendered');
    await mounted.act(() => click(toolsItem));
    const openTools = findToolsPanel(mounted);
    assert.equal(openTools.props.role, 'dialog');
    assert.equal(openTools.props['aria-label'], 'Study tools', 'en tools ARIA label uses ui() -> Study tools');
  }, { language: 'en' });
});

test('5) Direct switch outline -> tools, empty-drawer Tab fallback, and narrow -> wide resize do not steal focus', async () => {
  await withNarrowViewer(async ({ mounted, setWidth, dispatchDocKey }) => {
    const outlineTrigger = findOutlineTrigger(mounted);
    const moreTrigger = findMoreTrigger(mounted);
    const outlineBtnEl = outlineTrigger.ref.current;
    const moreBtnEl = moreTrigger.ref.current;

    // Open 目录, verify empty-focusable drawer keeps Tab on panel itself.
    await mounted.act(() => click(outlineTrigger));
    const outlineEl = findOutlinePanel(mounted).ref.current;
    outlineEl.querySelectorAll = () => [];
    outlineEl.contains = (node) => node === outlineEl;
    globalThis.document.activeElement = outlineEl;
    assert.equal(dispatchDocKey('Tab', { target: outlineEl }).prevented, true, 'empty drawer traps Tab on panel');
    assert.equal(globalThis.document.activeElement, outlineEl);

    // Switch directly from 目录 to 学习工具 via 更多 -> 学习工具.
    await mounted.act(() => click(moreTrigger));
    await mounted.act(() => click(mounted.find((n) => n.type === 'button' && textOf(n).includes('学习工具'))));
    const toolsEl = findToolsPanel(mounted).ref.current;
    assert.equal(findOutlinePanel(mounted), null, 'outline closes when switching directly to tools');
    assert.equal(findToolsPanel(mounted).props.hidden, false, 'tools opens');
    assert.equal(globalThis.document.activeElement, toolsEl, 'direct switch focuses tools drawer without reverting to 目录');

    // Closing tools via Escape restores focus to 更多 (not 目录).
    await mounted.act(() => {
      assert.equal(dispatchDocKey('Escape', { target: toolsEl }).prevented, true);
    });
    assert.equal(globalThis.document.activeElement, moreBtnEl, 'dismissing switched tools drawer restores focus to 更多');

    // Resizing narrow -> wide while 目录 drawer is open closes overlay without stealing focus back to 目录.
    await mounted.act(() => click(findOutlineTrigger(mounted)));
    assert.ok(findOutlinePanel(mounted));
    const readingFocus = { label: 'reading-focus', isConnected: true };
    globalThis.document.activeElement = readingFocus;
    await setWidth(1200);
    assert.notEqual(globalThis.document.activeElement, outlineBtnEl, 'narrow -> wide resize must not pull focus to 目录');
  });
});

function bubbleReactKey(nodes, key, {
  ctrlKey = false,
  metaKey = false,
  altKey = false,
  shiftKey = false,
  isComposing = false,
  keyCode = key === 'Escape' ? 27 : 0,
  target = { closest: () => null },
} = {}) {
  let stopped = false;
  const ev = {
    key,
    ctrlKey,
    metaKey,
    altKey,
    shiftKey,
    isComposing,
    keyCode,
    nativeEvent: { isComposing },
    defaultPrevented: false,
    target,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { stopped = true; },
  };
  for (const node of nodes) {
    if (!node?.props?.onKeyDown) continue;
    node.props.onKeyDown(ev);
    if (stopped) break;
  }
  return { prevented: ev.defaultPrevented, stopped };
}

test('6) SourceColumn ancestor React bubble: 3-step Escape clears outline filter -> closes narrow drawer -> reaches SourceColumn', async () => {
  const questionFocusCalls = [];
  const questionCard = { focus(opts) { questionFocusCalls.push(opts); globalThis.document.activeElement = this; } };
  const sourceColumnKeyDown = (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    questionCard.focus({ preventScroll: true });
  };

  await withNarrowViewer(async ({ mounted }) => {
    const trigger = findOutlineTrigger(mounted);
    const triggerEl = trigger.ref.current;
    await mounted.act(() => click(trigger));

    const filterInput = mounted.find((n) => n.type === 'input' && String(n.props?.className || '').includes('reader-outline__filter-input'));
    assert.ok(filterInput, 'outline filter input renders when outline has > 12 entries');
    await mounted.act(() => filterInput.props.onChange({ target: { value: 'Page 2' } }));
    assert.equal(mounted.find((n) => String(n.props?.className || '').includes('reader-outline__filter-input')).props.value, 'Page 2');

    const getViewer = () => mounted.find((n) => String(n.props?.className || '').includes('study-document-viewer'));
    const getColumn = () => mounted.find((n) => n.type === 'aside' && String(n.props?.className || '').includes('source-column'));

    // 1st Escape: clears filter query; drawer stays open; SourceColumn must NOT steal focus.
    const filterTarget = { closest: () => null };
    await mounted.act(() => {
      const res = bubbleReactKey(
        [mounted.find((n) => String(n.props?.className || '').includes('reader-outline__filter-input')), getViewer(), getColumn()],
        'Escape',
        { target: filterTarget },
      );
      assert.equal(res.prevented, true);
      assert.equal(res.stopped, true);
    });
    assert.equal(mounted.find((n) => String(n.props?.className || '').includes('reader-outline__filter-input')).props.value, '', '1st Escape clears filter query');
    assert.ok(findOutlinePanel(mounted), '1st Escape keeps narrow 目录 drawer open');
    assert.equal(questionFocusCalls.length, 0, '1st Escape must not reach SourceColumn');

    // 2nd Escape: closes narrow drawer, restores focus to 目录 trigger, and stops before SourceColumn.
    const panelEl = findOutlinePanel(mounted).ref.current;
    panelEl.contains = (node) => node === panelEl;
    const panelTarget = { closest: (sel) => (sel.includes('dialog') ? panelEl : null) };
    await mounted.act(() => {
      const res = bubbleReactKey(
        [mounted.find((n) => String(n.props?.className || '').includes('reader-outline__filter-input')), getViewer(), getColumn()],
        'Escape',
        { target: panelTarget },
      );
      assert.equal(res.prevented, true);
      assert.equal(res.stopped, true);
    });
    assert.equal(findOutlinePanel(mounted), null, '2nd Escape closes narrow 目录 drawer');
    assert.equal(globalThis.document.activeElement, triggerEl, '2nd Escape restores focus to 目录 trigger');
    assert.equal(questionFocusCalls.length, 0, '2nd Escape must not trigger SourceColumn focus jump');

    // 3rd Escape (drawer closed): bubbles past DocumentViewer to SourceColumn and focuses .question-card.
    await mounted.act(() => {
      const res = bubbleReactKey([getViewer(), getColumn()], 'Escape', { target: { closest: () => null } });
      assert.equal(res.prevented, true);
    });
    assert.equal(questionFocusCalls.length, 1, '3rd Escape with drawer closed reaches SourceColumn');
    assert.equal(globalThis.document.activeElement, questionCard);
  }, {
    pages: 14,
    wrap: (React, child) => React.createElement('aside', { className: 'source-column', onKeyDown: sourceColumnKeyDown }, child),
  });
});

test('7) Narrow modal drawer closes on openFind (Ctrl+F) and suppresses p (all overlays) and [ / ] (outline) while keeping ] for tools (#1014)', async () => {
  await withNarrowViewer(async ({ mounted }) => {
    const trigger = findOutlineTrigger(mounted);
    const triggerEl = trigger.ref.current;
    const getViewer = () => mounted.find((n) => String(n.props?.className || '').includes('study-document-viewer'));

    // Open narrow 目录 drawer: both p and ] / [ are suppressed behind the outline dialog.
    await mounted.act(() => click(trigger));
    assert.ok(findOutlinePanel(mounted));
    await mounted.act(() => {
      assert.equal(bubbleReactKey([getViewer()], 'p').prevented, false, 'single-key p is suppressed while 目录 drawer is open');
      assert.equal(bubbleReactKey([getViewer()], ']').prevented, false, 'single-key ] is suppressed while 目录 drawer is open');
      assert.equal(bubbleReactKey([getViewer()], '[').prevented, false, 'single-key [ is suppressed while 目录 drawer is open');
    });
    assert.ok(findOutlinePanel(mounted), 'drawer remains open after suppressed background shortcuts');

    // Ctrl+F closes narrow drawer cleanly without pulling focus back to 目录 trigger and opens FindBar.
    const findMarker = { label: 'find-target', isConnected: true };
    globalThis.document.activeElement = findMarker;
    await mounted.act(() => {
      assert.equal(bubbleReactKey([getViewer()], 'f', { ctrlKey: true }).prevented, true);
    });
    assert.equal(findOutlinePanel(mounted), null, 'Ctrl+F closes narrow modal drawer');
    assert.ok(mounted.find((n) => String(n.props?.className || '').includes('reader-find')), 'FindBar opens');
    assert.notEqual(globalThis.document.activeElement, triggerEl, 'openFind does not pull focus back to 目录 trigger');

    // Once drawer is closed, single-key p works normally again.
    await mounted.act(() => {
      assert.equal(bubbleReactKey([getViewer()], 'p').prevented, true, 'single-key p resumes once modal drawer is closed');
    });

    // Open narrow 学习工具: p stays suppressed, while ] still advances chapter for #1014 本章 workflow.
    await mounted.act(() => click(findMoreTrigger(mounted)));
    await mounted.act(() => click(mounted.find((n) => n.type === 'button' && textOf(n).includes('学习工具'))));
    assert.equal(findToolsPanel(mounted).props.hidden, false);
    await mounted.act(() => {
      assert.equal(bubbleReactKey([getViewer()], 'p').prevented, false, 'single-key p is suppressed while 学习工具 drawer is open');
      assert.equal(bubbleReactKey([getViewer()], ']').prevented, true, 'single-key ] still advances chapter with 学习工具 open (#1014)');
    });
  }, {
    pages: 22,
    viewerProps: { onPracticePages() {} },
  });
});
