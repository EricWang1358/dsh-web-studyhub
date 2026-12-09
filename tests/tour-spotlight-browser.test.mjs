/* global document, localStorage, requestAnimationFrame */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { frames, openPage, startLateServer } from '../scripts/qa/layout-late.mjs';
import { FULL_TOUR_ORDER } from '../ui/tour/steps.js';

test('the live tour spotlight follows moving and replaced content and disappears when it is clipped', { timeout: 180000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());
  const dist = await mkdtemp(join(tmpdir(), 'study-tour-spotlight-'));
  t.after(() => rm(dist, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await buildPreview({ outdir: dist });
  const running = await startLateServer({ distDir: dist });
  t.after(() => running.close());
  const { root } = await running.api('snapshot');

  for (const view of [{ width: 1440, lang: 'zh', theme: 'light', scale: 100 }, { width: 420, lang: 'en', theme: 'dark', scale: 125 }]) {
    await t.test(`${view.width}px · ${view.lang} · ${view.scale}%`, async (sub) => {
      const { page, context, errors } = await openPage(browser, running, { ...view, height: 900 });
      sub.after(() => context.close());
      await page.emulateMedia({ reducedMotion: view.width <= 420 ? 'reduce' : 'no-preference' });
      await page.addInitScript(({ key, saved, scale }) => {
        localStorage.setItem(key, JSON.stringify(saved));
        localStorage.setItem('study-interface', JSON.stringify({ scale }));
      }, { key: `study-tour:${root}`, saved: { stepId: 'settings-model', done: false, full: true, order: FULL_TOUR_ORDER }, scale: view.scale });
      await page.goto(running.server.url);
      const anchor = page.locator('[data-tour="settings-model"]');
      const menu = page.locator('[data-tour="nav-menu"]');
      const settings = page.locator('[data-tour="nav-settings"]');
      await menu.or(settings).filter({ visible: true }).first().waitFor();
      if (await menu.isVisible()) await menu.click();
      await settings.click();
      await page.locator('.settings-nav__item[data-category="profile"]').click();
      await page.locator('.onboarding-settings__actions button').first().click();
      await page.locator('.tour-spot').waitFor();
      // User input ends the initial auto-scroll correction before this controlled reflow.
      await page.keyboard.press('Shift');
      await frames(page, 3);

      const samples = await anchor.evaluate(async (element) => {
        const layer = document.querySelector('.tour-layer');
        const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const draw = () => {
          const target = element.getBoundingClientRect(), spot = layer.querySelector('.tour-spot')?.getBoundingClientRect();
          return { target: target.top, spot: spot?.top ?? null };
        };
        const original = element.style.cssText;
        element.style.setProperty('transition', 'none', 'important');
        try {
          const result = [draw()];
          for (const shift of [13, 26, 39, 26, 13, 0]) {
            element.style.translate = `0 ${shift}px`;
            await nextPaint();
            result.push(draw());
          }
          await nextPaint();
          result.push(draw());
          return result;
        } finally {
          element.style.cssText = original;
        }
      });
      assert.ok(samples[3].target - samples[0].target >= 35, `the target moved through the page: ${JSON.stringify(samples)}`);
      const padding = 6 * view.scale / 100;
      for (const { target, spot } of samples) {
        assert.ok(spot !== null && Math.abs(target - spot - padding) <= 1, JSON.stringify(samples));
      }
      assert.deepEqual(samples.at(-1), samples[0], 'the settled ring returns to the same rectangle');

      const visibility = await anchor.evaluate(async (element) => {
        const paint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const lit = () => !!document.querySelector('.tour-spot')?.getClientRects().length;
        const parent = element.parentElement;
        const replacement = element.cloneNode(true);
        replacement.style.setProperty('transition', 'none', 'important');
        replacement.style.translate = '0 18px';
        try {
          element.replaceWith(replacement);
          await paint();
          const targetTop = replacement.getBoundingClientRect().top;
          const spotTop = document.querySelector('.tour-spot')?.getBoundingClientRect().top ?? null;
          const original = parent.style.cssText;
          let clipped;
          try {
            parent.style.overflow = 'hidden';
            parent.style.maxHeight = '0px';
            await paint();
            clipped = lit();
          } finally {
            parent.style.cssText = original;
          }
          const marker = document.createComment('anchor temporarily absent');
          replacement.replaceWith(marker);
          await paint();
          const missing = lit();
          marker.replaceWith(replacement);
          await paint();
          return { targetTop, spotTop, clipped, missing, restored: lit() };
        } finally {
          replacement.replaceWith(element);
        }
      });
      assert.ok(visibility.spotTop !== null && Math.abs(visibility.targetTop - visibility.spotTop - padding) <= 1, JSON.stringify(visibility));
      assert.equal(visibility.clipped, false, 'no ring is drawn outside the clipping parent');
      assert.equal(visibility.missing, false, 'no ring remains after the current target goes away');
      assert.equal(visibility.restored, true, 'the ring resumes when the same step gets a target again');

      await page.keyboard.press('Escape');
      await page.locator('.tour-layer').waitFor({ state: 'detached' });
      assert.equal(await page.locator('.study-app[data-tour-docked]').count(), 0, 'closing releases the dock room');
      assert.deepEqual(errors, []);
    });
  }
});
