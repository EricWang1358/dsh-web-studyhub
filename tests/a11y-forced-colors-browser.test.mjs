/* global document, getComputedStyle, localStorage */
import test from 'node:test';
import assert from 'node:assert/strict';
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

/* #2353: Under forced-colors: active (Windows High Contrast), <Switch> tracks/thumbs and <Combobox>/<Select>
   keyboard-highlighted options ([data-highlighted]) must remain unmistakably visible and distinguishable across
   states (off, on, disabled, focus-visible, highlighted vs unhighlighted vs committed). Under [data-contrast="high"],
   [data-highlighted] must render a clear surface + outline cue beyond the faint hover tint. */

/** Read the browser's resolved RGB values for CSS system colour keywords under the active media emulation. */
async function readSystemColors(page) {
  return page.evaluate(() => {
    const names = ['Canvas', 'CanvasText', 'Highlight', 'HighlightText', 'GrayText', 'ButtonBorder'];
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

test('forced-colors & high-contrast: live Switch, Combobox, and Select states stay visible (#2353)', { timeout: 300_000 }, async (t) => {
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

  // Also verify disabled <Switch> input stays opacity: 0 under forced-colors: none (normal mode).
  await page.emulateMedia({ forcedColors: 'none' });
  await page.locator('.settings-nav__item[data-category="profile"]').click();
  const disabledSwitchNormal = await until(() => readSwitchVisuals(page, 'input[role="switch"]:disabled'), 'disabled Switch in normal mode');
  assert.equal(disabledSwitchNormal.inputOpacity, '0', 'disabled Switch input stays opacity: 0 under forced-colors: none');

  // ── 4. Live [data-contrast="high"] (light & dark) on <Select> and <Combobox> [data-highlighted] ──
  await page.locator('.settings-nav__item[data-category="appearance"]').click();
  await page.locator('.settings-pane summary', { hasText: '更多外观选项' }).click();
  const contrastGroup = page.getByRole('group', { name: '对比度' });
  await contrastGroup.waitFor({ state: 'visible' });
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
  }));
});
