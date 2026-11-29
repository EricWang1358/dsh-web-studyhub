/* global document, window, localStorage -- page.evaluate callbacks run in the browser */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { StudyService } from '../lib/service.js';
import { localDate } from '../lib/board-model.js';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { seedDailyBoard, seedDailyLibrary } from '../scripts/qa/tiers.mjs';
import { seedBookFixture } from './helpers/book-fixtures.mjs';
import { drainLayoutStability } from '../scripts/qa/layout-stability.mjs';
import { frames, holdActions, openPage, settleAnimations, until } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

/* One home paper card in the real Chromium preview at 420px and 1440px in both languages (#1751).
   NEXT_CARD_SHOTS=<dir> keeps representative states for review. */

const SHOTS = process.env.NEXT_CARD_SHOTS || '';
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: false }); };
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const primaries = (page) => page.locator('main .sh-btn--primary:visible').count();
const TEXT = {
  zh: { next: '下一步', later: '今天先不', resume: '有一组练习没做完', model: '还没有可用的 AI 模型', fresh: '「Week 2 · Consistency」还没出过题', makeFresh: '用这份资料出题', done: '今天的任务都完成了' },
  en: { next: 'Next step', later: 'Not today', resume: 'A practice round is still open', model: 'No AI model is ready yet', fresh: '“Week 2 · Consistency” has no questions yet', makeFresh: 'Make questions from this material', done: 'Today’s work is complete' },
};

/** A library of the learner's own, set up the way SEEDS.daily does, then bent to the state under test. */
async function seed(api, state) {
  if (state === 'learn') {
    // A first deck of their own, just published and not yet answered: nothing due, nothing wrong, the round is only questions not yet learned.
    const quote = 'A service owns its data so that its boundary is enforced by the contract and not by a shared schema.';
    const card = (id, topic, prompt) => ({ id, kind: 'flashcard', topic, objective: `Explain ${topic}`, prompt, answer: 'Because of the boundary.', hint: 'Think boundary.',
      explanation: 'Ownership keeps change local.', misconception: 'Sharing is cheaper.', citations: [{ sourceId: 's1', quote }] });
    await api('source.add', { id: 's1', title: 'Week 1 · Services and boundaries', text: quote, course: 'Cloud Native Solution Design' });
    await api('draft.save', { deck: { id: 'd1', title: 'Services and boundaries', course: 'Cloud Native Solution Design',
      cards: [card('c1', 'Boundaries', 'Why does a service own its data?'), card('c2', 'Boundaries', 'What is a bounded context?'), card('c3', 'Contracts', 'When is a contract breaking?')] } });
    await api('draft.publish', { id: 'd1' });
    return;
  }
  await seedDailyLibrary(api);
  if (state === 'resume' || state === 'model') return;
  const { runs } = await api('snapshot');
  for (const run of runs) await api('review.end', { runId: run.id });
  if (state === 'fresh') await api('source.add', { id: 's2', title: 'Week 2 · Consistency', text: 'Replicas converge when writes are ordered. '.repeat(8), course: 'Cloud Native Solution Design' });
  if (state === 'done' || state === 'exam-no-book') {
    // Every question answered well: nothing due, nothing weak, nothing unlearned.
    const run = await api('review.start', { deckId: 'd1', mode: 'flashcard' });
    let current = run;
    for (let index = 0; index < 5; index++) {
      await api('review.reveal', { runId: run.id, cardId: current.card.id });
      current = await api('review.answer', { runId: run.id, cardId: current.card.id, grade: 5 });
      current = await api('review.move', { runId: run.id, direction: 1 });
    }
    await api('review.end', { runId: run.id });
  }
  if (state === 'exam-no-book') {
    const at = new Date(Date.now() + 3 * 86400000), pad = (value) => String(value).padStart(2, '0');
    await api('course.save', { name: 'Cloud Native Solution Design', exam: { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` } });
  }
}

/** Library is the default, and the sidebar remains an entry point. */
async function openHome(page) {
  await (await revealNavRow(page, 'library')).click();
  await page.locator('.desk').waitFor({ timeout: 30000 });
}

const views = [['zh', 'dark', 1440], ['zh', 'dark', 420], ['en', 'light', 1440], ['en', 'light', 420]];
const card = page => page.locator('.today-card[data-next]');
const todayButton = page => page.locator('.today-go');

let browser, bundle;
after(async () => {
  await browser?.close();
  if (bundle) await rm(bundle, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function homeScenario(state, check) {
  return async t => {
    if (!browser) {
      try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
      scrubProcessEnv();
      bundle = await mkdtemp(join(tmpdir(), 'study-next-card-bundle-'));
      await buildPreview({ outdir: bundle });
    }
    const base = await mkdtemp(join(tmpdir(), 'study-next-card-'));
    t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
    const template = join(base, 'template');
    await mkdir(template);
    if (state === 'exam' || state === 'proposal') await seedBookFixture(template, 'questions');
    else {
      const service = new StudyService(template);
      try {
        await service.call('snapshot');
        await seed((action, args = {}) => service.call(action, args), state);
      } finally { await service.dispose(); }
    }
    for (const [lang, theme, width] of views) {
      const dir = join(base, `${lang}-${width}`);
      const libraryRoot = join(dir, 'library');
      await cp(template, libraryRoot, { recursive: true });
      const server = await createPreviewServer({ libraryRoot, home: join(dir, 'home'), port: 0,
        model: state === 'model' ? null : createFakeModel({ latencyMs: 20 }), distDir: bundle });
      let context, hold;
      const api = (action, args) => previewCall(server, action, args);
      const now = new Date(), date = localDate(now);
      const held = ['daily.plan.get', 'book.crunch', 'course.plan'];
      try {
        if (state === 'proposal') {
          await api('course.save', { name: 'ArchSS', plan: { version: 1, by: 'weekly', chaptersPerWeek: 2, minutesPerDay: 60 } });
          const plan = await api('daily.plan.suggest', { date, local: true });
          assert.ok(plan.proposal?.items.length, 'the fixture has a real unaccepted plan');
        } else if (state !== 'exam' && state !== 'learn') await seedDailyBoard(api);
        const opened = await openPage(browser, { server }, { lang, theme, width, height: width < 700 ? 844 : 800 });
        context = opened.context;
        const { page, errors } = opened;
        if (state === 'proposal') {
          await page.clock.setFixedTime(now);
          hold = await holdActions(page, held);
        }
        await page.goto(server.url);
        if (hold) await page.locator('.desk').waitFor({ timeout: 30000 });
        else await openHome(page);
        await settleAnimations(page);
        await check(page, { lang, width, tag: `${width}px ${lang}`, words: TEXT[lang], hold, api, date });
        assert.deepEqual(errors.filter(error => !/favicon|Failed to load resource/.test(error)), [], `${state} ${width}px: no page errors`);
      } finally {
        if (hold) for (const action of held) hold.release(action);
        await context?.close();
        await server.close();
      }
    }
  };
}

/** Every control and line of the card sits inside the card (a long English label wraps; it does not run out of it). */
async function assertInsideCard(page, label) {
  const outside = await page.evaluate(() => {
    const box = document.querySelector('.today-card').getBoundingClientRect();
    return [...document.querySelectorAll('.today-card button, .today-card p')].filter((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && (rect.right > box.right + 0.5 || rect.left < box.left - 0.5);
    }).map((element) => (element.textContent || '').trim().slice(0, 40));
  });
  assert.deepEqual(outside, [], `${label}: sticks out of the card`);
}

/** The card stayed where the first paint put it: no layout shift names it while the late parts of the home (the day's plan, the exam card) arrive. */
async function assertCardStays(page, label) {
  await drainLayoutStability(page);
  await frames(page, 6);
  await page.waitForTimeout(1500);
  const log = await drainLayoutStability(page);
  const moved = log.shifts.filter((shift) => shift.sources.some((source) => /today-card|today-stack|course-header/.test(source.element)));
  assert.deepEqual(moved, [], `${label}: the 下一步 card moved while the home settled`);
}

test('the home next step resumes or snoozes an open round', homeScenario('resume', async (page, { lang, width, tag, words }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).count(), 1, `${tag}: one card`);
  assert.equal(await card(page).getAttribute('data-next'), 'resume');
  assert.equal(await primaries(page), 1, `${tag}: the card holds the page's one primary button`);
  assert.equal(await card(page).locator('.sh-btn--primary').count(), 1);
  assert.equal(await page.locator('.desk > .today-stack .today-card').count(), 1);
  assert.ok(await overflow(page) <= 0, `${tag}: no sideways scroll`);
  await assertInsideCard(page, `${tag} resume`);
  await assertCardStays(page, `${tag} resume`);
  await settleAnimations(page);
  await shot(page, `01-resume-${width}-${lang}`);
  // 今天先不: hidden for the local day, remembered across a reload; the day's button is the primary again.
  const dismiss = card(page).getByRole('button', { name: words.later });
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.activeElement === document.querySelector('.today-go'));
  await card(page).waitFor({ state: 'detached', timeout: 10000 });
  assert.match(await todayButton(page).getAttribute('class'), /sh-btn--primary/, `${tag}: with the card put off, the day's card has the primary`);
  assert.equal(await primaries(page), 1);
  const stored = await page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('study-next-card:')));
  assert.equal(stored.length, 1, 'one mark for the library');
  assert.match(stored[0][1], /^\d{4}-\d{2}-\d{2}$/, 'the mark is the local day');
  await page.reload();
  await openHome(page);
  await settleAnimations(page);
  assert.equal(await card(page).count(), 0, `${tag}: still put off after a reload`);
  // 设置 › 引导 lists the card as seen and can bring it back.
  await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('study-next-card:')) localStorage.setItem(key, '2000-01-01'); });
  await page.reload();
  await openHome(page);
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'resume', `${tag}: another day, the card is back`);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('study-next-card:')).length), 0, 'the mark of an earlier day is forgotten');
}));

test('the home next step leads to settings when no model is ready', homeScenario('model', async (page, { lang, width, tag, words }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'model');
  assert.match(await card(page).innerText(), new RegExp(words.model));
  assert.equal(await primaries(page), 1, `${tag} no model: one primary`);
  await assertInsideCard(page, `${tag} model`);
  await assertCardStays(page, `${tag} model`);
  await shot(page, `02-model-${width}-${lang}`);
  assert.ok(await overflow(page) <= 0, `${tag}: no sideways scroll`);
  await card(page).locator('.sh-btn--primary').click();
  await until(async () => !(await card(page).count()), 'the settings page replaces the home', { timeoutMs: 20000 });
}));

test('the home next step opens the new material in the question picker', homeScenario('fresh', async (page, { lang, width, tag, words }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'new-source');
  assert.equal((await card(page).locator('.today-headline').innerText()).trim(), words.fresh);
  assert.equal(await primaries(page), 1, `${tag} new material: one primary`);
  assert.equal((await card(page).locator('.sh-btn--primary').innerText()).trim(), words.makeFresh);
  await assertInsideCard(page, `${tag} new material`);
  await assertCardStays(page, `${tag} new material`);
  await shot(page, `03-new-material-${width}-${lang}`);
  assert.ok(await overflow(page) <= 0, `${tag}: no sideways scroll`);
  await card(page).locator('.sh-btn--primary').click();
  await page.locator('.generate-page').waitFor({ timeout: 20000 });
  assert.equal(await card(page).count(), 0, 'the form replaces the home');
}));

test('the home next step opens the review book for an upcoming exam', homeScenario('exam', async (page, { lang, width, tag }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'exam');
  assert.match(await card(page).locator('.today-headline').innerText(), lang === 'zh' ? /「ArchSS」5 天后考试/ : /“ArchSS” exam in 5 days/);
  assert.equal(await primaries(page), 1, `${tag} exam: one primary`);
  await assertInsideCard(page, `${tag} exam`);
  await shot(page, `05-exam-${width}-${lang}`);
  await card(page).locator('.sh-btn--primary').click();
  await page.locator('.book-page').first().waitFor({ timeout: 20000 });
  assert.equal(await card(page).count(), 0, 'the review book replaces the home');
  // The card promised a plan over the book: it is a book (points to read), not the "no outline yet" page.
  await page.locator('[data-book-point]').first().waitFor({ timeout: 30000 });
  assert.doesNotMatch(await page.locator('.book-page').first().innerText(), /还没有总纲|no outline yet/);
}));

test('the home next step leaves the book out when the course has none', homeScenario('exam-no-book', async (page, { tag }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'done', `${tag}: an exam near a course without a book is no card about the book`);
  assert.doesNotMatch(await card(page).innerText(), /复习全书|review book/i);
  assert.equal(await primaries(page), 1);
}));

test('the home next step offers the first questions after publishing a deck', homeScenario('learn', async (page, { lang, width, tag }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'learn');
  const text = await card(page).innerText();
  assert.ok(await card(page).locator('.today-count').isVisible());
  assert.doesNotMatch(text, /今天没有要做的复习|No review is waiting today/);
  assert.equal(await primaries(page), 1, `${tag} learn: one primary`);
  assert.equal(await card(page).locator('.sh-btn--primary').count(), 1, `${tag}: the card holds the primary button`);
  // The card's number is the day's card number.
  const count = (text.match(/[0-9]+/) || [])[0];
  assert.match(await page.locator('.today-card').innerText(), new RegExp(`(^|[^0-9])${count}([^0-9]|$)`),`${tag}: the card and the day's card say the same number`);
  await assertInsideCard(page, `${tag} learn`);
  await assertCardStays(page, `${tag} learn`);
  await shot(page, `06-learn-${width}-${lang}`);
  assert.ok(await overflow(page) <= 0, `${tag}: no sideways scroll`);
}));

test('the home next step leaves the primary action to the daily card when all work is complete', homeScenario('done', async (page, { lang, width, tag, words }) => {
  await card(page).waitFor({ timeout: 30000 });
  assert.equal(await card(page).getAttribute('data-next'), 'done');
  assert.match(await card(page).innerText(), new RegExp(words.done.replace(/[’']/g, '.')));
  assert.equal(await card(page).locator('.sh-btn--primary').count(), 1, `${tag}: optional early practice uses the same slot`);
  assert.match(await todayButton(page).getAttribute('class'), /sh-btn--primary/, `${tag}: so the day's card keeps it`);
  assert.equal(await primaries(page), 1);
  await assertInsideCard(page, `${tag} done`);
  await assertCardStays(page, `${tag} done`);
  await shot(page, `04-done-${width}-${lang}`);
  assert.ok(await overflow(page) <= 0, `${tag}: no sideways scroll`);
  assert.equal(await page.locator('.desk-more [data-hand-off="guide.start"]').count(), 1, 'the way to the main chat stays one click away');
}));

const paperGeometry = page => page.evaluate(() => {
  const desk = document.querySelector('.desk'), top = desk.getBoundingClientRect().top;
  return [...desk.children].map(element => {
    const box = element.getBoundingClientRect();
    return [Math.round(box.top - top), Math.round(box.height)];
  });
});

test('late plan reads keep the one paper slot stable and consent restores keyboard focus', homeScenario('proposal', async (page, { hold, api, date, lang, width, tag }) => {
  const paper = page.locator('.today-card');
  const summary = page.locator('[data-tour="home-study-plans"] > summary');
  const proposal = paper.locator('.daily-plan__proposal');
  await until(() => hold.seen('daily.plan.get'), 'the saved proposal request is held');
  await paper.and(page.locator('[aria-busy="true"]')).waitFor();
  assert.equal(await primaries(page), 0, 'no action is replaced under the pointer while the saved plan loads');
  assert.equal(hold.count('book.crunch') + hold.count('course.plan'), 0, 'closed exam and weekly details do not fetch');
  assert.match(await summary.innerText(), lang === 'zh' ? /期末一周.*本周/ : /Final week.*This week/);
  const pending = await paperGeometry(page);
  hold.release('daily.plan.get');
  await proposal.waitFor();
  await frames(page, 2);
  await shot(page, `07-proposal-${width}-${lang}`);
  assert.deepEqual(await paperGeometry(page), pending, `${tag}: the late proposal fits the reserved slot`);
  assert.equal(await primaries(page), 1, 'consent is the only primary while the proposal occupies the card');
  const accept = proposal.locator('.sh-btn--primary');
  await page.locator('.course-header button').first().focus();
  for (let index = 0; index < 12 && !await accept.evaluate(element => element === document.activeElement); index++) {
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => !document.activeElement.closest('.desk-intro')), 'Tab reaches the paper action before course details');
  }
  assert.ok(await accept.evaluate(element => element === document.activeElement), 'Tab reaches consent in DOM order');
  await page.keyboard.press('Enter');
  await proposal.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.activeElement === document.querySelector('.today-go'));
  assert.ok((await api('daily.plan.get', { date })).tasks.length > 0, 'acceptance added the persisted tasks');
  assert.equal(await page.locator('[data-tour="home-daily-plan"]').count(), 1);
  const before = await paperGeometry(page);
  await summary.focus();
  await page.keyboard.press('Enter');
  await until(() => hold.seen('book.crunch') && hold.seen('course.plan'), 'both plan requests are held in the open fold');
  await drainLayoutStability(page);
  hold.release('book.crunch');
  hold.release('course.plan');
  await page.locator('[data-usage="home.crunch"]').first().waitFor();
  await frames(page, 2);
  assert.deepEqual(await paperGeometry(page), before, `${tag}: late book plans leave the desk in place`);
  assert.ok(await summary.evaluate(element => element === document.activeElement), 'focus stays on the disclosure');
  assert.equal(await page.locator('.practice-return-btn').count(), 0, 'the root route does not draw a practice-return chip');
  assert.ok(await overflow(page) <= 0, `${tag}: no sideways scroll`);
}));
