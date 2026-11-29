/* global window */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

/* The voice button's setup guide puts a key form inside whatever holds the button, often a form of its own (「用自己的话讲一遍」, the tutor drawer).
   Only a real browser shows what happens then: a submit from the inner form is stopped at the outer one, so React, which listens at the root, never
   hears it. The browser then sends the page away with the typed key in its address. */

const PAGE = 'http://test.local/';

test('a key form inside a page form saves, leaves the page and its address alone, and never submits the outer form', { timeout: 60000 }, async (t) => {
  const bundle = await build({ stdin: { contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import SecretKeyForm from './ui/components/SecretKeyForm.jsx';
    window.__saved = [];
    window.__outer = 0;
    const keyForm = (name) => <SecretKeyForm name={name} label={name} onSave={async (key) => { window.__saved.push([name, key]); }} />;
    createRoot(document.getElementById('root')).render(
      <div className="study-app">
        <form onSubmit={(event) => { event.preventDefault(); window.__outer += 1; }}><div>{keyForm('nested-key')}</div></form>
        {keyForm('alone-key')}
      </div>);
  `, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'text' }, logLevel: 'silent' });

  let browser;
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route(`${PAGE}**`, (route) => route.fulfill({ contentType: 'text/html', body: '<main id="root"></main>' }));
  await page.goto(PAGE);
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  const field = (name) => page.locator(`input[name="${name}"]`);
  const saveButton = (name) => page.locator('form.sh-secret').filter({ has: field(name) }).locator('button[type="submit"]');
  // Long enough for a native submit to have navigated; the page that left has lost what it recorded.
  const afterSubmit = async () => {
    await page.waitForTimeout(500);
    assert.equal(page.url(), PAGE, 'the page stayed, and no key is in its address');
    return page.evaluate(() => ({ saved: window.__saved, outer: window.__outer }));
  };

  await field('nested-key').fill('sk-test-by-button');
  await saveButton('nested-key').click();
  assert.deepEqual(await afterSubmit(), { saved: [['nested-key', 'sk-test-by-button']], outer: 0 });

  await field('nested-key').fill('sk-test-by-enter');
  await field('nested-key').press('Enter');
  assert.deepEqual((await afterSubmit()).saved.slice(1), [['nested-key', 'sk-test-by-enter']], 'Enter saves once');

  await field('alone-key').fill('sk-test-alone');
  await saveButton('alone-key').click();
  const end = await afterSubmit();
  assert.deepEqual(end.saved.slice(2), [['alone-key', 'sk-test-alone']], 'a form on its own still saves once');
  assert.equal(end.outer, 0);
});
