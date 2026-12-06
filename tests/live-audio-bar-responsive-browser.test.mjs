/* global document, window, getComputedStyle */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { focusByKeyboard, launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';
import { frames } from '../scripts/qa/layout-late.mjs';

/* Issue #2207: LiveAudioMonitor (.live-audio-bar in compact mode and .live-audio-monitor in full mode)
   must wrap cleanly without horizontal overflow on narrow viewports (320x640, 420x844, 640x360 200% zoom,
   and 768x1024 with the 212px fixed sidebar leaving <main> at ~556px), keep desktop 1280x800 compact layout
   on a single row, wrap long zh/en warning/status labels cleanly (including 200% data-ui-scale and long
   non-warning .live-audio-state copy), and hug short device names on focus-visible rather than stretching
   the focus ring across the entire empty first row. */

const bundle = await build({
  stdin: {
    contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import globalCss from './ui/styles.js';
      import themesCss from './ui/appearance-themes.css';
      import liveClassCss from './ui/live-class.css';
      import { useInjectCss } from './ui/shared.js';
      import LiveAudioMonitor from './ui/LiveAudioMonitor.jsx';
      import { LiveAudioHealth } from './ui/live-audio-health.js';
      import { setUiLanguage } from './ui/i18n.js';

      let root = null;
      function Harness({ lang, theme, compact, sidebar, deviceLabel, uiScale, healthPatch }) {
        useInjectCss(globalCss, 'study-global');
        useInjectCss(themesCss, 'study-themes');
        useInjectCss(liveClassCss, 'study-live-class');
        const health = React.useMemo(() => {
          const instance = new LiveAudioHealth(() => Date.now());
          const now = Date.now();
          instance.update({
            kind: 'microphone',
            phase: 'running',
            startedAt: now - 5000,
            lastFrameAt: now + 60_000,
            lastSoundAt: null,
            lastAckAt: now + 59_000,
            capturedMs: 65_000,
            queuedBytes: 96_000,
            level: 18,
            peak: 0.001,
            label: deviceLabel,
            ...healthPatch,
          });
          return instance;
        }, [deviceLabel, healthPatch]);

        return (
          <div className="study-app" data-theme={theme} data-ui-scale={uiScale || undefined} lang={lang === 'en' ? 'en' : 'zh-CN'}>
            {sidebar && <aside className="sidebar" aria-label="Sidebar" />}
            <main>
              <section className="page live-class" aria-label="Live Class">
                <LiveAudioMonitor health={health} visible recording compact={compact} sentences={3} />
              </section>
            </main>
          </div>
        );
      }

      window.__mountAudioMonitor = ({ lang, theme, compact, sidebar, deviceLabel, uiScale = '', healthPatch = null }) => {
        setUiLanguage(lang);
        const host = document.getElementById('root');
        if (!root) root = createRoot(host);
        const patchKey = healthPatch ? JSON.stringify(healthPatch) : '';
        root.render(
          <Harness
            key={[lang, theme, compact, sidebar, deviceLabel, uiScale, patchKey].join(':')}
            lang={lang}
            theme={theme}
            compact={compact}
            sidebar={sidebar}
            deviceLabel={deviceLabel}
            uiScale={uiScale}
            healthPatch={healthPatch}
          />,
        );
      };
    `,
    resolveDir: process.cwd(),
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  loader: { '.css': 'text' },
  logLevel: 'silent',
});

const VIEWPORTS = [
  { label: '320x640', width: 320, height: 640, sidebar: false, narrow: true },
  { label: '420x844', width: 420, height: 844, sidebar: false, narrow: true },
  { label: '640x360-zoom200', width: 640, height: 360, sidebar: true, narrow: true },
  { label: '768x1024-sidebar212', width: 768, height: 1024, sidebar: true, narrow: true },
  { label: '1280x800-desktop', width: 1280, height: 800, sidebar: true, narrow: false },
];

const EXPECT_COPY = {
  zh: { status: '声音很低或静音', backlog: '声音积压' },
  en: { status: 'Very quiet or silent', backlog: 'Sound backlog' },
};

const LONG_DEVICE = 'Built-in Array Microphone (USB High Definition Audio Conference Device)';

async function setupBrowserPage(browser, { width, height }) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/*', (route) => (
    route.request().url() === 'https://study.test/'
      ? route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><head><style>html,body,#root{margin:0;padding:0;width:100%;height:100%;}</style></head><body><div id="root"></div></body></html>',
      })
      : route.abort()
  ));
  await page.goto('https://study.test/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return { page, errors };
}

async function mountAndMeasure(page, opts) {
  await page.evaluate((arg) => window.__mountAudioMonitor(arg), opts);
  const rootSel = opts.compact ? '.live-audio-bar' : '.live-audio-monitor';
  await page.locator(rootSel).waitFor({ state: 'visible' });
  await frames(page, 3);
  return page.evaluate((compact) => {
    const rectOf = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    };
    const rootSelInner = compact ? '.live-audio-bar' : '.live-audio-monitor';
    const app = document.querySelector('.study-app');
    const bar = document.querySelector(rootSelInner);
    const line = compact ? bar?.querySelector('.live-audio-line') : null;
    const main = document.querySelector('main');
    const sidebar = document.querySelector('.sidebar');
    const meter = bar?.querySelector('[role="meter"]');
    const status = bar?.querySelector('[role="status"]');
    const stateEl = compact ? bar?.querySelector('.live-audio-state') : null;
    const warnings = [...(bar?.querySelectorAll('.live-audio-warning') || [])].map((el) => ({
      text: el.textContent?.trim() || '',
      rect: rectOf(el),
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }));
    const nameSpan = compact ? bar?.querySelector('span[tabindex="0"]') : null;
    const nameAnchor = nameSpan?.parentElement || null;
    const lineStyle = line ? getComputedStyle(line) : null;
    const lineInnerWidth = line && lineStyle
      ? line.clientWidth - parseFloat(lineStyle.paddingLeft || '0') - parseFloat(lineStyle.paddingRight || '0')
      : 0;
    return {
      innerWidth: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      app: app ? { scrollWidth: app.scrollWidth, clientWidth: app.clientWidth } : null,
      mainWidth: main ? main.getBoundingClientRect().width : 0,
      sidebarWidth: sidebar ? sidebar.getBoundingClientRect().width : 0,
      bar: bar ? {
        rect: rectOf(bar),
        scrollWidth: bar.scrollWidth,
        clientWidth: bar.clientWidth,
      } : null,
      line: line ? {
        rect: rectOf(line),
        scrollWidth: line.scrollWidth,
        clientWidth: line.clientWidth,
        innerWidth: lineInnerWidth,
      } : null,
      meter: meter ? { rect: rectOf(meter) } : null,
      status: status ? { text: status.textContent?.trim() || '', rect: rectOf(status) } : null,
      stateEl: stateEl ? { text: stateEl.textContent?.trim() || '', rect: rectOf(stateEl), scrollWidth: stateEl.scrollWidth, clientWidth: stateEl.clientWidth } : null,
      warnings,
      nameSpan: nameSpan ? {
        rect: rectOf(nameSpan),
        scrollWidth: nameSpan.scrollWidth,
        clientWidth: nameSpan.clientWidth,
        className: nameSpan.className,
      } : null,
      nameAnchor: nameAnchor ? { rect: rectOf(nameAnchor), className: nameAnchor.className } : null,
    };
  }, opts.compact);
}

function assertBoxInside(rect, barRect, innerWidth, tag, label) {
  assert.ok(rect && rect.width > 0 && rect.height > 0, `${tag}: ${label} is visible`);
  assert.ok(
    rect.left >= barRect.left - 1 && rect.right <= barRect.right + 1 && rect.right <= innerWidth + 1,
    `${tag}: ${label} [${rect.left}..${rect.right}] inside bar [${barRect.left}..${barRect.right}] and viewport [0..${innerWidth}]`,
  );
}

function assertNoOverflowAndContainment(m, tag, { compact, expectStatus, expectWarnings = true }) {
  assert.ok(m.bar && m.app, `${tag}: monitor and .study-app render`);
  assert.ok(m.docScrollWidth <= m.innerWidth + 1, `${tag}: doc scrollWidth (${m.docScrollWidth}) <= innerWidth (${m.innerWidth}) + 1`);
  assert.ok(m.app.scrollWidth <= m.app.clientWidth + 1, `${tag}: .study-app scrollWidth (${m.app.scrollWidth}) <= clientWidth (${m.app.clientWidth}) + 1`);
  assert.ok(m.bar.scrollWidth <= m.bar.clientWidth + 1, `${tag}: bar scrollWidth (${m.bar.scrollWidth}) <= clientWidth (${m.bar.clientWidth}) + 1`);
  assert.ok(m.bar.rect.left >= -0.5 && m.bar.rect.right <= m.innerWidth + 1, `${tag}: bar [${m.bar.rect.left}..${m.bar.rect.right}] within viewport [0..${m.innerWidth}]`);

  assertBoxInside(m.meter?.rect, m.bar.rect, m.innerWidth, tag, '[role="meter"]');
  assertBoxInside(m.status?.rect, m.bar.rect, m.innerWidth, tag, `[role="status"] "${m.status?.text}"`);
  if (expectStatus) assert.equal(m.status.text, expectStatus, `${tag}: expected status copy`);

  if (expectWarnings) {
    assert.ok(m.warnings.length >= 1, `${tag}: .live-audio-warning rendered`);
    for (const w of m.warnings) {
      assertBoxInside(w.rect, m.bar.rect, m.innerWidth, tag, `warning "${w.text}"`);
    }
  }

  if (compact) {
    assert.ok(m.line.scrollWidth <= m.line.clientWidth + 1, `${tag}: .live-audio-line scrollWidth (${m.line.scrollWidth}) <= clientWidth (${m.line.clientWidth}) + 1`);
    assertBoxInside(m.nameSpan?.rect, m.bar.rect, m.innerWidth, tag, 'device name');
  }
}

test('#2207 LiveAudioMonitor fits without overflow across viewports, languages, themes, and compact/full modes', { timeout: 240000 }, async (t) => {
  let browser;
  t.after(async () => { await browser?.close(); });
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }

  for (const vp of VIEWPORTS) {
    const { page, errors } = await setupBrowserPage(browser, vp);
    try {
      for (const theme of ['light', 'dark']) {
        for (const lang of ['zh', 'en']) {
          for (const compact of [true, false]) {
            const tag = `${vp.label} ${theme} ${lang} ${compact ? 'compact' : 'full'}`;
            const m = await mountAndMeasure(page, {
              lang,
              theme,
              compact,
              sidebar: vp.sidebar,
              deviceLabel: LONG_DEVICE,
            });

            assertNoOverflowAndContainment(m, tag, { compact, expectStatus: EXPECT_COPY[lang].status });

            if (vp.label === '768x1024-sidebar212') {
              assert.ok(Math.abs(m.sidebarWidth - 212) <= 1, `${tag}: 768px sidebar is 212px (got ${m.sidebarWidth})`);
              assert.ok(m.mainWidth <= 560, `${tag}: <main> width ~556px (got ${m.mainWidth})`);
            }

            if (compact) {
              assert.equal(m.warnings.length, 2, `${tag}: status and backlog warnings both render`);
              assert.equal(m.warnings[1].text, EXPECT_COPY[lang].backlog, `${tag}: backlog copy matches`);
              assert.ok(m.nameSpan.rect.width > 40, `${tag}: LONG_DEVICE nameSpan width (${m.nameSpan.rect.width}) > 40`);
              assert.ok(m.nameSpan.scrollWidth > m.nameSpan.clientWidth, `${tag}: LONG_DEVICE truncates with ellipsis (${m.nameSpan.scrollWidth} > ${m.nameSpan.clientWidth})`);
              assert.ok(m.nameSpan.rect.height < 32, `${tag}: LONG_DEVICE stays single-line (${m.nameSpan.rect.height} < 32)`);

              if (vp.narrow) {
                assert.ok(
                  m.meter.rect.top >= m.nameSpan.rect.bottom - 1,
                  `${tag}: meter (top=${m.meter.rect.top}) wraps below device name (bottom=${m.nameSpan.rect.bottom})`,
                );
                assert.ok(
                  m.status.rect.top >= m.nameSpan.rect.bottom - 1,
                  `${tag}: status (top=${m.status.rect.top}) wraps below device name (bottom=${m.nameSpan.rect.bottom})`,
                );
              } else {
                assert.ok(m.nameAnchor.rect.width <= 231, `${tag}: 1280x800 nameAnchor width (${m.nameAnchor.rect.width}) <= 231`);
                const cy = (r) => r.top + r.height / 2;
                assert.ok(
                  Math.abs(cy(m.nameSpan.rect) - cy(m.meter.rect)) < 10
                    && Math.abs(cy(m.meter.rect) - cy(m.status.rect)) < 10
                    && Math.abs(cy(m.status.rect) - cy(m.warnings[1].rect)) < 10,
                  `${tag}: 1280x800 compact bar keeps name, meter, status, and backlog on a single row`,
                );
                assert.ok(
                  m.nameSpan.rect.right <= m.meter.rect.left + 1
                    && m.meter.rect.right <= m.status.rect.left + 1
                    && m.status.rect.right <= m.warnings[1].rect.left + 1,
                  `${tag}: 1280x800 compact bar preserves left-to-right order`,
                );
              }
            }
          }
        }
      }
      assert.deepEqual(errors, [], `${vp.label}: no page errors`);
    } finally {
      await page.close();
    }
  }
});

test('#2207 narrow short device name: focusable span hugs text while outer anchor claims row 1', { timeout: 120000 }, async (t) => {
  let browser;
  t.after(async () => { await browser?.close(); });
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }

  for (const vp of [{ label: '320x640', width: 320, height: 640 }, { label: '420x844', width: 420, height: 844 }]) {
    const { page, errors } = await setupBrowserPage(browser, vp);
    try {
      const m = await mountAndMeasure(page, {
        lang: 'en',
        theme: 'dark',
        compact: true,
        sidebar: false,
        deviceLabel: 'Mic',
      });
      const focusTarget = page.locator('.live-audio-bar span[tabindex="0"]');
      await focusByKeyboard(focusTarget);
      await frames(page, 2);

      const focused = await page.evaluate(() => {
        const active = document.activeElement;
        const app = document.querySelector('.study-app');
        const bar = document.querySelector('.live-audio-bar');
        const line = bar?.querySelector('.live-audio-line');
        const lineStyle = line ? getComputedStyle(line) : null;
        const lineInnerWidth = line && lineStyle
          ? line.clientWidth - parseFloat(lineStyle.paddingLeft || '0') - parseFloat(lineStyle.paddingRight || '0')
          : 0;
        const r = active?.getBoundingClientRect();
        const anchorR = active?.parentElement?.getBoundingClientRect();
        const tooltip = document.querySelector('[role="tooltip"]');
        return {
          isFocusTarget: active?.matches('.live-audio-bar span[tabindex="0"]') || false,
          spanWidth: r?.width || 0,
          anchorWidth: anchorR?.width || 0,
          lineInnerWidth,
          appScrollWidth: app?.scrollWidth || 0,
          appClientWidth: app?.clientWidth || 0,
          docScrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          tooltipText: tooltip?.textContent?.trim() || '',
        };
      });

      assert.equal(focused.isFocusTarget, true, `${vp.label}: keyboard focus lands on span[tabindex="0"]`);
      assert.ok(
        focused.spanWidth > 0 && focused.spanWidth < focused.lineInnerWidth * 0.5,
        `${vp.label}: short device name span[tabindex="0"] width (${focused.spanWidth}) hugs text (< 50% of row width ${focused.lineInnerWidth})`,
      );
      assert.ok(
        focused.anchorWidth >= focused.lineInnerWidth - 2,
        `${vp.label}: outer tooltip anchor claims row 1 (${focused.anchorWidth} ~= ${focused.lineInnerWidth})`,
      );
      assert.ok(
        m.meter.rect.top >= m.nameSpan.rect.bottom - 1 && m.status.rect.top >= m.nameSpan.rect.bottom - 1,
        `${vp.label}: meter and status wrap onto the next row below short device name`,
      );
      assert.equal(focused.tooltipText, 'Mic', `${vp.label}: tooltip holds full device name`);
      assert.ok(focused.appScrollWidth <= focused.appClientWidth + 1, `${vp.label}: .study-app no horizontal overflow after keyboard focus`);
      assert.ok(focused.docScrollWidth <= focused.innerWidth + 1, `${vp.label}: no horizontal overflow after keyboard focus`);
      assert.deepEqual(errors, [], `${vp.label}: no page errors`);
    } finally {
      await page.close();
    }
  }
});

test('#2207 200% data-ui-scale warnings and long non-warning .live-audio-state wrap without overflow', { timeout: 120000 }, async (t) => {
  let browser;
  t.after(async () => { await browser?.close(); });
  try { browser = await launchChromium(); }
  catch (error) { skipMissingChromium(t, error); return; }

  const zoomCases = [
    { label: '320x640-scale200-quiet', width: 320, height: 640, healthPatch: null, expectStatus: 'Very quiet or silent' },
    { label: '420x844-scale200-suspended', width: 420, height: 844, healthPatch: { context: 'suspended', queuedBytes: 0 }, expectStatus: 'Browser audio interrupted' },
  ];

  for (const zc of zoomCases) {
    const { page, errors } = await setupBrowserPage(browser, zc);
    try {
      for (const compact of [true, false]) {
        const tag = `${zc.label} en ${compact ? 'compact' : 'full'}`;
        const m = await mountAndMeasure(page, {
          lang: 'en',
          theme: 'dark',
          compact,
          sidebar: false,
          deviceLabel: LONG_DEVICE,
          uiScale: '200',
          healthPatch: zc.healthPatch,
        });
        assertNoOverflowAndContainment(m, tag, { compact, expectStatus: zc.expectStatus });
      }
      assert.deepEqual(errors, [], `${zc.label}: no page errors`);
    } finally {
      await page.close();
    }
  }

  const { page, errors } = await setupBrowserPage(browser, { width: 320, height: 640 });
  try {
    const tag = '320x640 en compact requesting (.live-audio-state)';
    const m = await mountAndMeasure(page, {
      lang: 'en',
      theme: 'dark',
      compact: true,
      sidebar: false,
      deviceLabel: LONG_DEVICE,
      healthPatch: { kind: 'system', phase: 'requesting', queuedBytes: 0 },
    });
    assertNoOverflowAndContainment(m, tag, {
      compact: true,
      expectStatus: 'Connecting to the system-audio component',
      expectWarnings: false,
    });
    assert.equal(m.warnings.length, 0, `${tag}: non-warning state renders no .live-audio-warning`);
    assert.ok(m.stateEl, `${tag}: renders .live-audio-state`);
    assertBoxInside(m.stateEl.rect, m.bar.rect, m.innerWidth, tag, '.live-audio-state');
    assert.deepEqual(errors, [], `${tag}: no page errors`);
  } finally {
    await page.close();
  }
});
