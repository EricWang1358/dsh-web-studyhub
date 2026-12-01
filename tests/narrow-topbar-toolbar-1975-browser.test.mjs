/* global document, window, getComputedStyle */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { frames, openPage, settleAnimations } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { seedLibrary } from '../scripts/qa/perf-seed.mjs';
import { StudyService } from '../lib/service.js';
import { notify } from '../lib/inbox.js';

let browser = null;
let distDir = null;
let baseDir = null;
let server = null;
let skipReason = '';

before(async () => {
  try {
    browser = await launchChromium();
  } catch (error) {
    skipReason = `no Chromium to measure with: ${String(error.message).split('\n')[0]}`;
    return;
  }
  scrubProcessEnv();
  distDir = await mkdtemp(join(tmpdir(), 'study-narrow-1975-dist-'));
  await buildPreview({ outdir: distDir });

  baseDir = await mkdtemp(join(tmpdir(), 'study-narrow-1975-'));
  const libRoot = join(baseDir, 'library');
  await mkdir(libRoot, { recursive: true });
  await seedLibrary(libRoot, { sources: 8, decks: 2, cardsPerDeck: 6, runs: 0, attempts: 0, courses: 2, largeSources: 0 });
  const service = new StudyService(libRoot);
  await service.call('snapshot');
  await service.store.update((state) => {
    const deck = state.decks[0];
    if (deck) {
      deck.title = '示例 · Memento 与 Bridge 等 2 个';
      if (deck.cards[0]) {
        const c = deck.cards[0];
        c.topic = 'Memento 与 Bridge 设计模式对比';
        c.focus = true;
        // Seed a real failed attempt matching StudyHub's mastery/wrongbook schema so .wb-retrain actually renders.
        state.attempts.push({
          id: 'att-wrong-1',
          quiz_id: c.id,
          deckId: deck.id,
          topic: c.topic,
          grade: 1,
          timestamp: new Date().toISOString(),
          runId: 'run-seed-1',
          before: { stability: 0, difficulty: 5, reps: 0 },
          after: { stability: 1, difficulty: 6, reps: 1 },
        });
        notify(state, { kind: 'improve', deckId: deck.id, cardId: c.id, detail: '已优化干扰项并补充解析。' });
      }
      if (deck.cards[1]) {
        notify(state, { kind: 'followup', deckId: deck.id, cardId: deck.cards[1].id, detail: '已生成追问巩固说明。' });
      }
    }
  });
  service.dispose?.();
  server = await createPreviewServer({
    libraryRoot: libRoot,
    home: join(baseDir, 'home'),
    port: 0,
    model: createFakeModel({ latencyMs: 20 }),
    distDir,
  });
});

after(async () => {
  await browser?.close();
  await server?.close();
  if (baseDir) await rm(baseDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  if (distDir) await rm(distDir, { recursive: true, force: true });
});

async function measureTopbar(page) {
  return page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden') return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height };
    };
    const envEl = document.querySelector('.environment-status');
    return {
      bar: rect('.topbar'),
      crumbs: rect('.crumbs'),
      env: envEl ? { ...rect('.environment-status'), scrollWidth: envEl.scrollWidth, clientWidth: envEl.clientWidth } : null,
      dot: rect('.environment-status__dot'),
      arrow: rect('.environment-status__arrow'),
      mailbox: rect('.mailbox__toggle'),
      badge: rect('.mailbox__count'),
      hasReturnChip: Boolean(rect('.practice-return-anchor')),
      sideways: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

function assertTopbarClean(m, tag, { foldedWidth = false } = {}) {
  assert.ok(m.bar && m.crumbs && m.env && m.mailbox, `${tag}: topbar elements exist`);
  assert.ok(m.dot, `${tag}: status dot is rendered`);
  assert.ok(m.badge, `${tag}: unread mailbox badge is rendered`);
  assert.ok(m.env.scrollWidth <= m.env.clientWidth + 1, `${tag}: .environment-status content fits inside box (${m.env.scrollWidth} <= ${m.env.clientWidth})`);
  assert.ok(m.dot.left >= m.env.left - 0.5 && m.dot.right <= m.env.right + 0.5, `${tag}: status dot stays inside capsule`);
  if (foldedWidth || m.hasReturnChip) {
    assert.equal(m.arrow, null, `${tag}: status arrow folds cleanly when compact or return chip is shown`);
  } else {
    assert.ok(m.arrow, `${tag}: status arrow is rendered`);
    assert.ok(m.arrow.left >= m.env.left - 0.5 && m.arrow.right <= m.env.right + 0.5, `${tag}: status arrow stays inside capsule`);
  }
  assert.ok(m.env.left >= m.crumbs.right - 0.5, `${tag}: status capsule (${m.env.left}) does not overlap crumbs (${m.crumbs.right})`);
  assert.ok(m.env.right <= m.mailbox.left + 0.5, `${tag}: status capsule (${m.env.right}) does not overlap mailbox (${m.mailbox.left})`);
  assert.ok(m.mailbox.right <= m.bar.right + 0.5, `${tag}: mailbox stays inside topbar`);
  assert.ok(m.badge.top >= 2, `${tag}: mailbox unread badge top (${m.badge.top}) stays >= 2px from viewport top`);
  assert.ok(m.sideways <= 0, `${tag}: no sideways overflow (${m.sideways})`);
}

async function startDeckReview(page) {
  await page.locator('.deck-row .map-play').first().click({ timeout: 15000 });
  const dialogBtn = page.locator('dialog[open] .sh-btn--primary');
  try {
    await dialogBtn.waitFor({ state: 'visible', timeout: 3000 });
    await dialogBtn.click({ timeout: 10000 });
  } catch { /* direct start without dialog */ }
  await page.locator('.question-meta').waitFor({ timeout: 30000 });
}

test('#1975 topbar (home/study/sources), mailbox badge, reader toolbar, question-meta, wrongbook retrain, sources filter bar, and settings nav stay clean at 768×1024, 420×844, and 320×844', { timeout: 300000 }, async (t) => {
  if (skipReason) { t.skip(skipReason); return; }

  for (const theme of ['light', 'dark']) {
    // 1) Tablet 768×1024 across Home, Study, Sources + Reader
    {
      const { page, errors, context } = await openPage(browser, { server }, { lang: 'zh', theme, width: 768, height: 1024 });
      try {
        await page.goto(server.url);
        await page.locator('aside, nav').first().waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        assertTopbarClean(await measureTopbar(page), `768 ${theme} home`);

        await startDeckReview(page);
        await settleAnimations(page);
        await frames(page, 4);
        assertTopbarClean(await measureTopbar(page), `768 ${theme} study`);

        await (await revealNavRow(page, 'sources')).dispatchEvent('click');
        await page.locator('.sources-page').waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        assertTopbarClean(await measureTopbar(page), `768 ${theme} sources`);

        await page.locator('.source-doc .source-title').first().click();
        await page.locator('.reader-toolbar').waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        const readerHeights = await page.evaluate(() => {
          const btns = [...document.querySelectorAll('.reader-toolbar button')].filter((b) => b.getBoundingClientRect().height > 0);
          return btns.map((b) => Math.round(b.getBoundingClientRect().height));
        });
        assert.ok(readerHeights.length >= 3, `768 ${theme} reader: toolbar has visible buttons`);
        assert.ok(Math.max(...readerHeights) - Math.min(...readerHeights) <= 4,
          `768 ${theme} reader: toolbar button heights align (${JSON.stringify(readerHeights)})`);
        assert.deepEqual(errors, [], `768 ${theme}: no page errors`);
      } finally {
        await context.close();
      }
    }

    // 2) Mobile 420×844 across Home, Study (+ 320px check), Sources + Reader, WrongBook, Settings
    {
      const { page, errors, context } = await openPage(browser, { server }, { lang: 'zh', theme, width: 420, height: 844 });
      try {
        await page.goto(server.url);
        await page.locator('aside, nav').first().waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        assertTopbarClean(await measureTopbar(page), `420 ${theme} home`);

        await startDeckReview(page);
        await settleAnimations(page);
        await frames(page, 4);

        assertTopbarClean(await measureTopbar(page), `420 ${theme} study`);
        const meta420 = await page.locator('.question-meta').evaluate((el) => ({
          height: Math.round(el.getBoundingClientRect().height),
          leftWidth: Math.round(el.children[0].getBoundingClientRect().width),
        }));
        assert.ok(meta420.height <= 72, `420 ${theme} study: .question-meta stays at most 2 lines (${meta420.height}px)`);
        assert.ok(meta420.leftWidth >= 140, `420 ${theme} study: left meta column stays uncrushed (${meta420.leftWidth}px)`);

        // Verify 320px does not crush the left column of .question-meta
        if (theme === 'light') {
          await page.setViewportSize({ width: 320, height: 844 });
          await settleAnimations(page);
          await frames(page, 4);
          assertTopbarClean(await measureTopbar(page), '320 light study', { foldedWidth: true });
          const meta320 = await page.locator('.question-meta').evaluate((el) => ({
            height: Math.round(el.getBoundingClientRect().height),
            leftWidth: Math.round(el.children[0].getBoundingClientRect().width),
            sideways: document.documentElement.scrollWidth - window.innerWidth,
          }));
          assert.ok(meta320.leftWidth >= 100, `320 light study: left meta column stays readable (${meta320.leftWidth}px)`);
          assert.ok(meta320.sideways <= 0, `320 light study: no sideways overflow (${meta320.sideways})`);
          await page.setViewportSize({ width: 420, height: 844 });
          await frames(page, 3);
        }

        // Sources: verify collapsed [hidden] stays display: none, then open and verify select alignment
        await (await revealNavRow(page, 'sources')).dispatchEvent('click');
        await page.locator('.sources-page').waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        assertTopbarClean(await measureTopbar(page), `420 ${theme} sources`);

        const collapsedDisplay = await page.evaluate(() => {
          const el = document.querySelector('.sources-facets .material-category-bar__controls');
          return el ? { hasHidden: el.hasAttribute('hidden'), display: getComputedStyle(el).display } : null;
        });
        assert.ok(collapsedDisplay && collapsedDisplay.hasHidden, `420 ${theme} sources: filter controls start hidden`);
        assert.equal(collapsedDisplay.display, 'none', `420 ${theme} sources: [hidden] filter controls stay display: none`);

        const toggle = page.locator('.sources-tools-toggle');
        await toggle.waitFor({ state: 'visible', timeout: 15000 });
        await toggle.click();
        await page.locator('.sources-view-bar').waitFor({ timeout: 15000 });
        await settleAnimations(page);
        await frames(page, 4);
        const selectLefts = await page.evaluate(() =>
          [...document.querySelectorAll('.sources-facets .material-category-bar__select')].map((el) => Math.round(el.getBoundingClientRect().left)),
        );
        assert.ok(selectLefts.length >= 2, `420 ${theme} sources: both facet selects are visible`);
        assert.ok(Math.abs(selectLefts[0] - selectLefts[1]) <= 1,
          `420 ${theme} sources: facet selects share one left edge (${JSON.stringify(selectLefts)})`);
        await toggle.click();
        await frames(page, 2);

        // Reader toolbar button heights align at 420px
        await page.locator('.source-doc .source-title').first().click();
        await page.locator('.reader-toolbar').waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        const readerHeights = await page.evaluate(() => {
          const btns = [...document.querySelectorAll('.reader-toolbar button')].filter((b) => b.getBoundingClientRect().height > 0);
          return btns.map((b) => Math.round(b.getBoundingClientRect().height));
        });
        assert.ok(readerHeights.length >= 3, `420 ${theme} reader: toolbar has visible buttons`);
        assert.ok(Math.max(...readerHeights) - Math.min(...readerHeights) <= 4,
          `420 ${theme} reader: toolbar button heights align (${JSON.stringify(readerHeights)})`);
        await page.keyboard.press('Escape');
        await frames(page, 3);

        // WrongBook: .wb-retrain MUST render and drop its outer card border on narrow panes
        await (await revealNavRow(page, 'wrongbook')).dispatchEvent('click');
        await page.locator('.wb-retrain').waitFor({ state: 'visible', timeout: 30000 });
        await settleAnimations(page);
        const retrainBorder = await page.locator('.wb-retrain').evaluate((el) => parseFloat(getComputedStyle(el).borderTopWidth));
        assert.equal(retrainBorder, 0, `420 ${theme} wrongbook: .wb-retrain drops outer card border on narrow panes`);

        // Settings: horizontal nav keeps scroll-fade cue and no sideways overflow
        await (await revealNavRow(page, 'settings')).dispatchEvent('click');
        await page.locator('.settings-nav').waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);
        const navState = await page.evaluate(() => {
          const nav = document.querySelector('.settings-nav');
          return {
            fadeEnd: nav.getAttribute('data-fade-end'),
            mask: getComputedStyle(nav).maskImage || getComputedStyle(nav).webkitMaskImage || '',
            sideways: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
        assert.equal(navState.fadeEnd, 'true', `420 ${theme} settings: .settings-nav marks right fade edge`);
        assert.match(navState.mask, /linear-gradient/, `420 ${theme} settings: .settings-nav paints soft edge fade`);
        assert.ok(navState.sideways <= 0, `420 ${theme} settings: no sideways overflow`);
        assert.deepEqual(errors, [], `420 ${theme}: no page errors`);
      } finally {
        await context.close();
      }
    }
  }
});
