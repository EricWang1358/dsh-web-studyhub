import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildDemoClient } from '../scripts/build-demo.mjs';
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
  for (const rel of staticClosure) {
    for (const input of Object.keys(metaByRel.get(rel)?.inputs || {})) firstScreenInputs.add(input);
  }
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
