/* global document, getComputedStyle, localStorage, NodeFilter -- page.evaluate callbacks run in the browser */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { StudyService } from '../lib/service.js';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { openPage, startLateServer, until } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { chooseMore } from './helpers/reader-more.mjs';

const QUOTE_NEW = 'A service owns its data so that its boundary is enforced by the contract.';
const QUOTE_FAMILIAR = 'Eventual consistency trades immediate visibility for availability under partitions.';
const QUOTE_MASTERED = 'Bounded contexts keep domain models coherent across independent teams.';
const QUOTE_EXPLAIN = 'bounded context';
const QUOTE_WRONG = 'Idempotent consumers tolerate duplicate deliveries without corrupting state.';

const PAGE_1_TEXT = [
  'Chapter 1 · Ownership',
  `${QUOTE_NEW} Clear ownership keeps schema migrations local to one team.`,
  `${QUOTE_FAMILIAR} Teams coordinate via versioned events.`,
  `${QUOTE_MASTERED} A ${QUOTE_EXPLAIN} fixes vocabulary inside one subsystem.`,
].join('\n\n');

const PAGE_2_TEXT = [
  'Chapter 2 · Resilience',
  `${QUOTE_WRONG} Retries require deduplication keys and monotonic state transitions.`,
].join('\n\n');

const AT = '2026-12-01T08:00:00.000Z';
const DOC_HASH = 'c0ffee01'.repeat(8);

async function seed(root) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');

  const pageSource = (page, text, chapterIndex, chapterTitle) => ({
    id: `contrast-p${page}`,
    title: `Distributed Boundaries · p.${page}`,
    text,
    createdAt: AT,
    courses: ['Distributed Systems'],
    document: {
      id: DOC_HASH,
      page,
      totalPages: 2,
      format: 'pdf',
      origin: 'converted',
      converter: 'mineru',
      filename: 'distributed-boundaries.pdf',
      extractionVersion: 2,
      chapter: { index: chapterIndex, title: chapterTitle, level: 1 },
    },
  });

  await service.store.update((state) => {
    state.sources.push(
      pageSource(1, PAGE_1_TEXT, 0, 'Chapter 1 · Ownership'),
      pageSource(2, PAGE_2_TEXT, 1, 'Chapter 2 · Resilience'),
    );
  });

  const doc = await service.call('materials.document.get', { sourceId: 'contrast-p1' });
  const docId = doc.documentId || doc.id;
  const chapters = [
    { id: 'chapter-0', title: 'Chapter 1 · Ownership', startPage: 1, endPage: 1 },
    { id: 'chapter-1', title: 'Chapter 2 · Resilience', startPage: 2, endPage: 2 },
  ];
  await service.call('materials.reading.save', {
    sourceId: 'contrast-p1',
    revision: doc.revision,
    chapters,
    read: [chapters[0]],
  });

  const explainStart = PAGE_1_TEXT.indexOf(QUOTE_EXPLAIN);
  await service.call('materials.annotation.save', {
    sourceId: 'contrast-p1',
    revision: doc.revision,
    selection: {
      documentId: docId,
      revision: doc.revision,
      sourceId: 'contrast-p1',
      start: explainStart,
      end: explainStart + QUOTE_EXPLAIN.length,
      quote: QUOTE_EXPLAIN,
      page: 1,
    },
    nodes: [
      {
        id: 'exp-1',
        parentId: null,
        kind: 'explain',
        term: QUOTE_EXPLAIN,
        question: QUOTE_EXPLAIN,
        answer: 'A domain boundary where every model term keeps one unambiguous meaning.',
        language: 'English',
      },
    ],
  });

  const makeCard = (id, topic, prompt, sourceId, text, quote, page, answer) => {
    const start = text.indexOf(quote);
    const selection = {
      documentId: docId,
      revision: doc.revision,
      sourceId,
      start,
      end: start + quote.length,
      quote,
      page,
    };
    return {
      id,
      kind: 'flashcard',
      topic,
      objective: `Explain ${topic}`,
      prompt,
      answer,
      hint: 'Think boundary.',
      explanation: 'Explicit contracts isolate change.',
      misconception: 'Shared tables are always simpler.',
      citations: [{ sourceId, quote, selection }],
    };
  };

  await service.call('draft.save', {
    deck: {
      id: 'd1',
      title: '01 Boundaries',
      course: 'Distributed Systems',
      cards: [
        makeCard(
          'c-fam',
          'Consistency',
          'What does eventual consistency trade off?',
          'contrast-p1',
          PAGE_1_TEXT,
          QUOTE_FAMILIAR,
          1,
          'See [service contract](https://example.com/contract) for how replicas converge.',
        ),
        makeCard(
          'c-mast',
          'Bounded Context',
          'Why keep a bounded context?',
          'contrast-p1',
          PAGE_1_TEXT,
          QUOTE_MASTERED,
          1,
          'It isolates vocabulary and domain invariants.',
        ),
        makeCard(
          'c-wrong',
          'Idempotency',
          'Why do consumers need idempotency?',
          'contrast-p2',
          PAGE_2_TEXT,
          QUOTE_WRONG,
          2,
          'So duplicate deliveries do not corrupt state.',
        ),
        makeCard(
          'c-new',
          'Ownership',
          'Why should a service own its data?',
          'contrast-p1',
          PAGE_1_TEXT,
          QUOTE_NEW,
          1,
          'Ownership keeps schema migrations local.',
        ),
      ],
    },
  });
  await service.call('draft.publish', { id: 'd1' });

  await service.call('draft.save', {
    deck: {
      id: 'draft-1',
      title: 'Week 2 Draft · Retries',
      course: 'Distributed Systems',
      cards: [
        makeCard(
          'dc-1',
          'Retries',
          'When should a retry back off?',
          'contrast-p2',
          PAGE_2_TEXT,
          QUOTE_WRONG,
          2,
          'Use exponential backoff with jitter.',
        ),
      ],
    },
  });

  const run = await service.call('review.start', {
    mode: 'path',
    scope: [
      { deckId: 'd1', cardId: 'c-fam' },
      { deckId: 'd1', cardId: 'c-mast' },
      { deckId: 'd1', cardId: 'c-wrong' },
    ],
    ordered: true,
    fresh: true,
  });
  let cur = run;
  for (let i = 0; i < 3; i += 1) {
    const id = cur.card.id;
    const grade = id === 'c-wrong' ? 1 : id === 'c-mast' ? 5 : 4;
    await service.call('review.reveal', { runId: run.id, cardId: id });
    cur = await service.call('review.answer', { runId: run.id, cardId: id, grade });
    if (i < 2) cur = await service.call('review.move', { runId: run.id, direction: 1 });
  }
  await service.call('review.end', { runId: run.id });

  const template = {
    id: 'tpl-contrast',
    title: '历史短讲流程',
    description: '短讲与复述补讲',
    steps: [{ id: 'step-lesson', kind: 'lesson', title: '短讲概念', instructions: '阅读核心直觉' }],
  };
  await service.store.update((state) => {
    const deck = state.decks.find((d) => d.id === 'd1');
    const fam = deck?.cards.find((c) => c.id === 'c-fam');
    const mast = deck?.cards.find((c) => c.id === 'c-mast');
    const wrong = deck?.cards.find((c) => c.id === 'c-wrong');
    const fresh = deck?.cards.find((c) => c.id === 'c-new');
    assert.ok(fam?.review && mast?.review, 'seeded familiar and mastered cards must have review state');
    assert.equal(wrong?.review?.last_grade, 1, 'seeded wrong card must have failing grade 1');
    assert.equal(fresh?.review?.repetitions ?? 0, 0, 'seeded new card must remain unreviewed');
    assert.equal(fresh?.review?.last_grade, undefined, 'seeded new card must have no grade');
    fam.review.repetitions = 2;
    fam.review.interval_days = 10;
    fam.review.last_grade = 4;
    mast.review.repetitions = 4;
    mast.review.spaced_reps = 4;
    mast.review.interval_days = 30;
    mast.review.last_grade = 5;
    state.workflowTemplates = [...(state.workflowTemplates || []), template];
    state.workflowSessions = [
      ...(state.workflowSessions || []),
      {
        id: 'ws-contrast-1',
        templateId: template.id,
        template,
        topic: '边界隔离',
        course: 'Distributed Systems',
        status: 'completed',
        currentStepId: 'step-lesson',
        createdAt: AT,
        updatedAt: AT,
        scope: [{ deckId: 'd1' }],
        records: {
          'step-lesson': {
            outcome: 'done',
            content: '## 边界隔离\n\n每个服务独立拥有其数据模式。',
            help: [{ id: 'h1', kind: 'remedy', request: '边界隔离', content: '补讲：通过契约而不是共享表协同。' }],
            updatedAt: AT,
          },
        },
        history: [{ requestId: 'ev-1', stepId: 'step-lesson', outcome: 'done', at: AT }],
      },
    ];
  });
  await service.dispose();
}

/** Measure rendered WCAG contrast ratio of an element's computed foreground color against its composited opaque background. */
async function measureContrast(locator) {
  return locator.evaluate((element) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const sample = (cssColor) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = cssColor;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const chain = [];
    for (let node = element; node && node.nodeType === 1; node = node.parentElement) {
      const raw = getComputedStyle(node).backgroundColor;
      const rgba = sample(raw);
      if (rgba[3] > 0) chain.push(raw);
      if (rgba[3] >= 0.999) break;
    }
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 1, 1);
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      ctx.fillStyle = chain[i];
      ctx.fillRect(0, 0, 1, 1);
    }
    const bgData = ctx.getImageData(0, 0, 1, 1).data;
    const resolvedBg = [bgData[0], bgData[1], bgData[2]];
    const fgCss = getComputedStyle(element).color;
    ctx.fillStyle = fgCss;
    ctx.fillRect(0, 0, 1, 1);
    const fgData = ctx.getImageData(0, 0, 1, 1).data;
    const resolvedFg = [fgData[0], fgData[1], fgData[2]];
    const channel = (c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const lum = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    const [hi, lo] = [lum(resolvedFg), lum(resolvedBg)].sort((a, b) => b - a);
    return {
      ratio: Number(((hi + 0.05) / (lo + 0.05)).toFixed(2)),
      fg: `rgb(${resolvedFg.join(', ')})`,
      fgCss,
      bg: `rgb(${resolvedBg.join(', ')})`,
    };
  });
}

async function phraseCenter(page, phrase) {
  return page.evaluate((needle) => {
    const body = document.querySelector('.study-document-body');
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const idx = node.data.indexOf(needle);
      if (idx < 0 || node.parentElement.closest('[data-study-marker]')) continue;
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, idx + needle.length);
      range.startContainer.parentElement.scrollIntoView({ block: 'center' });
      const rect = [...range.getClientRects()].at(-1);
      return { x: rect.left + Math.min(rect.width / 2, 20), y: rect.top + rect.height / 2 };
    }
    return null;
  }, phrase);
}

async function openThemedPage(browser, running, { theme, accent, width = 1280, height = 900 }) {
  const baseScheme = theme === 'light' || theme === 'paper' ? 'light' : 'dark';
  const opened = await openPage(browser, running, { lang: 'zh', theme: baseScheme, width, height });
  await opened.context.addInitScript(
    ([t, a]) => {
      localStorage.setItem('study-theme', t);
      localStorage.setItem('study-interface', JSON.stringify({ accent: a }));
    },
    [theme, accent],
  );
  return opened;
}

const WAIT_MS = Math.max(Number(process.env.STUDY_QA_ACTION_TIMEOUT_MS) || 30000, 30000);

test('Web UI foreground text reaches WCAG AA (>= 4.5:1) across dark, light, paper, and accent themes', { timeout: 300000 }, async (t) => {
  let browser;
  try {
    browser = await launchChromium();
  } catch (error) {
    skipMissingChromium(t, error);
    return;
  }
  t.after(() => browser.close());

  let dist = process.env.STUDY_TEST_PREVIEW_DIR || '';
  if (!dist) {
    dist = await mkdtemp(join(tmpdir(), 'study-contrast-dist-'));
    t.after(() => rm(dist, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    await buildPreview({ outdir: dist });
  }

  const running = await startLateServer({ distDir: dist, seed });
  t.after(() => running.close?.());

  const assertAA = (label, m) => {
    assert.ok(m.ratio >= 4.5, `${label}: expected contrast >= 4.5:1, got ${m.ratio}:1 (fg=${m.fgCss} -> ${m.fg}, bg=${m.bg})`);
  };

  for (const combo of [
    { theme: 'dark', accent: 'cinnabar' },
    { theme: 'dark', accent: 'plum' },
    { theme: 'light', accent: 'cinnabar' },
    { theme: 'paper', accent: 'jade' },
  ]) {
    const tag = `${combo.theme}/${combo.accent}`;
    const { context, page, errors } = await openThemedPage(browser, running, combo);
    try {
      await page.goto(running.server.url);
      await page.locator('.study-app').waitFor({ state: 'visible' });

      // 1a. Home: draft row-end label (.draft-open > .row-end)
      const draftOpen = page.locator('.draft-open > .row-end').first();
      const draftFold = page.locator('summary', { hasText: '待发布' }).first();
      await draftOpen.or(draftFold).first().waitFor({ state: 'visible' });
      if (!(await draftOpen.isVisible().catch(() => false))) {
        await draftFold.click();
      }
      await draftOpen.waitFor({ state: 'visible' });
      assertAA(`${tag} .draft-open > .row-end`, await measureContrast(draftOpen));

      // 1b. Narrow-pane .map-play hover color on Home catalog (catalog.css)
      if (combo.theme === 'dark' && combo.accent === 'plum') {
        await page.setViewportSize({ width: 520, height: 900 });
        const mapPlay = page.locator('.deck-row .map-play:not(.is-run)').first();
        await mapPlay.waitFor({ state: 'visible' });
        await mapPlay.hover();
        assertAA(`${tag} narrow .map-play:not(.is-run):hover`, await measureContrast(mapPlay));
        await page.setViewportSize({ width: 1280, height: 900 });
      }

      // 2. Open Reader on the seeded 2-chapter document
      await (await revealNavRow(page, 'sources', { timeout: WAIT_MS })).dispatchEvent('click');
      const sourceRow = page.locator('.source-doc', { hasText: 'distributed-boundaries' }).first();
      await sourceRow.waitFor({ state: 'visible' });
      await sourceRow.locator('.source-main').click();
      const viewer = page.locator('.study-document-viewer');
      await viewer.locator('.reader-page').waitFor({ state: 'visible' });

      // 2a. Outline read checkmark (.reader-outline__read without data-read-weak)
      const outline = viewer.locator('.reader-outline');
      await until(async () => {
        if (await outline.isVisible().catch(() => false)) return true;
        const btn = viewer.getByRole('button', { name: '目录', exact: true });
        if ((await btn.getAttribute('aria-pressed', { timeout: 1000 }).catch(() => null)) === 'false') await btn.click();
        return false;
      }, `${tag}: outline to open`, { timeoutMs: WAIT_MS });
      const readMark = outline.locator('.reader-outline__read:not([data-read-weak])').first();
      await readMark.waitFor({ state: 'visible' });
      assertAA(`${tag} .reader-outline__read`, await measureContrast(readMark));

      // Ensure learning tools panel with linked passages is open
      if (!(await viewer.locator('[data-tour="source-tools"]').isVisible().catch(() => false))) {
        await chooseMore(page, '学习工具', { viewer });
      }
      await viewer.locator('.reader-links').waitFor({ state: 'visible' });

      // 2b. Inline passage marks (ungraded, familiar, mastered) & familiar/mastered link group numbers + real .md a link
      const defaultMark = viewer.locator(".study-passage-mark:not([data-mastery='weak']):not([data-mastery='learning']):not([data-mastery='familiar']):not([data-mastery='mastered']) .study-passage-mark__btn").first();
      const familiarMark = viewer.locator(".study-passage-mark[data-mastery='familiar'] .study-passage-mark__btn").first();
      const masteredMark = viewer.locator(".study-passage-mark[data-mastery='mastered'] .study-passage-mark__btn").first();
      const familiarGroup = viewer.locator(".reader-link-group[data-mastery='familiar']").first();
      const familiarLinkNo = familiarGroup.locator('.reader-link-group__no').first();
      const masteredLinkNo = viewer.locator(".reader-link-group[data-mastery='mastered'] .reader-link-group__no").first();
      await until(
        async () => (await defaultMark.count()) > 0
          && (await familiarMark.count()) > 0
          && (await masteredMark.count()) > 0
          && (await familiarLinkNo.count()) > 0
          && (await masteredLinkNo.count()) > 0,
        `${tag}: passage marks and mastery link groups to render`,
        { timeoutMs: WAIT_MS },
      );

      assertAA(`${tag} .study-passage-mark__btn`, await measureContrast(defaultMark));
      const famMarkM = await measureContrast(familiarMark);
      const mastMarkM = await measureContrast(masteredMark);
      assertAA(`${tag} .study-passage-mark[data-mastery='familiar'] .study-passage-mark__btn`, famMarkM);
      assertAA(`${tag} .study-passage-mark[data-mastery='mastered'] .study-passage-mark__btn`, mastMarkM);
      assert.notEqual(famMarkM.fg, mastMarkM.fg, `${tag}: familiar and mastered passage marks stay visually distinct`);

      const famNoM = await measureContrast(familiarLinkNo);
      const mastNoM = await measureContrast(masteredLinkNo);
      assertAA(`${tag} .reader-link-group[data-mastery='familiar'] .reader-link-group__no`, famNoM);
      assertAA(`${tag} .reader-link-group[data-mastery='mastered'] .reader-link-group__no`, mastNoM);
      assert.notEqual(famNoM.fg, mastNoM.fg, `${tag}: familiar and mastered link numbers stay visually distinct`);

      // Expand familiar link group to measure real <Markdown> link (.md a) inside PassageLinksPanel
      await familiarGroup.locator(':scope > summary').click();
      const realMdLink = familiarGroup.locator('.reader-link-item__answer .md a').first();
      await realMdLink.waitFor({ state: 'visible' });
      assertAA(`${tag} .reader-link-item__answer .md a`, await measureContrast(realMdLink));

      // 2c. Reader Find bar active Aa toggle (.reader-find__case[aria-pressed='true'])
      await chooseMore(page, '在文中查找', { viewer });
      const findBar = viewer.locator('.reader-find');
      const caseBtn = findBar.locator('.reader-find__case');
      await caseBtn.waitFor({ state: 'visible' });
      if ((await caseBtn.getAttribute('aria-pressed')) !== 'true') await caseBtn.click();
      await until(async () => (await caseBtn.getAttribute('aria-pressed')) === 'true', `${tag}: Aa button pressed`, { timeoutMs: WAIT_MS });
      assertAA(`${tag} .reader-find__case[aria-pressed='true']`, await measureContrast(caseBtn));
      await findBar.getByRole('button', { name: '关闭查找' }).click();
      await findBar.waitFor({ state: 'detached' });

      // 2d. Reader 错题 panel status label (.reader-wrong__status)
      const wrongTrigger = viewer.locator('[data-tour="reader-wrong"] button').first();
      const wrongPanel = page.locator('.reader-wrong__panel').first();
      await wrongTrigger.waitFor({ state: 'visible' });
      await until(async () => {
        if (await wrongPanel.isVisible().catch(() => false)) return true;
        if ((await wrongTrigger.getAttribute('aria-expanded').catch(() => null)) !== 'true') {
          await wrongTrigger.click();
        }
        return wrongPanel.isVisible().catch(() => false);
      }, `${tag}: wrong panel popover to open`, { timeoutMs: WAIT_MS, intervalMs: 100 });
      const wrongStatus = wrongPanel.locator('.reader-wrong__status').first();
      await wrongStatus.waitFor({ state: 'visible' });
      assertAA(`${tag} .reader-wrong__status`, await measureContrast(wrongStatus));
      await page.keyboard.press('Escape');
      await wrongPanel.waitFor({ state: 'detached' });

      // 2e. Real <ExplainCard> glossary popover tag (.reader-explain__tag) via pointer hover on annotated term
      let nudge = 0;
      await until(async () => {
        const point = await phraseCenter(page, QUOTE_EXPLAIN);
        if (!point) return false;
        await page.mouse.move(point.x + (nudge % 3), point.y);
        nudge += 1;
        return page.locator('.reader-explain .reader-explain__tag').isVisible().catch(() => false);
      }, `${tag}: real <ExplainCard> popover on hover`, { timeoutMs: WAIT_MS, intervalMs: 80 });
      assertAA(`${tag} .reader-explain__tag`, await measureContrast(page.locator('.reader-explain .reader-explain__tag').first()));
      await page.mouse.move(0, 0);
      await page.locator('.reader-explain').waitFor({ state: 'detached' }).catch(() => {});

      // 2f. Reader paper reading tone (data-tone="paper") in dark mode
      if (combo.theme === 'dark' && combo.accent === 'cinnabar') {
        await viewer.evaluate((el) => el.setAttribute('data-tone', 'paper'));
        assertAA(`${tag} paper-tone .study-passage-mark__btn`, await measureContrast(defaultMark));
        assertAA(`${tag} paper-tone .study-passage-mark[data-mastery='familiar'] .study-passage-mark__btn`, await measureContrast(familiarMark));
        assertAA(`${tag} paper-tone .study-passage-mark[data-mastery='mastered'] .study-passage-mark__btn`, await measureContrast(masteredMark));
        await viewer.evaluate((el) => el.removeAttribute('data-tone'));
      }

      // Close reader before navigating to archived workflow lesson
      const closeBtn = page.locator('.sh-dialog__close, .reader-toolbar__close').first();
      if (await closeBtn.isVisible().catch(() => false)) {
        await closeBtn.click();
      } else {
        await page.keyboard.press('Escape');
      }
      await until(async () => {
        if (!(await viewer.count())) return true;
        await page.keyboard.press('Escape');
        return false;
      }, `${tag}: reader to close`, { timeoutMs: WAIT_MS, intervalMs: 150 });

      // 3. Real archived WorkflowLesson remedy eyebrow (.wf-remedy .wf-eyebrow inside .wf-teaching) via Dashboard
      await (await revealNavRow(page, 'dashboard', { timeout: WAIT_MS })).dispatchEvent('click');
      const historyFold = page.locator('.dash-workflows .dash-fold__summary').first();
      await historyFold.waitFor({ state: 'visible' });
      const openRecord = page.locator('.dash-workflows .dash-weak-start').first();
      if (!(await openRecord.isVisible().catch(() => false))) {
        await historyFold.click();
      }
      await openRecord.waitFor({ state: 'visible' });
      await openRecord.click();
      const remedyEyebrow = page.locator('.wf-teaching .wf-remedy .wf-eyebrow').first();
      await remedyEyebrow.waitFor({ state: 'visible' });
      assertAA(`${tag} .wf-teaching .wf-remedy .wf-eyebrow`, await measureContrast(remedyEyebrow));

      assert.deepEqual(errors, [], `${tag}: no page errors`);
    } finally {
      await context.close();
    }
  }
});
