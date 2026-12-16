/* global localStorage */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { initialReview, schedule } from '../lib/sm2.js';
import { progressOperations } from '../lib/contexts/library/progress-sync.js';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

test('progress file via Settings: download, preview, apply and undo', { timeout: 120000 }, async t => {
  const browser = await launchChromium();
  const root = await mkdtemp(join(tmpdir(), 'sync-ui-'));
  let server;
  t.after(async () => {
    await browser.close();
    await server?.close();
    await rm(root, { recursive: true, force: true });
  });
  const libraryRoot = join(root, 'library'), distDir = join(root, 'dist');
  const store = new Store(libraryRoot);
  const card = { id: 'one', kind: 'flashcard', prompt: '2 + 2?', answer: '4', topic: 'Math', review: initialReview() };
  await store.update(s => { s.decks.push({ id: 'basic', title: 'Math', cards: [card] }); });
  const other = new Store(join(root, 'other'));
  await other.update(s => {
    s.decks.push({ id: 'another', title: 'Math', cards: [{ ...card, id: 'remote', review: schedule(initialReview(), 4, '2026-11-10T00:00:00Z') }] });
  });
  const remote = await progressOperations(other)['sync.export']();
  await buildPreview({ outdir: distDir });
  server = await createPreviewServer({ libraryRoot, home: join(root, 'home'), port: 0, model: createFakeModel(), distDir });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  page.setDefaultTimeout(12000);
  await page.addInitScript(() => {
    localStorage.setItem('study-ui-language', 'en');
    localStorage.setItem('study-autopilot', 'off');
  });
  await page.goto(server.url);
  await page.locator('.study-app').first().waitFor();
  await (await revealNavRow(page, 'settings')).click();
  await page.locator('.settings-nav__item[data-category="data"]').first().click();
  const panel = page.locator('.progress-sync');
  const download = page.waitForEvent('download');
  await panel.getByText('Export progress', { exact: true }).click();
  const file = await download;
  const exportPath = join(root, 'progress.json');
  await file.saveAs(exportPath);
  assert.equal(JSON.parse(await readFile(exportPath, 'utf8')).decks[0].cards[0].review.due_at, null);
  await panel.locator('input[type=file]').setInputFiles({ name: 'progress.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(remote)) });
  await panel.getByText('Preview pairings (1)').click();
  await panel.getByText('Edit pairings').click();
  await panel.getByText('Preview pairings (1)').click();
  await panel.locator('summary').filter({ hasText: 'Ready to update' }).waitFor();
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await panel.getByText(/Update 1 card and add 0 attempts/).click();
  await panel.getByText('Saved 1 pairing').waitFor();
  assert.equal((await new Store(libraryRoot).read()).decks[0].cards[0].syncId, 'remote');
  await panel.getByText('Undo this import').click();
  await panel.getByText('Undo this import').waitFor({ state: 'detached' });
  const restored = (await new Store(libraryRoot).read()).decks[0].cards[0];
  assert.equal(restored.syncId, undefined);
  assert.deepEqual(restored.review, initialReview());
});
