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
  ['materials', 'a note about a saved key', '<div class="sh-secret__foot"><p class="sh-secret__note" data-measured>WORDS</p></div>'],
  ['materials', 'the live engine status line', '<p class="live-local-card__line" data-measured>WORDS</p>'],
  ['materials', 'the converter status sentence', '<div class="mineru-install__line"><p class="mineru-install__sentence" data-measured>WORDS</p></div>'],
  ['materials', 'the converter download facts', '<div class="mineru-install__offer"><p class="mineru-install__facts" data-measured>WORDS</p></div>'],
  ['materials', 'the line about another MinerU', '<p class="mineru-install__external" data-measured>WORDS</p>'],
  ['materials', 'the last line of an install', '<span class="mineru-install__last" data-measured>WORDS</span>'],
  ['materials', 'the line about a change of tier', '<p class="mineru-install__aside" data-measured>WORDS</p>'],
  ['materials', 'a paragraph of the second converter', '<div class="marker-settings"><p data-measured>WORDS</p></div>'],
  ['materials', 'a paragraph inside its guide fold', '<div class="marker-settings"><div class="sh-disclosure__body"><p data-measured>WORDS</p></div></div>'],
  ['materials', 'what to do when Python is missing', '<p class="marker-install__lead" data-measured>WORDS</p>'],
  ['materials', 'an external tool licence line', '<div class="pdf-ext-guide__head"><span class="pdf-ext-guide__role" data-measured>WORDS</span></div>'],
  ['materials', 'a step of the external guide', '<ol><li class="pdf-ext-guide__step"><p data-measured>WORDS</p></li></ol>'],
  ['materials', 'a known problem in the guide', '<ul class="pdf-ext-guide__troubles"><li data-measured><span>WORDS</span></li></ul>'],
  ['materials', 'the extension status lead', '<p class="extension-panel__lead" data-measured>WORDS</p>'],
  ['materials', 'a tool summary', '<article class="large-doc__tool"><p class="large-doc__summary" data-measured>WORDS</p></article>'],
  ['materials', 'a tool licence line', '<article class="large-doc__tool"><p class="large-doc__meta" data-measured>WORDS</p></article>'],
  ['materials', 'what was detected', '<p class="large-doc__detect" data-measured><span>WORDS</span></p>'],
  ['data', 'the restore points explanation', '<section class="restore-points-block"><p data-measured>WORDS</p></section>'],
  ['advanced', 'a promise of the usage record', '<ul class="usage-promises"><li data-measured>WORDS</li></ul>'],
  ['advanced', 'an observation in the report', '<ul class="usage-hints__list" data-measured><li><span>·</span><span>WORDS</span></li></ul>'],
  ['advanced', 'the record status', '<p class="usage-status" data-measured>WORDS</p>'],
  ['advanced', 'a privacy line of Jev', '<div class="jev-privacy"><ul class="jev-privacy__list" data-measured><li>WORDS</li></ul></div>'],
  ['advanced', 'a Jev level note', '<p class="jev-levels__note" data-measured>WORDS</p>'],
  ['advanced', 'a Jev disagreement', '<ul class="jev-levels__list"><li data-measured><span>WORDS</span></li></ul>'],
  ['advanced', 'what Jev still needs', '<div class="jev-prereq"><p data-measured>WORDS</p></div>'],
  ['advanced', 'why Jev cannot be switched on', '<p class="jev-prereq__blocked" data-measured>WORDS</p>'],
  ['profile', 'a default of guided study', '<ul class="guided-start__defaults"><li data-measured>WORDS</li></ul>'],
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
  async function openSettings(lang, width, theme = 'light', { mockUsage = false } = {}) {
    const library = join(base, `${lang}-${width}-${theme}-a-course-folder-with-a-long-name-so-that-its-path-is-wider-than-the-page`, 'library');
    const server = await createPreviewServer({ libraryRoot: library, home: join(base, `home-${lang}-${width}-${theme}`), port: 0, model: createFakeModel({ latencyMs: 20 }), distDir: dist });
    servers.push(server);
    await previewCall(server, 'sample.load', { language: lang, uiLanguage: lang });
    const opened = await openPage(browser, { server }, { lang, width, height: 900, theme });
    const quiet = trackCalls(opened.page);
    // A computer with Pythons of its own offers one choice for each, named by its full path (the CI Windows runner has three). Every machine that runs this
    // draws that state, so what the pages show does not depend on what is installed.
    await opened.page.route('**/api/call', async (route) => {
      const body = route.request().postData() || '';
      if (body.includes('"mineru.install.plan"')) return route.fulfill({ json: { ok: true, value: { pythons: PYTHONS } } });
      if (mockUsage && body.includes('"usage.frequency.status"')) {
        return route.fulfill({ json: { ok: true, value: { enabled: true, paused: false, hasData: true, daysWithData: 3, since: '2026-11-01', file: 'usage.json', limits: {} } } });
      }
      if (mockUsage && body.includes('"usage.frequency.report"')) {
        return route.fulfill({ json: { ok: true, value: {
          summary: { daysWithData: 3, interactions: 12, distinctControls: 4 },
          ranking: [{ key: 'study/button/start', name: '开始学习', count: 6, share: 0.5 }],
          byArea: [{ area: 'study', name: '学习', count: 8, share: 0.67 }],
          byTier: [{ tier: 'daily', name: '每天', count: 8, share: 0.67 }],
          rhythm: [{ day: '2026-11-01', n: 4 }],
          neverUsed: [],
          observations: [{ id: 'obs1', text: '这是一条观察。' }],
        } } });
      }
      return route.fallback();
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
          if (category === 'materials') {
            assert.equal(await page.locator('.sh-radio-card__title', { hasText: 'hostedtoolcache' }).count(), PYTHONS.length, 'one choice for each Python found on the computer is drawn');
          }
          const read = await readPane(page, MEASURE);
          looked += read.looked;
          wide.push(...read.wide.map((line) => `${category}: ${line}`));
          if (read.overflow > 1) spilled.push(`${category} by ${read.overflow}px`);
        }
        assert.equal(categories.length, 9);
        assert.ok(looked > 100, `the pages were really read (${looked} blocks)`);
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

  for (const theme of ['light', 'dark']) {
    await t.test(`#1967 (${theme}): controls align to 36rem, subtitles group cleanly, section rhythm & numeric inputs match`, async () => {
      const { context, page, errors, show } = await openSettings('zh', 1440, theme, { mockUsage: true });
      try {
        // 1. Practice pane: .sh-switch right edge === .sh-field--md right edge (<= 1px), .sh-switch__track optical center,
        //    non-first .settings-subtitle top gap > bottom gap, .settings-section gap=16px & lead<=36rem.
        await show('practice');
        const practice = await page.evaluate(() => {
          const pane = document.querySelector('.settings-pane');
          const fieldMd = pane.querySelector('.sh-field--md');
          const fieldRight = fieldMd.getBoundingClientRect().right;
          const section = pane.querySelector('.settings-section');
          const lead = pane.querySelector('.settings-section__lead');
          const checks = [...pane.querySelectorAll('.sh-check')].filter((el) => el.checkVisibility()).map((el) => {
            const box = el.getBoundingClientRect();
            const textBox = el.querySelector('.sh-check__text').getBoundingClientRect();
            const hint = el.querySelector('.sh-hint');
            return {
              label: el.querySelector('.sh-check__label')?.textContent?.trim(),
              rightDelta: Math.round((box.right - fieldRight) * 100) / 100,
              textRightDelta: Math.round((textBox.right - fieldRight) * 100) / 100,
              hintWidth: hint ? Math.round(hint.getBoundingClientRect().width * 100) / 100 : null,
            };
          });
          const switches = [...pane.querySelectorAll('.sh-switch')].filter((el) => el.checkVisibility()).map((el) => {
            const track = el.querySelector('.sh-switch__track').getBoundingClientRect();
            const labelEl = el.querySelector('.sh-check__label');
            const range = document.createRange();
            range.selectNodeContents(labelEl);
            const firstLine = [...range.getClientRects()].find((r) => r.width > 1);
            const trackCenter = track.top + track.height / 2;
            const labelCenter = firstLine.top + firstLine.height / 2;
            return {
              label: labelEl.textContent.trim(),
              trackCenter: Math.round(trackCenter * 100) / 100,
              labelCenter: Math.round(labelCenter * 100) / 100,
              centerDiff: Math.round(Math.abs(trackCenter - labelCenter) * 100) / 100,
            };
          });
          const subtitles = [...pane.querySelectorAll('.settings-subtitle')].map((el) => {
            const rect = el.getBoundingClientRect();
            const prev = el.previousElementSibling?.getBoundingClientRect();
            const next = el.nextElementSibling?.getBoundingClientRect();
            return {
              text: el.textContent.trim(),
              tag: el.tagName,
              weight: getComputedStyle(el).fontWeight,
              isFirst: el === el.parentElement.firstElementChild,
              marginTop: parseFloat(getComputedStyle(el).marginTop),
              gapAbove: prev ? Math.round((rect.top - prev.bottom) * 100) / 100 : null,
              gapBelow: next ? Math.round((next.top - rect.bottom) * 100) / 100 : null,
            };
          });
          return {
            fieldRight: Math.round(fieldRight * 100) / 100,
            sectionGap: parseFloat(getComputedStyle(section).rowGap),
            leadWidth: Math.round(lead.getBoundingClientRect().width * 100) / 100,
            leadMaxWidth: getComputedStyle(lead).maxWidth,
            checks,
            switches,
            subtitles,
          };
        });

        assert.equal(practice.sectionGap, 16, `practice .settings-section rowGap must be 16px, got ${practice.sectionGap}`);
        assert.equal(practice.leadMaxWidth, '576px', `lead maxWidth must be 36rem (576px), got ${practice.leadMaxWidth}`);
        assert.ok(practice.leadWidth <= 577, `lead width must be <= 577px, got ${practice.leadWidth}`);
        for (const item of practice.checks) {
          assert.ok(Math.abs(item.rightDelta) <= 1, `practice check "${item.label}" rightDelta=${item.rightDelta}px (expected <= 1px)`);
          assert.ok(item.textRightDelta <= 1, `practice check text "${item.label}" textRightDelta=${item.textRightDelta}px`);
        }
        for (const sw of practice.switches) {
          assert.ok(sw.centerDiff <= 1.5, `switch "${sw.label}" track center (${sw.trackCenter}) vs label first-line center (${sw.labelCenter}) diff=${sw.centerDiff}px`);
        }
        for (const sub of practice.subtitles) {
          assert.equal(sub.weight, '650', `practice subtitle "${sub.text}" fontWeight=${sub.weight}`);
          if (!sub.isFirst && sub.gapAbove !== null && sub.gapBelow !== null) {
            assert.ok(sub.gapAbove > sub.gapBelow, `practice subtitle "${sub.text}" gapAbove (${sub.gapAbove}px) must exceed gapBelow (${sub.gapBelow}px)`);
          }
        }

        // 2. Generation pane: disclosure summary right edge === 36rem, disclosure body remains unconstrained,
        //    non-first subtitles inside disclosure have gapAbove > gapBelow, and all 7 numeric inputs <= 225px while hints stay 36rem.
        await show('generation');
        const generation = await page.evaluate(() => {
          const pane = document.querySelector('.settings-pane');
          const fieldMd = pane.querySelector('.sh-field--md');
          const fieldRight = fieldMd.getBoundingClientRect().right;
          const summary = pane.querySelector('.settings-disclosure > .settings-disclosure__summary');
          const body = pane.querySelector('.settings-disclosure > .settings-disclosure__body');
          const requiredNumericNames = ['selectionCount', 'concurrency', 'batchSize', 'jobTimeoutMinutes', 'bookCallTimeoutMinutes', 'fillRounds'];
          const numericInputs = [...pane.querySelectorAll('.generation-settings input[type="number"]')].map((input) => {
            const fieldEl = input.closest('.sh-field');
            const hint = fieldEl?.querySelector('.sh-hint');
            return {
              name: input.getAttribute('name'),
              inputWidth: Math.round(input.getBoundingClientRect().width * 100) / 100,
              hintWidth: hint ? Math.round(hint.getBoundingClientRect().width * 100) / 100 : null,
              hintMaxWidth: hint ? getComputedStyle(hint).maxWidth : null,
            };
          });
          const subtitles = [...pane.querySelectorAll('.settings-subtitle')].map((el) => {
            const rect = el.getBoundingClientRect();
            const prev = el.previousElementSibling?.getBoundingClientRect();
            const next = el.nextElementSibling?.getBoundingClientRect();
            return {
              text: el.textContent.trim(),
              isFirst: el === el.parentElement.firstElementChild,
              marginTop: parseFloat(getComputedStyle(el).marginTop),
              gapAbove: prev ? Math.round((rect.top - prev.bottom) * 100) / 100 : null,
              gapBelow: next ? Math.round((next.top - rect.bottom) * 100) / 100 : null,
            };
          });
          const checkbox = pane.querySelector('.sh-check:not(.sh-check-group .sh-check)');
          return {
            fieldRight: Math.round(fieldRight * 100) / 100,
            summaryRightDelta: Math.round((summary.getBoundingClientRect().right - fieldRight) * 100) / 100,
            summaryWidth: Math.round(summary.getBoundingClientRect().width * 100) / 100,
            bodyWidth: Math.round(body.getBoundingClientRect().width * 100) / 100,
            checkboxRightDelta: checkbox ? Math.round((checkbox.getBoundingClientRect().right - fieldRight) * 100) / 100 : null,
            requiredNumericNames,
            numericInputs,
            subtitles,
          };
        });

        assert.ok(Math.abs(generation.summaryRightDelta) <= 1, `generation disclosure summary rightDelta=${generation.summaryRightDelta}px (width=${generation.summaryWidth}px)`);
        assert.ok(generation.bodyWidth > 620, `generation disclosure body must remain unconstrained (got ${generation.bodyWidth}px)`);
        if (generation.checkboxRightDelta !== null) {
          assert.ok(Math.abs(generation.checkboxRightDelta) <= 1, `generation applySuggestions checkbox rightDelta=${generation.checkboxRightDelta}px`);
        }
        for (const name of generation.requiredNumericNames) {
          assert.ok(generation.numericInputs.some((item) => item.name === name), `generation numeric input "${name}" is visible`);
        }
        for (const item of generation.numericInputs) {
          assert.ok(item.inputWidth <= 225, `generation input "${item.name}" width=${item.inputWidth}px (expected <= 225px / 14rem)`);
          assert.equal(item.hintMaxWidth, '576px', `generation "${item.name}" hint maxWidth=${item.hintMaxWidth}`);
          assert.ok(item.hintWidth > 225 && item.hintWidth <= 577, `generation "${item.name}" hint width=${item.hintWidth}px should stay ~36rem`);
        }
        for (const sub of generation.subtitles) {
          if (!sub.isFirst && sub.gapAbove !== null && sub.gapBelow !== null) {
            assert.ok(sub.gapAbove > sub.gapBelow, `generation subtitle "${sub.text}" gapAbove (${sub.gapAbove}px) must exceed gapBelow (${sub.gapBelow}px)`);
          }
        }

        // 3. Materials pane (AudioSettings): subtitles use h3 (weight 650), disclosure summaries align to 36rem,
        //    provider grid inside disclosure stays wide, switches align to 36rem.
        await show('materials');
        const materials = await page.evaluate(() => {
          const pane = document.querySelector('.settings-pane');
          const audioSection = pane.querySelector('.audio-settings');
          const refRight = audioSection.querySelector('.settings-section__lead').getBoundingClientRect().right;
          const subtitles = [...pane.querySelectorAll('.settings-subtitle')].filter((el) => el.checkVisibility()).map((el) => ({
            text: el.textContent.trim(),
            tag: el.tagName,
            weight: getComputedStyle(el).fontWeight,
          }));
          const summaries = [...audioSection.querySelectorAll('.settings-disclosure > .settings-disclosure__summary')].filter((el) => el.checkVisibility()).map((el) => ({
            text: el.textContent.trim().slice(0, 24),
            rightDelta: Math.round((el.getBoundingClientRect().right - refRight) * 100) / 100,
          }));
          const providerGrid = audioSection.querySelector('.sh-provider-grid');
          const switches = [...audioSection.querySelectorAll('.sh-switch')].filter((el) => el.checkVisibility()).map((el) => ({
            label: el.querySelector('.sh-check__label')?.textContent?.trim(),
            rightDelta: Math.round((el.getBoundingClientRect().right - refRight) * 100) / 100,
          }));
          return {
            subtitles,
            summaries,
            providerGridWidth: providerGrid ? Math.round(providerGrid.getBoundingClientRect().width * 100) / 100 : null,
            switches,
          };
        });

        assert.ok(materials.subtitles.length >= 3, `expected >= 3 audio subtitles, got ${materials.subtitles.length}`);
        for (const sub of materials.subtitles) {
          assert.equal(sub.weight, '650', `audio subtitle "${sub.text}" (${sub.tag}) weight=${sub.weight}, expected 650`);
          assert.equal(sub.tag, 'H3', `audio subtitle "${sub.text}" tag=${sub.tag}, expected H3`);
        }
        for (const sum of materials.summaries) {
          assert.ok(Math.abs(sum.rightDelta) <= 1, `materials summary "${sum.text}" rightDelta=${sum.rightDelta}px`);
        }
        assert.ok(materials.providerGridWidth > 620, `provider grid stays wide (${materials.providerGridWidth}px)`);
        for (const sw of materials.switches) {
          assert.ok(Math.abs(sw.rightDelta) <= 1, `materials switch "${sw.label}" rightDelta=${sw.rightDelta}px`);
        }

        // 4. Advanced pane (UsageSettings): usage subtitles use h3 (weight 650), switch aligns to 36rem.
        await show('advanced');
        const advanced = await page.evaluate(() => {
          const pane = document.querySelector('.settings-pane');
          const ref = pane.querySelector('.settings-section__lead') || pane.querySelector('.sh-field--md');
          const refRight = ref.getBoundingClientRect().right;
          const subtitles = [...pane.querySelectorAll('.settings-subtitle')].filter((el) => el.checkVisibility()).map((el) => ({
            text: el.textContent.trim(),
            tag: el.tagName,
            weight: getComputedStyle(el).fontWeight,
          }));
          const switches = [...pane.querySelectorAll('.sh-switch')].filter((el) => el.checkVisibility()).map((el) => ({
            label: el.querySelector('.sh-check__label')?.textContent?.trim(),
            rightDelta: Math.round((el.getBoundingClientRect().right - refRight) * 100) / 100,
          }));
          return { subtitles, switches };
        });

        assert.ok(advanced.subtitles.length >= 4, `expected >= 4 usage report subtitles, got ${advanced.subtitles.length}`);
        for (const sub of advanced.subtitles) {
          assert.equal(sub.weight, '650', `usage subtitle "${sub.text}" (${sub.tag}) weight=${sub.weight}, expected 650`);
          assert.equal(sub.tag, 'H3', `usage subtitle "${sub.text}" tag=${sub.tag}, expected H3`);
        }
        for (const sw of advanced.switches) {
          assert.ok(Math.abs(sw.rightDelta) <= 1, `advanced switch "${sw.label}" rightDelta=${sw.rightDelta}px`);
        }

        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
});
