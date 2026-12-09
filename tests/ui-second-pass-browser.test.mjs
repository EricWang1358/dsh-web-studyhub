/* global document, window, getComputedStyle -- page.evaluate callbacks run in the browser */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { openPage, settleAnimations, startLateServer, until } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { seedCourseBook } from './helpers/course-book-seed.mjs';
import { GRADE_INTERVAL_SELECTOR, waitForGradeIntervals } from './helpers/grade-row.mjs';

/* The second pass over the app's looks (2026-11-28), measured in the browser preview with the fake model: the sample course for the pages and a practice
   round, and a course with a review book for the follow-up under a question. One subtest per report; each says what a learner would see. */

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Everything on the page that should not be drawn and is: a [hidden] element, a closed popover, a closed dialog. */
const drawnThoughHidden = (page) => page.evaluate(() => [...document.querySelectorAll('[hidden]:not([hidden=until-found]), [popover]:not(:popover-open), dialog:not([open])')]
  .filter((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 2 && box.height > 2 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  })
  .map((element) => `${element.tagName.toLowerCase()}.${element.className} in ${element.parentElement?.parentElement?.className}`));

/** Where each control's words (or leading icon) start, and where their middle is. */
const wordBoxes = (page, selector) => page.evaluate((query) => [...document.querySelectorAll(query)].filter((element) => element.checkVisibility()).map((element) => {
  const rects = [];
  const walker = document.createTreeWalker(element, 4);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    rects.push(...[...range.getClientRects()].filter((rect) => rect.width > 1));
  }
  const icons = [...element.querySelectorAll('svg')].map((svg) => svg.getBoundingClientRect()).filter((rect) => rect.width > 1);
  const box = element.getBoundingClientRect();
  return { words: element.innerText.trim().replace(/\s+/g, ' '), start: Math.min(...[...rects, ...icons].map((rect) => rect.left)),
    textMid: rects.length ? (rects[0].top + rects[0].bottom) / 2 : null, top: box.top, bottom: box.bottom, width: box.width, height: box.height,
    fontSize: parseFloat(getComputedStyle(element).fontSize) };
}), selector);

/** How far each hung tooltip anchor of the practice header stands from the button inside it, and where each button's words start. */
const hungAnchors = (page) => page.evaluate(() => [...document.querySelectorAll('.review-heading-links :is(.sh-hang-anchor, .review-place__anchor--link)')]
  .filter((anchor) => anchor.checkVisibility()).map((anchor) => ({ cls: anchor.className, off: Math.abs(anchor.getBoundingClientRect().left - anchor.querySelector('button').getBoundingClientRect().left) })));

/** The groups of boxes that share a line (their vertical ranges overlap). */
function linesOf(boxes) {
  const lines = [];
  for (const box of [...boxes].sort((a, b) => a.top - b.top)) {
    const line = lines.find((items) => items.some((other) => box.top < other.bottom - 6 && box.bottom > other.top + 6));
    if (line) line.push(box); else lines.push([box]);
  }
  return lines;
}

const leftOfWords = (page, selector) => page.evaluate((query) => {
  const element = [...document.querySelectorAll(query)].find((node) => node.checkVisibility());
  if (!element) return null;
  const walker = document.createTreeWalker(element, 4);
  const lefts = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    lefts.push(...[...range.getClientRects()].filter((rect) => rect.width > 1).map((rect) => rect.left));
  }
  return lefts.length ? Math.min(...lefts) : null;
}, selector);

test('the second UI pass: what a learner sees', { timeout: 900000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  scrubProcessEnv();
  const base = await mkdtemp(join(tmpdir(), 'study-ui-second-pass-'));
  const dist = join(base, 'dist');
  await buildPreview({ outdir: dist });
  const sample = await createPreviewServer({ libraryRoot: join(base, 'library'), home: join(base, 'home'), port: 0, model: createFakeModel({ latencyMs: 20 }), distDir: dist });
  const api = (action, args = {}) => previewCall(sample, action, { ...args, uiLanguage: 'zh' });
  await api('sample.load', { language: 'zh' });
  const book = await startLateServer({ distDir: dist, seed: seedCourseBook });
  t.after(async () => {
    await browser.close();
    await sample.close();
    await book.close();
    await rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  /** A page of the sample library with the tour's offer put away. */
  async function openSample({ width = 1440, height = 900, theme = 'light', collapsed = false, selfGradeAdvance } = {}) {
    const opened = await openPage(browser, { server: sample }, { width, height, theme, selfGradeAdvance });
    await opened.page.goto(sample.url);
    await opened.page.locator('aside, nav').first().waitFor({ timeout: 30000 });
    const later = opened.page.getByText('以后再说', { exact: true });
    if (await later.count()) await later.first().click().catch(() => {});
    if (collapsed) await opened.page.locator('[data-tour="nav-collapse"]').first().click();
    return opened;
  }
  async function goTo(page, id) {
    await revealNavRow(page, id).catch(() => {});
    const row = page.locator(`[data-tour="nav-${id}"]`).first();
    if (await row.count()) await row.dispatchEvent('click');
    else await page.getByRole('button', { name: id === 'settings' ? '设置' : id, exact: true }).first().click();
    await pause(500);
    await settleAnimations(page).catch(() => {});
  }
  /** A fresh sample round, opened from the sidebar. */
  async function openRound({ mode = 'path', ...options } = {}) {
    await api('review.start', { deckId: 'sample-deck-patterns', mode, fresh: true });
    const opened = await openSample(options);
    await opened.page.getByRole('button', { name: /^回到题目/ }).first().click();
    await opened.page.locator('[data-tour="review-question"]').waitFor({ timeout: 30000 });
    await settleAnimations(opened.page).catch(() => {});
    return opened;
  }
  const currentCard = async () => {
    const snapshot = await api('snapshot');
    const run = snapshot.runs?.at(-1);
    return run ? { run, card: (await api('review.get', { runId: run.id }).catch(() => ({}))).card } : {};
  };
  const nextEnabled = (page) => page.locator('[data-usage="review.next"]:not([disabled])');
  const position = '[data-tour="review-question"] .question-meta > span:first-child > span:first-child';
  // The visible position also counts re-asks, when the progress bar can stay at its maximum.
  async function waitForReviewStep(page, previous, { allowAnswered = false } = {}) {
    await page.waitForFunction(({ position, previous, allowAnswered }) => {
      const marker = document.querySelector(position);
      const answered = allowAnswered && document.querySelector('[data-usage="review.next"]:not([disabled])')?.checkVisibility();
      return document.querySelector('.result-page')?.checkVisibility() ||
        (marker?.checkVisibility() && (marker.textContent.trim() !== previous || answered));
    }, { position, previous, allowAnswered }, { timeout: 30000 });
    await settleAnimations(page);
  }
  async function advanceReview(page) {
    const previous = await page.locator(position).innerText({ timeout: 15000 });
    await nextEnabled(page).first().click({ timeout: 15000 });
    await waitForReviewStep(page, previous);
  }
  /** Answer the card on screen; `wrong` picks a wrong option where there are options. */
  async function answer(page, { wrong = false, grade = '4' } = {}) {
    const { run, card } = await currentCard();
    if (!card) return null;
    if (await page.locator('.options .option').count()) {
      const live = (await api('deck.get', { id: card.deckId || run.deckId })).cards.find((item) => item.id === card.id);
      const option = live.options.find((item) => item.correct !== wrong) || live.options[0];
      await page.locator('.options .option', { hasText: option.text }).first().click();
      const submit = page.getByRole('button', { name: '提交答案' });
      if (await submit.count()) await submit.first().click();
      await page.locator('[data-usage="review.next"]:not([disabled])').waitFor({ timeout: 15000 });
      return card;
    }
    const blanks = page.locator('main input[type=text]:visible');
    if (await blanks.count()) {
      for (let k = 0; k < await blanks.count(); k++) await blanks.nth(k).fill(k ? 'Caretaker' : 'Originator');
      await page.getByRole('button', { name: /^(提交|检查|核对)/ }).first().click();
      await page.locator('[data-usage="review.next"]:not([disabled])').waitFor({ timeout: 15000 });
      return card;
    }
    await page.locator('[data-tour="review-question"]').focus();
    await page.keyboard.press('Space');
    await page.locator('.grade').first().waitFor({ timeout: 15000 });
    await settleAnimations(page).catch(() => {});
    const previous = await page.locator(position).innerText({ timeout: 15000 });
    await page.keyboard.press(grade);
    await waitForReviewStep(page, previous, { allowAnswered: true });
    return card;
  }
  /** Answer cards until one with options is on screen. */
  async function toQuiz(page) {
    for (let n = 0; n < 10; n++) {
      if (await page.locator('.options .option').count() && !await nextEnabled(page).count()) return;
      await answer(page);
      if (await nextEnabled(page).count()) await advanceReview(page);
    }
    assert.fail('no question with options in the sample round');
  }
  /** Answer cards until an unflipped flashcard is on screen (earlier subtests change which card a fresh round starts with). */
  async function toFlashcard(page) {
    for (let n = 0; n < 12; n++) {
      if (await page.locator('[data-usage="review.flip"]:visible').count() && !await nextEnabled(page).count()) return;
      await answer(page);
      if (await nextEnabled(page).count()) await advanceReview(page);
    }
    assert.fail('no flashcard in the sample round');
  }
  /** The review-book library: a question of a point, opened from the book, with one follow-up that holds inline code. */
  async function openFollowup({ width = 1440, height = 900 } = {}) {
    await book.api('focus.set', { course: (await import('./helpers/course-book-seed.mjs')).COURSE });
    const opened = await openPage(browser, book, { width, height });
    const { page } = opened;
    await page.goto(book.server.url);
    await page.locator('.course-header .outline-entry').first().click({ timeout: 30000 });
    await page.locator('.outline-book-line__open').click({ timeout: 30000 });
    await page.locator('.book-questions > summary').first().click({ timeout: 30000 });
    await page.locator('.book-questions [data-book-link="card"]').first().waitFor({ timeout: 30000 });
    const ref = (await book.api('course.book.open', {})).nodes[0].children[0].questions[0];
    const question = `怎么做到的 ${width}-${Date.now()}`;
    await book.api('card.followup.add', { ...ref, question, answer: '分三步：\n\n1. 先查 `ALIAS` 条目。\n2. 读到 `ALIAS` 后自动继续查，把 `VALUE` 里的 `ADDR` 带回来，`TTL` 没到期就用缓存。' });
    await page.locator('.book-questions [data-book-link="card"]').first().click();
    await page.locator('.review-return', { hasText: '回到复习全书' }).waitFor({ timeout: 30000 });
    const flip = page.locator('[data-usage="review.flip"][aria-label="翻面查看答案"]');
    if (await flip.count()) await flip.first().click();
    const explain = page.getByRole('button', { name: '讲解', exact: true });
    if (await explain.count() && await explain.getAttribute('aria-expanded') !== 'true') await explain.click();
    const item = page.locator('.followup-item', { hasText: question });
    await item.waitFor({ timeout: 30000 });
    if (!await item.evaluate((element) => element.open)) await item.locator('summary').click();
    await settleAnimations(page).catch(() => {});
    await pause(400);
    return { ...opened, item };
  }

  await t.test('the legend tooltips are not drawn until asked for, on any page', async () => {
    const { context, page, errors } = await openSample({ width: 2048, height: 1100, theme: 'dark' });
    try {
      for (const id of ['library', 'sources', 'generate', 'wrongbook', 'dashboard']) {
        await goTo(page, id);
        assert.deepEqual(await drawnThoughHidden(page), [], `${id}: nothing hidden or closed is drawn`);
      }
      // The legend still explains itself when asked: its tip opens on focus.
      await goTo(page, 'library');
      await page.locator('.map-legend [tabindex="0"]').first().focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await until(() => page.evaluate(() => document.querySelectorAll('.map-legend [role=tooltip]:popover-open').length === 1), 'one legend tip opens on keyboard focus', { timeoutMs: 5000 });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('a follow-up: inline code reads as text, and the actions under it line up', async () => {
    const { context, page, errors, item } = await openFollowup();
    try {
      const code = await item.locator('li code').first().evaluate((element) => {
        const style = getComputedStyle(element), text = getComputedStyle(element.closest('li'));
        return { border: parseFloat(style.borderTopWidth), height: element.getBoundingClientRect().height, line: parseFloat(text.lineHeight),
          size: parseFloat(style.fontSize), textSize: parseFloat(text.fontSize), background: style.backgroundColor };
      });
      assert.equal(code.border, 0, `inline code has no border (${JSON.stringify(code)})`);
      assert.ok(code.height <= code.line - 4, `it leaves room between lines (${JSON.stringify(code)})`);
      assert.ok(code.size < code.textSize, `and is a little smaller than the words around it (${JSON.stringify(code)})`);
      assert.notEqual(code.background, 'rgba(0, 0, 0, 0)', 'it still has its own tint');
      const actions = await wordBoxes(page, '.followup-tools button');
      assert.ok(actions.length >= 4, `the actions are drawn (${actions.map((a) => a.words)})`);
      for (const line of linesOf(actions)) {
        const mids = line.map((box) => box.textMid);
        assert.ok(Math.max(...mids) - Math.min(...mids) <= 1, `one line, one baseline: ${JSON.stringify(line.map((box) => [box.words, box.textMid]))}`);
      }
      assert.equal(linesOf(actions).length, 1, `at the 700px column all of them fit on one line (${JSON.stringify(actions.map((a) => [a.words, a.top]))})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('the practice toolbar is one row at the standard column, and two honest rows on a phone', async () => {
    const wide = await openFollowup();
    try {
      const buttons = await wordBoxes(wide.page, '.question-toolbar .question-tools > button, .question-toolbar .question-tools > .sh-popover-anchor > button, .question-toolbar .question-navigation button');
      assert.equal(linesOf(buttons).length, 1, `tools and paging share a row (${JSON.stringify(buttons.map((b) => [b.words, Math.round(b.top), Math.round(b.width)]))})`);
      assert.ok(buttons.every((b) => Math.round(b.height) === 40 && b.fontSize === 15), 'at their standard height and type size');
      assert.ok(!buttons.some((b) => b.words === '带学'), '带学 is reached through 帮我弄懂, not by a button of its own (#1752)');
      assert.ok(buttons.some((b) => b.words === '修题'), `修题 is on the toolbar (${JSON.stringify(buttons.map((b) => b.words))})`);
      // The two-character tools (the paging row's 完成 is not one of them).
      for (const short of buttons.filter((b) => b.words === '修题' || b.words === '提示')) assert.ok(short.width <= 78, `a two-character tool is not padded out (${JSON.stringify(short)})`);
      const left = await wideSideways(wide.page);
      assert.equal(left, 0, 'nothing runs sideways');
      assert.deepEqual(wide.errors, []);
    } finally { await wide.context.close(); }
    const phone = await openFollowup({ width: 420, height: 860 });
    try {
      const paging = await wordBoxes(phone.page, '.question-toolbar [data-usage="review.prev"], .question-toolbar [data-usage="review.next"]');
      assert.equal(linesOf(paging).length, 1, '上一题 and 下一题 stay on one line at 420');
      assert.equal(await wideSideways(phone.page), 0, 'nothing runs sideways at 420');
    } finally { await phone.context.close(); }
  });

  await t.test('in the middle of a round the toolbar is still one row, in the standard and the compact look', async () => {
    for (const craft of ['standard', 'refined']) {
      // Flashcard mode: the first card is a flashcard with no earlier grade to take back, so exactly the five tools and the paging are on the bar.
      const { context, page, errors } = await openRound({ mode: 'flashcard' });
      try {
        if (craft === 'refined') {
          await page.evaluate(() => window.localStorage.setItem('study-interface', JSON.stringify({ craft: 'refined' })));
          await page.reload();
          await page.getByRole('button', { name: /^回到题目/ }).first().click();
          await page.locator('[data-tour="review-question"]').waitFor({ timeout: 30000 });
        }
        await page.locator('[data-tour="review-question"]').focus();
        await page.keyboard.press('Space');
        await page.locator('.grade').first().waitFor({ timeout: 15000 });
        await settleAnimations(page).catch(() => {});
        await pause(400);
        assert.equal(await page.locator('.question-toolbar [data-usage="review.undo"]').count(), 0, `${craft}: nothing to take back on the first card`);
        const buttons = await wordBoxes(page, '.question-toolbar .question-tools > button, .question-toolbar .question-tools > .sh-popover-anchor > button, .question-toolbar .question-navigation button:not([data-usage="review.undo"])');
        assert.ok(buttons.some((b) => b.words === '下一题') && buttons.some((b) => b.words === '讲解'), `${craft}: five tools and 下一题 (${buttons.map((b) => b.words)})`);
        assert.equal(linesOf(buttons).length, 1, `${craft}: one row (${JSON.stringify(buttons.map((b) => [b.words, Math.round(b.top), Math.round(b.width)]))})`);
        const pair = buttons.filter((b) => b.words === '上一题' || b.words === '下一题');
        assert.ok(Math.abs(pair[0].width - pair[1].width) <= 1, `${craft}: 上一题 and 下一题 stay alike (${pair.map((b) => b.width)})`);
        const side = await page.locator('.question-toolbar .tool-help').evaluate((element) => getComputedStyle(element).paddingLeft);
        assert.equal(side, '8px', `${craft}: a tool keeps the bar's tight padding`);
        const hung = await hungAnchors(page);
        assert.ok(hung.every((a) => a.off <= 1), `${craft}: header tooltips are placed from where their buttons are (${JSON.stringify(hung)})`);
        const lefts = await wordBoxes(page, '.review-heading-links button');
        const title = await leftOfWords(page, '.review-page .sh-page-header__title');
        for (const line of linesOf(lefts)) {
          const first = Math.min(...line.map((box) => box.start));
          assert.ok(first >= title - 2, `${craft}: no header link starts left of the title (title ${title}, ${first}: ${line.map((b) => b.words)})`);
        }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
  });

  await t.test('the page header links and the 收起解析 under an answer line up with the text above them', async () => {
    const { context, page, errors } = await openFollowup();
    try {
      const title = await leftOfWords(page, '.review-page .sh-page-header__title');
      const links = await wordBoxes(page, '.review-heading-links button');
      for (const line of linesOf(links)) {
        const first = Math.min(...line.map((box) => box.start));
        assert.ok(Math.abs(first - title) <= 2, `each row of header links starts under the title (title ${title}, row ${first}: ${line.map((b) => b.words)})`);
      }
      const anchored = await hungAnchors(page);
      assert.ok(anchored.some((a) => a.cls.includes('review-place__anchor--link')), `the source link is on the header (${JSON.stringify(anchored)})`);
      assert.ok(anchored.every((a) => a.off <= 1), `a hung button's tooltip is placed from where the button is (${JSON.stringify(anchored)})`);
      const edge = await page.locator('.explanation-foot').first().evaluate((element) => element.getBoundingClientRect().left);
      const [fold] = await wordBoxes(page, '.explanation-foot button');
      assert.ok(Math.abs(fold.start - edge) <= 2, `收起解析 starts at the explanation's edge (${fold.start} vs ${edge})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('a first wrong answer shows one prompt at a time, and the explanation title stays under the question', async () => {
    const { context, page, errors } = await openRound();
    try {
      await toQuiz(page);
      await answer(page, { wrong: true });
      await until(() => page.evaluate(() => !!document.querySelector('.practice-tip, [data-testid="socratic-wrong-nudge"]')), 'a prompt after a wrong answer', { timeoutMs: 8000 });
      await pause(900);
      const showing = () => page.evaluate(() => ['.practice-tip', '[data-testid="socratic-wrong-nudge"]'].filter((query) => [...document.querySelectorAll(query)].some((element) => element.checkVisibility())));
      assert.deepEqual(await showing(), ['.practice-tip'], 'the first-use tip wins; the card asks nothing beside it');
      await page.locator('.practice-tip__ok').first().click();
      await pause(600);
      assert.deepEqual(await showing(), [], 'closing the tip does not make a second prompt appear');
      const sizes = await page.evaluate(() => ({ stem: parseFloat(getComputedStyle(document.querySelector('[data-tour="review-question"] .question')).fontSize),
        title: parseFloat(getComputedStyle(document.querySelector('.explanation > h3')).fontSize) }));
      assert.ok(sizes.title < sizes.stem, `the explanation's title is smaller than the question (${JSON.stringify(sizes)})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('a tip left on screen counts as read, so the next question does not draw it again', async () => {
    const { context, page, errors } = await openRound();
    try {
      await toQuiz(page);
      await answer(page, { wrong: true });
      await page.locator('.practice-tip').first().waitFor({ state: 'visible', timeout: 8000 });
      await pause(2300); // long enough on screen to count as seen
      await advanceReview(page); // on to the next question with the tip never closed
      await toQuiz(page);
      await answer(page, { wrong: true });
      await pause(900);
      assert.equal(await page.locator('.practice-tip:visible').count(), 0, 'the first-use tip was already seen');
      assert.ok(await page.locator('.explanation').first().isVisible(), 'the answer and its explanation stay');
      assert.ok(await page.locator('[data-usage="review.help"]').first().isVisible(), 'the tools under the question stay');
      // #1752 took the standing Socratic nudge off the card: the next question's own way to that help is inside 帮我弄懂, and the spent tip leaves it there.
      await page.locator('.question-toolbar [data-usage="review.help"]').click();
      await page.locator('[data-usage="review.socratic"]').first().waitFor({ state: 'visible', timeout: 8000 });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('no grade note leaves a single character on a line', async () => {
    for (const [width, height] of [[1440, 900], [1536, 730], [1280, 720]]) {
      const { context, page } = await openRound({ width, height });
      try {
        await toFlashcard(page);
        await page.locator('[data-tour="review-question"]').focus();
        await page.keyboard.press('Space');
        await waitForGradeIntervals(page, { timeoutMs: 15000 });
        await settleAnimations(page).catch(() => {});
        await pause(400);
        assert.equal(await page.locator('.grade .grade-gap').count(), 6, `${width}: all six grade notes are present`);
        assert.equal(await page.locator(GRADE_INTERVAL_SELECTOR).count(), 6, `${width}: all six interval tokens are rendered`);
        // Characters are grouped into lines by their vertical middle: the middle dot comes from another face and its box starts a little lower.
        const lonely = await page.evaluate(() => [...document.querySelectorAll('.grade .grade-gap')].map((note) => {
          const lines = [];
          const walker = document.createTreeWalker(note, 4);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            for (let at = 0; at < node.data.length; at++) {
              if (!node.data[at].trim()) continue;
              const range = document.createRange();
              range.setStart(node, at);
              range.setEnd(node, at + 1);
              const box = range.getBoundingClientRect(), middle = (box.top + box.bottom) / 2;
              const line = lines.find((entry) => Math.abs(entry.middle - middle) < 7);
              if (line) line.text += node.data[at]; else lines.push({ middle, text: node.data[at] });
            }
          }
          return lines.map((entry) => entry.text);
        }).filter((lines) => lines.length > 1 && (lines.some((line) => [...line].length < 2) || lines.some((line) => line.startsWith('\u00b7')))));
        assert.deepEqual(lonely, [], `${width}: every line of a grade note says more than one character`);
      } finally { await context.close(); }
    }
  });

  await t.test('after a round the quiet actions line up with the words above them', async () => {
    const { context, page, errors } = await openRound({ selfGradeAdvance: false });
    try {
      const result = page.locator('.result-page');
      for (let n = 0; n < 16 && !await result.isVisible(); n++) {
        await answer(page, { wrong: n === 1 });
        await advanceReview(page);
      }
      await result.waitFor({ timeout: 30000 });
      await pause(800);
      const undo = page.locator('.result-page .summary-actions [data-usage="review.undo"]');
      assert.equal(await undo.count(), 1, 'the last grade can be taken back on the result page');
      const [button] = await wordBoxes(page, '.result-page .summary-actions [data-usage="review.undo"]');
      // Measured against the words the learner reads above it, not against the row's box: a flush row hangs its own box outside the column.
      const edge = await leftOfWords(page, '.result-page .result-subtitle');
      assert.ok(Math.abs(button.start - edge) <= 2, `撤销上一题评分 starts under the words of the column (${button.start} vs ${edge})`);
      await page.setViewportSize({ width: 420, height: 860 });
      await pause(700);
      const quiet = await wordBoxes(page, '.result-page .summary-actions .sh-btn--quiet');
      const starts = linesOf(quiet).map((line) => Math.min(...line.map((box) => box.start)));
      assert.ok(Math.max(...starts) - Math.min(...starts) <= 2, `at 420 every line of quiet actions starts at one edge (${JSON.stringify(quiet.map((b) => [b.words, Math.round(b.start), Math.round(b.top)]))})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test("a setup notice's lone quiet action starts under its words", async () => {
    const { context, page, errors } = await openSample();
    try {
      await goTo(page, 'audio');
      const row = page.locator('main .sh-setup__actions').first();
      await row.waitFor({ timeout: 15000 });
      const [button] = await wordBoxes(page, 'main .sh-setup__actions > button:first-child');
      const edge = await row.evaluate((element) => element.getBoundingClientRect().left);
      assert.ok(Math.abs(button.start - edge) <= 2, `its words or icon start at the notice's text edge (${button.start} vs ${edge}: ${button.words})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('on a wide window the task page stands where every page stands, and header actions sit beside the title', async () => {
    const { context, page, errors } = await openSample({ width: 2048, height: 1100, theme: 'dark', collapsed: true });
    try {
      await goTo(page, 'sources');
      const there = await leftOfWords(page, 'main .page .sh-page-header__title');
      const row = await page.evaluate(() => {
        const title = document.querySelector('main .page .sh-page-header__title').getBoundingClientRect();
        const actions = document.querySelector('main .page .sh-page-header__actions').getBoundingClientRect();
        return { title: title.top, actions: actions.top };
      });
      assert.ok(Math.abs(row.actions - row.title) <= 8, `the actions start with the title (${JSON.stringify(row)})`);
      // A page with a back link and a header action: the course outline (its 掌握图谱). The review book keeps its actions in its own sticky bar.
      await goTo(page, 'outline');
      await page.locator('main .outline-header .sh-page-header__actions').waitFor({ timeout: 15000 });
      const led = await page.evaluate(() => {
        const top = (element) => (element ? Math.round(element.getBoundingClientRect().top) : null);
        const header = document.querySelector('main .sh-page-header__back').closest('.sh-page-header');
        return { back: top(header.querySelector('.sh-page-header__back')), title: top(header.querySelector('.sh-page-header__title')),
          actions: top(header.querySelector('.sh-page-header__actions')) };
      });
      assert.ok(led.title !== null && led.back !== null && led.title >= led.back, `under a back link the title stands below it (${JSON.stringify(led)})`);
      assert.ok(led.actions !== null && led.actions >= led.title - 8, `under a back link the actions are not lifted above the title (${JSON.stringify(led)})`);
      await goTo(page, 'tasks');
      const here = await leftOfWords(page, 'main .tc .sh-page-header__title');
      assert.ok(Math.abs(here - there) <= 2, `任务 starts where 资料 starts (${here} vs ${there})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('headings read as headings and long explanations keep a readable line', async () => {
    const { context, page, errors } = await openSample();
    try {
      await goTo(page, 'settings');
      await page.locator('.settings-nav__item[data-category="practice"]').click();
      await page.locator('.settings-subtitle').first().waitFor({ timeout: 15000 });
      const settings = await page.evaluate(() => ({
        weight: getComputedStyle(document.querySelector('.settings-page .settings-subtitle')).fontWeight,
        widest: Math.max(...[...document.querySelectorAll('.settings-pane .sh-hint')].filter((hint) => hint.checkVisibility()).map((hint) => hint.getBoundingClientRect().width)),
      }));
      assert.equal(settings.weight, '650', 'a group name in 设置 is drawn as a heading');
      assert.ok(settings.widest <= 36 * 16 + 1, `no explanation runs wider than the fields (${settings.widest}px)`);
      await goTo(page, 'generate');
      const legend = await page.locator('.generate-page fieldset > legend h2').first().evaluate((element) => ({ weight: getComputedStyle(element).fontWeight,
        ink: getComputedStyle(element).color, body: getComputedStyle(element.closest('.generate-page')).color }));
      assert.equal(legend.weight, '650', 'a section of the form is drawn as a heading');
      assert.equal(legend.ink, legend.body, `in the page's ink, not the dim ink of a caption (${JSON.stringify(legend)})`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  await t.test('the sample-question slider is in the app\'s ink and its link stands apart from the sentence', async () => {
    const { context, page, errors } = await openSample();
    try {
      await goTo(page, 'generate');
      await page.locator('.generate-more > summary').first().click();
      await page.locator('.generate-custom > summary').first().click();
      await page.locator('[data-tour="generate-reference"] summary').first().click();
      await page.locator('input[type="range"]').first().waitFor({ timeout: 15000 });
      const drawn = await page.evaluate(() => {
        const range = document.querySelector('[data-tour="generate-reference"] input[type="range"]');
        const body = range.closest('.generate-fold__body');
        const upload = [...body.querySelectorAll('button')].find((button) => button.innerText.includes('上传参考样题'));
        const note = [...body.querySelectorAll('small')].find((small) => small.innerText.includes('TXT'));
        const a = upload.getBoundingClientRect(), b = note.getBoundingClientRect();
        return { accent: getComputedStyle(range).accentColor, ink: getComputedStyle(document.querySelector('.generate-page')).color,
          gap: b.top >= a.bottom - 1 ? b.top - a.bottom : b.left - a.right };
      });
      assert.equal(drawn.accent, drawn.ink, `the slider is drawn in ink (${JSON.stringify(drawn)})`);
      assert.ok(drawn.gap >= 3, `the sentence does not stick to the link (${drawn.gap}px)`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
});

async function wideSideways(page) {
  return page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - window.innerWidth));
}
