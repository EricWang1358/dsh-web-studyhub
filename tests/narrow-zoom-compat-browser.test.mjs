/* global document, window */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { seedLibrary } from '../scripts/qa/perf-seed.mjs';
import { frames, openPage, settleAnimations, startLateServer, until } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { StudyService } from '../lib/service.js';

/* Issue #2020: 320px narrow-viewport (WCAG 1.4.10 Reflow), 640x360 (200% zoom of 1280x720),
   and 1280x720 with 200% root font-size (WCAG 1.4.4) layout compatibility in zh and en for:
   - Home daily progress strip (.home-daily-progress, .daily-plan__board-link)
   - Inline deck pace metadata (.pace-meta--inline and its wrapper)
   - Reader practice popover (.reader-practice__panel and its primary action)
   Plus 1280x800 desktop single-row parity sanity check. */

const at = '2026-11-01T08:00:00.000Z';

async function seedCompatLibrary(root) {
  await mkdir(root, { recursive: true });
  await seedLibrary(root, {
    sources: 4,
    decks: 2,
    cardsPerDeck: 8,
    runs: 2,
    attempts: 12,
    courses: 1,
    largeSources: 0,
  });
  const service = new StudyService(root);
  await service.call('snapshot');
  await service.store.update((state) => {
    const course = state.decks[0]?.course || 'Course 01 / Chapter 1';
    for (let page = 1; page <= 3; page++) {
      state.sources.push({
        id: `compat-book-p${page}`,
        title: `Compat Book · p.${page}`,
        text: `Heading ${page}\n\nParagraph 1 of page ${page}: steady study pace and clear layout at narrow viewports.`,
        createdAt: at,
        courses: [course],
        document: {
          id: 'compat-book-hash',
          materialId: 'document-compat-book',
          page,
          totalPages: 3,
          format: 'pdf',
          origin: 'converted',
          converter: 'mineru',
          filename: 'compat-book.pdf',
          extractionVersion: 2,
          chapter: { index: 0, title: 'Chapter 1', level: 1 },
        },
      });
    }
    state.decks.push({
      id: 'compat-deck',
      title: 'Compat Practice Deck',
      course,
      folder: course,
      cards: [{
        id: 'compat-q1',
        kind: 'quiz',
        topic: 'Layout',
        objective: 'Check reader practice popover width',
        prompt: 'What helps narrow viewports reflow cleanly?',
        answer: 'Flexible wrapping and viewport-clamped panels.',
        options: [
          { id: 'a', text: 'Flexible wrapping and viewport-clamped panels.', correct: true, explanation: 'Yes.' },
          { id: 'b', text: 'Fixed wide pixel widths.', correct: false, explanation: 'No.' },
        ],
        explanation: 'Use container/viewport clamps.',
        misconception: 'None.',
        citations: [{ sourceId: 'compat-book-p1', quote: 'Paragraph 1 of page 1' }],
      }],
    });
  });
  await service.dispose();
}

let shared = null;
const cleanups = [];
after(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
});

const setup = () => (shared ??= (async () => {
  const browser = await launchChromium();
  cleanups.push(() => browser.close());
  const dist = await mkdtemp(join(tmpdir(), 'study-compat-dist-'));
  cleanups.push(() => rm(dist, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await buildPreview({ outdir: dist });
  const running = await startLateServer({ distDir: dist, seed: seedCompatLibrary });
  cleanups.push(() => running.close?.());
  return { browser, running };
})());

async function openReadyHome(browser, running, { lang, width, height, fontSize = '' }) {
  const { page, context, errors } = await openPage(browser, running, { lang, theme: 'dark', width, height });
  await context.addInitScript(() => {
    try { window.localStorage.setItem('study-autopilot', 'off'); } catch { /* blocked */ }
  });
  await page.goto(running.server.url);
  await page.locator('.home-daily-progress').waitFor({ timeout: 30000 });
  await page.locator('.map-deck').first().waitFor({ timeout: 30000 });
  await until(
    () => page.evaluate(() => !document.querySelector('.home-daily-progress__value .sh-spinner')),
    `${lang} ${width}x${height}: daily progress loaded`,
    { timeoutMs: 30000 },
  );
  if (fontSize) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = size;
    }, fontSize);
  }
  await settleAnimations(page);
  await frames(page, 4);
  return { page, context, errors };
}

test('Home daily progress & inline pace metadata fit at 320x640, 640x360 (200% zoom), and 1280x720 (200% font-size) in zh and en', { timeout: 240000 }, async (t) => {
  let browser, running;
  try { ({ browser, running } = await setup()); } catch (error) { skipMissingChromium(t, error); return; }

  const cases = [
    { label: '320x640', width: 320, height: 640, fontSize: '' },
    { label: '640x360-zoom200', width: 640, height: 360, fontSize: '' },
    { label: '1280x720-font200', width: 1280, height: 720, fontSize: '200%' },
  ];

  for (const lang of ['zh', 'en']) {
    const { page, context, errors } = await openReadyHome(browser, running, { lang, width: 320, height: 640 });
    try {
      for (const c of cases) {
        const tag = `${lang} ${c.label}`;
        await page.setViewportSize({ width: c.width, height: c.height });
        await page.evaluate((size) => { document.documentElement.style.fontSize = size; }, c.fontSize);
        await frames(page, 4);

        const metrics = await page.evaluate(() => {
          const rectOf = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
          };
          const overlap = (a, b) => !!(a && b && !(a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5));
          const progress = document.querySelector('.home-daily-progress');
          const strong = progress?.querySelector('strong');
          const value = progress?.querySelector('.home-daily-progress__value');
          const link = progress?.querySelector('.daily-plan__board-link');
          const paceNodes = [...document.querySelectorAll('.pace-meta--inline')].filter((el) => el.getClientRects().length > 0);
          return {
            innerWidth: window.innerWidth,
            docScrollWidth: document.documentElement.scrollWidth,
            progress: progress ? {
              scrollWidth: progress.scrollWidth,
              clientWidth: progress.clientWidth,
              rect: rectOf(progress),
            } : null,
            strongRect: rectOf(strong),
            valueRect: rectOf(value),
            linkRect: rectOf(link),
            linkText: link?.innerText?.trim() || '',
            overlapsStrong: overlap(rectOf(strong), rectOf(link)),
            overlapsValue: overlap(rectOf(value), rectOf(link)),
            paceCount: paceNodes.length,
            paces: paceNodes.map((node) => {
              const parent = node.parentElement;
              return {
                text: node.textContent?.trim() || '',
                scrollWidth: node.scrollWidth,
                clientWidth: node.clientWidth,
                rect: rectOf(node),
                parentTag: parent?.tagName?.toLowerCase() || '',
                parentClass: parent?.className || '',
                parentScrollWidth: parent?.scrollWidth || 0,
                parentClientWidth: parent?.clientWidth || 0,
                parentRect: rectOf(parent),
              };
            }),
          };
        });

        await t.test(`${tag} daily-progress`, () => {
          assert.ok(metrics.docScrollWidth <= metrics.innerWidth + 1, `${tag}: document scrollWidth ${metrics.docScrollWidth} <= innerWidth ${metrics.innerWidth} + 1`);
          assert.ok(metrics.progress, `${tag}: .home-daily-progress exists`);
          assert.ok(
            metrics.progress.scrollWidth <= metrics.progress.clientWidth + 1,
            `${tag}: .home-daily-progress scrollWidth (${metrics.progress.scrollWidth}) <= clientWidth (${metrics.progress.clientWidth}) + 1`,
          );
          assert.ok(metrics.linkRect && metrics.linkRect.width > 0, `${tag}: .daily-plan__board-link (${metrics.linkText}) is visible`);
          assert.ok(
            metrics.linkRect.left >= 0 && metrics.linkRect.right <= metrics.innerWidth + 1,
            `${tag}: .daily-plan__board-link (${metrics.linkText}) [${metrics.linkRect.left}..${metrics.linkRect.right}] within viewport [0..${metrics.innerWidth}]`,
          );
          assert.equal(metrics.overlapsStrong, false, `${tag}: .daily-plan__board-link does not overlap label`);
          assert.equal(metrics.overlapsValue, false, `${tag}: .daily-plan__board-link does not overlap value`);
        });

        await t.test(`${tag} pace-meta--inline`, () => {
          assert.ok(metrics.paceCount >= 1, `${tag}: at least one visible .pace-meta--inline`);
          for (const p of metrics.paces) {
            assert.ok(
              p.scrollWidth <= p.clientWidth + 1,
              `${tag}: .pace-meta--inline (${p.text}) scrollWidth (${p.scrollWidth}) <= clientWidth (${p.clientWidth}) + 1`,
            );
            assert.ok(
              p.rect.right <= metrics.innerWidth + 1,
              `${tag}: .pace-meta--inline right (${p.rect.right}) <= innerWidth (${metrics.innerWidth}) + 1`,
            );
            assert.ok(
              p.parentScrollWidth <= p.parentClientWidth + 1,
              `${tag}: wrapper <${p.parentTag}.${p.parentClass}> scrollWidth (${p.parentScrollWidth}) <= clientWidth (${p.parentClientWidth}) + 1`,
            );
            assert.ok(
              p.parentRect.right <= metrics.innerWidth + 1,
              `${tag}: wrapper right (${p.parentRect.right}) <= innerWidth (${metrics.innerWidth}) + 1`,
            );
          }
        });
      }
      assert.deepEqual(errors.filter((m) => !/Failed to load resource|Failed to fetch/.test(m)), [], `${lang}: no page errors`);
    } finally {
      await context.close();
    }
  }
});

test('Reader practice popover (.reader-practice__panel) fits within 320x640 and 640x360 viewports in zh and en', { timeout: 240000 }, async (t) => {
  let browser, running;
  try { ({ browser, running } = await setup()); } catch (error) { skipMissingChromium(t, error); return; }

  for (const lang of ['zh', 'en']) {
    for (const { width, height } of [{ width: 320, height: 640 }, { width: 640, height: 360 }]) {
      const tag = `${lang} ${width}x${height}`;
      const { page, context, errors } = await openPage(browser, running, { lang, theme: 'dark', width, height });
      await context.addInitScript(() => {
        try { window.localStorage.setItem('study-autopilot', 'off'); } catch { /* blocked */ }
      });
      try {
        await page.goto(running.server.url);
        await (await revealNavRow(page, 'sources')).dispatchEvent('click');
        const row = page.locator('.source-doc', { hasText: 'compat-book' }).first();
        await row.waitFor({ timeout: 30000 });
        await row.locator('.source-main').click();

        const viewer = page.locator('.study-document-viewer');
        await viewer.locator('.reader-section[data-study-page]').first().waitFor({ timeout: 30000 });
        await settleAnimations(page);
        await frames(page, 4);

        const trigger = viewer.locator('[data-usage="reader.practice"]');
        await trigger.waitFor({ timeout: 15000 });
        await trigger.click();

        const panel = viewer.locator('.reader-practice__panel');
        await panel.waitFor({ state: 'visible', timeout: 15000 });
        await panel.locator('.reader-practice__action').first().waitFor({ state: 'visible', timeout: 15000 });
        await frames(page, 4);

        const metrics = await page.evaluate(() => {
          const panelEl = document.querySelector('.reader-practice__panel');
          const actionEl = panelEl?.querySelector('.reader-practice__action');
          const pRect = panelEl?.getBoundingClientRect();
          const aRect = actionEl?.getBoundingClientRect();
          return {
            innerWidth: window.innerWidth,
            docScrollWidth: document.documentElement.scrollWidth,
            panel: panelEl ? {
              scrollWidth: panelEl.scrollWidth,
              clientWidth: panelEl.clientWidth,
              left: pRect.left,
              right: pRect.right,
              width: pRect.width,
            } : null,
            action: actionEl ? {
              left: aRect.left,
              right: aRect.right,
              width: aRect.width,
              height: aRect.height,
            } : null,
          };
        });

        assert.ok(metrics.docScrollWidth <= metrics.innerWidth + 1, `${tag}: document scrollWidth (${metrics.docScrollWidth}) <= innerWidth (${metrics.innerWidth}) + 1`);
        assert.ok(metrics.panel, `${tag}: .reader-practice__panel is rendered`);
        assert.ok(
          metrics.panel.left >= 0 && metrics.panel.right <= metrics.innerWidth + 1,
          `${tag}: .reader-practice__panel [${metrics.panel.left}..${metrics.panel.right}] inside viewport [0..${metrics.innerWidth}]`,
        );
        assert.ok(
          metrics.panel.scrollWidth <= metrics.panel.clientWidth + 1,
          `${tag}: .reader-practice__panel scrollWidth (${metrics.panel.scrollWidth}) <= clientWidth (${metrics.panel.clientWidth}) + 1`,
        );
        assert.ok(metrics.action && metrics.action.width > 0 && metrics.action.height > 0, `${tag}: primary .reader-practice__action is visible`);
        assert.ok(
          metrics.action.left >= 0 && metrics.action.right <= metrics.innerWidth + 1,
          `${tag}: .reader-practice__action [${metrics.action.left}..${metrics.action.right}] inside viewport [0..${metrics.innerWidth}]`,
        );
        assert.deepEqual(errors.filter((m) => !/Failed to load resource|Failed to fetch/.test(m)), [], `${tag}: no page errors`);
      } finally {
        await context.close();
      }
    }
  }
});

test('Desktop 1280x800 parity: .home-daily-progress stays a single-row bar in zh and en', { timeout: 120000 }, async (t) => {
  let browser, running;
  try { ({ browser, running } = await setup()); } catch (error) { skipMissingChromium(t, error); return; }

  for (const lang of ['zh', 'en']) {
    const tag = `${lang} 1280x800`;
    const { page, context, errors } = await openReadyHome(browser, running, { lang, width: 1280, height: 800 });
    try {
      const m = await page.evaluate(() => {
        const progress = document.querySelector('.home-daily-progress');
        const strong = progress?.querySelector('strong');
        const value = progress?.querySelector('.home-daily-progress__value');
        const link = progress?.querySelector('.daily-plan__board-link');
        const rectOf = (el) => {
          const r = el.getBoundingClientRect();
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height };
        };
        return {
          scrollWidth: progress.scrollWidth,
          clientWidth: progress.clientWidth,
          progressRect: rectOf(progress),
          strongRect: rectOf(strong),
          valueRect: rectOf(value),
          linkRect: rectOf(link),
        };
      });
      assert.ok(m.scrollWidth <= m.clientWidth + 1, `${tag}: no horizontal overflow`);
      assert.ok(
        Math.abs(m.strongRect.top - m.linkRect.top) < 12 && Math.abs(m.valueRect.top - m.linkRect.top) < 12,
        `${tag}: single row (tops: strong=${m.strongRect.top}, value=${m.valueRect.top}, link=${m.linkRect.top})`,
      );
      assert.ok(m.strongRect.right <= m.valueRect.left + 1 && m.valueRect.right <= m.linkRect.left + 1, `${tag}: left-to-right order preserved`);
      assert.deepEqual(errors.filter((e) => !/Failed to load resource|Failed to fetch/.test(e)), [], `${tag}: no page errors`);
    } finally {
      await context.close();
    }
  }
});
