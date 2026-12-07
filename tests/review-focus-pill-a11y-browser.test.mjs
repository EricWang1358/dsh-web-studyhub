/* global window, document, KeyboardEvent */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

const HARNESS_SRC = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToastContext } from './ui/components/Feedback.jsx';
import { setUiLanguage } from './ui/i18n.js';
import ReviewFocusPill from './ui/review/ReviewFocusPill.jsx';

const BASE_NOW = Date.parse('2026-11-22T09:10:00.000Z');
const TODAY = '2026-11-22';

function makeBoard(activeTimer) {
  return {
    version: 1,
    revision: 1,
    columns: [{ id: 'todo', title: '待办', done: false, cardIds: [] }],
    cards: {},
    archived: [],
    timeLog: [],
    timerPrefs: { workMinutes: 25, breakMinutes: 5, sound: false, notify: false },
    timer: activeTimer ? {
      id: 't-active',
      mode: 'work',
      cardTitle: '微积分第 3 章',
      startedAt: '2026-11-22T09:00:00.000Z',
      durationMinutes: 25,
      pausedMs: 0,
    } : null,
  };
}

function Harness({ initialActive = false, initialGoal = 60, lang = 'zh' }) {
  setUiLanguage(lang);
  const [board, setBoard] = useState(() => makeBoard(initialActive));
  const [goal, setGoal] = useState(initialGoal);

  const mutate = async (action, args = {}) => {
    window.__rfpCalls.push({ action, args });
    if (action === 'board.timer.start') {
      setBoard((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        timer: {
          id: 't-' + (prev.revision + 1),
          mode: args.mode || 'work',
          cardTitle: args.cardTitle || '自由专注',
          startedAt: '2026-11-22T09:10:00.000Z',
          durationMinutes: args.durationMinutes || (args.mode === 'break' ? prev.timerPrefs.breakMinutes : prev.timerPrefs.workMinutes),
          pausedMs: 0,
        },
      }));
      return true;
    }
    if (action === 'board.timer.cancel') {
      setBoard((prev) => ({ ...prev, revision: prev.revision + 1, timer: null }));
      return true;
    }
    if (action === 'board.timer.complete') {
      setBoard((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        timer: null,
        timeLog: [...prev.timeLog, { id: 'log-' + prev.revision, cardTitle: prev.timer?.cardTitle || '自由专注', minutes: args.minutes || 10, date: TODAY }],
      }));
      return true;
    }
    if (action === 'board.timer.prefs') {
      setBoard((prev) => ({
        ...prev,
        revision: prev.revision + 1,
        timerPrefs: { ...prev.timerPrefs, workMinutes: args.workMinutes, breakMinutes: args.breakMinutes },
      }));
      return true;
    }
    return true;
  };

  return React.createElement(
    ToastContext.Provider,
    { value: { show: () => {}, dismiss: () => {} } },
    React.createElement(
      'div',
      { className: 'study-app', style: { padding: '24px' } },
      React.createElement(ReviewFocusPill, {
        boardState: { board, mutate },
        focusTitle: '微积分第 3 章',
        today: TODAY,
        nowMs: BASE_NOW,
        goal,
        onGoalChange: setGoal,
      }),
    ),
  );
}

let root = null;
window.mountRfp = (opts = {}) => {
  window.__rfpCalls = [];
  if (root) root.unmount();
  root = createRoot(document.getElementById('root'));
  root.render(React.createElement(Harness, opts));
};
`;

const bundle = await build({
  stdin: { contents: HARNESS_SRC, resolveDir: process.cwd(), loader: 'jsx' },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  loader: { '.css': 'text', '.jsx': 'jsx' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'silent',
});
const script = bundle.outputFiles[0].text;

let browser;
let launchError = null;
try {
  browser = await launchChromium();
} catch (error) {
  launchError = error;
}

after(async () => {
  if (browser) await browser.close();
});

async function openHarness(t, opts = {}) {
  if (!browser) {
    skipMissingChromium(t, launchError);
    return null;
  }
  const context = await browser.newContext({ viewport: { width: 900, height: 700 }, locale: 'zh-CN' });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('about:blank');
  await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: script });
  await page.evaluate((o) => window.mountRfp(o), opts);
  await page.locator('[data-testid="review-focus-pill"]').waitFor();
  return { page, errors };
}

test('ReviewFocusPill 改时长 wires conditional aria-controls, focuses first input, layers IME-guarded Escape, and restores focus on Cancel/Save', async (t) => {
  const session = await openHarness(t, { initialActive: false, initialGoal: 60 });
  if (!session) return;
  const { page, errors } = session;

  const moreBtn = page.locator('.rfp__more');
  await moreBtn.click();
  const dialog = page.locator('.rfp-pop[role="dialog"]');
  await dialog.waitFor();

  const prefsTrigger = dialog.getByRole('button', { name: '改时长' });
  assert.equal(await prefsTrigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await prefsTrigger.getAttribute('aria-controls'), null, 'aria-controls omitted while inline form is closed');

  // Open inline prefs form -> aria-controls points to form id and focus moves to 专注时长 NumberInput
  await prefsTrigger.click();
  const prefsForm = dialog.locator('form.rfp-pop__prefs');
  await prefsForm.waitFor();
  const formId = await prefsForm.getAttribute('id');
  assert.ok(formId && formId.length > 0, 'prefs form carries non-empty id');
  assert.equal(await prefsTrigger.getAttribute('aria-expanded'), 'true');
  assert.equal(await prefsTrigger.getAttribute('aria-controls'), formId);

  const workInput = prefsForm.locator('input[type="number"]').first();
  await page.waitForFunction(() => document.activeElement?.closest?.('form.rfp-pop__prefs') !== null);
  assert.equal(
    await page.evaluate(() => document.activeElement === document.querySelector('form.rfp-pop__prefs input[type="number"]')),
    true,
    'opening 改时长 moves focus to 专注时长 NumberInput',
  );

  // IME composing Escape (isComposing / keyCode 229) and defaultPrevented Escape must NOT close form or popover
  await page.evaluate(() => {
    const input = document.querySelector('form.rfp-pop__prefs input[type="number"]');
    const imeEvt = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true });
    input.dispatchEvent(imeEvt);
    const kc229 = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    Object.defineProperty(kc229, 'keyCode', { value: 229 });
    input.dispatchEvent(kc229);
    const prevented = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    prevented.preventDefault();
    input.dispatchEvent(prevented);
  });
  assert.equal(await prefsForm.count(), 1, 'IME and defaultPrevented Escape leave prefs form open');
  assert.equal(await dialog.count(), 1, 'popover stays open after guarded Escape');

  // First real Escape inside prefs form closes ONLY prefs form and restores focus to 改时长
  await page.keyboard.press('Escape');
  await prefsForm.waitFor({ state: 'detached' });
  assert.equal(await dialog.count(), 1, 'first Escape keeps popover open');
  assert.equal(await prefsTrigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await prefsTrigger.getAttribute('aria-controls'), null);
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.includes('改时长')),
    true,
    'first Escape restores focus to 改时长 button',
  );

  // Reopen, activate 取消 -> closes prefs form and restores focus to 改时长
  await prefsTrigger.click();
  await prefsForm.waitFor();
  await prefsForm.getByRole('button', { name: '取消' }).click();
  await prefsForm.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.includes('改时长')),
    true,
    '取消 restores focus to 改时长 button',
  );

  // Reopen, change work minutes, submit 保存设置 -> closes prefs form and restores focus to 改时长
  await prefsTrigger.click();
  await prefsForm.waitFor();
  await workInput.fill('30');
  await prefsForm.getByRole('button', { name: '保存设置' }).click();
  await prefsForm.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.includes('改时长')),
    true,
    '保存设置 restores focus to 改时长 button',
  );

  // Reopen prefs, click outside popover to close -> reopening popover must NOT show stale prefs form
  await prefsTrigger.click();
  await prefsForm.waitFor();
  await page.mouse.click(5, 5);
  await dialog.waitFor({ state: 'detached' });
  await moreBtn.click();
  await dialog.waitFor();
  assert.equal(await dialog.locator('form.rfp-pop__prefs').count(), 0, 'closing popover resets prefsOpen');

  // Second Escape (when prefs is closed) closes the popover and restores focus to trigger
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => document.activeElement?.classList?.contains('rfp__more')),
    true,
    'Escape closes popover and restores focus to .rfp__more trigger',
  );
  assert.deepEqual(errors, []);
});

test('ReviewFocusPill 清除目标, 放弃这一个, and active<->idle timer transitions never drop focus to document.body', async (t) => {
  const session = await openHarness(t, { initialActive: true, initialGoal: 60 });
  if (!session) return;
  const { page, errors } = session;

  // Open active timer popover
  const activePill = page.locator('.rfp__btn[data-timer-state="running"]');
  await activePill.click();
  const dialog = page.locator('.rfp-pop[role="dialog"]');
  await dialog.waitFor();

  // 1. 清除目标 unmounts itself -> focus moves to 自定义今日目标题数 input (never document.body)
  const clearGoalBtn = dialog.getByRole('button', { name: '清除目标' });
  await clearGoalBtn.focus();
  await page.keyboard.press('Enter');
  await clearGoalBtn.waitFor({ state: 'detached' });
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute?.('aria-label')),
    '自定义今日目标题数',
    '清除目标 moves focus to 自定义今日目标题数 NumberInput',
  );

  // 2. 完成，记 10 分钟 transitions snap active -> idle while popover stays open -> focus moves to first idle timer action (开始计时)
  const completeBtn = dialog.getByRole('button', { name: /完成，记/ });
  await completeBtn.focus();
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: '开始计时' }).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.includes('开始计时')),
    true,
    'completing timer inside open popover keeps focus on 开始计时 instead of document.body',
  );

  // 3. 开始计时 inside open popover transitions snap idle -> active -> focus moves to first active timer action (暂停)
  await page.keyboard.press('Enter');
  await dialog.getByRole('button', { name: '暂停' }).waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.includes('暂停')),
    true,
    'starting timer inside open popover moves focus to 暂停 instead of document.body',
  );

  // 4. 放弃这一个 cancels timer and closes popover across snap active -> idle -> focus restores to .rfp__more trigger
  const cancelBtn = dialog.getByRole('button', { name: '放弃这一个' });
  await cancelBtn.focus();
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await page.locator('.rfp__more').waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.classList?.contains('rfp__more')),
    true,
    '放弃这一个 restores focus to .rfp__more trigger instead of document.body',
  );

  // 5. Starting timer from idle pill (.rfp__btn[data-timer-state="idle"]) swaps to active pill without dropping focus
  const idleStartBtn = page.locator('.rfp__btn[data-timer-state="idle"]');
  await idleStartBtn.focus();
  await page.keyboard.press('Enter');
  await page.locator('.rfp__btn[data-timer-state="running"]').waitFor();
  assert.equal(
    await page.evaluate(() => document.activeElement?.getAttribute?.('data-timer-state')),
    'running',
    'starting timer from external idle pill moves focus to active pill instead of document.body',
  );

  assert.deepEqual(errors, []);
});
