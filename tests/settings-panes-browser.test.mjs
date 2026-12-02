/* global document, getComputedStyle, NodeFilter, window */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { Store } from '../lib/store.js';
import { createPreviewServer, previewCall } from '../scripts/preview-server.mjs';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

/* #1699: every settings pane starts at the same height (课程 had a rule and 53px above its title). #1682: the 熟练 line of the review preview and its
   key are one colour under every accent, light and dark (the key was jade, the line cinnabar). */

const bundle = await build({ stdin: { contents: `
  import React from 'react';
  import { createRoot } from 'react-dom/client';
  import App from './ui/App.jsx';
  import Settings from './ui/Settings.jsx';
  import { AppContext } from './ui/app/app-context.js';
  import { fakeApp } from './tests/helpers/fake-app.mjs';
  import { StudyServicesContext } from './ui/study-context.jsx';
  import { useSettingsEntry } from './ui/app/use-settings-entry.js';
  import { writeWarmSnapshot, writeWarmView } from './ui/app/warm-session.js';
  import { setUiLanguage } from './ui/i18n.js';
  import css from './ui/styles.js';
  setUiLanguage(document.documentElement.lang === 'en' ? 'en' : 'zh');
  const style = document.createElement('style'); style.textContent = css; document.head.append(style);
  window.callStudy = async (action, args) => {
    const reply = await window.invokeStudy(action, args);
    if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code });
    return reply.value;
  };
  const root = createRoot(document.getElementById('root'));
  const noop = () => {};
  function LegacySettings({ data }) {
    const entry = useSettingsEntry({ nav: { navigate() {} }, host: {} });
    const ready = React.useRef(null);
    window.openLegacySettings = (anchor) => new Promise((resolve) => {
      ready.current = resolve;
      entry.openSettings(anchor);
    });
    const act = async (name, args, callback) => {
      const result = await window.callStudy(name, args);
      callback?.(result);
      return result;
    };
    return <div className="study-app" data-theme="light">
      <AppContext.Provider value={fakeApp({ data, call: window.callStudy })}>
        <StudyServicesContext.Provider value={{ call: window.callStudy, act, host: {} }}>
          <Settings data={data} settings={data.settings} legacy="" setLegacy={noop}
            appearance={{ language: document.documentElement.lang, onLanguage: noop, onTheme: noop,
              onMinimal: noop, onAccent: noop, onScale: noop, onSound: noop, onFont: noop, onMotion: noop,
              onContrast: noop, onDensity: noop, onRadius: noop, onCraft: noop, onReset: noop, onExport: () => '{}', onImport: noop }}
            focusSection={entry.settingsFocus} onFocused={() => { entry.setSettingsFocus(''); ready.current?.(); }} />
        </StudyServicesContext.Provider>
      </AppContext.Provider>
    </div>;
  }
  if (location.pathname === '/legacy') {
    window.callStudy('snapshot', {}).then((data) => root.render(<LegacySettings data={{ ...data, experimental: true }} />));
  } else if (location.pathname !== '/') {
    const page = location.pathname.slice(1);
    Promise.all([window.callStudy('binding.get', {}), window.callStudy('snapshot', {})]).then(([binding, data]) => {
      const warmKey = 'direct-legacy-page';
      writeWarmSnapshot(warmKey, { binding, data, snapshotKey: {} });
      writeWarmView(warmKey, data.root, 'main', { page });
      root.render(<App call={window.callStudy} host={{ warmKey }} />);
    });
  } else {
    root.render(<App call={window.callStudy} />);
  }
`, resolveDir: process.cwd(), loader: 'jsx' }, bundle: true, write: false, platform: 'browser', format: 'iife',
  loader: { '.css': 'text' }, logLevel: 'silent' });

test('settings: every pane starts at one height, and the review preview\'s 熟练 line matches its key', { timeout: 600000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'settings-panes-'));
  let server, browser;
  t.after(async () => { await browser?.close(); await server?.close(); await rm(root, { recursive: true, force: true, maxRetries: 3 }); });
  const store = new Store(join(root, 'library'));
  await store.update((state) => { state.decks.push({ id: 'deck', title: '检索练习', course: '学习方法', cards: [] }); });
  server = await createPreviewServer({ port: 0, libraryRoot: store.root, home: join(root, 'home'), model: createFakeModel() });
  const examDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  await previewCall(server, 'course.save', { name: '学习方法', exam: { date: examDate } });
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }
  const page = await browser.newPage({ locale: 'zh-CN', reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.exposeFunction('invokeStudy', async (action, args) => {
    try { return { ok: true, value: await previewCall(server, action, args) }; }
    catch (error) { return { ok: false, error: error.message, code: error.code }; }
  });
  await page.route('**/*', (route) => route.request().url() === 'http://settings-panes.test/'
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<meta charset="utf-8"><style>body{margin:0}#root{height:100vh}</style><div id="root"></div>' }) : route.abort());
  await page.goto('http://settings-panes.test/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.getByRole('button', { name: '设置', exact: true }).first().click({ timeout: 30000 });
  await page.locator('.settings-nav__item').first().waitFor();
  const categories = await page.locator('.settings-nav__item').evaluateAll((items) => items.map((item) => item.dataset.category));
  assert.deepEqual(categories, ['appearance', 'model', 'practice', 'generation', 'courses', 'materials', 'profile', 'data', 'advanced']);
  const gaps = {};
  for (const id of categories) {
    await page.locator(`.settings-nav__item[data-category="${id}"]`).click();
    await page.locator('.settings-pane .settings-section__title').first().waitFor();
    gaps[id] = await page.evaluate(() => {
      const pane = document.querySelector('.settings-pane');
      return Math.round(pane.querySelector('.settings-section__title').getBoundingClientRect().top - pane.getBoundingClientRect().top);
    });
  }
  assert.deepEqual(Object.entries(gaps).filter(([, gap]) => gap !== 0), [], `every pane's title sits at the top of the pane: ${JSON.stringify(gaps)}`);

  await page.locator('.settings-nav__item[data-category="practice"]').click();
  await page.locator('.sm2-series.is-good circle').first().waitFor();
  for (const theme of ['light', 'dark']) for (const accent of [null, 'jade', 'ochre', 'graphite', 'plum']) {
    const colours = await page.evaluate(async ([nextTheme, nextAccent]) => {
      const app = document.querySelector('.study-app');
      app.dataset.theme = nextTheme;
      if (nextAccent) app.dataset.accent = nextAccent; else delete app.dataset.accent;
      // Colour transitions the switch starts (reduced motion shortens them, it does not skip them) are ended before the colours are read: waiting a fixed
      // time read the old theme's colour on a busy machine.
      document.getAnimations().forEach((animation) => { try { animation.finish(); } catch { /* an endless one */ } });
      // The same colour written as a probe, so a token and its computed form compare.
      const token = (value) => { const probe = document.createElement('i'); probe.style.color = value; document.querySelector('.sm2-preview').append(probe); const seen = getComputedStyle(probe).color; probe.remove(); return seen; };
      const style = (selector, pseudo) => {
        const element = document.querySelector(selector);
        // getAnimations flushes the pending style first, so a transition the switch starts on this element (or its ::before) is in the list.
        element.getAnimations({ subtree: true }).forEach((animation) => animation.finish());
        return getComputedStyle(element, pseudo);
      };
      return { key: style('.sm2-key.is-good', '::before').backgroundColor, dot: style('.sm2-series.is-good circle').fill, days: style('.sm2-series.is-good text').fill,
        line: style('.sm2-series.is-good .sm2-track').stroke, ok: token('var(--ok)'), ink: token('var(--ok-ink)'), faded: token('var(--ok-mid)') };
    }, [theme, accent]);
    const at = `${theme} ${accent || 'cinnabar'}`;
    assert.equal(colours.key, colours.ok, `${at}: the key is --ok`);
    assert.equal(colours.dot, colours.key, `${at}: the dots are the key's colour`);
    assert.equal(colours.line, colours.faded, `${at}: the line is --ok at the stroke strength`);
    assert.equal(colours.days, colours.ink, `${at}: the day numbers are --ok's text token`);
  }

  /* #1968: at 1440x900, SettingsNav group labels and item text align with PageHeader's left edge, carry soft hairline hierarchy, and mark the active item
     with neutral --bg-selected + --line-strong in both themes (never --accent); at 1024x768, <main> triggers the pill strip so the pane keeps >= 36rem. */
  for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    const wide = await page.evaluate((nextTheme) => {
      const app = document.querySelector('.study-app');
      app.dataset.theme = nextTheme;
      delete app.dataset.accent;
      document.getAnimations().forEach((animation) => { try { animation.finish(); } catch { /* endless */ } });
      const textLeft = (el) => {
        const range = document.createRange();
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const node = walk.nextNode();
        range.selectNodeContents(node);
        return range.getClientRects()[0].left;
      };
      const probeColor = (token) => {
        const probe = document.createElement('i');
        probe.style.color = token;
        document.querySelector('.settings-nav').append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const header = document.querySelector('.settings-page .sh-page-header__title');
      const nav = document.querySelector('.settings-nav');
      const layout = document.querySelector('.settings-layout');
      const pane = document.querySelector('.settings-pane');
      const labels = [...document.querySelectorAll('.settings-nav__label')];
      const items = [...document.querySelectorAll('.settings-nav__item')];
      const active = document.querySelector('.settings-nav__item[aria-current="page"]');
      const unselected = items.find((item) => item !== active);
      const groups = [...document.querySelectorAll('.settings-nav__group')];
      return {
        cols: getComputedStyle(layout).gridTemplateColumns.split(/\s+/).length,
        paneWidth: pane.getBoundingClientRect().width,
        headerLeft: textLeft(header),
        labelLefts: labels.map(textLeft),
        itemLefts: items.map((item) => textLeft(item.querySelector('span'))),
        navBorderRightWidth: getComputedStyle(nav).borderRightWidth,
        groupDividerWidth: getComputedStyle(groups[1]).borderTopWidth,
        activeBg: getComputedStyle(active).backgroundColor,
        activeBorderColor: getComputedStyle(active).borderColor,
        activeBorderWidth: getComputedStyle(active).borderWidth,
        unselectedBg: getComputedStyle(unselected).backgroundColor,
        selectedToken: probeColor('var(--bg-selected)'),
        lineStrongToken: probeColor('var(--line-strong)'),
        accentToken: probeColor('var(--accent)'),
      };
    }, theme);
    assert.equal(wide.cols, 2, `${theme} 1440: two-column desktop settings layout`);
    assert.ok(wide.paneWidth >= 36 * 16, `${theme} 1440: pane width >= 36rem (${wide.paneWidth})`);
    for (const left of wide.labelLefts) assert.ok(Math.abs(left - wide.headerLeft) <= 1, `${theme}: group label left (${left}) aligns with PageHeader (${wide.headerLeft})`);
    for (const left of wide.itemLefts) assert.ok(Math.abs(left - wide.headerLeft) <= 1, `${theme}: nav item left (${left}) aligns with PageHeader (${wide.headerLeft})`);
    assert.equal(wide.navBorderRightWidth, '1px', `${theme}: nav has soft right hairline divider`);
    assert.equal(wide.groupDividerWidth, '1px', `${theme}: adjacent groups have soft top hairline divider`);
    assert.equal(wide.activeBg, wide.selectedToken, `${theme}: active item uses --bg-selected`);
    assert.equal(wide.activeBorderWidth, '1px', `${theme}: active item has 1px neutral border`);
    assert.equal(wide.activeBorderColor, wide.lineStrongToken, `${theme}: active item border uses --line-strong`);
    assert.notEqual(wide.activeBg, wide.unselectedBg, `${theme}: active item background differs from unselected`);
    assert.notEqual(wide.activeBg, wide.accentToken, `${theme}: active item never uses accent fill`);

    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.settings-nav')).display === 'flex');
    const narrow = await page.evaluate(() => {
      const pageEl = document.querySelector('.settings-page');
      const nav = document.querySelector('.settings-nav');
      const layout = document.querySelector('.settings-layout');
      const pane = document.querySelector('.settings-pane');
      const active = document.querySelector('.settings-nav__item[aria-current="page"]');
      const probe = document.createElement('i');
      probe.style.color = 'var(--line-strong)';
      nav.append(probe);
      const lineStrongToken = getComputedStyle(probe).color;
      probe.remove();
      return {
        mainWidth: Math.round(document.querySelector('main').getBoundingClientRect().width),
        cols: getComputedStyle(layout).gridTemplateColumns.split(/\s+/).length,
        navDisplay: getComputedStyle(nav).display,
        navBorderRightWidth: getComputedStyle(nav).borderRightWidth,
        paneWidth: pane.getBoundingClientRect().width,
        pageOverflow: pageEl.scrollWidth - pageEl.clientWidth,
        paneOverflow: pane.scrollWidth - pane.clientWidth,
        activeBorderColor: getComputedStyle(active).borderColor,
        lineStrongToken,
      };
    });
    assert.ok(narrow.mainWidth <= 900, `${theme} 1024: <main> triggers narrow container (${narrow.mainWidth}px)`);
    assert.equal(narrow.cols, 1, `${theme} 1024: layout stacks to one column`);
    assert.equal(narrow.navDisplay, 'flex', `${theme} 1024: nav switches to horizontal pill strip`);
    assert.equal(narrow.navBorderRightWidth, '0px', `${theme} 1024: pill strip removes right border`);
    assert.ok(narrow.paneWidth >= 36 * 16, `${theme} 1024: pane width >= 36rem (${narrow.paneWidth})`);
    assert.ok(narrow.pageOverflow <= 1, `${theme} 1024: no horizontal overflow on settings-page (${narrow.pageOverflow})`);
    assert.ok(narrow.paneOverflow <= 1, `${theme} 1024: no horizontal overflow on settings-pane (${narrow.paneOverflow})`);
    assert.equal(narrow.activeBorderColor, narrow.lineStrongToken, `${theme} 1024: active pill keeps --line-strong border`);
  }
  assert.deepEqual(errors, []);

  const legacy = [
    ...['settings-appearance', 'settings-appearance-mode', 'settings-appearance-language', 'settings-appearance-theme',
      'settings-appearance-accent', 'settings-appearance-scale', 'settings-appearance-sound',
      'settings-appearance-font', 'settings-appearance-motion', 'settings-appearance-contrast', 'settings-appearance-density',
      'settings-appearance-radius', 'settings-appearance-craft', 'settings-appearance-reset', 'settings-appearance-transfer',
      'settings-science'].map((anchor) => [anchor, 'appearance']),
    ['settings-model', 'model'],
    ['settings-practice', 'practice'], ['settings-data', 'practice'], ['settings-exam-alignment', 'practice'],
    ['settings-generation', 'generation'], ['settings-generation-time', 'generation'], ['settings-daily-recap', 'generation'],
    ['settings-courses', 'courses'], ['settings-exam-prep', 'courses'],
    ['settings-mineru', 'materials'], ['settings-marker', 'materials'], ['settings-extensions', 'materials'],
    ['settings-audio', 'materials'], ['settings-live-pause', 'materials'],
    ['settings-profile', 'profile'], ['settings-sample', 'profile'], ['settings-guidance', 'profile'],
    ['settings-backup', 'data'], ['settings-legacy-import', 'data'], ['settings-update', 'data'], ['settings-diagnostic', 'data'],
    ['settings-usage', 'advanced'], ['settings-experimental', 'advanced'], ['settings-jev', 'advanced'],
  ];
  for (const [lang, width] of [['zh', 1440], ['en', 420]]) {
    const linked = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    linked.on('pageerror', (error) => errors.push(error.message));
    await linked.exposeFunction('invokeStudy', async (action, args) => {
      try { return { ok: true, value: await previewCall(server, action, args) }; }
      catch (error) { return { ok: false, error: error.message, code: error.code }; }
    });
    await linked.route('**/*', (route) => route.request().isNavigationRequest() && route.request().url().startsWith('http://settings-panes.test/')
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html lang="${lang}"><meta charset="utf-8"><div id="root"></div>` })
      : route.abort());
    await linked.goto('http://settings-panes.test/legacy');
    await linked.addScriptTag({ content: bundle.outputFiles[0].text });
    await linked.waitForFunction(() => typeof window.openLegacySettings === 'function');
    for (const [anchor, category] of legacy) {
      await linked.evaluate((value) => window.openLegacySettings(value), anchor);
      await linked.locator(`[data-category="${category}"][aria-current="page"]`).waitFor();
      await linked.locator(`.settings-pane [data-tour="${anchor}"]`).first().waitFor();
    }
    await linked.locator('[data-category="practice"]').click();
    const switches = linked.locator('.settings-pane input[name]');
    const names = await switches.evaluateAll((items) => items.map((item) => item.name));
    assert.equal(names.some((name) => ['studyChainRecipes', 'examPostmortemBridge', 'companionSlideCheck', 'readerDoubtLedger',
      'wrongbookClinic', 'lookBackBlindRecall', 'notesPracticeBridge', 'outlineGapLens'].includes(name)), false, lang);
    for (const [route, selector] of [['outline', '.outline-page h1'], ['examprep', '.page.exam-prep h1']]) {
      await linked.goto(`http://settings-panes.test/${route}`);
      await linked.addScriptTag({ content: bundle.outputFiles[0].text });
      await linked.locator(selector).first().waitFor();
    }
    await linked.close();
  }
  assert.deepEqual(errors, []);
});
