/* global localStorage, document, innerWidth, getComputedStyle */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { build } from 'esbuild';
import { StudyService } from '../lib/service.js';
import { emptyState } from '../lib/store.js';
import { ROUND_SIZE_LIMITS } from '../lib/practice-settings.js';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { buildPreview } from '../scripts/build.mjs';
import { shimJsxRuntime } from '../scripts/host-react.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { holdActions, settleAnimations, until } from '../scripts/qa/layout-late.mjs';

/* #1010 in a real browser, at 1280 and 420 px, in zh and en: never opened, the home start button sends the same review.start as ever (one click); opened, the
   popover starts a 10-question 错题 round, the round holds exactly the ten wrong questions, the choice comes back the next time (per course), a chapter limits the round,
   「设为默认」 shows the same number in 设置 › 练习, the bounds are the backend's, the popover works by keyboard and stays inside the window, and the result page
   offers it beside its next-round button. STUDYHUB_SHOTS=<folder> keeps screenshots. */

const RUNS = [['zh', 1280, 800], ['zh', 420, 900], ['en', 420, 900]];
const make = (id, topic, extra = {}) => ({ id, kind: 'quiz', topic, objective: 'Recall', prompt: `Question ${id}?`, hint: 'Think.', explanation: `Explanation ${id}.`, misconception: `Misconception ${id}.`, citations: [],
  options: [{ id: 'a', text: 'yes', correct: true, explanation: 'Right.' }, { id: 'b', text: 'no', correct: false, explanation: 'Wrong.' }], ...extra });
const PAST = '2026-10-01T00:00:00Z';
const WORDS = {
  zh: { noDue: /没有到期/, setup: '本轮设置', mixed: '混合', due: '到期', fresh: '新题', wrong: '错题', chapter: '只练某章', whole: '整个范围', start: '开始本轮', makeDefault: '设为默认', end: /到此为止…/, confirm: '到此为止，看结果' },
  en: { noDue: /are due now/, setup: 'This round', mixed: 'Mixed', due: 'Due', fresh: 'New', wrong: 'Mistakes', chapter: 'One chapter only', whole: 'The whole range', start: 'Start this round', makeDefault: 'Make default', end: /Stop here…/, confirm: 'Stop and see the result' },
};

async function serve(t, { split = false } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'round-setup-browser-'));
  let browser, server;
  t.after(async () => { await browser?.close(); await server?.close(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const service = new StudyService(join(root, 'library'));
  const attempts = [], cards = [];
  for (let n = 0; n < 12; n++) { cards.push(make(`weak${n}`, 'Weak chapter')); attempts.push({ deckId: 'rs', quiz_id: `weak${n}`, grade: 1, timestamp: PAST }); }
  for (let n = 0; n < 3; n++) { cards.push(make(`due${n}`, 'Due chapter', { review: { repetitions: 2, interval_days: 3, ease: 2.5, due_at: PAST } })); attempts.push({ deckId: 'rs', quiz_id: `due${n}`, grade: 4, timestamp: PAST }); }
  for (let n = 0; n < 15; n++) cards.push(make(`new${n}`, 'New chapter'));
  await service.store.update((s) => { Object.assign(s, { ...emptyState(), decks: [{ id: 'rs', title: 'Round setup', course: 'Course', cards }], attempts, focus: { mode: 'class', course: 'Course' } }); });
  await service.dispose();
  const distDir = join(root, 'dist');
  if (!split) await buildPreview({ outdir: distDir });
  // With a model ready the home's paper card is the day's practice, which is where 开始今日学习 and 本轮设置 stand (#1751).
  server = await createPreviewServer({ libraryRoot: join(root, 'library'), home: join(root, 'home'), port: 0, model: createFakeModel({ latencyMs: 20 }), distDir });
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return null; }
  return { server, browser, distDir };
}

const starts = (page) => { const list = []; page.on('request', (request) => { if (request.method() === 'POST' && request.url().endsWith('/api/call')) { const body = JSON.parse(request.postData() || '{}'); if (body.action === 'review.start') { const { uiLanguage: _language, ...args } = body.args; list.push(args); } } }); return list; };
const panel = (page) => page.locator('.round-setup__panel');
const openPopover = async (page) => { await page.locator('[data-usage="round.setup"]').first().click(); await panel(page).waitFor(); };
const lastRun = async (server) => { const runs = (await previewCall(server, 'export', {})).runs; return runs.at(-1); };
const idsOf = (run) => run.entries.map((entry) => entry.card.id);
const pressed = (page, name) => panel(page).getByRole('button', { name, exact: true }).getAttribute('aria-pressed');
const geometry = (page) => page.evaluate(() => {
  const box = document.querySelector('.round-setup__panel')?.getBoundingClientRect();
  return { overflow: document.documentElement.scrollWidth - innerWidth, inside: box ? box.left >= -1 && box.right <= innerWidth + 1 : null };
});
const chapterGeometry = (page) => page.evaluate(() => {
  const anchor = document.querySelector('[data-usage="round.setup"][aria-expanded="true"]');
  const panel = document.querySelector('.round-setup__panel');
  const trigger = document.querySelector('.round-setup__panel [role="combobox"]');
  const popup = document.querySelector('.sh-pop__popup:not([data-closed])');
  const list = popup?.querySelector('[role="listbox"]');
  return { anchor: anchor?.getBoundingClientRect().toJSON() ?? null, placement: panel?.dataset.placement ?? null,
    panel: panel?.getBoundingClientRect().toJSON() ?? null, trigger: trigger?.getBoundingClientRect().toJSON() ?? null,
    list: list?.getBoundingClientRect().toJSON() ?? null, anchorWidth: popup ? getComputedStyle(popup).getPropertyValue('--anchor-width') : null };
});

test('the chapter picker opens on the first click, and the home reads the plan of the day before it offers the picker (#1901, #1751)', async (t) => {
  const served = await serve(t, { split: true });
  if (!served) return;
  const { server, browser, distDir } = served;
  // The normal preview is one script. Serve a split bundle of the same entry to delay the optional Select chunk independently.
  const { outputFiles } = await build({ entryPoints: ['ui/dev.jsx'], outdir: distDir, entryNames: 'app', format: 'esm', splitting: true,
    platform: 'browser', bundle: true, write: false, plugins: [shimJsxRuntime] });
  const files = new Map(outputFiles.map(file => [basename(file.path), file.text]));
  for (const [width, height] of [[1280, 800], [420, 900]]) {
    await t.test(`${width} px`, async (t) => {
      const context = await browser.newContext({ viewport: { width, height }, locale: 'en-US' });
      const chunk = Promise.withResolvers();
      const trace = process.env.STUDYHUB_ROUND_TRACE;
      let tracing = false, home, page;
      try {
        page = await context.newPage();
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
        if (trace) {
          await context.tracing.start({ screenshots: true, snapshots: true });
          tracing = true;
        }
        await page.addInitScript(() => { localStorage.setItem('study-ui-language', 'en'); });
        home = await holdActions(page, ['daily.plan.get']);
        await page.route('**/app.js', route => route.fulfill({ contentType: 'text/javascript', body: 'import("/split/app.js")' }));
        await page.route('**/app.css', route => route.fulfill({ contentType: 'text/css', body: files.get('app.css') }));
        await page.route('**/split/*.js', async route => {
          const name = basename(new URL(route.request().url()).pathname);
          if (name.startsWith('select-impl-')) await chunk.promise;
          await route.fulfill({ contentType: 'text/javascript', body: files.get(name) });
        });

        await page.goto(server.url);
        // Hold the viewport at its scroll position so Chromium's scroll anchoring cannot hide the late layout change.
        await page.addStyleTag({ content: 'html, .study-app { overflow-anchor: none; }' });
        // The plan cannot arrive above an open picker any more: the paper card holds its slot while the plan is read, with nothing to press on it yet.
        await page.locator('.today-card[aria-busy="true"]').waitFor({ timeout: 30000 });
        assert.equal(await page.locator('[data-usage="round.setup"]').count(), 0, 'no picker to open while the plan is still being read');
        assert.equal(home.seen('daily.plan.get'), true, 'the daily plan request is held');
        home.release('daily.plan.get');
        await openPopover(page);
        // The chapter list is an optional chunk: the first click must open the popover and hold until it arrives.
        const trigger = panel(page).getByRole('combobox', { name: WORDS.en.chapter });
        await trigger.click({ timeout: 10000 });
        assert.equal(await trigger.getAttribute('aria-busy'), 'true', 'the loading trigger held onto the first click');
        chunk.resolve();
        const option = page.getByRole('option', { name: 'New chapter' });
        // Base UI is fetched and parsed on demand after chunk.resolve() under 6x CPU throttling.
        await option.waitFor({ timeout: 15000 });
        await settleAnimations(page);
        const boxes = await chapterGeometry(page);
        if (trace) t.diagnostic(`Picker: ${JSON.stringify(boxes)}`);
        assert.ok(boxes.list?.width > 0 && boxes.list.height > 0 && parseFloat(boxes.anchorWidth) > 0,
          'the list has a measured anchor and size');
        assert.ok(boxes.list.top >= 0 && boxes.list.bottom <= height && boxes.list.left >= 0 && boxes.list.right <= width,
          'the list stays within the viewport');
        const { x, y, width: optionWidth, height: optionHeight } = await option.boundingBox();
        // A learner cannot click an off-screen option. Use its current coordinates without auto-scrolling it into view.
        await page.mouse.click(x + optionWidth / 2, y + optionHeight / 2);
        assert.match(await trigger.textContent(), /New chapter/);
      } catch (error) {
        if (page) t.diagnostic(`Chapter picker geometry: ${JSON.stringify(await chapterGeometry(page).catch(() => null))}`);
        throw error;
      } finally {
        chunk.resolve();
        home?.release('daily.plan.get');
        try {
          if (tracing) await context.tracing.stop({ path: join(dirname(trace), `${basename(trace, extname(trace))}-${width}.zip`) });
        } finally { await context.close(); }
      }
    });
  }
});

async function pickChapter(page, name) {
  await panel(page).getByRole('combobox').click();
  try {
    await page.getByRole('option', { name }).click({ timeout: 10000 });
  } catch (error) {
    const boxes = await chapterGeometry(page).catch(() => null);
    throw new Error(`the chapter option could not be picked (${JSON.stringify(boxes)}): ${error.message}`, { cause: error });
  }
}
async function chooseMore(page, name) {
  await page.locator('.review-more-trigger').click();
  await page.getByRole('menuitem', { name }).click();
}
// The choice is remembered once the round has started, in the background: wait for it.
async function lastRounds(server, expected) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const found = (await previewCall(server, 'export', {})).settings.practice?.lastRounds;
    if (JSON.stringify(found) === JSON.stringify(expected)) return found;
    await new Promise((done) => setTimeout(done, 100));
  }
  return (await previewCall(server, 'export', {})).settings.practice?.lastRounds;
}
async function openSettingsPractice(page) {
  if (!(await page.locator('.sidebar').count())) { await page.locator('.nav-menu-toggle').click(); await page.locator('.nav-drawer .sidebar').waitFor(); }
  await page.locator('[data-tour="nav-settings"]').first().click();
  await page.locator('.settings-nav [data-category="practice"]').click();
  await page.locator('input[name="roundSize"]').waitFor({ state: 'attached' });
}

test('本轮设置: never opened it changes nothing; opened, a 10-question 错题 round, the last choice, a chapter, 设为默认 and the bounds', { timeout: 900000 }, async (t) => {
  const served = await serve(t);
  if (!served) return;
  const { server, browser } = served;
  const shots = process.env.STUDYHUB_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  for (const [lang, width, height] of RUNS) {
    const where = `${lang} ${width}px`, words = WORDS[lang];
    for (const open of (await previewCall(server, 'snapshot', {})).runs || []) await previewCall(server, 'review.end', { runId: open.id });
    await previewCall(server, 'settings.practice.reset', {});
    await previewCall(server, 'settings.practice.set', { patch: { autopilot: false, debrief: false } });
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage(), errors = [], sent = starts(page);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.addInitScript((language) => { localStorage.setItem('study-ui-language', language); }, lang);
    await page.goto(server.url);

    /* 1. Never opened: one click on the start button, and review.start gets exactly the arguments it always got. */
    await page.locator('[data-usage="home.start"]').first().waitFor();
    await page.locator('[data-usage="home.start"]').first().click();
    await page.locator('.question-card').waitFor({ timeout: 30000 });
    assert.deepEqual(sent, [{ mode: 'path', course: 'Course', daily: true }], `${where}: the plain start sends the plain arguments, once`);
    assert.equal((await lastRun(server)).entries.length, 20, `${where}: the day's round is the setting's 20`);
    await previewCall(server, 'review.end', { runId: (await lastRun(server)).id });
    sent.length = 0;
    await page.goto(server.url);

    /* 2. Opened: 10 questions, 错题 only. The panel is inside the window and says what each range is. */
    await openPopover(page);
    assert.deepEqual(await geometry(page).then((g) => ({ overflow: g.overflow <= 0, inside: g.inside })), { overflow: true, inside: true }, `${where}: the popover fits the window`);
    assert.equal(await pressed(page, words.mixed), 'true', `${where}: opens on the mixed day`);
    assert.equal(await panel(page).locator('input[name="round-size"]').inputValue(), '20', `${where}: the size is the setting's`);
    assert.equal(await panel(page).getByText(words.wrong, { exact: true }).count() > 0, true);
    if (shots) await page.screenshot({ path: join(shots, `round-setup-${lang}-${width}-open.png`) });
    await panel(page).getByRole('button', { name: '10', exact: true }).click();
    await panel(page).getByRole('button', { name: words.wrong, exact: true }).click();
    const late = lang === 'en' ? await holdActions(page, ['snapshot']) : null;
    try {
      await panel(page).locator('[data-usage="round.setup.start"]').click();
      await page.locator('.question-card').waitFor({ timeout: 30000 });
      assert.deepEqual(sent, [{ mode: 'path', course: 'Course', daily: true, fresh: true, size: 10, only: 'wrong' }], `${where}: the changed choice, nothing more`);
      const wrongRun = await lastRun(server);
      assert.equal(wrongRun.entries.length, 10, `${where}: a round of ten`);
      assert.ok(idsOf(wrongRun).every((id) => id.startsWith('weak')), `${where}: wrong questions only`);
      assert.match(await page.locator('.question-card .question').first().innerText(), /Question weak\d+\?/, `${where}: the page shows one of them`);
      assert.deepEqual(await lastRounds(server, { Course: { size: 10, range: 'wrong' } }), { Course: { size: 10, range: 'wrong' } }, `${where}: the choice is kept for the course`);
      assert.equal((await previewCall(server, 'export', {})).settings.practice.roundSize ?? 20, 20, `${where}: the default is untouched`);

      /* 3. The result page offers it beside its next-round button, with the course's last choice. */
      await chooseMore(page, words.end);
      await page.locator('.round-end-confirm').getByRole('button', { name: words.confirm }).click();
      await page.locator('.result-page').waitFor({ timeout: 30000 });
      sent.length = 0;
      await openPopover(page);
      if (late) {
        assert.equal(late.seen('snapshot'), true);
        assert.equal(await pressed(page, words.mixed), 'true', `${where}: opens before the saved choice reaches the browser`);
      }
    } finally {
      late?.release('snapshot');
    }
    assert.equal(await panel(page).locator('.round-setup__form').count(), 1);
    await panel(page).getByRole('button', { name: words.wrong, exact: true, pressed: true }).waitFor({ timeout: 10000 });
    assert.equal(await panel(page).locator('input[name="round-size"]').inputValue(), '10');
    if (shots) await page.screenshot({ path: join(shots, `round-setup-${lang}-${width}-result.png`) });
    await panel(page).getByRole('button', { name: words.due, exact: true }).click();
    await panel(page).locator('[data-usage="round.setup.start"]').click();
    await page.locator('.question-card').waitFor({ timeout: 30000 });
    assert.deepEqual(sent, [{ mode: 'path', course: 'Course', daily: true, fresh: true, size: 10, only: 'due' }], `${where}: the result page's popover starts the course's next round with the choice`);
    const dueRun = await lastRun(server);
    assert.deepEqual(idsOf(dueRun).sort(), ['due0', 'due1', 'due2'], `${where}: the three due questions (fewer than the size)`);
    // The round starts before its per-course preference is stored. A reload can cancel the in-flight write.
    const dueChoice = { Course: { size: 10, range: 'due' } };
    assert.deepEqual(await lastRounds(server, dueChoice), dueChoice, `${where}: the due choice was saved before reload`);
    await previewCall(server, 'review.end', { runId: dueRun.id });

    /* 4. Home again: the popover opens on what was chosen last; a chapter limits the round; going back to the defaults forgets the choice. */
    await page.goto(server.url);
    await openPopover(page);
    assert.equal(await pressed(page, words.due), 'true', `${where}: prefilled with the last choice`);
    assert.equal(await panel(page).locator('input[name="round-size"]').inputValue(), '10');
    await pickChapter(page, 'New chapter');
    assert.equal(await panel(page).isVisible(), true, `${where}: choosing a chapter does not close the popover`);
    // 到期 inside a chapter with nothing due: the refusal is said in the open popover, nothing is remembered, and a second press is not needed to see it.
    await panel(page).getByRole('combobox').filter({ hasText: 'New chapter' }).waitFor();
    await panel(page).getByRole('button', { name: words.due, exact: true, pressed: true }).waitFor();
    sent.length = 0;
    await panel(page).locator('[data-usage="round.setup.start"]').click();
    await panel(page).locator('[role="alert"]').waitFor();
    assert.match(await panel(page).locator('[role="alert"]').innerText(), words.noDue, `${where}: the refusal is shown`);
    assert.equal(await panel(page).isVisible(), true, `${where}: the popover stays open on a refusal`);
    assert.equal(await page.locator('.question-card').count(), 0, `${where}: no round started`);
    assert.equal(sent.length, 1, `${where}: one request, no retry`);
    assert.deepEqual((await previewCall(server, 'export', {})).settings.practice.lastRounds, { Course: { size: 10, range: 'due' } }, `${where}: the refused choice is not remembered`);
    await panel(page).getByRole('button', { name: words.mixed, exact: true }).click();
    sent.length = 0;
    await panel(page).locator('[data-usage="round.setup.start"]').click();
    await page.locator('.question-card').waitFor({ timeout: 30000 });
    assert.deepEqual(sent, [{ mode: 'path', scope: [{ deckId: 'rs', topic: 'New chapter' }], fresh: true, size: 10 }], `${where}: a chapter is the scope, with its size`);
    const chapterRun = await lastRun(server);
    assert.equal(chapterRun.entries.length, 10);
    assert.ok(idsOf(chapterRun).every((id) => id.startsWith('new')), `${where}: that chapter's questions only`);
    await previewCall(server, 'review.end', { runId: chapterRun.id });

    /* 5. 设为默认 writes 设置 › 练习's own number; the popover and the settings page show the same one. */
    await page.goto(server.url);
    await openPopover(page);
    assert.equal(await panel(page).getByRole('button', { name: words.makeDefault }).count(), 1, `${where}: the remembered 10 differs from the default 20, so it can be made the default`);
    const input = panel(page).locator('input[name="round-size"]');
    await input.fill('15');
    await panel(page).getByRole('button', { name: words.makeDefault }).click();
    await page.waitForFunction(() => !document.querySelector('.round-setup__default'));
    assert.equal((await previewCall(server, 'export', {})).settings.practice.roundSize, 15, `${where}: saved through settings.practice.set`);
    await page.keyboard.press('Escape');
    await openSettingsPractice(page);
    assert.equal(await page.locator('input[name="roundSize"]').inputValue(), '15', `${where}: 设置 › 练习 shows the same number`);
    assert.match(await page.locator('[role="combobox"]').filter({ hasText: '15' }).first().innerText(), /15/);
    if (shots) await page.screenshot({ path: join(shots, `round-setup-${lang}-${width}-settings.png`) });

    /* 6. The bounds are the backend's; the keyboard works; nothing scrolls sideways. */
    await page.goto(server.url);
    await openPopover(page);
    const start = panel(page).locator('[data-usage="round.setup.start"]');
    for (const bad of [ROUND_SIZE_LIMITS.min - 1, ROUND_SIZE_LIMITS.max + 1, '']) {
      await panel(page).locator('input[name="round-size"]').fill(String(bad));
      assert.equal(await start.isDisabled(), true, `${where}: ${JSON.stringify(bad)} cannot start a round`);
      assert.equal(await panel(page).locator('[role="alert"]').count(), 1, `${where}: and the field says why`);
    }
    for (const good of [ROUND_SIZE_LIMITS.min, ROUND_SIZE_LIMITS.max]) {
      await panel(page).locator('input[name="round-size"]').fill(String(good));
      assert.equal(await start.isDisabled(), false, `${where}: ${good} can`);
    }
    assert.ok((await geometry(page)).overflow <= 0, `${where}: no sideways scroll with the popover open`);
    await page.keyboard.press('Escape');
    assert.equal(await panel(page).count(), 0, `${where}: Escape closes it`);
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-usage')), 'round.setup', `${where}: and focus is back on its button`);
    await page.keyboard.press('Enter');
    await panel(page).waitFor();
    assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.round-setup__panel')), true, `${where}: Enter opens it with focus inside`);

    if (lang === 'en') await t.test('a late snapshot preserves custom text and range after an edit', async () => {
      const editSnapshot = await holdActions(page, ['snapshot']);
      try {
        const size = panel(page).locator('input[name="round-size"]');
        await size.fill('17');
        await panel(page).getByRole('button', { name: words.fresh, exact: true }).click();
        const makeDefault = panel(page).getByRole('button', { name: words.makeDefault });
        await makeDefault.waitFor();
        await previewCall(server, 'settings.practice.set', { patch: { roundSize: 17, lastRounds: { Course: { size: 30, range: 'wrong' } } } });
        await until(() => editSnapshot.seen('snapshot'), 'a refresh after editing the open popover', { timeoutMs: 10000 });
        editSnapshot.release('snapshot');
        // Once the input's own value becomes the default, the fresh snapshot removes this button.
        await makeDefault.waitFor({ state: 'detached', timeout: 10000 });
        assert.equal(await size.inputValue(), '17');
        assert.equal(await pressed(page, words.fresh), 'true');
      } finally {
        editSnapshot.release('snapshot');
      }
    });
    // The one refusal above (the browser logs a 400 for it) is the only console error.
    assert.equal(errors.filter((error) => /status of 400/.test(error)).length, 1, `${where}: the one refused request`);
    assert.deepEqual(errors.filter((error) => !/status of 400/.test(error)), [], `${where}: no page errors`);
    await context.close();
  }
});
