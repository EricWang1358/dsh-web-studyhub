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
   - Real functional checks for `safeDocumentHtml`, `save-shortcut.js`, and `MarkdownCodeEditor.jsx`. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildHostClient } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';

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
