/* global document window localStorage */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { StudyService } from '../lib/service.js';
import { openPage, settleAnimations, startLateServer, until } from '../scripts/qa/layout-late.mjs';
import { courseOutlineMaterial, materialsFingerprint } from '../lib/course-outline-book.js';
import { courseNotesMaterial } from '../lib/course-book.js';
import { buildOutlineIndex } from '../lib/course-outline-index.js';
import { groupSourcesByDocument } from '../lib/source-groups.js';
import { openCourseBook } from '../lib/course-book-files.js';
import { localDate } from '../lib/board-model.js';
import { addDays } from '../lib/crunch-plan.js';
import { COURSE, outlineLibrary } from './helpers/course-outline-library.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { bookModel } from './helpers/course-book-model.mjs';
import { switchOptions } from './helpers/runtime-switch.mjs';

/* Check the old book pin with written, outlined and material-only courses. Then open the grouped course entry on a fresh profile and
   visit each of its views at both widths and in both languages. Set BOOK_ENTRY_SHOTS to keep the screenshots. */

const seedWith = ({ outline: withOutline, notes: withNotes }) => async root => {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  const { sources, decks } = outlineLibrary();
  await service.store.update(state => {
    state.sources.push(...sources);
    state.decks.push(...decks);
    state.focus = { mode: 'class', course: COURSE, role: '', jd: '', targetTopics: [] };
    if (!withOutline) return;
    const lecture = key => groupSourcesByDocument(state.sources).find(item => item.sourceIds.includes(`document-l${key}-p1`)).key;
    const outline = { ...courseOutlineMaterial({ title: '总纲 · SA', course: COURSE, orderBasis: { codes: ['numbering'] }, fingerprint: materialsFingerprint(buildOutlineIndex(state, { course: COURSE }).allDocuments),
      nodes: [{ id: 'c1', title: 'Introduction', children: [{ id: 'what', title: 'What architects do', anchors: [`${lecture(1)}#0`] }, { id: 'who', title: 'Stakeholders and concerns', anchors: [`${lecture(1)}#1`] }] },
        { id: 'c2', title: 'Requirements', children: [{ id: 'fr', title: 'Functional requirements', anchors: [`${lecture(2)}#0`] }] }],
      other: { anchors: [] }, counts: { units: 3, leftover: 0, invalid: 0, repeated: 0 } }), createdAt: '2026-10-09T00:00:00.000Z' };
    state.sources.push(outline);
    if (!withNotes) return;
    const page = state.sources.find(source => source.id === 'document-l1-p1'), leaves = outline.courseOutline.nodes.flatMap(node => node.children);
    state.sources.push({ ...courseNotesMaterial({ title: '复习全书 · SA', course: COURSE, outlineId: outline.id, language: 'zh', papers: [], counts: {}, leaves: leaves.map(leaf => ({ id: leaf.id, title: leaf.title, anchors: leaf.anchors,
      body: { fingerprint: 'f'.repeat(16), points: [`${leaf.title} in one line [^1].`], explain: `About ${leaf.title} [^1].`, cites: [{ n: 1, sourceId: page.id, quote: page.text.slice(0, 40), start: 0, end: 40 }] } })) }),
      createdAt: '2026-10-09T01:00:00.000Z' });
    openCourseBook(state, {});
  });
  await service.dispose();
};

const sideways = page => page.evaluate(() => {
  const width = window.innerWidth;
  const wide = [...document.querySelectorAll('.book-page *, .outline-page *')].filter(element => element.getBoundingClientRect().right > width + 1).map(element => `${element.tagName.toLowerCase()}.${element.className}`).slice(0, 5);
  return { doc: document.documentElement.scrollWidth - width, wide };
});
const flat = overflow => overflow.doc <= 0 && overflow.wide.length === 0;
/** A learner whose saved main list included the old book entry. */
const openPinnedPage = async (...args) => {
  const opened = await openPage(...args);
  await opened.context.addInitScript(() => {
    localStorage.setItem('study-nav-order:v2', JSON.stringify({ main: ['book', 'library', 'sources', 'generate'] }));
  });
  return opened;
};
const pressBook = async page => { await (await revealNavRow(page, 'book')).click(); };

test('saved 复习全书 pin and the grouped 总纲 entry: written book, empty book with and without an outline (1280 and 420 px)', { timeout: 600000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { t.skip(`no Chromium to look with: ${String(error.message).split('\n')[0]}`); return; }
  const dist = await mkdtemp(join(tmpdir(), 'study-book-entry-dist-'));
  await buildPreview({ outdir: dist });
  const shots = process.env.BOOK_ENTRY_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  try {
    // 1. A written book.
    const written = await startLateServer({ distDir: dist, seed: seedWith({ outline: true, notes: true }) });
    try {
      for (const width of [1280, 420]) {
        const { page, errors, context } = await openPinnedPage(browser, written, { width, height: 900 });
        await page.goto(written.server.url);
        await pressBook(page);
        await page.locator('[data-book-point]').first().waitFor({ timeout: 30000 });
        assert.match(await page.locator('.book-page h1').innerText(), /复习全书 · SA/, `${width}px: the sidebar opened the book page`);
        // No exam date: 更多 › 期末一周 offers 设置考试日期 (no hint: it says what it is), and it opens the course settings.
        await page.locator('.book-bar__more').click();
        const link = page.getByRole('menuitem', { name: /^设置考试日期/ });
        await link.waitFor({ timeout: 30000 });
        assert.equal(await link.locator('.sh-menu__hint').count(), 0, `${width}px: no date, the item without a hint`);
        assert.equal(flat(await sideways(page)), true, `${width}px: nothing scrolls sideways`);
        await settleAnimations(page);
        if (shots) await page.screenshot({ path: join(shots, `book-no-date-${width}.png`) });
        await link.click();
        await page.locator('.course-settings').waitFor({ timeout: 30000 });
        assert.equal(await page.locator('.course-settings [aria-label="考试日期"]').count() > 0, true, `${width}px: the exam date is the first thing of the settings`);
        if (shots) await page.screenshot({ path: join(shots, `book-settings-${width}.png`) });
        await context.close();
        assert.deepEqual(errors, [], `${width}px: no console errors`);
      }
      // A date beyond the window: the line, no link.
      await written.api('course.save', { name: COURSE, exam: { date: addDays(localDate(), 60) } });
      for (const width of [1280, 420]) {
        const { page, context } = await openPinnedPage(browser, written, { width, height: 900 });
        await page.goto(written.server.url);
        await pressBook(page);
        await page.locator('[data-book-point]').first().waitFor({ timeout: 30000 });
        await page.locator('.book-bar__more').click();
        const settings = page.getByRole('menuitem', { name: /^前往设置/ });
        await settings.waitFor({ timeout: 30000 });
        assert.equal((await settings.locator('.sh-menu__hint').innerText()).trim(), '期末一周在考前 21 天开始', `${width}px: a date beyond the window`);
        assert.equal(await page.getByRole('menuitem', { name: /^设置考试日期/ }).count(), 0, `${width}px: no 设置考试日期 when the date is set`);
        if (shots) await page.screenshot({ path: join(shots, `book-far-date-${width}.png`) });
        await context.close();
      }
      // An exam inside the window: nothing to say.
      await written.api('course.save', { name: COURSE, exam: { date: addDays(localDate(), 10) } });
      const near = await openPinnedPage(browser, written, { width: 1280, height: 900 });
      await near.page.goto(written.server.url);
      await pressBook(near.page);
      await near.page.locator('[data-book-point]').first().waitFor({ timeout: 30000 });
      await near.page.locator('.book-bar__more').click();
      await near.page.getByRole('menuitem', { name: /^前往设置/ }).waitFor({ timeout: 30000 });
      assert.equal(await near.page.locator('[role="menu"] .sh-menu__hint', { hasText: '期末一周在考前' }).count(), 0, 'inside the window 更多 says nothing more');
      assert.equal(await near.page.getByRole('menuitem', { name: /^设置考试日期/ }).count(), 0);
      await near.context.close();
    } finally { await written.close(); }

    // 2. An outline without the book: offer to generate a reading sample in the reader.
    const outlined = await startLateServer({ distDir: dist, seed: seedWith({ outline: true, notes: false }) });
    try {
      for (const width of [1280, 420]) {
        const { page, errors, context } = await openPinnedPage(browser, outlined, { width, height: 900 });
        await page.goto(outlined.server.url);
        await pressBook(page);
        await page.locator('.book-page .sh-empty').waitFor({ timeout: 30000 });
        assert.match(await page.locator('.book-page .sh-empty').innerText(), /从现有资料生成一小段讲解/);
        assert.deepEqual(await page.locator('.book-page .sh-btn--primary').allTextContents(), ['先生成阅读样例']);
        assert.equal(flat(await sideways(page)), true, `${width}px: nothing scrolls sideways`);
        await settleAnimations(page);
        if (shots) await page.screenshot({ path: join(shots, `outline-intro-${width}.png`) });
        await context.close();
        assert.deepEqual(errors, [], `${width}px: no console errors`);
      }
    } finally { await outlined.close(); }

    // 3. No outline: the book still offers a reading sample.
    const bare = await startLateServer({ distDir: dist, seed: seedWith({ outline: false, notes: false }) });
    try {
      for (const width of [1280, 420]) {
        const { page, context } = await openPinnedPage(browser, bare, { width, height: 900 });
        await page.goto(bare.server.url);
        await pressBook(page);
        await page.locator('.book-page .sh-empty').waitFor({ timeout: 30000 });
        assert.deepEqual(await page.locator('.book-page .sh-btn--primary').allTextContents(), ['先生成阅读样例']);
        if (shots) await page.screenshot({ path: join(shots, `outline-none-${width}.png`) });
        await context.close();
      }
      // Fresh profiles always land on the material tree. The other course views can be visited without generating anything.
      for (const lang of ['zh', 'en']) for (const width of [1280, 420]) {
        const theme = width === 420 ? 'light' : 'dark';
        const { page, errors, context } = await openPage(browser, bare, { lang, theme, width, height: 900 });
        try {
          await page.goto(bare.server.url);
          const entry = await revealNavRow(page, 'outline');
          assert.equal(await page.locator('[data-tour="nav-book"], [data-tour="nav-skeleton"], [data-tour="nav-graph"]').count(), 0);
          await entry.click();
          const tree = page.locator('.outline-tree').first();
          await tree.waitFor();
          const title = lang === 'en' ? 'Course outline' : '总纲';
          assert.ok((await page.locator('.outline-header h1').innerText()).includes(title));
          const nav = page.getByRole('navigation', { name: lang === 'en' ? 'Course views' : '课程视图' });
          assert.deepEqual(await nav.getByRole('button').allTextContents(), lang === 'en'
            ? ['Review book', 'Knowledge outline', 'Knowledge graph'] : ['复习全书', '知识骨架', '知识图谱']);
          assert.equal(flat(await sideways(page)), true);
          if (shots) {
            await page.mouse.move(width - 2, 2);
            await settleAnimations(page);
            await page.screenshot({ path: join(shots, `course-views-${lang}-${width}.png`) });
          }
          for (const [id, back] of [['book', '.book-header .sh-page-header__back'], ['skeleton', '[data-usage="skeleton.open-outline"]'], ['graph', '[data-usage="graph.open-outline"]']]) {
            await nav.locator(`[data-usage="outline.open-${id}"]`).click();
            await page.locator(back).click();
            await tree.waitFor();
            assert.ok((await page.locator('.outline-header h1').innerText()).includes(COURSE));
          }
          assert.deepEqual(errors, []);
        } finally { await context.close(); }
      }
    } finally { await bare.close(); }
  } finally { await browser.close(); }
});

test('a new student with a four-page lecture can cancel or generate a bounded reading sample from home without questions', { timeout: 300000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { t.skip('Chromium unavailable: ' + String(error.message).split('\n')[0]); return; }
  t.after(() => browser.close());
  scrubProcessEnv();
  const base = await mkdtemp(join(tmpdir(), 'study-first-book-browser-'));
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const dist = join(base, 'dist');
  await buildPreview({ outdir: dist });
  for (const [lang, width, theme, start, confirm, cancel] of [
    ['zh', 1280, 'dark', '先生成阅读样例', '生成阅读样例', '取消'],
    ['zh', 420, 'light', '先生成阅读样例', '生成阅读样例', '取消'],
    ['en', 420, 'light', 'Start with a reading sample', 'Generate sample', 'Cancel'],
  ]) {
    const fixture = `${lang}-${width}`, root = join(base, `library-${fixture}`), fake = bookModel();
    await mkdir(root, { recursive: true });
    const service = new StudyService(root, { language: lang, complete: fake.complete, ...switchOptions('runtime', { complete: fake.complete, paths: [] }) });
    const pages = outlineLibrary().sources.filter(source => source.document?.materialId === 'document-l1').slice(0, 4)
      .map(source => ({ ...source, document: { ...source.document, totalPages: 4 } }));
    await service.store.update(state => { state.sources.push(...pages); state.focus = { mode: 'class', course: COURSE }; });
    const server = await createPreviewServer({ libraryRoot: root, home: join(base, `home-${fixture}`), port: 0, model: fake.complete, distDir: dist });
    try {
      const height = width === 420 ? 667 : 900;
      const { page, context, errors } = await openPage(browser, { server }, { lang, theme, width, height });
      try {
        // The preview host has no native agent executor. Run these calls through the real library service with a controlled executor.
        const actions = new Set(['snapshot', 'generation.courseBook.build', 'course.book.open', 'course.book.revision']);
        await page.route('**/api/call', async route => {
          const { action, args } = route.request().postDataJSON();
          if (!actions.has(action)) return route.continue();
          try { return route.fulfill({ json: { ok: true, value: await service.call(action, args) } }); }
          catch (error) { return route.fulfill({ status: 400, json: { ok: false, error: error.message, code: error.code } }); }
        });
        await page.goto(server.url);
        const homeEntry = page.locator('.frl-step[data-step="deck"] [data-first-run="read-book"]');
        await homeEntry.waitFor({ timeout: 30000 });
        await settleAnimations(page);
        const readBox = await homeEntry.boundingBox();
        assert.ok(readBox.y >= 0 && readBox.y + readBox.height <= height, `${fixture}: reading is visible without scrolling`);
        if (process.env.BOOK_ENTRY_SHOTS) {
          await mkdir(process.env.BOOK_ENTRY_SHOTS, { recursive: true });
          await page.screenshot({ path: join(process.env.BOOK_ENTRY_SHOTS, `first-read-home-${fixture}.png`) });
        }
        assert.equal(await page.locator('[data-first-run="generate"]').count(), 1, 'the question route remains');
        assert.equal(await homeEntry.innerText(), lang === 'en' ? 'Read first' : '先读讲解');
        await homeEntry.focus();
        await page.keyboard.press('Enter');
        const book = page.locator('.book-page');
        await book.getByRole('button', { name: start, exact: true }).click();
        const sheet = page.locator('dialog[data-book-first-read]');
        const confirmButton = sheet.getByRole('button', { name: confirm, exact: true });
        await until(() => confirmButton.isEnabled(), 'the local usage estimate arrives');
        assert.match(await sheet.innerText(), lang === 'en' ? /up to 2 knowledge points.*read the course materials/s : /最多 2 个知识点.*读取课程资料/s);
        const snapshot = () => service.call('snapshot', { uiLanguage: lang });
        assert.equal((await snapshot()).jobs.filter(job => job.type === 'course-book-build').length, 0);
        await sheet.getByRole('button', { name: cancel, exact: true }).click();
        await sheet.waitFor({ state: 'hidden' });
        assert.equal(fake.calls.length, 0, 'viewing and cancelling the estimate never calls the model');

        await book.getByRole('button', { name: start, exact: true }).click();
        await confirmButton.click();
        await book.getByText(/explained for a beginner/).first().waitFor({ timeout: 90000 });
        assert.equal(await book.getByRole('button', { name: start, exact: true }).count(), 0);
        assert.ok(new Set(fake.of('write').map(call => call.data.point.title)).size <= 2);
        const result = await snapshot();
        assert.equal(result.decks.length, 0);
        assert.equal(result.drafts.length, 0);
        assert.deepEqual(errors, []);
        assert.equal(flat(await sideways(page)), true);
      } finally { await context.close(); }
    } finally { await server.close(); await service.dispose(); }
  }
});
