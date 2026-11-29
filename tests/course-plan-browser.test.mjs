/* global document window */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildChatPreview } from './helpers/chat-preview.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { StudyService } from '../lib/service.js';
import { openPage, settleAnimations, startLateServer } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { localDate } from '../lib/board-model.js';
import { addDays } from '../lib/crunch-plan.js';
import { customDefaults } from '../lib/custom-plan.js';
import { COURSE, library } from './helpers/crunch-library.mjs';

/* 备考计划 in the real review book page at 1280 and 420 px: the section under the book bar with a saved plan (open, folded and kept folded after a reload, the
   numbers and their hover words, today's day, the next days up to the final week and the line that says when the final week begins), a course inside the final
   week (the daily part hands over to 期末一周: one line, 今天读哪几节 opens the day once), and the quiet line without a plan or without an exam date that points
   at the exam date and at 发给主会话. Pictures go to COURSE_PLAN_SHOTS. */

const TODAY = localDate();
const PLAN = { version: 1, minutesPerDay: 120, reviewCycleDays: 4, restDates: [addDays(TODAY, 2)], mockDates: [addDays(TODAY, 6)],
  phases: [{ name: '打基础', until: addDays(TODAY, 15), goal: '把每一章读一遍，做完每节的 5 道题' }, { name: '冲刺', goal: '只做薄弱点和模拟卷' }] };

async function seed(root) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  const { state, deck } = library({ separateChapters: true });
  const now = new Date().toISOString();
  // Five questions of the first point answered today: it is learnt, the second point is still to learn.
  await service.store.update(own => {
    own.sources.push(...state.sources); own.decks.push(...state.decks); own.focus = state.focus;
    for (const card of deck.cards.slice(0, 5)) own.attempts.push({ id: `a-${card.id}`, quiz_id: card.id, deckId: deck.id, timestamp: now, grade: 4, assessment: 'graded' });
  });
  await service.call('course.book.open');
  await service.call('course.save', { name: COURSE, exam: { date: addDays(TODAY, 40) } });
  await service.call('course.save', { name: COURSE, plan: PLAN });
  await service.dispose();
}

const sideways = (page, scope = '.book-page *') => page.evaluate(selector => {
  const width = window.innerWidth, wide = [...document.querySelectorAll(selector)].filter(element => element.getBoundingClientRect().right > width + 1)
    .map(element => `${element.tagName.toLowerCase()}.${element.className}`).slice(0, 5);
  return { doc: document.documentElement.scrollWidth - width, wide };
}, scope);
const flat = overflow => overflow.doc <= 0 && overflow.wide.length === 0;

/** The book page of the course: 总纲 › 打开书页. */
async function openBook(page, running, open = '打开书页') {
  await page.goto(running.server.url);
  await page.locator('.board-today, .outline-entry').first().waitFor({ timeout: 30000 });
  if (await page.locator('.board-today').count()) {
    await (await revealNavRow(page, 'library')).click();
  }
  await page.locator('.outline-entry').first().click({ timeout: 30000 });
  await page.locator('.outline-book-line').getByRole('button', { name: open }).click({ timeout: 30000 });
  await page.locator('.book-bar').waitFor({ timeout: 30000 });
}

async function revealPlanFromFinder(page, query) {
  await page.locator('.book-bar__more').focus();
  await page.keyboard.press('Control+k');
  await page.locator('dialog[open] [role="combobox"]').fill(query);
  const result = page.locator('[data-entry="exam-day-band"]');
  await result.hover();
  await result.locator('.finder-row__go').click();
  await page.waitForFunction(() => document.activeElement?.matches('.book-plan__title'));
}

test('备考计划: a saved plan (open, folded, kept), the final week handing over, the quiet lines, no horizontal scroll (1280 and 420 px)', { timeout: 480000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  const dist = await mkdtemp(join(tmpdir(), 'study-course-plan-dist-'));
  await buildChatPreview({ outdir: dist });
  const running = await startLateServer({ distDir: dist, seed });
  const shots = process.env.COURSE_PLAN_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  try {
    for (const width of [1280, 420]) {
      // 40 days to the exam: the plan has its own days up to the final week.
      await running.api('course.save', { name: COURSE, exam: { date: addDays(TODAY, 40) } });
      await running.api('course.save', { name: COURSE, plan: PLAN });
      await running.api('focus.set', { course: COURSE });
      const { page, errors, context } = await openPage(browser, running, { width, height: 900 });
      await openBook(page, running);
      const section = page.locator('.book-plan[data-plan="plan"]');
      await section.waitFor({ timeout: 30000 });
      assert.equal(await section.evaluate(element => element.open), false, 'a new browser starts with the plan summary');
      assert.equal(await section.locator('.crunch-day, .book-plan__phases').count(), 0, 'the details render on demand');
      if (width === 420) await revealPlanFromFinder(page, '到考试日会不会掉');
      else await section.locator('.book-plan__title').press('Enter');
      await section.locator('.book-plan__phases').waitFor({ timeout: 30000 });
      const text = await section.innerText();
      for (const part of ['备考计划', '距考试 40 天', '已学 1/2 节 · 已排 2/2 节', '打基础', '冲刺', '把每一章读一遍，做完每节的 5 道题', '学习日', '去读', '休息', '模拟考', '起是期末一周，每天读什么到时另排。', '刷新', '发给主会话'])
        assert.ok(text.includes(part), `${width}px: the section shows ${part}: ${text}`);
      assert.equal(await page.locator('.book-plan .crunch-day').count(), 1, `${width}px: today's day once`);
      assert.equal(await page.locator('.book-plan__day').first().getAttribute('data-mode') !== null, true);
      let overflow = await sideways(page);
      assert.ok(flat(overflow), `${width}px: nothing scrolls sideways with the plan open: ${JSON.stringify(overflow)}`);
      await settleAnimations(page);
      if (shots) { await section.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `plan-open-${width}.png`) }); }

      // The hover words: what 已学 and 已排 mean.
      await page.locator('.book-plan__help').hover();
      const tip = page.getByText('已学：一天里答够 5 道题').first();
      await tip.waitFor({ timeout: 5000 });
      await settleAnimations(page);
      if (shots) await page.screenshot({ path: join(shots, `plan-tip-${width}.png`) });
      await page.mouse.move(0, 0);

      // 去读 opens the book at the point.
      const point = section.locator('.crunch-day__point').first(), hid = await point.getAttribute('data-point');
      await point.getByRole('button', { name: '去读' }).click();
      await page.locator(`#book-${hid}`).waitFor({ timeout: 30000 });

      // Folded: one row; the fold is kept after a reload.
      await section.locator('.book-plan__title').click();
      assert.equal(await section.evaluate(element => element.open), false);
      await section.locator('.book-plan__phases').waitFor({ state: 'detached', timeout: 30000 });
      assert.equal(await page.locator('.book-plan__phases, .book-plan__next, .book-plan .crunch-day').count(), 0, `${width}px: folded, only the head`);
      await settleAnimations(page);
      if (shots) { await section.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `plan-folded-${width}.png`) }); }
      overflow = await sideways(page);
      assert.ok(flat(overflow), `${width}px: nothing scrolls sideways folded: ${JSON.stringify(overflow)}`);
      await openBook(page, running);
      await page.locator('.book-plan__title').waitFor({ timeout: 30000 });
      assert.equal(await section.evaluate(element => element.open), false, `${width}px: the fold is kept`);
      await page.locator('.book-plan__title').click();
      await page.locator('.book-plan__phases').waitFor({ timeout: 30000 });

      // The hand-off drafts the plan request in the host composer and names the tools and the consent rule.
      await section.locator('.book-plan__revise [data-hand-off="course.plan"]').click();
      await page.waitForFunction(() => window.chatDrafts.length === 1);
      const draft = await page.evaluate(() => window.chatDrafts[0]);
      for (const part of ['course.plan', 'course.save', '我同意之后才用 course.save 存 plan', '要不要调整']) assert.ok(draft.includes(part), `${width}px: the message has ${part}`);

      // Inside the final week, the handoff keeps the confirmed exam scope in the daily panel and default mock paper.
      await running.api('course.save', { name: COURSE, exam: { date: addDays(TODAY, 3) },
        custom: { ...customDefaults('follow'), scope: { kind: 'exam', resolvedChapters: ['c2'] } } });
      await openBook(page, running);
      await page.locator('.book-plan__handover').waitFor({ timeout: 30000 });
      const near = await page.locator('.book-plan').innerText();
      assert.ok(near.includes('已进入考前 21 天：每天读什么由「期末一周」排。') && near.includes('距考试 3 天'), `${width}px: ${near}`);
      assert.match(near, /已学 0\/1 节 · 已排 1\/1 节/);
      assert.equal(await page.locator('.book-plan .crunch-day, .book-plan__next').count(), 0, `${width}px: no day is said twice`);
      assert.equal(await page.locator('.book-today').count(), 0);
      await page.locator('.book-plan__handover').getByRole('button', { name: '今天读哪几节' }).click();
      await page.locator('.book-today .crunch-day').waitFor({ timeout: 30000 });
      const titles = await page.locator('.book-today .crunch-day__title').allTextContents();
      assert.equal(titles.length, 1);
      assert.match(titles[0], /Stakeholders$/);
      assert.equal(await page.locator('.book-plan .crunch-day').count(), 0, `${width}px: the day is the final week's, once`);
      overflow = await sideways(page);
      assert.ok(flat(overflow), `${width}px: nothing scrolls sideways inside the final week: ${JSON.stringify(overflow)}`);
      await settleAnimations(page);
      if (shots) { await page.locator('.book-plan').scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `plan-final-week-${width}.png`) }); }
      await page.locator('.book-bar__more').click();
      await page.getByRole('menuitem', { name: /^翻看/ }).click();
      await page.getByText('出卷范围：备考范围内的 1 个知识点').waitFor({ timeout: 30000 });
      assert.equal(await page.locator('.book-flip__point').count(), 2, 'the whole book remains available to browse');

      // No plan, an exam date: one quiet line with the hand-off.
      await running.api('course.save', { name: COURSE, plan: null, custom: null });
      await openBook(page, running);
      const quiet = page.locator('.book-plan--quiet');
      await quiet.waitFor({ timeout: 30000 });
      assert.match(await quiet.innerText(), /还没有备考计划：和主会话一起定一份.*发给主会话/s);
      assert.equal(await quiet.getByRole('button', { name: '设置考试日期' }).count(), 0);
      await settleAnimations(page);
      if (shots) { await quiet.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `plan-none-${width}.png`) }); }

      // No exam date: the line points at the existing way (the course settings) and at the hand-off.
      await running.api('course.save', { name: COURSE, exam: null });
      await openBook(page, running);
      await quiet.waitFor({ timeout: 30000 });
      assert.match(await quiet.innerText(), /备考计划要先有考试日期。.*设置考试日期.*发给主会话/s);
      overflow = await sideways(page);
      assert.ok(flat(overflow), `${width}px: nothing scrolls sideways with the quiet line: ${JSON.stringify(overflow)}`);
      await settleAnimations(page);
      if (shots) { await quiet.scrollIntoViewIfNeeded(); await page.screenshot({ path: join(shots, `plan-no-exam-${width}.png`) }); }
      await quiet.getByRole('button', { name: '设置考试日期' }).click();
      await page.getByText(/考试日期/).first().waitFor({ timeout: 30000 });

      assert.deepEqual(errors.filter(line => !/status of 400/.test(line)), [], `${width}px: no page errors`);
      await context.close();
    }
    // English, 420 px wide: the same section, every word English, nothing scrolls sideways.
    await running.api('course.save', { name: COURSE, exam: { date: addDays(TODAY, 40) } });
    await running.api('course.save', { name: COURSE, plan: PLAN });
    const en = await openPage(browser, running, { lang: 'en', width: 420, height: 900 });
    await openBook(en.page, running, 'Open the book page');
    const english = en.page.locator('.book-plan[data-plan="plan"]');
    await english.waitFor({ timeout: 30000 });
    assert.equal(await english.evaluate(element => element.open), false);
    const oneSummaryLine = await english.evaluate(section => {
      const title = section.querySelector('.sh-disclosure__label').getBoundingClientRect();
      const coverage = section.querySelector('.book-plan__coverage').getBoundingClientRect();
      return Math.min(title.bottom, coverage.bottom) > Math.max(title.top, coverage.top);
    });
    assert.equal(oneSummaryLine, true, 'English 420px: title and coverage share a summary line');
    await revealPlanFromFinder(en.page, 'Will it slip by the exam day');
    await english.locator('.book-plan__phases').waitFor({ timeout: 30000 });
    const said = await english.innerText();
    for (const part of ['Study plan', 'Exam in 40 days', '1/2 learnt · 2/2 placed', 'Study day', 'Refresh', 'Send to the main chat']) assert.ok(said.includes(part), `English: ${part}: ${said}`);
    assert.doesNotMatch(said.replace(/打基础|冲刺|把每一章读一遍，做完每节的 5 道题|只做薄弱点和模拟卷/g, ''), /[㐀-鿿]/, 'English: no Chinese left but the plan own words');
    const overflow = await sideways(en.page);
    assert.ok(flat(overflow), `English 420px: nothing scrolls sideways: ${JSON.stringify(overflow)}`);
    await settleAnimations(en.page);
    if (shots) { await english.scrollIntoViewIfNeeded(); await en.page.screenshot({ path: join(shots, 'plan-open-420-en.png') }); }
    const more = en.page.locator('.book-bar__more');
    await more.press('ArrowDown');
    const menu = en.page.getByRole('menu');
    assert.ok(await menu.getByRole('menuitem').count() <= 12);
    assert.equal(await menu.getByRole('menuitem', { name: 'Rename…' }).count(), 0);
    await menu.getByRole('menuitem', { name: 'Book tools…' }).click();
    const tools = en.page.getByRole('dialog', { name: 'Book tools…' });
    await tools.getByRole('button', { name: 'Copy its code' }).waitFor({ timeout: 30000 });
    await en.page.keyboard.press('Escape');
    await tools.waitFor({ state: 'detached', timeout: 30000 });
    assert.equal(await more.evaluate(element => element === document.activeElement), true, 'Escape returns to the book bar');
    await more.press('ArrowDown');
    await menu.getByRole('menuitem', { name: 'Edit this point…' }).click();
    await en.page.getByRole('button', { name: 'Point structure' }).press('ArrowDown');
    for (const name of ['Rename…', 'Move…', 'Delete this point…']) {
      await menu.getByRole('menuitem', { name }).waitFor({ timeout: 30000 });
    }
    await en.page.keyboard.press('Escape');
    assert.deepEqual(en.errors.filter(line => !/status of 400/.test(line)), [], 'English: no page errors');
    await en.context.close();
  } finally { await browser.close(); await running.close(); await rm(dist, { recursive: true, force: true }); }
});
