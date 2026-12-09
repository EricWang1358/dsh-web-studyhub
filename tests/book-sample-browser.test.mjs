/* global document */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { openPage, settleAnimations, startLateServer } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';
import { StudyService } from '../lib/service.js';
import { COURSE, outlineLibrary } from './helpers/course-outline-library.mjs';
import { bookModel } from './helpers/course-book-model.mjs';
import { switchOptions } from './helpers/runtime-switch.mjs';
import { settleJob } from './helpers/wait.mjs';

async function seed(root) {
  const { complete } = bookModel();
  const service = new StudyService(root, { complete, ...switchOptions('runtime', { complete, paths: [] }) });
  try {
    const { sources, decks } = outlineLibrary();
    await service.store.update(state => {
      state.sources.push(...sources);
      state.decks.push(...decks);
      state.focus = { mode: 'class', course: COURSE };
    });
    const { jobId } = await service.call('generation.courseBook.build', { course: COURSE, language: 'zh' });
    const job = await settleJob(service, jobId);
    assert.equal(job.status, 'complete');
    const { sample } = await service.call('course.book.open', { course: COURSE });
    assert.equal(sample.points.length, 2);
    assert.ok(sample.points.every(point => point.hid && point.written));
    assert.ok(sample.estimate.points.rest > 0);
    const snapshot = await service.call('snapshot');
    const task = snapshot.jobs.find(item => item.id === jobId || item.contract?.jobId === jobId);
    assert.ok(task, 'the runtime exposes the completed sample in the snapshot');
    return { sample, task };
  } finally { await service.dispose(); }
}

function otherTasks(task) {
  return [
    ['failed-book', 'failed', /失败|Failed/, 'Fixture provider failed'],
    ['stopped-book', 'cancelled', /已停止|Stopped/, 'Fixture cancelled'],
    ['partial-book', 'complete', /部分完成|Partly done/, 'Fixture partial generation'],
  ].map(([id, status, label, text]) => {
    const { contract } = task;
    const book = { ...contract.detail.book, sample: status === 'complete' ? undefined : contract.detail.book.sample };
    // A failed save or a cancellation may retain the tentative sample details.
    return { label, job: { ...task, id, status, contract: { ...contract, jobId: id, status,
      detail: { ...contract.detail, book }, stage: { ...contract.stage, text },
      ...(status === 'failed' ? { error: { message: text } } : {}) } } };
  });
}

test('read the sample first and decide beside its text at desktop and mobile widths', { timeout: 180000 }, async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { t.skip(String(error.message).split('\n')[0]); return; }
  t.after(() => browser.close());
  const dist = await mkdtemp(join(tmpdir(), 'study-book-sample-dist-'));
  t.after(() => rm(dist, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  await buildPreview({ outdir: dist });
  const running = await startLateServer({ distDir: dist, seed });
  t.after(() => running.close());
  const { sample, task } = running.seeded;
  const [first, second] = sample.points;
  const other = otherTasks(task);
  const shots = process.env.COURSE_BOOK_SAMPLE_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });

  for (const [width, lang, theme] of [[1280, 'en', 'light'], [420, 'zh', 'dark']]) {
    const { context, page, errors } = await openPage(browser, running, { width, lang, theme });
    try {
      const builds = [];
      await page.route('**/api/call', async route => {
        const { action, args } = JSON.parse(route.request().postData() || '{}');
        // The native runtime seeded the actual sample task. Preview owns a different runtime, so
        // pass that task's captured snapshot row through while preview supplies the rest of the library.
        if (action === 'snapshot') {
          const response = await route.fetch(), body = await response.json();
          return route.fulfill({ response, json: { ...body, value: { ...body.value, jobs: [...(body.value.jobs ?? []), task, ...other.map(item => item.job)] } } });
        }
        if (action !== 'generation.courseBook.build' || args.estimate) return route.continue();
        builds.push(args);
        return route.fulfill({ json: { ok: true, value: { jobId: null } } });
      });
      await page.goto(running.server.url);
      await (await revealNavRow(page, 'tasks')).click();
      await page.locator('.tc-row[data-task-id="' + task.contract.jobId + '"]').click();
      const progress = page.locator('.tc-metric--progress');
      await progress.waitFor();
      assert.match(await progress.innerText(), /样例已写好|Sample ready/);
      assert.doesNotMatch(await progress.innerText(), /部分完成|Partly done/);
      if (shots) await progress.screenshot({ path: join(shots, 'sample-task-' + width + '.png') });
      for (const { label, job } of other) {
        await page.locator('.tc-row[data-task-id="' + job.id + '"]').click();
        const selected = page.locator('.tc-detail[data-task-id="' + job.id + '"] .tc-metric--progress');
        assert.match(await selected.innerText(), label);
        assert.doesNotMatch(await selected.innerText(), /样例已写好|Sample ready/);
      }

      await (await revealNavRow(page, 'outline')).click();
      const card = page.locator('.outline-page [data-book-sample]');
      await card.waitFor();
      const primary = card.locator('.sh-btn--primary');
      assert.equal(await primary.count(), 1);
      assert.match(await primary.innerText(), /读样例|Read sample/);
      assert.ok((await primary.innerText()).includes(first.title));
      assert.equal(await card.getByRole('button', { name: second.title, exact: true }).count(), 1);
      if (shots) { await settleAnimations(page); await card.screenshot({ path: join(shots, 'sample-entry-' + width + '.png') }); }
      await primary.click();
      const heading = page.locator('#book-' + first.hid);
      await heading.waitFor();
      assert.ok((await heading.innerText()).includes(first.title));
      const body = page.locator('[data-book-point="' + first.hid + '"]');
      assert.match(await body.innerText(), /explained for a beginner/);
      assert.deepEqual(builds, [], 'opening a sample starts no model work');
      const next = body.locator('[data-book-sample-next]');
      await next.getByRole('button', { name: /读另一个样例|Read the other sample/ }).click();
      const secondHeading = page.locator('#book-' + second.hid);
      await secondHeading.waitFor();
      await page.waitForFunction(id => document.activeElement?.id === id, 'book-' + second.hid);
      const decision = page.locator('[data-book-point="' + second.hid + '"] [data-book-sample-next]');
      const scale = decision.locator('[data-book-sample-scale]');
      assert.ok((await scale.innerText()).includes(String(sample.estimate.points.rest)));
      assert.match(await scale.innerText(), /次模型调用|model calls/i);
      assert.match(await scale.innerText(), /分钟|minute|min/i);
      assert.deepEqual(builds, []);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      if (shots) { await settleAnimations(page); await decision.screenshot({ path: join(shots, 'sample-decision-' + width + '.png') }); }
      const build = decision.getByRole('button', { name: /生成其余 \d+ 个|Build the other \d+/ });
      const submitted = page.waitForResponse(response => response.request().postDataJSON()?.args?.sample === 'confirm');
      await build.click();
      await submitted;
      assert.equal(builds.length, 1);
      assert.deepEqual({ course: builds[0].course, sample: builds[0].sample, coverage: builds[0].coverage, language: builds[0].language }, { course: COURSE, sample: 'confirm', coverage: sample.level, language: sample.language });
      assert.equal(builds[0].chapters, undefined, 'stored sample scope is resolved by the existing planner');
      assert.deepEqual(errors, []);
    } finally {
      // The app can poll snapshot after a build. Let any in-flight route finish before
      // closing its context and disposing the response returned by route.fetch().
      try { await page.unrouteAll({ behavior: 'wait' }); }
      finally { await context.close(); }
    }
  }
});
