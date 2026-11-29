/* global document, window, getComputedStyle -- page.evaluate callbacks run in the browser */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { focusByKeyboard, launchChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { frames, openPage, until } from '../scripts/qa/layout-late.mjs';
import { seedLibrary } from '../scripts/qa/perf-seed.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

/* The top bar's status words must FIT, measured in Chromium, from a phone (320 px) to a desktop pane (1440 px), in Chinese and English, in every state
   (steady, a background task, an action running, a failed read, a read that reconnects, no model): the page title keeps its room,
   the capsule fits with one status label (a dot at phone width), and the mailbox button
   stays inside the bar, and the page does not scroll sideways. The state is made at the network edge (page.route). */

const LONG_MODEL = 'Codex CLI · GPT-6-Luna';
// A desktop-sized pane has room for the full model name beside the status.
const READABLE_FROM = 860;
const NO_MODEL = { model: { ready: false, reason: 'no-route' }, modelReady: false };
const STATES = {
  steady: {},
  running: { shows: /后台处理中|In background/, patch: (value) => { value.jobs = [...(value.jobs || []), { id: 'job-pdf', type: 'pdf-convert', status: 'running', title: 'Lecture 3.pdf', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }]; } },
  busy: { hold: ['review.start', 'review.resume', 'review.open', 'review.get'], click: '.today-go, [data-usage="home.start"]' },
  failed: { failAfterLoad: '读取失败' },
  reconnecting: { failAfterLoad: 'Failed to fetch' },
  // The long model label still fits on the wider panes.
  'long model': { patch: (value) => { value.model = { ready: true, reason: 'ok', label: LONG_MODEL }; value.modelReady = true; } },
  'no model': { shows: /还没配模型|No model yet/, patch: (value) => Object.assign(value, NO_MODEL) },
};
// Use a short and a long real-world folder name.
const FOLDERS = ['dsh-daily-flashcard', 'SWE5001 Software Engineering'];
const WIDTHS = [320, 360, 390, 420, 450, 480, 520, 600, 640, 700, 768, 860, 900, 1100, 1440];

let shared;
async function environment(t) {
  if (shared === undefined) {
    shared = (async () => {
      let browser;
      try { browser = await launchChromium(); } catch (error) { return { skip: `no Chromium to measure with: ${String(error.message).split('\n')[0]}` }; }
      scrubProcessEnv();
      const dist = await mkdtemp(join(tmpdir(), 'study-topbar-fit-dist-'));
      await buildPreview({ outdir: dist });
      const base = await mkdtemp(join(tmpdir(), 'study-topbar-fit-'));
      const servers = {};
      for (const name of FOLDERS) {
        const root = join(base, name);
        await seedLibrary(root, { sources: 2, decks: 2, cardsPerDeck: 6, runs: 0, attempts: 0, courses: 2, largeSources: 0 });
        servers[name] = await createPreviewServer({ libraryRoot: root, home: join(base, `home-${name.length}`), port: 0, model: createFakeModel({ latencyMs: 20 }), distDir: dist });
      }
      return { browser, servers, close: async () => {
        await browser.close();
        for (const server of Object.values(servers)) await server.close();
        await rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
        await rm(dist, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
      } };
    })();
  }
  const found = await shared;
  if (found.skip) { t.skip(found.skip); return null; }
  return found;
}
after(async () => { if (shared) await (await shared).close?.(); });

async function edge(page, state, spec) {
  let release;
  const held = new Promise((done) => { release = done; });
  await page.route('**/api/call', async (route) => {
    let request = {};
    try { request = JSON.parse(route.request().postData() || '{}'); } catch { /* not JSON */ }
    if (request.action === 'snapshot' && state.fail) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: state.fail }) });
    if (spec.hold?.includes(request.action)) await held;
    if (request.action === 'snapshot' && spec.patch) {
      const response = await route.fetch({ postData: JSON.stringify({ ...request, args: { ...request.args, since: undefined } }) });
      const body = await response.json();
      if (body?.ok && body.value) spec.patch(body.value);
      return route.fulfill({ response, contentType: 'application/json', body: JSON.stringify(body) });
    }
    return route.continue();
  });
  return release;
}

const measure = (page) => page.evaluate(() => {
  const box = (selector) => { const element = document.querySelector(selector); if (!element) return null; const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
  const parts = (selector) => {
    const node = document.querySelector(selector);
    return node && getComputedStyle(node).display !== 'none'
      ? { text: node.textContent, clipped: node.scrollWidth > node.clientWidth + 1 } : null;
  };
  const label = document.querySelector('.environment-status__label'), title = document.querySelector('.crumb[aria-current="page"]');
  return {
    bar: box('.topbar'), mailbox: box('.mailbox__toggle'), status: box('.environment-status'),
    text: label?.textContent || '', title: title?.innerText || '', titleWidth: title?.clientWidth || 0,
    titleClipped: title ? title.scrollWidth > title.clientWidth + 1 : true,
    labelClipped: label ? label.scrollWidth > label.clientWidth + 1 : false,
    labelEllipsis: label ? getComputedStyle(label).textOverflow === 'ellipsis' && label.scrollWidth > label.clientWidth : false,
    labelFolded: label ? getComputedStyle(label).display === 'none' : false,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    model: parts('.environment-status__model'),
    folder: parts('.environment-status__folder'),
    capsules: document.querySelectorAll('[data-tour="topbar-environment"]').length,
  };
});

for (const folder of FOLDERS) for (const lang of ['zh', 'en']) for (const [name, spec] of Object.entries(STATES)) {
  // The first folder only walks the states that hold the fewest and the most words beside the title; the long one walks them all.
  if (folder === FOLDERS[0] && !['steady', 'failed', 'long model'].includes(name)) continue;
  test(`the top bar fits from 320 to 1440 px (${folder} · ${lang} · ${name}): page title kept, label whole or folded, mailbox inside bar, no sideways scroll`, { timeout: 240000 }, async (t) => {
    const running = await environment(t);
    if (!running) return;
    const server = running.servers[folder];
    const { page, context, errors } = await openPage(running.browser, { server }, { lang, theme: 'dark', width: WIDTHS[0], height: 844 });
    const state = { fail: '' };
    const release = await edge(page, state, spec);
    try {
      await page.goto(server.url);
      await page.locator('aside, nav').first().waitFor({ timeout: 30000 });
      await page.locator('.environment-status__label').waitFor({ state: 'attached', timeout: 30000 });
      await frames(page, 6);
      if (spec.failAfterLoad) {
        state.fail = spec.failAfterLoad;
        const steady = await page.locator('.environment-status__label').textContent();
        await until(async () => (await page.locator('.environment-status__label').textContent()) !== steady, `${folder} ${lang} ${name}: the bar shows the failing read`, { timeoutMs: 90000 });
      }
      if (spec.click) {
        await page.locator(spec.click).first().click({ timeout: 15000 });
        await until(async () => /正在处理|Working/.test(await page.locator('.environment-status__label').textContent()), `${folder} ${lang} ${name}: the bar shows work`, { timeoutMs: 15000 });
      }
      if (spec.shows) await until(async () => spec.shows.test(await page.locator('.environment-status__label').textContent()), `${folder} ${lang} ${name}: the patched state is shown`, { timeoutMs: 30000 });

      for (const width of WIDTHS) {
        const tag = `${folder} ${lang} ${width}px ${name}`;
        await page.setViewportSize({ width, height: 844 });
        await frames(page, 4);
        const m = await measure(page);
        assert.ok(m.text.length > 0, `${tag}: a label`);
        const folded = width <= 340;
        assert.equal(m.labelFolded, folded, `${tag}: the environment state keeps its label outside phone width`);
        if (!folded) assert.ok(!m.labelClipped && !m.labelEllipsis, `${tag}: the status label fits`);
        assert.equal(m.capsules, 1, `${tag}: one clickable environment capsule`);
        assert.ok(m.titleWidth >= 40, `${tag}: the page title keeps its room (${m.titleWidth}px)`);
        if (width >= 390) assert.ok(!m.titleClipped, `${tag}: the page title is drawn whole`);
        assert.equal(!!m.folder, width > 960, `${tag}: the folder is a desktop detail`);
        if (name === 'long model' && width >= READABLE_FROM) {
          assert.ok(m.model && !m.model.clipped, `${tag}: the complete model name fits`);
          assert.equal(m.model.text, (lang === 'en' ? 'Model: ' : '模型：') + LONG_MODEL);
        }
        assert.ok(m.mailbox, `${tag}: the mailbox button is there`);
        assert.ok(m.mailbox.right <= m.bar.right + 0.5 && m.mailbox.left >= m.bar.left, `${tag}: the mailbox (${m.mailbox.left}–${m.mailbox.right}) stays inside the bar (${m.bar.left}–${m.bar.right})`);
        assert.ok(m.status.right <= m.mailbox.left + 0.5, `${tag}: the status ends before the mailbox`);
        assert.ok(m.overflow <= 0, `${tag}: no sideways scroll`);
      }
      if (name === 'long model' && folder === FOLDERS[0]) {
        for (const width of [420, 1440]) {
          await page.setViewportSize({ width, height: 844 });
          const capsule = page.locator('[data-tour="topbar-environment"]');
          await capsule.blur();
          await focusByKeyboard(capsule);
          const tip = page.locator('.environment-status-tip:popover-open');
          await tip.waitFor();
          assert.match(await tip.textContent(), /GPT-6-Luna/);
          assert.ok((await tip.textContent()).includes(folder), 'the full bound path is available from the keyboard');
          await page.keyboard.press('Escape');
          await tip.waitFor({ state: 'hidden' });
          assert.equal(await capsule.evaluate((element) => element === document.activeElement), true);
        }
        await page.keyboard.press('Enter');
        await page.locator('.settings-page [data-tour="settings-model"]').waitFor();

        await page.setViewportSize({ width: 420, height: 844 });
        await page.locator('[data-tour="nav-menu"]').waitFor();
        await (await revealNavRow(page, 'library')).click();
        const launch = page.locator('[data-tour="home-today"] [data-usage="home.start"]');
        await launch.waitFor();
        const detour = page.locator('[data-practice-return-chip]');
        assert.equal(await detour.count(), 0, 'there is no return chip at depth zero');
        await launch.click();
        const question = page.locator('[data-tour="review-question"]');
        await question.waitFor();
        const stem = question.locator('[data-question-heading], .flip-front .flash-prompt');
        const prompt = await stem.innerText();
        await (await revealNavRow(page, 'sources')).click();
        await detour.waitFor();
        assert.equal(await detour.getAttribute('data-stack-depth'), '1');
        assert.ok((await measure(page)).overflow <= 0, 'the detour control fits at 420px');
        await detour.press('Enter');
        await page.waitForFunction(() => document.activeElement?.closest('[data-tour="review-question"]'));
        assert.equal(await stem.innerText(), prompt, 'Return restores the question');
        await detour.waitFor({ state: 'detached' });
      }
      assert.deepEqual(errors.filter((message) => !/Failed to load resource|Failed to fetch/.test(message)), [], `${folder} ${lang} ${name}: no page errors`);
    } finally {
      release();
      await page.unrouteAll({ behavior: 'wait' });
      await context.close();
    }
  });
}
