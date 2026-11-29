/* global document, window */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { Store } from '../lib/store.js';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { focusByKeyboard, launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

/* 「在右栏打开」 on the practice page moves THAT run into DSH's right sidebar and returns the main area to the conversation.
   The REAL host adapter (ui/host/workspace.jsx) and the REAL App run in Chromium against a real library; only DSH is faked:
   a ctx whose `sidebarRight.openTab` mounts the sidebar seat (as DSH does), an `openView('chat')` that takes the main seat away and a
   `layout.selectPanel(null)` that takes the top-level page away. The sidebar of the fake DSH can also be inert, throw or be missing:
   the 更多 › 在右栏打开 entry must then say why instead of doing nothing. A reading-started run (`run.reading`) and a library-started run are both covered. */
const bundle = await build({ stdin: { contents: `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import * as workspace from './ui/host/workspace.jsx';
  import { setUiLanguage } from './ui/i18n.js';
  setUiLanguage('zh');
  const seats = {}, roots = {}, log = window.dshLog = [];
  const rpc = { call: async (_route, _path, payload) => {
    const reply = await window.invokeStudy(payload.action, payload.args);
    return reply.ok ? { ok: true, value: reply.value } : { ok: false, error: { message: reply.error, code: reply.code } };
  } };
  // How this fake DSH's right sidebar behaves: works (mounts the seat), inert (openTab does nothing), throws, none (no sidebarRight service),
  // and the two of a DSH whose right sidebar belongs to the conversation panel: it mounts (after dshMountDelay ms) only once that panel has been
  // revealed by layout.selectPanel(null); before that openTab does nothing ('late') or throws ('late-throws').
  const mode = window.dshSidebar || 'works';
  let revealed = false;
  const mountLater = () => setTimeout(() => window.mountSidebar(), window.dshMountDelay || 0);
  const openTab = { works: (id) => { log.push('openTab:' + id); window.mountSidebar(); }, inert: (id) => { log.push('openTab:' + id); },
    throws: () => { throw new Error('right sidebar is not mounted'); },
    late: (id) => { log.push('openTab:' + id + (revealed ? '' : ':lost')); if (revealed && !window.sidebarMounting) { window.sidebarMounting = true; mountLater(); } },
    'late-throws': (id) => { if (!revealed) throw new Error('no right sidebar'); log.push('openTab:' + id); if (!window.sidebarMounting) { window.sidebarMounting = true; mountLater(); } } }[mode];
  const services = {
    connection: { rpc },
    layout: { selectPanel: (id) => {
      if (!window.dshReady) return; // the first-run landing selects the studyhub page: not what is under test
      log.push('selectPanel:' + id);
      if (id === null) { revealed = true; roots.page?.render(null); } else window.mountPage();
    } },
    sidebarRight: mode === 'none' ? undefined : { openTab, openResource() {} },
  };
  const ctx = { get: (name) => services[name], effect(fn) { fn(); }, inject: (_n, fn) => fn(ctx),
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: { inject: (_n, fn) => fn(), register: (descriptor, component) => { seats[descriptor.name + ':' + (descriptor.key || descriptor.id)] = component; return () => {}; } },
    sidebarRightTabs: { register: () => () => {} } };
  window.installDsh = () => workspace.apply(ctx, () => {});
  const mount = (slot, key, node, props) => { roots[key] ||= createRoot(document.getElementById(node)); roots[key].render(React.createElement(seats[slot], props)); };
  window.mountMain = () => mount('conversation.view:study-workspace', 'main', 'main', { sessionId: 's1',
    openView: (view) => { log.push('openView:' + view); roots.main.render(null); } });
  window.mountPage = () => mount('study-workspace.page:undefined', 'page', 'main', { sessionId: 's1' });
  window.mountSidebar = () => mount('sidebar.right.pane.tab:study-workspace', 'side', 'side', { sessionId: 's1' });
`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, platform: 'browser', format: 'iife',
  loader: { '.css': 'text' }, logLevel: 'silent' });

const cards = Array.from({ length: 4 }, (_, i) => ({
  id: `q${i}`, kind: 'quiz', topic: '主动回忆', prompt: `第 ${i + 1} 题：怎样用练习检查理解？`,
  answer: 'a', explanation: '不看答案，尝试解释推理，再对照反馈检查。',
  options: [{ id: 'a', text: '尝试回忆并解释推理', correct: true }, { id: 'b', text: '只看答案', correct: false }],
  review: { repetitions: 0, interval_days: 0, ease_factor: 2.5, due_at: null },
}));
const reading = { documentId: 'doc1', sourceId: 'src1', sectionTitle: '检索练习', page: 2, scope: { kind: 'here', count: 1, label: '这一页' } };

let sharedBrowserPromise = null;

async function getSharedBrowser(t) {
  if (!sharedBrowserPromise) {
    sharedBrowserPromise = launchChromium().catch((error) => {
      sharedBrowserPromise = null;
      throw error;
    });
  }
  try {
    return await sharedBrowserPromise;
  } catch (error) {
    skipMissingChromium(t, error);
    return null;
  }
}

after(async () => {
  const browser = await sharedBrowserPromise?.catch(() => null);
  await browser?.close();
});

async function open(t, { sidebar = 'works', withReading = true, premount = false, width = 1100, placement = 'main', mountDelay = 0 } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'open-in-sidebar-'));
  let server, context;
  t.after(async () => { await context?.close(); await server?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const store = new Store(join(root, 'library'));
  await store.update(state => { state.decks.push({ id: 'deck', title: '检索练习', course: '学习方法', cards }); });
  server = await createPreviewServer({ port: 0, libraryRoot: store.root, home: join(root, 'home'), model: createFakeModel() });
  await previewCall(server, 'review.start', { mode: 'path', scope: [{ deckId: 'deck', cardId: 'q0' }, { deckId: 'deck', cardId: 'q1' }],
    fresh: true, ...(withReading ? { reading } : {}) });
  const browser = await getSharedBrowser(t);
  if (!browser) return null;
  context = await browser.newContext({ locale: 'zh-CN', reducedMotion: 'reduce', viewport: { width, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.exposeFunction('invokeStudy', async (action, args) => {
    try { return { ok: true, value: await previewCall(server, action, args) }; }
    catch (error) { return { ok: false, error: error.message, code: error.code }; }
  });
  await page.route('**/*', route => route.request().url() === 'http://open-in-sidebar.test/'
    ? route.fulfill({ contentType: 'text/html', body: '<div id="main"></div><div id="side"></div>' }) : route.abort());
  await page.goto('http://open-in-sidebar.test/');
  await page.addScriptTag({ content: `window.dshSidebar = ${JSON.stringify(sidebar)};` });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate((where) => { window.installDsh(); where === 'page' ? window.mountPage() : window.mountMain(); }, placement);
  const mainSeat = page.locator('#main');
  await mainSeat.locator('.sidebar:visible, .nav-menu-toggle:visible').first().waitFor();
  await page.evaluate((delay) => { window.dshReady = true; window.dshMountDelay = delay; }, mountDelay);
  if (premount) {
    await page.evaluate(() => window.mountSidebar());
    await page.locator('#side .study-app').waitFor();
  }
  // A narrow seat has the sidebar in a drawer behind the top bar's menu button (#657).
  const menu = mainSeat.locator('.nav-menu-toggle');
  if (await menu.isVisible()) await menu.click();
  await mainSeat.getByRole('button', { name: /^回到题目/ }).first().click();
  await page.locator('#main .review-page').waitFor();
  return { page, errors };
}
/* 在右栏打开 moved from a button of its own into the practice toolbar's 更多 menu (#1752): reaching it is a step of its own, and choosing an item
   closes the menu, so a test that reads the entry a second time (busy, usable again) opens 更多 again. The trigger is looked up inside .review-page:
   the shell's nav fold carries the same 更多 name. Menu draws each item as <button role="menuitem" disabled> (ui/components/Menu.jsx), with no
   aria-busy: a wait is told by that `disabled`, and an item without it is the one that can be chosen again. */
const moreMenu = page => page.getByRole('menu', { name: '更多' });
const openMore = async page => {
  await page.locator('#main .review-page').getByRole('button', { name: '更多' }).click();
  await moreMenu(page).waitFor();
  return moreMenu(page);
};
const sidebarEntry = page => moreMenu(page).getByRole('menuitem', { name: '在右栏打开' });
const openInSidebar = async page => { await openMore(page); await sidebarEntry(page).click(); };
/* The entry's disabled state, waited for and then read back: Menu puts it on the item's button itself. */
const entryDisabled = (page, wanted) => page.waitForFunction(want => [...document.querySelectorAll('.sh-menu [role="menuitem"]')]
  .some(item => item.textContent.trim() === '在右栏打开' && item.disabled === want), wanted, { timeout: 5000 });
const reasonOf = page => page.getByText(/^没能放进右栏：/).first();

for (const [label, withReading, options] of [['a run started from the reader (run.reading)', true, {}], ['a run started from the library', false, {}],
  ['a reader run into a sidebar that is already open', true, { premount: true }], ['a reader run into a narrow sidebar', true, { width: 380 }]])
  test(`在右栏打开 moves ${label} into the sidebar seat and returns the main area to the conversation`, { timeout: 90000 }, async t => {
    const opened = await open(t, { withReading, ...options });
    if (!opened) return;
    const { page, errors } = opened;
    assert.equal(await page.locator('#main').getByRole('button', { name: '回到原文' }).count(), withReading ? 1 : 0);
    const text = (await page.locator('#main .review-page').getByText('怎样用练习检查理解？').first().textContent()).trim();
    await openInSidebar(page);
    // The sidebar seat shows the same run at the same card.
    await page.locator('#side .review-page').getByText(text, { exact: true }).first().waitFor({ timeout: 15000 });
    // The switch to the conversation comes after the seat has drawn the run, so wait for it (a slow runner read the log in between);
    // the log must then be exactly these two calls, in this order.
    await page.waitForFunction(() => window.dshLog.includes('openView:chat'), null, { timeout: 15000 }).catch(() => {});
    assert.deepEqual(await page.evaluate(() => window.dshLog), ['openTab:study-workspace', 'openView:chat']);
    assert.equal(await page.locator('#main').innerHTML(), '', 'the main area gave the question up');
    assert.deepEqual(errors, []);
  });

test('the top-level StudyHub page reveals the conversation once the sidebar has the run', { timeout: 90000 }, async t => {
  const opened = await open(t, { placement: 'page' });
  if (!opened) return;
  const { page, errors } = opened;
  await openInSidebar(page);
  await page.locator('#side .review-page').waitFor({ timeout: 15000 });
  const log = await page.evaluate(() => window.dshLog);
  assert.equal(log[0], 'selectPanel:null', 'the conversation is revealed first, the sidebar is asked for after it');
  assert.ok(log.length > 1 && log.slice(1).every(entry => entry === 'openTab:study-workspace'));
  assert.deepEqual(errors, []);
});

for (const sidebar of ['late', 'late-throws'])
  test(`the top-level page reveals the conversation first and asks again until a sidebar that only exists then takes the run (${sidebar})`, { timeout: 90000 }, async t => {
    const opened = await open(t, { placement: 'page', sidebar, mountDelay: 1200 });
    if (!opened) return;
    const { page, errors } = opened;
    await openInSidebar(page);
    await page.locator('#side .review-page').waitFor({ timeout: 15000 });
    const log = await page.evaluate(() => window.dshLog);
    assert.equal(log[0], 'selectPanel:null', 'the conversation is revealed before the sidebar is asked for');
    assert.ok(log.filter(entry => entry.startsWith('openTab:study-workspace')).length >= 1);
    assert.equal(await reasonOf(page).count(), 0, 'no failure is reported');
    assert.deepEqual(errors, []);
  });

test('a page whose sidebar never opens is brought back with what to do, and the run is not left for a later sidebar', { timeout: 90000 }, async t => {
  const opened = await open(t, { placement: 'page', sidebar: 'inert' });
  if (!opened) return;
  const { page } = opened;
  await openInSidebar(page);
  await reasonOf(page).waitFor({ timeout: 15000 });
  assert.match(await reasonOf(page).textContent(), /先回到主会话并打开右栏/);
  const log = await page.evaluate(() => window.dshLog);
  assert.equal(log[0], 'selectPanel:null');
  assert.equal(log.at(-1), 'selectPanel:studyhub', 'the learner is put back on the StudyHub page');
  assert.ok(log.filter(entry => entry === 'openTab:study-workspace').length >= 3, 'the sidebar was asked repeatedly');
  assert.equal(await page.locator('#main .study-app').count(), 1, 'StudyHub is on screen again');
  await page.evaluate(() => window.mountSidebar());
  await page.locator('#side .study-app').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#side .review-page').count(), 0, 'a failed handoff is not delivered later');
});

test('with no right sidebar in DSH the entry is not in 更多', { timeout: 90000 }, async t => {
  const opened = await open(t, { sidebar: 'none' });
  if (!opened) return;
  const menu = await openMore(opened.page);
  assert.ok(await menu.getByRole('menuitem').count() > 0, 'the menu itself is there');
  assert.equal(await sidebarEntry(opened.page).count(), 0, 'no entry that could only fail');
});

test('a sidebar that throws on openTab is explained in a sentence, the question stays, nothing is left to surprise a later sidebar', { timeout: 90000 }, async t => {
  const opened = await open(t, { sidebar: 'throws' });
  if (!opened) return;
  const { page } = opened;
  await openInSidebar(page);
  await reasonOf(page).waitFor({ timeout: 8000 });
  assert.match(await reasonOf(page).textContent(), /right sidebar is not mounted/);
  assert.deepEqual(await page.evaluate(() => window.dshLog), [], 'the main area stays on the question');
  assert.equal(await page.locator('#main .review-page').count(), 1);
  await openMore(page);
  await entryDisabled(page, false);
  assert.equal(await sidebarEntry(page).isEnabled(), true, 'the entry can be chosen again');
  await page.evaluate(() => window.mountSidebar());
  await page.locator('#side .study-app').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#side .review-page').count(), 0, 'a failed handoff is not delivered later');
});

test('a sidebar that never takes the run: busy while it waits, then the learner is told, and the question stays', { timeout: 90000 }, async t => {
  const opened = await open(t, { sidebar: 'inert' });
  if (!opened) return;
  const { page } = opened;
  await openInSidebar(page);
  // Choosing an item closes 更多, and the entry has no aria-busy of its own any more (the old toolbar button carried one): the wait is read where
  // the learner would see it, by opening 更多 again during the 6 s the handoff waits (HANDOFF_WAIT_MS), then from the item's own `disabled`.
  await openMore(page);
  await entryDisabled(page, true);
  assert.equal(await sidebarEntry(page).isDisabled(), true, 'choosing it again while it waits is impossible');
  await reasonOf(page).waitFor({ timeout: 12000 });
  // The failed handoff settles with the menu still open: the entry comes back to life in place.
  await entryDisabled(page, false);
  assert.equal(await sidebarEntry(page).isDisabled(), false, 'the entry is usable again');
  assert.deepEqual(await page.evaluate(() => window.dshLog), ['openTab:study-workspace'], 'no switch to the conversation without the run in the sidebar');
  assert.equal(await page.locator('#main .review-page').count(), 1);
  // The sidebar opens later by itself: it must not find the run the learner was told did not move.
  await page.evaluate(() => window.mountSidebar());
  await page.locator('#side .study-app').waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('#side .review-page').count(), 0);
});

test('the 在右栏打开 entry explains itself on hover or focus through the project Tooltip, not a title attribute', { timeout: 90000 }, async t => {
  const opened = await open(t);
  if (!opened) return;
  const { page } = opened;
  await openMore(page);
  const entry = sidebarEntry(page);
  assert.equal(await entry.getAttribute('title'), null);
  // The menu asks the project Tooltip for the words (Menu's `tip`), so the explanation is reachable from the keyboard too: one card, hidden until
  // the entry has focus. The sentence is the header button's, kept when the action moved into 更多.
  const tip = page.locator('#main .sh-menu [role="tooltip"]').filter({ hasText: '右栏' });
  assert.equal(await tip.count(), 1, 'the entry is described');
  assert.equal(await tip.isVisible(), false, 'hidden until hover or focus');
  await focusByKeyboard(entry);
  await tip.waitFor({ state: 'visible', timeout: 5000 });
  const words = await tip.textContent();
  assert.match(words, /主区域回到主会话/);
  assert.match(words, /接着/);
});
