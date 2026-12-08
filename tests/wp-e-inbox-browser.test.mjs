/* global window, document, getComputedStyle */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { launchChromium } from '../scripts/qa/browser.mjs';

// UI wave 1, WP-E: the mailbox is a dialog panel, so focus goes in when it opens and comes back to the toggle on Escape,
// an outside press closes it without stealing focus, and the toggle closes it too. Needs a real browser.
const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import Inbox from './ui/Inbox.jsx';
  const nowIso = new Date().toISOString();
  const baseItems = [
    { id: 'm1', kind: 'pdf-result', label: 'PDF 转换完成', prompt: 'a.pdf', deckTitle: 'PDF 转换', detail: '', at: nowIso, read: false },
    { id: 'm2', kind: 'followup', label: '讲解追问', prompt: 'b.md', deckTitle: '设计模式', detail: '', at: nowIso, read: false },
  ];
  function makeInitial(scenario) {
    if (scenario === 'empty' || scenario === 'empty-with-tasks') return { unread: 0, items: [] };
    if (scenario === 'unread-empty') return { unread: 1, items: [] };
    if (scenario === 'all-read') return { unread: 0, items: baseItems.map((it) => ({ ...it, read: true })) };
    if (scenario === 'one-unread') return { unread: 1, items: [baseItems[0], { ...baseItems[1], read: true }] };
    if (scenario === 'two-unread') return { unread: 2, items: baseItems };
    if (scenario === 'long-rows') return {
      unread: 1,
      items: [
        { ...baseItems[0], id: 'long-1', kind: 'note', label: '笔记草稿', deckTitle: 'Java 00 · 纯零基础语法与内存模型',
          prompt: '2026-12-05 · Java 八股 · 每日学习总结', detail: '「Java 八股」今日学习总结已生成，可直接阅读', read: false },
        { ...baseItems[1], id: 'long-2', kind: 'note', label: '笔记草稿', deckTitle: 'Java 前置 07 · 数据结构算法与复杂度',
          prompt: '2026-12-04 · Java 八股 · 每日学习总结', detail: '「Java 八股」今日学习总结已整理，可直接阅读', read: true },
        { ...baseItems[1], id: 'long-3', kind: 'followup', label: '讲解追问', deckTitle: 'Java 00 · 纯零基础语法与内存模型',
          prompt: '假设对象 p1 有一个基本类型属性 int age', detail: '', read: true, canRevert: true },
      ],
    };
    return { unread: 1, items: [baseItems[0]] };
  }
  function Harness() {
    const scenario = window.__inboxScenario || 'default';
    const [inbox, setInbox] = useState(() => makeInitial(scenario));
    window.inboxEvents = window.inboxEvents || { opened: [], readAll: 0, toggled: [], tasksOpened: 0 };
    window.setInboxState = setInbox;
    const onReadAll = () => {
      window.inboxEvents.readAll += 1;
      setInbox((prev) => ({ unread: 0, items: prev.items.map((it) => ({ ...it, read: true })) }));
    };
    const onToggleRead = (letter) => {
      window.inboxEvents.toggled.push(letter.id);
      setInbox((prev) => {
        const items = prev.items.map((it) => (it.id === letter.id ? { ...it, read: !it.read } : it));
        return { unread: items.filter((it) => !it.read).length, items };
      });
    };
    return (
      <div className="study-app">
        <Inbox
          inbox={inbox}
          onOpen={(m) => window.inboxEvents.opened.push(m.id)}
          onReadAll={onReadAll}
          onToggleRead={onToggleRead}
          onUndo={() => {}}
          onOpenTasks={scenario === 'empty-with-tasks' ? () => { window.inboxEvents.tasksOpened += 1; } : undefined}
        />
        <button id="elsewhere" type="button">elsewhere</button>
      </div>
    );
  }
  createRoot(document.getElementById('root')).render(<Harness />);
  window.harnessReady = true;` },
bundle: true, write: false, format: 'iife', platform: 'browser', loader: { '.css': 'text' }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'silent' });
const script = bundle.outputFiles[0].text;

let browser, unavailable = false;
try { browser = await launchChromium(); }
catch (error) { if (!/Executable doesn't exist|browserType\.launch/.test(String(error.message))) throw error; unavailable = true; }
after(() => browser?.close());

async function open(t, scenario = 'default', { globalCss = false, locale = 'zh-CN', width = 900 } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 700 }, locale, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
  if (globalCss) {
    for (const name of ['tokens', 'base']) {
      await page.addStyleTag({ content: await readFile(new URL(`../ui/${name}.css`, import.meta.url), 'utf8') });
    }
    await page.addStyleTag({ content: 'html,body,#root{height:100%}body{margin:0;background:#161412}#root{padding:24px}#root .mailbox{margin-left:auto;align-self:flex-start}#elsewhere{display:none}' });
  }
  await page.evaluate((name) => { window.__inboxScenario = name; }, scenario);
  await page.addScriptTag({ content: script });
  await page.waitForFunction(() => window.harnessReady);
  return page;
}
const inside = page => page.evaluate(() => !!document.activeElement?.closest('.mailbox__panel'));
const onToggle = page => page.evaluate(() => document.activeElement?.classList.contains('mailbox__toggle'));

test('opening the mailbox moves focus into the panel; Escape closes it and returns focus to the toggle', { skip: unavailable }, async t => {
  const page = await open(t);
  await page.locator('.mailbox__toggle').click();
  await page.locator('.mailbox__panel').waitFor();
  assert.equal(await inside(page), true, 'focus is inside the dialog');
  await page.keyboard.press('Escape');
  await page.locator('.mailbox__panel').waitFor({ state: 'detached' });
  assert.equal(await onToggle(page), true, 'focus is back on the toggle');
});

test('an outside press closes the mailbox without taking focus; the toggle closes it too', { skip: unavailable }, async t => {
  const page = await open(t);
  await page.locator('.mailbox__toggle').click();
  await page.locator('.mailbox__panel').waitFor();
  await page.locator('#elsewhere').click();
  await page.locator('.mailbox__panel').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'elsewhere', 'focus stays where the learner went');
  await page.locator('.mailbox__toggle').click();
  await page.locator('.mailbox__panel').waitFor();
  await page.locator('.mailbox__toggle').click();
  await page.locator('.mailbox__panel').waitFor({ state: 'detached' });
  assert.equal(await onToggle(page), true);
});

test('long row metadata and an optional undo keep controls inside the panel across widths and languages', { skip: unavailable }, async t => {
  for (const [locale, width] of [['zh-CN', 900], ['en-US', 900], ['zh-CN', 320], ['en-US', 320]]) {
    const page = await open(t, 'long-rows', { globalCss: true, locale, width });
    await page.locator('.mailbox__toggle').click();
    await page.locator('.mailbox__panel').waitFor();
    await page.waitForFunction(() => document.head.querySelector('style[data-study-inbox]')?.textContent.includes('.mailbox__top'));

    const rows = await page.evaluate(() => {
      const panel = document.querySelector('.mailbox__panel').getBoundingClientRect();
      return [...document.querySelectorAll('.mailbox__row')].map((row) => {
        const meta = row.querySelector('.mailbox__meta').getBoundingClientRect();
        const body = row.querySelector('.mailbox__body').getBoundingClientRect();
        const actions = row.querySelector('.mailbox__actions').getBoundingClientRect();
        const entry = row.querySelector('.mailbox__entry');
        const box = row.getBoundingClientRect();
        return {
          display: getComputedStyle(entry).display,
          metaTop: meta.top,
          metaBottom: meta.bottom,
          bodyBottom: body.bottom,
          actionsTop: actions.top,
          actionsBottom: actions.bottom,
          actionsLeft: actions.left,
          actionsRight: actions.right,
          rowLeft: box.left,
          rowRight: box.right,
          panelLeft: panel.left,
          panelRight: panel.right,
        };
      });
    });

    for (const row of rows) {
      assert.equal(row.display, 'grid', `${locale} ${width}px: inbox stylesheet is active and owns the row layout`);
      if (row.panelRight - row.panelLeft > 300) {
        assert.ok(row.actionsTop < row.metaBottom && row.actionsBottom > row.metaTop,
          `${locale} ${width}px: read toggle shares the metadata row instead of wrapping below it: ${JSON.stringify(row)}`);
      } else {
        assert.ok(row.actionsTop >= row.bodyBottom - 1 && row.actionsTop >= row.metaBottom - 1,
          `${locale} ${width}px: narrow panel moves the action group below the message body: ${JSON.stringify(row)}`);
      }
      assert.ok(row.actionsLeft >= row.rowLeft - 1, `${locale} ${width}px: read toggle does not spill past the row start`);
      assert.ok(row.actionsRight <= row.rowRight + 1, `${locale} ${width}px: read toggle does not spill past the row end`);
      assert.ok(row.rowLeft >= row.panelLeft - 1 && row.rowRight <= row.panelRight + 1, `${locale} ${width}px: the row stays inside the panel`);
    }
  }
});

test('toggle aria-controls is absent when closed and matches the open dialog panel id', { skip: unavailable }, async t => {
  const page = await open(t, 'two-unread');
  const closed = await page.evaluate(() => {
    const toggle = document.querySelector('.mailbox__toggle');
    return {
      expanded: toggle.getAttribute('aria-expanded'),
      haspopup: toggle.getAttribute('aria-haspopup'),
      controls: toggle.getAttribute('aria-controls'),
    };
  });
  assert.deepEqual(closed, { expanded: 'false', haspopup: 'dialog', controls: null });

  await page.locator('.mailbox__toggle').focus();
  await page.keyboard.press('Enter');
  await page.locator('.mailbox__panel').waitFor();

  const opened = await page.evaluate(() => {
    const toggle = document.querySelector('.mailbox__toggle');
    const panel = document.querySelector('.mailbox__panel[role="dialog"]');
    return {
      expanded: toggle.getAttribute('aria-expanded'),
      controls: toggle.getAttribute('aria-controls'),
      panelId: panel?.getAttribute('id') || null,
    };
  });
  assert.equal(opened.expanded, 'true');
  assert.ok(opened.panelId, 'dialog panel carries a non-empty id');
  assert.equal(opened.controls, opened.panelId, 'toggle aria-controls points to the open dialog panel id');

  await page.keyboard.press('Escape');
  await page.locator('.mailbox__panel').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.mailbox__toggle').getAttribute('aria-controls'), null, 'aria-controls clears on close');
});

test('activating 全部已读 via Enter, Space, or click preserves focus inside the panel, updates live status, and keeps keyboard navigation working', { skip: unavailable }, async t => {
  for (const trigger of ['Enter', 'Space', 'click']) {
    const page = await open(t, 'two-unread');
    await page.locator('.mailbox__toggle').focus();
    await page.keyboard.press('Enter');
    await page.locator('.mailbox__panel').waitFor();

    const before = await page.evaluate(() => {
      const sub = document.querySelector('.mailbox__sub');
      return {
        onReadAll: document.activeElement?.classList.contains('mailbox__read-all') || false,
        role: sub?.getAttribute('role'),
        live: sub?.getAttribute('aria-live'),
        atomic: sub?.getAttribute('aria-atomic'),
        text: sub?.textContent?.trim(),
      };
    });
    assert.equal(before.onReadAll, true, `${trigger}: initial focus lands on 全部已读`);
    assert.equal(before.role, 'status', `${trigger}: .mailbox__sub has role="status"`);
    assert.equal(before.live, 'polite', `${trigger}: .mailbox__sub has aria-live="polite"`);
    assert.equal(before.atomic, 'true', `${trigger}: .mailbox__sub has aria-atomic="true"`);
    assert.equal(before.text, '2 条未读');

    if (trigger === 'click') await page.locator('.mailbox__read-all').click();
    else await page.keyboard.press(trigger);

    await page.waitForFunction(() => document.querySelector('.mailbox__read-all')?.disabled === true);
    const afterReadAll = await page.evaluate(() => ({
      disabled: document.querySelector('.mailbox__read-all')?.disabled || false,
      subText: document.querySelector('.mailbox__sub')?.textContent?.trim(),
      activeTag: document.activeElement?.tagName,
      isBody: document.activeElement === document.body,
      inPanel: !!document.activeElement?.closest('.mailbox__panel'),
      isFirstItem: document.activeElement?.classList.contains('mailbox__item')
        && document.activeElement?.getAttribute('data-letter-id') === 'm1',
      openPreviews: document.querySelectorAll('.mailbox-preview:popover-open').length,
      opened: window.inboxEvents.opened,
      readAllCalls: window.inboxEvents.readAll,
    }));
    assert.equal(afterReadAll.disabled, true, `${trigger}: 全部已读 becomes disabled`);
    assert.equal(afterReadAll.subText, '都看过了', `${trigger}: live status updates to 都看过了`);
    assert.equal(afterReadAll.isBody, false, `${trigger}: focus must not drop to document.body`);
    assert.equal(afterReadAll.inPanel, true, `${trigger}: focus stays inside .mailbox__panel`);
    assert.equal(afterReadAll.isFirstItem, true, `${trigger}: focus moves to first .mailbox__item`);
    assert.equal(afterReadAll.openPreviews, 0, `${trigger}: rescued focus stays quiet (no surprise preview tooltip)`);
    assert.deepEqual(afterReadAll.opened, [], `${trigger}: activating 全部已读 does not accidentally open a letter`);
    assert.equal(afterReadAll.readAllCalls, 1);

    await page.keyboard.press('ArrowDown');
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('data-letter-id')),
      'm2',
      `${trigger}: ArrowDown navigates to second letter`,
    );
    await page.keyboard.press('ArrowUp');
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute('data-letter-id')),
      'm1',
      `${trigger}: ArrowUp navigates back to first letter`,
    );
    await page.keyboard.press('Tab');
    assert.equal(await inside(page), true, `${trigger}: Tab stays inside panel controls`);

    // Keyboard arrow navigation opens the preview tooltip (WCAG 1.4.13); Escape dismisses it first, then closes the dialog.
    const hadOpenPreview = await page.evaluate(() => document.querySelectorAll('.mailbox-preview:popover-open').length > 0);
    if (hadOpenPreview) {
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.querySelectorAll('.mailbox-preview:popover-open').length === 0);
      assert.equal(await page.locator('.mailbox__panel').isVisible(), true, `${trigger}: first Escape dismisses preview tooltip only`);
    }
    await page.keyboard.press('Escape');
    await page.locator('.mailbox__panel').waitFor({ state: 'detached' });
    assert.equal(await onToggle(page), true, `${trigger}: Escape closes dialog and restores focus to toggle`);
  }

  // Immediate Escape right after Enter on 全部已读 (without arrowing into a tooltip) closes in a single press.
  const directPage = await open(t, 'two-unread');
  await directPage.locator('.mailbox__toggle').focus();
  await directPage.keyboard.press('Enter');
  await directPage.locator('.mailbox__panel').waitFor();
  await directPage.keyboard.press('Enter');
  await directPage.waitForFunction(() => document.querySelector('.mailbox__read-all')?.disabled === true);
  assert.equal(await inside(directPage), true);
  await directPage.keyboard.press('Escape');
  await directPage.locator('.mailbox__panel').waitFor({ state: 'detached' });
  assert.equal(await onToggle(directPage), true, 'single Escape after 全部已读 closes dialog and restores focus to toggle');
});

test('external unread drop rescues focus from 全部已读, while per-row mark-read keeps focus on its own toggle', { skip: unavailable }, async t => {
  // Background/external unread -> 0 while 全部已读 holds focus rescues focus to first item.
  const externalPage = await open(t, 'one-unread');
  await externalPage.locator('.mailbox__toggle').focus();
  await externalPage.keyboard.press('Enter');
  await externalPage.locator('.mailbox__panel').waitFor();
  assert.equal(await externalPage.evaluate(() => document.activeElement?.classList.contains('mailbox__read-all')), true);
  await externalPage.evaluate(() => {
    window.setInboxState((prev) => ({ unread: 0, items: prev.items.map((it) => ({ ...it, read: true })) }));
  });
  await externalPage.waitForFunction(() => document.querySelector('.mailbox__read-all')?.disabled === true);
  assert.equal(
    await externalPage.evaluate(() => document.activeElement?.classList.contains('mailbox__item')
      && document.activeElement?.getAttribute('data-letter-id') === 'm1'),
    true,
    'external unread drop rescues focus to first .mailbox__item',
  );

  // Marking the last unread row via its own toggle keeps focus on that toggle.
  const rowPage = await open(t, 'one-unread');
  await rowPage.locator('.mailbox__toggle').click();
  await rowPage.locator('.mailbox__panel').waitFor();
  await rowPage.locator('.mailbox__read-toggle').first().focus();
  await rowPage.keyboard.press('Enter');
  await rowPage.waitForFunction(() => document.querySelector('.mailbox__read-all')?.disabled === true);
  assert.equal(
    await rowPage.evaluate(() => document.activeElement?.classList.contains('mailbox__read-toggle')),
    true,
    'per-row read toggle retains focus instead of being hijacked',
  );
  assert.equal(await rowPage.locator('.mailbox__sub').textContent(), '都看过了');
});

test('empty inbox, all-read inbox, and stale unread-empty read-all keep focus inside the panel and close on Escape', { skip: unavailable }, async t => {
  for (const scenario of ['empty', 'empty-with-tasks', 'all-read']) {
    const page = await open(t, scenario);
    await page.locator('.mailbox__toggle').focus();
    await page.keyboard.press('Enter');
    await page.locator('.mailbox__panel').waitFor();
    const state = await page.evaluate(() => ({
      isBody: document.activeElement === document.body,
      inPanel: !!document.activeElement?.closest('.mailbox__panel'),
      isPanel: document.activeElement?.classList.contains('mailbox__panel') || false,
      isFirstItem: document.activeElement?.classList.contains('mailbox__item') || false,
    }));
    assert.equal(state.isBody, false, `${scenario}: focus must not fall to document.body`);
    assert.equal(state.inPanel, true, `${scenario}: focus stays inside .mailbox__panel`);
    if (scenario === 'empty') assert.equal(state.isPanel, true, 'empty inbox without task button focuses .mailbox__panel');
    if (scenario === 'all-read') assert.equal(state.isFirstItem, true, 'all-read inbox focuses first .mailbox__item');
    await page.keyboard.press('Escape');
    await page.locator('.mailbox__panel').waitFor({ state: 'detached' });
    assert.equal(await onToggle(page), true, `${scenario}: Escape returns focus to toggle`);
  }

  const stalePage = await open(t, 'unread-empty');
  await stalePage.locator('.mailbox__toggle').focus();
  await stalePage.keyboard.press('Enter');
  await stalePage.locator('.mailbox__panel').waitFor();
  await stalePage.keyboard.press('Enter');
  await stalePage.waitForFunction(() => document.querySelector('.mailbox__read-all')?.disabled === true);
  assert.equal(
    await stalePage.evaluate(() => document.activeElement?.classList.contains('mailbox__panel')),
    true,
    'stale unread-empty 全部已读 falls back cleanly to .mailbox__panel',
  );
  await stalePage.keyboard.press('Escape');
  await stalePage.locator('.mailbox__panel').waitFor({ state: 'detached' });
  assert.equal(await onToggle(stalePage), true);
});
