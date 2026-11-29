/* global document, window */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { StudyService } from '../lib/service.js';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { buildJob, library, pointList, snapshot } from './helpers/exam-prep-fixtures.mjs';
import { privateRoot } from './helpers/model-family-baseline.mjs';

test('#1455 item 7: a mounted exam list follows shared snapshots through delete, restore and rebuild', { timeout: 120_000 }, async t => {
  let browser;
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }
  let service;
  const root = await privateRoot(t, 'exam-prep-shared-snapshots-', async () => { await browser.close(); await service?.dispose(); });
  service = new StudyService(root);
  const older = { ...pointList({ id: 'older', title: '初版清单' }), archived: true };
  const archived = { ...pointList({ id: 'archived', title: '旧版清单', supersedes: older.id }), archived: true };
  const recent = pointList({ id: 'recent', title: '现行清单', supersedes: archived.id });
  const other = pointList({ id: 'other', title: '数据库清单', courses: ['数据库'] });
  await service.store.update(state => { state.sources.push(...library(), recent, archived, older, other); });
  const initial = snapshot({ lists: [] });
  const fresh = async () => {
    const { examPointLists, jobs } = await service.call('snapshot');
    return { ...initial, examPointLists, jobs };
  };
  const bundle = await build({
    stdin: { contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import ExamPrep from './ui/exam-prep/ExamPrep.jsx';
      import { StudyServicesContext } from './ui/study-context.jsx';
      import { shareUnchanged } from './ui/snapshot-share.js';
      const root = createRoot(document.getElementById('root'));
      let held = {};
      const update = next => {
        const previous = held.value;
        held = shareUnchanged(previous, next, held.texts);
        root.render(<StudyServicesContext.Provider value={services}><ExamPrep data={held.value} /></StudyServicesContext.Provider>);
        return Object.fromEntries(['examPointLists', 'sources', 'focus', 'jobs'].map(key => [key, previous?.[key] === held.value[key]]));
      };
      const services = { call: window.hostAction, busy: false, act: async (action, args, done, options) => {
        const result = await window.hostAction(action, args);
        if (options?.refreshAfter !== false) window.shared = update(await window.hostSnapshot());
        done?.(result);
        return result;
      } };
      window.updateExamPrep = update;
    `, loader: 'jsx', resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'browser', format: 'iife', loader: { '.css': 'text' }, logLevel: 'silent',
  });
  const page = await browser.newPage({ locale: 'zh-CN' });
  await page.exposeFunction('hostAction', (action, args) => service.call(action, args));
  await page.exposeFunction('hostSnapshot', fresh);
  await page.setContent('<main id="root"></main>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const deliver = next => page.evaluate(next => window.updateExamPrep(next), next);
  await deliver(await fresh());
  const row = id => page.locator(`[data-list="${id}"]`);
  const history = page.locator('.exam-prep-history__toggle');
  const open = id => row(id).locator('.exam-prep-row__open').click();
  const remove = async id => {
    await open(id);
    await page.locator('[data-usage="examprep.delete"]').click();
    await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  };
  const unchangedExceptLists = { examPointLists: false, sources: true, focus: true, jobs: true };
  await row(recent.id).getByText(/取代了 2 个旧版本/).waitFor();
  await history.click();
  await remove(older.id);
  await row(recent.id).getByText(/取代了 1 个旧版本/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.shared), unchangedExceptLists);
  await remove(recent.id);
  await page.getByText(/其它课程里有 1 份考点清单/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.shared), unchangedExceptLists);
  await page.getByRole('button', { name: '看全部课程' }).click();
  await row(other.id).waitFor();
  await row(recent.id).waitFor({ state: 'detached' });

  await history.click();
  await open(archived.id);
  const regenerate = page.locator('[data-usage="examprep.regenerate"]');
  await regenerate.waitFor();
  await page.waitForFunction(() => document.querySelector('[data-usage="examprep.regenerate"]')?.disabled === false);
  const running = buildJob({ targetId: archived.id, supersedes: archived.id });
  assert.deepEqual(await deliver({ ...await fresh(), jobs: [running] }), { examPointLists: true, sources: true, focus: true, jobs: false });
  await page.getByText('正在重新生成', { exact: true }).waitFor();
  assert.equal(await regenerate.isDisabled(), true);
  await deliver(await fresh());
  await page.getByRole('button', { name: '返回考点清单' }).click();
  await history.click();
  await row(archived.id).getByRole('button', { name: '恢复', exact: true }).click();
  await page.locator(`[data-list="${archived.id}"]:not(.is-history)`).waitFor();
  await history.waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.shared), unchangedExceptLists);
  assert.equal((await service.call('source.get', { id: archived.id })).archived, false);

  const current = await fresh();
  await deliver({ ...current, sources: current.sources.filter(source => source.id !== 'paper-1') });
  await open(archived.id);
  await regenerate.click();
  const removePicks = page.getByRole('button', { name: '移除不可用的选择' });
  await removePicks.waitFor();
  const start = page.getByRole('button', { name: '开始生成' });
  assert.equal(await start.isDisabled(), true, 'a missing optional sample paper cannot be dropped silently');
  await removePicks.click();
  await removePicks.waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('[data-usage="examprep.start"]')?.disabled === false);
});
