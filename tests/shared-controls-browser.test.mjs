/* global document, getComputedStyle, window -- evaluated in Chromium */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

test('a compact course switch keeps focus through a save, and a surface row retains native button activation', async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());
  const bundle = await build({ stdin: { loader: 'jsx', resolveDir: process.cwd(), contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { ActiveSwitch, CourseActiveProvider } from './ui/CourseActive.jsx';
    import { Button } from './ui/components/Button.jsx';
    function Controls() {
      const [active, setActive] = useState(true), [held, setHeld] = useState(false);
      const api = { async setActive(course, next) {
        window.writes++;
        if (window.writes === 1) await new Promise(resolve => { window.finishWrite = resolve; });
        setActive(next);
        return { name: course.name, changed: true, active: next };
      } };
      return <CourseActiveProvider value={api}>
        <ActiveSwitch compact course={{ name: 'Physics', active }} />
        <form onSubmit={event => { event.preventDefault(); window.submitted = true; }}>
          <Button variant="surface" className="exam-option" lock={held} onClick={() => setHeld(true)}>Alpha</Button>
          <Button variant="surface" className="exam-option" lock={held}>Beta</Button>
        </form>
      </CourseActiveProvider>;
    }
    window.writes = 0;
    createRoot(document.getElementById('root')).render(<Controls />);
  ` }, bundle: true, format: 'iife', loader: { '.css': 'text', '.woff2': 'dataurl' }, write: false });
  const page = await browser.newPage();
  await page.setContent('<main class="study-app" id="root"></main>');
  for (const name of ['tokens', 'base', 'views']) await page.addStyleTag({ content: await readFile(new URL(`../ui/${name}.css`, import.meta.url), 'utf8') });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const control = page.getByRole('switch', { name: /Physics/ }), label = page.locator('.course-active__state');
  const tooltip = page.getByRole('tooltip');
  await label.hover();
  await tooltip.waitFor();
  assert.equal(await control.getAttribute('aria-describedby'), await tooltip.getAttribute('id'));
  await page.mouse.move(0, 0);
  await page.keyboard.press('Tab');
  assert.equal(await control.evaluate(el => el === document.activeElement), true);
  assert.notEqual(await page.locator('.sh-switch__track').evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await control.press('Enter');
  await page.waitForFunction(() => window.writes === 1);
  assert.equal(await control.getAttribute('aria-busy'), 'true');
  await page.keyboard.press('Space');
  assert.equal(await page.evaluate(() => window.writes), 1, 'holding a write rejects another toggle');
  await page.evaluate(() => window.finishWrite());
  await page.waitForFunction(() => !document.querySelector('[role=switch]').checked);
  assert.equal(await control.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelector('[role=switch]').checked);
  await label.click();
  await page.waitForFunction(() => window.writes === 3 && !document.querySelector('[role=switch]').checked);

  await page.keyboard.press('Tab');
  const row = page.getByRole('button', { name: 'Alpha' }), other = page.getByRole('button', { name: 'Beta' });
  assert.equal(await row.evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true);
  assert.notEqual(await row.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  const before = await row.boundingBox();
  await page.keyboard.press('Enter');
  await row.locator('.sh-spinner').waitFor();
  assert.equal(await row.getAttribute('aria-busy'), 'true');
  assert.ok(Math.abs((await row.boundingBox()).width - before.width) <= 1);
  assert.equal(await other.isDisabled(), true);
  assert.equal(await other.getAttribute('aria-busy'), null);
  assert.equal(await page.evaluate(() => Boolean(window.submitted)), false);
});
