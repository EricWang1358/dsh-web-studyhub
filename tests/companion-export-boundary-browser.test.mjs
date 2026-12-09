import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { openPage, startLateServer } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { getSampleCompanionBundle } from '../web-demo/sample-companions.js';

const course = 'Companion fixtures';
const fixtures = [
  { name: 'linked', mode: 'linked' },
  { name: 'managed', mode: 'managed' },
  { name: 'linked with BOM', mode: 'linked', bom: true },
  { name: 'linked with a text extension', mode: 'linked', extension: 'txt' },
].map(({ name, mode, bom, extension = 'html' }) => ({
  name,
  mode,
  bom,
  extension,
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
    for (const { name, mode, title, html, bom, extension } of fixtures) {
      const file = join(root, `${name}.${extension}`);
      await writeFile(file, bom ? `\uFEFF${html}` : html);
      const result = await service.call('companion.attach', { course, path: file, mode });
      assert.equal(result.companion.title, title);
      assert.equal(result.companion.mode, mode);
      const opened = await service.call('companion.get', { course, id: result.companion.id });
      if (extension === 'html') {
        assert.deepEqual(await readFile(opened.htmlFile), Buffer.from(bom ? `\uFEFF${html}` : html, 'utf8'));
      } else {
        assert.equal(opened.htmlFile, null);
        assert.equal(opened.file, await realpath(file));
      }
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
  const downloads = await mkdtemp(join(tmpdir(), 'study-companion-export-downloads-'));
  t.after(() => rm(downloads, { recursive: true, force: true, maxRetries: 3 }));
  const { page } = await openPage(browser, running);
  await page.route('**/*', route => new URL(route.request().url()).origin === new URL(running.server.url).origin
    ? route.continue() : route.abort());
  await page.goto(running.server.url);
  await (await revealNavRow(page, 'outline')).click();

  const outline = page.locator('.outline-page');
  for (const [index, { title, html }] of fixtures.entries()) {
    const row = outline.locator('.sh-comp-bar__row').filter({ hasText: title });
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
    const file = join(downloads, `fixture-${index}.html`);
    await download.saveAs(file);
    assert.deepEqual(await readFile(file), Buffer.from(html, 'utf8'));
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  }
});

test('a saved companion renders and responds to host navigation under the Desktop app CSP', { timeout: 120000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  const dist = await mkdtemp(join(tmpdir(), 'study-companion-csp-dist-'));
  let running;
  t.after(async () => {
    await browser.close();
    await running?.close();
    await rm(dist, { recursive: true, force: true, maxRetries: 3 });
  });
  const { lesson } = getSampleCompanionBundle('comp-demo-damping', 'zh');
  await buildPreview({ outdir: dist });
  running = await startLateServer({ distDir: dist, seed: async root => {
    const service = new StudyService(root);
    try {
      await service.call('source.add', { id: 'csp-source', title: '振动资料', course, text: '阻尼振动的伴学资料。' });
      await service.call('companion.compile', { course, lesson });
      await service.call('focus.set', { course });
    } finally {
      service.dispose();
    }
  } });
  const { page } = await openPage(browser, running, { lang: 'zh', theme: 'dark' });
  // Tauri adds hashes and the entry nonce. The hashes make 'unsafe-inline' ineffective in srcdoc.
  const nonce = 'desktop-fixture-nonce';
  const config = JSON.parse(await readFile(new URL('../packages/studyhub-desktop/src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const csp = config.app.security.csp.replace(/script-src [^;]+/, `$& 'nonce-${nonce}' 'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='`);
  await page.route(new URL('/', running.server.url).href, async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<script>', `<script id="studyhub-desktop-entry" nonce="${nonce}">`);
    await route.fulfill({ response, body, headers: { ...response.headers(), 'content-security-policy': csp } });
  });
  await page.goto(running.server.url);
  await (await revealNavRow(page, 'outline')).click();
  // The leaving home view also renders companion rows. Wait for the outline's own route.
  const outline = page.locator('.outline-page');
  await outline.locator('.sh-comp-bar__row').filter({ hasText: lesson.title }).getByRole('button', { name: '打开', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: lesson.title });
  const iframe = dialog.locator('iframe.sh-comp-viewer__frame');
  const frame = iframe.contentFrame();
  const heading = frame.locator('#stage').getByRole('heading', { level: 1 });
  await heading.filter({ hasText: lesson.slides[0].title }).waitFor({ timeout: 10000 });
  assert.equal(await iframe.getAttribute('sandbox'), 'allow-scripts');
  assert.equal(await heading.evaluate(() => globalThis.origin), 'null');
  await dialog.getByRole('button', { name: '下一张伴学页' }).click();
  await heading.filter({ hasText: lesson.slides[1].title }).waitFor({ timeout: 10000 });
});
