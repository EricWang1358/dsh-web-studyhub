/* global document, window, getComputedStyle -- page.evaluate callbacks run in the browser */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { StudyService } from '../lib/service.js';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { openPage, settleAnimations } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

const COURSE = 'Cloud Native Solution Design';
const QUOTE = 'A service owns its data so that its boundary is enforced by the contract and not by a shared schema.';

// Known cinnabar accent RGB values in dark/light themes (ui/tokens.css & ui/paper.css)
const CINNABAR_RGB = new Set([
  'rgb(201, 61, 34)',   // dark --accent (#c93d22)
  'rgb(236, 106, 74)',  // dark --accent-soft / --accent-text (#ec6a4a)
  'rgb(192, 58, 31)',   // light --accent (#c03a1f)
  'rgb(212, 79, 46)',   // light --accent-soft (#d44f2e)
  'rgb(173, 64, 37)',   // light --accent-text (#ad4025)
  'rgb(163, 49, 26)',   // paper --accent-text light mix
  'rgb(171, 52, 29)',   // paper --accent-text dark mix
]);

const card = (id, topic, prompt) => ({
  id,
  kind: 'flashcard',
  topic,
  objective: `Explain ${topic}`,
  prompt,
  answer: 'Because ownership keeps change local.',
  hint: 'Think bounded context.',
  explanation: 'Boundaries prevent tight coupling.',
  misconception: 'Sharing a schema is simpler.',
  citations: [{ sourceId: 's1', quote: QUOTE }],
});

async function seedMainScenario(api) {
  await api('source.add', {
    id: 's1',
    title: 'Week 1 · Services and boundaries',
    text: `${QUOTE} `.repeat(8),
    course: COURSE,
  });

  // 4 decks with 12 distinct topics so CourseRoute (done/current/started/upcoming)
  // and TopicGroupReminder (topics >= 12, ungrouped > 0) both appear on home.
  const decks = [
    {
      id: 'd1',
      title: '01 Services',
      cards: [
        card('c1', 'Topic01', 'Why own data?'),
        card('c2', 'Topic02', 'What is a contract?'),
      ],
    },
    {
      id: 'd2',
      title: '02 Boundaries',
      cards: [
        card('c3', 'Topic03', 'What is a bounded context?'),
        card('c4', 'Topic04', 'How to split modules?'),
        card('c5', 'Topic05', 'When to decouple?'),
      ],
    },
    {
      id: 'd3',
      title: '03 Resilience',
      cards: [
        card('c6', 'Topic06', 'Why add timeouts?'),
        card('c7', 'Topic07', 'What is a circuit breaker?'),
        card('c8', 'Topic08', 'How do retries back off?'),
      ],
    },
    {
      id: 'd4',
      title: '04 Observability',
      cards: [
        card('c9', 'Topic09', 'What is a trace span?'),
        card('c10', 'Topic10', 'Why structured logs?'),
        card('c11', 'Topic11', 'What is a golden signal?'),
        card('c12', 'Topic12', 'How to set SLOs?'),
      ],
    },
  ];

  for (const d of decks) {
    await api('draft.save', { deck: { id: d.id, title: d.title, course: COURSE, cards: d.cards } });
    await api('draft.publish', { id: d.id });
  }

  // d1: all 2 answered -> status "done"
  const r1 = await api('review.start', { deckId: 'd1', mode: 'flashcard' });
  let cur = r1;
  for (let i = 0; i < 2; i += 1) {
    await api('review.reveal', { runId: r1.id, cardId: cur.card.id });
    cur = await api('review.answer', { runId: r1.id, cardId: cur.card.id, grade: 5 });
    cur = await api('review.move', { runId: r1.id, direction: 1 });
  }
  await api('review.end', { runId: r1.id });

  // d3: 1 of 3 answered and ended -> status "started"
  const r3 = await api('review.start', { deckId: 'd3', mode: 'flashcard' });
  await api('review.reveal', { runId: r3.id, cardId: r3.card.id });
  await api('review.answer', { runId: r3.id, cardId: r3.card.id, grade: 4 });
  await api('review.end', { runId: r3.id });

  // d2: 1 of 3 answered and left open -> status "current", plus open run (resume)
  // so TodayCard shows .today-count, .today-pick-pages, .today-go-row, and .today-dismiss.
  const r2 = await api('review.start', { deckId: 'd2', mode: 'flashcard' });
  await api('review.reveal', { runId: r2.id, cardId: r2.card.id });
  await api('review.answer', { runId: r2.id, cardId: r2.card.id, grade: 4 });
  await api('review.move', { runId: r2.id, direction: 1 });
}

async function seedMethodCardScenario(api) {
  await api('source.add', {
    id: 's1',
    title: 'Week 1 · Services and boundaries',
    text: `${QUOTE} `.repeat(8),
    course: COURSE,
  });
  await api('draft.save', {
    deck: {
      id: 'd1',
      title: '01 Services',
      course: COURSE,
      cards: [
        card('c1', 'Topic01', 'Why own data?'),
        card('c2', 'Topic02', 'What is a contract?'),
      ],
    },
  });
  await api('draft.publish', { id: 'd1' });

  // Answer all cards well so daily work is ahead=true AND gate.ready=true
  const run = await api('review.start', { deckId: 'd1', mode: 'flashcard' });
  let cur = run;
  for (let i = 0; i < 2; i += 1) {
    await api('review.reveal', { runId: run.id, cardId: cur.card.id });
    cur = await api('review.answer', { runId: run.id, cardId: cur.card.id, grade: 5 });
    cur = await api('review.move', { runId: run.id, direction: 1 });
  }
  await api('review.end', { runId: run.id });

  await api('course.method.save', {
    course: COURSE,
    method: {
      version: 1,
      name: 'Two-stage mastery',
      stageIndex: 0,
      stages: [
        { name: 'Practice', activity: 'practice', alternatives: ['review'], level: 'loose' },
        { name: 'Review', activity: 'review' },
      ],
    },
  });
}

async function openHome(page) {
  await (await revealNavRow(page, 'library')).click();
  await page.locator('.desk').waitFor({ timeout: 30000 });
  await page.locator('.desk-play').waitFor({ timeout: 30000 });
  await settleAnimations(page);
}

function isCinnabar(rgb) {
  if (!rgb) return false;
  if (CINNABAR_RGB.has(rgb)) return true;
  const match = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!match) return false;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  // Strong warm red-orange saturation check (cinnabar has R >> G, B)
  return r > 140 && r - g > 60 && r - b > 80;
}

let browser;
let bundle;
after(async () => {
  await browser?.close();
  if (bundle) await rm(bundle, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test('Issue #1977: home desk, today card, course route, desk-play flat strip, and 1280x800 catalog visibility in light & dark themes', { timeout: 240000 }, async (t) => {
  try {
    browser = await launchChromium();
  } catch (error) {
    skipMissingChromium(t, error);
    return;
  }
  scrubProcessEnv();
  bundle = await mkdtemp(join(tmpdir(), 'study-1977-bundle-'));
  await buildPreview({ outdir: bundle });

  const base = await mkdtemp(join(tmpdir(), 'study-1977-'));
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const template = join(base, 'template');
  await mkdir(template);
  {
    const service = new StudyService(template);
    try {
      await service.call('snapshot');
      await seedMainScenario((action, args = {}) => service.call(action, args));
    } finally {
      await service.dispose();
    }
  }

  const cases = [
    ['light', 1440, 900],
    ['dark', 1440, 900],
    ['light', 1280, 800],
    ['dark', 1280, 800],
  ];

  for (const [theme, width, height] of cases) {
    const tag = `${theme} ${width}x${height}`;
    const dir = join(base, `${theme}-${width}`);
    const libraryRoot = join(dir, 'library');
    await cp(template, libraryRoot, { recursive: true });
    const server = await createPreviewServer({
      libraryRoot,
      home: join(dir, 'home'),
      port: 0,
      model: createFakeModel({ latencyMs: 20 }),
      distDir: bundle,
    });
    let context;
    try {
      const opened = await openPage(browser, { server }, { lang: 'zh', theme, width, height });
      context = opened.context;
      const { page, errors } = opened;
      await page.goto(server.url);
      await openHome(page);

      // Move pointer away so hover tilt on .today-stack doesn't affect measurements
      await page.mouse.move(0, 0);

      const metrics = await page.evaluate(() => {
        const cardEl = document.querySelector('.today-card');
        const countUnit = document.querySelector('.today-count span');
        const pickPagesBtn = document.querySelector('.today-pick-pages button');
        const dismissBtn = document.querySelector('.today-dismiss__button');
        const goRow = document.querySelector('.today-go-row');
        const graphBtn = document.querySelector('[data-tour="home-graph"]');
        const groupLink = document.querySelector('.group-reminder-actions [data-hand-off]');

        // Measure visible text left edge of .today-dismiss__button using Range
        let dismissTextLeft = null;
        if (dismissBtn) {
          const walker = document.createTreeWalker(dismissBtn, 4);
          const textNode = walker.nextNode();
          if (textNode) {
            const range = document.createRange();
            range.selectNodeContents(textNode);
            dismissTextLeft = range.getBoundingClientRect().left;
          }
        }

        const routeStops = ['is-done', 'is-current', 'is-started', 'is-upcoming'].map((cls) => {
          const stop = document.querySelector(`.course-route-stop.${cls}`);
          const fill = stop?.querySelector('i');
          return {
            cls,
            exists: Boolean(stop),
            stopBg: stop ? getComputedStyle(stop).backgroundColor : null,
            stopShadow: stop ? getComputedStyle(stop).boxShadow : null,
            fillBg: fill ? getComputedStyle(fill).backgroundColor : null,
          };
        });

        const deskPlay = document.querySelector('.desk-play');
        const origami = document.querySelector('.desk-play-origami');
        const catalogHeading = document.querySelector('[data-tour="home-catalog"]');
        const firstMapRow = document.querySelector('.map-tree .map-row');

        return {
          todayCardBgImage: cardEl ? getComputedStyle(cardEl).backgroundImage : null,
          todayCountSpanWeight: countUnit ? getComputedStyle(countUnit).fontWeight : null,
          pickPagesColor: pickPagesBtn ? getComputedStyle(pickPagesBtn).color : null,
          graphBtnColor: graphBtn ? getComputedStyle(graphBtn).color : null,
          groupLinkColor: groupLink ? getComputedStyle(groupLink).color : null,
          dismissTextLeft,
          goRowLeft: goRow ? goRow.getBoundingClientRect().left : null,
          routeStops,
          deskPlay: deskPlay ? {
            boxShadow: getComputedStyle(deskPlay).boxShadow,
            borderRadius: getComputedStyle(deskPlay).borderRadius,
            borderLeftWidth: getComputedStyle(deskPlay).borderLeftWidth,
            borderRightWidth: getComputedStyle(deskPlay).borderRightWidth,
            borderBottomWidth: getComputedStyle(deskPlay).borderBottomWidth,
            marginTop: getComputedStyle(deskPlay).marginTop,
          } : null,
          origami: origami ? {
            borderTopWidth: getComputedStyle(origami).borderTopWidth,
            borderLeftWidth: getComputedStyle(origami).borderLeftWidth,
            borderRadius: getComputedStyle(origami).borderRadius,
            backgroundColor: getComputedStyle(origami).backgroundColor,
          } : null,
          catalogHeadingTop: catalogHeading ? catalogHeading.getBoundingClientRect().top : null,
          catalogHeadingBottom: catalogHeading ? catalogHeading.getBoundingClientRect().bottom : null,
          firstMapRowTop: firstMapRow ? firstMapRow.getBoundingClientRect().top : null,
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
        };
      });

      assert.equal(metrics.overflowX <= 0, true, `${tag}: no horizontal overflow`);

      // 1. TodayCard ruling lines removed, count unit weight soft, dismiss aligned
      assert.equal(metrics.todayCardBgImage, 'none', `${tag}: .today-card has no background-image ruling lines`);
      assert.equal(metrics.todayCountSpanWeight, '400', `${tag}: .today-count span has regular font-weight 400`);
      assert.ok(metrics.dismissTextLeft !== null && metrics.goRowLeft !== null, `${tag}: dismiss button and go row exist`);
      assert.ok(
        Math.abs(metrics.dismissTextLeft - metrics.goRowLeft) <= 2,
        `${tag}: .today-dismiss__button text (${metrics.dismissTextLeft}) aligns with .today-go-row left (${metrics.goRowLeft})`,
      );

      // 2. Neutral ink secondary links (no cinnabar red)
      assert.ok(metrics.pickPagesColor, `${tag}: .today-pick-pages button exists`);
      assert.equal(isCinnabar(metrics.pickPagesColor), false, `${tag}: .today-pick-pages link is neutral ink, got ${metrics.pickPagesColor}`);
      assert.ok(metrics.graphBtnColor, `${tag}: [data-tour="home-graph"] exists`);
      assert.equal(isCinnabar(metrics.graphBtnColor), false, `${tag}: 图谱 link is neutral ink, got ${metrics.graphBtnColor}`);
      assert.ok(metrics.groupLinkColor, `${tag}: .group-reminder-actions [data-hand-off] exists`);
      assert.equal(isCinnabar(metrics.groupLinkColor), false, `${tag}: TopicGroupReminder link is neutral ink, got ${metrics.groupLinkColor}`);

      // 3. Course route stops: neutral warm-ink hierarchy without red-green clash
      const byCls = Object.fromEntries(metrics.routeStops.map((s) => [s.cls, s]));
      for (const cls of ['is-done', 'is-current', 'is-started', 'is-upcoming']) {
        assert.equal(byCls[cls].exists, true, `${tag}: .course-route-stop.${cls} exists`);
      }
      assert.equal(isCinnabar(byCls['is-current'].fillBg), false, `${tag}: is-current fill is not cinnabar (${byCls['is-current'].fillBg})`);
      assert.equal(isCinnabar(byCls['is-started'].fillBg), false, `${tag}: is-started fill is not cinnabar (${byCls['is-started'].fillBg})`);
      assert.equal(isCinnabar(byCls['is-current'].stopShadow), false, `${tag}: is-current shadow is not cinnabar (${byCls['is-current'].stopShadow})`);
      assert.notEqual(byCls['is-current'].fillBg, byCls['is-done'].fillBg, `${tag}: is-current differs from is-done`);
      assert.notEqual(byCls['is-started'].fillBg, byCls['is-done'].fillBg, `${tag}: is-started differs from is-done`);
      assert.notEqual(byCls['is-current'].fillBg, byCls['is-started'].fillBg, `${tag}: is-current differs from is-started`);
      assert.notEqual(byCls['is-started'].fillBg, byCls['is-upcoming'].stopBg, `${tag}: is-started differs from is-upcoming track`);

      // 4. Flat .desk-play without box-in-box or negative margin
      assert.ok(metrics.deskPlay, `${tag}: .desk-play exists`);
      assert.equal(metrics.deskPlay.boxShadow, 'none', `${tag}: .desk-play has no box-shadow`);
      assert.equal(metrics.deskPlay.borderRadius, '0px', `${tag}: .desk-play has no border-radius`);
      assert.equal(metrics.deskPlay.borderLeftWidth, '0px', `${tag}: .desk-play has no left border`);
      assert.equal(metrics.deskPlay.borderRightWidth, '0px', `${tag}: .desk-play has no right border`);
      assert.equal(metrics.deskPlay.borderBottomWidth, '0px', `${tag}: .desk-play has no bottom border`);
      assert.equal(metrics.deskPlay.marginTop, '0px', `${tag}: .desk-play has no negative margin-top`);

      assert.ok(metrics.origami, `${tag}: .desk-play-origami exists`);
      assert.equal(metrics.origami.borderTopWidth, '0px', `${tag}: .desk-play-origami has no border`);
      assert.equal(metrics.origami.borderLeftWidth, '0px', `${tag}: .desk-play-origami has no left border`);
      assert.equal(metrics.origami.borderRadius, '0px', `${tag}: .desk-play-origami has no border-radius`);
      assert.equal(metrics.origami.backgroundColor, 'rgba(0, 0, 0, 0)', `${tag}: .desk-play-origami has transparent background`);

      // 5. Above-the-fold catalog visibility at 1280x800 (and 1440x900)
      assert.ok(metrics.catalogHeadingBottom !== null && metrics.catalogHeadingBottom < height, `${tag}: Learning Catalog heading is above the fold (${metrics.catalogHeadingBottom} < ${height})`);
      assert.ok(metrics.firstMapRowTop !== null && metrics.firstMapRowTop < height, `${tag}: first catalog row is above the fold (${metrics.firstMapRowTop} < ${height})`);

      // 6. DeskPlayStrip draw/reveal/collapse/expand functionality remains intact
      if (width === 1280) {
        await page.locator('.desk-play').getByRole('button', { name: '抽一签' }).click();
        await page.locator('.desk-play-slip').waitFor({ timeout: 10000 });
        await page.locator('.desk-play-slip').getByRole('button', { name: '翻看答案' }).click();
        await page.locator('.desk-play-slip__answer').waitFor({ timeout: 10000 });
        await page.locator('.desk-play').getByRole('button', { name: '收起案头小笺' }).click();
        await page.locator('.desk-play-collapsed').waitFor({ timeout: 10000 });
        await page.locator('.desk-play-collapsed').getByRole('button', { name: '展开案头小笺' }).click();
        await page.locator('.desk-play').waitFor({ timeout: 10000 });
      }

      assert.deepEqual(
        errors.filter((err) => !/favicon|Failed to load resource/.test(err)),
        [],
        `${tag}: zero page/console errors`,
      );
    } finally {
      await context?.close();
      await server.close();
    }
  }

  // Secondary links inside TodayCard (.today-stage-advance & .today-method-alt) in both themes
  const methodTemplate = join(base, 'method-template');
  await mkdir(methodTemplate);
  {
    const service = new StudyService(methodTemplate);
    try {
      await service.call('snapshot');
      await seedMethodCardScenario((action, args = {}) => service.call(action, args));
    } finally {
      await service.dispose();
    }
  }

  for (const theme of ['light', 'dark']) {
    const dir = join(base, `method-${theme}`);
    const libraryRoot = join(dir, 'library');
    await cp(methodTemplate, libraryRoot, { recursive: true });
    const server = await createPreviewServer({
      libraryRoot,
      home: join(dir, 'home'),
      port: 0,
      model: createFakeModel({ latencyMs: 20 }),
      distDir: bundle,
    });
    let context;
    try {
      const opened = await openPage(browser, { server }, { lang: 'zh', theme, width: 1440, height: 900 });
      context = opened.context;
      const { page, errors } = opened;
      await page.goto(server.url);
      await openHome(page);

      // Dismiss the 'done' guidance card so the underlying daily plan renders .today-stage-advance & .today-method-alt
      const dismissBtn = page.locator('.today-dismiss__button');
      if (await dismissBtn.count()) {
        await dismissBtn.click();
        await page.locator('.today-stage-advance button').waitFor({ timeout: 10000 });
      }

      const colors = await page.evaluate(() => {
        const stageBtn = document.querySelector('.today-stage-advance button');
        const altBtn = document.querySelector('.today-method-alt button');
        return {
          stageColor: stageBtn ? getComputedStyle(stageBtn).color : null,
          altColor: altBtn ? getComputedStyle(altBtn).color : null,
        };
      });
      assert.ok(colors.stageColor, `${theme}: .today-stage-advance button exists`);
      assert.equal(isCinnabar(colors.stageColor), false, `${theme}: .today-stage-advance link is neutral ink (${colors.stageColor})`);
      assert.ok(colors.altColor, `${theme}: .today-method-alt button exists`);
      assert.equal(isCinnabar(colors.altColor), false, `${theme}: .today-method-alt link is neutral ink (${colors.altColor})`);
      assert.deepEqual(
        errors.filter((err) => !/favicon|Failed to load resource/.test(err)),
        [],
        `${theme} method card: zero page/console errors`,
      );
    } finally {
      await context?.close();
      await server.close();
    }
  }
});
