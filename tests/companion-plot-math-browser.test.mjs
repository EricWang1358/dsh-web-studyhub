import test from 'node:test';
import assert from 'node:assert/strict';
import { compileLessonHtml } from '../lib/companion-template/render-html.js';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

test('companion plots and schematics keep fractions readable in SVG labels', { timeout: 30000 }, async t => {
  const simple = String.raw`$\frac{1}{x}$`;
  const nested = String.raw`$\dfrac{x+1}{\tfrac{2}{y}}$`;
  const fallback = String.raw`\frac{\hat{x}}{y}`;
  const { html } = compileLessonHtml({
    format: 'studyhub-lesson/1', id: 'svg-fraction-lesson', title: 'Fractions in diagrams', language: 'en',
    slides: [
      { beat: 'open', title: 'Fractions in context', blocks: [
        { t: 'text', md: `Reciprocal ${simple}` },
        { t: 'sandbox', caption: 'A straight line',
          knobs: [{ id: 'a', label: 'Slope', min: 0, max: 2, step: 0.1, default: 1 }],
          domain: { variable: 'x', min: -2, max: 2, steps: 50 },
          series: [{ id: 'line', label: 'Straight line', expr: 'a*x' }],
          threshold: { value: 0.5, label: simple },
          markers: [{ id: 'point', label: nested, xExpr: '0.5', yExpr: '0.5' }] },
        { t: 'schematic', nodes: [
          { id: 'start', label: simple, sub: String.raw`$\frac{1}{x}^2$` },
          { id: 'end', label: `$${fallback}$`, sub: String.raw`$\frac{1}{2}\frac{3}{4}$`, x: 320 },
        ],
          edges: [{ id: 'transfer', from: 'start', to: 'end', label: nested }],
          walk: [{ nodes: ['start', 'end'], edges: ['transfer'], say: 'Follow the transfer.' }] },
      ] },
      ...['Read', 'Check', 'Review'].map(title => ({ beat: 'open', title, blocks: [{ t: 'text', md: title }] })),
    ],
  });

  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setContent(html, { waitUntil: 'load' });

    const stage = page.locator('#stage');
    await stage.locator('.sbox__curve').waitFor({ state: 'visible' });
    assert.equal(await stage.locator('p.text math mfrac').count(), 1, 'the same fraction keeps native MathML in prose');
    assert.deepEqual(await Promise.all([
      stage.locator('.sbox__thresh-label').textContent(),
      stage.locator('.sbox__marker-label').textContent(),
      stage.locator('.schem__nlabel').first().textContent(),
      stage.locator('.schem__edge text').textContent(),
    ]), ['1/x (0.5)', '(x+1)/(2/y)', '1/x', '(x+1)/(2/y)']);
    assert.equal(await stage.locator('.schem__nlabel').last().textContent(), fallback, 'show the original expression when the SVG label cannot simplify it');
    assert.deepEqual(await stage.locator('.schem__nsub').allTextContents(), ['(1/x)²', '(1/2)(3/4)'], 'group fractions under powers and in implicit products');
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
