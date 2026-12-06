import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { localDate } from '../lib/board-model.js';
import { StudyService } from '../lib/service.js';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { holdActions, openPage, startLateServer } from '../scripts/qa/layout-late.mjs';
import { revealNavRow } from '../scripts/qa/nav-reveal.mjs';

const deckTitle = '梯度下降';
const cardTitle = '复习梯度下降';

async function seed(workspace) {
  const root = join(workspace, 'linked-library');
  const service = new StudyService(root);
  try {
    await service.store.update((state) => {
      state.decks.push({ id: 'grad', title: deckTitle, course: 'Math', cards: Array.from({ length: 8 }, (_, i) => ({
        id: `q${i}`, kind: 'flashcard', topic: deckTitle, prompt: `Gradient question ${i}`, answer: `Answer ${i}`,
        citations: [], options: [], requires: [],
      })) });
    });
  } finally { await service.dispose(); }
  return root;
}

async function clickAction(page, button, action) {
  await button.waitFor({ state: 'visible' }).catch(async (cause) => {
    const visible = await page.locator('dialog[open], .board-timer__idle, .board-timer-bar').allInnerTexts();
    throw new Error(`Missing ${action} control: ${visible.join(' | ')}`, { cause });
  });
  const [response] = await Promise.all([
    page.waitForResponse((reply) => reply.url().endsWith('/api/call') && reply.request().postDataJSON()?.action === action),
    button.click(),
  ]);
  const result = await response.json();
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.value;
}

test('board detail confirms a local binding, returns from practice and offers a bounded sticky-timer round', { timeout: 300_000 }, async (t) => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  const dist = await mkdtemp(join(tmpdir(), 'board-practice-preview-'));
  let running;
  let heldPlan;
  t.after(async () => {
    heldPlan?.release('daily.plan.get');
    await browser.close();
    await running?.close();
    await rm(dist, { recursive: true, force: true });
  });
  await buildPreview({ outdir: dist });
  running = await startLateServer({ distDir: dist, seed });
  await running.api('binding.set', { root: running.seeded });
  const date = localDate();
  const plan = await running.api('daily.plan.suggest', { date, minutes: 20 });
  const accepted = await running.api('daily.plan.accept', { date, proposalId: plan.proposal.id });
  const task = accepted.tasks.find((row) => row.kind === 'practice');
  assert.ok(task);
  const board = await running.api('board.get');
  const added = await running.api('board.card.add', { revision: board.revision, title: cardTitle, plannedDate: date });
  const card = Object.values(added.cards).find((row) => row.title === cardTitle);
  const foreignTitle = '另一门课的梯度下降';
  const initial = await running.api('board.card.add', { revision: added.revision, title: foreignTitle, plannedDate: date,
    studyRef: { root: join(running.base, 'other-library'), kind: 'deck', id: 'grad' } });
  const { page, errors } = await openPage(browser, running, { lang: 'zh', theme: 'light' });
  heldPlan = await holdActions(page, ['daily.plan.get']);
  await page.goto(running.server.url);
  // The app opens on the library desk (ui/DESIGN.md); 待办 is one press away and 今日 is its default view.
  await (await revealNavRow(page, 'board')).click();
  const today = page.locator('.board-today');
  const row = today.locator(`[data-card-id="${card.id}"]`);
  const dialog = page.getByRole('dialog', { name: '编辑待办' });
  await today.getByRole('button', { name: foreignTitle, exact: true }).click();
  assert.equal(await dialog.getByText('关联当前学习库内容', { exact: true }).count(), 0);
  assert.equal(await dialog.getByRole('button', { name: '练习关联题目' }).count(), 0);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  const pickDeck = async () => {
    await row.locator('.board-card__title').click();
    await dialog.getByText('关联当前学习库内容', { exact: true }).click();
    const select = dialog.getByRole('combobox', { name: '关联内容' });
    const choice = select.getByRole('option').filter({ hasText: deckTitle });
    await select.selectOption(await choice.getAttribute('value'));
  };

  await pickDeck();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  assert.equal((await running.api('board.get')).cards[card.id].studyRef, undefined);
  await pickDeck();
  await clickAction(page, dialog.getByRole('button', { name: '保存', exact: true }), 'board.card.edit');
  const saved = await running.api('board.get');
  assert.deepEqual(saved.cards[card.id].studyRef, { root: running.seeded, kind: 'deck', id: 'grad' });
  assert.notEqual(saved.cards[card.id].origin.workspace, running.seeded);
  assert.deepEqual(Object.keys(saved.cards).sort(), Object.keys(initial.cards).sort());

  await row.locator('.board-card__title').click();
  assert.equal(await dialog.getByText('关联当前学习库内容', { exact: true }).count(), 0);
  const run = await clickAction(page, dialog.getByRole('button', { name: '练习关联题目' }), 'review.start');
  assert.equal(run.total, 8);
  const back = page.getByRole('button', { name: '返回待办', exact: true });
  await back.click();
  const cardStarted = await clickAction(page, row.getByRole('button', { name: /开始专注/ }), 'board.timer.start');
  assert.equal(cardStarted.timer?.cardId, card.id);
  await page.setViewportSize({ width: 390, height: 844 });
  const bar = page.locator('.board-timer-bar');
  await bar.waitFor({ state: 'visible' });
  const { timer } = await running.api('board.get');
  await page.clock.setFixedTime(new Date(Date.parse(timer.startedAt) + timer.durationMinutes * 60_000 + 1));
  await clickAction(page, bar.getByRole('button', { name: /^记 \d+ 分钟$/ }), 'board.timer.complete');
  await page.clock.setFixedTime(new Date());
  const check = await clickAction(page, bar.getByRole('button', { name: '收官自检（最多 5 题）' }), 'review.start');
  assert.equal(check.total, 5);
  assert.notEqual(check.id, run.id);
  await back.click();
  const after = await running.api('board.get');
  assert.equal(after.timeLog.filter((log) => log.cardId === card.id).length, 1);
  assert.equal(after.columns.find((col) => col.done).cardIds.includes(card.id), false);

  await page.setViewportSize({ width: 1280, height: 900 });
  const planRow = today.locator(`[data-card-id="${task.id}"]`);
  const panel = today.locator('.board-timer');
  let startCount = 0;
  let releaseStart;
  const startHeld = new Promise((done) => { releaseStart = done; });
  let onStartSeen;
  const startSeen = new Promise((done) => { onStartSeen = done; });
  const holdStartRoute = async (route) => {
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch { /* not JSON */ }
    if (body.action !== 'board.timer.start') return route.fallback();
    startCount += 1;
    if (startCount === 1) {
      onStartSeen();
      await startHeld;
    }
    return route.fallback();
  };
  await page.route('**/api/call', holdStartRoute);
  const fullscreen = page.locator('dialog.board-focus-dialog[open]');
  try {
    const startPromise = clickAction(page, planRow.getByRole('button', { name: /开始专注/ }), 'board.timer.start');
    await startSeen;
    // Overlapping click on the still-idle fullscreen button while board.timer.start is in flight
    // must be dropped by useBoardTimer's single-flight guard rather than overwriting with 自由专注.
    await panel.locator('.board-timer__idle').getByRole('button', { name: '全屏专注' }).click();
    releaseStart();
    const planStarted = await startPromise;
    assert.equal(planStarted.timer?.cardId, task.id);
    const activeTimer = panel.locator('.board-timer__active');
    await activeTimer.waitFor({ state: 'visible' });
    assert.equal((await activeTimer.locator('.board-timer__target').innerText()).trim(), task.title);
    await panel.locator('.board-timer__head-actions').getByRole('button', { name: '全屏专注' }).click();
    await fullscreen.waitFor({ state: 'visible' });
    const fullscreenTitle = (await fullscreen.locator('.board-focus-stage__title').innerText()).trim();
    assert.equal(fullscreenTitle, task.title);
    assert.notEqual(fullscreenTitle, '自由专注');
    assert.equal(startCount, 1, 'overlapping idle fullscreen click must not send a second board.timer.start');
  } finally {
    releaseStart();
    await page.unroute('**/api/call', holdStartRoute).catch(() => {});
  }
  await clickAction(page, fullscreen.getByRole('button', { name: /完成，记 \d+ 分钟/ }), 'board.timer.complete');
  await panel.getByRole('button', { name: '休息 5 分钟', exact: true }).waitFor({ state: 'visible' });
  const practice = panel.getByRole('button', { name: /^(?:开始|继续)计划练习$/ });
  assert.equal(await practice.count(), 0, 'the focus is complete while the daily plan is still loading');
  assert.equal(heldPlan.seen('daily.plan.get'), true);
  heldPlan.release('daily.plan.get');
  heldPlan = null;
  const planned = await clickAction(page, practice, 'daily.plan.start');
  assert.equal(planned.task.id, task.id);
  await back.click();
  await planRow.locator('.board-card__title').click();
  const resumed = await clickAction(page, dialog.getByRole('button', { name: '继续计划练习' }), 'daily.plan.start');
  assert.equal(resumed.run.id, planned.run.id);
  assert.equal(resumed.task.progress.done, 0);
  assert.deepEqual(errors, []);
});
