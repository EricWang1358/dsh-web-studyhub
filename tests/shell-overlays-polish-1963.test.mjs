/* global window, document */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseCss } from '../scripts/qa/guardrail-baseline.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const mod = await loadUi(`
  export { setUiLanguage } from './ui/i18n.js';
  export { default as DeskAtelierPanel } from './ui/desk-atelier/DeskAtelierPanel.jsx';
  export { startSoundscape, stopSoundscape, resetSoundscapeEngineForTests } from './ui/desk-atelier/soundscape-engine.js';
  export { default as Inbox, handleMailboxKeyDown, moveMailboxFocus } from './ui/Inbox.jsx';
  export { default as AppTopbar } from './ui/app/AppTopbar.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { NavFold } from './ui/SideNav.jsx';
`);

const {
  setUiLanguage,
  DeskAtelierPanel,
  startSoundscape,
  stopSoundscape,
  resetSoundscapeEngineForTests,
  Inbox,
  handleMailboxKeyDown,
  AppTopbar,
  AppContext,
  NavFold,
} = mod;

const h = React.createElement;
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const splitSelectors = (sel) => sel.split(/,(?![^(]*\))/).map((s) => s.trim());
const declsFor = (sheet, selector) => sheet.declarations.filter(
  (d) => splitSelectors(d.ctx.at(-1) || '').includes(selector),
);

/* ── (a) DeskAtelierPanel: calm secondary play control, flattened master box & calm resting borders ── */
test('1963(a): DeskAtelierPanel play button is never primary and uses calm tonal styling when playing', async () => {
  setUiLanguage('zh');
  resetSoundscapeEngineForTests();
  try {
    const idleHtml = renderToStaticMarkup(h(DeskAtelierPanel));
    const idlePlayBtn = idleHtml.match(/<button[^>]*>[\s\S]*?播放[\s\S]*?<\/button>/)?.[0] || '';
    assert.ok(idlePlayBtn, 'renders the play button');
    assert.doesNotMatch(idlePlayBtn, /sh-btn--primary/, 'atelier play button must not render a second vermilion primary button');
    assert.match(idlePlayBtn, /sh-btn--secondary/, 'atelier play button uses secondary variant');

    startSoundscape();
    const playingHtml = renderToStaticMarkup(h(DeskAtelierPanel));
    const stopBtn = playingHtml.match(/<button[^>]*>[\s\S]*?停止[\s\S]*?<\/button>/)?.[0] || '';
    assert.ok(stopBtn, 'renders the stop button while playing');
    assert.doesNotMatch(stopBtn, /sh-btn--primary/);
    assert.match(stopBtn, /sh-btn--secondary/);
    assert.match(stopBtn, /is-playing/, 'playing state uses calm tonal class');
  } finally {
    stopSoundscape({ immediate: true });
    resetSoundscapeEngineForTests();
  }

  const sheet = parseCss(await read('ui/desk-atelier/desk-atelier.css'));
  const masterDecls = declsFor(sheet, '.desk-atelier__master');
  assert.equal(masterDecls.some((d) => d.prop === 'background' && /var\(--bg-sunken\)/.test(d.value)), false, 'master volume row is flattened (no sunken nested box)');
  assert.equal(masterDecls.some((d) => d.prop === 'border'), false, 'master volume row has no full box border');
  assert.equal(masterDecls.some((d) => d.prop === 'border-radius'), false, 'master volume row has no nested card radius');

  const presetDecls = declsFor(sheet, '.desk-atelier__preset');
  assert.ok(presetDecls.some((d) => (d.prop === 'border' || d.prop === 'border-color') && /transparent/.test(d.value)), 'preset cards calm their resting border');

  const moodDecls = declsFor(sheet, '.desk-atelier__mood');
  assert.ok(moodDecls.some((d) => (d.prop === 'border' || d.prop === 'border-color') && /transparent/.test(d.value)), 'lighting chips calm their resting border');
});

/* ── (b) Inbox: quiet read-all, popover shadow, tight count badge, inline mark-read & keyboard/click behavior ── */
test('1963(b): Inbox uses quiet read-all & undo, popover elevation, snug <=18px count badge, inline mark-read, accessible DOM order & intact keyboard navigation', async () => {
  setUiLanguage('zh');
  const items = [
    { id: 'm1', kind: 'improve', label: '质量提升', prompt: 'chapter1.pdf', deckTitle: '设计模式', detail: '已提取 24 页', at: new Date().toISOString(), read: false, canRevert: true },
    { id: 'm2', kind: 'followup', label: '讲解追问', prompt: '为什么用 Bridge？', deckTitle: '设计模式', detail: '解耦抽象与实现', at: new Date().toISOString(), read: true },
  ];
  const html = renderToStaticMarkup(h(Inbox, {
    inbox: { unread: 1, items },
    onOpen() {},
    onReadAll() {},
    onToggleRead() {},
    onUndo() {},
    defaultOpen: true,
  }));

  const readAllBtn = html.match(/<button[^>]*mailbox__read-all[^>]*>[\s\S]*?<\/button>/)?.[0] || '';
  assert.ok(readAllBtn, 'renders 全部已读 button');
  assert.match(readAllBtn, /sh-btn--quiet/, '全部已读 uses quiet variant');
  assert.doesNotMatch(readAllBtn, /sh-btn--link/, '全部已读 is not an accent link');

  assert.doesNotMatch(html, /sh-btn--link/, 'mailbox panel renders zero red-accent link buttons even when canRevert/onUndo is present');
  assert.doesNotMatch(html, /mailbox__row-actions|mailbox__undo-row/, 'no separate full-row bottom action bar on rows');

  const topBlocks = [...html.matchAll(/<div class="mailbox__top">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  assert.equal(topBlocks.length, 2, 'each letter renders a metadata top row');
  for (const top of topBlocks) {
    assert.match(top, /class="mailbox__meta"/, 'metadata stays in its named region');
    assert.doesNotMatch(top, /mailbox__actions|mailbox__read-toggle/, 'actions stay outside the labelled metadata region');
  }
  const actionBlocks = [...html.matchAll(/<span class="mailbox__actions">([\s\S]*?)<\/span>/g)].map((m) => m[1]);
  assert.equal(actionBlocks.length, 2, 'each letter renders one action group beside its metadata');
  for (const actions of actionBlocks) assert.match(actions, /mailbox__read-toggle/, 'read toggle stays in the action group');
  assert.match(actionBlocks[0], /sh-btn--quiet[^"]*mailbox__undo/, 'revert action stays in the action group as a quiet button');

  // DOM order & screen-reader labelling: .mailbox__item precedes .mailbox__read-toggle and aria-labelledby covers unread + metadata + body
  const entryStarts = [...html.matchAll(/<div class="mailbox__entry[^"]*"[^>]*>/g)].map((m) => m.index);
  const entries = entryStarts.map((start, index) => html.slice(start, entryStarts[index + 1] ?? html.length));
  assert.equal(entries.length, 2, 'renders two .mailbox__entry containers');
  for (const entry of entries) {
    const itemPos = entry.indexOf('mailbox__item');
    const togglePos = entry.indexOf('mailbox__read-toggle');
    assert.ok(itemPos >= 0 && togglePos > itemPos, '.mailbox__item must precede .mailbox__read-toggle in DOM order');
  }
  const firstItemOpen = entries[0].match(/<button[^>]*mailbox__item[^>]*>/)?.[0] || '';
  const labelledBy = firstItemOpen.match(/aria-labelledby="([^"]+)"/)?.[1]?.split(/\s+/) || [];
  assert.equal(labelledBy.length, 2, '.mailbox__item references both metaId and bodyId via aria-labelledby');
  const [metaId, bodyId] = labelledBy;
  const metaStart = entries[0].indexOf(`<span id="${metaId}"`);
  const actionStart = entries[0].indexOf('<span class="mailbox__actions"');
  const metaSpan = metaStart >= 0 && actionStart > metaStart ? entries[0].slice(metaStart, actionStart) : '';
  assert.match(metaSpan, /sh-visually-hidden">未读/, 'aria-labelledby meta region carries visually-hidden 未读 state');
  assert.match(metaSpan, /质量提升/, 'aria-labelledby meta region carries kind badge label');
  assert.match(metaSpan, /mailbox__deck">设计模式/, 'aria-labelledby meta region carries deck title');
  assert.match(metaSpan, /mailbox__time/, 'aria-labelledby meta region carries relative time');
  assert.match(entries[0], new RegExp(`<span id="${bodyId}"[^>]*class="mailbox__body"`), 'aria-labelledby body region covers prompt/detail');

  const itemButtons = [...html.matchAll(/<button[^>]*mailbox__item[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1]);
  assert.equal(itemButtons.length, 2);
  for (const body of itemButtons) {
    assert.doesNotMatch(body, /mailbox__read-toggle/, 'mark-read button stays outside .mailbox__item (no nested buttons)');
  }

  // Keyboard ↑/↓/R behavior stays intact
  const focused = [];
  const toggled = [];
  const makeRow = (id) => {
    const item = { tagName: 'BUTTON', id, disabled: false, focus: () => focused.push(id), scrollIntoView: () => {} };
    const row = {
      getAttribute: (name) => (name === 'data-scroll-key' ? id : null),
      querySelector: (sel) => (sel === '.mailbox__item' ? item : sel === '[data-letter-id]' ? { getAttribute: () => id } : null),
    };
    item.closest = (sel) => (sel === '.mailbox__list' || sel === '.mailbox__row' ? row : null);
    return item;
  };
  const rows = [makeRow('m1'), makeRow('m2')];
  const panelEl = { querySelectorAll: (sel) => (sel === '.mailbox__item:not(:disabled)' ? rows : []) };
  const keyEvent = (key, target) => ({ key, target, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {} });

  assert.equal(handleMailboxKeyDown(panelEl, keyEvent('ArrowDown', rows[0]), { items, onToggleRead: (m) => toggled.push(m.id) }), true);
  assert.equal(focused.at(-1), 'm2');
  assert.equal(handleMailboxKeyDown(panelEl, keyEvent('ArrowUp', rows[1]), { items, onToggleRead: (m) => toggled.push(m.id) }), true);
  assert.equal(focused.at(-1), 'm1');
  assert.equal(handleMailboxKeyDown(panelEl, keyEvent('R', rows[0]), { items, onToggleRead: (m) => toggled.push(m.id) }), true);
  assert.deepEqual(toggled, ['m1']);

  const sheet = parseCss(await read('ui/inbox.css'));
  const entryDecls = declsFor(sheet, '.mailbox__entry');
  assert.ok(entryDecls.some((d) => d.prop === 'grid-template-areas' && /"meta actions"\s+"body body"/.test(d.value)),
    'wide rows place metadata and actions on one grid line');
  assert.ok(declsFor(sheet, '.mailbox__actions').some((d) => d.prop === 'grid-area' && d.value === 'actions'),
    'action group owns the actions grid area');
  assert.ok(sheet.declarations.some((d) => d.prop === 'grid-template-areas' && /"meta"\s+"body"\s+"actions"/.test(d.value)),
    'narrow rows move the action group below the message body');
  const panelDecls = declsFor(sheet, '.mailbox__panel');
  assert.ok(panelDecls.some((d) => d.prop === 'box-shadow' && d.value === 'var(--shadow-popover)'), '.mailbox__panel aligns shadow with --shadow-popover');
  assert.ok(panelDecls.some((d) => d.prop === 'border' && /var\(--line-strong\)/.test(d.value)), '.mailbox__panel aligns border with --line-strong');

  const countDecls = declsFor(sheet, '.mailbox__count');
  const heightPx = Number(countDecls.find((d) => d.prop === 'height')?.value.match(/^(\d+)px$/)?.[1]);
  const minWidthPx = Number(countDecls.find((d) => d.prop === 'min-width')?.value.match(/^(\d+)px$/)?.[1]);
  const rightPx = Number(countDecls.find((d) => d.prop === 'right')?.value.match(/^(-?\d+)px$/)?.[1]);
  assert.ok(heightPx >= 16 && heightPx <= 18, `expected .mailbox__count height 16-18px, got ${heightPx}`);
  assert.ok(minWidthPx >= 16 && minWidthPx <= 18, `expected .mailbox__count min-width 16-18px, got ${minWidthPx}`);
  assert.ok(rightPx >= -4, `expected .mailbox__count right >= -4px so it does not crowd atelier icon, got ${rightPx}`);
  assert.equal(countDecls.some((d) => d.prop === 'background' && d.value === 'var(--text)'), false, '.mailbox__count avoids glaring --text solid fill');

  assert.equal(declsFor(sheet, '.mailbox__row-actions').length, 0, 'obsolete .mailbox__row-actions CSS is removed');
  const badgeDecls = declsFor(sheet, '.mailbox__top .mailbox__badge');
  assert.ok(badgeDecls.some((d) => d.prop === 'flex' && d.value === 'none'), 'inbox kind badge never shrinks: shrinking crushes CJK labels to one character per line');
  assert.ok(badgeDecls.some((d) => d.prop === 'white-space' && d.value === 'nowrap'), 'inbox kind badge keeps its label on one line; the deck title truncates instead');
  assert.equal(sheet.declarations.some((d) => d.prop === 'background' && d.value === 'var(--warn-solid)'), false, 'unread dot drops clashing --warn-solid fill');
});

/* ── (c) AppTopbar .environment-status: quiet connected pill, semantic non-connected states ── */
test('1963(c): .environment-status is quiet when connected and preserves semantic cues for busy/warning/error', async () => {
  setUiLanguage('zh');
  const makeApp = ({ data, connection = {}, busy = false } = {}) => ({
    data,
    core: { busy, act() {}, quick: {}, quickApi: { failures: {} } },
    nav: { page: 'today', navigate() {} },
    connection: { binding: { root: '/tmp/ws/.dsh-study' }, running: false, publishing: false, syncIssue: '', syncTransient: false, ...connection },
    inbox: { openInboxItem() {} },
    settingsEntry: { setSettingsFocus() {} },
    shell: { navDrawer: false, navOpen: false, setNavOpen() {} },
    learn: null,
    session: null,
    lib: { modal: null },
  });
  const renderBar = (opts) => renderToStaticMarkup(
    h(AppContext.Provider, { value: makeApp(opts) }, h(AppTopbar, { title: '今日', minimal: false })),
  );

  const connected = renderBar({ data: { root: '/tmp/ws/.dsh-study', model: { ready: true, label: 'DeepSeek' }, inbox: { unread: 0, items: [] } } });
  const connectedBtn = connected.match(/<button[^>]*environment-status[^>]*>/)?.[0] || '';
  assert.match(connectedBtn, /sh-btn--quiet/, 'connected status uses quiet button base');
  assert.match(connectedBtn, /data-state="connected"/, 'connected status exposes data-state="connected"');

  const busyHtml = renderBar({ data: { root: '/tmp/ws/.dsh-study', model: { ready: true }, inbox: { unread: 0, items: [] } }, connection: { running: true } });
  assert.match(busyHtml.match(/<button[^>]*environment-status[^>]*>/)?.[0] || '', /data-state="busy"/);

  const errorHtml = renderBar({ data: null });
  assert.match(errorHtml.match(/<button[^>]*environment-status[^>]*>/)?.[0] || '', /data-state="error"/);

  const warnHtml = renderBar({ data: { root: '/tmp/ws/.dsh-study', model: { ready: false }, inbox: { unread: 0, items: [] } } });
  assert.match(warnHtml.match(/<button[^>]*environment-status[^>]*>/)?.[0] || '', /data-state="warning"/);

  const sheet = parseCss(await read('ui/shell.css'));
  const statusDecls = declsFor(sheet, '.environment-status');
  assert.ok(statusDecls.some((d) => (d.prop === 'border' || d.prop === 'border-color') && /var\(--line-soft\)/.test(d.value)), 'resting status pill uses quiet --line-soft border');
  assert.ok(statusDecls.some((d) => d.prop === 'background' && d.value === 'transparent'), 'resting status pill uses transparent background');

  const folderModelDecls = [...declsFor(sheet, '.environment-status__folder'), ...declsFor(sheet, '.environment-status__model')];
  assert.equal(folderModelDecls.some((d) => d.prop === 'border-inline-start'), false, 'loud vertical separators between folder/model are removed');

  assert.ok(declsFor(sheet, '.environment-status[data-state="busy"]').some((d) => /var\(--warn-/.test(d.value)), 'busy state keeps semantic warning tokens');
  assert.ok(declsFor(sheet, '.environment-status[data-state="error"]').some((d) => /var\(--bad-/.test(d.value)), 'error/disconnected state keeps semantic error tokens');
});

/* ── (d) Select .sh-opt[data-highlighted]: soft background only, clear :focus-visible ring ── */
test('1963(d): .sh-opt[data-highlighted] has no hard outline while :focus-visible keeps the focus ring', async () => {
  const sheet = parseCss(await read('ui/components/select.css'));
  const highlighted = declsFor(sheet, '.sh-opt[data-highlighted]');
  assert.ok(highlighted.some((d) => d.prop === 'background' && d.value === 'var(--bg-hover)'), 'keeps soft background highlight');
  assert.equal(highlighted.some((d) => d.prop === 'outline' || d.prop === 'outline-offset'), false, 'removes hard 1px outline on hover/highlight');

  const focusVisible = declsFor(sheet, '.sh-opt:focus-visible');
  assert.ok(focusVisible.some((d) => d.prop === 'outline' && /var\(--accent-soft\)/.test(d.value)), 'keeps clear :focus-visible ring matching .sh-menu__item');
});

/* ── (e) SideNav NavFold: registry <Icon name="chevron" /> SVG, zero hand-drawn border chevron ── */
test('1963(e): SideNav NavFold renders registry chevron SVG and removes hand-drawn border CSS', async () => {
  setUiLanguage('zh');
  const closedHtml = renderToStaticMarkup(h(NavFold, {
    id: 'more',
    glyph: 'more',
    label: '更多',
    open: false,
    onToggle() {},
  }, h('span', null, 'child')));
  const chevronSpan = closedHtml.match(/<span class="nav-fold__chevron">([\s\S]*?)<\/span>/)?.[1] || '';
  assert.match(chevronSpan, /<svg[^>]*class="sh-icon\b/, 'renders registry Icon SVG inside .nav-fold__chevron');
  assert.match(chevronSpan, /viewBox="0 0 256 256"/, 'uses Phosphor registry glyph');

  const sheet = parseCss(await read('ui/side-groups.css'));
  const chevronDecls = declsFor(sheet, '.nav-fold__chevron');
  assert.equal(chevronDecls.some((d) => d.prop === 'border-right' || d.prop === 'border-bottom'), false, 'no hand-drawn CSS border chevron remains');
  assert.ok(chevronDecls.some((d) => d.prop === 'color' && d.value === 'var(--text-muted)'), 'default chevron color is --text-muted');

  const openDecls = declsFor(sheet, '.nav-fold__toggle[aria-expanded="true"] .nav-fold__chevron');
  assert.ok(openDecls.some((d) => d.prop === 'transform' && /rotate\(90deg\)/.test(d.value)), 'rotates 90deg when open');
});

/* ── Real Chromium layout & interaction verification for Inbox density, count badge clearance & click mark-read ── */
const browserBundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'jsx',
    contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import Inbox from './ui/Inbox.jsx';
      import DeskAtelierButton from './ui/desk-atelier/DeskAtelierButton.jsx';
      import styleCss from './ui/styles.js';
      const sheet = document.createElement('style');
      sheet.textContent = styleCss;
      document.head.append(sheet);
      const at = new Date().toISOString();
      const items = Array.from({ length: 5 }, (_, i) => ({
        id: 'm' + (i + 1),
        kind: i % 2 === 0 ? 'followup' : 'pdf-result',
        label: i % 2 === 0 ? '讲解追问' : 'PDF 转换完成',
        prompt: '第 ' + (i + 1) + ' 条学习提醒：如何区分桥接模式与适配器模式？',
        deckTitle: '设计模式',
        detail: '已补充对照要点与例题说明',
        at,
        read: i >= 3,
      }));
      window.inboxEvents = { opened: [], toggled: [] };
      const allReadItems = items.map((it) => ({ ...it, read: true }));
      const mode = window.__inboxTestMode || 'unread';
      createRoot(document.getElementById('root')).render(
        <div className="study-app" style={{ width: '960px', padding: '16px' }}>
          <div className="top-right" style={{ justifyContent: 'flex-end', width: '100%' }}>
            <Inbox
              inbox={mode === 'all-read' ? { unread: 0, items: allReadItems } : { unread: 3, items }}
              onOpen={(m) => window.inboxEvents.opened.push(m.id)}
              onReadAll={() => {}}
              onToggleRead={(m) => window.inboxEvents.toggled.push(m.id)}
              defaultOpen={mode !== 'all-read'}
            />
            <DeskAtelierButton />
          </div>
        </div>
      );
      window.harnessReady = true;
    `,
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  loader: { '.css': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'silent',
});
const browserScript = browserBundle.outputFiles[0].text;

let browser;
let browserUnavailable = false;
try {
  browser = await launchChromium();
} catch (error) {
  if (!/Executable doesn't exist|browserType\.launch/.test(String(error.message))) throw error;
  browserUnavailable = true;
}
after(() => browser?.close());

test('1963(browser): 360px inbox list fits >=4 entries, count badge clears atelier icon, and click mark-read works without opening item', { skip: browserUnavailable }, async (t) => {
  const context = await browser.newContext({ viewport: { width: 1024, height: 800 }, locale: 'zh-CN' });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
  await page.addScriptTag({ content: browserScript });
  await page.waitForFunction(() => window.harnessReady);
  await page.locator('.mailbox__panel').waitFor();

  const metrics = await page.evaluate(() => {
    const count = document.querySelector('.mailbox__count').getBoundingClientRect();
    const atelier = document.querySelector('.desk-atelier__toggle').getBoundingClientRect();
    const scroller = document.querySelector('.mailbox__scroll .sh-scroll__body') || document.querySelector('.mailbox__list');
    const scrollerRect = scroller.getBoundingClientRect();
    const rows = [...document.querySelectorAll('.mailbox__row')].map((el) => el.getBoundingClientRect());
    const visibleCount = rows.filter((r) => r.top >= scrollerRect.top - 1 && r.bottom <= scrollerRect.bottom + 1).length;
    return {
      countHeight: count.height,
      countRight: count.right,
      atelierLeft: atelier.left,
      visibleCount,
      rowHeights: rows.map((r) => Math.round(r.height)),
    };
  });

  assert.ok(metrics.countHeight <= 18.5, `count badge height <= 18px, got ${metrics.countHeight}`);
  assert.ok(metrics.countRight <= metrics.atelierLeft, `count badge (${metrics.countRight}) must not crowd atelier icon (${metrics.atelierLeft})`);
  assert.ok(metrics.visibleCount >= 4, `expected >=4 entries visible in 360px list, got ${metrics.visibleCount} (rowHeights=${JSON.stringify(metrics.rowHeights)})`);

  // Clicking inline mark-read calls onToggleRead without firing onOpen
  await page.locator('.mailbox__read-toggle').first().click();
  const afterToggle = await page.evaluate(() => window.inboxEvents);
  assert.deepEqual(afterToggle.toggled, ['m1']);
  assert.deepEqual(afterToggle.opened, []);

  // Clicking the letter item opens the letter
  await page.locator('.mailbox__item').first().click();
  const afterOpen = await page.evaluate(() => window.inboxEvents);
  assert.deepEqual(afterOpen.opened, ['m1']);

  // When unread === 0 (全部已读 disabled), opening the panel focuses the first .mailbox__item (not .mailbox__read-toggle)
  const readPage = await context.newPage();
  await readPage.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
  await readPage.evaluate(() => { window.__inboxTestMode = 'all-read'; });
  await readPage.addScriptTag({ content: browserScript });
  await readPage.waitForFunction(() => window.harnessReady);
  await readPage.locator('.mailbox__toggle').click();
  await readPage.locator('.mailbox__panel').waitFor();
  const focusedInfo = await readPage.evaluate(() => ({
    isItem: document.activeElement?.classList.contains('mailbox__item') || false,
    letterId: document.activeElement?.getAttribute('data-letter-id') || null,
  }));
  assert.deepEqual(focusedInfo, { isItem: true, letterId: 'm1' }, 'opening mailbox with unread=0 focuses first .mailbox__item');
});
