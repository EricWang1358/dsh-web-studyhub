/* global document, localStorage, getComputedStyle */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { holdActions, until } from '../scripts/qa/layout-late.mjs';
import { openSourcesTools } from './helpers/sources-tools.mjs';

function resolveTokens(page) {
  return page.evaluate(() => {
    const app = document.querySelector('.study-app');
    const colorOf = token => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      probe.style.position = 'absolute';
      probe.style.visibility = 'hidden';
      app.appendChild(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    const ringProbe = document.createElement('span');
    ringProbe.style.boxShadow = 'var(--ring)';
    ringProbe.style.position = 'absolute';
    ringProbe.style.visibility = 'hidden';
    app.appendChild(ringProbe);
    const ring = getComputedStyle(ringProbe).boxShadow;
    ringProbe.remove();
    return {
      muted: colorOf('--text-muted'),
      dim: colorOf('--text-dim'),
      accentText: colorOf('--accent-text'),
      ring,
      fsSm: parseFloat(getComputedStyle(app).getPropertyValue('--fs-sm')),
    };
  });
}

test('Sources page visual polish (#1960): quiet icons, single primary CTA, group count hierarchy, aligned filter height, narrow row radius, focus ring', { timeout: 180000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'sources-visual-polish-'));
  const service = new StudyService(join(root, 'library'));
  await service.call('course.save', { name: 'OS' });
  await service.call('course.save', { name: 'Networks' });
  const sPinned = await service.call('source.add', { title: 'Pinned OS Syllabus', text: 'Pinned syllabus content for OS. '.repeat(20), courses: ['OS'] });
  const sDoc1 = await service.call('source.add', { title: 'Virtual Memory Chapter', text: 'Paging and TLB content. '.repeat(20), courses: ['OS'] });
  const sDoc2 = await service.call('source.add', { title: 'File Systems Overview', text: 'Inodes and journaling content. '.repeat(20), courses: ['OS'] });
  const pinnedId = sPinned.id ?? sPinned.source?.id;
  const doc1Id = sDoc1.id ?? sDoc1.source?.id;
  const doc2Id = sDoc2.id ?? sDoc2.source?.id;
  await service.call('source.folder.create', { name: 'Lecture Notes' });
  await service.call('source.folder.set', { keys: [`source:${doc1Id}`, `source:${doc2Id}`], folder: 'Lecture Notes' });
  await service.store.update(s => {
    s.settings = { ...(s.settings || {}), materialPins: [`source:${pinnedId}`] };
  });
  await service.call('focus.set', { course: null });

  const coverage = { indexed: [pinnedId, doc2Id], stale: [doc1Id], missing: [], hasIndex: true, canIndex: true, building: null };
  const distDir = join(root, 'dist');
  await buildPreview({ outdir: distDir });
  const server = await createPreviewServer({ libraryRoot: service.store.root, home: join(root, 'home'), port: 0, model: null, distDir });
  let browser;
  t.after(async () => {
    await browser?.close();
    await server.close();
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });
  try { browser = await launchChromium(); }
  catch (error) { if (!/Executable doesn't exist/.test(error.message)) throw error; t.skip('Chromium unavailable'); return; }

  for (const theme of ['dark', 'light']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.fallback() : route.abort());
    const hold = await holdActions(page, ['retrieval.index.coverage']);
    await page.addInitScript(th => {
      localStorage.setItem('study-ui-language', 'zh');
      localStorage.setItem('study-autopilot', 'off');
      localStorage.setItem('study-theme', th);
    }, theme);
    await page.goto(server.url);
    await page.locator('[data-tour="nav-sources"]').first().click();
    await page.locator('.source-doc').first().waitFor();
    await until(() => hold.seen('retrieval.index.coverage'), 'index coverage request', { timeoutMs: 20000 });
    hold.release('retrieval.index.coverage', coverage);
    await page.locator('.index-badge__go').first().waitFor();

    // Switch to folder grouping so both .source-group-folder-icon and .source-doc__icon are rendered.
    await openSourcesTools(page);
    await page.locator('.sources-view-bar .sh-seg__item', { hasText: '按文件夹' }).click();
    await page.locator('.source-group-folder-icon').first().waitFor();

    const tokens = await resolveTokens(page);

    const metrics = await page.evaluate(() => {
      const docIcon = document.querySelector('.source-doc__icon');
      const folderIcon = document.querySelector('.source-group-folder-icon');
      const pinIcon = document.querySelector('.source-pin');
      const headerBtns = [...document.querySelectorAll('.sources-page__header .sh-page-header__actions button')];
      const primaryBtns = headerBtns.filter(b => b.classList.contains('sh-btn--primary'));
      const secondaryBtns = headerBtns.filter(b => b.classList.contains('sh-btn--secondary'));
      const companionBtn = headerBtns.find(b => b.textContent.includes('交互伴学'));
      const groupSmall = document.querySelector('.source-group-head small');
      const selectEl = document.querySelector('.page-scope__select');
      const filterEl = document.querySelector('.sources-filter__input');
      return {
        docIconColor: getComputedStyle(docIcon).color,
        folderIconColor: getComputedStyle(folderIcon).color,
        pinColor: pinIcon ? getComputedStyle(pinIcon).color : null,
        primaryCount: primaryBtns.length,
        secondaryCount: secondaryBtns.length,
        companionIsQuiet: companionBtn ? companionBtn.classList.contains('sh-btn--quiet') : null,
        groupSmallSize: parseFloat(getComputedStyle(groupSmall).fontSize),
        groupSmallColor: getComputedStyle(groupSmall).color,
        selectHeight: selectEl.getBoundingClientRect().height,
        filterHeight: filterEl.getBoundingClientRect().height,
      };
    });

    assert.equal(metrics.docIconColor, tokens.muted, `${theme}: .source-doc__icon should use --text-muted (got ${metrics.docIconColor}, expected ${tokens.muted})`);
    assert.equal(metrics.folderIconColor, tokens.muted, `${theme}: .source-group-folder-icon should use --text-muted`);
    assert.equal(metrics.pinColor, tokens.accentText, `${theme}: .source-pin should keep --accent-text`);
    assert.equal(metrics.primaryCount, 1, `${theme}: Sources header should have only 1 primary CTA`);
    assert.equal(metrics.secondaryCount, 0, `${theme}: Sources header should not render secondary button competing with primary CTA`);
    assert.equal(metrics.companionIsQuiet, true, `${theme}: 交互伴学 button should use quiet variant`);
    assert.equal(metrics.groupSmallSize, tokens.fsSm, `${theme}: .source-group-head small should use --fs-sm (${tokens.fsSm}px), got ${metrics.groupSmallSize}px`);
    assert.equal(metrics.groupSmallColor, tokens.muted, `${theme}: .source-group-head small should use --text-muted`);
    assert.ok(Math.abs(metrics.filterHeight - 40) <= 0.5, `${theme}: .sources-filter__input height should be 40px, got ${metrics.filterHeight}`);
    assert.ok(Math.abs(metrics.selectHeight - metrics.filterHeight) <= 1, `${theme}: .page-scope__select (${metrics.selectHeight}) and .sources-filter__input (${metrics.filterHeight}) should align`);

    // Keyboard focus on .index-badge__go should render the unified --ring focus shadow.
    const indexGo = page.locator('.index-badge__go').first();
    await indexGo.focus();
    // Trigger keyboard focus-visible modality via Shift key then refocusing with Tab from previous focusable badge.
    const indexBadge = page.locator('.index-badge-line__inner .index-badge').first();
    await indexBadge.focus();
    await page.keyboard.press('Tab');
    const focusState = await indexGo.evaluate(el => ({
      active: document.activeElement === el,
      focusVisible: el.matches(':focus-visible'),
      boxShadow: getComputedStyle(el).boxShadow,
    }));
    assert.equal(focusState.active, true, `${theme}: Tab from .index-badge should focus .index-badge__go`);
    assert.equal(focusState.focusVisible, true, `${theme}: .index-badge__go should match :focus-visible`);
    assert.equal(focusState.boxShadow, tokens.ring, `${theme}: .index-badge__go:focus-visible should apply --ring`);

    // Hovering a row and a folder header should subtly lift icon color to --text-dim.
    await page.locator('.source-doc').first().hover();
    const hoveredDocColor = await page.locator('.source-doc').first().locator('.source-doc__icon').evaluate(el => getComputedStyle(el).color);
    assert.equal(hoveredDocColor, tokens.dim, `${theme}: hovered .source-doc__icon should brighten to --text-dim`);

    await page.locator('.source-group-head').filter({ has: page.locator('.source-group-folder-icon') }).first().hover();
    const hoveredFolderColor = await page.locator('.source-group-folder-icon').first().evaluate(el => getComputedStyle(el).color);
    assert.equal(hoveredFolderColor, tokens.dim, `${theme}: hovered .source-group-folder-icon should brighten to --text-dim`);

    // Narrow viewport: adjacent .source-doc rows should keep consistent border-radius while retaining top hairline.
    await page.setViewportSize({ width: 420, height: 800 });
    await page.waitForFunction(() => document.querySelector('.sources-page')?.classList.contains('is-narrow'));
    const narrowRows = await page.evaluate(() => {
      const group = [...document.querySelectorAll('.source-group')].find(g => g.querySelectorAll('.source-doc').length >= 2);
      const rows = group ? [...group.querySelectorAll('.source-doc')] : [];
      return rows.slice(0, 2).map(r => ({
        radius: getComputedStyle(r).borderTopLeftRadius,
        borderTopWidth: getComputedStyle(r).borderTopWidth,
      }));
    });
    assert.equal(narrowRows.length, 2, `${theme}: narrow folder group should have at least 2 rows`);
    assert.equal(narrowRows[1].radius, narrowRows[0].radius, `${theme}: narrow adjacent .source-doc should keep the same border-radius as first row`);
    assert.equal(narrowRows[1].borderTopWidth, '1px', `${theme}: narrow adjacent .source-doc should retain 1px hairline separator`);

    assert.deepEqual(errors, [], `${theme}: zero uncaught page errors`);
    await page.close();
  }
});
