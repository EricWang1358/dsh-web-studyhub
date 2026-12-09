/* global document, getComputedStyle, window */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

const bundle = await build({
  stdin: {
    contents: [
      "import React from 'react';",
      "import { createRoot } from 'react-dom/client';",
      "import Markdown from './ui/Markdown.jsx';",
      "import { TeachingArticle } from './ui/WorkflowLesson.jsx';",
      "import { safeDiagramSvg } from './ui/document-preview/safe-html.js';",
      "import { setUiLanguage } from './ui/i18n.js';",
      "import tokens from './ui/tokens.css';",
      "import markdown from './ui/markdown.css';",
      "window.showDiagrams = (text, note, language) => {",
      "  setUiLanguage(language);",
      "  const sheet = document.createElement('style');",
      "  sheet.textContent = tokens + markdown;",
      "  document.head.append(sheet);",
      "  createRoot(document.getElementById('root')).render(<><section id='markdown'><Markdown text={text} /></section><TeachingArticle content={note} /></>);",
      "};",
      "window.safeDiagramSvgForTest = safeDiagramSvg;",
    ].join('\n'),
    resolveDir: process.cwd(),
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  loader: { '.css': 'text' },
  logLevel: 'silent',
});

const diagrams = {
  flowchart: 'flowchart LR\n  A[输入] --> B[输出]',
  sequence: 'sequenceDiagram\n  participant C as 客户端\n  C->>S: Review\n  Note over C,S: Ready',
  state: 'stateDiagram-v2\n  [*] --> Ready\n  Ready --> [*]',
};
const fence = (source) => ['```mermaid', source, '```'].join('\n');

test('diagram allowlist and real Markdown and lesson views preserve SVG and math at desktop and narrow widths', async (t) => {
  let browser;
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());
  for (const { width, language } of [{ width: 1280, language: 'en' }, { width: 390, language: 'zh' }]) {
    await t.test(String(width), async () => {
      const page = await browser.newPage({ viewport: { width, height: 900 }, offline: true });
      try {
        await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" class="study-app" data-theme="light"></div>');
        await page.addScriptTag({ content: bundle.outputFiles[0].text });
        const result = await page.evaluate(() => {
          const input = '<svg><script type="text/plain">example</script>'
            + '<defs><marker id="md-dg-example"><path d="M 0 0"/></marker></defs>'
            + '<path onload="" href="https://example.invalid/" style="opacity: 1" fill="url(#paint)" stroke="none" marker-end="url(#missing)"/>'
            + '<path d="M 0 0 L 1 1" marker-end="url(#md-dg-example)"/></svg>';
          const template = document.createElement('template');
          template.innerHTML = window.safeDiagramSvgForTest(input);
          const svg = template.content.firstElementChild;
          return { shapes: svg.querySelectorAll('path').length,
            rejected: svg.querySelector('[onload], [href], [style], [fill], script') !== null,
            localArrow: svg.querySelectorAll('[marker-end="url(#md-dg-example)"]').length,
            unknownArrow: svg.querySelector('[marker-end="url(#missing)"]') !== null };
        });
        assert.deepEqual(result, { shapes: 3, rejected: false, localArrow: 1, unknownArrow: false });

        const math = '$\\frac{1}{2}$';
        const text = Object.values(diagrams).map(fence).concat(math).join('\n\n');
        const note = ['## 笔记', 'Example [reference](https://example.invalid/).', fence(diagrams.flowchart), math,
          '| First | Second |\n| --- | --- |\n| A | B |'].join('\n\n');
        await page.evaluate(({ text, note, language }) => window.showDiagrams(text, note, language), { text, note, language });
        await page.waitForSelector('.wf-prose .md-diagram-static svg');
        for (const [kind, label] of Object.entries({ flowchart: 'Flowchart diagram', sequence: 'Sequence diagram', state: 'State diagram' })) {
          const diagram = page.locator('#markdown [data-diagram-kind="' + kind + '"] svg');
          await diagram.waitFor();
          assert.equal(await diagram.getAttribute('aria-label'), label);
          const display = await diagram.evaluate((svg) => {
            const id = svg.querySelector('marker').id;
            const line = svg.querySelector('[marker-end="url(#' + id + ')"]');
            return { width: svg.getBoundingClientRect().width, viewBox: svg.viewBox.baseVal.width, stroke: getComputedStyle(line).stroke };
          });
          assert.ok(display.width > 0 && display.width <= width);
          assert.ok(display.viewBox > 0);
          assert.match(display.stroke, /^rgb\(/);
        }
        const noteView = page.locator('.wf-prose');
        assert.equal(await noteView.locator('a').getAttribute('href'), 'https://example.invalid/');
        assert.equal(await noteView.locator('table tbody tr').count(), 1);
        assert.equal(await noteView.locator('math').count(), 1);
        assert.equal(await noteView.locator('.katex-html .frac-line').count(), 1);
        assert.ok(await noteView.locator('.md-diagram-static svg text').first().isVisible());
        await page.locator('#markdown .md-math math').waitFor({ state: 'attached' });

        const toggle = page.locator('#markdown .md-diagram').first().getByRole('button', {
          name: language === 'zh' ? '查看源码' : /view source/i,
        });
        await toggle.focus();
        await toggle.press('Enter');
        assert.match(await page.locator('.md-diagram-source').innerText(), /flowchart LR/);
      } finally {
        await page.close();
      }
    });
  }
});
