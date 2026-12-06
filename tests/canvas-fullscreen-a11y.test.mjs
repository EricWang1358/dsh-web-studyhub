import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

function createDomEnv() {
  const listeners = new Map();

  function parseClasses(raw) {
    return new Set(String(raw || '').split(/\s+/).filter(Boolean));
  }

  function makeElement(tagName, opts = {}) {
    const attrs = new Map(Object.entries(opts.attrs || {}));
    let classes = parseClasses(opts.className || attrs.get('class') || '');
    const children = [];
    const el = {
      tagName: String(tagName).toUpperCase(),
      style: { ...(opts.style || {}) },
      dataset: {},
      hidden: Boolean(opts.hidden),
      disabled: Boolean(opts.disabled),
      isConnected: opts.isConnected !== false,
      parentElement: null,
      children,
      clientWidth: 1000,
      clientHeight: 700,
      focusCalls: [],
      popoverOpen: false,
      get ownerDocument() { return getDoc(); },
      get className() { return [...classes].join(' '); },
      set className(val) { classes = parseClasses(val); },
      classList: {
        contains: (c) => classes.has(c),
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !classes.has(c) : Boolean(force);
          if (on) classes.add(c); else classes.delete(c);
          return on;
        },
      },
      get tabIndex() {
        if (attrs.has('tabindex')) return Number(attrs.get('tabindex'));
        if (opts.tabIndex !== undefined) return opts.tabIndex;
        return ['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'A', 'SUMMARY'].includes(this.tagName) ? 0 : -1;
      },
      set tabIndex(v) { attrs.set('tabindex', String(v)); },
      getAttribute(name) {
        if (name === 'class') return this.className;
        if (name === 'disabled') return this.disabled ? '' : null;
        if (name === 'hidden') return this.hidden ? '' : null;
        return attrs.has(name) ? String(attrs.get(name)) : null;
      },
      hasAttribute(name) {
        if (name === 'disabled') return this.disabled || attrs.has('disabled');
        if (name === 'hidden') return this.hidden || attrs.has('hidden');
        return attrs.has(name);
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
        if (name === 'class') classes = parseClasses(value);
        if (name === 'hidden') this.hidden = true;
        if (name === 'disabled') this.disabled = true;
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === 'hidden') this.hidden = false;
        if (name === 'disabled') this.disabled = false;
      },
      appendChild(child) {
        if (child.parentElement) child.parentElement.removeChild(child);
        child.parentElement = this;
        children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        if (child.parentElement === this) child.parentElement = null;
        return child;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      matches(selector) {
        return selector.split(',').map((s) => s.trim()).filter(Boolean).some((part) => matchSingle(this, part));
      },
      closest(selector) {
        let cur = this;
        while (cur) {
          if (cur.matches?.(selector)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(selector) {
        const out = [];
        const walk = (node) => {
          for (const child of node.children || []) {
            if (child.matches(selector)) out.push(child);
            walk(child);
          }
        };
        walk(this);
        return out;
      },
      querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
      },
      getClientRects() {
        if (opts.emptyRects || this.hidden || this.style.display === 'none' || this.style.visibility === 'hidden') return [];
        let p = this.parentElement;
        while (p) {
          if (p.hidden || p.style?.display === 'none' || p.style?.visibility === 'hidden') return [];
          p = p.parentElement;
        }
        return [{ left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 }];
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700 };
      },
      focus(focusOpts) {
        if (!this.isConnected) return;
        this.focusCalls.push(focusOpts || null);
        getDoc().activeElement = this;
      },
      showPopover() { this.popoverOpen = true; },
      hidePopover() { this.popoverOpen = false; },
      addEventListener: noop,
      removeEventListener: noop,
      scrollTo: noop,
      scrollIntoView: noop,
    };
    if (opts.requestFullscreen) el.requestFullscreen = opts.requestFullscreen;
    return el;
  }

  function matchSingle(node, sel) {
    if (!node || !sel) return false;
    let rest = sel;
    const notMatches = [];
    rest = rest.replace(/:not\(([^)]+)\)/g, (_, inner) => {
      notMatches.push(inner.trim());
      return '';
    });
    for (const neg of notMatches) {
      if (matchSingle(node, neg)) return false;
    }
    if (rest.includes(':disabled')) {
      if (!node.disabled && !node.hasAttribute('disabled')) return false;
      rest = rest.replace(/:disabled/g, '');
    }
    const attrRegex = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
    let m;
    while ((m = attrRegex.exec(rest)) !== null) {
      const [, attrName, attrVal] = m;
      if (!node.hasAttribute(attrName)) return false;
      if (attrVal !== undefined && node.getAttribute(attrName) !== attrVal) return false;
    }
    rest = rest.replace(attrRegex, '');
    const clsMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
    for (const cls of clsMatches) {
      if (!node.classList.contains(cls.slice(1))) return false;
    }
    rest = rest.replace(/\.[a-zA-Z0-9_-]+/g, '').trim();
    if (rest && rest !== '*' && node.tagName !== rest.toUpperCase()) return false;
    return true;
  }

  const body = makeElement('body');
  const documentElement = makeElement('html');
  documentElement.appendChild(body);
  let activeDoc = null;
  const getDoc = () => activeDoc || doc;

  const doc = {
    hidden: false,
    visibilityState: 'visible',
    activeElement: body,
    fullscreenElement: null,
    body,
    documentElement,
    head: { appendChild: noop },
    addEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push({ fn, capture });
    },
    removeEventListener(type, fn, opts) {
      const capture = typeof opts === 'boolean' ? opts : Boolean(opts?.capture);
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.findIndex((item) => item.fn === fn && item.capture === capture);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event.type) || [])];
      const captures = list.filter((item) => item.capture);
      const bubbles = list.filter((item) => !item.capture);
      for (const item of captures) {
        if (event._stopped) break;
        item.fn(event);
      }
      if (!event._stopped) {
        for (const item of bubbles) {
          if (event._stopped) break;
          item.fn(event);
        }
      }
      return !event.defaultPrevented;
    },
    async exitFullscreen() {
      getDoc().fullscreenElement = null;
      getDoc().dispatchEvent(makeEvent('fullscreenchange', { target: getDoc() }));
    },
    querySelector: (sel) => documentElement.querySelector(sel),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    createElement: (tag) => makeElement(tag),
    createTreeWalker: () => ({ nextNode: () => null }),
    createRange: () => ({
      setStart: noop,
      setEnd: noop,
      getClientRects: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    }),
  };

  function makeEvent(type, extra = {}) {
    return {
      type,
      key: extra.key || '',
      shiftKey: Boolean(extra.shiftKey),
      isComposing: Boolean(extra.isComposing),
      keyCode: extra.keyCode ?? 0,
      target: extra.target || getDoc().activeElement || body,
      currentTarget: getDoc(),
      defaultPrevented: false,
      _stopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this._stopped = true; },
      ...extra,
    };
  }

  function withDom(fn) {
    return withBrowserGlobals(async () => {
      activeDoc = globalThis.document;
      try {
        return await fn();
      } finally {
        activeDoc = null;
      }
    }, {
      document: doc,
      getComputedStyle: (node) => ({
        zoom: '1',
        overflowY: 'auto',
        display: node?.style?.display || 'block',
        visibility: node?.style?.visibility || 'visible',
        getPropertyValue: () => '',
      }),
    });
  }

  return { get doc() { return getDoc(); }, body, makeElement, makeEvent, withDom };
}

/** Sync a mounted React host stub with a DOM mirror of its focusable / overlay descendants. */
function attachCanvasMirror(stub, env, children = []) {
  const mirror = env.makeElement(stub.tagName || 'div', { attrs: { tabindex: '-1' } });
  for (const child of children) mirror.appendChild(child);
  env.body.appendChild(mirror);
  stub.focusCalls = mirror.focusCalls;
  stub.focus = (opts) => {
    mirror.focusCalls.push(opts || null);
    env.doc.activeElement = stub;
  };
  stub.contains = (target) => target === stub || mirror.contains(target);
  stub.querySelectorAll = (sel) => mirror.querySelectorAll(sel);
  stub.querySelector = (sel) => mirror.querySelector(sel);
  stub.showPopover = () => { stub.popoverOpen = true; mirror.showPopover(); };
  stub.hidePopover = () => { stub.popoverOpen = false; mirror.hidePopover(); };
  stub.setAttribute = (k, v) => { mirror.setAttribute(k, v); };
  stub.removeAttribute = (k) => { mirror.removeAttribute(k); };
  stub.getAttribute = (k) => mirror.getAttribute(k);
  stub.hasAttribute = (k) => mirror.hasAttribute(k);
  stub.getClientRects = () => mirror.getClientRects();
  stub.matches = (sel) => mirror.matches(sel);
  stub.closest = (sel) => mirror.closest(sel);
  return mirror;
}

const sampleGraphData = {
  mode: 'structure',
  nodes: [
    { id: 'deck:d1', kind: 'deck', label: 'Algorithms', mastery: 60, due: 1, total: 2 },
    { id: 'topic:["d1","DP"]', kind: 'topic', label: 'DP', mastery: 60, due: 1, total: 2 },
    { id: 'card:["d1","c1"]', kind: 'card', label: 'Base Case', level: 'mastered' },
  ],
  edges: [
    { from: 'deck:d1', to: 'topic:["d1","DP"]', type: 'tree', seq: 0 },
    { from: 'topic:["d1","DP"]', to: 'card:["d1","c1"]', type: 'tree', seq: 0 },
  ],
};

const sampleSkeleton = {
  id: 'sk-a11y',
  nodes: [
    { id: 'n1', term: 'Client', meaning: 'Caller', attributes: ['id'], cards: [] },
    { id: 'n2', term: 'Server', meaning: 'Handler', attributes: ['port'], cards: [] },
  ],
  relations: [{ from: 'n1', to: 'n2', type: 'causes', note: 'request' }],
  sequences: [{
    title: 'Request flow',
    participants: [
      { id: 'p1', label: 'Client', node: 'n1' },
      { id: 'p2', label: 'Server', node: 'n2' },
    ],
    steps: [
      { from: 'p1', to: 'p2', kind: 'call', message: 'GET /items' },
      { from: 'p2', to: 'p1', kind: 'return', message: '200 OK' },
    ],
  }],
};

test('1. useCanvasFullscreen enters focus, exposes dialogProps, and traps Tab/Shift+Tab inside expanded overlay', async () => {
  const ui = await loadInteractiveUi(`
    export { useCanvasFullscreen } from './ui/canvas/useCanvasFullscreen.js';
  `);
  const env = createDomEnv();
  const bgBtn = env.makeElement('button');
  const canvas = env.makeElement('section', { attrs: { tabindex: '-1' } });
  const firstBtn = env.makeElement('button');
  const disabledBtn = env.makeElement('button', { disabled: true });
  const hiddenBtn = env.makeElement('button', { hidden: true });
  const lastBtn = env.makeElement('button');
  [firstBtn, disabledBtn, hiddenBtn, lastBtn].forEach((node) => canvas.appendChild(node));
  env.body.appendChild(bgBtn);
  env.body.appendChild(canvas);

  await env.withDom(async () => {
    const hook = ui.mountHook(() => ui.exports.useCanvasFullscreen({ label: '知识图谱画布' }));
    try {
      hook.current.ref.current = canvas;
      assert.equal(hook.current.full, false);
      assert.equal(hook.current.dialogProps.tabIndex, -1);
      assert.equal(hook.current.dialogProps.role, undefined);
      assert.equal(hook.current.dialogProps['aria-modal'], undefined);
      assert.equal(hook.current.dialogProps['aria-label'], undefined);

      // Focus starts outside on background button, then enters fullscreen (popover fallback).
      bgBtn.focus();
      await hook.act(() => hook.current.enter());
      assert.equal(hook.current.expanded, true);
      assert.equal(hook.current.full, true);
      assert.equal(canvas.popoverOpen, true);
      assert.equal(hook.current.dialogProps.role, 'dialog');
      assert.equal(hook.current.dialogProps['aria-modal'], 'true');
      assert.equal(hook.current.dialogProps['aria-label'], '知识图谱画布');
      assert.equal(env.doc.activeElement, canvas, 'opening fullscreen moves focus into the canvas container');

      // Tab / Shift+Tab from container moves to first / last visible enabled focusable.
      const shiftFromContainer = env.makeEvent('keydown', { key: 'Tab', shiftKey: true, target: canvas });
      env.doc.dispatchEvent(shiftFromContainer);
      assert.equal(shiftFromContainer.defaultPrevented, true);
      assert.equal(env.doc.activeElement, lastBtn);
      env.doc.activeElement = canvas;
      const tabFromContainer = env.makeEvent('keydown', { key: 'Tab', target: canvas });
      env.doc.dispatchEvent(tabFromContainer);
      assert.equal(tabFromContainer.defaultPrevented, true);
      assert.equal(env.doc.activeElement, firstBtn);

      // Shift+Tab from first wraps to last (skipping disabled & hidden).
      const shiftTabWrap = env.makeEvent('keydown', { key: 'Tab', shiftKey: true, target: firstBtn });
      env.doc.dispatchEvent(shiftTabWrap);
      assert.equal(shiftTabWrap.defaultPrevented, true);
      assert.equal(env.doc.activeElement, lastBtn);

      // Tab from last wraps back to first; background button never gets focus.
      const tabWrap = env.makeEvent('keydown', { key: 'Tab', target: lastBtn });
      env.doc.dispatchEvent(tabWrap);
      assert.equal(tabWrap.defaultPrevented, true);
      assert.equal(env.doc.activeElement, firstBtn);

      // Escaped focus outside canvas is pulled back inside on Tab / Shift+Tab.
      env.doc.activeElement = bgBtn;
      const pullFwd = env.makeEvent('keydown', { key: 'Tab', target: bgBtn });
      env.doc.dispatchEvent(pullFwd);
      assert.equal(pullFwd.defaultPrevented, true);
      assert.equal(env.doc.activeElement, firstBtn);

      env.doc.activeElement = bgBtn;
      const pullBack = env.makeEvent('keydown', { key: 'Tab', shiftKey: true, target: bgBtn });
      env.doc.dispatchEvent(pullBack);
      assert.equal(pullBack.defaultPrevented, true);
      assert.equal(env.doc.activeElement, lastBtn);

      // Modified Tab shortcuts (Ctrl/Alt/Meta+Tab) pass through without trapping.
      for (const mod of ['ctrlKey', 'altKey', 'metaKey']) {
        env.doc.activeElement = lastBtn;
        const modTab = env.makeEvent('keydown', { key: 'Tab', [mod]: true, target: lastBtn });
        env.doc.dispatchEvent(modTab);
        assert.equal(modTab.defaultPrevented, false);
        assert.equal(env.doc.activeElement, lastBtn);
      }

      // External overlays (<dialog open>, portalled .sh-pop__popup) own Tab/Shift+Tab.
      for (const ext of [env.makeElement('dialog', { attrs: { open: '' } }), env.makeElement('div', { className: 'sh-pop__popup' })]) {
        const extInput = ext.appendChild(env.makeElement('input'));
        env.body.appendChild(ext);
        for (const shiftKey of [false, true]) {
          env.doc.activeElement = extInput;
          const extTab = env.makeEvent('keydown', { key: 'Tab', shiftKey, target: extInput });
          env.doc.dispatchEvent(extTab);
          assert.equal(extTab.defaultPrevented, false);
          assert.equal(env.doc.activeElement, extInput);
        }
        env.body.removeChild(ext);
      }

      // Container with zero focusable children keeps focus on container itself.
      firstBtn.hidden = true;
      lastBtn.hidden = true;
      const emptyTab = env.makeEvent('keydown', { key: 'Tab', target: canvas });
      env.doc.dispatchEvent(emptyTab);
      assert.equal(emptyTab.defaultPrevented, true);
      assert.equal(env.doc.activeElement, canvas);
    } finally {
      hook.unmount();
    }
  });
});

test('2. useCanvasFullscreen document Escape exits from body, guards IME, respects inner overlays, and restores connected opener', async () => {
  const ui = await loadInteractiveUi(`
    export { useCanvasFullscreen } from './ui/canvas/useCanvasFullscreen.js';
  `);
  const env = createDomEnv();
  const opener = env.makeElement('button');
  const canvas = env.makeElement('div', { attrs: { tabindex: '-1' } });
  const innerPopover = env.makeElement('div', { className: 'sh-popover', attrs: { role: 'dialog', tabindex: '-1' } });
  env.body.appendChild(opener);
  env.body.appendChild(canvas);

  await env.withDom(async () => {
    const hook = ui.mountHook(() => ui.exports.useCanvasFullscreen({ label: '类图 · 概念结构' }));
    try {
      hook.current.ref.current = canvas;
      opener.focus();
      await hook.act(() => hook.current.enter());
      assert.equal(hook.current.expanded, true);

      // IME composition Escape must not exit fullscreen.
      const imeEsc = env.makeEvent('keydown', { key: 'Escape', isComposing: true, target: env.body });
      await hook.act(() => env.doc.dispatchEvent(imeEsc));
      assert.equal(imeEsc.defaultPrevented, false);
      assert.equal(hook.current.expanded, true);

      const ime229Esc = env.makeEvent('keydown', { key: 'Escape', keyCode: 229, target: env.body });
      await hook.act(() => env.doc.dispatchEvent(ime229Esc));
      assert.equal(ime229Esc.defaultPrevented, false);
      assert.equal(hook.current.expanded, true);

      // Visible inner overlays (popover, menu, listbox, open dialog, select popup) own Escape.
      const innerOverlays = [
        innerPopover,
        env.makeElement('div', { attrs: { role: 'menu' } }),
        env.makeElement('div', { attrs: { role: 'listbox' } }),
        env.makeElement('div', { className: 'sh-pop__popup' }),
        env.makeElement('dialog', { attrs: { open: '' } }),
      ];
      for (const layer of innerOverlays) {
        canvas.appendChild(layer);
        const innerEsc = env.makeEvent('keydown', { key: 'Escape', target: layer });
        await hook.act(() => env.doc.dispatchEvent(innerEsc));
        assert.equal(innerEsc.defaultPrevented, false);
        assert.equal(hook.current.expanded, true);
        canvas.removeChild(layer);
      }

      // External overlays (.shortcut-sheet, .sh-confirm) own Escape without exiting fullscreen.
      for (const ext of [env.makeElement('div', { className: 'shortcut-sheet' }), env.makeElement('div', { className: 'sh-confirm' })]) {
        env.body.appendChild(ext);
        const extEsc = env.makeEvent('keydown', { key: 'Escape', target: ext });
        await hook.act(() => env.doc.dispatchEvent(extEsc));
        assert.equal(extEsc.defaultPrevented, false);
        assert.equal(hook.current.expanded, true);
        env.body.removeChild(ext);
      }

      // A hidden inner overlay must not block Escape from exiting fullscreen.
      const hiddenLayer = env.makeElement('div', { className: 'sh-popover', hidden: true });
      canvas.appendChild(hiddenLayer);
      env.doc.activeElement = env.body;
      const bodyEsc = env.makeEvent('keydown', { key: 'Escape', target: env.body });
      await hook.act(() => env.doc.dispatchEvent(bodyEsc));
      canvas.removeChild(hiddenLayer);
      assert.equal(bodyEsc.defaultPrevented, true);
      assert.equal(hook.current.expanded, false);
      assert.equal(hook.current.full, false);
      assert.equal(env.doc.activeElement, opener, 'focus returns to opener after popover Escape exit');
      assert.equal(hook.current.dialogProps.role, undefined);

      // Disconnected opener must not be focused and opener ref must be cleared.
      const transientOpener = env.makeElement('button');
      env.body.appendChild(transientOpener);
      transientOpener.focus();
      const beforeCount = transientOpener.focusCalls.length;
      await hook.act(() => hook.current.enter());
      transientOpener.isConnected = false;
      await hook.act(() => hook.current.exit());
      assert.equal(transientOpener.focusCalls.length, beforeCount, 'disconnected opener is never focused');

      // Reconnecting after exit should not trigger stale focus on a later close.
      transientOpener.isConnected = true;
      await hook.act(() => hook.current.close());
      assert.equal(transientOpener.focusCalls.length, beforeCount, 'opener ref was cleared on exit');
    } finally {
      hook.unmount();
    }
  });
});

test('3. useCanvasFullscreen restores opener focus and clears ARIA on native fullscreenchange exit', async () => {
  const ui = await loadInteractiveUi(`
    export { useCanvasFullscreen } from './ui/canvas/useCanvasFullscreen.js';
  `);
  const env = createDomEnv();
  const opener = env.makeElement('button');
  const canvas = env.makeElement('div', {
    attrs: { tabindex: '-1' },
    requestFullscreen: async () => {
      env.doc.fullscreenElement = canvas;
      env.doc.dispatchEvent(env.makeEvent('fullscreenchange', { target: env.doc }));
    },
  });
  env.body.appendChild(opener);
  env.body.appendChild(canvas);

  await env.withDom(async () => {
    const hook = ui.mountHook(() => ui.exports.useCanvasFullscreen({ label: '时序图 · 动态链路' }));
    try {
      hook.current.ref.current = canvas;
      opener.focus();
      await hook.act(() => hook.current.enter());
      assert.equal(hook.current.native, true);
      assert.equal(hook.current.expanded, false);
      assert.equal(hook.current.full, true);
      assert.equal(hook.current.dialogProps.role, 'dialog');
      assert.equal(hook.current.dialogProps['aria-modal'], 'true');
      assert.equal(env.doc.activeElement, canvas, 'native fullscreen moves focus into canvas');

      // Browser exits native fullscreen via fullscreenchange.
      await hook.act(() => {
        env.doc.fullscreenElement = null;
        env.doc.dispatchEvent(env.makeEvent('fullscreenchange', { target: env.doc }));
      });
      assert.equal(hook.current.native, false);
      assert.equal(hook.current.full, false);
      assert.equal(hook.current.dialogProps.role, undefined);
      assert.equal(hook.current.dialogProps['aria-modal'], undefined);
      assert.equal(env.doc.activeElement, opener, 'native fullscreenchange exit restores focus to opener');

      // Disconnected opener on native exit is skipped cleanly.
      const gone = env.makeElement('button');
      env.body.appendChild(gone);
      gone.focus();
      const count = gone.focusCalls.length;
      await hook.act(() => hook.current.enter());
      gone.isConnected = false;
      await hook.act(() => {
        env.doc.fullscreenElement = null;
        env.doc.dispatchEvent(env.makeEvent('fullscreenchange', { target: env.doc }));
      });
      assert.equal(gone.focusCalls.length, count);
    } finally {
      hook.unmount();
    }
  });
});

test('4. Graph enforces modal dialog ARIA (ZH/EN), canvasWanted focus entry, Tab trap, and document Escape without triggering onClose', async () => {
  const ui = await loadInteractiveUi(`
    export { default as Graph } from './ui/Graph.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { ENGLISH_SOURCES, mergeCatalogues, setUiLanguage, uiCatalogue } from './ui/i18n.js';
  `);
  Object.assign(ui.exports.uiCatalogue(), ui.exports.mergeCatalogues(ui.exports.ENGLISH_SOURCES).catalogue);
  const h = ui.React.createElement;
  const env = createDomEnv();
  const opener = env.makeElement('button');
  const bgBtn = env.makeElement('button');
  env.body.appendChild(opener);
  env.body.appendChild(bgBtn);
  let closeCalls = 0;

  const services = {
    call: async () => sampleGraphData,
    act: async () => undefined,
    busy: false,
    notify: noop,
    askInChat: noop,
    host: {},
    openSettings: noop,
    navigate: noop,
    openModal: noop,
    refresh: noop,
  };

  await env.withDom(async () => {
    ui.exports.setUiLanguage('zh');
    opener.focus();
    const mounted = ui.mount(() => h(
      ui.exports.StudyServicesContext.Provider,
      { value: services },
      h(ui.exports.Graph, {
        initialData: sampleGraphData,
        defaultMode: 'mastery',
        canvasWanted: true,
        onClose: () => { closeCalls += 1; },
      }),
    ));
    try {
      const findSection = () => mounted.find((n) => n.type === 'section');
      const sectionRef = findSection().ref.current;
      const firstControl = env.makeElement('button');
      const lastControl = env.makeElement('button');
      attachCanvasMirror(sectionRef, env, [firstControl, lastControl]);

      await mounted.flush(5);
      const expandedSection = findSection();
      assert.equal(expandedSection.props.tabIndex, -1);
      assert.equal(expandedSection.props.role, 'dialog', 'expanded Graph exposes role="dialog"');
      assert.equal(expandedSection.props['aria-modal'], 'true', 'expanded Graph exposes aria-modal="true"');
      assert.equal(expandedSection.props['aria-label'], '知识图谱画布');
      assert.equal(env.doc.activeElement, sectionRef, 'canvasWanted auto-entry moves focus into Graph container');

      // Localized English aria-label when expanded.
      ui.exports.setUiLanguage('en');
      mounted.rerender();
      assert.equal(findSection().props['aria-label'], 'Knowledge graph canvas');
      ui.exports.setUiLanguage('zh');
      mounted.rerender();

      // Tab trap keeps focus inside Graph and never reaches bgBtn.
      env.doc.activeElement = lastControl;
      const tabEv = env.makeEvent('keydown', { key: 'Tab', target: lastControl });
      env.doc.dispatchEvent(tabEv);
      assert.equal(tabEv.defaultPrevented, true);
      assert.equal(env.doc.activeElement, firstControl);
      assert.notEqual(env.doc.activeElement, bgBtn);

      // Document Escape while focused on body exits fullscreen without calling onClose.
      env.doc.activeElement = env.body;
      const escEv = env.makeEvent('keydown', { key: 'Escape', target: env.body });
      await mounted.act(() => env.doc.dispatchEvent(escEv));
      assert.equal(escEv.defaultPrevented, true);
      assert.equal(closeCalls, 0, 'first Escape exits fullscreen without closing Graph');
      assert.equal(env.doc.activeElement, opener, 'Graph fullscreen exit restores focus to opener');

      const collapsedSection = findSection();
      assert.equal(collapsedSection.props.role, undefined, 'collapsed Graph removes role="dialog"');
      assert.equal(collapsedSection.props['aria-modal'], undefined, 'collapsed Graph removes aria-modal');

      // Second Escape when not fullscreen invokes onClose via React onKeyDown.
      collapsedSection.props.onKeyDown(syntheticEvent({ key: 'Escape' }));
      assert.equal(closeCalls, 1, 'Escape after exiting fullscreen closes Graph');
    } finally {
      ui.exports.setUiLanguage('zh');
      mounted.unmount();
    }
  });
});

test('5. SkeletonCanvas ClassCanvas & SequenceCanvas expose dialog ARIA (ZH/EN), layer inner Popover Escape, and restore focus on native exit', async () => {
  const ui = await loadInteractiveUi(`
    export { default as SkeletonCanvas } from './ui/SkeletonCanvas.jsx';
    export { ENGLISH_SOURCES, mergeCatalogues, setUiLanguage, uiCatalogue } from './ui/i18n.js';
  `);
  Object.assign(ui.exports.uiCatalogue(), ui.exports.mergeCatalogues(ui.exports.ENGLISH_SOURCES).catalogue);
  const h = ui.React.createElement;
  const env = createDomEnv();
  const classOpener = env.makeElement('button');
  const seqOpener = env.makeElement('button');
  env.body.appendChild(classOpener);
  env.body.appendChild(seqOpener);

  const hasClass = (node, cls) => typeof node?.props?.className === 'string' && node.props.className.split(/\s+/).includes(cls);

  await env.withDom(async () => {
    ui.exports.setUiLanguage('zh');
    const mounted = ui.mount(() => h(ui.exports.SkeletonCanvas, { skeleton: sampleSkeleton, onPractice: noop }));
    try {
      const findClassRoot = () => mounted.find((n) => n.type === 'div' && hasClass(n, 'skc') && !hasClass(n, 'sqc'));
      const findSeqRoot = () => mounted.find((n) => n.type === 'div' && hasClass(n, 'sqc'));
      const findFsBtn = (root) => mounted.find((n) => n.type === 'button' && /全屏查看|退出全屏|Full screen|Exit full screen/.test(mounted.text(n)), root);

      const classRootBefore = findClassRoot();
      const seqRootBefore = findSeqRoot();
      assert.equal(classRootBefore.props.tabIndex, -1, 'ClassCanvas container has tabIndex={-1}');
      assert.equal(seqRootBefore.props.tabIndex, -1, 'SequenceCanvas container has tabIndex={-1}');
      assert.equal(classRootBefore.props.role, undefined);
      assert.equal(classRootBefore.props['aria-modal'], undefined);
      assert.equal(classRootBefore.props['aria-label'], undefined);
      assert.equal(seqRootBefore.props.role, undefined);
      assert.equal(seqRootBefore.props['aria-modal'], undefined);
      assert.equal(seqRootBefore.props['aria-label'], undefined);

      const classStub = classRootBefore.ref.current;
      const classBtnA = env.makeElement('button');
      const classBtnB = env.makeElement('button');
      const classMirror = attachCanvasMirror(classStub, env, [classBtnA, classBtnB]);

      // Enter ClassCanvas expanded mode via FullscreenButton click.
      classOpener.focus();
      await mounted.act(() => click(findFsBtn(findClassRoot())));
      const classExpanded = findClassRoot();
      assert.equal(classExpanded.props.role, 'dialog');
      assert.equal(classExpanded.props['aria-modal'], 'true');
      assert.equal(classExpanded.props['aria-label'], '类图 · 概念结构');
      assert.equal(env.doc.activeElement, classStub, 'ClassCanvas fullscreen moves focus into container');

      // Verify English localized aria-label.
      ui.exports.setUiLanguage('en');
      mounted.rerender();
      assert.equal(findClassRoot().props['aria-label'], 'Class diagram · concept structure');
      ui.exports.setUiLanguage('zh');
      mounted.rerender();

      // Open inner <Popover label="布局"> inside expanded ClassCanvas.
      const layoutBtn = mounted.find((n) => n.type === 'button' && mounted.text(n) === '布局', findClassRoot());
      assert.ok(layoutBtn, 'layout popover trigger button renders');
      await mounted.act(() => click(layoutBtn));
      const popoverPanel = mounted.find((n) => n.type === 'div' && hasClass(n, 'sh-popover'), findClassRoot());
      assert.ok(popoverPanel, 'inner layout Popover opens inside expanded ClassCanvas');
      const popoverMirror = env.makeElement('div', { className: 'sh-popover', attrs: { role: 'dialog', tabindex: '-1' } });
      classMirror.appendChild(popoverMirror);

      // First Escape closes ONLY the inner Popover; ClassCanvas remains expanded!
      const firstEsc = env.makeEvent('keydown', { key: 'Escape', target: env.body });
      await mounted.act(() => env.doc.dispatchEvent(firstEsc));
      assert.equal(firstEsc.defaultPrevented, true, 'Popover dismiss handles first Escape');
      assert.equal(mounted.find((n) => n.type === 'div' && hasClass(n, 'sh-popover'), findClassRoot()), null, 'inner Popover closed on first Escape');
      assert.equal(findClassRoot().props.role, 'dialog', 'ClassCanvas stays expanded after closing inner Popover');
      classMirror.removeChild(popoverMirror);

      // Second Escape exits ClassCanvas fullscreen and restores focus to opener.
      const secondEsc = env.makeEvent('keydown', { key: 'Escape', target: env.body });
      await mounted.act(() => env.doc.dispatchEvent(secondEsc));
      assert.equal(secondEsc.defaultPrevented, true);
      assert.equal(findClassRoot().props.role, undefined, 'ClassCanvas exits fullscreen on second Escape');
      assert.equal(findClassRoot().props['aria-modal'], undefined);
      assert.equal(findClassRoot().props['aria-label'], undefined);
      assert.equal(env.doc.activeElement, classOpener, 'ClassCanvas exit restores focus to opener');

      // SequenceCanvas native fullscreen enter -> ARIA (ZH/EN) -> native fullscreenchange exit restores focus.
      const seqStub = findSeqRoot().ref.current;
      attachCanvasMirror(seqStub, env, []);
      seqStub.requestFullscreen = async () => {
        env.doc.fullscreenElement = seqStub;
        env.doc.dispatchEvent(env.makeEvent('fullscreenchange', { target: env.doc }));
      };
      seqOpener.focus();
      await mounted.act(() => click(findFsBtn(findSeqRoot())));
      assert.equal(findSeqRoot().props.role, 'dialog');
      assert.equal(findSeqRoot().props['aria-modal'], 'true');
      assert.equal(findSeqRoot().props['aria-label'], '时序图 · 动态链路');
      ui.exports.setUiLanguage('en');
      mounted.rerender();
      assert.equal(findSeqRoot().props['aria-label'], 'Sequence diagram · interaction flow');
      ui.exports.setUiLanguage('zh');
      mounted.rerender();

      await mounted.act(() => {
        env.doc.fullscreenElement = null;
        env.doc.dispatchEvent(env.makeEvent('fullscreenchange', { target: env.doc }));
      });
      assert.equal(findSeqRoot().props.role, undefined);
      assert.equal(findSeqRoot().props['aria-modal'], undefined);
      assert.equal(findSeqRoot().props['aria-label'], undefined);
      assert.equal(env.doc.activeElement, seqOpener, 'SequenceCanvas native exit restores focus to opener');
    } finally {
      ui.exports.setUiLanguage('zh');
      mounted.unmount();
    }
  });
});
