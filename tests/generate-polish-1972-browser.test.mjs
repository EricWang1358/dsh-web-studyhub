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
import { StudyService } from '../lib/service.js';

const STAMP = '2026-10-01T08:00:00.000Z';
const bodyOf = (n) => `## 第 ${n} 节\n\n${'数据库索引加快查找，事务保证一致性，范式减少冗余。'.repeat(40)}`;

async function seedLibrary(root, count) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  if (count > 0) {
    await service.store.update((state) => {
      for (let i = 1; i <= count; i++) {
        state.sources.push({
          id: `n${i}`,
          title: `讲义第 ${i} 章.md`,
          text: bodyOf(i),
          createdAt: STAMP,
          courses: ['数据库'],
          chars: bodyOf(i).length,
        });
      }
      state.focus = { ...(state.focus || {}), course: '数据库', mode: 'class' };
    });
  }
  service.dispose?.();
}

let browser = null;
let distDir = null;
let populatedBase = null;
let populatedServer = null;
let emptyBase = null;
let emptyServer = null;
let skipReason = '';

before(async () => {
  try {
    browser = await launchChromium();
  } catch (error) {
    skipReason = `no Chromium to measure with: ${String(error.message).split('\n')[0]}`;
    return;
  }
  scrubProcessEnv();
  distDir = await mkdtemp(join(tmpdir(), 'study-gen-1972-dist-'));
  await buildPreview({ outdir: distDir });

  populatedBase = await mkdtemp(join(tmpdir(), 'study-gen-1972-pop-'));
  await seedLibrary(join(populatedBase, 'library'), 4);
  populatedServer = await createPreviewServer({
    libraryRoot: join(populatedBase, 'library'),
    home: join(populatedBase, 'home'),
    port: 0,
    model: createFakeModel({ latencyMs: 20 }),
    distDir,
  });

  emptyBase = await mkdtemp(join(tmpdir(), 'study-gen-1972-empty-'));
  await seedLibrary(join(emptyBase, 'library'), 0);
  emptyServer = await createPreviewServer({
    libraryRoot: join(emptyBase, 'library'),
    home: join(emptyBase, 'home'),
    port: 0,
    model: createFakeModel({ latencyMs: 20 }),
    distDir,
  });
});

after(async () => {
  await browser?.close();
  await populatedServer?.close();
  await emptyServer?.close();
  if (populatedBase) await rm(populatedBase, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  if (emptyBase) await rm(emptyBase, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  if (distDir) await rm(distDir, { recursive: true, force: true });
});

async function openGenerate(server, options) {
  const opened = await openPage(browser, { server }, options);
  await opened.page.goto(server.url);
  await opened.page.locator('aside, nav').first().waitFor({ timeout: 30000 });
  await (await revealNavRow(opened.page, 'generate')).dispatchEvent('click');
  await opened.page.locator('.generate-page').waitFor({ timeout: 30000 });
  await settleAnimations(opened.page);
  await frames(opened.page, 4);
  return opened;
}

test('#1972 populated Generate page: 1440×900 preset control clears bottom bar, hierarchy and focus-bar align, and JSON import hint/spacing hold in light & dark themes', { timeout: 300000 }, async (t) => {
  if (skipReason) { t.skip(skipReason); return; }

  for (const theme of ['light', 'dark']) {
    const { page, errors, context } = await openGenerate(populatedServer, { lang: 'zh', theme, width: 1440, height: 900 });
    try {
      await page.locator('.generate-page form').waitFor({ timeout: 30000 });
      await settleAnimations(page);
      await frames(page, 4);

      const firstScreen = await page.evaluate(() => {
        const seg = document.querySelector('[data-presets] .sh-seg')?.getBoundingClientRect();
        const bar = document.querySelector('[data-generate-bar]')?.getBoundingClientRect();
        return {
          segBottom: seg ? Math.round(seg.bottom) : null,
          barTop: bar ? Math.round(bar.top) : null,
          sideways: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      assert.ok(firstScreen.segBottom !== null && firstScreen.barTop !== null, `${theme}: preset control and sticky bar are measured`);
      assert.ok(firstScreen.segBottom <= firstScreen.barTop,
        `${theme}: 出题方式 segmented control (${firstScreen.segBottom}px) must sit cleanly above bottom bar (${firstScreen.barTop}px) at 1440×900`);
      assert.ok(firstScreen.sideways <= 0, `${theme}: no sideways overflow at 1440×900`);

      await page.locator('.generate-more > summary').click();
      await page.locator('.generate-custom > summary').click();
      await page.locator('#generate-focus').waitFor({ state: 'visible' });
      await settleAnimations(page);
      await frames(page, 4);

      const hierarchy = await page.evaluate(() => {
        const topGroups = [...document.querySelectorAll('.generate-more__body > .generate-group')];
        const customGroups = [...document.querySelectorAll('.generate-custom__body > .generate-group')];
        const topTitle = topGroups[1].querySelector('.generate-group__title');
        const customTitle = customGroups[0].querySelector('.generate-group__title');
        const deckInfoGroup = topGroups.find((g) => g.getAttribute('aria-label') === '题组信息');
        const focusInput = document.querySelector('#generate-focus').getBoundingClientRect();
        const focusBar = document.querySelector('.generate-focus-bar').getBoundingClientRect();
        return {
          topBorderAfterFirst: topGroups.slice(1).map((g) => parseFloat(getComputedStyle(g).borderTopWidth)),
          deckInfoBorder: parseFloat(getComputedStyle(deckInfoGroup).borderTopWidth),
          deckInfoLeft: Math.round(deckInfoGroup.getBoundingClientRect().left),
          topTitleLeft: Math.round(topTitle.getBoundingClientRect().left),
          customTitleLeft: Math.round(customTitle.getBoundingClientRect().left),
          topTitleWeight: Number(getComputedStyle(topTitle).fontWeight),
          customTitleWeight: Number(getComputedStyle(customTitle).fontWeight),
          topTitleColor: getComputedStyle(topTitle).color,
          customTitleColor: getComputedStyle(customTitle).color,
          focusInputLeft: Math.round(focusInput.left),
          focusBarLeft: Math.round(focusBar.left),
        };
      });

      assert.ok(hierarchy.topBorderAfterFirst.every((w) => w >= 0.5), `${theme}: every top-level group after the first has a hairline top divider (${JSON.stringify(hierarchy.topBorderAfterFirst)})`);
      assert.ok(hierarchy.deckInfoBorder >= 0.5, `${theme}: 题组信息 clearly separates from 定制 above it`);
      assert.equal(hierarchy.deckInfoLeft, hierarchy.topTitleLeft, `${theme}: 题组信息 returns flush-left with secondary groups`);
      assert.ok(hierarchy.customTitleLeft > hierarchy.topTitleLeft + 6, `${theme}: 定制 tertiary titles are visibly indented (${hierarchy.customTitleLeft} vs ${hierarchy.topTitleLeft})`);
      assert.ok(hierarchy.customTitleWeight < hierarchy.topTitleWeight, `${theme}: 定制 tertiary title weight (${hierarchy.customTitleWeight}) is lighter than secondary (${hierarchy.topTitleWeight})`);
      assert.notEqual(hierarchy.customTitleColor, hierarchy.topTitleColor, `${theme}: 定制 tertiary title color differs from secondary ink`);
      assert.ok(Math.abs(hierarchy.focusBarLeft - hierarchy.focusInputLeft) <= 1, `${theme}: .generate-focus-bar aligns with #generate-focus control column (${hierarchy.focusBarLeft} vs ${hierarchy.focusInputLeft})`);

      // JSON import tab
      await page.locator('[data-tour="generate-json"]').click();
      await page.locator('.json-prompt-fold').waitFor({ state: 'visible' });
      await settleAnimations(page);
      const jsonTab = await page.evaluate(() => {
        const hint = document.querySelector('.sh-drop__hint')?.textContent?.trim() || '';
        const submitBtn = document.querySelector('.generate-panel form button[type="submit"]').getBoundingClientRect();
        const fold = document.querySelector('.json-prompt-fold').getBoundingClientRect();
        return { hint, gap: Math.round(fold.top - submitBtn.bottom) };
      });
      assert.equal(jsonTab.hint, 'JSON 或内容为 JSON 的 TXT · 最大 2 MB', `${theme}: JSON hint shows exact 2 MB once`);
      assert.ok(jsonTab.gap >= 12, `${theme}: submit button and prompt fold have breathing room (${jsonTab.gap}px)`);
      assert.deepEqual(errors, [], `${theme}: no page errors`);
    } finally {
      await context.close();
    }
  }

  // Narrow viewport check (420×860): no overflow and focus-bar aligns cleanly in stacked mode
  const { page, errors, context } = await openGenerate(populatedServer, { lang: 'zh', theme: 'dark', width: 420, height: 860 });
  try {
    await page.locator('.generate-more > summary').click();
    await page.locator('.generate-custom > summary').click();
    await page.locator('#generate-focus').waitFor({ state: 'visible' });
    await settleAnimations(page);
    const narrow = await page.evaluate(() => {
      const focusInput = document.querySelector('#generate-focus').getBoundingClientRect();
      const focusBar = document.querySelector('.generate-focus-bar').getBoundingClientRect();
      return {
        sideways: document.documentElement.scrollWidth - window.innerWidth,
        focusInputLeft: Math.round(focusInput.left),
        focusBarLeft: Math.round(focusBar.left),
      };
    });
    assert.ok(narrow.sideways <= 0, `420px: no sideways overflow (${narrow.sideways})`);
    assert.ok(Math.abs(narrow.focusBarLeft - narrow.focusInputLeft) <= 1, `420px: focus-bar aligns with textarea (${narrow.focusBarLeft} vs ${narrow.focusInputLeft})`);
    assert.deepEqual(errors, [], '420px: no page errors');
  } finally {
    await context.close();
  }
});

test('#1972 empty Generate page: secondary JSON import action renders as bordered secondary button and navigates to JSON tab', { timeout: 180000 }, async (t) => {
  if (skipReason) { t.skip(skipReason); return; }

  const { page, errors, context } = await openGenerate(emptyServer, { lang: 'zh', theme: 'light', width: 1440, height: 900 });
  try {
    const secondary = page.locator('.sh-empty__actions .sh-btn--secondary');
    await secondary.waitFor({ state: 'visible', timeout: 15000 });
    assert.match(await secondary.innerText(), /已有题目？导入 JSON 题组/);
    const buttonStyle = await secondary.evaluate((el) => {
      const s = getComputedStyle(el);
      const primary = document.querySelector('.sh-empty__actions .sh-btn--primary');
      const ps = primary ? getComputedStyle(primary) : null;
      return {
        borderTopWidth: parseFloat(s.borderTopWidth),
        backgroundColor: s.backgroundColor,
        primaryBackground: ps?.backgroundColor || '',
      };
    });
    assert.ok(buttonStyle.borderTopWidth >= 1, `secondary CTA has a visible border (${buttonStyle.borderTopWidth}px)`);
    assert.notEqual(buttonStyle.backgroundColor, buttonStyle.primaryBackground, 'secondary CTA does not steal primary accent fill');
    await secondary.click();
    await page.locator('.json-prompt-fold').waitFor({ state: 'visible', timeout: 15000 });
    assert.deepEqual(errors, [], 'empty state: no page errors');
  } finally {
    await context.close();
  }
});
