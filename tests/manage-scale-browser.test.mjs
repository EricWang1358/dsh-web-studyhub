/* global document -- focus checks run in Chromium */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { buildPreview } from '../scripts/build.mjs';
import { focusByKeyboard, launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { openPage, startLateServer, until } from '../scripts/qa/layout-late.mjs';
import { confirmStart } from '../scripts/qa/confirm-start.mjs';
import { openManagePage, openQaPage } from '../scripts/qa/nav-reveal.mjs';
import { seedLibrary } from '../scripts/qa/perf-seed.mjs';

const ROW = '.manage-cards .manage-card';
const promptOf = row => row.locator('.manage-card__prompt');
const hasFocus = element => element.evaluate(node => node.contains(document.activeElement));

test('Manage keeps the deck order and keyboard path as it draws more cards', { timeout: 180_000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  const distDir = await mkdtemp(join(tmpdir(), 'manage-scale-dist-'));
  t.after(async () => {
    await browser.close();
    await rm(distDir, { recursive: true, force: true, maxRetries: 10 });
  });
  await buildPreview({ outdir: distDir });
  for (const config of [{ width: 1440, lang: 'zh', theme: 'dark' }, { width: 420, lang: 'en', theme: 'light' }]) {
    await t.test(config.lang + ' at ' + config.width + ' px', async t => {
      const running = await startLateServer({ distDir, lang: config.lang, seed: root =>
        seedLibrary(root, { sources: 4, decks: 2, cards: 504, runs: 0, attempts: 0, courses: 1, largeSources: 0 }) });
      t.after(() => running.close());
      const { context, page, errors } = await openPage(browser, running, config);
      const en = config.lang === 'en';
      try {
        await page.goto(running.server.url);
        await openManagePage(page);
        const title = (await page.locator('.manage-page h1').innerText()).trim();
        const snapshot = await running.api('snapshot');
        const entry = snapshot.decks.find(deck => deck.title === title);
        assert.ok(entry, 'the Manage route identifies the actual opened deck');
        const deck = await running.api('deck.get', { id: entry.id });
        const rows = page.locator(ROW);
        const size = expected => until(async () => await rows.count() === expected, expected + ' Manage rows');
        await size(120);
        const lastAction = rows.nth(119).getByRole('button', { name: en ? 'Suspend question' : '暂停此题' });
        await focusByKeyboard(lastAction);
        await size(240);
        assert.ok(await hasFocus(lastAction), 'appending a chunk keeps focus on the previously drawn row');
        assert.deepEqual(await promptOf(rows).allTextContents(), deck.cards.slice(0, 240).map(card => card.prompt));
        const added = rows.nth(120);
        await page.keyboard.press('Tab');
        assert.ok(await hasFocus(added), 'the next Tab lands on the first row of the new chunk');
        await page.keyboard.press('Tab');
        const suspend = added.getByRole('button', { name: en ? 'Suspend question' : '暂停此题' });
        assert.ok(await hasFocus(suspend), 'the new row actions remain keyboard reachable');
        await page.keyboard.press('Enter');
        const resume = added.getByRole('button', { name: en ? 'Resume studying' : '恢复学习' });
        await resume.waitFor();
        await until(() => hasFocus(resume), 'focus to return to the same enabled card action after reload');

        const search = page.getByRole('searchbox');
        await search.fill('Topic 2');
        await size(42);
        assert.deepEqual(await promptOf(rows).allTextContents(), deck.cards.filter(card => card.topic === 'Topic 2').map(card => card.prompt));
        await search.fill('No benchmark card contains this query');
        await page.locator('.manage-filter-empty').waitFor();
        await size(0);
        const clear = page.locator('.manage-filter-empty').getByRole('button');
        await focusByKeyboard(clear);
        await clear.press('Enter');
        await size(120);
        assert.equal(await search.inputValue(), '');

        const status = page.locator('.manage-status-filter');
        await status.getByText(en ? 'Paused (1)' : '已暂停 (1)', { exact: true }).click();
        await size(1);
        assert.equal(await promptOf(rows).textContent(), deck.cards[120].prompt);
        const resumeFiltered = rows.first().getByRole('button', { name: en ? 'Resume studying' : '恢复学习' });
        await focusByKeyboard(resumeFiltered);
        await resumeFiltered.press('Enter');
        await size(0);
        await until(() => hasFocus(search), 'focus to return to Search after the only paused row leaves the filter');
        await status.getByText(en ? 'All' : '全部', { exact: true }).click();
        await size(120);

        const organize = page.locator('.manage-organize-fold summary');
        await focusByKeyboard(organize);
        await organize.press('Enter');
        const up = page.getByRole('button', { name: en ? 'Move deck up' : '上移题组' });
        const down = page.getByRole('button', { name: en ? 'Move deck down' : '下移题组' });
        const move = await up.isEnabled() ? up : down;
        const persisted = new Store(join(running.base, 'library'));
        const before = (await persisted.read()).decks.map(item => item.id);
        await focusByKeyboard(move);
        await move.press('Enter');
        await until(async () => (await persisted.read()).decks.map(item => item.id).join(',') === [...before].reverse().join(','), 'the persisted deck order to reverse');
        assert.equal(await rows.count(), 120, 'a deck reorder does not change the list budget');

        const edit = page.getByRole('button', { name: en ? 'Edit deck' : '编辑题组', exact: true });
        await until(() => edit.isEnabled(), 'Edit deck after reorder');
        await focusByKeyboard(edit);
        await edit.press('Enter');
        const draftTitle = page.locator('.draft-title-field input');
        await draftTitle.waitFor();
        assert.equal(await draftTitle.inputValue(), deck.title);

        await openQaPage(page, 'library');
        const play = page.locator('[data-deck-id="' + deck.id + '"] > .deck-row > .map-play');
        await focusByKeyboard(play);
        await play.press('Enter');
        await confirmStart(page);
        await page.locator('[data-tour="review-question"]').waitFor();
        assert.deepEqual(errors, []);

      } finally {
        await context.close();
      }
    });
  }
});
