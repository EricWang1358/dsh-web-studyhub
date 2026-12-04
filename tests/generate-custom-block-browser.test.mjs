/* global document, window -- page.evaluate callbacks run in the browser */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { frames, openPage, settleAnimations, startLateServer, until } from '../scripts/qa/layout-late.mjs';
import { StudyService } from '../lib/service.js';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

/* 创建题组 › 更多选项 › 定制 (#1642) in a real browser: the default run sends what it sent before the merge; the course's 出题守则 are edited and saved in place and
   Enter in them starts no run; 考试教练's line about them opens the block; the open block fits its column from 320 to 1440, zh and en.
   STUDY_SHOTS=<dir> also keeps screenshots of 更多选项. */

const STAMP = '2026-10-01T08:00:00.000Z';
const COURSE = '数据库';
const RULES = ['题干要自带情境和条件。', '干扰项各对应一个真实误解。'];
// The request of a default run, recorded in this browser from 5.5.1 (before the merge) on this library.
const RECORDED = { kind: 'quiz', kinds: ['quiz'], difficulty: 'mixed', focus: '', notation: 'auto', role: '', coverageLevel: 'standard', language: '中文', course: COURSE,
  sourceIds: ['n1', 'n2'], autoComplete: true, performance: { strategy: 'one-pass', writeStyle: 'scenario' }, learnerLevel: '', uiLanguage: 'zh' };

async function seed(root) {
  await mkdir(root, { recursive: true });
  const service = new StudyService(root);
  await service.call('snapshot');
  await service.store.update(state => {
    const body = n => Array.from({ length: 12 }, (_, i) => `第 ${n} 节的第 ${i + 1} 个要点说明数据库索引、事务与范式之间的关系。`).join('');
    for (const [id, title, n] of [['n1', '索引与查询.md', 1], ['n2', '事务与并发.md', 2]]) state.sources.push({ id, title, text: `## 第 1 节\n\n${body(n)}`, createdAt: STAMP, courses: [COURSE], chars: 600 });
    state.focus = { ...(state.focus || {}), course: COURSE, mode: 'class' };
  });
  await service.call('course.save', { name: COURSE, generationRules: RULES });
  service.dispose?.();
}

let browser = null, server = null, base = null, dist = null, skip = '';
before(async () => {
  try { browser = await launchChromium(); } catch (error) { skip = `no Chromium to measure with: ${String(error.message).split('\n')[0]}`; return; }
  scrubProcessEnv();
  dist = await mkdtemp(join(tmpdir(), 'study-generate-custom-dist-'));
  await buildPreview({ outdir: dist });
  base = await mkdtemp(join(tmpdir(), 'study-generate-custom-'));
  await seed(join(base, 'library'));
  server = await createPreviewServer({ libraryRoot: join(base, 'library'), home: join(base, 'home'), port: 0, model: createFakeModel({ latencyMs: 15 }), distDir: dist });
});
after(async () => {
  await browser?.close();
  await server?.close();
  if (base) await rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  if (dist) await rm(dist, { recursive: true, force: true });
});

const savedRules = async () => (await previewCall(server, 'snapshot')).courses.find(course => course.name === COURSE)?.generationRules ?? [];
const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const isOpen = (page, selector) => page.locator(selector).first().evaluate(element => element.open);

/** 创建题组, with every `generate` request kept and refused, so no run starts. */
async function openGenerate({ lang = 'zh', width = 1280, height = 900, host = server, selectedDocuments = 2 } = {}) {
  const opened = await openPage(browser, { server: host }, { lang, theme: 'light', width, height });
  const sent = [];
  await opened.page.route('**/api/call', async route => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* not JSON */ }
    if (body.action !== 'generate') return route.continue();
    sent.push(body.args);
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'held by the test' }) });
  });
  await opened.page.goto(host.url);
  await opened.page.locator('aside, nav').first().waitFor({ timeout: 30000 });
  await (await revealNavRow(opened.page, 'generate')).dispatchEvent('click');
  await opened.page.locator('.generate-page form').waitFor({ timeout: 30000 });
  await until(async () => (await opened.page.locator('.source-picker__item.is-selected').count()) === selectedDocuments, 'the materials are ticked');
  return { ...opened, sent };
}

async function openCustom(page) {
  await page.locator('.generate-more > summary').click();
  await page.locator('.generate-custom > summary').click();
  await page.locator('[data-course-rules]').waitFor({ state: 'visible', timeout: 30000 });
}

async function submit(page, sent) {
  await until(async () => !(await page.locator('[data-usage="generate.submit"]').isDisabled()), 'the button is on');
  const count = sent.length;
  await page.locator('[data-usage="generate.submit"]').click();
  await until(() => sent.length > count, 'the request');
  return sent.at(-1);
}

test('only an explicit whole PowerPoint selection opts into visual-only slides', { timeout: 300000 }, async t => {
  if (skip) { t.skip(skip); return; }
  const documentId = 'slides-material', sourceIds = ['slides-1', 'slides-3'];
  const fixture = await startLateServer({ distDir: dist, seed: async root => {
    const service = new StudyService(root);
    try {
      await service.call('snapshot');
      await service.store.update(state => {
        for (const [index, page] of [1, 3].entries()) {
          state.sources.push({
            id: sourceIds[index], title: '索引讲义.pptx', createdAt: STAMP, courses: [COURSE], text: '索引的选择取决于查询方式与数据分布。'.repeat(20),
            document: { materialId: documentId, format: 'pptx', filename: '索引讲义.pptx', page, pageCount: 3 },
          });
        }
        state.focus = { ...state.focus, course: COURSE };
      });
    } finally {
      await service.dispose();
    }
  } });
  let context;
  try {
    const opened = await openGenerate({ host: fixture.server, selectedDocuments: 1 });
    const { page, sent } = opened;
    context = opened.context;
    const picker = page.locator('[data-tour="generate-sources"]');
    const documentBox = picker.locator('.source-picker__doc input');
    const pages = picker.locator('.source-picker__pages input');
    const checkRequest = async (whole) => {
      const request = await submit(page, sent);
      assert.deepEqual([...request.sourceIds].sort(), sourceIds);
      assert.equal(Object.hasOwn(request, 'wholeVisualDocumentIds'), whole);
      if (whole) assert.deepEqual(request.wholeVisualDocumentIds, [documentId]);
      assert.equal(Object.hasOwn(request, 'wholeVisualSelection'), false, 'form state stays in the UI');
    };

    await checkRequest(false); // Automatic opening selections are page scopes.
    await documentBox.uncheck();
    await picker.getByRole('button', { name: '选择页面' }).click();
    await pages.nth(0).check();
    await pages.nth(1).check();
    await checkRequest(false); // Every readable slide, ticked separately.

    await documentBox.uncheck();
    await documentBox.check();
    await checkRequest(true);
    await pages.nth(0).uncheck();
    await pages.nth(0).check();
    await checkRequest(false); // A page edit clears the previous whole choice.

    await picker.getByRole('button', { name: '选择当前范围' }).click();
    await checkRequest(true);
    await (await revealNavRow(page, 'library')).dispatchEvent('click');
    await page.locator('.generate-page form').waitFor({ state: 'hidden' });
    await (await revealNavRow(page, 'generate')).dispatchEvent('click');
    await documentBox.waitFor();
    await checkRequest(true); // Navigation keeps the form's explicit choice with its selected sources.

    await picker.getByRole('button', { name: '清空选择' }).click();
    if (!(await pages.count())) await picker.getByRole('button', { name: '选择页面' }).click();
    await pages.nth(0).check();
    await pages.nth(1).check();
    await checkRequest(false);
  } finally {
    await context?.close();
    await fixture.close();
  }
});

test('a default run sends exactly what it sent before the merge, with 定制 never opened or opened and left alone', { timeout: 300000 }, async t => {
  if (skip) { t.skip(skip); return; }
  const { page, sent, context } = await openGenerate();
  try {
    assert.deepEqual(await submit(page, sent), RECORDED, 'never opened');
    await openCustom(page);
    await page.locator('.generate-extra > summary').click();
    await page.locator('[data-tour="generate-reference"] > summary').click();
    assert.deepEqual(await submit(page, sent), RECORDED, 'opened and left alone');
    assert.deepEqual(await savedRules(), RULES, 'nothing was written');
  } finally { await context.close(); }
});

test('the course\'s rules are saved in place; Enter in them starts no run; an unsaved change is said beside the button', { timeout: 300000 }, async t => {
  if (skip) { t.skip(skip); return; }
  const { page, sent, errors, context } = await openGenerate();
  try {
    await openCustom(page);
    const rules = page.locator('[data-tour="generate-course-rules"]');
    const unsaved = page.locator('[data-generate-bar]').getByText('本课守则有改动还没保存', { exact: false });
    assert.equal(await rules.locator('[data-course-rules-save]').count(), 0, 'nothing to save yet');
    // Enter in a saved line of the generate form must not start a run
    await rules.getByRole('textbox', { name: '第 1 条守则' }).press('Enter');
    await rules.getByRole('textbox', { name: '第 2 条守则' }).fill('干扰项长度相近。');
    await rules.getByRole('textbox', { name: '第 2 条守则' }).press('Enter');
    await frames(page, 4);
    assert.equal(sent.length, 0, 'no run started');
    await unsaved.waitFor({ timeout: 10000 });
    assert.deepEqual(await savedRules(), RULES, 'nothing is written before 保存本课守则');
    // a line typed and not yet added is saved with the rest
    await rules.getByRole('textbox', { name: '新守则' }).fill('解析点名概念。');
    await rules.locator('[data-course-rules-save]').click();
    await until(async () => (await savedRules()).length === 3, 'the rules are saved');
    assert.deepEqual(await savedRules(), [RULES[0], '干扰项长度相近。', '解析点名概念。']);
    await until(async () => (await rules.locator('[data-course-rules-save]').count()) === 0 && (await unsaved.count()) === 0, 'saved: nothing left to say');
    assert.equal(await rules.getByRole('textbox', { name: '新守则' }).inputValue(), '');
    // delete and save: back to the two seeded rules
    await rules.getByRole('button', { name: '删除第 3 条守则' }).click();
    await rules.getByRole('textbox', { name: '第 2 条守则' }).fill(RULES[1]);
    await rules.locator('[data-course-rules-save]').click();
    await until(async () => JSON.stringify(await savedRules()) === JSON.stringify(RULES), 'the two rules again');
    await until(async () => /本课出题守则 2 条/.test(await page.locator('[data-effective-summary]').innerText()), 'the page shows what is saved', { timeoutMs: 15000 });
    await until(async () => (await rules.locator('[data-course-rules-save]').count()) === 0, 'and has nothing left to save', { timeoutMs: 15000 });
    // 从样卷提炼 from its new place, inside the form: choosing a paper and pricing it (no model call) starts no run either
    await rules.locator('details > summary').filter({ hasText: '从样卷提炼守则' }).click();
    await rules.getByRole('combobox').first().click();
    await page.getByRole('option', { name: /索引与查询/ }).click();
    await rules.getByRole('button', { name: '估算用量' }).click();
    await rules.getByRole('button', { name: '提炼守则', exact: true }).waitFor({ timeout: 30000 });
    assert.equal(sent.length, 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('考试教练 says the course\'s rules and its link opens 定制, in view', { timeout: 300000 }, async t => {
  if (skip) { t.skip(skip); return; }
  const opened = await openPage(browser, { server }, { lang: 'zh', theme: 'light', width: 420, height: 900 });
  const { page, context } = opened;
  try {
    await page.goto(server.url);
    await page.locator('aside, nav').first().waitFor({ timeout: 30000 });
    // its way in from 创建题组 (the page header)
    await (await revealNavRow(page, 'generate')).dispatchEvent('click');
    await page.getByRole('button', { name: '去教练先校准考法' }).click();
    // the coach's two steps: analyse the course, then 生成针对练习, where a run is started
    await page.getByRole('button', { name: /^(分析考察方式|重新整理考察方式)$/ }).first().click();
    await page.getByRole('button', { name: '下一步：去生成针对练习' }).click();
    const line = page.locator('[data-coach-course-rules]');
    await line.waitFor({ timeout: 60000 });
    assert.match(await line.innerText(), /出题时会带上本课的 2 条出题守则。/);
    assert.ok(await sideways(page) <= 0, 'no sideways scroll on the coach page at 420');
    await line.getByRole('button', { name: '查看或修改' }).click();
    await page.locator('[data-course-rules]').waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await isOpen(page, '.generate-more'), true);
    assert.equal(await isOpen(page, '.generate-custom'), true);
    await until(() => page.evaluate(() => { const box = document.querySelector('[data-tour="generate-custom"]').getBoundingClientRect(); return box.top >= -2 && box.top < window.innerHeight * 0.6; }), '定制 is in view', { timeoutMs: 15000 });
  } finally { await context.close(); }
});

test('the open block fits its column from 320 to 1440, zh and en', { timeout: 600000 }, async t => {
  if (skip) { t.skip(skip); return; }
  const shots = process.env.STUDY_SHOTS;
  for (const lang of ['zh', 'en']) for (const width of [1440, 1280, 420, 320]) {
    const tag = `${lang} ${width}`;
    const { page, errors, context } = await openGenerate({ lang, width, height: 3600 });
    try {
      await page.locator('.generate-more > summary').click();
      await page.locator('#generate-focus').waitFor({ state: 'visible' });
      assert.equal(await isOpen(page, '.generate-custom'), false, `${tag}: 定制 is shut`);
      const summary = await page.locator('.generate-custom > summary').evaluate(element => element.getBoundingClientRect().height);
      assert.ok(summary <= 76, `${tag}: the shut fold is a row (${summary}px)`);
      await settleAnimations(page);
      if (shots) await page.locator('.generate-more').screenshot({ path: join(shots, `after-${width}-${lang}-more.png`) });
      // two types, each with its count, so every part of the block is drawn
      await page.locator('input[name="kinds-open"]').check();
      await page.locator('.generate-custom > summary').click();
      await page.locator('[data-course-rules]').waitFor({ state: 'visible', timeout: 30000 });
      await page.locator('[data-toggle-custom-quota]').click();
      await page.locator('.generate-extra > summary').click();
      await page.locator('[data-tour="generate-reference"] > summary').click();
      await page.locator('[data-course-rules] input').first().fill('一条改过还没保存的守则。');
      await settleAnimations(page);
      await frames(page, 4);
      assert.ok(await sideways(page) <= 0, `${tag}: no sideways scroll`);
      const past = await page.evaluate(() => {
        const block = document.querySelector('[data-tour="generate-custom"]'), column = block.getBoundingClientRect();
        return [...block.querySelectorAll('*')].filter(element => { const box = element.getBoundingClientRect(); return box.width > 1 && (box.right > column.right + 0.5 || box.left < column.left - 0.5); })
          .map(element => `${element.className || element.outerHTML.slice(0, 160)}: ${element.textContent.slice(0, 30)} ${JSON.stringify(element.getBoundingClientRect())} in ${JSON.stringify(column)}`).slice(0, 8);
      });
      assert.deepEqual(past, [], `${tag}: nothing is drawn past the block`);
      if (shots) await page.locator('.generate-more').screenshot({ path: join(shots, `after-${width}-${lang}-open.png`) });
      assert.deepEqual(errors, [], `${tag}: no errors`);
    } finally { await context.close(); }
  }
});
