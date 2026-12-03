/* global window, document, PromiseRejectionEvent, ErrorEvent */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { launchChromium } from '../scripts/qa/browser.mjs';

async function buildHarness(code) {
  const result = await build({
    stdin: { contents: code, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });
  return result.outputFiles[0].text;
}

test('StudyBoundary real-browser failure paths: render crash, falsy throw, unhandled rejections, window errors, and host isolation', { timeout: 90000 }, async t => {
  const bundle = await buildHarness(`
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import StudyBoundary from './ui/host/StudyBoundary.jsx';
    import { setUiLanguage } from './ui/i18n.js';
    import globalCss from './ui/styles.js';
    import { useComponentCss } from './ui/components/css.js';

    setUiLanguage('zh');
    window.crashMode = 'none';
    window.workspaceMounts = 0;

    function Workspace() {
      const [draft, setDraft] = useState('unsaved note');
      React.useLayoutEffect(() => { window.workspaceMounts += 1; }, []);
      if (window.crashMode === 'error') throw new TypeError('render-boom-token');
      if (window.crashMode === 'null') throw null;
      return (
        <div id="live-workspace" className="study-app">
          <input id="draft-input" value={draft} onChange={e => setDraft(e.target.value)} />
          <button id="crash-error" onClick={() => { window.crashMode = 'error'; window.rerender(); }}>crash-error</button>
          <button id="crash-null" onClick={() => { window.crashMode = 'null'; window.rerender(); }}>crash-null</button>
          <button id="reject-error" onClick={() => { Promise.reject(new Error('async-reject-token')); }}>reject-error</button>
          <button id="reject-null-proto" onClick={() => {
            const exotic = Object.create(null);
            exotic.code = 502;
            Promise.reject(exotic);
          }}>reject-null-proto</button>
          <button id="window-error" onClick={() => {
            setTimeout(() => { throw new Error('async-window-token'); }, 0);
          }}>window-error</button>
        </div>
      );
    }

    function Harness() {
      useComponentCss(globalCss, 'study-globals');
      const [scope, setScope] = useState('standalone');
      const [mounted, setMounted] = useState(true);
      const [tick, setTick] = useState(0);
      window.rerender = () => setTick(n => n + 1);
      window.setScope = setScope;
      window.setMounted = setMounted;
      if (!mounted) return <div id="unmounted-shell">unmounted</div>;
      return (
        <div data-scope={scope} data-render-tick={tick} style={{ height: '100%' }}>
          <StudyBoundary scope={scope}>
            <Workspace />
          </StudyBoundary>
        </div>
      );
    }

    createRoot(document.getElementById('root')).render(<Harness />);
  `);

  let browser;
  try {
    browser = await launchChromium();
  } catch (error) {
    if (!/browserType\.launch: Executable doesn't exist/.test(String(error.message))) throw error;
    t.skip('Chromium unavailable');
    return;
  }
  t.after(() => browser.close());

  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 800, height: 600 }, reducedMotion: 'reduce' });
  await page.setContent('<style>html,body{margin:0;height:100%}</style><div id="root" class="study-seat"></div>');
  await page.addScriptTag({ content: bundle });
  await page.locator('#live-workspace').waitFor();

  // (a) Render crash -> CrashFallback (no white screen) -> 重新加载 recovers
  await page.locator('#crash-error').click();
  const crash = page.locator('.sh-crash[role="alert"]');
  await crash.waitFor();
  assert.match(await crash.innerText(), /学习工作台没能显示/);
  assert.doesNotMatch(await crash.innerText(), /render-boom-token/, 'raw error stays inside collapsed <details>');
  await page.getByText('技术详情').click();
  await page.locator('.sh-crash details[open] .sh-crash__raw').waitFor();
  assert.match(await page.locator('.sh-crash details[open] .sh-crash__raw').textContent(), /render-boom-token/);

  await page.evaluate(() => { window.crashMode = 'none'; });
  await page.getByRole('button', { name: '重新加载' }).click();
  await page.locator('#live-workspace').waitFor();
  assert.equal(await page.locator('.sh-crash').count(), 0);

  // (b) Falsy throw (`throw null`) -> CrashFallback (no white screen or crash loop)
  await page.locator('#crash-null').click();
  await crash.waitFor();
  assert.match(await crash.innerText(), /学习工作台没能显示/);
  await page.evaluate(() => { window.crashMode = 'none'; });
  await page.getByRole('button', { name: '重新加载' }).click();
  await page.locator('#live-workspace').waitFor();

  // Preserve live workspace state across runtime notices
  await page.locator('#draft-input').fill('keep my edits');
  const mountsBefore = await page.evaluate(() => window.workspaceMounts);

  // (c1) Unhandled Promise rejection (Error) -> role="alert" shown without tearing down or hiding workspace + dismissible
  await page.locator('#reject-error').click();
  const notice = page.locator('.sh-runtime-notice [role="alert"]');
  await notice.waitFor();
  const standaloneLayout = await page.evaluate(() => {
    const rect = document.getElementById('live-workspace').getBoundingClientRect();
    return { top: rect.top, height: rect.height, firstAppId: document.querySelector('.study-app')?.id };
  });
  assert.equal(standaloneLayout.top, 0, 'runtime notice must overlay without pushing live workspace off screen');
  assert.ok(standaloneLayout.height > 200, `live workspace must remain visible (height=${standaloneLayout.height})`);
  assert.equal(standaloneLayout.firstAppId, 'live-workspace', 'runtime notice must not hijack .study-app query');
  assert.equal(await page.locator('#draft-input').inputValue(), 'keep my edits', 'workspace input stays intact');
  assert.equal(await page.evaluate(() => window.workspaceMounts), mountsBefore, 'workspace did not remount');
  assert.doesNotMatch(await notice.innerText(), /async-reject-token/, 'raw message stays behind <details>');
  await notice.getByText('技术详情').click();
  await notice.locator('details[open] .sh-crash__raw').waitFor();
  assert.match(await notice.locator('details[open] .sh-crash__raw').textContent(), /async-reject-token/);
  await notice.getByRole('button', { name: '关闭错误' }).click();
  await notice.waitFor({ state: 'detached' });
  assert.equal(await notice.count(), 0);
  assert.equal(await page.locator('#draft-input').inputValue(), 'keep my edits');

  // (c2) Unhandled Promise rejection (non-Error Object.create(null)) -> role="alert" without crashing formatter
  await page.locator('#reject-null-proto').click();
  await notice.waitFor();
  await notice.getByText('技术详情').click();
  await notice.locator('details[open] .sh-crash__raw').waitFor();
  assert.match(await notice.locator('details[open] .sh-crash__raw').textContent(), /502/);
  await notice.getByRole('button', { name: '关闭错误' }).click();
  await notice.waitFor({ state: 'detached' });
  assert.equal(await notice.count(), 0);

  // (d) Uncaught window error -> user-facing role="alert"
  await page.locator('#window-error').click();
  await notice.waitFor();
  await notice.getByText('技术详情').click();
  await notice.locator('details[open] .sh-crash__raw').waitFor();
  assert.match(await notice.locator('details[open] .sh-crash__raw').textContent(), /async-window-token/);
  await notice.getByRole('button', { name: '关闭错误' }).click();
  await notice.waitFor({ state: 'detached' });
  assert.equal(await notice.count(), 0);

  // (e) scope="host" ignores unrelated host errors, captures StudyHub-owned errors without blanking workspace, and cleans up on unmount
  await page.evaluate(() => { window.setScope('host'); });
  await page.locator('[data-scope="host"]').waitFor();
  const nextTick = await page.evaluate(() => {
    const currentTick = Number(document.querySelector('[data-scope="host"]')?.dataset.renderTick || 0);
    const hostError = new Error('Unrelated DSH host error');
    hostError.stack = 'Error: Unrelated DSH host error\n    at boot (https://dsh.local/assets/host-main.js:10:4)';
    window.dispatchEvent(new ErrorEvent('error', {
      message: 'Unrelated DSH host error',
      filename: 'https://dsh.local/assets/host-main.js',
      lineno: 10,
      error: hostError,
    }));
    window.rerender();
    return currentTick + 1;
  });
  await page.locator(`[data-scope="host"][data-render-tick="${nextTick}"]`).waitFor();
  assert.equal(await notice.count(), 0, 'host scope must ignore unrelated DSH host errors');

  await page.evaluate(() => {
    const owned = new Error('StudyHub host-scoped failure');
    owned.stack = 'Error: StudyHub host-scoped failure\n    at Seat (https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.workspace.js:12:4)';
    const ev = new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: owned, cancelable: true });
    window.lastOwnedDefaultPrevented = !window.dispatchEvent(ev);
  });
  await notice.waitFor();
  const hostLayout = await page.evaluate(() => {
    const rect = document.getElementById('live-workspace').getBoundingClientRect();
    return { top: rect.top, height: rect.height, firstAppId: document.querySelector('.study-app')?.id };
  });
  assert.equal(hostLayout.top, 0, 'host-scoped runtime notice must overlay without pushing live workspace off screen');
  assert.ok(hostLayout.height > 200, `host-scoped live workspace must remain visible (height=${hostLayout.height})`);
  assert.equal(hostLayout.firstAppId, 'live-workspace', 'host-scoped runtime notice must not hijack .study-app query');
  assert.equal(await page.evaluate(() => window.lastOwnedDefaultPrevented), true, 'host scope prevents default on StudyHub-owned rejection');
  await notice.getByRole('button', { name: '关闭错误' }).click();
  await notice.waitFor({ state: 'detached' });
  assert.equal(await notice.count(), 0);

  // Unmount removes listeners cleanly
  await page.evaluate(() => { window.setMounted(false); });
  await page.locator('#unmounted-shell').waitFor();
  const afterUnmountPrevented = await page.evaluate(() => {
    const owned = new Error('After unmount failure');
    owned.stack = 'Error: After unmount failure\n    at Seat (https://dsh.local/modules/@ericwang1358/dsh-daily-flashcard/client.workspace.js:20:4)';
    const ev = new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: owned, cancelable: true });
    return !window.dispatchEvent(ev);
  });
  assert.equal(afterUnmountPrevented, false, 'unmounted StudyBoundary must not intercept events');
});
