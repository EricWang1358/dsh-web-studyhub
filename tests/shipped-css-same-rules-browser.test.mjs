/* global CSSStyleSheet -- page.evaluate callbacks run in the browser */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { stylesheetText } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { ROOT } from '../scripts/qa/css-tools.mjs';

/* The client and the desktop app ship each stylesheet as a string without its comments (scripts/build.mjs). That step rewrites the file, so the browser is
   asked what it makes of both: for every stylesheet in ui/, the rules it reads from the shipped text are the rules it reads from the source. */

async function stylesheets(dir) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...await stylesheets(path));
    else if (entry.name.endsWith('.css')) found.push(path);
  }
  return found;
}

/* The browser keeps a value that holds var(), and a custom property, as it was written, line breaks and spaces beside commas and brackets included; none of
   that changes what the value means. So, outside quoted strings, runs of white space count as one space, and a space beside a comma or just inside a bracket
   does not count. */
const normalised = (rule) => rule.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/)
  .map((part, index) => (index % 2 ? part : part.replace(/\s+/g, ' ').replace(/ ?, ?/g, ',').replace(/\( /g, '(').replace(/ \)/g, ')'))).join('');

test('every stylesheet reads as the same rules after its comments are taken out', { timeout: 300000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());
  const page = await browser.newPage();
  const files = await stylesheets(join(ROOT, 'ui'));
  const different = [], left = [], glued = [];
  let rules = 0;
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const shipped = await stylesheetText(source, file);
    const read = await page.evaluate((texts) => texts.map((css) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      return [...sheet.cssRules].map((rule) => rule.cssText);
    }), [source, shipped]);
    const [before, after] = read.map((list) => list.map(normalised));
    rules += before.length;
    const at = before.findIndex((rule, index) => rule !== after[index]);
    if (before.length !== after.length || at >= 0) {
      const from = [...(before[at] || '')].findIndex((char, index) => char !== (after[at] || '')[index]);
      different.push(`${relative(ROOT, file)}: ${before.length} rules vs ${after.length}; rule ${at}: …${(before[at] || '').slice(Math.max(0, from - 60), from + 60)}… vs …${(after[at] || '').slice(Math.max(0, from - 60), from + 60)}…`);
    }
    // Only a licence comment may stay; comment marks inside a quoted string are words.
    for (const [token] of shipped.matchAll(/\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g)) {
      if (token.startsWith('/*') && !/^\/\*!|@license|@preserve/.test(token)) left.push(`${relative(ROOT, file)}: ${token.slice(0, 60)}`);
    }
    // The browser compares only what it keeps. In a declaration it drops (another engine's), two words held apart by nothing but a comment would run together
    // unseen, so no stylesheet writes that.
    if (/[\w%)]\/\*(?:(?!\*\/)[\s\S])*\*\/[\w%(#-]/.test(source)) glued.push(relative(ROOT, file));
  }
  assert.ok(files.length > 150 && rules > 150, `the stylesheets were really read (${files.length} files, ${rules} top-level rules)`);
  assert.deepEqual(different, [], 'stylesheets whose rules changed');
  assert.deepEqual(left, [], 'comments that are still shipped');
  assert.deepEqual(glued, [], 'put a space beside a comment that stands between two words of a value or a selector');
});
