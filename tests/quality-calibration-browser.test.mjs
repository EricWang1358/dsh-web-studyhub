import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { reviewSheet } from '../evals/quality/calibration.mjs';

const packet = {
  version: 1, packetId: 'offline-test',
  cards: [
    { question: 'First </script><img src="absent.png">', answer: 'A', explanation: 'Why', passage: 'Original text',
      citations: [{ id: 'r1', quote: 'First reference' }, { id: 'r2', quote: 'Second reference' }] },
    { question: 'Second', answer: 'B', explanation: '', passage: 'Second text', citations: [{ id: 'r3', quote: '' }] },
  ],
};

async function download(page, action, file) {
  const [item] = await Promise.all([page.waitForEvent('download'), page.locator(action).click()]);
  await item.saveAs(file);
  return JSON.parse(await readFile(file, 'utf8'));
}

test('a blind sheet keeps votes offline across language changes, draft import and export', { timeout: 120000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'citation-sheet-'));
  let browser;
  t.after(async () => {
    try { await browser?.close(); }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 3 }); }
  });
  const file = join(root, 'review.html'), draft = join(root, 'draft.json');
  await writeFile(file, await reviewSheet(packet));
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 420, height: 900 } });
  const problems = [];
  const address = pathToFileURL(file).href;
  page.on('pageerror', error => problems.push(error.message));
  page.on('request', request => { if (request.url() !== address) problems.push(request.url()); });
  await page.goto(address);
  assert.equal(await page.locator('#question').textContent(), packet.cards[0].question);
  assert.equal(await page.locator('img').count(), 0);
  assert.equal(await page.locator('#finish').isDisabled(), true);
  assert.equal(await page.locator('body').evaluate(node => node.scrollWidth <= node.ownerDocument.documentElement.clientWidth), true);
  await page.getByRole('radio', { name: '直接支持' }).first().check();
  await page.locator('#language').click();
  assert.equal(await page.getByRole('radio', { name: 'Direct support' }).first().isChecked(), true);
  await page.locator('#next').click();
  await page.locator('#pending').click();
  const partial = await download(page, '#save', draft);
  assert.deepEqual(partial.labels, [{ id: 'r1', label: 'supported' }]);
  await page.reload();
  const first = page.locator('input[name=r1][value=supported]');
  assert.equal(await first.isChecked(), false);
  await page.locator('#file').setInputFiles(draft);
  await page.locator('input[name=r1]:checked').waitFor();
  await page.locator('#file').setInputFiles({ name: 'wrong.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...partial, packetId: 'other' })) });
  await page.getByRole('status').filter({ hasText: '有误' }).waitFor();
  assert.equal(await first.isChecked(), true);
  await page.locator('input[name=r2][value=paraphrase]').check();
  await page.locator('#next').click();
  assert.equal(await page.locator('#finish').isDisabled(), true);
  await page.locator('input[name=r3][value=unsupported]').check();
  const final = await download(page, '#finish', join(root, 'final.json'));
  assert.deepEqual(final, { version: 1, packetId: packet.packetId, labels: [
    ...partial.labels, { id: 'r2', label: 'paraphrase' }, { id: 'r3', label: 'unsupported' },
  ] });
  assert.deepEqual(problems, []);
});
