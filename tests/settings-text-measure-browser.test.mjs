/* global document, getComputedStyle, NodeFilter -- page.evaluate callbacks run in the browser */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { openPage, settleAnimations } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

/* #1804: an explanation in 设置 keeps a readable line, no wider than the fields (36rem), and nothing in a settings pane runs out of it. Measured in the
   browser preview with the fake model and the sample course. A fresh library draws only some states, so the last two checks put the other states' markup
   into the page that carries their styles and measure that. */

const MEASURE = 36 * 16 + 1;
const PYTHONS = ['3.12.10', '3.13.17', '3.14.10'].map((version) => ({ version, path: ['C:', 'hostedtoolcache', 'windows', 'Python', version, 'x64', 'python.exe'].join('\\') }));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Resolve once no request to the app has been open for `quietMs`; a page fills in from several of them. After `limitMs` it goes on with what is drawn. */
function trackCalls(page) {
  const open = new Set();
  page.on('request', (request) => { if (request.url().includes('/api/call')) open.add(request); });
  const closed = (request) => open.delete(request);
  page.on('requestfinished', closed);
  page.on('requestfailed', closed);
  return async function quiet(quietMs = 700, limitMs = 20000) {
    const start = Date.now();
    let since = Date.now();
    while (Date.now() - start < limitMs) {
      if (open.size) since = Date.now();
      else if (Date.now() - since >= quietMs) return;
      await pause(100);
    }
  };
}

/** Blocks of words in the pane that are drawn wider than the measure (paths and commands are not sentences, nor is the name of a choice, which may hold a
    path; what a choice says about itself is measured), how many blocks were looked at, and how far the pane's content runs past its own right edge. */
const readPane = (page, limit) => page.evaluate((measure) => {
  const pane = document.querySelector('.settings-pane');
  const blocks = new Map();
  const walker = document.createTreeWalker(pane, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim() || !node.parentElement.checkVisibility() || node.parentElement.closest('code, pre, .sh-radio-card__title')) continue;
    let block = node.parentElement;
    while (block !== pane && /^(inline|contents)/.test(getComputedStyle(block).display)) block = block.parentElement;
    const range = document.createRange();
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 1);
    if (!rects.length) continue;
    const entry = blocks.get(block) || { words: '', left: Infinity, right: -Infinity };
    entry.words += node.nodeValue;
    entry.left = Math.min(entry.left, ...rects.map((rect) => rect.left));
    entry.right = Math.max(entry.right, ...rects.map((rect) => rect.right));
    blocks.set(block, entry);
  }
  const read = [...blocks].filter(([, entry]) => entry.words.trim().length >= 24);
  return {
    looked: read.length,
    wide: read.filter(([, entry]) => entry.right - entry.left > measure)
      .map(([block, entry]) => `${Math.round(entry.right - entry.left)}px ${block.tagName.toLowerCase()}.${block.getAttribute('class') || ''}: ${entry.words.trim().slice(0, 40)}`),
    overflow: pane.scrollWidth - pane.clientWidth,
  };
}, limit);

/* Markup the app draws only in states a fresh sample library does not reach. `page` is the settings page that loads the stylesheet; `[data-measured]` is the
   element that must keep the measure. */
const OTHER_STATES = [
  ['model', 'an inline message', '<div class="sh-inline sh-inline--boxed sh-inline--info"><span></span><div class="sh-inline__text" data-measured>WORDS</div></div>'],
  ['model', 'a provider card status', '<p class="sh-provider__status" data-measured>WORDS</p>'],
  ['model', 'a provider card step', '<ol class="sh-steps"><li data-measured><span>WORDS</span></li></ol>'],
  ['model', 'a note under the library', '<div class="binding-main"><small data-measured>WORDS</small></div>'],
  ['audio', 'a note about a saved key', '<div class="sh-secret__foot"><p class="sh-secret__note" data-measured>WORDS</p></div>'],
  ['audio', 'the live engine status line', '<p class="live-local-card__line" data-measured>WORDS</p>'],
  ['mineru', 'the converter status sentence', '<div class="mineru-install__line"><p class="mineru-install__sentence" data-measured>WORDS</p></div>'],
  ['mineru', 'the converter download facts', '<div class="mineru-install__offer"><p class="mineru-install__facts" data-measured>WORDS</p></div>'],
  ['mineru', 'the line about another MinerU', '<p class="mineru-install__external" data-measured>WORDS</p>'],
  ['mineru', 'the last line of an install', '<span class="mineru-install__last" data-measured>WORDS</span>'],
  ['mineru', 'the line about a change of tier', '<p class="mineru-install__aside" data-measured>WORDS</p>'],
  ['mineru', 'a paragraph of the second converter', '<div class="marker-settings"><p data-measured>WORDS</p></div>'],
  ['mineru', 'a paragraph inside its guide fold', '<div class="marker-settings"><div class="sh-disclosure__body"><p data-measured>WORDS</p></div></div>'],
  ['mineru', 'what to do when Python is missing', '<p class="marker-install__lead" data-measured>WORDS</p>'],
  ['mineru', 'an external tool licence line', '<div class="pdf-ext-guide__head"><span class="pdf-ext-guide__role" data-measured>WORDS</span></div>'],
  ['mineru', 'a step of the external guide', '<ol><li class="pdf-ext-guide__step"><p data-measured>WORDS</p></li></ol>'],
  ['mineru', 'a known problem in the guide', '<ul class="pdf-ext-guide__troubles"><li data-measured><span>WORDS</span></li></ul>'],
  ['retrieval', 'the extension status lead', '<p class="extension-panel__lead" data-measured>WORDS</p>'],
  ['retrieval', 'a tool summary', '<article class="large-doc__tool"><p class="large-doc__summary" data-measured>WORDS</p></article>'],
  ['retrieval', 'a tool licence line', '<article class="large-doc__tool"><p class="large-doc__meta" data-measured>WORDS</p></article>'],
  ['retrieval', 'what was detected', '<p class="large-doc__detect" data-measured><span>WORDS</span></p>'],
  ['data', 'the restore points explanation', '<section class="restore-points-block"><p data-measured>WORDS</p></section>'],
  ['usage', 'a promise of the usage record', '<ul class="usage-promises"><li data-measured>WORDS</li></ul>'],
  ['usage', 'an observation in the report', '<ul class="usage-hints__list" data-measured><li><span>·</span><span>WORDS</span></li></ul>'],
  ['usage', 'the record status', '<p class="usage-status" data-measured>WORDS</p>'],
  ['experimental', 'a privacy line of Jev', '<div class="jev-privacy"><ul class="jev-privacy__list" data-measured><li>WORDS</li></ul></div>'],
  ['experimental', 'a Jev level note', '<p class="jev-levels__note" data-measured>WORDS</p>'],
  ['experimental', 'a Jev disagreement', '<ul class="jev-levels__list"><li data-measured><span>WORDS</span></li></ul>'],
  ['experimental', 'what Jev still needs', '<div class="jev-prereq"><p data-measured>WORDS</p></div>'],
  ['experimental', 'why Jev cannot be switched on', '<p class="jev-prereq__blocked" data-measured>WORDS</p>'],
  ['guidance', 'a default of guided study', '<ul class="guided-start__defaults"><li data-measured>WORDS</li></ul>'],
  // The desktop app's own sheet is not part of the preview; the test adds it to the page.
  ['model', 'the desktop pre-warm guide', '<ul class="desktop-cli__prewarm-guide"><li data-measured>WORDS</li></ul>', 'ui/desktop/desktop.css'],
];

test('设置: explanations keep a readable line and stay inside their pane (#1804)', { timeout: 900000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  scrubProcessEnv();
  const base = await mkdtemp(join(tmpdir(), 'study-measure-'));
  const dist = join(base, 'dist');
  await buildPreview({ outdir: dist });
  const servers = [];
  t.after(async () => {
    await browser.close();
    for (const server of servers) await server.close();
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  /** A sample library in a folder with a long name: the path is wider than the page, as a deeply nested course folder is. */
  async function openSettings(lang, width) {
    const library = join(base, `${lang}-${width}-a-course-folder-with-a-long-name-so-that-its-path-is-wider-than-the-page`, 'library');
    const server = await createPreviewServer({ libraryRoot: library, home: join(base, `home-${lang}-${width}`), port: 0, model: createFakeModel({ latencyMs: 20 }), distDir: dist });
    servers.push(server);
    await previewCall(server, 'sample.load', { language: lang, uiLanguage: lang });
    const opened = await openPage(browser, { server }, { lang, width, height: 900, theme: 'light' });
    const quiet = trackCalls(opened.page);
    // A computer with Pythons of its own offers one choice for each, named by its full path (the CI Windows runner has three). Every machine that runs this
    // draws that state, so what the pages show does not depend on what is installed.
    await opened.page.route('**/api/call', async (route) => {
      if (!route.request().postData()?.includes('"mineru.install.plan"')) return route.fallback();
      const response = await route.fetch();
      const body = await response.json();
      if (body.value) body.value.pythons = PYTHONS;
      return route.fulfill({ response, json: body });
    });
    await opened.page.goto(server.url);
    await opened.page.locator('aside, nav').first().waitFor({ timeout: 30000 });
    const later = opened.page.getByText(lang === 'zh' ? '以后再说' : /^(Not now|Maybe later|Later)$/, { exact: true });
    if (await later.count()) await later.first().click().catch(() => {});
    await revealNavRow(opened.page, 'settings').catch(() => {});
    await opened.page.locator('[data-tour="nav-settings"]').first().dispatchEvent('click');
    await opened.page.locator('.settings-nav__item').first().waitFor({ timeout: 30000 });
    /** Show one settings page with every fold open, once it has stopped filling in. */
    const show = async (category) => {
      await opened.page.locator(`.settings-nav__item[data-category="${category}"]`).click();
      await quiet();
      for (let round = 0; round < 3; round++) {
        const folded = await opened.page.evaluate(() => {
          const shut = [...document.querySelectorAll('.settings-pane details:not([open])')];
          shut.forEach((fold) => { fold.open = true; });
          return shut.length;
        });
        if (!folded) break;
        await quiet();
      }
      await settleAnimations(opened.page).catch(() => {});
    };
    return { ...opened, show, categories: await opened.page.locator('.settings-nav__item[data-category]').evaluateAll((items) => items.map((item) => item.dataset.category)) };
  }

  for (const lang of ['zh', 'en']) {
    await t.test(`every settings page, ${lang}: no explanation is wider than the fields and nothing runs out of the pane`, async () => {
      const { context, page, errors, show, categories } = await openSettings(lang, 1440);
      try {
        const wide = [], spilled = [];
        let looked = 0;
        for (const category of categories) {
          await show(category);
          if (category === 'mineru') {
            assert.equal(await page.locator('.sh-radio-card__title', { hasText: 'hostedtoolcache' }).count(), PYTHONS.length, 'one choice for each Python found on the computer is drawn');
          }
          const read = await readPane(page, MEASURE);
          looked += read.looked;
          wide.push(...read.wide.map((line) => `${category}: ${line}`));
          if (read.overflow > 1) spilled.push(`${category} by ${read.overflow}px`);
        }
        assert.ok(categories.length >= 15 && looked > 100, `the pages were really read (${categories.length} pages, ${looked} blocks)`);
        assert.deepEqual(wide, [], 'explanations wider than 36rem');
        assert.deepEqual(spilled, [], 'pages whose content runs out of the pane');
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }

  for (const width of [1440, 420]) {
    await t.test(`a long library path is shortened where it stands, ${width}px: the page keeps its width and 更换目录 stays in view`, async () => {
      const { context, page, show } = await openSettings('zh', width);
      try {
        await show('model');
        const read = await page.evaluate(() => {
          const pane = document.querySelector('.settings-pane');
          const path = pane.querySelector('.binding-value');
          const change = [...pane.querySelectorAll('button')].find((button) => /更换目录/.test(button.textContent));
          return { overflow: pane.scrollWidth - pane.clientWidth, shortened: path.scrollWidth > path.clientWidth, paneRight: pane.getBoundingClientRect().right,
            buttonRight: change?.getBoundingClientRect().right ?? null };
        });
        assert.ok(read.overflow <= 1, `nothing runs out of the pane (${read.overflow}px)`);
        assert.ok(read.shortened, 'the path is the thing that gives way');
        assert.ok(read.buttonRight !== null && read.buttonRight <= read.paneRight + 1, `更换目录 is inside the pane (${JSON.stringify(read)})`);
      } finally { await context.close(); }
    });
  }

  await t.test('words only other states draw keep the same measure, on a page and while the tour shows all of them', async () => {
    const { context, page, show } = await openSettings('zh', 1440);
    try {
      const words = '这是一段只在别的状态下才会出现的说明文字，用来量它在设置页里一行能排多宽。'.repeat(6);
      const failures = [];
      let current = '';
      for (const [category, what, markup, sheet] of OTHER_STATES) {
        if (category !== current) { await show(category); current = category; }
        if (sheet) await page.addStyleTag({ content: await readFile(new URL(`../${sheet}`, import.meta.url), 'utf8') });
        for (const host of ['.settings-pane', 'tour']) {
          const drawn = await page.evaluate(([html, where]) => {
            const pane = document.querySelector('.settings-pane');
            const holder = document.createElement('div');
            // The tour draws every page in .settings-all instead of .settings-pane.
            if (where === 'tour') { holder.className = 'settings-all'; pane.parentElement.append(holder); } else pane.append(holder);
            holder.style.width = `${pane.getBoundingClientRect().width}px`;
            holder.innerHTML = html;
            const width = holder.querySelector('[data-measured]').getBoundingClientRect().width;
            holder.remove();
            return width;
          }, [markup.replace('WORDS', words), host]);
          if (drawn > MEASURE) failures.push(`${what} in ${host === 'tour' ? 'the tour view' : 'a pane'}: ${Math.round(drawn)}px`);
        }
      }
      assert.deepEqual(failures, [], 'words wider than 36rem');
      // A dialog opened from a settings page stands inside the pane in the document; it keeps its own width, as it does when opened anywhere else.
      const inDialog = await page.evaluate(() => {
        const holder = document.createElement('dialog');
        holder.innerHTML = '<p class="sh-hint">·</p><div class="sh-inline"><div class="sh-inline__text">·</div></div>';
        document.querySelector('.settings-pane').append(holder);
        const read = [getComputedStyle(holder.querySelector('.sh-hint')).maxWidth, getComputedStyle(holder.querySelector('.sh-inline__text')).maxWidth];
        holder.remove();
        return read;
      });
      assert.equal(inDialog[0], 'none', 'a hint in a dialog is not held to the settings measure');
      assert.doesNotMatch(inDialog[1], /576px|36rem/, `nor is an inline message in a dialog (${inDialog[1]})`);
    } finally { await context.close(); }
  });
});
