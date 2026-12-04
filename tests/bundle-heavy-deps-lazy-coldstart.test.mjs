/* Issue #2050: static closure & lazy cold-start guards for heavy dependencies:
   1. `temml`, `parse5`, `markdown-it`, and `entities` must NOT be statically bundled into
      `lib/index.js`, `lib/service.js`, or `packages/studyhub-desktop/entry/sidecar.mjs`.
   2. Behavioral parity for `recapStatus` preview (`lib/daily-recap.js`), `visibleHtmlText`
      (`lib/contexts/materials/files.js`), and `renderTexToMathMl`/`compileMathInLesson`
      (`lib/companion-template/mathml.js`).
   3. `Select` and `Combobox` render their accessible `TriggerShell` without loading
      `select-impl.jsx` / `combobox-impl.jsx` (`@base-ui/react`) until user interaction.
   4. `ui/book/book-html.js` has no static edge to `ui/study-math-render.js` and skips
      fetching `ui/fonts/math-data.js` when exporting formula-free review books. */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { recapDay, recapStatus } from '../lib/daily-recap.js';
import { visibleHtmlText } from '../lib/contexts/materials/files.js';
import { renderTexToMathMl, compileMathInLesson } from '../lib/companion-template/mathml.js';
import { bookHtmlFile } from '../ui/book/book-html.js';
import { browserService, buildDemoClient } from '../scripts/build-demo.mjs';

const require = createRequire(import.meta.url);

function collectStaticInputs(metafile, entryPoint) {
  const outputs = new Map(Object.entries(metafile.outputs).map(([file, meta]) => [basename(file), meta]));
  const entryOut = [...outputs.entries()].find(([, meta]) => meta.entryPoint === entryPoint)?.[0];
  assert.ok(entryOut, `expected esbuild output for entryPoint ${entryPoint}`);
  const visited = new Set();
  const stack = [entryOut];
  while (stack.length) {
    const current = stack.pop();
    if (!current || visited.has(current)) continue;
    visited.add(current);
    const meta = outputs.get(current);
    for (const edge of meta?.imports || []) {
      if (!edge.external && edge.kind === 'import-statement') stack.push(basename(edge.path));
    }
  }
  const inputs = new Set();
  for (const chunk of visited) {
    for (const inputPath of Object.keys(outputs.get(chunk)?.inputs || {})) inputs.add(inputPath);
  }
  return [...inputs];
}

test('1. static closure budget: lib/index.js, lib/service.js, and desktop sidecar have zero static edges to temml, parse5, markdown-it, or entities', async () => {
  const forbidden = ['temml', 'parse5', 'markdown-it', 'entities'];
  const entries = ['lib/index.js', 'lib/service.js', 'packages/studyhub-desktop/entry/sidecar.mjs'];
  for (const entry of entries) {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      splitting: true,
      format: 'esm',
      platform: 'node',
      outdir: '/tmp/studyhub-static-closure-test',
      write: false,
      metafile: true,
      external: ['@deepseek-ai/*'],
      logLevel: 'silent',
    });
    const staticInputs = collectStaticInputs(result.metafile, entry);
    for (const pkg of forbidden) {
      const hits = staticInputs.filter((file) => file.includes(`node_modules/${pkg}/`));
      assert.deepEqual(hits, [], `${entry} must not statically pull ${pkg} on boot (found ${hits.length} inputs)`);
    }
  }
});

test('2. recapPreview via recapStatus: behavioral parity for Markdown prose, lists, blockquotes, code, HTML, truncation, and empty docs', () => {
  const day = recapDay(Date.now(), 'Asia/Shanghai');
  const previewOf = (markdown) => {
    const state = {
      decks: [{ id: 'd1', title: 'Ch 1', course: 'Math', cards: [] }],
      notes: [{
        id: 'n1',
        kind: 'daily-recap',
        title: 'Recap',
        markdown,
        daily: { day, course: 'Math', timeZone: 'Asia/Shanghai' },
        status: 'draft',
        revision: 0,
        cards: [],
      }],
      runs: [],
      oralRuns: [],
      attempts: [],
    };
    return recapStatus(state, { course: 'Math', day, timeZone: 'Asia/Shanghai' }).groups[0].preview;
  };

  assert.equal(
    previewOf('# 今日回顾\n\n![图片](https://example.com/a.png)\n\n先**核对条件**，再看[推理步骤](https://example.com)。\n\n## 后续\n\n第二段。'),
    '先核对条件，再看推理步骤。',
  );
  assert.equal(
    previewOf('# Title\n\n- First *italic* and `inlineCode` item.\n- Second item.'),
    'First italic and inlineCode item.',
  );
  assert.equal(
    previewOf('# Title\n\n> Quoted _emphasis_ and ~~strike~~ with **bold**.'),
    'Quoted emphasis and strike with bold.',
  );
  assert.equal(
    previewOf('```js\nconst x = 1;\n```\n\n---\n\n<div>block html</div>\n\nReal <span>inline</span> text.'),
    'Real inline text.',
  );
  assert.equal(
    previewOf('Line one\nLine two  \nLine three'),
    'Line one Line two Line three',
  );
  assert.equal(previewOf('Line A\\\nLine B'), 'Line A Line B');
  assert.equal(previewOf('Line A\\\\\nLine B'), 'Line A\\ Line B');
  assert.equal(
    previewOf('When $a_1 + b_2 = c_3$ holds, check $x_i * y_j$.'),
    'When $a_1 + b_2 = c_3$ holds, check $x_i * y_j$.',
  );
  assert.equal(previewOf('Call foo_bar_baz and a_b_c'), 'Call foo_bar_baz and a_b_c');
  assert.equal(previewOf('![alt](https://example.com/fig(1).png)\n\nReal text.'), 'Real text.');
  assert.equal(
    previewOf('See [wiki](https://en.wikipedia.org/wiki/Function_(mathematics)) now.'),
    'See wiki now.',
  );
  assert.equal(previewOf('See [doc](https://example.com "Title (1)") here.'), 'See doc here.');
  assert.equal(previewOf('<!--\nhidden comment\n-->\n\nVisible.'), 'Visible.');
  assert.equal(previewOf('<div>\n  inner\n</div>\n\nVisible.'), 'Visible.');
  assert.equal(previewOf('    const a = 1;\n\nReal.'), 'Real.');
  assert.equal(previewOf('Visit <https://example.com> now.'), 'Visit https://example.com now.');
  assert.equal(previewOf('# Heading only\n\n## Subheading'), '');
  assert.equal(previewOf('![only image](a.png)\n\n   '), '');
  assert.equal(previewOf(''), '');

  const longParagraph = `长段落：${'测试'.repeat(130)}`;
  const truncated = previewOf(longParagraph);
  assert.equal(truncated.length, 221);
  assert.ok(truncated.endsWith('…'));
  assert.equal(truncated, `${longParagraph.slice(0, 220)}…`);
});

test('3. visibleHtmlText: lazily loads parse5 on call, strips hidden/executable markup, preserves blocks and table tabs', () => {
  const html = `<!doctype html>
    <html>
      <head><title>Ignored Head</title><style>.x{color:red}</style></head>
      <body>
        <h1>Chapter 1</h1>
        <script>alert("xss")</script>
        <p hidden>Hidden attr</p>
        <div style="display: none">Hidden display</div>
        <span style="visibility: hidden">Hidden vis</span>
        <p>Alpha &amp; Beta<br>Line 2</p>
        <table><tr><th>Key</th><td>Val</td></tr></table>
      </body>
    </html>`;
  const text = visibleHtmlText(html);
  assert.ok(text.includes('Chapter 1'));
  assert.ok(text.includes('Alpha & Beta\nLine 2'));
  assert.ok(text.includes('Key\tVal'));
  assert.ok(!text.includes('Ignored Head'));
  assert.ok(!text.includes('alert'));
  assert.ok(!text.includes('Hidden attr'));
  assert.ok(!text.includes('Hidden display'));
  assert.ok(!text.includes('Hidden vis'));
});

test('4. renderTexToMathMl and compileMathInLesson: lazily load temml on call with XML MathML, trust:false, fallback, and currency exclusion', () => {
  assert.equal(renderTexToMathMl('   '), null);
  const block = renderTexToMathMl('\\frac{a}{b}', true);
  assert.ok(block.startsWith('<math xmlns="http://www.w3.org/1998/Math/MathML"'));
  assert.ok(block.endsWith('</math>'));
  assert.match(block, /display="block"/);
  assert.match(block, /<mfrac>/);

  const untrusted = renderTexToMathMl('\\href{javascript:alert(1)}{x}', false);
  assert.ok(!untrusted.includes('javascript:alert'));

  const broken = renderTexToMathMl('x & y \\left(', false);
  assert.ok(broken.startsWith('<math') && broken.endsWith('</math>'));
  assert.ok(broken.includes('&amp;'));

  const compiled = compileMathInLesson({
    title: 'Price $100 to $250 and $x^2$ plus $x^2$',
    slides: [{ blocks: [{ t: 'text', md: 'Compute $$\\int_0^1 x\\,dx$$', expr: '$x^2$' }] }],
  });
  assert.match(compiled.title, /\$100 to \$250/);
  assert.equal(compiled._math.length, 2);
  assert.equal(compiled.slides[0].blocks[0].expr, '$x^2$');
});

test('5. Select and Combobox keep @base-ui/react impl chunks unloaded on initial mount/SSR while preserving accessible TriggerShell markup', async () => {
  const loaded = { select: 0, combobox: 0 };
  globalThis.__TEST_SELECT_LAZY_SPY__ = loaded;
  const spyPlugin = {
    name: 'select-combobox-lazy-spy',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/(select|combobox)-impl\.jsx$/ }, (args) => ({
        path: args.path,
        namespace: 'select-combobox-lazy-spy',
      }));
      builder.onLoad({ filter: /.*/, namespace: 'select-combobox-lazy-spy' }, (args) => {
        const kind = args.path.includes('select-impl') ? 'select' : 'combobox';
        return {
          loader: 'jsx',
          contents: `
            import React, { forwardRef } from 'react';
            globalThis.__TEST_SELECT_LAZY_SPY__.${kind} += 1;
            export default forwardRef(function FakeImpl(props, ref) {
              return React.createElement('button', { ref, type: 'button' }, props.value ?? '');
            });
          `,
        };
      });
    },
  };

  try {
    const compiled = await build({
      stdin: {
        contents: `
          export { Select, createLazyLoader } from './ui/components/Select.jsx';
          export { Combobox } from './ui/components/Combobox.jsx';
        `,
        resolveDir: process.cwd(),
      },
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      external: ['react', 'react-dom'],
      plugins: [spyPlugin],
      loader: { '.css': 'text' },
      logLevel: 'silent',
    });
    const mod = { exports: {} };
    new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
    const { Select, Combobox, createLazyLoader } = mod.exports;

    const markup = renderToStaticMarkup(React.createElement(
      'div',
      null,
      React.createElement(Select, {
        id: 'sel-tone',
        name: 'tone',
        'aria-label': 'Tone',
        'aria-describedby': 'tone-hint',
        invalid: true,
        value: 'friendly',
        options: [{ value: 'friendly', label: 'Friendly' }, { value: 'pro', label: 'Pro' }],
        onChange() {},
      }),
      React.createElement(Combobox, {
        id: 'cb-course',
        name: 'course',
        label: 'Course',
        'aria-describedby': 'course-hint',
        disabled: true,
        value: 'math',
        options: [{ value: 'math', label: 'Math' }],
        onChange() {},
      }),
    ));
    await Promise.resolve();
    await Promise.resolve();

    // Initial mount/SSR must NOT trigger the dynamic import of either Base UI impl chunk.
    assert.equal(loaded.select, 0, 'Select must not fetch select-impl.jsx on initial mount');
    assert.equal(loaded.combobox, 0, 'Combobox must not fetch combobox-impl.jsx on initial mount');

    // TriggerShell preserves accessible wiring and hidden form inputs.
    assert.match(markup, /id="sel-tone"/);
    assert.match(markup, /aria-label="Tone"/);
    assert.match(markup, /aria-describedby="tone-hint"/);
    assert.match(markup, /aria-invalid="true"/);
    assert.match(markup, /<input type="hidden" name="tone" value="friendly"\/>/);
    assert.match(markup, /id="cb-course"/);
    assert.match(markup, /aria-label="Course"/);
    assert.match(markup, /aria-describedby="course-hint"/);
    assert.match(markup, /<input type="hidden" name="course" value="math"\/>/);

    // createLazyLoader resets pending promise on rejection so retries succeed and cache cleanly.
    let attempts = 0;
    const StubComp = () => null;
    const retryLoader = createLazyLoader(() => {
      attempts += 1;
      if (attempts === 1) return Promise.reject(new Error('transient chunk failure'));
      return Promise.resolve({ default: StubComp });
    });
    await assert.rejects(() => retryLoader.load(), /transient chunk failure/);
    assert.equal(retryLoader.current, null);
    assert.equal(await retryLoader.load(), StubComp);
    assert.equal(retryLoader.current, StubComp);
    assert.equal(await retryLoader.load(), StubComp);
    assert.equal(attempts, 2, 'cached resolved component is reused after retry succeeds');
  } finally {
    delete globalThis.__TEST_SELECT_LAZY_SPY__;
  }
});

test('6. ui/book/book-html.js has no static import of study-math-render.js and only loads math-data fonts for formula-bearing books', async () => {
  const graph = await build({
    entryPoints: ['ui/book/book-html.js'],
    bundle: true,
    splitting: true,
    format: 'esm',
    platform: 'browser',
    outdir: '/tmp/studyhub-book-html-test',
    write: false,
    metafile: true,
    logLevel: 'silent',
  });
  const directImports = graph.metafile.inputs['ui/book/book-html.js']?.imports || [];
  const staticMathEdge = directImports.find((edge) => edge.path === 'ui/study-math-render.js' && edge.kind === 'import-statement');
  assert.equal(staticMathEdge, undefined, 'ui/book/book-html.js must not statically import ui/study-math-render.js');

  // Verify runtime behavior: formula-free book skips mathPageCss/math-data; formula book embeds it.
  let mathFontLoads = 0;
  globalThis.__TEST_BOOK_MATH_FONT_LOADS__ = () => { mathFontLoads += 1; return '/* fake-math-font */'; };
  const fontSpyPlugin = {
    name: 'book-math-font-spy',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/fonts\/math-data\.js$/ }, () => ({
        path: 'math-data',
        namespace: 'book-math-font-spy',
      }));
      builder.onLoad({ filter: /.*/, namespace: 'book-math-font-spy' }, () => ({
        loader: 'js',
        contents: 'export default globalThis.__TEST_BOOK_MATH_FONT_LOADS__();',
      }));
    },
  };
  try {
    const spyBundle = await build({
      entryPoints: ['ui/book/book-html.js'],
      bundle: true,
      format: 'esm',
      platform: 'node',
      write: false,
      plugins: [fontSpyPlugin],
      logLevel: 'silent',
    });
    const mod = await import(`data:text/javascript;base64,${Buffer.from(spyBundle.outputFiles[0].text).toString('base64')}`);

    const plain = await mod.bookHtmlFile({ filename: 'plain.md', language: 'en', text: '# Book\n\n## One\n\nPlain prose without math.' });
    assert.equal(mathFontLoads, 0, 'formula-free book export must not load math-data fonts');
    assert.ok(plain.html.includes('Plain prose without math.'));
    assert.ok(!plain.html.includes('/* fake-math-font */'));

    const withMath = await mod.bookHtmlFile({ filename: 'math.md', language: 'en', text: '# Book\n\n## One\n\nInline $x^2 + 1$.' });
    assert.equal(mathFontLoads, 1, 'formula-bearing book export must load math-data fonts');
    assert.ok(withMath.html.includes('/* fake-math-font */'));
  } finally {
    delete globalThis.__TEST_BOOK_MATH_FONT_LOADS__;
  }

  // Real unmocked bookHtmlFile parity check.
  const realPlain = await bookHtmlFile({ filename: 'plain.md', language: 'en', text: '# Book\n\n## One\n\nPlain prose.' });
  assert.ok(!realPlain.html.includes('@font-face'));
  const realMath = await bookHtmlFile({ filename: 'math.md', language: 'en', text: '# Book\n\n## One\n\nInline $\\mathbb{E}[X]$.' });
  assert.ok(realMath.html.includes('@font-face'));
});

test('7. web-demo build embeds temml in mathml.js so sample companion MathML renders real <mfrac> instead of <mtext>', async () => {
  const demoResult = await buildDemoClient({ outdir: '/tmp/studyhub-demo-temml-test', write: false });
  assert.deepEqual(demoResult.errors, []);
  const demoInputs = Object.keys(demoResult.metafile.inputs).map((file) => file.replaceAll('\\', '/'));
  assert.ok(demoInputs.some((file) => file.includes('node_modules/temml/')), 'demo bundle must include temml');

  const mathmlBundle = await build({
    entryPoints: ['lib/companion-template/mathml.js'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    plugins: [browserService],
    logLevel: 'silent',
  });
  const mod = await import(`data:text/javascript;base64,${Buffer.from(mathmlBundle.outputFiles[0].text).toString('base64')}`);
  const mml = mod.renderTexToMathMl('\\frac{a}{b}');
  assert.match(mml, /<mfrac>/, `demo mathml.js must render real MathML fraction, got: ${mml}`);
  assert.doesNotMatch(mml, /<mtext>/);
});
