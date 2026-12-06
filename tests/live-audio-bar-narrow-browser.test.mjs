/* global document, getComputedStyle, window -- evaluated in Chromium */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchChromium, skipMissingChromium } from '../scripts/qa/browser.mjs';

function parseRgb(color) {
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(color);
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255];
  const match = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(color);
  assert.ok(match, `expected rgb() or color(srgb ...) color, got "${color}"`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance([r, g, b]) {
  const linear = [r, g, b].map(channel => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(fgColor, bgColor) {
  const l1 = relativeLuminance(parseRgb(fgColor));
  const l2 = relativeLuminance(parseRgb(bgColor));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('LiveAudioMonitor compact bar and full monitor stay unclipped across 320/420/640/768/1280 viewports, zh/en, and dark/light themes (#2207)', async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { skipMissingChromium(t, error); return; }
  t.after(() => browser.close());

  const bundle = await build({
    stdin: {
      loader: 'jsx',
      resolveDir: process.cwd(),
      contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import tokensCss from './ui/tokens.css';
        import themesCss from './ui/appearance-themes.css';
        import baseCss from './ui/base.css';
        import appShellCss from './ui/app/app-shell.css';
        import shellCss from './ui/shell.css';
        import liveClassCss from './ui/live-class.css';
        import LiveAudioMonitor from './ui/LiveAudioMonitor.jsx';
        import { LiveAudioHealth } from './ui/live-audio-health.js';
        import { setUiLanguage } from './ui/i18n.js';

        for (const css of [tokensCss, themesCss, baseCss, appShellCss, shellCss, liveClassCss]) {
          const style = document.createElement('style');
          style.textContent = css;
          document.head.appendChild(style);
        }

        function buildHealth(scenario) {
          let clock = 10_000;
          const health = new LiveAudioHealth(() => clock);
          health.reset('microphone', 'running');
          if (scenario.mode === 'quiet-backlog') {
            health.update({
              label: scenario.device,
              context: 'running',
              startedAt: 1_000,
              lastFrameAt: 9_800,
              lastSoundAt: 2_000,
              lastAckAt: 9_500,
              capturedMs: 9_000,
              queuedBytes: 128_000,
              level: 12,
              peak: 0.02,
            });
          } else if (scenario.mode === 'sound') {
            health.update({
              label: scenario.device,
              context: 'running',
              startedAt: 1_000,
              lastFrameAt: 9_900,
              lastSoundAt: 9_900,
              lastAckAt: 9_900,
              capturedMs: 9_000,
              queuedBytes: 0,
              level: 48,
              peak: 0.4,
            });
          } else if (scenario.mode === 'suspended') {
            health.update({
              label: scenario.device,
              context: 'suspended',
              startedAt: 1_000,
              lastFrameAt: 9_800,
              lastSoundAt: 9_800,
              lastAckAt: 9_500,
              capturedMs: 9_000,
              queuedBytes: 0,
              level: 0,
              peak: 0,
            });
          } else if (scenario.mode === 'requesting') {
            health.reset('microphone', 'requesting');
            health.update({ label: scenario.device });
          }
          return health;
        }

        function Harness() {
          const [cfg, setCfg] = useState({
            theme: 'dark',
            lang: 'zh',
            compact: true,
            dockedSidebar: false,
            mode: 'quiet-backlog',
            device: 'MacBook Pro Microphone (Built-in) — Studio USB Interface',
          });
          window.setScenario = next => {
            setUiLanguage(next.lang);
            setCfg(next);
          };
          const health = buildHealth(cfg);
          return (
            <div className="study-app" data-theme={cfg.theme}>
              {cfg.dockedSidebar && <aside className="sidebar" aria-label="nav" />}
              <main>
                <section className="page live-class">
                  <LiveAudioMonitor
                    health={health}
                    visible
                    recording={cfg.mode !== 'requesting'}
                    compact={cfg.compact}
                    sentences={4}
                  />
                </section>
              </main>
            </div>
          );
        }

        setUiLanguage('zh');
        createRoot(document.getElementById('root')).render(<Harness />);
      `,
    },
    bundle: true,
    format: 'iife',
    loader: { '.css': 'text', '.woff2': 'dataurl' },
    write: false,
  });

  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<div id="root" style="width:100%;height:100vh"></div>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.locator('.live-audio-bar').waitFor();

  async function applyScenario(viewport, scenario) {
    await page.setViewportSize(viewport);
    await page.evaluate(cfg => window.setScenario(cfg), scenario);
    await page.evaluate(() => new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve))));
  }

  async function measureCompact() {
    return page.evaluate(() => {
      const toBox = el => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      const bar = document.querySelector('.live-audio-bar');
      const main = document.querySelector('main');
      const outerName = document.querySelector('.live-audio-line > .live-audio-name');
      const innerName = document.querySelector('.live-audio-name > .live-audio-name');
      const meter = document.querySelector('.live-audio-meter');
      const status = document.querySelector('.live-audio-line [role="status"]');
      const warnings = [...document.querySelectorAll('.live-audio-line .live-audio-warning')];
      const backlog = warnings.length > 1 ? warnings[warnings.length - 1] : null;
      return {
        innerWidth: window.innerWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        main: toBox(main),
        bar: bar ? {
          ...toBox(bar),
          scrollWidth: bar.scrollWidth,
          clientWidth: bar.clientWidth,
          bg: getComputedStyle(bar).backgroundColor,
        } : null,
        outerName: toBox(outerName),
        innerName: toBox(innerName),
        meter: toBox(meter),
        status: status ? { ...toBox(status), text: status.textContent, color: getComputedStyle(status).color } : null,
        backlog: backlog ? { ...toBox(backlog), text: backlog.textContent, color: getComputedStyle(backlog).color } : null,
      };
    });
  }

  const longDevice = 'MacBook Pro Microphone (Built-in) — Studio USB Interface';
  const viewports = [
    { name: '320px-narrow', width: 320, height: 640, dockedSidebar: false, narrow: true },
    { name: '420px-mobile', width: 420, height: 844, dockedSidebar: false, narrow: true },
    { name: '640px-zoom200', width: 640, height: 360, dockedSidebar: false, narrow: true },
    { name: '768px-tablet-sidebar', width: 768, height: 1024, dockedSidebar: true, narrow: true },
    { name: '1280px-desktop', width: 1280, height: 800, dockedSidebar: true, narrow: false },
  ];

  // 1) Compact degraded state (quiet + backlog) across all viewports, languages, and themes.
  for (const theme of ['dark', 'light']) {
    for (const lang of ['zh', 'en']) {
      for (const vp of viewports) {
        const tag = `${vp.name}/${lang}/${theme}`;
        await applyScenario({ width: vp.width, height: vp.height }, {
          theme,
          lang,
          compact: true,
          dockedSidebar: vp.dockedSidebar,
          mode: 'quiet-backlog',
          device: longDevice,
        });
        const m = await measureCompact();
        assert.ok(m.bar && m.main && m.outerName && m.innerName && m.meter && m.status && m.backlog, `${tag}: all compact bar elements rendered`);
        assert.ok(m.docScrollWidth <= m.innerWidth + 1, `${tag}: no document horizontal overflow (${m.docScrollWidth} <= ${m.innerWidth})`);
        assert.ok(m.bar.scrollWidth <= m.bar.clientWidth + 1, `${tag}: .live-audio-bar does not overflow internally (${m.bar.scrollWidth} <= ${m.bar.clientWidth})`);
        assert.ok(m.bar.right <= m.main.right + 1, `${tag}: bar fits inside main (${m.bar.right} <= ${m.main.right})`);
        assert.ok(m.bar.right <= m.innerWidth + 1, `${tag}: bar fits inside viewport (${m.bar.right} <= ${m.innerWidth})`);
        assert.ok(m.innerName.right <= m.bar.right + 1, `${tag}: truncated device name stays inside bar (${m.innerName.right} <= ${m.bar.right})`);
        assert.ok(m.meter.width >= 40, `${tag}: audio meter remains usable (${m.meter.width}px >= 40px)`);
        assert.ok(m.meter.right <= m.bar.right + 1, `${tag}: meter stays inside bar (${m.meter.right} <= ${m.bar.right})`);
        assert.ok(m.status.width > 0 && m.status.left >= m.bar.left - 1 && m.status.right <= m.bar.right + 1,
          `${tag}: status "${m.status.text}" stays visible inside bar (${m.status.left}..${m.status.right} in ${m.bar.left}..${m.bar.right})`);
        assert.ok(m.backlog.width > 0 && m.backlog.left >= m.bar.left - 1 && m.backlog.right <= m.bar.right + 1,
          `${tag}: backlog "${m.backlog.text}" stays visible inside bar (${m.backlog.left}..${m.backlog.right} in ${m.bar.left}..${m.bar.right})`);
        assert.ok(m.status.right <= m.innerWidth + 1 && m.backlog.right <= m.innerWidth + 1,
          `${tag}: status and backlog stay inside viewport`);

        if (vp.narrow) {
          assert.ok(m.meter.top >= m.outerName.bottom - 1,
            `${tag}: meter wraps cleanly below device row (${m.meter.top} >= ${m.outerName.bottom})`);
        } else {
          const nameMid = (m.outerName.top + m.outerName.bottom) / 2;
          const meterMid = (m.meter.top + m.meter.bottom) / 2;
          const statusMid = (m.status.top + m.status.bottom) / 2;
          assert.ok(Math.abs(meterMid - nameMid) <= 12 && Math.abs(statusMid - nameMid) <= 12,
            `${tag}: desktop stays single-row compact (name=${nameMid}, meter=${meterMid}, status=${statusMid})`);
        }

        if (vp.name === '420px-mobile' && lang === 'zh') {
          const warnContrast = contrastRatio(m.status.color, m.bar.bg);
          assert.ok(warnContrast >= 4.5, `${tag}: warning ink meets WCAG AA (${warnContrast.toFixed(2)}:1 >= 4.5:1)`);
        }
      }
    }
  }

  // 2) Short device label on narrow screen: inner focusable span hugs text (does not stretch across blank row) and keyboard Tab opens Tooltip.
  for (const theme of ['dark', 'light']) {
    await applyScenario({ width: 420, height: 844 }, {
      theme,
      lang: 'en',
      compact: true,
      dockedSidebar: false,
      mode: 'sound',
      device: 'Built-in Mic',
    });
    const normal = await measureCompact();
    assert.ok(normal.outerName && normal.innerName && normal.meter && normal.status, `420/short/${theme}: normal compact bar rendered`);
    assert.ok(normal.meter.top >= normal.outerName.bottom - 1, `420/short/${theme}: meter stays on row 2`);
    assert.ok(normal.innerName.width < normal.outerName.width * 0.75,
      `420/short/${theme}: inner focusable span hugs short label (${normal.innerName.width} < ${normal.outerName.width * 0.75})`);
    const stateContrast = contrastRatio(normal.status.color, normal.bar.bg);
    assert.ok(stateContrast >= 4.5, `420/short/${theme}: normal state ink meets WCAG AA (${stateContrast.toFixed(2)}:1 >= 4.5:1)`);
  }

  await page.keyboard.press('Tab');
  const focusedTooltip = await page.evaluate(() => {
    const active = document.activeElement;
    const tipId = active?.getAttribute('aria-describedby');
    const tip = tipId ? document.getElementById(tipId) : null;
    return {
      isInnerName: Boolean(active?.matches('.live-audio-name > .live-audio-name')),
      tipText: tip?.textContent || '',
      tipOpen: Boolean(tip?.matches(':popover-open')),
    };
  });
  assert.equal(focusedTooltip.isInnerName, true, 'keyboard Tab reaches inner device name span');
  assert.equal(focusedTooltip.tipText, 'Built-in Mic', 'tooltip carries device label');
  assert.equal(focusedTooltip.tipOpen, true, 'keyboard focus opens layer tooltip');

  // 3) Full (non-compact) .live-audio-monitor at 320px in English with long warning/requesting status never overflows.
  for (const mode of ['suspended', 'requesting']) {
    await applyScenario({ width: 320, height: 640 }, {
      theme: 'dark',
      lang: 'en',
      compact: false,
      dockedSidebar: false,
      mode,
      device: longDevice,
    });
    const full = await page.evaluate(() => {
      const monitor = document.querySelector('.live-audio-monitor');
      const status = document.querySelector('.live-audio-monitor [role="status"]');
      const mr = monitor?.getBoundingClientRect();
      const sr = status?.getBoundingClientRect();
      return {
        innerWidth: window.innerWidth,
        docScrollWidth: document.documentElement.scrollWidth,
        monitor: mr ? { left: mr.left, right: mr.right, scrollWidth: monitor.scrollWidth, clientWidth: monitor.clientWidth } : null,
        status: sr ? { left: sr.left, right: sr.right, width: sr.width, text: status.textContent } : null,
      };
    });
    assert.ok(full.monitor && full.status, `full/${mode}: monitor and status rendered`);
    assert.ok(full.docScrollWidth <= full.innerWidth + 1, `full/${mode}: no document horizontal overflow (${full.docScrollWidth} <= ${full.innerWidth})`);
    assert.ok(full.monitor.scrollWidth <= full.monitor.clientWidth + 1,
      `full/${mode}: monitor does not overflow (${full.monitor.scrollWidth} <= ${full.monitor.clientWidth})`);
    assert.ok(full.status.width > 0 && full.status.right <= full.monitor.right + 1 && full.status.right <= full.innerWidth + 1,
      `full/${mode}: status "${full.status.text}" fits inside monitor and viewport`);
  }

  assert.deepEqual(errors, [], 'no uncaught page errors');
});
