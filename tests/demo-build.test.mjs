import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { buildDemoClient, isUiStylesheetPath, uiStylesheetsAsText } from '../scripts/build-demo.mjs';
import { injectComponentCss } from '../ui/components/css.js';
import {
  LocalPdfDataFactory,
  PDFDocument,
  fileURLToPath,
  loadPdfjs,
  pathToFileURL,
} from '../web-demo/unavailable.js';
import { lstat, readdir, rm, writeFile } from '../web-demo/files.js';
import { isStoreShared } from '../web-demo/store.js';

function withFakeLocalStorage(initial = {}, fn) {
  const prev = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const map = new Map(Object.entries(initial));
  const storage = new Proxy({
    getItem: key => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => { map.set(String(key), String(value)); },
    removeItem: key => { map.delete(String(key)); },
  }, {
    ownKeys: () => [...map.keys()],
    getOwnPropertyDescriptor: (_, prop) => (map.has(String(prop))
      ? { enumerable: true, configurable: true, value: map.get(String(prop)) }
      : undefined),
  });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  const restore = () => {
    if (prev) Object.defineProperty(globalThis, 'localStorage', prev);
    else delete globalThis.localStorage;
  };
  try {
    const out = fn(storage);
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (error) {
    restore();
    throw error;
  }
}

let cachedDemoBuild = null;
function getDemoBuild() {
  if (!cachedDemoBuild) {
    const outdir = join(tmpdir(), `studyhub-demo-build-${process.pid}-${Date.now()}`);
    cachedDemoBuild = buildDemoClient({ outdir, write: false }).then(result => ({ outdir, result }));
  }
  return cachedDemoBuild;
}

function collectStaticJsClosure(metafile) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([key, record]) => [key.replaceAll('\\', '/'), record]));
  const appKey = [...outputs.keys()].find(key => key === 'app.js' || key.endsWith('/app.js'));
  assert.ok(appKey, 'metafile contains app.js entry output');
  const visited = new Set();
  const stack = [appKey];
  while (stack.length) {
    const current = stack.pop();
    if (visited.has(current)) continue;
    visited.add(current);
    for (const edge of outputs.get(current)?.imports || []) {
      if (!edge.external && edge.kind === 'import-statement') stack.push(edge.path.replaceAll('\\', '/'));
    }
  }
  return { outputs, staticKeys: visited };
}

test('buildDemoClient bundles the browser demo without errors, warnings, or server-only leaks', async () => {
  const { outdir, result } = await getDemoBuild();

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);

  const relOutputs = result.outputFiles.map(file => file.path.replaceAll('\\', '/').slice(outdir.replaceAll('\\', '/').length + 1));
  assert.ok(relOutputs.includes('app.js'), 'emits app.js entry bundle');
  assert.ok(relOutputs.includes('app.css'), 'emits app.css stylesheet');

  const inputs = Object.keys(result.metafile.inputs);
  const forbidden = /(^|\/)(lib\/store\.js|proper-lockfile|pdfjs-dist|pdf-lib|@deepseek-ai\/dsh-llm)(\/|$)|^node:url$/;
  const leaked = inputs.filter(input => forbidden.test(input.replaceAll('\\', '/')));
  assert.deepEqual(leaked, [], `unexpected server-only inputs in demo bundle: ${leaked.join(', ')}`);

  const bareNodeImports = [];
  for (const file of result.outputFiles) {
    if (!file.path.endsWith('.js')) continue;
    const matches = file.text.match(/(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*)['"]node:[^'"]+['"]/g);
    if (matches) bareNodeImports.push({ file: file.path, matches });
  }
  assert.deepEqual(bareNodeImports, [], 'emitted JS bundles must not contain bare node:* imports');
});

test('buildDemoClient loads ui/**/*.css as minified text: zero chunks/*.css, banner-only app.css < 8 KB, globals in app.js static closure, lazy CSS in lazy chunks (#2366)', async () => {
  const { outdir, result } = await getDemoBuild();
  const outPrefix = `${outdir.replaceAll('\\', '/')}/`;
  const files = result.outputFiles.map(file => ({
    rel: file.path.replaceAll('\\', '/').slice(outPrefix.length),
    bytes: file.contents.length,
    text: file.text,
  }));

  // 1. ZERO emitted chunks/*.css files; app.css is the sole emitted CSS asset.
  const emittedCss = files.filter(file => file.rel.endsWith('.css')).map(file => file.rel).sort();
  assert.deepEqual(emittedCss, ['app.css'], `expected only app.css (zero chunks/*.css), got ${emittedCss.length} CSS files`);

  // 2. app.css stays under 8 KB, contains banner CSS, and excludes global/lazy ui/**/*.css rules.
  const appCss = files.find(file => file.rel === 'app.css');
  assert.ok(appCss, 'app.css is emitted');
  assert.ok(appCss.bytes < 8 * 1024, `app.css must be < 8 KB (banner only), got ${appCss.bytes} bytes`);
  assert.match(appCss.text, /\.public-demo-banner\b/, 'app.css retains .public-demo-banner styles');
  assert.match(appCss.text, /\.public-demo-dialog\b/, 'app.css retains .public-demo-dialog styles');
  assert.match(appCss.text, /#root\s*>\s*\.study-app\b/, 'app.css retains #root>.study-app layout rule');
  for (const forbiddenSelector of ['.live-class', '.mineru-route-panel', '.board-page', '.reader-page', '.book-page', '.wb-retrain', '.settings-page', '--bg-canvas']) {
    assert.equal(
      appCss.text.includes(forbiddenSelector),
      false,
      `app.css must not bundle ui/**/*.css rule/token ${forbiddenSelector}`,
    );
  }

  // 3. app.js static closure carries minified GLOBAL_CSS injected under study-demo-globals and excludes lazy route CSS inputs.
  const { outputs, staticKeys } = collectStaticJsClosure(result.metafile);
  const staticRels = new Set([...staticKeys].map(key => (key.includes('chunks/') ? key.slice(key.indexOf('chunks/')) : basename(key))));
  const staticInputs = new Set([...staticKeys].flatMap(key => Object.keys(outputs.get(key)?.inputs || []).map(input => input.replaceAll('\\', '/'))));
  const staticJsText = files.filter(file => staticRels.has(file.rel)).map(file => file.text).join('\n');
  assert.ok(staticJsText.includes('study-demo-globals'), 'app.js static closure registers study-demo-globals marker');
  for (const expectedGlobal of [
    '--bg-canvas',
    'data-palette=oled',
    'data-craft=refined',
    'data-minimal=on',
    'data-accent=jade',
    '.audio-dashboard',
  ]) {
    assert.ok(
      staticJsText.includes(expectedGlobal),
      `app.js static closure must carry minified global CSS token/selector ${expectedGlobal}`,
    );
  }
  assert.equal(
    staticJsText.includes('/* ── Theme tokens'),
    false,
    'ui/**/*.css strings in static closure must be minified by stylesheetText (comments stripped)',
  );

  // 4. Lazy route CSS modules stay out of app.js's static closure and ship minified with their markers in lazy JS chunks.
  const lazyJsFiles = files.filter(file => file.rel.startsWith('chunks/') && file.rel.endsWith('.js') && !staticRels.has(file.rel));
  assert.ok(lazyJsFiles.length > 0, 'lazy JS chunks exist');
  const lazyInputs = new Set(
    [...outputs.entries()]
      .filter(([key]) => !staticKeys.has(key) && key.endsWith('.js'))
      .flatMap(([, record]) => Object.keys(record.inputs || []).map(input => input.replaceAll('\\', '/'))),
  );
  const lazyJsText = lazyJsFiles.map(file => file.text).join('\n');
  for (const [cssFile, selector, marker] of [
    ['ui/live-class.css', '.live-class', 'study-live-class'],
    ['ui/board/board.css', '.board-page', 'study-board'],
    ['ui/book/book.css', '.book-page', 'study-book'],
    ['ui/wrongbook.css', '.wb-retrain', 'study-wrongbook'],
    ['ui/settings.css', '.settings-page', 'study-settings'],
  ]) {
    assert.equal(staticInputs.has(cssFile), false, `${cssFile} must stay out of app.js static closure`);
    assert.equal(lazyInputs.has(cssFile), true, `${cssFile} must be bundled in a lazy JS chunk`);
    assert.ok(lazyJsText.includes(selector), `lazy chunks preserve minified selector ${selector} from ${cssFile}`);
    assert.ok(lazyJsText.includes(marker), `lazy chunks preserve CSS injection marker ${marker} for ${cssFile}`);
  }
});

test('isUiStylesheetPath scopes ui/**/*.css strictly across POSIX and Windows paths', () => {
  const posixUi = '/workspace/studyhub/ui';
  assert.equal(isUiStylesheetPath('/workspace/studyhub/ui/tokens.css', posixUi), true);
  assert.equal(isUiStylesheetPath('/workspace/studyhub/ui/review/question.css', posixUi), true);
  assert.equal(isUiStylesheetPath('/workspace/studyhub/web-demo/banner.css', posixUi), false);
  assert.equal(isUiStylesheetPath('/workspace/studyhub/ui/../web-demo/banner.css', posixUi), false);
  assert.equal(isUiStylesheetPath('/workspace/studyhub/ui-extra/theme.css', posixUi), false);
  assert.equal(isUiStylesheetPath('/workspace/studyhub/node_modules/pkg/ui/style.css', posixUi), false);
  assert.equal(isUiStylesheetPath('/workspace/studyhub/ui/styles.js', posixUi), false);

  const winUi = 'C:\\workspace\\studyhub\\ui';
  assert.equal(isUiStylesheetPath('C:\\workspace\\studyhub\\ui\\tokens.css', winUi), true);
  assert.equal(isUiStylesheetPath('c:\\workspace\\studyhub\\ui\\review\\question.css', winUi), true);
  assert.equal(isUiStylesheetPath('C:\\workspace\\studyhub\\web-demo\\banner.css', winUi), false);
  assert.equal(isUiStylesheetPath('C:\\workspace\\studyhub\\ui\\..\\web-demo\\banner.css', winUi), false);
  assert.equal(isUiStylesheetPath('C:\\workspace\\studyhub\\ui-extra\\theme.css', winUi), false);
  assert.equal(isUiStylesheetPath('D:\\workspace\\studyhub\\ui\\tokens.css', winUi), false);

  const uncUi = '\\\\server\\share\\studyhub\\ui';
  assert.equal(isUiStylesheetPath('\\\\server\\share\\studyhub\\ui\\tokens.css', uncUi), true);
  assert.equal(isUiStylesheetPath('\\\\server\\share\\studyhub\\ui\\review\\question.css', uncUi), true);
  assert.equal(isUiStylesheetPath('\\\\server\\share\\studyhub\\web-demo\\banner.css', uncUi), false);
  assert.equal(isUiStylesheetPath('\\\\other\\share\\studyhub\\ui\\tokens.css', uncUi), false);
});

test('web-demo/main.jsx injects style[data-study-demo-globals] before createRoot().render() in exact cascade order (#2366)', async () => {
  const realRequire = createRequire(import.meta.url);
  const compiled = await build({
    entryPoints: ['web-demo/main.jsx'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom'],
    jsx: 'automatic',
    plugins: [
      uiStylesheetsAsText,
      {
        name: 'demo-boot-css-order-spy',
        setup(b) {
          b.onLoad({ filter: /[\\/]web-demo[\\/]banner\.css$/ }, () => ({ contents: '', loader: 'js' }));
          b.onResolve({ filter: /^react-dom\/client$/ }, () => ({ path: 'react-dom/client', namespace: 'demo-spy' }));
          b.onLoad({ filter: /.*/, namespace: 'demo-spy' }, () => ({
            contents: 'export const createRoot = (el) => globalThis.__DEMO_CSS_TEST__.createRoot(el);',
            loader: 'js',
          }));
          b.onResolve({ filter: /^\.\.\/ui\/App\.jsx$/ }, () => ({ path: 'stub-app', namespace: 'demo-spy-app' }));
          b.onLoad({ filter: /.*/, namespace: 'demo-spy-app' }, () => ({
            contents: 'export default function StubApp() { return null; }',
            loader: 'js',
          }));
          b.onResolve({ filter: /^\.\/(?:transport|store)\.js$/ }, (args) => (
            /[\\/]web-demo[\\/]main\.jsx$/.test(args.importer) ? { path: args.path, namespace: 'demo-spy-dep' } : null
          ));
          b.onLoad({ filter: /.*/, namespace: 'demo-spy-dep' }, () => ({
            contents: 'export const call = async () => ({}); export const resetDemo = () => {};',
            loader: 'js',
          }));
        },
      },
    ],
    logLevel: 'silent',
  });

  const styles = [];
  const stylesAtRender = [];
  const head = {
    querySelector: (sel) => {
      const match = /^style\[data-([\w-]+)\]$/.exec(sel);
      return match ? styles.find((el) => el.attrs.has(`data-${match[1]}`)) || null : null;
    },
    appendChild: (el) => { styles.push(el); return el; },
  };
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevSpy = Object.getOwnPropertyDescriptor(globalThis, '__DEMO_CSS_TEST__');
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      head,
      documentElement: { lang: 'en', style: {} },
      getElementById: (id) => (id === 'root' ? { id: 'root' } : null),
      createElement: () => ({ attrs: new Map(), textContent: '', setAttribute(k, v) { this.attrs.set(k, v); } }),
    },
  });
  Object.defineProperty(globalThis, '__DEMO_CSS_TEST__', {
    configurable: true,
    value: {
      createRoot() {
        return {
          render() {
            stylesAtRender.push(...styles.map((el) => [...el.attrs.keys()][0]));
            // Simulate a child component injecting its own stylesheet during mount: global CSS must stay at index 0.
            injectComponentCss('.child-sheet{color:red}', 'study-language');
          },
        };
      },
    },
  });

  try {
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(realRequire, mod, mod.exports);

    // 1. style[data-study-demo-globals] was already present at index 0 before createRoot().render() executed
    //    (guarantees index-0 cascade order and styled CrashFallback even on first-mount render throws).
    assert.deepEqual(stylesAtRender, ['data-study-demo-globals']);
    assert.deepEqual(
      styles.map((el) => [...el.attrs.keys()][0]),
      ['data-study-demo-globals', 'data-study-language'],
      'global CSS stays ahead of child stylesheets in document.head',
    );

    // 2. Exact cascade order matches ui/desktop.jsx (tokens -> themes -> craft -> minimal -> accent -> audio-dashboard).
    const globalCss = styles[0].textContent;
    const positions = [
      '--bg-canvas',
      '.study-app[data-palette=oled]',
      '.study-app[data-craft=refined]',
      '.study-app[data-minimal=on]',
      '[data-accent=jade]',
      '.audio-dashboard{',
    ].map((token) => ({ token, idx: globalCss.indexOf(token) }));
    for (const { token, idx } of positions) assert.ok(idx >= 0, `GLOBAL_CSS contains ${token}`);
    for (let i = 1; i < positions.length; i += 1) {
      assert.ok(
        positions[i - 1].idx < positions[i].idx,
        `cascade order violated: ${positions[i - 1].token} (${positions[i - 1].idx}) must precede ${positions[i].token} (${positions[i].idx})`,
      );
    }

    // 3. Re-injecting (idempotent useComponentCss in Demo) keeps a single element at index 0.
    injectComponentCss(globalCss, 'study-demo-globals');
    assert.equal(styles.filter((el) => el.attrs.has('data-study-demo-globals')).length, 1);
    assert.equal([...styles[0].attrs.keys()][0], 'data-study-demo-globals');
  } finally {
    if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc);
    else delete globalThis.document;
    if (prevSpy) Object.defineProperty(globalThis, '__DEMO_CSS_TEST__', prevSpy);
    else delete globalThis.__DEMO_CSS_TEST__;
  }
});

test('web-demo/unavailable.js URL and server-PDF stubs behave cleanly at runtime', async () => {
  const samplePath = '/demo/books/Chapter 1 #intro?v=2%20final.pdf';
  const fileUrl = pathToFileURL(samplePath);
  assert.ok(fileUrl instanceof URL);
  assert.equal(fileUrl.protocol, 'file:');
  assert.equal(fileURLToPath(fileUrl), samplePath);
  assert.equal(fileURLToPath(fileUrl.href), samplePath);
  assert.equal(fileURLToPath(new URL('https://demo.example/skills/study-book/')), '/skills/study-book/');
  assert.equal(fileURLToPath('/demo/plain-path'), '/demo/plain-path');

  await withFakeLocalStorage({ 'study-ui-language': 'en' }, async () => {
    const enPattern = /requires the installed plugin/;
    await assert.rejects(() => loadPdfjs(), enPattern);
    await assert.rejects(() => new LocalPdfDataFactory({}).fetch({ kind: 'cmaps', filename: 'a.bcmap' }), enPattern);
    await assert.rejects(() => PDFDocument.load(new Uint8Array()), enPattern);
    await assert.rejects(() => PDFDocument.create(), enPattern);
  });

  await withFakeLocalStorage({ 'study-ui-language': 'zh' }, async () => {
    const zhPattern = /此功能需要本地插件/;
    await assert.rejects(() => loadPdfjs(), zhPattern);
    await assert.rejects(() => new LocalPdfDataFactory({}).fetch({ kind: 'cmaps', filename: 'a.bcmap' }), zhPattern);
    await assert.rejects(() => PDFDocument.load(new Uint8Array()), zhPattern);
    await assert.rejects(() => PDFDocument.create(), zhPattern);
  });
});

test('web-demo/files.js lstat/readdir and web-demo/store.js isStoreShared match browser demo semantics', async () => {
  assert.equal(isStoreShared({}), false);
  assert.equal(isStoreShared(null), false);

  await withFakeLocalStorage({}, async () => {
    await assert.rejects(() => lstat('/demo/study/sidecar'), { code: 'ENOENT' });
    await assert.rejects(() => readdir('/demo/study/sidecar', { withFileTypes: true }), { code: 'ENOENT' });

    await writeFile('/demo/study/sidecar/b.json', '{"b":2}');
    await writeFile('/demo/study/sidecar/a.json', '{"a":1}');
    await writeFile('/demo/study/sidecar/nested/c.json', '{"c":3}');

    const fileStat = await lstat('/demo/study/sidecar/a.json');
    assert.equal(fileStat.isFile(), true);
    assert.equal(fileStat.isDirectory(), false);
    assert.equal(fileStat.isSymbolicLink(), false);

    const dirStat = await lstat('/demo/study/sidecar');
    assert.equal(dirStat.isFile(), false);
    assert.equal(dirStat.isDirectory(), true);
    assert.equal(dirStat.isSymbolicLink(), false);

    const names = await readdir('/demo/study/sidecar');
    assert.deepEqual(names, ['a.json', 'b.json', 'nested']);

    const entries = await readdir('/demo/study/sidecar', { withFileTypes: true });
    assert.deepEqual(
      entries.map(entry => ({
        name: entry.name,
        file: entry.isFile(),
        dir: entry.isDirectory(),
        symlink: entry.isSymbolicLink(),
      })),
      [
        { name: 'a.json', file: true, dir: false, symlink: false },
        { name: 'b.json', file: true, dir: false, symlink: false },
        { name: 'nested', file: false, dir: true, symlink: false },
      ],
    );

    await rm('/demo/study/sidecar/a.json');
    await assert.rejects(() => lstat('/demo/study/sidecar/a.json'), { code: 'ENOENT' });
  });
});
