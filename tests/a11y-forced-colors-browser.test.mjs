/* global document, getComputedStyle, localStorage */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { buildPreview } from '../scripts/build.mjs';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { focusByKeyboard, launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { scrubProcessEnv } from '../scripts/qa/env.mjs';
import { until } from './helpers/wait.mjs';

/* #2353, #2409: Under forced-colors: active (Windows High Contrast), <Switch> tracks/thumbs, <Combobox>/<Select>
   keyboard-highlighted options ([data-highlighted]), <SegmentedControl>, <Tabs>, and toggle/disabled <Button>
   must remain unmistakably visible and distinguishable across states (active/selected/pressed vs inactive,
   disabled, focus-visible). Under [data-contrast="high"], [data-highlighted] must render a clear surface +
   outline cue beyond the faint hover tint. */

/** Read the browser's resolved RGB values for CSS system colour keywords under the active media emulation. */
async function readSystemColors(page) {
  return page.evaluate(() => {
    const names = ['Canvas', 'CanvasText', 'ButtonText', 'Highlight', 'HighlightText', 'GrayText', 'ButtonBorder'];
    const host = document.querySelector('.study-app') || document.body;
    const out = {};
    for (const name of names) {
      const probe = document.createElement('span');
      probe.style.forcedColorAdjust = 'none';
      probe.style.backgroundColor = name;
      host.append(probe);
      out[name] = getComputedStyle(probe).backgroundColor;
      probe.remove();
    }
    return out;
  });
}

/** Read track and thumb computed visual properties of the Switch matching `selector`. */
async function readSwitchVisuals(page, selector) {
  return page.evaluate((sel) => {
    for (let pass = 0; pass < 2; pass += 1) {
      document.getAnimations().forEach((a) => { try { a.finish(); } catch { /* endless */ } });
    }
    const input = document.querySelector(sel);
    if (!input) return null;
    const track = input.nextElementSibling;
    const thumb = track?.querySelector('.sh-switch__thumb');
    if (!track || !thumb) return null;
    const inputStyle = getComputedStyle(input);
    const trackStyle = getComputedStyle(track);
    const thumbStyle = getComputedStyle(thumb);
    return {
      checked: input.checked,
      disabled: input.disabled,
      inputOpacity: inputStyle.opacity,
      trackBg: trackStyle.backgroundColor,
      trackBorder: trackStyle.borderTopColor,
      trackOpacity: trackStyle.opacity,
      trackOutlineStyle: trackStyle.outlineStyle,
      trackOutlineWidth: parseFloat(trackStyle.outlineWidth) || 0,
      trackOutlineColor: trackStyle.outlineColor,
      thumbBg: thumbStyle.backgroundColor,
    };
  }, selector);
}

/** Read computed style snapshots for every .sh-opt row inside the open popup. */
async function readPopupOptions(page) {
  return page.evaluate(() => {
    const popup = document.querySelector('.sh-pop__popup:not([data-closed])');
    if (!popup || popup.hasAttribute('data-starting-style')) return [];
    for (let pass = 0; pass < 2; pass += 1) {
      document.getAnimations().forEach((a) => { try { a.finish(); } catch { /* endless */ } });
    }
    return [...popup.querySelectorAll('.sh-opt:not(.sh-opt--context)')].map((el) => {
      const s = getComputedStyle(el);
      const label = el.querySelector('.sh-opt__label');
      const hint = el.querySelector('.sh-opt__hint');
      return {
        text: (el.textContent || '').trim(),
        highlighted: el.hasAttribute('data-highlighted'),
        selected: el.getAttribute('aria-selected') === 'true',
        disabled: el.hasAttribute('data-disabled') || el.getAttribute('aria-disabled') === 'true',
        bg: s.backgroundColor,
        color: s.color,
        outlineStyle: s.outlineStyle,
        outlineWidth: parseFloat(s.outlineWidth) || 0,
        outlineOffset: parseFloat(s.outlineOffset) || 0,
        outlineColor: s.outlineColor,
        labelColor: label ? getComputedStyle(label).color : s.color,
        hintColor: hint ? getComputedStyle(hint).color : null,
      };
    });
  });
}

/** Read computed visual properties for a control element matching `selector` (with optional child note selector). */
async function readControlVisuals(page, selector, { childSelector = null } = {}) {
  return page.evaluate(({ sel, childSel }) => {
    for (let pass = 0; pass < 2; pass += 1) {
      document.getAnimations().forEach((a) => { try { a.finish(); } catch { /* endless */ } });
    }
    const el = document.querySelector(sel);
    if (!el) return null;
    const s = getComputedStyle(el);
    const child = childSel ? el.querySelector(childSel) : null;
    return {
      text: (el.textContent || '').trim(),
      pressed: el.getAttribute('aria-pressed'),
      selected: el.getAttribute('aria-selected'),
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      bg: s.backgroundColor,
      color: s.color,
      borderColor: s.borderTopColor,
      opacity: s.opacity,
      boxShadow: s.boxShadow,
      outlineStyle: s.outlineStyle,
      outlineWidth: parseFloat(s.outlineWidth) || 0,
      outlineColor: s.outlineColor,
      childColor: child ? getComputedStyle(child).color : null,
    };
  }, { sel: selector, childSel: childSelector });
}

/** Read SegmentedControl thumb and segment states for the group matching `aria-label`. */
async function readSegmentedVisuals(page, ariaLabel) {
  return page.evaluate((label) => {
    for (let pass = 0; pass < 2; pass += 1) {
      document.getAnimations().forEach((a) => { try { a.finish(); } catch { /* endless */ } });
    }
    const group = document.querySelector(`.sh-seg[aria-label="${label}"]`);
    if (!group) return null;
    const thumb = group.querySelector('.sh-seg__thumb');
    const thumbStyle = thumb ? getComputedStyle(thumb) : null;
    const items = [...group.querySelectorAll(':scope > .sh-seg__item')].map((el) => {
      const s = getComputedStyle(el);
      return {
        text: (el.textContent || '').trim(),
        active: el.classList.contains('is-active') && el.getAttribute('aria-pressed') === 'true',
        disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
        bg: s.backgroundColor,
        color: s.color,
        borderColor: s.borderTopColor,
        opacity: s.opacity,
        outlineStyle: s.outlineStyle,
        outlineWidth: parseFloat(s.outlineWidth) || 0,
        outlineColor: s.outlineColor,
      };
    });
    return {
      dataThumb: group.getAttribute('data-thumb'),
      thumbDisplay: thumbStyle?.display ?? null,
      thumbOpacity: thumbStyle?.opacity ?? null,
      items,
    };
  }, ariaLabel);
}

test('forced-colors & high-contrast: live Switch, Combobox, Select, SegmentedControl, Tabs, and Button states stay visible (#2353, #2409)', { timeout: 300_000 }, async (t) => {
  let browser = null;
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }

  scrubProcessEnv();
  const baseDir = await mkdtemp(join(tmpdir(), 'study-a11y-forced-colors-'));
  const distDir = join(baseDir, 'dist');
  const libRoot = join(baseDir, 'library');
  let server = null;
  let context = null;
  t.after(async () => {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
    await rm(baseDir, { recursive: true, force: true, maxRetries: 15, retryDelay: 100 });
  });

  await mkdir(libRoot, { recursive: true });
  const service = new StudyService(libRoot);
  try {
    await service.call('snapshot');
    await service.store.update((state) => {
      state.courses ||= {};
      state.courses['分布式系统'] = { name: '分布式系统', exam: {} };
      state.courses['编译原理'] = { name: '编译原理', exam: {} };
      state.courses['操作系统'] = { name: '操作系统', exam: {} };
      state.decks.push(
        { id: 'd-dist', title: '共识算法', course: '分布式系统', cards: [{ id: 'c1', kind: 'flashcard', topic: 'Raft', objective: '掌握选主', prompt: 'Raft 任期？', answer: '单调递增', hint: '', explanation: '', misconception: '', citations: [] }] },
        { id: 'd-comp', title: '词法分析', course: '编译原理', cards: [{ id: 'c2', kind: 'flashcard', topic: 'DFA', objective: '构造 DFA', prompt: 'NFA 转 DFA？', answer: '子集构造法', hint: '', explanation: '', misconception: '', citations: [] }] },
      );
      state.focus = { ...(state.focus || {}), course: '分布式系统' };
    });
  } finally {
    await service.dispose?.();
  }

  await buildPreview({ outdir: distDir });
  server = await createPreviewServer({
    libraryRoot: libRoot,
    home: join(baseDir, 'home'),
    port: 0,
    model: createFakeModel({ latencyMs: 20 }),
    distDir,
  });

  context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
    forcedColors: 'active',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('study-ui-language', 'zh');
    localStorage.setItem('study-tour-dismissed', '1');
  });

  await page.goto(server.url);
  await page.locator('.study-app').waitFor({ state: 'visible' });
  const sys = await readSystemColors(page);
  assert.notEqual(sys.Highlight, sys.Canvas, 'emulated forced-colors distinguishes Highlight from Canvas');
  assert.notEqual(sys.CanvasText, sys.Canvas, 'emulated forced-colors distinguishes CanvasText from Canvas');
  assert.notEqual(sys.HighlightText, sys.Highlight, 'emulated forced-colors distinguishes HighlightText from Highlight');

  // ── 1. Live <Combobox> (StudyMap course switcher) under forced-colors: active ──
  const switcher = page.getByRole('combobox', { name: '切换当前课程' });
  await switcher.waitFor({ state: 'visible' });
  await switcher.click();
  await until(async () => (await readPopupOptions(page)).length >= 2, 'course Combobox options to render');

  // Move keyboard highlight via ArrowDown onto a non-selected course option.
  const comboOptions = await until(async () => {
    const opts = await readPopupOptions(page);
    const hi = opts.find((o) => o.highlighted && !o.selected && !o.disabled);
    if (hi) return opts;
    await page.keyboard.press('ArrowDown');
    return null;
  }, 'Combobox [data-highlighted] to move to a non-selected option', { intervalMs: 100 });

  const comboHighlighted = comboOptions.find((o) => o.highlighted && !o.selected);
  const comboSelected = comboOptions.find((o) => o.selected && !o.highlighted);
  const comboPlain = comboOptions.find((o) => !o.highlighted && !o.selected && !o.disabled);
  assert.ok(comboHighlighted, 'a non-selected Combobox option carries [data-highlighted]');
  assert.equal(comboHighlighted.bg, sys.Highlight, 'forced-colors Combobox [data-highlighted] background is Highlight');
  assert.equal(comboHighlighted.color, sys.HighlightText, 'forced-colors Combobox [data-highlighted] text is HighlightText');
  assert.equal(comboHighlighted.labelColor, sys.HighlightText, 'forced-colors Combobox highlighted label uses HighlightText');
  if (comboPlain) {
    assert.notEqual(comboHighlighted.bg, comboPlain.bg, 'highlighted Combobox option background differs from unhighlighted option');
    assert.notEqual(comboHighlighted.color, comboPlain.color, 'highlighted Combobox option text differs from unhighlighted option');
  }
  if (comboSelected) {
    assert.equal(comboSelected.bg, sys.Canvas, 'committed non-highlighted Combobox option yields Highlight fill to active cursor');
    assert.equal(comboSelected.color, sys.CanvasText, 'committed non-highlighted Combobox option keeps CanvasText');
    assert.notEqual(comboSelected.outlineStyle, 'none', 'committed non-highlighted Combobox option keeps an outline cue');
  }
  await page.keyboard.press('Escape');
  await until(async () => (await readPopupOptions(page)).length === 0, 'Combobox popup to close');

  // ── 2. Live <Switch> & <Select> in Settings › 练习与复习节奏 under forced-colors: active ──
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.locator('.settings-nav__item[data-category="practice"]').waitFor({ state: 'visible' });
  await page.locator('.settings-nav__item[data-category="practice"]').click();
  const autopilotSel = 'input[role="switch"][name="autopilot"]';
  const autopilot = page.locator(autopilotSel);
  await autopilot.waitFor({ state: 'attached' });

  // Focus via keyboard and confirm forced-colors :focus-visible outline is not overridden by base rule.
  await focusByKeyboard(autopilot);
  const initialSwitch = await until(() => readSwitchVisuals(page, autopilotSel), 'initial Switch visuals');
  assert.notEqual(initialSwitch.trackOutlineStyle, 'none', 'focused Switch track shows an outline');
  assert.ok(initialSwitch.trackOutlineWidth >= 3, `forced-colors Switch focus outline is >= 3px (got ${initialSwitch.trackOutlineWidth})`);
  assert.equal(initialSwitch.trackOutlineColor, sys.Highlight, 'forced-colors Switch focus outline uses Highlight');

  // Toggle via keyboard Space and wait for the save round-trip to settle (not disabled).
  await page.keyboard.press('Space');
  const toggledSwitch = await until(async () => {
    const next = await readSwitchVisuals(page, autopilotSel);
    return next && next.checked !== initialSwitch.checked && !next.disabled ? next : null;
  }, 'Switch to toggle via Space and finish saving');

  const offSwitch = initialSwitch.checked ? toggledSwitch : initialSwitch;
  const onSwitch = initialSwitch.checked ? initialSwitch : toggledSwitch;

  assert.equal(offSwitch.inputOpacity, '0', 'OFF Switch keeps native input visually hidden behind track');
  assert.equal(offSwitch.trackBg, sys.Canvas, 'OFF Switch track uses Canvas');
  assert.equal(offSwitch.thumbBg, sys.CanvasText, 'OFF Switch thumb uses CanvasText');
  assert.notEqual(offSwitch.thumbBg, offSwitch.trackBg, 'OFF Switch thumb is visibly distinct from its track');
  assert.equal(onSwitch.inputOpacity, '0', 'ON Switch keeps native input visually hidden behind track');
  assert.equal(onSwitch.trackBg, sys.Highlight, 'ON Switch track uses Highlight');
  assert.equal(onSwitch.trackBorder, sys.Highlight, 'ON Switch track border uses Highlight');
  assert.equal(onSwitch.thumbBg, sys.HighlightText, 'ON Switch thumb uses HighlightText');
  assert.notEqual(onSwitch.thumbBg, onSwitch.trackBg, 'ON Switch thumb is visibly distinct from its track');
  assert.notEqual(onSwitch.trackBg, offSwitch.trackBg, 'ON Switch track differs visually from OFF Switch track');
  assert.notEqual(onSwitch.thumbBg, offSwitch.thumbBg, 'ON Switch thumb differs visually from OFF Switch thumb');

  // Verify live <Select> keyboard highlight under forced-colors: active too.
  const roundSelect = page.getByRole('combobox', { name: '每轮题数' });
  await roundSelect.waitFor({ state: 'visible' });
  await focusByKeyboard(roundSelect);
  await page.keyboard.press('ArrowDown');
  await until(async () => (await readPopupOptions(page)).length >= 2, 'Select popup options to render');
  const selectOpts = await until(async () => {
    const opts = await readPopupOptions(page);
    if (opts.some((o) => o.highlighted && !o.selected)) return opts;
    await page.keyboard.press('ArrowDown');
    return null;
  }, 'Select [data-highlighted] to move to a non-selected option', { intervalMs: 100 });
  const selectHi = selectOpts.find((o) => o.highlighted && !o.selected);
  const selectOther = selectOpts.find((o) => !o.highlighted);
  assert.equal(selectHi.bg, sys.Highlight, 'forced-colors Select [data-highlighted] background is Highlight');
  assert.equal(selectHi.color, sys.HighlightText, 'forced-colors Select [data-highlighted] text is HighlightText');
  assert.notEqual(selectHi.bg, selectOther.bg, 'forced-colors Select highlighted option differs from unhighlighted option');
  await page.keyboard.press('Escape');
  await until(async () => (await readPopupOptions(page)).length === 0, 'Select popup to close');

  // ── 3. Live disabled <Switch> + <Checkbox> in Settings › 学习画像与引导, and <RadioCard> in 资料解析 ──
  await page.locator('.settings-nav__item[data-category="profile"]').click();
  const masterSel = 'input[role="switch"][name="guidanceOn"]';
  const masterSwitch = page.locator(masterSel);
  await masterSwitch.waitFor({ state: 'attached' });
  if (await masterSwitch.isChecked()) {
    await focusByKeyboard(masterSwitch);
    await page.keyboard.press('Space');
  }
  const disabledSwitch = await until(() => readSwitchVisuals(page, 'input[role="switch"]:disabled'), 'disabled child Switch in GuidancePane');
  assert.equal(disabledSwitch.disabled, true);
  assert.equal(disabledSwitch.inputOpacity, '0', 'disabled Switch input stays opacity: 0 under forced-colors: active');
  assert.equal(disabledSwitch.trackOpacity, '1', 'disabled Switch uses GrayText rather than fading opacity in forced-colors');
  assert.equal(disabledSwitch.trackBorder, sys.GrayText, 'disabled Switch border uses GrayText');
  assert.notEqual(disabledSwitch.thumbBg, disabledSwitch.trackBg, 'disabled Switch thumb stays distinct from its track');

  // Verify live disabled primary <Button> in GuidancePane uses Canvas/GrayText (not Highlight) under forced-colors: active.
  const disabledPrimaryBtn = await until(() => readControlVisuals(page, 'button[data-guidance="reset-all"]:disabled'), 'disabled primary Button in GuidancePane');
  assert.equal(disabledPrimaryBtn.disabled, true);
  assert.equal(disabledPrimaryBtn.opacity, '1', 'disabled primary Button keeps opacity: 1 in forced-colors');
  assert.equal(disabledPrimaryBtn.bg, sys.Canvas, 'disabled primary Button uses Canvas background (not Highlight)');
  assert.equal(disabledPrimaryBtn.color, sys.GrayText, 'disabled primary Button text uses GrayText');
  assert.equal(disabledPrimaryBtn.borderColor, sys.GrayText, 'disabled primary Button border uses GrayText');
  assert.notEqual(disabledPrimaryBtn.bg, sys.Highlight, 'disabled primary Button never renders as active Highlight');

  // Verify live non-switch <Checkbox> restores native appearance: auto in forced-colors: active.
  const checkboxAppearance = await until(() => page.evaluate(() => {
    const box = document.querySelector('.sh-check:not(.sh-switch) .sh-check__input');
    return box ? getComputedStyle(box).appearance : null;
  }), 'live non-switch Checkbox in ProfilePane');
  assert.equal(checkboxAppearance, 'auto', 'live Checkbox restores native forced-colors appearance: auto');

  // Verify live <RadioCard> selected border uses Highlight under forced-colors: active.
  await page.locator('.settings-nav__item[data-category="materials"]').click();
  const radioBorders = await until(() => page.evaluate(() => {
    const sel = document.querySelector('.sh-radio-card.is-selected');
    const unsel = document.querySelector('.sh-radio-card:not(.is-selected)');
    if (!sel || !unsel) return null;
    return { selected: getComputedStyle(sel).borderTopColor, unselected: getComputedStyle(unsel).borderTopColor };
  }), 'live RadioCard pair in MaterialsPane');
  assert.equal(radioBorders.selected, sys.Highlight, 'selected RadioCard border uses Highlight in forced-colors');
  assert.notEqual(radioBorders.selected, radioBorders.unselected, 'selected RadioCard border differs from unselected RadioCard');

  // ── 5. Live <SegmentedControl> under forced-colors: active (and normal light/dark sanity) (#2409) ──
  await page.locator('.settings-nav__item[data-category="appearance"]').click();
  await page.locator('.settings-pane summary', { hasText: '更多外观选项' }).click();
  const contrastGroup = page.getByRole('group', { name: '对比度' });
  await contrastGroup.waitFor({ state: 'visible' });
  const segForcedBefore = await until(() => readSegmentedVisuals(page, '对比度'), 'forced-colors SegmentedControl visuals');
  assert.equal(segForcedBefore.thumbDisplay, 'none', 'forced-colors hides decorative .sh-seg__thumb so active item styles directly');
  const segActiveBefore = segForcedBefore.items.find((item) => item.active);
  const segInactiveBefore = segForcedBefore.items.find((item) => !item.active && !item.disabled);
  assert.ok(segActiveBefore && segInactiveBefore, 'SegmentedControl has active and inactive segments');
  assert.equal(segActiveBefore.bg, sys.Highlight, 'forced-colors active segment uses Highlight background');
  assert.equal(segActiveBefore.color, sys.HighlightText, 'forced-colors active segment uses HighlightText');
  assert.equal(segActiveBefore.borderColor, sys.Highlight, 'forced-colors active segment border uses Highlight');
  assert.equal(segInactiveBefore.bg, sys.Canvas, 'forced-colors inactive segment uses Canvas background');
  assert.equal(segInactiveBefore.color, sys.ButtonText, 'forced-colors inactive segment uses ButtonText');
  assert.equal(segInactiveBefore.borderColor, sys.ButtonText, 'forced-colors inactive segment border uses ButtonText');
  assert.notEqual(segActiveBefore.bg, segInactiveBefore.bg, 'active segment background differs from inactive segment');
  assert.notEqual(segActiveBefore.color, segInactiveBefore.color, 'active segment text differs from inactive segment');
  assert.notEqual(segActiveBefore.borderColor, segInactiveBefore.borderColor, 'active segment border differs from inactive segment');

  // Focus via keyboard, move with ArrowRight to an inactive segment, verify focus-visible ring, then activate via Space.
  const activeSegBtn = contrastGroup.locator('.sh-seg__item.is-active');
  await focusByKeyboard(activeSegBtn);
  const segFocused = await until(() => readControlVisuals(page, '.sh-seg[aria-label="对比度"] .sh-seg__item:focus-visible'), 'focused SegmentedControl item');
  assert.notEqual(segFocused.outlineStyle, 'none', 'forced-colors focused segment renders a visible outline');
  assert.ok(segFocused.outlineWidth >= 2, `forced-colors focused segment outline >= 2px (got ${segFocused.outlineWidth})`);
  assert.equal(segFocused.outlineColor, sys.Highlight, 'forced-colors focused segment outline uses Highlight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  const segForcedAfter = await until(async () => {
    const snap = await readSegmentedVisuals(page, '对比度');
    const nowActive = snap?.items.find((item) => item.active);
    return nowActive && nowActive.text !== segActiveBefore.text ? snap : null;
  }, 'SegmentedControl selection to move via keyboard');
  const segActiveAfter = segForcedAfter.items.find((item) => item.active);
  const segPrevAfter = segForcedAfter.items.find((item) => item.text === segActiveBefore.text);
  assert.equal(segActiveAfter.bg, sys.Highlight, 'newly selected segment takes Highlight fill');
  assert.equal(segActiveAfter.color, sys.HighlightText, 'newly selected segment takes HighlightText');
  assert.equal(segActiveAfter.borderColor, sys.Highlight, 'newly selected segment takes Highlight border');
  assert.equal(segPrevAfter.bg, sys.Canvas, 'previously selected segment returns to Canvas');
  assert.equal(segPrevAfter.color, sys.ButtonText, 'previously selected segment returns to ButtonText');

  // ── 6. Live <Tabs> (待办看板) under forced-colors: active (#2409) ──
  const navMore = page.locator('.side-nav [data-tour="nav-more"]');
  if (await navMore.count() && (await navMore.getAttribute('aria-expanded')) !== 'true') {
    await navMore.click();
  }
  await page.getByRole('button', { name: '待办' }).first().click();
  const boardTabs = page.getByRole('tablist', { name: '待办视图' });
  await boardTabs.waitFor({ state: 'visible' });
  const initialSelectedTab = boardTabs.locator('button.sh-tab[aria-selected="true"]');
  await focusByKeyboard(initialSelectedTab);
  const focusedTab = await until(() => readControlVisuals(page, '.board-tabs button.sh-tab:focus-visible'), 'focused Board tab');
  assert.notEqual(focusedTab.outlineStyle, 'none', 'forced-colors focused Tab renders a visible outline');
  assert.ok(focusedTab.outlineWidth >= 2, `forced-colors focused Tab outline >= 2px (got ${focusedTab.outlineWidth})`);
  assert.equal(focusedTab.outlineColor, sys.Highlight, 'forced-colors focused Tab outline uses Highlight');

  // End key jumps to 「归档 (0)」 which includes a <small class="board-tab__note"> child.
  await page.keyboard.press('End');
  const activeTab = await until(async () => {
    const snap = await readControlVisuals(page, '.board-tabs button.sh-tab[aria-selected="true"]', { childSelector: '.board-tab__note' });
    return snap && snap.text.includes('归档') ? snap : null;
  }, 'Board Tabs End key to select 归档 tab with note');
  const inactiveTab = await until(() => readControlVisuals(page, '.board-tabs button.sh-tab[aria-selected="false"]'), 'inactive Board tab');
  assert.equal(activeTab.bg, sys.Highlight, 'forced-colors active Tab uses Highlight background');
  assert.equal(activeTab.color, sys.HighlightText, 'forced-colors active Tab uses HighlightText');
  assert.equal(activeTab.borderColor, sys.Highlight, 'forced-colors active Tab border uses Highlight');
  assert.equal(activeTab.boxShadow, 'none', 'forced-colors active Tab suppresses raw box-shadow');
  assert.equal(activeTab.childColor, sys.HighlightText, 'forced-colors active Tab note inherits HighlightText (no faint-token leak)');
  assert.equal(inactiveTab.bg, sys.Canvas, 'forced-colors inactive Tab uses Canvas background');
  assert.equal(inactiveTab.color, sys.ButtonText, 'forced-colors inactive Tab uses ButtonText');
  assert.equal(inactiveTab.borderColor, sys.ButtonText, 'forced-colors inactive Tab border uses ButtonText');
  assert.notEqual(activeTab.bg, inactiveTab.bg, 'active Tab background differs from inactive Tab');
  assert.notEqual(activeTab.color, inactiveTab.color, 'active Tab text differs from inactive Tab');
  assert.notEqual(activeTab.borderColor, inactiveTab.borderColor, 'active Tab border differs from inactive Tab');

  // ── 7. Live toggle <Button aria-pressed> (资料 › 归档切换) under forced-colors: active (#2409) ──
  await page.locator('.side-nav button.nav').filter({ has: page.locator('.nav-label', { hasText: /^资料$/ }) }).first().click();
  const archiveToggle = page.locator('button[data-archive-toggle]');
  await archiveToggle.waitFor({ state: 'visible' });
  await focusByKeyboard(archiveToggle);
  const toggleOff = await until(() => readControlVisuals(page, 'button[data-archive-toggle]'), 'unpressed toggle Button');
  assert.equal(toggleOff.pressed, 'false', 'archive toggle starts unpressed');
  assert.notEqual(toggleOff.bg, sys.Highlight, 'unpressed toggle Button does not fill with Highlight');
  assert.equal(toggleOff.borderColor, sys.ButtonText, 'unpressed toggle Button keeps ButtonText border');
  assert.notEqual(toggleOff.outlineStyle, 'none', 'forced-colors focused toggle Button renders a visible outline');
  assert.ok(toggleOff.outlineWidth >= 2, `forced-colors focused toggle Button outline >= 2px (got ${toggleOff.outlineWidth})`);
  assert.equal(toggleOff.outlineColor, sys.Highlight, 'forced-colors focused toggle Button outline uses Highlight');

  await page.keyboard.press('Space');
  const toggleOn = await until(async () => {
    const snap = await readControlVisuals(page, 'button[data-archive-toggle]');
    return snap && snap.pressed === 'true' ? snap : null;
  }, 'toggle Button to enter aria-pressed="true" via Space');
  assert.equal(toggleOn.bg, sys.Highlight, 'forced-colors pressed toggle Button uses Highlight background');
  assert.equal(toggleOn.color, sys.HighlightText, 'forced-colors pressed toggle Button uses HighlightText');
  assert.equal(toggleOn.borderColor, sys.Highlight, 'forced-colors pressed toggle Button border uses Highlight');
  assert.notEqual(toggleOn.bg, toggleOff.bg, 'pressed toggle Button background differs from unpressed state');
  assert.notEqual(toggleOn.color, toggleOff.color, 'pressed toggle Button text differs from unpressed state');
  assert.notEqual(toggleOn.borderColor, toggleOff.borderColor, 'pressed toggle Button border differs from unpressed state');

  await page.keyboard.press('Space');
  const toggleRestored = await until(async () => {
    const snap = await readControlVisuals(page, 'button[data-archive-toggle]');
    return snap && snap.pressed === 'false' ? snap : null;
  }, 'toggle Button to return to aria-pressed="false" via Space');
  assert.notEqual(toggleRestored.bg, sys.Highlight, 'unpressed toggle Button clears Highlight fill');
  assert.equal(toggleRestored.borderColor, sys.ButtonText, 'unpressed toggle Button restores ButtonText border');

  // Verify normal-mode (forced-colors: none) preserves sliding SegmentedControl thumb in both light and dark themes.
  await page.emulateMedia({ forcedColors: 'none' });
  await page.getByRole('button', { name: '设置', exact: true }).first().click();
  await page.locator('.settings-nav__item[data-category="profile"]').click();
  const disabledSwitchNormal = await until(() => readSwitchVisuals(page, 'input[role="switch"]:disabled'), 'disabled Switch in normal mode');
  assert.equal(disabledSwitchNormal.inputOpacity, '0', 'disabled Switch input stays opacity: 0 under forced-colors: none');

  // ── 4. Live [data-contrast="high"] (light & dark) on <Select> and <Combobox> [data-highlighted] ──
  await page.locator('.settings-nav__item[data-category="appearance"]').click();
  await page.locator('.settings-pane summary', { hasText: '更多外观选项' }).click();
  await contrastGroup.waitFor({ state: 'visible' });
  const segNormalByTheme = {};
  for (const theme of ['light', 'dark']) {
    await page.evaluate((nextTheme) => { document.querySelector('.study-app').dataset.theme = nextTheme; }, theme);
    const segNormal = await until(async () => {
      const snap = await readSegmentedVisuals(page, '对比度');
      return snap && snap.dataThumb === 'on' && snap.thumbDisplay !== 'none' ? snap : null;
    }, `${theme} normal-mode SegmentedControl thumb visible`);
    assert.equal(segNormal.thumbOpacity, '1', `${theme} normal-mode SegmentedControl thumb stays opaque`);
    segNormalByTheme[theme] = { dataThumb: segNormal.dataThumb, thumbDisplay: segNormal.thumbDisplay, thumbOpacity: segNormal.thumbOpacity };
  }
  await contrastGroup.getByRole('button', { name: '高对比', exact: true }).click();
  await until(() => page.evaluate(() => document.querySelector('.study-app')?.dataset.contrast === 'high'), 'data-contrast="high" applied');

  // Test live <Select> in Settings › practice under [data-contrast="high"] (inset outline must not clip).
  await page.locator('.settings-nav__item[data-category="practice"]').click();
  await roundSelect.waitFor({ state: 'visible' });
  await focusByKeyboard(roundSelect);
  await page.keyboard.press('ArrowDown');
  await until(async () => (await readPopupOptions(page)).length >= 2, 'high-contrast Select options to render');
  const hcSelectOpts = await until(async () => {
    const opts = await readPopupOptions(page);
    if (opts.some((o) => o.highlighted && !o.selected)) return opts;
    await page.keyboard.press('ArrowDown');
    return null;
  }, 'high-contrast Select [data-highlighted] on non-selected option', { intervalMs: 100 });
  const hcSelectHi = hcSelectOpts.find((o) => o.highlighted && !o.selected);
  const hcSelectPlain = hcSelectOpts.find((o) => !o.highlighted && !o.selected);
  assert.notEqual(hcSelectHi.outlineStyle, 'none', 'high-contrast Select focused/highlighted option renders an outline');
  assert.ok(hcSelectHi.outlineWidth >= 2, `high-contrast Select outline width >= 2px (got ${hcSelectHi.outlineWidth})`);
  assert.ok(hcSelectHi.outlineOffset < 0, `high-contrast Select outline is inset so .sh-pop__list never clips it (got ${hcSelectHi.outlineOffset})`);
  if (hcSelectPlain) assert.notEqual(hcSelectHi.bg, hcSelectPlain.bg, 'high-contrast Select highlighted surface differs from unhighlighted option');
  await page.keyboard.press('Escape');
  await until(async () => (await readPopupOptions(page)).length === 0, 'high-contrast Select popup to close');

  // Return to StudyMap and verify <Combobox> under [data-contrast="high"] in BOTH light and dark themes.
  await page.getByRole('button', { name: '学习库' }).first().click();
  await switcher.waitFor({ state: 'visible' });
  const hcByTheme = {};
  for (const theme of ['light', 'dark']) {
    await page.evaluate((nextTheme) => { document.querySelector('.study-app').dataset.theme = nextTheme; }, theme);
    await switcher.click();
    await until(async () => (await readPopupOptions(page)).length >= 2, `${theme} high-contrast Combobox options to render`);
    const hcOpts = await until(async () => {
      const opts = await readPopupOptions(page);
      if (opts.some((o) => o.highlighted && !o.selected)) return opts;
      await page.keyboard.press('ArrowDown');
      return null;
    }, `${theme} high-contrast Combobox [data-highlighted] on non-selected option`, { intervalMs: 100 });
    const hcHi = hcOpts.find((o) => o.highlighted && !o.selected);
    const hcPlain = hcOpts.find((o) => !o.highlighted && !o.selected && !o.disabled);
    assert.ok(hcHi, `${theme} high-contrast Combobox has a highlighted non-selected option`);
    assert.notEqual(hcHi.outlineStyle, 'none', `${theme} high-contrast Combobox [data-highlighted] renders a visible outline`);
    assert.ok(hcHi.outlineWidth >= 2, `${theme} high-contrast Combobox outline width >= 2px (got ${hcHi.outlineWidth})`);
    assert.ok(hcHi.outlineOffset < 0, `${theme} high-contrast Combobox outline is inset (got ${hcHi.outlineOffset})`);
    if (hcPlain) assert.notEqual(hcHi.bg, hcPlain.bg, `${theme} high-contrast Combobox highlighted surface differs from unhighlighted option`);
    hcByTheme[theme] = { hiBg: hcHi.bg, hiOutline: `${hcHi.outlineWidth}px ${hcHi.outlineStyle} ${hcHi.outlineColor} (${hcHi.outlineOffset}px)`, plainBg: hcPlain?.bg };
    if (theme === 'light') {
      await page.keyboard.press('Escape');
      await until(async () => (await readPopupOptions(page)).length === 0, 'light high-contrast Combobox popup to close');
    }
  }

  // Verify forced-colors: active ALSO stays pure system Highlight even when data-contrast="high" is simultaneously active.
  await page.emulateMedia({ forcedColors: 'active' });
  const bothOpts = await until(async () => {
    const opts = await readPopupOptions(page);
    const hi = opts.find((o) => o.highlighted && !o.selected);
    return hi && hi.bg === sys.Highlight ? opts : null;
  }, 'forced-colors + data-contrast="high" Combobox highlight to use Highlight', { intervalMs: 100 });
  const bothHi = bothOpts.find((o) => o.highlighted && !o.selected);
  assert.equal(bothHi.outlineColor, sys.Highlight, 'forced-colors + data-contrast="high" keeps system Highlight outline (no raw accent leak)');

  assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
  t.diagnostic(JSON.stringify({
    sys,
    switchOff: { inputOpacity: offSwitch.inputOpacity, trackBg: offSwitch.trackBg, thumbBg: offSwitch.thumbBg, border: offSwitch.trackBorder },
    switchOn: { inputOpacity: onSwitch.inputOpacity, trackBg: onSwitch.trackBg, thumbBg: onSwitch.thumbBg, border: onSwitch.trackBorder },
    switchFocus: { width: initialSwitch.trackOutlineWidth, color: initialSwitch.trackOutlineColor },
    switchDisabled: { inputOpacity: disabledSwitch.inputOpacity, normalInputOpacity: disabledSwitchNormal.inputOpacity, trackBg: disabledSwitch.trackBg, thumbBg: disabledSwitch.thumbBg, border: disabledSwitch.trackBorder, opacity: disabledSwitch.trackOpacity },
    checkboxAppearance,
    radioBorders,
    comboboxForced: { hiBg: comboHighlighted.bg, hiColor: comboHighlighted.color, plainBg: comboPlain?.bg, selBg: comboSelected?.bg, selOutline: comboSelected?.outlineStyle },
    selectForced: { hiBg: selectHi.bg, hiColor: selectHi.color, otherBg: selectOther.bg },
    selectHighContrast: { hiBg: hcSelectHi.bg, hiOutline: `${hcSelectHi.outlineWidth}px ${hcSelectHi.outlineStyle} ${hcSelectHi.outlineColor} (${hcSelectHi.outlineOffset}px)` },
    comboboxHighContrast: hcByTheme,
    segmentedForced: { thumbDisplay: segForcedBefore.thumbDisplay, activeBg: segActiveBefore.bg, activeBorder: segActiveBefore.borderColor, inactiveBg: segInactiveBefore.bg, inactiveBorder: segInactiveBefore.borderColor, focusOutline: `${segFocused.outlineWidth}px ${segFocused.outlineStyle} ${segFocused.outlineColor}` },
    segmentedNormal: segNormalByTheme,
    tabsForced: { activeBg: activeTab.bg, activeColor: activeTab.color, activeBorder: activeTab.borderColor, activeNoteColor: activeTab.childColor, activeShadow: activeTab.boxShadow, inactiveBg: inactiveTab.bg, inactiveBorder: inactiveTab.borderColor, focusOutline: `${focusedTab.outlineWidth}px ${focusedTab.outlineStyle} ${focusedTab.outlineColor}` },
    toggleButtonForced: { offBg: toggleOff.bg, offBorder: toggleOff.borderColor, onBg: toggleOn.bg, onColor: toggleOn.color, onBorder: toggleOn.borderColor, focusOutline: `${toggleOff.outlineWidth}px ${toggleOff.outlineStyle} ${toggleOff.outlineColor}` },
    disabledPrimaryButtonForced: { bg: disabledPrimaryBtn.bg, color: disabledPrimaryBtn.color, border: disabledPrimaryBtn.borderColor, opacity: disabledPrimaryBtn.opacity },
  }));
});

test('forced-colors: busy spin-over Buttons, custom Tabs children, and disabled surface/segment controls stay legible (#2409)', { timeout: 60_000 }, async (t) => {
  let browser = null;
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }

  let context = null;
  t.after(async () => {
    await context?.close().catch(() => {});
    await browser?.close().catch(() => {});
  });

  const sheets = [
    'ui/tokens.css',
    'ui/base.css',
    'ui/components/components.css',
    'ui/components/segmented.css',
    'ui/components/button-variants.css',
    'ui/components/disclosure.css',
    'ui/skeleton.css',
    'ui/appearance-themes.css',
    'ui/appearance-craft.css',
  ];
  const css = sheets.map((file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')).join('\n');

  context = await browser.newContext({
    viewport: { width: 1280, height: 600 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
    forcedColors: 'active',
  });
  const page = await context.newPage();
  await page.setContent(`
    <style>${css}</style>
    <div class="study-app" data-theme="light" data-craft="standard" style="display:block;padding:16px">
      <button id="busy-sec" class="sh-btn sh-btn--secondary sh-btn--md sh-btn--spin-over" aria-busy="true" disabled>
        <span class="sh-spinner" aria-hidden="true"></span>测试连通
      </button>
      <button id="busy-pri" class="sh-btn sh-btn--primary sh-btn--md sh-btn--spin-over" aria-busy="true" disabled>
        <span class="sh-spinner" aria-hidden="true"></span>保存
      </button>
      <button id="busy-pressed" class="sh-btn sh-btn--secondary sh-btn--md sh-btn--spin-over" aria-pressed="true" aria-busy="true" disabled>
        <span class="sh-spinner" aria-hidden="true"></span>已开启
      </button>
      <button id="surface-on" data-button-surface="true" aria-pressed="true">
        <span class="custom-child" style="color:rgb(30,26,21)">启用项</span>
      </button>
      <button id="surface-dis" data-button-surface="true" aria-pressed="true" disabled>
        <span class="custom-child" style="color:rgb(30,26,21)">禁用项</span>
      </button>
      <button id="aria-dis-toggle" class="sh-btn sh-btn--secondary sh-btn--md" aria-pressed="true" aria-disabled="true">禁用切换</button>
      <div role="tablist" class="sh-tabs spine-track">
        <button id="spine-active" type="button" role="tab" class="sh-tab spine-tab is-active" aria-selected="true">
          <span class="spine-marker">1</span>
          <span class="spine-tab-title">核心概念</span>
        </button>
        <button id="tab-dis-active" type="button" role="tab" class="sh-tab is-active" aria-selected="true" disabled>
          <span class="sh-tab__label">禁用标签</span>
          <small class="sh-tab__note">不可用</small>
        </button>
      </div>
      <div role="group" class="sh-seg" data-thumb="on" aria-label="禁用分段">
        <span class="sh-seg__thumb" aria-hidden="true" data-muted="true"></span>
        <button id="seg-dis-active" type="button" class="sh-seg__item is-active" aria-pressed="true" disabled>
          <span class="custom-child" style="color:rgb(30,26,21)">当前</span>
        </button>
      </div>
    </div>
  `);

  const sys = await readSystemColors(page);

  // (a) Busy icon-less spin-over Buttons hide their label and render a contrasting spinner arc.
  for (const [id, expectedBg, expectedArc] of [
    ['busy-sec', sys.Canvas, sys.ButtonText],
    ['busy-pri', sys.Highlight, sys.HighlightText],
    ['busy-pressed', sys.Highlight, sys.HighlightText],
  ]) {
    const snap = await page.evaluate((elId) => {
      const btn = document.getElementById(elId);
      const s = getComputedStyle(btn);
      const sp = getComputedStyle(btn.querySelector('.sh-spinner'));
      return {
        bg: s.backgroundColor,
        color: s.color,
        arcTop: sp.borderTopColor,
        arcRight: sp.borderRightColor,
      };
    }, id);
    assert.equal(snap.color, 'rgba(0, 0, 0, 0)', `${id} hides label underneath spinner in forced-colors`);
    assert.equal(snap.bg, expectedBg, `${id} keeps expected forced-colors background`);
    assert.equal(snap.arcTop, expectedArc, `${id} spinner arc uses ${expectedArc}`);
    assert.notEqual(snap.arcTop, snap.arcRight, `${id} spinner keeps distinct arc vs transparent track`);
  }

  // (b) Custom-content Tabs children (.spine-marker, .spine-tab-title) and disabled active Tab inherit system colours.
  const tabSnap = await page.evaluate(() => {
    const active = document.getElementById('spine-active');
    const marker = active.querySelector('.spine-marker');
    const title = active.querySelector('.spine-tab-title');
    const dis = document.getElementById('tab-dis-active');
    const note = dis.querySelector('.sh-tab__note');
    return {
      activeBg: getComputedStyle(active).backgroundColor,
      markerColor: getComputedStyle(marker).color,
      markerBg: getComputedStyle(marker).backgroundColor,
      titleColor: getComputedStyle(title).color,
      disBg: getComputedStyle(dis).backgroundColor,
      disColor: getComputedStyle(dis).color,
      disOpacity: getComputedStyle(dis).opacity,
      disNoteColor: getComputedStyle(note).color,
    };
  });
  assert.equal(tabSnap.activeBg, sys.Highlight, 'active custom-content Tab uses Highlight background');
  assert.equal(tabSnap.titleColor, sys.HighlightText, 'active custom .spine-tab-title resolves to HighlightText');
  assert.equal(tabSnap.markerColor, sys.HighlightText, 'active custom .spine-marker resolves to HighlightText');
  assert.equal(tabSnap.markerBg, 'rgba(0, 0, 0, 0)', 'active custom .spine-marker clears raw background token');
  assert.equal(tabSnap.disBg, sys.Canvas, 'disabled active Tab uses Canvas (not Highlight)');
  assert.equal(tabSnap.disColor, sys.GrayText, 'disabled active Tab uses GrayText');
  assert.equal(tabSnap.disOpacity, '1', 'disabled active Tab keeps opacity: 1');
  assert.equal(tabSnap.disNoteColor, sys.GrayText, 'disabled active Tab note uses GrayText');

  // (c) [data-button-surface], [aria-disabled="true"], and disabled active SegmentedControl respect forced-colors.
  const surfOn = await readControlVisuals(page, '#surface-on', { childSelector: '.custom-child' });
  assert.equal(surfOn.bg, sys.Highlight, 'enabled pressed [data-button-surface] uses Highlight');
  assert.equal(surfOn.color, sys.HighlightText, 'enabled pressed [data-button-surface] uses HighlightText');
  assert.equal(surfOn.childColor, sys.HighlightText, 'enabled pressed [data-button-surface] child resolves to HighlightText');

  for (const id of ['#surface-dis', '#aria-dis-toggle', '#seg-dis-active']) {
    const dis = await readControlVisuals(page, id, { childSelector: '.custom-child' });
    assert.equal(dis.bg, sys.Canvas, `${id} disabled active control uses Canvas (not Highlight)`);
    assert.equal(dis.color, sys.GrayText, `${id} disabled active control uses GrayText`);
    assert.equal(dis.borderColor, sys.GrayText, `${id} disabled active control border uses GrayText`);
    assert.equal(dis.opacity, '1', `${id} disabled active control keeps opacity: 1`);
    if (dis.childColor) assert.equal(dis.childColor, sys.GrayText, `${id} child resolves to GrayText`);
  }
});
