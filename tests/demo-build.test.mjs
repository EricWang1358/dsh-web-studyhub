import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm as fsRm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL as nodePathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build as esbuild } from 'esbuild';
import { browserService, buildDemoClient, demoEnglishOnDemand } from '../scripts/build-demo.mjs';
import { SAMPLE_COMPANION_DEFS, getSampleCompanionBundle } from '../web-demo/sample-companions.js';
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

test('buildDemoClient bundles the browser demo without errors, warnings, or server-only leaks', async () => {
  const outdir = join(tmpdir(), `studyhub-demo-build-${process.pid}-${Date.now()}`);
  const result = await buildDemoClient({ outdir, write: false });

  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);

  const relOutputs = result.outputFiles.map(file => file.path.replaceAll('\\', '/').slice(outdir.replaceAll('\\', '/').length + 1));
  assert.ok(relOutputs.includes('app.js'), 'emits app.js entry bundle');
  assert.ok(relOutputs.includes('app.css'), 'emits app.css stylesheet');

  // Guardrail (#2366): ui/**/*.css must load as minified text (matching DSH host & desktop builds)
  // so esbuild emits zero dead unlinked chunks/*.css files and keeps render-blocking app.css banner-only.
  const cssOutputs = relOutputs.filter(rel => rel.endsWith('.css'));
  assert.deepEqual(cssOutputs, ['app.css'], `demo build must emit only app.css (got ${cssOutputs.length} CSS files)`);
  const chunkCssOutputs = relOutputs.filter(rel => rel.startsWith('chunks/') && rel.endsWith('.css'));
  assert.deepEqual(chunkCssOutputs, [], 'demo build must emit zero unlinked chunks/*.css files');

  const appCssFile = result.outputFiles.find(file => file.path.replaceAll('\\', '/').endsWith('/app.css'));
  assert.ok(appCssFile, 'app.css output file present');
  assert.ok(
    appCssFile.contents.length < 8 * 1024,
    `render-blocking app.css must stay < 8 KB banner-only (got ${appCssFile.contents.length} B)`,
  );
  assert.match(appCssFile.text, /\.public-demo-banner\b/, 'app.css retains web-demo/banner.css rules');
  assert.match(appCssFile.text, /\.public-demo-dialog\b/, 'app.css retains web-demo/banner.css dialog rules');
  for (const lazySelector of [/\.board-/, /\.task-console\b/, /\.wrongbook-/, /\.settings-pane\b/]) {
    assert.doesNotMatch(
      appCssFile.text,
      lazySelector,
      `app.css must not eagerly bundle lazy-route CSS (${lazySelector})`,
    );
  }

  // Static import closure of app.js injects GLOBAL_CSS via useComponentCss('study-demo-globals'),
  // while lazy route chunks carry their own ui/**/*.css strings for useInjectCss.
  const outPrefix = `${outdir.replaceAll('\\', '/')}/`;
  const relOf = filePath => {
    const normalized = filePath.replaceAll('\\', '/');
    const idx = normalized.indexOf(outPrefix);
    if (idx >= 0) return normalized.slice(idx + outPrefix.length);
    const marker = basename(outdir) + '/';
    const markerIdx = normalized.indexOf(marker);
    return markerIdx >= 0 ? normalized.slice(markerIdx + marker.length) : basename(normalized);
  };
  const filesByRel = new Map(result.outputFiles.map(file => [relOf(file.path), file]));
  const metaByRel = new Map(Object.entries(result.metafile.outputs).map(([path, meta]) => [relOf(path), meta]));
  const staticClosureOf = entry => {
    const visited = new Set();
    const stack = [entry];
    while (stack.length) {
      const current = stack.pop();
      if (!current || visited.has(current)) continue;
      visited.add(current);
      for (const edge of metaByRel.get(current)?.imports || []) {
        if (!edge.external && edge.kind === 'import-statement') stack.push(relOf(edge.path));
      }
    }
    return visited;
  };
  const staticClosure = staticClosureOf('app.js');
  const firstScreenJs = [...staticClosure].map(rel => filesByRel.get(rel)?.text || '').join('\n');
  assert.ok(firstScreenJs.includes('study-demo-globals'), 'app.js static closure registers study-demo-globals style marker');
  assert.ok(firstScreenJs.includes('--bg-canvas'), 'app.js static closure includes minified ui/tokens.css (--bg-canvas)');
  assert.ok(firstScreenJs.includes('data-craft'), 'app.js static closure includes ui/appearance-craft.css');
  assert.ok(firstScreenJs.includes('data-minimal'), 'app.js static closure includes ui/appearance-minimal.css');

  const firstScreenInputs = new Set();
  let staticRawBytes = 0;
  let staticGzipBytes = 0;
  for (const rel of staticClosure) {
    const file = filesByRel.get(rel);
    if (file) {
      staticRawBytes += file.contents.length;
      staticGzipBytes += gzipSync(file.contents).length;
    }
    for (const input of Object.keys(metaByRel.get(rel)?.inputs || {})) firstScreenInputs.add(input);
  }
  const normalizedFirstScreenInputs = [...firstScreenInputs].map(p => p.replaceAll('\\', '/'));

  // Guardrail (#2424, #2469): companion compiler, TemML, first-visit seeder, preset model,
  // action-only backend chains, and the English UI/message catalogue must stay out of app.js static first-load closure.
  assert.equal(
    normalizedFirstScreenInputs.some(p => /(^|\/)temml(\/|$)/.test(p)),
    false,
    'temml must stay out of app.js static closure',
  );
  assert.equal(
    normalizedFirstScreenInputs.some(p => /^ui\/locales\/en[^/]*\.json$/.test(p)),
    false,
    'ui/locales/en*.json fragments must stay out of app.js static closure',
  );
  for (const deferredInput of [
    'ui/english-catalogue.js',
    'ui/locales/en.json',
    'lib/application-messages-en.js',
    'lib/companion-template/template-runtime.js',
    'lib/companion-template/template-styles.js',
    'lib/companion-template/render-html.js',
    'lib/companion/companion-lesson.js',
    'lib/companion/lesson-compile.js',
    'lib/companion/lesson-data.js',
    'lib/companion/lesson-import.js',
    'lib/companion/lesson-repair.js',
    'lib/companion/lesson-state.js',
    'web-demo/sample-companions.js',
    'web-demo/seed.js',
    'web-demo/model.js',
    'lib/assist.js',
    'lib/generation.js',
    'lib/assessment-quality.js',
    'lib/coach.js',
    'lib/skeleton.js',
    'lib/workflows.js',
    'lib/audio-settings.js',
    'lib/audio-file.js',
    'lib/live-local-install.js',
    'lib/board.js',
  ]) {
    assert.equal(
      firstScreenInputs.has(deferredInput),
      false,
      `deferred module ${deferredInput} must stay out of app.js static closure`,
    );
  }

  for (const lazyInput of [
    'ui/english-catalogue.js',
    'web-demo/sample-companions.js',
    'web-demo/seed.js',
    'lib/board.js',
    'lib/assist.js',
  ]) {
    const ownerEntry = [...metaByRel.entries()].find(([, meta]) => Object.keys(meta.inputs || {}).includes(lazyInput));
    assert.ok(ownerEntry, `dynamic chunk exists for ${lazyInput}`);
    assert.equal(staticClosure.has(ownerEntry[0]), false, `${lazyInput} chunk stays lazy (not in app.js static closure)`);
  }

  // English catalogue chunk (#2469): owns ui/english-catalogue.js, all ui/locales/en*.json, and lib/application-messages-en.js,
  // reached strictly through dynamic import while lib/application-messages.js remains shared.
  const englishOwner = [...metaByRel.entries()].find(([, meta]) => Object.keys(meta.inputs || {}).includes('ui/english-catalogue.js'));
  assert.ok(englishOwner, 'english-catalogue chunk exists');
  const englishChunkInputs = Object.keys(englishOwner[1].inputs || {}).map(p => p.replaceAll('\\', '/'));
  assert.ok(englishChunkInputs.includes('lib/application-messages-en.js'), 'english-catalogue chunk owns lib/application-messages-en.js');
  assert.ok(
    englishChunkInputs.filter(p => /^ui\/locales\/en[^/]*\.json$/.test(p)).length >= 60,
    'english-catalogue chunk owns ui/locales/en*.json fragments',
  );
  for (const [other, meta] of metaByRel.entries()) {
    for (const edge of meta.imports || []) {
      if (!edge.external && relOf(edge.path) === englishOwner[0]) {
        assert.equal(edge.kind, 'dynamic-import', `${other} must dynamically import ${englishOwner[0]}`);
      }
    }
  }

  // First-visit seeder chunk must use build-time precomputed companion metadata and never pull the compiler/TemML.
  const seedOwner = [...metaByRel.entries()].find(([, meta]) => Object.keys(meta.inputs || {}).includes('web-demo/seed.js'));
  assert.ok(seedOwner, 'seed chunk exists');
  const seedInputs = [...staticClosureOf(seedOwner[0])].flatMap(rel => Object.keys(metaByRel.get(rel)?.inputs || {})).map(p => p.replaceAll('\\', '/'));
  assert.equal(seedInputs.some(p => /(^|\/)temml(\/|$)/.test(p)), false, 'seed chunk must not pull temml');
  for (const forbiddenInSeed of [
    'web-demo/sample-companions.js',
    'lib/companion-template/render-html.js',
    'lib/companion-template/template-runtime.js',
    'lib/companion-template/template-styles.js',
  ]) {
    assert.equal(seedInputs.includes(forbiddenInSeed), false, `seed chunk must not statically import ${forbiddenInSeed}`);
  }

  // Quantitative first-load budgets (~5% headroom over measured post-#2469 static closure: 208 chunks / 2,235 KB raw / 806 KB gz).
  assert.ok(
    staticClosure.size <= 220,
    `app.js static closure chunk count must stay <= 220 (got ${staticClosure.size})`,
  );
  assert.ok(
    staticRawBytes <= 2_350_000,
    `app.js static closure raw size must stay <= 2,350,000 B (got ${staticRawBytes} B)`,
  );
  assert.ok(
    staticGzipBytes <= 850_000,
    `app.js static closure gzipped size must stay <= 850,000 B (got ${staticGzipBytes} B)`,
  );
  for (const [componentInput, cssInput, marker] of [
    ['ui/Board.jsx', 'ui/board/board.css', 'study-board'],
    ['ui/Settings.jsx', 'ui/settings.css', 'study-settings'],
    ['ui/tasks/TaskConsole.jsx', 'ui/tasks/task-console.css', 'study-task-console'],
  ]) {
    assert.equal(
      firstScreenInputs.has(cssInput),
      false,
      `lazy-route stylesheet ${cssInput} must stay out of app.js static closure`,
    );
    const ownerEntry = [...metaByRel.entries()].find(([, meta]) => Object.keys(meta.inputs || {}).includes(componentInput));
    assert.ok(ownerEntry, `lazy chunk exists for ${componentInput}`);
    assert.equal(staticClosure.has(ownerEntry[0]), false, `${componentInput} chunk stays lazy`);
    const lazyClosure = staticClosureOf(ownerEntry[0]);
    const lazyInputs = new Set();
    for (const rel of lazyClosure) {
      for (const input of Object.keys(metaByRel.get(rel)?.inputs || {})) lazyInputs.add(input);
    }
    assert.ok(
      lazyInputs.has(cssInput),
      `${ownerEntry[0]} static closure includes ${cssInput} as CSS text for useInjectCss`,
    );
    const lazyText = [...lazyClosure].map(rel => filesByRel.get(rel)?.text || '').join('\n');
    assert.ok(lazyText.includes(marker), `${ownerEntry[0]} registers ${marker} style marker`);
  }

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

test('build-time precomputed companion metadata and titles stay drift-free from sample-companions.js', async () => {
  const compileViaBrowserPlugin = async entryPoint => {
    const built = await esbuild({
      absWorkingDir: process.cwd(),
      entryPoints: [entryPoint],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      charset: 'utf8',
      write: false,
      metafile: true,
      plugins: [browserService],
    });
    assert.deepEqual(built.errors, []);
    const bundledInputs = Object.keys(built.metafile.inputs).map(p => p.replaceAll('\\', '/'));
    assert.equal(bundledInputs.includes('web-demo/sample-companions.js'), false, `${entryPoint} browser output must not import sample-companions.js`);
    assert.equal(bundledInputs.some(p => /(^|\/)temml(\/|$)/.test(p)), false, `${entryPoint} browser output must not import temml`);
    const dataUrl = `data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text, 'utf8').toString('base64')}`;
    return import(dataUrl);
  };

  const builtMetaMod = await compileViaBrowserPlugin('web-demo/sample-companion-meta.js');
  const expectedMeta = SAMPLE_COMPANION_DEFS.map(def => {
    const bundle = getSampleCompanionBundle(def.id, 'en');
    return {
      id: bundle.id,
      title: bundle.title,
      lessonId: bundle.lessonId,
      bytes: bundle.bytes,
      sha256: bundle.sha256,
      slideCount: bundle.lesson.slides.length,
      projectedSource: bundle.projectedSource,
    };
  });
  assert.deepEqual(builtMetaMod.SAMPLE_COMPANION_META, expectedMeta);

  const builtTitlesMod = await compileViaBrowserPlugin('web-demo/sample-companion-titles.js');
  for (const def of SAMPLE_COMPANION_DEFS) {
    assert.equal(builtTitlesMod.sampleCompanionTitle(def.id, 'en'), def.titles.en);
    assert.equal(builtTitlesMod.sampleCompanionTitle(def.id, 'zh'), def.titles.zh);
  }
  assert.equal(builtTitlesMod.sampleCompanionTitle('comp-unknown-id', 'en'), null);
  assert.equal(builtTitlesMod.sampleCompanionTitle('comp-unknown-id', 'zh'), null);
});

test('demoEnglishOnDemand defers English catalogue in zh mode, hydrates ui() + lib/application-messages.js, and boots web-demo/main.jsx without Chinese flash', async t => {
  const tempRoot = await mkdtemp(join(tmpdir(), 'studyhub-demo-i18n-'));
  t.after(async () => fsRm(tempRoot, { recursive: true, force: true }));

  const reactStub = {
    name: 'demo-i18n-react-stub',
    setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'demo-i18n-react-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'demo-i18n-react-stub' }, () => ({
        contents: 'export default {}; export const useSyncExternalStore = subscribe => subscribe; export const useState = v => [v, () => {}]; export const useEffect = () => {}; export const useRef = v => ({ current: v });',
        loader: 'js',
      }));
      b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: 'react/jsx-runtime', namespace: 'demo-i18n-jsx-stub' }));
      b.onLoad({ filter: /.*/, namespace: 'demo-i18n-jsx-stub' }, () => ({
        contents: 'export const Fragment = Symbol("Fragment"); export const jsx = (type, props) => ({ type, props }); export const jsxs = jsx;',
        loader: 'js',
      }));
    },
  };

  const buildHarness = async (name) => {
    const outdir = join(tempRoot, name);
    await esbuild({
      absWorkingDir: process.cwd(),
      stdin: {
        contents: `
          export * from './ui/i18n.js';
          export { localizeAppMessage, localizeAppResponse, localizedAppError } from './lib/application-messages.js';
        `,
        resolveDir: process.cwd(),
        sourcefile: 'demo-i18n-harness.js',
      },
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'browser',
      charset: 'utf8',
      outdir,
      entryNames: 'harness',
      chunkNames: '[name]-[hash]',
      plugins: [reactStub, browserService, demoEnglishOnDemand],
      logLevel: 'silent',
    });
    return join(outdir, 'harness.js');
  };

  // 1. Saved 'zh': stays unloaded, serves Chinese ui() and lib/application-messages, then hydrates both on zh -> en switch.
  const zhHarnessPath = await buildHarness('zh-switch');
  await withFakeLocalStorage({ 'study-ui-language': 'zh' }, async (storage) => {
    const mod = await import(nodePathToFileURL(zhHarnessPath).href);
    assert.equal(mod.getUiLanguage(), 'zh');
    assert.equal(mod.englishCatalogueLoaded(), false, 'zh mode loads without English catalogue');
    assert.equal(mod.ENGLISH_SOURCES, null);
    await mod.uiLanguageReady();
    assert.equal(mod.englishCatalogueLoaded(), false, 'uiLanguageReady resolves in zh without fetching English');
    assert.equal(mod.ui('复习'), '复习');
    assert.equal(mod.localizeAppMessage('这个操作现在不可用。', 'zh'), '这个操作现在不可用。');

    const seen = [];
    const unsubscribe = mod.useUiLanguage()(() => seen.push(mod.ui('复习')));
    mod.setUiLanguage('en');
    assert.equal(mod.getUiLanguage(), 'zh', 'language stays zh until English chunk finishes loading');
    assert.deepEqual(seen, []);

    await mod.loadEnglishCatalogue();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(mod.englishCatalogueLoaded(), true);
    assert.equal(mod.getUiLanguage(), 'en');
    assert.equal(storage.getItem('study-ui-language'), 'en');
    assert.deepEqual(seen, ['Review'], 'subscribers re-render once already in English');
    assert.equal(mod.ui('复习'), 'Review');
    assert.equal(mod.uiMessage('这个操作现在不可用。'), 'That is not available right now.');
    assert.equal(
      mod.localizeAppMessage('这个操作现在不可用。', 'en'),
      'That is not available right now.',
      'lib/application-messages.js localizeAppMessage is hydrated by loadEnglishCatalogue()',
    );
    const localizedResp = mod.localizeAppResponse(
      { status: 'failed', error: { message: '这个操作现在不可用。' } },
      'job.get',
      'en',
    );
    assert.equal(
      localizedResp.error.message,
      'That is not available right now.',
      'lib/application-messages.js localizeAppResponse is hydrated by loadEnglishCatalogue()',
    );
    assert.equal(
      mod.localizedAppError(new Error('这个操作现在不可用。'), 'en').message,
      'That is not available right now.',
      'lib/application-messages.js localizedAppError is hydrated by loadEnglishCatalogue()',
    );
    unsubscribe();
  });

  // 2. Real web-demo/main.jsx boot under demoEnglishOnDemand:
  //    - saved 'zh': mounts synchronously without loading the English chunk.
  //    - first visit (!saved, even on a zh-CN browser): awaits loadEnglishCatalogue() before first render -> zero Chinese flash.
  const mainStubPlugin = {
    name: 'demo-main-boot-stubs',
    setup(b) {
      b.onResolve({ filter: /^react-dom\/client$/ }, () => ({ path: 'rdom', namespace: 'demo-main-stub' }));
      b.onResolve({ filter: /\.(css)$|ui\/styles\.js$|ui\/App\.jsx$|ui\/components\/css\.js$|ui\/host\/StudyBoundary\.jsx$|ui\/host\/boot-fallback\.js$|web-demo\/(?:transport|store)\.js$|^\.\/(?:transport|store)\.js$/ }, args => ({
        path: args.path,
        namespace: 'demo-main-stub',
      }));
      b.onLoad({ filter: /.*/, namespace: 'demo-main-stub' }, args => {
        if (args.path === 'rdom') {
          return {
            contents: 'export const createRoot = el => ({ render(tree) { globalThis.__DEMO_BOOT_SPY__.onRender(el, tree); } });',
            loader: 'js',
          };
        }
        if (args.path.endsWith('boot-fallback.js')) {
          return { contents: 'export const renderBootFallback = (el, err) => globalThis.__DEMO_BOOT_SPY__.onFallback(el, err);', loader: 'js' };
        }
        if (args.path.endsWith('css.js')) return { contents: 'export const useComponentCss = () => {};', loader: 'js' };
        if (args.path.endsWith('transport.js')) return { contents: 'export const call = async () => ({});', loader: 'js' };
        if (args.path.endsWith('store.js')) return { contents: 'export const resetDemo = () => {};', loader: 'js' };
        return { contents: 'export default function Stub() { return null; }', loader: 'js' };
      });
    },
  };

  const buildMainBoot = async (name) => {
    const outdir = join(tempRoot, name);
    await esbuild({
      absWorkingDir: process.cwd(),
      stdin: {
        contents: `
          import './web-demo/main.jsx';
          export { englishCatalogueLoaded, getUiLanguage, ui } from './ui/i18n.js';
          export { localizeAppMessage } from './lib/application-messages.js';
        `,
        resolveDir: process.cwd(),
        sourcefile: 'demo-main-boot.jsx',
      },
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'browser',
      jsx: 'automatic',
      charset: 'utf8',
      outdir,
      entryNames: 'main',
      chunkNames: '[name]-[hash]',
      plugins: [reactStub, mainStubPlugin, browserService, demoEnglishOnDemand],
      logLevel: 'silent',
    });
    return join(outdir, 'main.js');
  };

  const runBootScenario = async ({ name, saved, navigatorLang }) => {
    const entryPath = await buildMainBoot(name);
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const prevWin = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const renders = [];
    const fallbacks = [];
    let resolveRender;
    const rendered = new Promise(r => { resolveRender = r; });
    const fakeRoot = { id: 'root' };
    globalThis.__DEMO_BOOT_SPY__ = {
      onRender(el, tree) {
        renders.push({ el, tree });
        resolveRender();
      },
      onFallback(el, err) {
        fallbacks.push({ el, err });
        resolveRender();
      },
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { documentElement: { lang: 'en' }, getElementById: id => (id === 'root' ? fakeRoot : null) },
    });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { addEventListener: () => {} } });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: navigatorLang, languages: [navigatorLang] },
    });
    try {
      return await withFakeLocalStorage(saved ? { 'study-ui-language': saved } : {}, async (storage) => {
        const mod = await import(nodePathToFileURL(entryPath).href);
        const mountedSynchronously = renders.length === 1;
        await rendered;
        return {
          mountedSynchronously,
          renders,
          fallbacks,
          loaded: mod.englishCatalogueLoaded(),
          language: mod.getUiLanguage(),
          reviewLabel: mod.ui('复习'),
          appMessageEn: mod.localizeAppMessage('这个操作现在不可用。', 'en'),
          storedLanguage: storage.getItem('study-ui-language'),
        };
      });
    } finally {
      delete globalThis.__DEMO_BOOT_SPY__;
      if (prevDoc) Object.defineProperty(globalThis, 'document', prevDoc); else delete globalThis.document;
      if (prevWin) Object.defineProperty(globalThis, 'window', prevWin); else delete globalThis.window;
      if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav); else delete globalThis.navigator;
    }
  };

  const zhBoot = await runBootScenario({ name: 'boot-zh', saved: 'zh', navigatorLang: 'zh-CN' });
  assert.deepEqual(zhBoot.fallbacks, []);
  assert.equal(zhBoot.mountedSynchronously, true, 'saved zh mounts synchronously');
  assert.equal(zhBoot.loaded, false, 'saved zh never downloads the English chunk');
  assert.equal(zhBoot.language, 'zh');
  assert.equal(zhBoot.reviewLabel, '复习');

  const firstVisitBoot = await runBootScenario({ name: 'boot-first-visit', saved: null, navigatorLang: 'zh-CN' });
  assert.deepEqual(firstVisitBoot.fallbacks, []);
  assert.equal(firstVisitBoot.mountedSynchronously, false, 'first visit awaits English chunk before first render');
  assert.equal(firstVisitBoot.renders.length, 1);
  assert.equal(firstVisitBoot.loaded, true, 'first visit loads English catalogue before mounting');
  assert.equal(firstVisitBoot.language, 'en');
  assert.equal(firstVisitBoot.storedLanguage, 'en');
  assert.equal(firstVisitBoot.reviewLabel, 'Review', 'first render resolves English copy with zero Chinese flash');
  assert.equal(firstVisitBoot.appMessageEn, 'That is not available right now.');

  const savedEnBoot = await runBootScenario({ name: 'boot-en', saved: 'en', navigatorLang: 'en-US' });
  assert.deepEqual(savedEnBoot.fallbacks, []);
  assert.equal(savedEnBoot.mountedSynchronously, false, 'saved en awaits uiLanguageReady before first render');
  assert.equal(savedEnBoot.renders.length, 1);
  assert.equal(savedEnBoot.loaded, true, 'saved en loads English catalogue before mounting');
  assert.equal(savedEnBoot.language, 'en');
  assert.equal(savedEnBoot.reviewLabel, 'Review', 'saved en first render resolves English copy with zero Chinese flash');
  assert.equal(savedEnBoot.appMessageEn, 'That is not available right now.');
});
