import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};
const realSelectPlugin = {
  name: 'real-select-module',
  setup(builder) {
    builder.onResolve({ filter: /Select\.jsx\?real$/ }, () => ({ path: resolve(process.cwd(), 'ui/components/Select.jsx') }));
    builder.onResolve({ filter: /^@base-ui\/react\/combobox$/ }, () => ({ path: 'base-combobox', namespace: 'base-combobox-stub' }));
    builder.onLoad({ filter: /.*/, namespace: 'base-combobox-stub' }, () => ({
      contents: `
        import React from 'react';
        const wrap = (tag) => React.forwardRef(({ children, ...props }, ref) => React.createElement(tag, { ...props, ref }, typeof children === 'function' ? children() : children));
        export const Combobox = {
          Root: ({ children }) => React.createElement(React.Fragment, null, children),
          Trigger: wrap('button'),
          Value: wrap('span'),
          Icon: wrap('span'),
          Portal: ({ children }) => React.createElement(React.Fragment, null, children),
          Positioner: wrap('div'),
          Popup: wrap('div'),
          Input: wrap('input'),
          Empty: wrap('div'),
          List: wrap('div'),
          Group: wrap('div'),
          GroupLabel: wrap('div'),
          Item: wrap('div'),
          ItemIndicator: wrap('span'),
        };
      `,
      loader: 'js',
    }));
  },
};

function createDocHarness() {
  const captureListeners = new Map();
  const bubbleListeners = new Map();
  let selectPopupOpen = false;

  const bucketOf = (capture) => (capture ? captureListeners : bubbleListeners);
  const add = (type, fn, capture = false) => {
    const map = bucketOf(Boolean(capture));
    const list = map.get(type) || [];
    list.push(fn);
    map.set(type, list);
  };
  const remove = (type, fn, capture = false) => {
    const map = bucketOf(Boolean(capture));
    const list = map.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  };

  const doc = {
    activeElement: null,
    body: { tagName: 'BODY', isConnected: true, contains: () => false, addEventListener: noop, removeEventListener: noop },
    documentElement: { tagName: 'HTML', isConnected: true, style: {}, dataset: {}, contains: () => false, addEventListener: noop, removeEventListener: noop },
    head: { appendChild: noop },
    createElement: () => ({ style: {}, remove: noop, setAttribute: noop }),
    getElementById: () => null,
    querySelector(selector) {
      return selectPopupOpen && selector.includes('.sh-pop__popup') ? {} : null;
    },
    querySelectorAll: () => [],
    addEventListener: add,
    removeEventListener: remove,
  };

  const dispatch = (type, event) => {
    for (const fn of [...(captureListeners.get(type) || [])]) {
      fn(event);
      if (event.stopped) return;
    }
    for (const fn of [...(bubbleListeners.get(type) || [])]) {
      fn(event);
      if (event.stopped) return;
    }
  };

  return {
    doc,
    dispatch,
    setSelectPopupOpen(value) { selectPopupOpen = Boolean(value); },
  };
}

function makeKeyEvent(key, extra = {}) {
  const event = {
    key,
    target: extra.target ?? {},
    currentTarget: extra.currentTarget ?? {},
    defaultPrevented: Boolean(extra.defaultPrevented),
    stopped: false,
    isComposing: Boolean(extra.isComposing),
    keyCode: extra.keyCode ?? 0,
    nativeEvent: extra.nativeEvent || {},
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.stopped = true; },
    ...extra,
  };
  return event;
}

function makeFocusable(name, docRef, { connected = true, containsFn } = {}) {
  const calls = [];
  const el = {
    name,
    isConnected: connected,
    focus(options) {
      calls.push(options);
      if (docRef()) docRef().activeElement = el;
    },
    contains(node) {
      if (containsFn) return containsFn(node, el);
      return node === el;
    },
    closest: () => null,
    getClientRects: () => [{ left: 20, right: 120, top: 40, bottom: 72, width: 100, height: 32 }],
    getBoundingClientRect: () => ({ left: 20, right: 120, top: 40, bottom: 72, width: 100, height: 32 }),
    get focusCalls() { return calls; },
  };
  return el;
}

function withRaf(fn) {
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  let seq = 0;
  const queue = new Map();
  globalThis.requestAnimationFrame = (cb) => {
    const id = ++seq;
    queue.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    queue.delete(id);
  };
  const flushRaf = () => {
    const entries = [...queue.entries()];
    queue.clear();
    for (const [, cb] of entries) cb(16);
  };
  return Promise.resolve()
    .then(() => fn({ flushRaf }))
    .finally(() => {
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = prevRaf;
      if (prevCancel === undefined) delete globalThis.cancelAnimationFrame;
      else globalThis.cancelAnimationFrame = prevCancel;
    });
}

test('1. use-dismiss (registerDismiss & Popover) guards IME composition and defaultPrevented on Escape, and restores focus cleanly', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { registerDismiss, isImeComposing } from './ui/components/use-dismiss.js';
      export { Popover, isImeComposing as indexIsImeComposing } from './ui/components/index.js';
    `);
    const { registerDismiss, isImeComposing, indexIsImeComposing, Popover } = ui.exports;
    const h = ui.React.createElement;

    assert.equal(indexIsImeComposing, isImeComposing, 'ui/components/index.js re-exports the canonical isImeComposing helper');
    assert.equal(isImeComposing(null), false);
    assert.equal(isImeComposing({ key: 'Escape' }), false);
    assert.equal(isImeComposing({ isComposing: true }), true);
    assert.equal(isImeComposing({ nativeEvent: { isComposing: true } }), true);
    assert.equal(isImeComposing({ keyCode: 229 }), true);
    assert.equal(isImeComposing({ nativeEvent: { keyCode: 229 } }), true);

    // Direct registerDismiss with Range-like ref (no .contains) and IME/defaultPrevented Escape guards.
    const triggerEl = makeFocusable('trigger', () => globalThis.document);
    const inputEl = makeFocusable('input', () => globalThis.document);
    const panelEl = makeFocusable('panel', () => globalThis.document, { containsFn: (node, self) => node === self || node === inputEl });
    const rangeLike = { getClientRects: () => [] };
    globalThis.document.activeElement = inputEl;
    const reasons = [];
    const cleanup = registerDismiss({
      doc: globalThis.document,
      getLatest: () => ({
        refs: [panelEl, rangeLike],
        onClose: (reason) => reasons.push(reason),
        returnFocusRef: { current: triggerEl },
      }),
    });

    try {
      const blockedCases = [
        makeKeyEvent('Escape', { target: inputEl, isComposing: true }),
        makeKeyEvent('Escape', { target: inputEl, nativeEvent: { isComposing: true } }),
        makeKeyEvent('Escape', { target: inputEl, keyCode: 229 }),
        makeKeyEvent('Escape', { target: inputEl, nativeEvent: { keyCode: 229 } }),
        makeKeyEvent('Escape', { target: inputEl, defaultPrevented: true }),
      ];
      for (const ev of blockedCases) {
        harness.dispatch('keydown', ev);
        assert.equal(ev.stopped, false, 'guarded Escape must not call stopPropagation');
      }
      assert.deepEqual(reasons, [], 'IME and defaultPrevented Escape must not dismiss registerDismiss');
      assert.equal(globalThis.document.activeElement, inputEl, 'focus remains in input when Escape is guarded');

      const realEsc = makeKeyEvent('Escape', { target: inputEl });
      harness.dispatch('keydown', realEsc);
      assert.equal(realEsc.defaultPrevented, true);
      assert.equal(realEsc.stopped, true);
      assert.deepEqual(reasons, ['escape']);
      assert.equal(globalThis.document.activeElement, triggerEl, 'real Escape restores focus to trigger');
      assert.deepEqual(triggerEl.focusCalls.at(-1), { preventScroll: true });
    } finally {
      cleanup();
    }

    // Mounted Popover with an input child: IME Escape does not close Popover; clean Escape closes once and returns focus.
    const mounted = ui.mount(() => h(Popover, {
      label: '设置面板',
      defaultOpen: true,
      trigger: ({ props, ref }) => h('button', { ...props, ref, type: 'button', className: 'pop-trigger' }, '打开'),
    }, h('input', { type: 'text', className: 'pop-input' })));

    try {
      const triggerNode = () => mounted.find((n) => n.type === 'button' && n.props?.className === 'pop-trigger');
      const anchorDiv = () => mounted.find((n) => n.type === 'div' && String(n.props?.className || '').includes('sh-popover-anchor'));
      const dialogNode = () => mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog');

      assert.ok(dialogNode(), 'Popover dialog starts open');
      assert.equal(triggerNode().props['aria-expanded'], true);
      assert.equal(triggerNode().props['aria-controls'], dialogNode().props.id);

      const triggerStub = triggerNode().ref.current;
      let restoredOpts = null;
      const origFocus = triggerStub.focus.bind(triggerStub);
      triggerStub.focus = (opts) => { restoredOpts = opts; origFocus(opts); };

      const targetInside = anchorDiv().ref.current;
      await mounted.act(() => {
        harness.dispatch('keydown', makeKeyEvent('Escape', { target: targetInside, isComposing: true }));
        harness.dispatch('keydown', makeKeyEvent('Escape', { target: targetInside, keyCode: 229 }));
        harness.dispatch('keydown', makeKeyEvent('Escape', { target: targetInside, defaultPrevented: true }));
      });
      assert.ok(dialogNode(), 'Popover stays open on IME and defaultPrevented Escape');

      const esc = makeKeyEvent('Escape', { target: targetInside });
      await mounted.act(() => { harness.dispatch('keydown', esc); });
      assert.equal(esc.defaultPrevented, true);
      assert.equal(esc.stopped, true);
      assert.equal(dialogNode(), null, 'Popover closes on real Escape');
      assert.equal(triggerNode().props['aria-expanded'], false);
      assert.equal(triggerNode().props['aria-controls'], undefined, 'closed Popover omits aria-controls');
      assert.equal(globalThis.document.activeElement, triggerStub, 'Popover restores focus to trigger');
      assert.deepEqual(restoredOpts, { preventScroll: true });
    } finally {
      mounted.unmount();
    }
  }, { document: harness.doc });
});

test('2. InlineConfirm guards IME composition and defaultPrevented on Escape, then cancels once and restores focus', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(() => withRaf(async ({ flushRaf }) => {
    const ui = await loadInteractiveUi(`
      export { InlineConfirm } from './ui/components/index.js';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { InlineConfirm, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const h = ui.React.createElement;

    const triggerEl = makeFocusable('inline-trigger', () => globalThis.document);
    let cancels = 0;
    let blockNext = false;
    const mounted = ui.mount(() => h(InlineConfirm, {
      title: '确认重置？',
      confirmLabel: '确认',
      returnFocusRef: { current: triggerEl },
      onCancel: () => { cancels += 1; },
      onConfirm: noop,
      onKeyDown: (event) => { if (blockNext) event.preventDefault(); },
    }));

    try {
      const group = () => mounted.find((n) => n.type === 'div' && n.props?.role === 'group');
      assert.ok(group());

      for (const ev of [
        makeKeyEvent('Escape', { isComposing: true }),
        makeKeyEvent('Escape', { nativeEvent: { isComposing: true } }),
        makeKeyEvent('Escape', { keyCode: 229 }),
        makeKeyEvent('Escape', { defaultPrevented: true }),
      ]) {
        await mounted.act(() => group().props.onKeyDown(ev));
        assert.equal(ev.stopped, false);
      }
      assert.equal(cancels, 0, 'IME and pre-prevented Escape must not cancel InlineConfirm');

      // Caller onKeyDown that calls preventDefault also blocks InlineConfirm Escape.
      blockNext = true;
      const callerHandled = makeKeyEvent('Escape');
      await mounted.act(() => group().props.onKeyDown(callerHandled));
      assert.equal(callerHandled.defaultPrevented, true);
      assert.equal(callerHandled.stopped, false);
      assert.equal(cancels, 0, 'caller defaultPrevented Escape must not cancel InlineConfirm');
      blockNext = false;

      const cleanEsc = makeKeyEvent('Escape');
      await mounted.act(() => group().props.onKeyDown(cleanEsc));
      assert.equal(cleanEsc.defaultPrevented, true);
      assert.equal(cleanEsc.stopped, true);
      assert.equal(cancels, 1, 'real Escape cancels InlineConfirm once');

      flushRaf();
      assert.equal(globalThis.document.activeElement, triggerEl, 'InlineConfirm restores focus to returnFocusRef');
      assert.deepEqual(triggerEl.focusCalls.at(-1), { preventScroll: true });
    } finally {
      mounted.unmount();
    }
  }), { document: harness.doc });
});

test('3. Select/Combobox useLazyPopup, ComboboxImpl search Enter, and ScrollWindow filter guard IME composition and defaultPrevented', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { useLazyPopup } from './ui/components/Select.jsx?real';
      export { default as ComboboxImpl } from './ui/components/combobox-impl.jsx';
      export { ScrollWindow } from './ui/components/index.js';
      export { setUiLanguage } from './ui/i18n.js';
    `, { plugins: [realSelectPlugin] });
    const { useLazyPopup, ComboboxImpl, ScrollWindow, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const h = ui.React.createElement;

    // 3a. useLazyPopup (shared by Select & Combobox) ignores IME ArrowDown and IME/defaultPrevented Escape.
    let loadCalls = 0;
    const loader = {
      current: null,
      load: () => {
        loadCalls += 1;
        return new Promise(() => {});
      },
    };
    const hook = ui.mountHook(() => useLazyPopup(loader, { disabled: false }));
    try {
      const imeArrow = makeKeyEvent('ArrowDown', { isComposing: true });
      await hook.act(() => hook.current.handleKeyDown(imeArrow));
      assert.equal(hook.current.openOnLoad, false, 'IME ArrowDown must not open lazy popup');
      assert.equal(loadCalls, 0);

      const openArrow = makeKeyEvent('ArrowDown');
      await hook.act(() => hook.current.handleKeyDown(openArrow));
      assert.equal(openArrow.defaultPrevented, true);
      assert.equal(hook.current.openOnLoad, true);
      assert.equal(loadCalls, 1);

      for (const ev of [
        makeKeyEvent('Escape', { isComposing: true }),
        makeKeyEvent('Escape', { nativeEvent: { isComposing: true } }),
        makeKeyEvent('Escape', { keyCode: 229 }),
        makeKeyEvent('Escape', { defaultPrevented: true }),
      ]) {
        await hook.act(() => hook.current.handleKeyDown(ev));
        assert.equal(ev.stopped, false);
      }
      assert.equal(hook.current.openOnLoad, true, 'IME/defaultPrevented Escape must not cancel pending popup open');

      const realEsc = makeKeyEvent('Escape');
      await hook.act(() => hook.current.handleKeyDown(realEsc));
      assert.equal(realEsc.defaultPrevented, true);
      assert.equal(realEsc.stopped, true);
      assert.equal(hook.current.openOnLoad, false, 'clean Escape cancels pending popup open');
    } finally {
      hook.unmount();
    }

    // 3b. ScrollWindow filter input ignores IME and defaultPrevented Escape, clears query on clean Escape.
    const mounted = ui.mount(() => h(ScrollWindow, {
      items: [{ id: '1', name: 'Alpha' }, { id: '2', name: 'Beta' }],
      itemKey: (item) => item.id,
      renderItem: (item) => h('span', null, item.name),
      label: '列表',
      filterable: true,
    }));
    try {
      const filterInput = () => mounted.find((n) => n.type === 'input' && n.props?.className === 'sh-scroll__filter');
      await mounted.act(() => filterInput().props.onChange({ target: { value: 'Alpha' } }));
      assert.equal(filterInput().props.value, 'Alpha');

      for (const ev of [
        makeKeyEvent('Escape', { isComposing: true }),
        makeKeyEvent('Escape', { keyCode: 229 }),
        makeKeyEvent('Escape', { defaultPrevented: true }),
      ]) {
        await mounted.act(() => filterInput().props.onKeyDown(ev));
        assert.equal(ev.stopped, false);
      }
      assert.equal(filterInput().props.value, 'Alpha', 'ScrollWindow preserves filter text on IME/defaultPrevented Escape');

      const cleanEsc = makeKeyEvent('Escape');
      await mounted.act(() => filterInput().props.onKeyDown(cleanEsc));
      assert.equal(cleanEsc.defaultPrevented, true);
      assert.equal(cleanEsc.stopped, true);
      assert.equal(filterInput().props.value, '', 'ScrollWindow clears filter text on clean Escape');
    } finally {
      mounted.unmount();
    }

    // 3c. ComboboxImpl search input Enter footer action ignores IME composition and defaultPrevented.
    let footerRuns = 0;
    const combo = ui.mount(() => h(ComboboxImpl, {
      options: [],
      value: '',
      onChange: noop,
      actions: [{ id: 'new', label: '新建题组', enter: true, onSelect: () => { footerRuns += 1; } }],
    }));
    try {
      const searchInput = () => combo.find((n) => n.type === 'input' && n.props?.className === 'sh-combobox__input');
      assert.ok(searchInput(), 'ComboboxImpl renders search input');
      for (const ev of [
        makeKeyEvent('Enter', { isComposing: true }),
        makeKeyEvent('Enter', { keyCode: 229 }),
        makeKeyEvent('Enter', { defaultPrevented: true }),
      ]) {
        await combo.act(() => searchInput().props.onKeyDown(ev));
      }
      assert.equal(footerRuns, 0, 'ComboboxImpl ignores IME and defaultPrevented Enter');

      const cleanEnter = makeKeyEvent('Enter');
      await combo.act(() => searchInput().props.onKeyDown(cleanEnter));
      assert.equal(cleanEnter.defaultPrevented, true);
      assert.equal(footerRuns, 1, 'ComboboxImpl runs enter footer action on clean Enter');
    } finally {
      combo.unmount();
    }
  }, { document: harness.doc });
});

test('4. BookAsk routes through useDismiss: LIFO Escape layering (no cascade/leak), IME guard, and askStaysOpen outside-click semantics', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as BookAsk } from './ui/book/BookAsk.jsx';
      export { registerDismiss } from './ui/components/use-dismiss.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { BookAsk, registerDismiss, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const h = ui.React.createElement;
    const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, host: { chat: true } };

    let underlyingEscapes = 0;
    const underlyingListener = (ev) => { if (ev.key === 'Escape' && !ev.defaultPrevented) underlyingEscapes += 1; };
    harness.doc.addEventListener('keydown', underlyingListener, false);

    const anchorBtn = makeFocusable('ask-btn', () => globalThis.document);
    const outsideTarget = makeFocusable('outside', () => globalThis.document);
    let textareaValue = '';
    let bookAskCloses = 0;
    const hostEl = {
      clientWidth: 600,
      getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, bottom: 800, width: 600, height: 800 }),
    };

    const mounted = ui.mount(() => h(StudyServicesContext.Provider, { value: services },
      h(BookAsk, {
        target: { heading: 'p1', anchor: anchorBtn },
        host: hostEl,
        scrollerRef: { current: null },
        model: { ready: true },
        onWrite: noop,
        onSend: async () => {},
        onClose: () => { bookAskCloses += 1; },
      })));

    try {
      const panelNode = mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog');
      assert.ok(panelNode?.ref?.current, 'BookAsk panel ref is attached');
      const panelStub = panelNode.ref.current;
      const fakeTextarea = makeFocusable('book-ask-textarea', () => globalThis.document);
      Object.defineProperty(fakeTextarea, 'value', { get: () => textareaValue });
      panelStub.querySelector = (sel) => (sel === 'textarea' ? fakeTextarea : null);
      const origContains = panelStub.contains.bind(panelStub);
      panelStub.contains = (target) => target === fakeTextarea || origContains(target);

      // Push a top-layer dismissable (like an open Tooltip inside BookAsk).
      let topCloses = 0;
      const popTop = registerDismiss({
        doc: harness.doc,
        getLatest: () => ({
          refs: [],
          escapeAnywhere: true,
          onClose: () => { topCloses += 1; popTop(); },
        }),
      });

      // First Escape closes ONLY the top layer; BookAsk does not cascade.
      const firstEsc = makeKeyEvent('Escape', { target: fakeTextarea });
      harness.dispatch('keydown', firstEsc);
      assert.equal(firstEsc.defaultPrevented, true);
      assert.equal(topCloses, 1, 'top dismissable closes on first Escape');
      assert.equal(bookAskCloses, 0, 'BookAsk must not cascade-close on first Escape');
      assert.equal(underlyingEscapes, 0, 'first Escape does not leak to underlying listeners');

      // IME Escape and defaultPrevented Escape inside BookAsk do NOT close BookAsk.
      for (const ev of [
        makeKeyEvent('Escape', { target: fakeTextarea, isComposing: true }),
        makeKeyEvent('Escape', { target: fakeTextarea, keyCode: 229 }),
        makeKeyEvent('Escape', { target: fakeTextarea, defaultPrevented: true }),
      ]) {
        harness.dispatch('keydown', ev);
      }
      assert.equal(bookAskCloses, 0, 'IME and defaultPrevented Escape must not close BookAsk');

      // Outside pointerdown on AskButton anchor itself is treated as inside (lets toggle handle it).
      harness.dispatch('pointerdown', { target: anchorBtn });
      assert.equal(bookAskCloses, 0, 'pressing AskButton anchor does not trigger outside dismiss');

      // Outside pointerdown while text is typed respects askStaysOpen (keeps panel open).
      textareaValue = '请举个例子';
      harness.dispatch('pointerdown', { target: outsideTarget });
      assert.equal(bookAskCloses, 0, 'outside pointerdown keeps BookAsk open when textarea has text');

      // Outside pointerdown when textarea is empty closes BookAsk without stealing focus.
      textareaValue = '   ';
      globalThis.document.activeElement = outsideTarget;
      harness.dispatch('pointerdown', { target: outsideTarget });
      assert.equal(bookAskCloses, 1, 'outside pointerdown closes BookAsk when textarea is empty');
      assert.equal(globalThis.document.activeElement, outsideTarget, 'outside pointerdown does not steal focus back to anchor');

      // Second clean Escape closes BookAsk with defaultPrevented === true and does not leak to underlying listeners.
      underlyingEscapes = 0;
      const secondEsc = makeKeyEvent('Escape', { target: fakeTextarea });
      harness.dispatch('keydown', secondEsc);
      assert.equal(secondEsc.defaultPrevented, true, 'BookAsk Escape sets defaultPrevented');
      assert.equal(secondEsc.stopped, true, 'BookAsk Escape stops propagation');
      assert.equal(bookAskCloses, 2, 'clean Escape closes BookAsk');
      assert.equal(underlyingEscapes, 0, 'BookAsk Escape must not leak to underlying listeners');
    } finally {
      harness.doc.removeEventListener('keydown', underlyingListener, false);
      mounted.unmount();
    }
  }, { document: harness.doc });
});

test('5. BookAsk restores focus on close for button-anchor and Range-anchor openers without stealing focus moved elsewhere', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as BookAsk } from './ui/book/BookAsk.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { BookAsk, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const h = ui.React.createElement;
    const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, host: { chat: true } };

    const makeHost = (headingEl = null) => ({
      clientWidth: 600,
      querySelector: (sel) => (headingEl && sel.includes('data-book-heading') ? headingEl : null),
      getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, bottom: 800, width: 600, height: 800 }),
    });
    const mountAsk = (target, headingEl = null) => {
      let open = true;
      const view = () => h(StudyServicesContext.Provider, { value: services }, open ? h(BookAsk, {
        target, host: makeHost(headingEl), scrollerRef: { current: null }, model: { ready: true },
        onWrite: noop, onSend: async () => {}, onClose: () => { open = false; },
      }) : null);
      const mounted = ui.mount(view);
      return { mounted, rerender: () => mounted.rerender(view), setOpen: (v) => { open = v; } };
    };

    // 5a. Button-anchor opener: closing via CloseButton while activeElement is still inside panel restores focus to button with preventScroll.
    {
      const anchorBtn = makeFocusable('ask-trigger', () => globalThis.document);
      globalThis.document.activeElement = anchorBtn;
      const { mounted, rerender } = mountAsk({ heading: 'p1', anchor: anchorBtn });
      const panelStub = mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog').ref.current;
      assert.equal(globalThis.document.activeElement, panelStub, 'mounting BookAsk moves focus into the panel');
      const closeBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '关闭');
      await mounted.act(() => { click(closeBtn); rerender(); });
      assert.equal(globalThis.document.activeElement, anchorBtn, 'button-anchor close restores focus to trigger button');
      assert.deepEqual(anchorBtn.focusCalls.at(-1), { preventScroll: true });
      mounted.unmount();
    }

    // 5b. Range-anchor opener with live connected opener: Escape restores focus to captured opener.
    {
      const liveOpener = makeFocusable('selection-opener', () => globalThis.document);
      globalThis.document.activeElement = liveOpener;
      const rangeAnchor = { getClientRects: () => [{ left: 10, right: 90, top: 20, bottom: 40, width: 80, height: 20 }] };
      const { mounted, rerender } = mountAsk({ heading: 'p1', words: '选中的句子', anchor: rangeAnchor });
      const panelStub = mounted.find((n) => n.type === 'div' && n.props?.role === 'dialog').ref.current;
      assert.equal(globalThis.document.activeElement, panelStub);
      await mounted.act(() => { harness.dispatch('keydown', makeKeyEvent('Escape', { target: panelStub })); rerender(); });
      assert.equal(globalThis.document.activeElement, liveOpener, 'Range-anchor close restores focus to captured live opener');
      assert.deepEqual(liveOpener.focusCalls.at(-1), { preventScroll: true });
      mounted.unmount();
    }

    // 5c. Range-anchor opener when toolbar button unmounted (disconnected opener): falls back to point heading instead of body.
    {
      const goneToolbarBtn = makeFocusable('gone-toolbar-btn', () => globalThis.document, { connected: false });
      const headingEl = makeFocusable('book-heading-p1', () => globalThis.document);
      globalThis.document.activeElement = goneToolbarBtn;
      const rangeAnchor = { getClientRects: () => [{ left: 10, right: 90, top: 20, bottom: 40, width: 80, height: 20 }] };
      const { mounted, rerender } = mountAsk({ heading: 'p1', words: '选中的句子', anchor: rangeAnchor }, headingEl);
      const closeBtn = mounted.find((n) => n.type === 'button' && n.props?.['aria-label'] === '关闭');
      await mounted.act(() => { click(closeBtn); rerender(); });
      assert.equal(globalThis.document.activeElement, headingEl, 'Range-anchor with disconnected opener falls back to point heading');
      assert.deepEqual(headingEl.focusCalls.at(-1), { preventScroll: true });
      mounted.unmount();
    }

    // 5d. Focus moved elsewhere before close: closing BookAsk must NOT steal focus.
    {
      const anchorBtn = makeFocusable('ask-trigger-no-steal', () => globalThis.document);
      const externalInput = makeFocusable('external-search', () => globalThis.document);
      globalThis.document.activeElement = anchorBtn;
      const { mounted, rerender, setOpen } = mountAsk({ heading: 'p1', anchor: anchorBtn });
      globalThis.document.activeElement = externalInput;
      setOpen(false);
      rerender();
      assert.equal(globalThis.document.activeElement, externalInput, 'closing BookAsk must not steal focus moved elsewhere');
      assert.equal(anchorBtn.focusCalls.length, 0);
      mounted.unmount();
    }
  }, { document: harness.doc });
});

test('6. BookAsk, BookAskLayer, BookStep, and BookChapter wire dialog ARIA and conditional aria-expanded/aria-controls without dangling IDs', async () => {
  const harness = createDocHarness();
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as BookAsk, BookAskContext, bookAskPanelId } from './ui/book/BookAsk.jsx';
      export { default as BookAskLayer } from './ui/book/BookAskLayer.jsx';
      export { default as BookStep } from './ui/book/BookStep.jsx';
      export { default as BookChapter } from './ui/book/BookChapter.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { BookAskContext, bookAskPanelId, BookAskLayer, BookStep, BookChapter, StudyServicesContext, setUiLanguage } = ui.exports;
    setUiLanguage('zh');
    const h = ui.React.createElement;
    const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, host: { chat: true } };

    const leaf1 = { hid: 'p1', number: '1.1', title: '点一', depth: 2, leaf: true, gen: '内容一', mine: '', files: { gen: 'p1.gen.md', mine: 'p1.mine.md' } };
    const leaf2 = { hid: 'p2', number: '1.2', title: '点二', depth: 2, leaf: true, gen: '内容二', mine: '', files: { gen: 'p2.gen.md', mine: 'p2.mine.md' } };
    const chapter = { hid: 'c1', number: '1', title: '第一章', depth: 1, leaf: false, children: [leaf1, leaf2] };
    const steps = [{ hid: 'p1', node: leaf1, path: [{ hid: 'c1', number: '1', title: '第一章' }] }];
    const rows = [{ hid: 'p1', key: 'k1', node: leaf1 }, { hid: 'p2', key: 'k2', node: leaf2 }];
    const handlers = { ask: noop, qaOpen: () => false };
    const pageRef = { current: { clientWidth: 600, getBoundingClientRect: () => ({ left: 0, right: 600, top: 0, bottom: 800, width: 600, height: 800 }) } };

    let ask = null;
    const ai = {
      get ask() { return ask; },
      openAsk: (target) => { ask = target; },
      closeAsk: () => { ask = null; },
      start: noop,
    };

    // 6a. BookStep + BookAskLayer: closed -> point-open -> selection-open -> closed
    const stepView = () => {
      const askState = ask && !ask.words ? { heading: ask.heading, panelId: bookAskPanelId(ask.heading) } : null;
      return h(StudyServicesContext.Provider, { value: services },
        h(BookAskContext.Provider, { value: askState },
          h(BookStep, { steps, at: 0, onGo: noop, course: 'CS', handlers }),
          h(BookAskLayer, { ai, rows, book: { files: {}, language: 'zh' }, course: 'CS', model: { ready: true }, pageRef })));
    };
    const mountedStep = ui.mount(stepView);
    try {
      const askBtn = () => mountedStep.find((n) => n.type === 'button' && n.props?.['data-book-ask-open'] === '');
      const dialog = () => mountedStep.find((n) => n.type === 'div' && n.props?.role === 'dialog');

      assert.equal(askBtn().props['aria-haspopup'], 'dialog');
      assert.equal(askBtn().props['aria-expanded'], false);
      assert.equal(askBtn().props['aria-controls'], undefined, 'closed AskButton must omit aria-controls');
      assert.equal(dialog(), null);

      ask = { heading: 'p1', anchor: makeFocusable('step-btn', () => harness.doc) };
      mountedStep.rerender(stepView);
      const openDialog = dialog();
      assert.ok(openDialog, 'BookAsk dialog mounts');
      assert.equal(openDialog.props.id, bookAskPanelId('p1'));
      assert.equal(openDialog.props.role, 'dialog');
      assert.equal(openDialog.props['aria-modal'], 'false');
      assert.equal(openDialog.props.tabIndex, -1);
      assert.ok(openDialog.props['aria-labelledby'], 'BookAsk sets aria-labelledby');
      const titleEl = mountedStep.find((n) => n.props?.id === openDialog.props['aria-labelledby'], openDialog);
      assert.ok(titleEl, 'aria-labelledby resolves to a visible heading element inside BookAsk');
      assert.equal(mountedStep.text(titleEl), '问 AI');

      assert.equal(askBtn().props['aria-expanded'], true);
      assert.equal(askBtn().props['aria-controls'], openDialog.props.id, 'open AskButton aria-controls matches BookAsk id');

      // English locale keeps aria-labelledby resolving to visible English heading.
      setUiLanguage('en');
      mountedStep.rerender(stepView);
      const enDialog = dialog();
      const enTitle = mountedStep.find((n) => n.props?.id === enDialog.props['aria-labelledby'], enDialog);
      assert.ok(enTitle && mountedStep.text(enTitle).length > 0 && !/[\u4e00-\u9fff]/.test(mountedStep.text(enTitle)), 'English BookAsk title has no Han chars');
      setUiLanguage('zh');
      mountedStep.rerender(stepView);

      // Selection-opened BookAsk does not mark AskButton as expanded or attach aria-controls.
      ask = { heading: 'p1', words: '选中片段', anchor: { getClientRects: () => [] } };
      mountedStep.rerender(stepView);
      assert.equal(askBtn().props['aria-expanded'], false);
      assert.equal(askBtn().props['aria-controls'], undefined);
      assert.equal(dialog().props['aria-modal'], 'false');

      ask = null;
      mountedStep.rerender(stepView);
      assert.equal(askBtn().props['aria-expanded'], false);
      assert.equal(askBtn().props['aria-controls'], undefined, 'closing BookAsk removes aria-controls');
    } finally {
      mountedStep.unmount();
    }

    // 6b. BookChapter (multiple points): only the active point's AskButton gets aria-expanded="true" and aria-controls.
    let chapterAsk = null;
    const chapterView = () => {
      const askState = chapterAsk && !chapterAsk.words ? { heading: chapterAsk.heading, panelId: bookAskPanelId(chapterAsk.heading) } : null;
      return h(StudyServicesContext.Provider, { value: services },
        h(BookAskContext.Provider, { value: askState },
          h(BookChapter, { node: chapter, open: true, onToggle: noop, course: 'CS', handlers }),
          h(BookAskLayer, { ai: { ask: chapterAsk, openAsk: noop, closeAsk: noop, start: noop }, rows, book: { files: {}, language: 'zh' }, course: 'CS', model: { ready: true }, pageRef })));
    };
    const mountedChapter = ui.mount(chapterView);
    try {
      const askBtns = () => mountedChapter.findAll((n) => n.type === 'button' && n.props?.['data-book-ask-open'] === '');
      assert.equal(askBtns().length, 2);
      assert.deepEqual(askBtns().map((b) => b.props['aria-expanded']), [false, false]);
      assert.deepEqual(askBtns().map((b) => b.props['aria-controls']), [undefined, undefined]);

      chapterAsk = { heading: 'p2', anchor: makeFocusable('ch-btn-2', () => harness.doc) };
      mountedChapter.rerender(chapterView);
      const panel = mountedChapter.find((n) => n.type === 'div' && n.props?.role === 'dialog');
      assert.equal(panel.props.id, bookAskPanelId('p2'));
      assert.equal(askBtns()[0].props['aria-expanded'], false);
      assert.equal(askBtns()[0].props['aria-controls'], undefined, 'sibling closed point omits aria-controls');
      assert.equal(askBtns()[1].props['aria-expanded'], true);
      assert.equal(askBtns()[1].props['aria-controls'], panel.props.id, 'open chapter point links aria-controls to BookAsk id');
    } finally {
      mountedChapter.unmount();
    }
  }, { document: harness.doc });
});
