import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { openPage, startLateServer } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

const course = 'Companion fixtures';
const fixtures = [
  { name: 'linked', mode: 'linked' },
  { name: 'managed', mode: 'managed' },
  { name: 'linked with BOM', mode: 'linked', bom: true },
].map(({ name, mode, bom }) => ({
  name,
  mode,
  bom,
  title: `Standalone ${name} fixture`,
  html: [
    '<!doctype html>',
    `<html lang="en"><head><meta charset="utf-8"><title>Standalone ${name} fixture</title></head>`,
    '<body><h1 id="fixture-heading">Fixture heading 中文</h1></body></html>',
    '',
  ].join('\r\n'),
}));

async function seed(root) {
  const service = new StudyService(root);
  try {
    await mkdir(root, { recursive: true });
    await service.call('source.add', { id: 'fixture-source', title: 'Fixture course source', course, text: 'A temporary source for the test course.' });
    for (const { name, mode, title, html, bom } of fixtures) {
      const file = join(root, `${name}.html`);
      await writeFile(file, bom ? `\uFEFF${html}` : html);
      const result = await service.call('companion.attach', { course, path: file, mode });
      assert.equal(result.companion.title, title);
      assert.equal(result.companion.mode, mode);
    }
    await service.call('focus.set', { course });
  } finally {
    service.dispose();
  }
}

test('Companion sandboxes local HTML previews and downloads the imported UTF-8 bytes', { timeout: 240000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());
  const dist = await mkdtemp(join(tmpdir(), 'study-companion-export-dist-'));
  t.after(() => rm(dist, { recursive: true, force: true, maxRetries: 3 }));
  await buildPreview({ outdir: dist });
  const running = await startLateServer({ distDir: dist, seed });
  t.after(() => running.close());
  const { page } = await openPage(browser, running);
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(running.server.url).origin
    ? route.continue() : route.abort());
  await page.goto(running.server.url);
  await (await revealNavRow(page, 'outline')).click();

  for (const { title, html } of fixtures) {
    const row = page.locator('.sh-comp-bar__row').filter({ hasText: title });
    await row.getByRole('button', { name: '打开', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title });
    const iframe = dialog.locator('iframe.sh-comp-viewer__frame');
    const frame = iframe.contentFrame();
    await frame.getByRole('heading', { name: 'Fixture heading 中文', exact: true }).waitFor();
    assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
    assert.equal(await iframe.getAttribute('referrerpolicy'), 'no-referrer');
    assert.match(await iframe.getAttribute('csp'), /connect-src 'none'/);
    const meta = frame.locator('meta[http-equiv="Content-Security-Policy"]');
    assert.match(await meta.getAttribute('content'), /default-src 'none'.*connect-src 'none'/);
    assert.match(await iframe.getAttribute('srcdoc'), /id="sh-companion-boot"/);
    assert.equal(await page.locator('#fixture-heading').count(), 0, 'the file is rendered inside the frame only');

    await dialog.getByRole('button', { name: '更多', exact: true }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('menuitem', { name: '导出 HTML', exact: true }).click(),
    ]);
    assert.match(download.suggestedFilename(), /\.html$/);
    assert.deepEqual(await readFile(await download.path()), Buffer.from(html, 'utf8'));
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  }
});
