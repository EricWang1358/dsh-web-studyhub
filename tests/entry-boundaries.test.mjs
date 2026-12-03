import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, resolve } from 'node:path';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';

const h = React.createElement;

function createMockDom({ withBody = true } = {}) {
  const createNode = (tag) => {
    const node = {
      tagName: String(tag).toUpperCase(),
      attrs: {},
      style: {},
      children: [],
      listeners: {},
      _text: '',
      setAttribute(name, value) {
        this.attrs[name] = String(value);
      },
      getAttribute(name) {
        return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
      },
      appendChild(child) {
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
        return child;
      },
      replaceChildren(...next) {
        this.children = [...next];
      },
      addEventListener(type, fn) {
        this.listeners[type] = this.listeners[type] || [];
        this.listeners[type].push(fn);
      },
      click() {
        for (const fn of this.listeners.click || []) fn();
      },
      get firstChild() {
        return this.children[0] || null;
      },
      get textContent() {
        return this._text + this.children.map((c) => c.textContent).join('');
      },
      set textContent(value) {
        this._text = String(value);
        this.children = [];
      },
      set innerHTML(_v) {
        throw new Error('innerHTML must never be used in renderBootFallback');
      },
    };
    return node;
  };
  const body = withBody ? createNode('body') : null;
  const doc = {
    documentElement: { lang: 'zh-CN', style: {} },
    body,
    createElement: (tag) => createNode(tag),
  };
  return { doc, createNode };
}

function findNode(root, pred) {
  if (!root || typeof root !== 'object') return null;
  if (pred(root)) return root;
  for (const child of root.children || []) {
    const match = findNode(child, pred);
    if (match) return match;
  }
  return null;
}

test('secondary ErrorBoundaries (PageBoundary, deferredView, PaneBoundary, HostSlotBoundary) handle falsy throws, log errors, and keep state.error compat', async () => {
  const m = await loadUi(`
    export { PageBoundary } from './ui/app/page-boundary.jsx';
    export { deferredView } from './ui/deferred-view.jsx';
    export { PaneBoundary } from './ui/Settings.jsx';
    export { HostSlotBoundary } from './ui/components/HostBootShell.jsx';
    export { diagnosticText } from './ui/diagnostics.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  m.setUiLanguage('zh');

  assert.equal(typeof m.PaneBoundary, 'function', 'PaneBoundary is exported for testing');
  assert.equal(typeof m.HostSlotBoundary, 'function', 'HostSlotBoundary is exported from HostBootShell');

  const Deferred = m.deferredView(() => Promise.resolve({ default: () => h('p', null, 'ok') }));
  const slotCopy = {
    loading: 'Loading…',
    failedTitle: 'Slot failed',
    failedHint: 'Try again',
    retry: 'Retry',
    details: 'Details',
  };
  const boundaries = [
    {
      name: 'PageBoundary',
      ctor: m.PageBoundary,
      props: { describe: () => 'diag', children: h('p', { id: 'child' }, 'child-ok') },
      expectedLog: /\[study-workspace\] page render failed:/,
    },
    {
      name: 'deferredView',
      ctor: Deferred,
      props: {},
      expectedLog: /deferred view/i,
    },
    {
      name: 'PaneBoundary',
      ctor: m.PaneBoundary,
      props: { category: { id: 'common', Component: () => h('p', null, 'pane-ok'), load: async () => ({ default: () => null }) }, services: {} },
      expectedLog: /settings pane/i,
    },
    {
      name: 'HostSlotBoundary',
      ctor: m.HostSlotBoundary,
      props: { copy: slotCopy, children: h('p', { id: 'slot' }, 'slot-ok') },
      expectedLog: /host slot/i,
    },
  ];

  const falsyValues = [null, '', 0, undefined, false];
  const origConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args.map(String).join(' '));
  try {
    for (const entry of boundaries) {
      for (const falsy of falsyValues) {
        const inst = new entry.ctor(entry.props);
        const derived = entry.ctor.getDerivedStateFromError(falsy);
        assert.equal(derived.hasError, true, `${entry.name} sets hasError: true for ${String(falsy)}`);
        assert.ok(derived.error, `${entry.name} normalizes falsy throw (${String(falsy)}) to a truthy error record`);
        inst.state = { ...inst.state, ...derived };
        const markup = renderToStaticMarkup(inst.render());
        assert.match(markup, /role="alert"/, `${entry.name} renders alert fallback for falsy throw ${String(falsy)}`);
        assert.doesNotMatch(markup, /child-ok|pane-ok|slot-ok/, `${entry.name} does not re-render crashed children`);
      }

      // componentDidCatch logs an error
      logged.length = 0;
      const instForLog = new entry.ctor(entry.props);
      assert.equal(typeof instForLog.componentDidCatch, 'function', `${entry.name} defines componentDidCatch`);
      instForLog.componentDidCatch(new Error('boom'), { componentStack: '' });
      assert.ok(logged.some((line) => entry.expectedLog.test(line)), `${entry.name} componentDidCatch logs via console.error`);

      // Backward compat: setting state.error directly without hasError still renders fallback
      const compatInst = new entry.ctor(entry.props);
      compatInst.state = { ...compatInst.state, error: new Error('direct state error') };
      const compatMarkup = renderToStaticMarkup(compatInst.render());
      assert.match(compatMarkup, /role="alert"/, `${entry.name} preserves state.error backward compatibility`);
    }

    // Throwing message getter inside PageBoundary normalizes cleanly so diagnosticText never throws
    const throwingGetterError = {
      get message() {
        throw new Error('boom getter');
      },
    };
    const pageDerived = m.PageBoundary.getDerivedStateFromError(throwingGetterError);
    assert.ok(pageDerived.error instanceof Error, 'PageBoundary normalizes throwing-getter object into an Error');
    const diag = m.diagnosticText({ language: 'zh', page: 'library', error: pageDerived.error });
    assert.match(diag, /Page: library/);
  } finally {
    console.error = origConsoleError;
  }
});

test('HostBootShell imports only react and HostBootFallback / HostSlotBoundary survive exotic error objects', async () => {
  const built = await build({
    entryPoints: ['ui/components/HostBootShell.jsx'],
    bundle: false,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'browser',
  });
  const output = Object.values(built.metafile.outputs)[0];
  assert.deepEqual(
    output.imports.map((edge) => edge.path),
    ['react'],
    'HostBootShell.jsx must import ONLY "react"',
  );

  const m = await loadUi(`
    export { HostBootFallback, HostSlotBoundary } from './ui/components/HostBootShell.jsx';
  `);
  const copy = {
    loading: 'Loading…',
    failedTitle: 'Load failed',
    failedHint: 'Try again',
    retry: 'Retry',
    details: 'Details',
  };
  const circular = { label: 'loop' };
  circular.self = circular;
  const nullProto = Object.assign(Object.create(null), { code: 503 });
  const throwingToString = {
    toString() {
      throw new Error('toString crashed');
    },
  };
  const throwingGetter = {
    get message() {
      throw new Error('message getter crashed');
    },
    toString() {
      throw new Error('toString crashed');
    },
  };

  for (const error of [Object.create(null), nullProto, circular, throwingToString, throwingGetter]) {
    const fallbackHtml = renderToStaticMarkup(h(m.HostBootFallback, { status: 'error', error, copy, onRetry: () => {} }));
    assert.match(fallbackHtml, /role="alert"/);

    const slotInst = new m.HostSlotBoundary({ copy, children: h('span', null, 'never') });
    const derived = m.HostSlotBoundary.getDerivedStateFromError(error);
    slotInst.state = { ...slotInst.state, ...derived };
    const slotHtml = renderToStaticMarkup(slotInst.render());
    assert.match(slotHtml, /role="alert"/);
    assert.doesNotMatch(slotHtml, /never/);
  }
});

test('renderBootFallback renders accessible DOM without innerHTML XSS and survives exotic inputs', async () => {
  const { renderBootFallback } = await import('../ui/host/boot-fallback.js');
  const { doc } = createMockDom();
  let reloads = 0;

  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  const prevStorage = globalThis.localStorage;
  globalThis.document = doc;
  globalThis.location = { reload: () => { reloads += 1; } };
  globalThis.localStorage = { getItem: () => 'en' };
  try {
    const container = doc.createElement('div');
    container.appendChild(doc.createElement('span'));
    const xssPayload = new Error('<img src=x onerror="window.__xss=1">');
    const card = renderBootFallback(container, xssPayload);

    assert.ok(card, 'returns rendered fallback element');
    assert.equal(card.getAttribute('role'), 'alert');
    assert.equal(findNode(container, (n) => n.tagName === 'IMG'), null, 'no HTML elements parsed from error string');
    assert.match(container.textContent, /<img src=x onerror="window\.__xss=1">/);

    const button = findNode(container, (n) => n.tagName === 'BUTTON');
    assert.ok(button, 'renders reload button');
    button.click();
    assert.equal(reloads, 1, 'reload button invokes location.reload()');

    // Missing container falls back to document.body; null-proto & throwing toString never throw
    renderBootFallback(null, Object.create(null));
    assert.ok(findNode(doc.body, (n) => n.getAttribute('role') === 'alert'), 'renders into document.body when container is missing');
    renderBootFallback(container, { toString() { throw new Error('boom'); } });
    assert.ok(findNode(container, (n) => n.getAttribute('role') === 'alert'));
  } finally {
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
    globalThis.localStorage = prevStorage;
  }
});

test('useAppCore localizes primitive, null, and frozen Error transport rejections without TypeError', async () => {
  const ui = await loadInteractiveUi(`
    export { useAppCore } from './ui/app/use-app-core.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  ui.exports.setUiLanguage('en');

  let rejection = null;
  const transportCall = async () => {
    throw rejection;
  };
  const mounted = ui.mountHook(() => ui.exports.useAppCore(transportCall, { capabilities: { chat: false } }));
  try {
    for (const raw of ['boom', null, undefined, 0, Object.freeze(new Error('raw frozen error'))]) {
      rejection = raw;
      await assert.rejects(
        () => mounted.current.call('snapshot', {}),
        (err) => err instanceof Error && !/Cannot assign to read only property|Cannot read properties of null/i.test(err.message),
      );
    }

    const nullProto = Object.create(null);
    rejection = nullProto;
    await assert.rejects(
      () => mounted.current.call('snapshot', {}),
      (err) => err instanceof Error && err.cause === nullProto && typeof String(err) === 'string',
    );

    const statusObj = { code: 502 };
    rejection = statusObj;
    await assert.rejects(
      () => mounted.current.call('snapshot', {}),
      (err) => err instanceof Error && err.code === 502 && err.cause === statusObj && /502/.test(err.message),
    );

    const frozenRefMissing = Object.freeze(Object.assign(new Error('missing ref'), { code: 'reference-material-missing' }));
    rejection = frozenRefMissing;
    await assert.rejects(
      () => mounted.current.call('generate', {}),
      (err) =>
        err instanceof Error
        && err.code === 'reference-material-missing'
        && err.cause === frozenRefMissing
        && Boolean(err.recovery?.action === 'generate'),
    );
  } finally {
    mounted.unmount();
    ui.exports.setUiLanguage('zh');
  }
});

test('ui/dev.jsx, web-demo/main.jsx, and ui/desktop.jsx protect root render and boot failures', async () => {
  const renderCalls = [];
  const bootFallbackCalls = [];

  globalThis.__ENTRY_TEST_HOOKS__ = {
    createRoot(rootEl) {
      return {
        render(element) {
          renderCalls.push({ rootEl, element });
        },
      };
    },
    renderBootFallback(container, error) {
      bootFallbackCalls.push({ container, error });
    },
  };

  const entrySpyPlugin = (stubAppPath) => ({
    name: 'entry-test-spy',
    setup(builder) {
      builder.onResolve({ filter: /^react-dom\/client$/ }, () => ({ path: 'react-dom/client', namespace: 'entry-rdom' }));
      builder.onLoad({ filter: /.*/, namespace: 'entry-rdom' }, () => ({
        contents: 'export const createRoot = (el) => globalThis.__ENTRY_TEST_HOOKS__.createRoot(el);',
        loader: 'js',
      }));
      builder.onResolve({ filter: /boot-fallback\.js$/ }, () => ({ path: 'boot-fallback', namespace: 'entry-boot-fb' }));
      builder.onLoad({ filter: /.*/, namespace: 'entry-boot-fb' }, () => ({
        contents: 'export const renderBootFallback = (c, e) => globalThis.__ENTRY_TEST_HOOKS__.renderBootFallback(c, e);',
        loader: 'js',
      }));
      if (stubAppPath) {
        builder.onResolve({ filter: /\.\/App\.jsx$|\.\.\/ui\/App\.jsx$/ }, () => ({ path: 'stub-app', namespace: 'entry-stub-app' }));
        builder.onLoad({ filter: /.*/, namespace: 'entry-stub-app' }, () => ({
          resolveDir: process.cwd(),
          contents: 'import React from "react"; export default function StubApp() { return React.createElement("div", null, "APP"); }',
          loader: 'js',
        }));
        builder.onResolve({ filter: /^\.\/(?:transport|store)\.js$/ }, (args) => (
          args.importer.endsWith('web-demo/main.jsx') || args.importer.endsWith('web-demo\\main.jsx')
            ? { path: args.path, namespace: 'entry-stub-demo' }
            : null
        ));
        builder.onLoad({ filter: /.*/, namespace: 'entry-stub-demo' }, () => ({
          contents: 'export const call = async () => ({}); export const resetDemo = () => {};',
          loader: 'js',
        }));
      }
    },
  });

  try {
    // 1. ui/dev.jsx wraps App in StudyBoundary(scope="standalone") and guards missing #root / boot throw
    await withBrowserGlobals(async () => {
      const ui = await loadInteractiveUi(`import './ui/dev.jsx';`, { plugins: [entrySpyPlugin(true)] });
      assert.equal(renderCalls.length, 1, 'ui/dev.jsx renders when #root exists');
      assert.equal(renderCalls[0].element.props.scope, 'standalone', 'ui/dev.jsx wraps root in StudyBoundary scope="standalone"');
      assert.equal(renderCalls[0].element.type.name, 'StudyBoundary');
      assert.ok(ui);
    }, { document: { title: '', getElementById: () => ({ id: 'root' }) } });

    renderCalls.length = 0;
    bootFallbackCalls.length = 0;
    await withBrowserGlobals(async () => {
      await loadInteractiveUi(`import './ui/dev.jsx';`, { plugins: [entrySpyPlugin(true)] });
      assert.equal(bootFallbackCalls.length, 1, 'ui/dev.jsx calls renderBootFallback when boot throws');
    }, { document: { title: '', getElementById: () => null } });

    // 2. web-demo/main.jsx wraps Demo in StudyBoundary(scope="standalone") and guards boot throw
    renderCalls.length = 0;
    bootFallbackCalls.length = 0;
    await withBrowserGlobals(async () => {
      await loadInteractiveUi(`import './web-demo/main.jsx';`, { plugins: [entrySpyPlugin(true)] });
      assert.equal(renderCalls.length, 1, 'web-demo/main.jsx renders when #root exists');
      assert.equal(renderCalls[0].element.props.scope, 'standalone', 'web-demo/main.jsx wraps root in StudyBoundary scope="standalone"');
      assert.equal(renderCalls[0].element.type.name, 'StudyBoundary');
    }, { document: { title: '', documentElement: { lang: 'en', style: {} }, getElementById: () => ({ id: 'root' }) } });

    renderCalls.length = 0;
    bootFallbackCalls.length = 0;
    await withBrowserGlobals(async () => {
      await loadInteractiveUi(`import './web-demo/main.jsx';`, { plugins: [entrySpyPlugin(true)] });
      assert.equal(bootFallbackCalls.length, 1, 'web-demo/main.jsx calls renderBootFallback when boot throws');
    }, { document: { title: '', documentElement: { lang: 'en', style: {} }, getElementById: () => null } });

    // 3. ui/desktop.jsx catches top-level mountDesktopApp() rejection via renderBootFallback
    bootFallbackCalls.length = 0;
    const rejectingI18nPlugin = {
      name: 'reject-desktop-lang',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/i18n\.js$/ }, (args) => (
          args.importer.endsWith('desktop.jsx') ? { path: resolve(args.resolveDir, args.path), namespace: 'reject-lang' } : null
        ));
        builder.onLoad({ filter: /.*/, namespace: 'reject-lang' }, (args) => ({
          contents: `export * from ${JSON.stringify(args.path)}; export function uiLanguageReady() { return Promise.reject(new Error('i18n boot boom')); }`,
          resolveDir: dirname(args.path),
          loader: 'js',
        }));
      },
    };
    const fakeRoot = { id: 'root' };
    await withBrowserGlobals(async () => {
      await loadInteractiveUi(`export { DesktopRoot } from './ui/desktop.jsx';`, {
        plugins: [entrySpyPlugin(true), rejectingI18nPlugin],
      });
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      assert.equal(bootFallbackCalls.length, 1, 'ui/desktop.jsx catches mountDesktopApp() rejection with renderBootFallback');
      assert.equal(bootFallbackCalls[0].container, fakeRoot);
      assert.match(String(bootFallbackCalls[0].error?.message), /i18n boot boom/);
    }, { document: { title: '', getElementById: (id) => (id === 'root' ? fakeRoot : null) } });
  } finally {
    delete globalThis.__ENTRY_TEST_HOOKS__;
  }
});

test('real Chromium: falsy throws in secondary boundaries & DSH host slot crashes never white-screen', { timeout: 90000 }, async (t) => {
  const hostCrashPlugin = {
    name: 'host-slot-crash-stub',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/host\/workspace\.jsx$/ }, () => ({ path: 'stub-ws', namespace: 'host-slot-stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'host-slot-stub' }, () => ({
        resolveDir: process.cwd(),
        contents: `
          import React from 'react';
          export async function uiLanguageReady() {}
          export function createWorkspaceHost() {
            return {
              Seat() { throw null; },
              SidebarSeat() { return React.createElement('div', null, 'sidebar'); },
              StudyHubPage() { return React.createElement('div', null, 'page'); },
            };
          }
        `,
        loader: 'js',
      }));
      builder.onResolve({ filter: /^\.\/document-preview\/native\.jsx$/ }, () => ({ path: 'stub-doc', namespace: 'host-doc-stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'host-doc-stub' }, () => ({
        resolveDir: process.cwd(),
        contents: `
          import React from 'react';
          export async function uiLanguageReady() {}
          export function createDocumentLearning() {
            return {
              DocumentActions() { throw new Error('toolbar post-load crash'); },
              StudyHtml() { return React.createElement('div', null, 'html'); },
            };
          }
        `,
        loader: 'js',
      }));
    },
  };

  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { PageBoundary } from './ui/app/page-boundary.jsx';
        import { deferredView } from './ui/deferred-view.jsx';
        import { PaneBoundary } from './ui/Settings.jsx';
        import { HostSlotBoundary } from './ui/components/HostBootShell.jsx';
        import { DesktopRoot } from './ui/desktop.jsx';
        import { apply as applyHost } from './ui/host.jsx';
        import { setUiLanguage } from './ui/i18n.js';

        setUiLanguage('zh');
        const CrashFalsy = ({ val }) => { throw val; };
        const DeferredFalsy = deferredView(async () => ({ default: () => { throw ''; } }));
        const PaneFalsy = () => { throw 0; };
        const SlotCrash = () => { throw Object.create(null); };
        const DesktopBootCrash = () => { throw null; };
        const slotCopy = { loading: 'L', failedTitle: 'Slot crashed', failedHint: 'Hint', retry: 'Retry', details: 'Details' };

        const registered = [];
        const dict = {};
        const ctx = {
          get: () => undefined,
          effect(fn) { return fn(); },
          locale: { register: (ns, d) => { dict[ns] = d; return () => {}; }, bind: (ns) => (k) => dict[ns]?.zh?.[k] ?? k },
          slots: { inject: (_n, fn) => fn(), register: (d, component) => { registered.push({ d, component }); return () => {}; } },
          sidebarRightTabs: { register: () => () => {} },
          documentPreviews: { register: () => () => {} },
          inject: (_s, fn) => fn(ctx),
        };
        applyHost(ctx);
        const SeatSlot = registered.find((s) => s.d.id === 'study-workspace').component;
        const ActionsSlot = registered.find((s) => s.d.id === 'study-selection-learning').component;

        createRoot(document.getElementById('app')).render(
          <div>
            <div id="host-shell-alive">host-alive</div>
            <section id="s-page"><PageBoundary><CrashFalsy val={null} /></PageBoundary></section>
            <section id="s-def"><DeferredFalsy /></section>
            <section id="s-pane"><PaneBoundary category={{ id: 'c', Component: PaneFalsy, load: async () => ({ default: () => null }) }} services={{}} /></section>
            <section id="s-slot"><HostSlotBoundary copy={slotCopy}><SlotCrash /></HostSlotBoundary></section>
            <section id="s-desk"><DesktopRoot initialBoot={{ status: 'ready', rpc: async () => ({}), subscribeLibraryEvents: null, error: '' }} AppComponent={DesktopBootCrash} /></section>
            <section id="s-host-seat"><SeatSlot sessionId="s1" openView={() => {}} /></section>
            <section id="s-host-actions"><ActionsSlot sessionId="s1" absolutePath="D:/notes.md" /></section>
          </div>
        );
      `,
      resolveDir: process.cwd(),
      loader: 'jsx',
    },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    plugins: [hostCrashPlugin],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });

  let browser;
  try {
    browser = await launchChromium();
  } catch (error) {
    if (!/browserType\.launch: Executable doesn't exist/.test(String(error.message))) throw error;
    t.skip('Chromium unavailable');
    return;
  }
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'zh-CN' });
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.setContent('<main id="app"></main>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  for (const id of ['#s-page', '#s-def', '#s-pane', '#s-slot', '#s-desk', '#s-host-seat']) {
    const alert = page.locator(`${id} [role="alert"]`);
    await alert.waitFor();
    assert.equal(await alert.count(), 1, `${id} renders accessible alert fallback instead of white screen`);
  }
  assert.equal(await page.locator('#host-shell-alive').innerText(), 'host-alive', 'DocumentActions post-load crash keeps DSH host shell alive');
  const hasDesktopGlobalsStyle = await page.evaluate(() => Boolean(globalThis.document.head.querySelector('style[data-study-desktop-globals]')));
  assert.equal(hasDesktopGlobalsStyle, true, 'DesktopRoot injects study-desktop-globals CSS even when DesktopShell throws on first mount');
  assert.deepEqual(pageErrors, [], 'no uncaught page errors escape the boundaries');
});
