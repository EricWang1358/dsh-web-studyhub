/* global document, window, localStorage */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { frames, settleAnimations } from '../scripts/qa/layout-late.mjs';
import { openQaPage } from '../scripts/qa/nav-reveal.mjs';
import { StudyService } from '../lib/service.js';
import { sampleAction } from '../lib/sample-library.js';
import { courseOutlineMaterial, materialsFingerprint } from '../lib/course-outline-book.js';
import { courseNotesMaterial } from '../lib/course-book.js';
import { buildOutlineIndex } from '../lib/course-outline-index.js';
import { groupSourcesByDocument } from '../lib/source-groups.js';

/* Issue #2036: 320x640 (WCAG 1.4.10), 640x360 (200% zoom), 1280x720 with 200% root font-size (WCAG 1.4.4),
   and 1280x800 desktop regression guard across zh and en for the 5 overflow/clipping defect areas:
   1. PageScope + Mock Exam (Case paper) & Exam Prep
   2. Course Outline companions bar & stale-outline rebuild action
   3. Live Class local transcription engine card / MinerU install action row
   4. Library hand-off link button
   5. Settings > Materials large-documents cards & Marker disclosure */

const VIEWPORTS = [
  { label: '320x640', width: 320, height: 640, rootFontPct: 100 },
  { label: '640x360', width: 640, height: 360, rootFontPct: 100 },
  { label: '1280x720@200%', width: 1280, height: 720, rootFontPct: 200 },
  { label: '1280x800', width: 1280, height: 800, rootFontPct: 100 },
];

const SLACK = 1;

async function seedLibrary(root) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  await sampleAction(
    { call: (action, input) => service.call(action, input), store: service.store, has: () => true },
    'sample.load',
    { language: 'zh' },
  );
  await service.store.update((state) => {
    const course = state.focus?.course || state.sources.find((s) => s.courses?.length)?.courses?.[0] || 'Sample';
    const courseSources = state.sources.filter((s) => Array.isArray(s.courses) && s.courses.includes(course));
    const docKey = groupSourcesByDocument(courseSources)[0]?.key || 'doc:sample';
    const firstSource = courseSources[0];
    const nodes = [
      {
        id: 'c1',
        title: 'Chapter 1 Core Foundations',
        children: [
          { id: 'p1', title: '1.1 Fundamental Concepts', anchors: [docKey] },
        ],
      },
    ];
    // Omit `from: 'inventory'` so `book.from === null` renders the legacy stale-outline rebuild action.
    const outline = {
      ...courseOutlineMaterial({
        title: `总纲 · ${course}`,
        course,
        orderBasis: { codes: ['numbering'] },
        fingerprint: materialsFingerprint(buildOutlineIndex(state, { course }).allDocuments),
        nodes,
        other: { anchors: [] },
        counts: { units: 1, leftover: 0, invalid: 0, repeated: 0 },
      }),
      createdAt: '2026-10-09T00:00:00.000Z',
    };
    state.sources.push(outline);
    const quote = (firstSource?.text || 'Core foundation concept.').slice(0, 40);
    const leaves = [
      {
        id: 'p1',
        title: '1.1 Fundamental Concepts',
        anchors: [docKey],
        body: {
          fingerprint: 'f'.repeat(16),
          points: ['Key foundation point [^1].'],
          explain: 'Detailed explanation of the fundamental concept for review.',
          cites: firstSource ? [{ n: 1, sourceId: firstSource.id, quote, start: 0, end: quote.length }] : [],
        },
      },
    ];
    state.sources.push({
      ...courseNotesMaterial({
        title: `复习全书 · ${course}`,
        course,
        outlineId: outline.id,
        language: 'zh',
        papers: [],
        counts: {},
        leaves,
      }),
      createdAt: '2026-10-09T01:00:00.000Z',
    });
  });
  await service.dispose();
}

async function openAppContext(browser, server, lang) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    locale: lang === 'en' ? 'en-US' : 'zh-CN',
    colorScheme: 'light',
  });
  await context.addInitScript((l) => {
    try {
      localStorage.setItem('study-ui-language', l);
      localStorage.setItem('study-theme', 'light');
      localStorage.setItem('study-autopilot', 'off');
    } catch { /* storage blocked */ }
  }, lang);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(server.url);
  await page.locator('.study-app').first().waitFor({ timeout: 60000 });
  await settleAnimations(page);
  await frames(page, 3);
  return { context, page, errors };
}

async function applyViewport(page, vp) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.evaluate((pct) => {
    document.documentElement.style.fontSize = pct === 100 ? '' : `${pct}%`;
  }, vp.rootFontPct);
  await settleAnimations(page);
  await frames(page, 3);
}

async function resetDesktopViewport(page) {
  await applyViewport(page, VIEWPORTS[3]);
}

async function measurePage(page, selectors) {
  return page.evaluate((sels) => {
    const vw = window.innerWidth;
    const isVisible = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
    };
    const box = (el) => {
      const r = el.getBoundingClientRect();
      return {
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        left: Math.round(r.left * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      };
    };
    const main = document.querySelector('main');
    const result = { vw, main: main ? box(main) : null, items: {} };
    for (const [key, sel] of Object.entries(sels)) {
      result.items[key] = [...document.querySelectorAll(sel)].filter(isVisible).map(box);
    }
    return result;
  }, selectors);
}

function assertNoOverflow(m, ctx, keys = [], { checkMain = true } = {}) {
  assert.ok(m.main, `${ctx}: <main> must exist`);
  if (checkMain) {
    assert.ok(
      m.main.scrollWidth <= m.main.clientWidth + SLACK,
      `${ctx}: <main> overflows horizontally (${m.main.scrollWidth}/${m.main.clientWidth})`,
    );
  }
  for (const key of keys) {
    const list = m.items[key] || [];
    assert.ok(list.length > 0, `${ctx}: expected at least one visible "${key}" element`);
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      assert.ok(
        el.scrollWidth <= el.clientWidth + SLACK,
        `${ctx}: ${key}[${i}] overflows internally (${el.scrollWidth}/${el.clientWidth})`,
      );
      assert.ok(
        el.right <= m.vw + SLACK,
        `${ctx}: ${key}[${i}] extends past viewport (right=${el.right}, vw=${m.vw})`,
      );
    }
  }
}

function assertInsideViewport(m, ctx, keys = [], { againstMain = false } = {}) {
  const limit = againstMain ? m.main.right : m.vw;
  const limitLabel = againstMain ? 'main.right' : 'vw';
  for (const key of keys) {
    const list = m.items[key] || [];
    assert.ok(list.length > 0, `${ctx}: expected at least one visible "${key}" element`);
    for (let i = 0; i < list.length; i++) {
      const el = list[i];
      assert.ok(
        el.right <= limit + SLACK,
        `${ctx}: ${key}[${i}] extends past ${limitLabel} (right=${el.right}, ${limitLabel}=${limit}, width=${el.width})`,
      );
    }
  }
}

test('Issue #2036: 320x640, 200% zoom, 200% root font-size and desktop layout across zh and en', { timeout: 300000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  scrubProcessEnv();
  const base = await mkdtemp(join(tmpdir(), 'study-compat-320-ext-'));
  const distDir = join(base, 'dist');
  const libraryRoot = join(base, 'library');
  await buildPreview({ outdir: distDir });
  await seedLibrary(libraryRoot);
  const server = await createPreviewServer({
    libraryRoot,
    home: join(base, 'home'),
    port: 0,
    model: createFakeModel({ latencyMs: 10 }),
    distDir,
  });

  try {
    // Sanity-check previewCall sees the seeded sample library.
    const snap = await previewCall(server, 'snapshot', { uiLanguage: 'zh' });
    assert.ok(snap.sources?.length > 0, 'seeded preview server has sources');

    for (const lang of ['zh', 'en']) {
      await t.test(`locale=${lang}`, async (st) => {
        const { context, page, errors } = await openAppContext(browser, server, lang);
        try {
          // 1. Library (HandOff)
          await st.test('Library HandOff stays within column and viewport', async () => {
            await page.locator('.study-app[data-usage-area="library"]').waitFor({ timeout: 30000 });
            const laterBtn = page.locator('[data-first-run="later"]').first();
            const deskMoreSummary = page.locator('details.desk-more > summary').first();
            const handoffBtn = page.locator('.sh-handoff__btn').first();
            await laterBtn.or(deskMoreSummary).or(handoffBtn).first().waitFor({ state: 'visible', timeout: 15000 });
            if (await laterBtn.isVisible()) {
              await laterBtn.click();
              await deskMoreSummary.or(handoffBtn).first().waitFor({ state: 'visible', timeout: 15000 });
            }
            const closedDeskMore = page.locator('details.desk-more:not([open]) > summary');
            if (await closedDeskMore.count()) await closedDeskMore.first().click();
            await handoffBtn.waitFor({ state: 'visible', timeout: 15000 });
            for (const vp of VIEWPORTS) {
              await applyViewport(page, vp);
              const m = await measurePage(page, {
                handoff: '.sh-handoff',
                handoffBtn: '.sh-handoff__btn',
              });
              const ctx = `${lang}/${vp.label}/library`;
              // Check .sh-handoff and .sh-handoff__btn directly (library also hosts #2020 pace-meta owned separately).
              assertNoOverflow(m, ctx, ['handoff'], { checkMain: false });
              assertInsideViewport(m, ctx, ['handoffBtn']);
            }
            await resetDesktopViewport(page);
          });

          // 2. Mock Exam (Case paper) & PageScope
          await st.test('Mock Exam (Case paper) PageScope, segment control and CTA do not overflow', async () => {
            await openQaPage(page, 'exam');
            const segItems = page.locator('.es-format__seg .es-format__seg-item');
            await segItems.nth(1).waitFor({ state: 'visible', timeout: 15000 });
            await segItems.nth(1).click();
            await page.locator('.es-case-header').waitFor({ state: 'visible', timeout: 15000 });
            await page.locator('.es-case-cta [type="button"]').first().waitFor({ state: 'visible', timeout: 15000 });
            for (const vp of VIEWPORTS) {
              await applyViewport(page, vp);
              const m = await measurePage(page, {
                caseHeader: '.es-case-header',
                scopeSelect: '.page-scope__select',
                seg: '.es-format__seg',
                caseCtaBtn: '.es-case-cta [type="button"]',
              });
              const ctx = `${lang}/${vp.label}/exam-case`;
              assertNoOverflow(m, ctx, ['caseHeader']);
              assertInsideViewport(m, ctx, ['scopeSelect', 'seg', 'caseCtaBtn']);
              if (vp.label === '1280x800') {
                const selectWidth = m.items.scopeSelect[0].width;
                assert.ok(
                  Math.abs(selectWidth - 320) <= 2,
                  `${ctx}: desktop .page-scope__select width must stay 320px (got ${selectWidth})`,
                );
              }
            }
            await resetDesktopViewport(page);
          });

          // 3. Exam Prep & PageScope
          await st.test('Exam Prep grid and PageScope do not overflow', async () => {
            await openQaPage(page, 'examprep');
            await page.locator('section.exam-prep').waitFor({ state: 'visible', timeout: 15000 });
            await page.locator('.page-scope__select').first().waitFor({ state: 'visible', timeout: 15000 });
            for (const vp of VIEWPORTS) {
              await applyViewport(page, vp);
              const m = await measurePage(page, {
                examPrep: 'section.exam-prep',
                scopeSelect: '.page-scope__select',
              });
              const ctx = `${lang}/${vp.label}/examprep`;
              assertNoOverflow(m, ctx, ['examPrep']);
              assertInsideViewport(m, ctx, ['scopeSelect']);
              if (vp.label === '1280x800') {
                const selectWidth = m.items.scopeSelect[0].width;
                assert.ok(
                  Math.abs(selectWidth - 320) <= 2,
                  `${ctx}: desktop .page-scope__select width must stay 320px (got ${selectWidth})`,
                );
              }
            }
            await resetDesktopViewport(page);
          });

          // 4. Course Outline (Companions Bar & Stale-Outline Action)
          await st.test('Course Outline companions bar and stale-outline button do not overflow', async () => {
            await openQaPage(page, 'outline');
            await page.locator('.outline-tree--book').waitFor({ state: 'visible', timeout: 15000 });
            await page.locator('.sh-comp-bar').waitFor({ state: 'visible', timeout: 15000 });
            await page.locator('.outline-book-line__stale [type="button"]').first().waitFor({ state: 'visible', timeout: 15000 });
            for (const vp of VIEWPORTS) {
              await applyViewport(page, vp);
              const m = await measurePage(page, {
                outlinePage: 'section.outline-page',
                compBar: '.sh-comp-bar',
                compBtn: '.sh-comp-bar__btns [type="button"]',
                staleBtn: '.outline-book-line__stale [type="button"]',
              });
              const ctx = `${lang}/${vp.label}/outline`;
              assertNoOverflow(m, ctx, ['outlinePage', 'compBar']);
              assertInsideViewport(m, ctx, ['compBtn', 'staleBtn']);
            }
            await resetDesktopViewport(page);
          });

          // 5. Live Class (LiveLocalCard / MinerU install row)
          await st.test('Live Class local engine install row wraps only on <=480px and never overflows', async () => {
            await openQaPage(page, 'live');
            await page.locator('.live-local-card .mineru-install__row [type="button"]').first().waitFor({ state: 'visible', timeout: 20000 });
            for (const vp of VIEWPORTS) {
              await applyViewport(page, vp);
              const m = await measurePage(page, {
                localCard: '.live-local-card',
                installBtn: '.live-local-card .mineru-install__row [type="button"]',
              });
              const ctx = `${lang}/${vp.label}/live`;
              assertNoOverflow(m, ctx, ['localCard']);
              assertInsideViewport(m, ctx, ['installBtn']);
              if (vp.label === '640x360' || vp.label === '1280x800') {
                const btnHeight = m.items.installBtn[0].height;
                assert.ok(
                  btnHeight <= 48,
                  `${ctx}: install button stays single-line at ${vp.label} (height=${btnHeight})`,
                );
              }
            }
            await resetDesktopViewport(page);
          });

          // 6. Settings > Materials (Large-Documents Cards & Marker Disclosure)
          await st.test('Settings > Materials large-document cards and Marker disclosure do not overflow', async () => {
            await openQaPage(page, 'settings');
            await page.locator('.settings-nav__item[data-category="materials"]').click();
            // The settings sections load independently. Open the disclosures around the measured content in nesting order.
            const disclosures = [
              'details:has(> .sh-disclosure__body > .extensions-settings__advanced)',
              'details.large-doc__advanced',
              'details.large-doc__config',
              'details:has(> .sh-disclosure__body > [data-tour="settings-marker"])',
            ];
            for (const selector of disclosures) {
              const details = page.locator(selector);
              const summary = details.locator(':scope > summary');
              await summary.waitFor({ timeout: 15000 });
              if (!(await details.evaluate((element) => element.open))) await summary.click();
            }
            await page.locator('.large-doc__tool').first().waitFor({ state: 'visible', timeout: 15000 });
            await page.locator('.large-doc__channels li').first().waitFor({ state: 'visible', timeout: 15000 });
            await page.locator('.marker-settings [type="button"]').first().waitFor({ state: 'visible', timeout: 15000 });
            for (const vp of VIEWPORTS) {
              await applyViewport(page, vp);
              const m = await measurePage(page, {
                toolCard: '.large-doc__tool',
                channelRow: '.large-doc__channels li',
                markerBtn: '.marker-settings [type="button"]',
              });
              const ctx = `${lang}/${vp.label}/settings-materials`;
              assertNoOverflow(m, ctx, ['toolCard', 'channelRow']);
              assertInsideViewport(m, ctx, ['markerBtn'], { againstMain: true });
              assertInsideViewport(m, ctx, ['markerBtn']);
            }
            await resetDesktopViewport(page);
          });

          assert.deepEqual(errors, [], `${lang}: no uncaught page errors`);
        } finally {
          await context.close();
        }
      });
    }
  } finally {
    await browser.close();
    await server.close();
    await rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
});
