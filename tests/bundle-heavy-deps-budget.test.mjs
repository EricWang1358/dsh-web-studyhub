/* Bundle dependency budget & isolation tests for issue #2007:
   - `ui/document-preview/native.jsx` (DSH document-preview slot) must stay decoupled from `DocumentViewer.jsx`,
     `katex`, `markdown-it`, `entities`, and `ts-fsrs`.
   - Host (`buildHostClient`) and Standalone (`ui/dev.jsx`) bundles must never pull heavy CodeMirror wrapper/grammar
     bloat (`@uiw/react-codemirror`, `@codemirror/lang-markdown`, `@lezer/javascript`, `@codemirror/lang-html`,
     `@codemirror/lang-javascript`, `@codemirror/lang-css`, `@codemirror/autocomplete`, `@codemirror/lint`,
     `@codemirror/search`, `@codemirror/theme-one-dark`, `@uiw/codemirror-extensions-basic-setup`).
   - `ui/BlogNotes.jsx` static closure must exclude `@codemirror/view`, `@codemirror/state`, `MarkdownCodeEditor.jsx`,
     and `DocumentViewer.jsx` while keeping both behind dynamic imports.
   - `ui/book/BookPage.jsx` static closure must exclude `BookExport.jsx`, `markdown-it`, and `katex` while keeping
     `BookExport.jsx` behind a dynamic import.
   - `ui/host/workspace.jsx` and `ui/desktop.jsx` static closures must exclude `ui/UpdateCenter.jsx`,
     `ui/ExtensionPanel.jsx`, `ui/Markdown.jsx`, `ui/large-documents.css`, `ui/update.css`, and `lib/release-notes.js`
     while keeping `ui/UpdateCenter.jsx` behind a dynamic import (issue #2354).
   - Real functional checks for `safeDocumentHtml`, `save-shortcut.js`, `MarkdownCodeEditor.jsx`, and `update-watch.jsx`. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildHostClient, englishOnDemand, stylesheetsAsText } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';
import { productionLogStripOptions } from '../scripts/production-log-strip.mjs';
import { uiBuildDefine } from '../scripts/ui-build-marker.mjs';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const ROOT = process.cwd();
const norm = (path) => path.replaceAll('\\', '/');

function staticClosure(metafile, entryPoint) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([path, output]) => [basename(path), output]));
  const entry = [...outputs].find(([, output]) => norm(output.entryPoint || '') === entryPoint);
  assert.ok(entry, `missing built chunk for entryPoint ${entryPoint}`);
  const chunks = new Set();
  const stack = [entry[0]];
  while (stack.length) {
    const name = stack.pop();
    if (chunks.has(name)) continue;
    chunks.add(name);
    for (const edge of outputs.get(name)?.imports || []) {
      if (!edge.external && edge.kind === 'import-statement') stack.push(basename(edge.path));
    }
  }
  const inputs = new Set([...chunks].flatMap((name) => Object.keys(outputs.get(name).inputs).map(norm)));
  return { outputs, chunks, inputs, entryChunk: entry[0] };
}

function hasDynamicChunk(outputs, entryPoint) {
  const entry = [...outputs].find(([, output]) => norm(output.entryPoint || '') === entryPoint);
  if (!entry) return false;
  const target = entry[0];
  return [...outputs.values()].some((output) =>
    output.imports.some((edge) => edge.kind === 'dynamic-import' && basename(edge.path) === target),
  );
}

const FORBIDDEN_EDITOR_PACKAGES = [
  '@uiw/react-codemirror',
  '@uiw/codemirror-extensions-basic-setup',
  '@codemirror/lang-markdown',
  '@codemirror/lang-html',
  '@codemirror/lang-javascript',
  '@codemirror/lang-css',
  '@codemirror/autocomplete',
  '@codemirror/lint',
  '@codemirror/search',
  '@codemirror/theme-one-dark',
  '@lezer/javascript',
];

const hostBuildPromise = buildHostClient({ write: false });
const standaloneMetaPromise = build({
  absWorkingDir: ROOT,
  entryPoints: ['ui/dev.jsx'],
  plugins: [shimJsxRuntime],
  bundle: true,
  outdir: resolve(ROOT, 'dist'),
  write: false,
  metafile: true,
  entryNames: 'app',
  platform: 'browser',
  format: 'iife',
  loader: { '.css': 'css' },
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'silent',
});

test('host boot and workspace keep reader dependencies lazy and stay within their gzip budgets', async (t) => {
  const { metafile, outputFiles } = await hostBuildPromise;
  const readerPackages = ['pdfjs-dist', 'katex', '@codemirror', '@uiw/react-codemirror'];
  const gzipBytes = new Map(outputFiles.map(file => [basename(file.path), gzipSync(file.contents, { level: 9 }).length]));
  const boot = staticClosure(metafile, 'ui/host.jsx');
  const workspace = staticClosure(metafile, 'ui/host/workspace.jsx');
  const firstLoad = new Set([...boot.chunks, ...workspace.chunks]);
  for (const [label, inputs] of [['host boot', boot.inputs], ['workspace', workspace.inputs]]) {
    const hits = [...inputs].filter(input => readerPackages.some(pkg => input.includes('node_modules/' + pkg + '/')));
    assert.deepEqual(hits, [], label + ' must keep PDF.js, KaTeX and CodeMirror behind dynamic imports');
  }
  assert.ok(![...workspace.inputs].some(input => input.includes('node_modules/ts-fsrs/') || input === 'lib/sm2.js'),
    'workspace must leave the scheduling engine behind the scheduling settings entry');
  // The December 2026 baselines are 8.3 KiB and 499.6 KiB across all static chunks.
  for (const [label, chunks, limitKiB] of [['host boot', boot.chunks, 10], ['host boot and workspace', firstLoad, 525]]) {
    let bytes = 0;
    for (const chunk of chunks) {
      assert.ok(gzipBytes.has(chunk), 'Missing shipped chunk ' + chunk);
      bytes += gzipBytes.get(chunk);
    }
    t.diagnostic(label + ' uses ' + bytes + ' gzip bytes across ' + chunks.size + ' unique chunks');
    assert.ok(bytes <= limitKiB * 1024, label + ' exceeds its ' + limitKiB + ' KiB gzip budget: ' + bytes + ' bytes');
  }
  const reachable = new Set(firstLoad);
  const dynamicChunks = new Set();
  for (const chunk of reachable) {
    for (const edge of boot.outputs.get(chunk).imports) {
      if (edge.external || !['import-statement', 'dynamic-import'].includes(edge.kind)) continue;
      const target = basename(edge.path);
      reachable.add(target);
      if (edge.kind === 'dynamic-import') dynamicChunks.add(target);
    }
  }
  for (const [entry, pkg] of [
    ['ui/document-preview/peek/PagePeek.jsx', 'pdfjs-dist'],
    ['ui/study-math-render.js', 'katex'],
    ['ui/editor/MarkdownCodeEditor.jsx', '@codemirror'],
  ]) {
    const lazy = staticClosure(metafile, entry);
    assert.ok(dynamicChunks.has(lazy.entryChunk), entry + ' must remain available on demand');
    assert.ok([...lazy.inputs].some(input => input.includes('node_modules/' + pkg + '/')), entry + ' must include ' + pkg);
  }
});

test('client.native static closure excludes DocumentViewer, katex, markdown-it, entities, and ts-fsrs', async () => {
  const { metafile } = await hostBuildPromise;
  const { inputs } = staticClosure(metafile, 'ui/document-preview/native.jsx');
  const forbidden = [
    ['DocumentViewer.jsx', (p) => p === 'ui/document-preview/DocumentViewer.jsx'],
    ['katex', (p) => p.includes('node_modules/katex/')],
    ['markdown-it', (p) => p.includes('node_modules/markdown-it/')],
    ['entities', (p) => p.includes('node_modules/entities/')],
    ['ts-fsrs', (p) => p.includes('node_modules/ts-fsrs/')],
  ];
  for (const [label, match] of forbidden) {
    const hits = [...inputs].filter(match);
    assert.deepEqual(hits, [], `client.native static closure must exclude ${label}`);
  }
  assert.ok(inputs.has('ui/document-preview/safe-html.js'), 'client.native must use shared ui/document-preview/safe-html.js');
});

test('Host and Standalone bundles exclude @uiw/react-codemirror, @codemirror/lang-markdown, and transitive language/basicSetup bloat', async () => {
  const [{ metafile: hostMeta }, { metafile: standaloneMeta }] = await Promise.all([hostBuildPromise, standaloneMetaPromise]);
  const targets = [
    ['host', Object.keys(hostMeta.inputs).map(norm)],
    ['standalone', Object.keys(standaloneMeta.inputs).map(norm)],
  ];
  for (const [targetName, allInputs] of targets) {
    for (const pkg of FORBIDDEN_EDITOR_PACKAGES) {
      const needle = `node_modules/${pkg}/`;
      const hits = allInputs.filter((input) => input.includes(needle));
      assert.deepEqual(hits, [], `${targetName} bundle must exclude ${pkg}`);
    }
  }
});

test('BlogNotes static closure excludes CodeMirror, MarkdownCodeEditor, and DocumentViewer while keeping both lazy', async () => {
  const { metafile } = await hostBuildPromise;
  const { outputs, inputs } = staticClosure(metafile, 'ui/BlogNotes.jsx');
  const forbidden = [
    ['@codemirror/view', (p) => p.includes('node_modules/@codemirror/view/')],
    ['@codemirror/state', (p) => p.includes('node_modules/@codemirror/state/')],
    ['MarkdownCodeEditor.jsx', (p) => p === 'ui/editor/MarkdownCodeEditor.jsx'],
    ['DocumentViewer.jsx', (p) => p === 'ui/document-preview/DocumentViewer.jsx'],
  ];
  for (const [label, match] of forbidden) {
    const hits = [...inputs].filter(match);
    assert.deepEqual(hits, [], `ui/BlogNotes.jsx static closure must exclude ${label}`);
  }
  assert.ok(hasDynamicChunk(outputs, 'ui/editor/MarkdownCodeEditor.jsx'), 'MarkdownCodeEditor.jsx must have a dynamic chunk');
  assert.ok(hasDynamicChunk(outputs, 'ui/document-preview/DocumentViewer.jsx'), 'DocumentViewer.jsx must have a dynamic chunk');
});

test('BookPage static closure excludes BookExport, markdown-it, and katex while keeping BookExport lazy', async () => {
  const { metafile } = await hostBuildPromise;
  const { outputs, inputs } = staticClosure(metafile, 'ui/book/BookPage.jsx');
  const forbidden = [
    ['BookExport.jsx', (p) => p === 'ui/book/BookExport.jsx'],
    ['markdown-it', (p) => p.includes('node_modules/markdown-it/')],
    ['katex', (p) => p.includes('node_modules/katex/')],
  ];
  for (const [label, match] of forbidden) {
    const hits = [...inputs].filter(match);
    assert.deepEqual(hits, [], `ui/book/BookPage.jsx static closure must exclude ${label}`);
  }
  assert.ok(hasDynamicChunk(outputs, 'ui/book/BookExport.jsx'), 'BookExport.jsx must have a dynamic chunk');
});

test('safeDocumentHtml is single-sourced in safe-html.js, re-exported by DocumentViewer.jsx, and enforces strict sanitization options', async () => {
  const calls = [];
  const dompurifyStub = {
    name: 'dompurify-capture',
    setup(builder) {
      builder.onResolve({ filter: /^dompurify$/ }, () => ({ path: 'dompurify', namespace: 'stub' }));
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        loader: 'js',
        contents: `
          export default {
            sanitize(html, config) {
              globalThis.__safeHtmlCalls.push({ html, config });
              const forbidTags = new Set((config.FORBID_TAGS || []).map(t => t.toLowerCase()));
              let out = String(html);
              for (const tag of forbidTags) {
                out = out.replace(new RegExp('<' + tag + '\\\\b[^>]*>[\\\\s\\\\S]*?</' + tag + '>', 'gi'), '');
                out = out.replace(new RegExp('<' + tag + '\\\\b[^>]*\\\\/?>', 'gi'), '');
              }
              return out;
            }
          };
        `,
      }));
    },
  };
  const compiled = await build({
    stdin: {
      contents: `
        export { safeDocumentHtml as fromSafeHtml } from './ui/document-preview/safe-html.js';
        export { safeDocumentHtml as fromViewer } from './ui/document-preview/DocumentViewer.jsx';
      `,
      resolveDir: ROOT,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom', 'react/*', 'react-dom/*', '@base-ui/*', 'markdown-it', 'markdown-it-texmath', 'katex', 'katex/*'],
    plugins: [dompurifyStub],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });
  globalThis.__safeHtmlCalls = calls;
  try {
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
    const { fromSafeHtml, fromViewer } = mod.exports;
    assert.equal(fromSafeHtml, fromViewer, 'DocumentViewer.jsx must re-export safeDocumentHtml from safe-html.js without duplicating it');

    const sample = '<p>Safe</p><script>alert(1)</script><iframe src="https://evil.test"></iframe><img src="pic.png"><math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>';
    const defaultOut = fromSafeHtml(sample);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].config.USE_PROFILES, { html: true, mathMl: true });
    assert.deepEqual(calls[0].config.ADD_ATTR, ['target']);
    for (const tag of ['script', 'iframe', 'img', 'style', 'svg', 'object', 'embed']) {
      assert.ok(calls[0].config.FORBID_TAGS.includes(tag), `default config forbids <${tag}>`);
    }
    assert.ok(calls[0].config.FORBID_ATTR.includes('src'), 'default config forbids src');
    assert.ok(calls[0].config.FORBID_ATTR.includes('style'), 'default config forbids style');
    assert.doesNotMatch(defaultOut, /<script|<iframe|<img/i);
    assert.match(defaultOut, /<p>Safe<\/p>/);
    assert.match(defaultOut, /<math><mfrac><mi>a<\/mi><mi>b<\/mi><\/mfrac><\/math>/);

    const imageOut = fromSafeHtml(sample, { markdownImages: true });
    assert.equal(calls.length, 2);
    assert.ok(!calls[1].config.FORBID_TAGS.includes('img'), 'markdownImages: true allows <img>');
    assert.ok(!calls[1].config.FORBID_ATTR.includes('src'), 'markdownImages: true allows src');
    for (const tag of ['script', 'iframe', 'style', 'svg']) {
      assert.ok(calls[1].config.FORBID_TAGS.includes(tag), `markdownImages: true still forbids <${tag}>`);
    }
    assert.match(imageOut, /<img src="pic\.png">/);
    assert.doesNotMatch(imageOut, /<script|<iframe/i);

    assert.equal(fromSafeHtml(null), '');
  } finally {
    delete globalThis.__safeHtmlCalls;
  }
});

test('save-shortcut.js is pure, re-exported by markdown-shortcuts.js, and MarkdownCodeEditor parses GFM/Subscript/Superscript/Emoji and renders theme contracts', async () => {
  const [saveShortcut, shortcuts] = await Promise.all([
    import('../ui/editor/save-shortcut.js'),
    import('../ui/editor/markdown-shortcuts.js'),
  ]);
  assert.equal(shortcuts.handleSaveKeyDown, saveShortcut.handleSaveKeyDown, 'markdown-shortcuts.js re-exports handleSaveKeyDown from save-shortcut.js');
  assert.equal(shortcuts.isSaveShortcut, saveShortcut.isSaveShortcut, 'markdown-shortcuts.js re-exports isSaveShortcut from save-shortcut.js');

  let saves = 0;
  let prevented = false;
  assert.equal(saveShortcut.handleSaveKeyDown({ metaKey: true, key: 's', preventDefault() { prevented = true; } }, () => { saves += 1; }), true);
  assert.equal(prevented, true);
  assert.equal(saves, 1);
  assert.equal(saveShortcut.handleSaveKeyDown({ ctrlKey: true, key: 's', target: { closest: (s) => s === 'dialog' } }, () => { saves += 1; }), false);
  assert.equal(saves, 1);

  const compiled = await build({
    stdin: {
      contents: `
        export { EditorState } from '@codemirror/state';
        export { keymap } from '@codemirror/view';
        export { default as MarkdownCodeEditor, markdownLanguage, createMarkdownEditorExtensions } from './ui/editor/MarkdownCodeEditor.jsx';
      `,
      resolveDir: ROOT,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom', '@codemirror/*', '@lezer/*'],
    logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
  const { EditorState, keymap, MarkdownCodeEditor, markdownLanguage, createMarkdownEditorExtensions } = mod.exports;

  // Verify GFM + Subscript + Superscript + Emoji syntax tree without HTML/JS/CSS sub-parsers
  const mdSample = [
    '# Heading 1',
    '',
    '- [x] Task item with ~~strike~~, H~2~O, x^2^, and :rocket:',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '```js',
    'const x = 1;',
    '```',
  ].join('\n');
  const tree = markdownLanguage.parser.parse(mdSample);
  const nodeTypes = new Set();
  tree.iterate({ enter: (node) => { nodeTypes.add(node.name); } });
  for (const expected of ['ATXHeading1', 'TaskMarker', 'Strikethrough', 'Subscript', 'Superscript', 'Emoji', 'Table', 'FencedCode']) {
    assert.ok(nodeTypes.has(expected), `markdown parser must recognize ${expected} (found: ${[...nodeTypes].join(', ')})`);
  }

  // Verify CodeMirror EditorState keymap wiring (Mod-b, Mod-i, Mod-`, Mod-s, Tab, history)
  let editorSaved = 0;
  const state = EditorState.create({
    doc: 'hello',
    extensions: createMarkdownEditorExtensions({ onSave: () => { editorSaved += 1; } }),
  });
  const keys = state.facet(keymap).flat().map((binding) => binding.key);
  for (const key of ['Mod-b', 'Mod-i', 'Mod-`', 'Mod-s', 'Tab']) {
    assert.ok(keys.includes(key), `MarkdownCodeEditor keymap must include ${key}`);
  }
  state.facet(keymap).flat().find((binding) => binding.key === 'Mod-s').run();
  assert.equal(editorSaved, 1);

  // Verify SSR class contracts (.cm-theme, .cm-theme-dark, .cm-theme-light, custom className, data-*)
  const darkHtml = renderToStaticMarkup(React.createElement(MarkdownCodeEditor, {
    value: '# Title',
    theme: 'dark',
    className: 'book-editor__code',
    'data-editor-test': 'yes',
  }));
  assert.match(darkHtml, /class="[^"]*\bcm-theme\b[^"]*\bcm-theme-dark\b[^"]*\bbook-editor__code\b[^"]*"/);
  assert.match(darkHtml, /data-editor-test="yes"/);

  const lightHtml = renderToStaticMarkup(React.createElement(MarkdownCodeEditor, {
    value: '# Title',
    theme: 'light',
  }));
  assert.match(lightHtml, /class="[^"]*\bcm-theme\b[^"]*\bcm-theme-light\b[^"]*"/);
});

const desktopMetaPromise = (() => {
  const desktopRoot = join(ROOT, 'packages/studyhub-desktop');
  const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  return build({
    absWorkingDir: ROOT,
    entryPoints: { desktop: 'ui/desktop.jsx' },
    outdir: '/tmp/studyhub-desktop-budget-test',
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'assets/[name]-[hash]',
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    minify: true,
    ...productionLogStripOptions(true),
    metafile: true,
    write: false,
    nodePaths: [join(desktopRoot, 'node_modules'), join(ROOT, 'node_modules')],
    plugins: [shimJsxRuntime, englishOnDemand, stylesheetsAsText],
    loader: { '.woff': 'file', '.woff2': 'file', '.ttf': 'file' },
    define: { ...uiBuildDefine(version), 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  });
})();

test('workspace and desktop static closures exclude UpdateCenter, ExtensionPanel, Markdown, large-documents.css, and release-notes while keeping UpdateCenter lazy (#2354)', async () => {
  const [{ metafile: hostMeta }, { metafile: desktopMeta }] = await Promise.all([hostBuildPromise, desktopMetaPromise]);
  const forbidden = [
    'ui/UpdateCenter.jsx',
    'ui/ExtensionPanel.jsx',
    'ui/Markdown.jsx',
    'ui/study-diagram-view.js',
    'ui/large-documents.css',
    'ui/update.css',
    'lib/release-notes.js',
  ];
  for (const [label, meta, entryPoint] of [
    ['workspace', hostMeta, 'ui/host/workspace.jsx'],
    ['desktop', desktopMeta, 'ui/desktop.jsx'],
  ]) {
    const { outputs, inputs } = staticClosure(meta, entryPoint);
    for (const target of forbidden) {
      assert.equal(inputs.has(target), false, `${label} static closure must exclude ${target}`);
    }
    assert.ok(![...inputs].some(input => input.includes('/dompurify/')), `${label} static closure must exclude DOMPurify`);
    assert.ok(inputs.has('ui/update-watch.jsx'), `${label} static closure must include ui/update-watch.jsx`);
    assert.ok(inputs.has('ui/update-chip.css'), `${label} static closure must include ui/update-chip.css`);
    assert.ok(hasDynamicChunk(outputs, 'ui/UpdateCenter.jsx'), `${label}: ui/UpdateCenter.jsx must have a dynamic chunk`);
  }
});

test('draft repair evidence loads with Draft and stays off the workspace and Desktop first load', async () => {
  const [{ metafile: host }, { metafile: desktop }] = await Promise.all([hostBuildPromise, desktopMetaPromise]);
  const evidence = 'lib/repair-evidence.js';
  for (const [label, metafile, entry] of [['workspace', host, 'ui/host/workspace.jsx'], ['desktop', desktop, 'ui/desktop.jsx']]) {
    const initial = staticClosure(metafile, entry);
    assert.equal(initial.inputs.has(evidence), false, label + ' must leave draft repair evidence behind its editor');
    assert.ok(hasDynamicChunk(initial.outputs, 'ui/Draft.jsx'), label + ' must keep Draft loadable on demand');
    assert.ok(staticClosure(metafile, 'ui/Draft.jsx').inputs.has(evidence), label + ' Draft still uses the full repair evidence');
  }
});

test('update-watch keeps UpdateCenter lazy until clicked, preserves UpdateChip styling, handles loading/error/loaded states, and UpdateCenter re-exports watch APIs (#2354)', async () => {
  const interactive = await loadInteractiveUi(`
    export * as Watch from './ui/update-watch.jsx';
    export * as Center from './ui/UpdateCenter.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { ToastContext } from './ui/components/Feedback.jsx';
  `);
  const { Watch, Center, StudyServicesContext, ToastContext } = interactive.exports;
  for (const name of [
    'default', 'useUpdateStore', 'currentStudyHubVersion', 'upgradeMarkerOf', 'currentUpgradeMarker',
    'refreshUpdate', 'UI_BUILD_MARKER', 'UI_BUILD_VERSION', 'announceUpgrade', 'UpdateWatch', 'chipState', 'UpdateChip',
  ]) {
    assert.equal(Center[name], Watch[name], `UpdateCenter.jsx must re-export ${name} from update-watch.jsx`);
  }

  const ih = interactive.React.createElement;
  const availableUpdate = {
    current: '2.1.0',
    latest: '2.1.1',
    newer: true,
    autoCheck: true,
    snoozed: false,
    pendingRestart: null,
    notes: '## 2.1.1\n- **Faster cold start.**',
    url: 'https://example.test/release',
    assetUrl: 'https://example.test/package.tgz',
    install: { available: true, desktop: false },
  };
  await withBrowserGlobals(async () => {
    await Watch.refreshUpdate(async () => ({ ...availableUpdate, newer: false, latest: '2.1.0' }));
    const mounted = interactive.mount(ih(
      StudyServicesContext.Provider,
      { value: { call: async () => ({}), host: {} } },
      ih(ToastContext.Provider, { value: { info() {}, success() {}, error() {} } }, ih(Watch.default, {})),
    ));
    try {
      await mounted.flush(4);
      assert.equal(mounted.find((n) => n.type === 'button'), null, 'no UpdateChip rendered when up to date');

      await Watch.refreshUpdate(async () => availableUpdate);
      await mounted.flush(4);
      const chipBtn = mounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('update-chip--new'));
      assert.ok(chipBtn, 'UpdateChip renders once an update is available');

      await mounted.act(() => click(chipBtn));
      await mounted.flush(6);
      const dialogText = mounted.text();
      assert.match(dialogText, /一键升级到 2\.1\.1/);
      assert.match(dialogText, /Faster cold start/);
    } finally {
      mounted.unmount();
    }
  });

  // Verify real useInsertionEffect stylesheet injection order: chip CSS only when chip is shown, dialog CSS only when UpdateDialog mounts.
  const cssEffects = [];
  const styles = [];
  const cssHooks = {
    ...React,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (val) => ({ current: val }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useContext: () => ({ call: async () => ({}), host: {} }),
    useSyncExternalStore: (_sub, snap) => snap(),
    useEffect: () => {},
    useLayoutEffect: () => {},
    useInsertionEffect: (fn) => { cssEffects.push(fn); },
    useId: () => 'uc-css-test',
  };
  cssHooks.default = cssHooks;
  const cssBuilt = await build({
    stdin: {
      contents: `
        export { UpdateChip } from './ui/update-watch.jsx';
        export { UpdateDialog } from './ui/UpdateCenter.jsx';
      `,
      resolveDir: ROOT,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom'],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });
  const cssMod = { exports: {} };
  const realRequire = createRequire(import.meta.url);
  new Function('require', 'module', 'exports', cssBuilt.outputFiles[0].text)((id) => (id === 'react' ? cssHooks : realRequire(id)), cssMod, cssMod.exports);
  const prevDoc = globalThis.document;
  globalThis.document = {
    head: {
      querySelector: (sel) => {
        const match = /^style\[data-([\w-]+)\]$/.exec(sel);
        return match ? styles.find((el) => el.attrs.has(`data-${match[1]}`)) || null : null;
      },
      appendChild: (el) => { styles.push(el); return el; },
    },
    createElement: () => ({ attrs: new Map(), textContent: '', setAttribute(k, v) { this.attrs.set(k, v); } }),
  };
  try {
    assert.equal(cssMod.exports.UpdateChip({ update: { ...availableUpdate, newer: false, latest: '2.1.0' }, onOpen() {} }), null);
    while (cssEffects.length) cssEffects.shift()();
    assert.equal(styles.length, 0, 'hidden UpdateChip injects no stylesheet');

    const chipEl = cssMod.exports.UpdateChip({ update: availableUpdate, onOpen() {} });
    assert.ok(chipEl);
    chipEl.type(chipEl.props);
    while (cssEffects.length) cssEffects.shift()();
    const chipSheet = styles.find((el) => el.attrs.has('data-study-update-chip'));
    assert.ok(chipSheet && /\.update-chip\b/.test(chipSheet.textContent), 'visible UpdateChip injects update-chip.css');
    assert.equal(styles.some((el) => el.attrs.has('data-study-update')), false, 'full update.css stays unloaded while only UpdateChip mounts');

    cssMod.exports.UpdateDialog({ update: availableUpdate, onClose() {} });
    while (cssEffects.length) cssEffects.shift()();
    const dialogSheet = styles.find((el) => el.attrs.has('data-study-update'));
    assert.ok(dialogSheet && /\.update-dialog\b/.test(dialogSheet.textContent), 'UpdateDialog injects update.css on mount');
  } finally {
    globalThis.document = prevDoc;
  }

  // Spy dynamic import of ./UpdateCenter.jsx to verify zero premature loads, loading shell, failure fallback, and retry recovery.
  let loadCount = 0;
  let shouldFail = true;
  const spyPlugin = {
    name: 'update-center-lazy-spy',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/UpdateCenter\.jsx$/ }, () => ({ path: 'update-center-spy', namespace: 'uc-spy' }));
      builder.onLoad({ filter: /.*/, namespace: 'uc-spy' }, () => ({
        loader: 'js',
        contents: `
          const mod = { __esModule: true };
          Object.defineProperty(mod, 'UpdateDialog', {
            enumerable: true,
            get() { return globalThis.__TEST_UC_SPY_PICK__(); },
          });
          module.exports = mod;
        `,
      }));
    },
  };
  const spy = await loadInteractiveUi(`
    export { default as UpdateCenter, refreshUpdate } from './ui/update-watch.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { ToastContext } from './ui/components/Feedback.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `, { plugins: [spyPlugin] });
  const sh = spy.React.createElement;
  globalThis.__TEST_UC_SPY_PICK__ = () => {
    loadCount += 1;
    if (shouldFail) throw new Error('chunk fetch failed');
    return ({ update }) => sh('div', { 'data-spy-dialog': update.latest }, `loaded:${update.latest}`);
  };
  try {
    await withBrowserGlobals(async () => {
      await spy.exports.refreshUpdate(async () => availableUpdate);
      // Verify English loading shell before the chunk resolves.
      spy.exports.setUiLanguage('en');
      const enMounted = spy.mount(sh(
        spy.exports.StudyServicesContext.Provider,
        { value: { call: async () => ({}), host: {} } },
        sh(spy.exports.ToastContext.Provider, { value: { info() {}, success() {}, error() {} } }, sh(spy.exports.UpdateCenter, {})),
      ));
      try {
        await enMounted.flush(4);
        const enChip = enMounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('update-chip--new'));
        assert.ok(enChip);
        await enMounted.act(() => click(enChip));
        assert.match(enMounted.text(), /StudyHub 2\.1\.1 is available/);
        assert.match(enMounted.text(), /Opening…/);
        assert.doesNotMatch(enMounted.text(), /[\u3400-\u9fff]/);
        await enMounted.flush(4);
      } finally {
        enMounted.unmount();
        spy.exports.setUiLanguage('zh');
      }

      loadCount = 0;
      const mounted = spy.mount(sh(
        spy.exports.StudyServicesContext.Provider,
        { value: { call: async () => ({}), host: {} } },
        sh(spy.exports.ToastContext.Provider, { value: { info() {}, success() {}, error() {} } }, sh(spy.exports.UpdateCenter, {})),
      ));
      try {
        await mounted.flush(4);
        assert.equal(loadCount, 0, 'UpdateCenter.jsx must not load before clicking UpdateChip');
        const chipBtn = mounted.find((n) => n.type === 'button' && String(n.props?.className || '').includes('update-chip--new'));
        assert.ok(chipBtn);

        // First render after click shows UpdateDialogLoading before lazyBoundary settles.
        await mounted.act(() => click(chipBtn));
        assert.match(mounted.text(), /StudyHub 2\.1\.1 可以升级了/);
        assert.match(mounted.text(), /正在打开…/);

        // Rejected dynamic load renders CrashFallback inside closable Dialog.
        await mounted.flush(4);
        assert.equal(loadCount, 1);
        assert.match(mounted.text(), /这个页面没能打开/);
        const retryBtn = mounted.find((n) => n.type === 'button' && spy.textOf(n).includes('重新加载'));
        assert.ok(retryBtn, 'failed lazy UpdateDialog offers a Retry button');

        // Retry resolves cleanly to the loaded UpdateDialog.
        shouldFail = false;
        await mounted.act(() => click(retryBtn));
        await mounted.flush(4);
        assert.equal(loadCount, 2);
        assert.match(mounted.text(), /loaded:2\.1\.1/);
      } finally {
        mounted.unmount();
      }
    });
  } finally {
    delete globalThis.__TEST_UC_SPY_PICK__;
  }
});
