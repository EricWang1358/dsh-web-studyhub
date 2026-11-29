/* global document, window, process */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localDate } from '../lib/board-model.js';
import { addDays } from '../lib/crunch-plan.js';
import { StudyService } from '../lib/service.js';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { openPage, settleAnimations, startLateServer } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { COURSE, library as crunchLibrary } from './helpers/crunch-library.mjs';

test('Browser E2E (#1753): Today keeps board tasks and focus while the duplicated study plan stays off the board', { timeout: 300000 }, async (t) => {
  let browser, dist, running;
  t.after(async () => {
    await browser?.close();
    await running?.close();
    if (dist) await rm(dist, { recursive: true, force: true, maxRetries: 3 });
  });
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }

  const now = new Date();
  const today = localDate(now);
  dist = await mkdtemp(join(tmpdir(), 'study-today-s7-dist-'));
  await buildPreview({ outdir: dist });

  const seed = async (root) => {
    await mkdir(root, { recursive: true });
    const service = new StudyService(root);
    await service.call('snapshot');
    const { state } = crunchLibrary();
    await service.store.update((own) => {
      own.sources.push(...state.sources);
      own.decks.push(...state.decks);
      own.focus = state.focus;
    });
    await service.call('course.book.open');
    await service.call('course.save', { name: COURSE, exam: { date: addDays(today, 14) } });
    await service.call('course.save', {
      name: COURSE,
      plan: {
        version: 1,
        minutesPerDay: 45,
        restDates: [addDays(today, 2)],
        mockDates: [addDays(today, 3)],
      },
    });
    await service.dispose();
  };

  running = await startLateServer({ distDir: dist, seed });
  const shots = process.env.TODAY_S7_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });

  await running.api('daily.plan.profile', { date: today, weekdayMinutes: 50, weekendMinutes: 50 });
  const draft = await running.api('daily.plan.suggest', { date: today });
  if (draft.proposal?.id) await running.api('daily.plan.accept', { date: today, proposalId: draft.proposal.id });
  const b0 = await running.api('board.get', {});
  await running.api('board.card.add', {
    revision: b0.revision,
    title: '复盘系统架构关键决策题',
    plannedDate: today,
    slot: 'am',
    slotDate: today,
  });

  const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  for (const { lang, theme, width, height } of [
    { lang: 'zh', theme: 'dark', width: 1280, height: 920 },
    { lang: 'en', theme: 'light', width: 390, height: 844 },
  ]) {
    const { page, errors, context } = await openPage(browser, running, { lang, theme, width, height });
    try {
      await page.clock.setFixedTime(now);
      await page.goto(running.server.url);
      // The home is the library now: 今日 opens from the sidebar's 待办 row (#1190).
      await (await revealNavRow(page, 'board')).click();
      const board = page.locator('.board-today');
      await board.getByText('复盘系统架构关键决策题', { exact: true }).first().waitFor({ timeout: 30000 });
      await settleAnimations(page);
      // #1753 removed the aggregate focus strip and the duplicated week plan from Today: the day is the board's own
      // morning/afternoon lanes, and the focus minutes are the side timer's own summary (#1190 put Today behind the sidebar).
      assert.equal(await board.locator('.board-upcoming').count(), 0, 'the duplicated week plan stays off Today');
      assert.equal(await board.locator('.board-today__lane').count(), 2, 'the day splits into morning and afternoon lanes');
      assert.match(await board.locator('.board-timer__summary').innerText(),
        lang === 'zh' ? /今日已专注 \d+ 分钟/ : /Focused \d+ min today/, "the side timer sums today's focus minutes");
      assert.equal(await board.locator('.board-today__quick-input').isVisible(), true);
      assert.equal(await board.locator('.board-timer').isVisible(), true);
      assert.ok((await sideways(page)) <= 0, `${lang} ${width}px: no horizontal overflow`);
      if (shots) await page.screenshot({ path: join(shots, `today-${lang}-${width}.png`) });
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});
