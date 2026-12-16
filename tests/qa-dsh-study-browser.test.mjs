import test from 'node:test';
import assert from 'node:assert/strict';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { ensureStudy, openStudyData } from '../scripts/qa/dsh-study.mjs';

test('DSH QA reopens the correct workspace after host navigation without replaying a data action', async t => {
  let browser;
  try { browser = await launchChromium(); } catch (error) { return t.skip(String(error.message).split('\n')[0]); }
  const page = await browser.newPage().catch(async error => { await browser.close(); throw error; });
  t.after(async () => { try { await page.close(); } finally { await browser.close(); } });
  page.setDefaultTimeout(4000);
  await page.setContent(`<!doctype html>
    <aside><button id="entry">StudyHub</button></aside>
    <div class="study-placeholder">Opening…</div>
    <main></main><output id="counts"></output>
    <script>
      const main = document.querySelector('main');
      let opened = 0, reads = 0, writes = 0;
      const report = () => document.getElementById('counts').textContent = [opened, reads, writes].join('/');
      const home = () => { main.innerHTML = '<div contenteditable="true" role="textbox">New Session</div>'; };
      function study() {
        opened++;
        main.innerHTML = '<div class="study-app"><div class="sidebar"><nav data-tour="nav">' +
          '<button data-tour="nav-settings">Settings</button></nav></div><div id="content"></div></div>';
        main.querySelector('button').onclick = () => {
          const content = main.querySelector('#content');
          content.innerHTML = '<div class="settings-nav"><button data-category="data">Data</button></div>';
          content.querySelector('button').onclick = () => {
            reads++; report();
            if (reads === 1) return home();
            content.innerHTML = '<div class="progress-sync"><button>Export</button></div>';
            content.querySelector('button').onclick = () => { writes++; report(); };
          };
        };
        report();
      }
      document.getElementById('entry').onclick = study;
      home();
    </script>`);
  const pane = await openStudyData(page, '.progress-sync');
  assert.equal(await page.locator('#counts').textContent(), '2/2/0');
  await pane.getByRole('button', { name: 'Export' }).click();
  assert.equal(await page.locator('#counts').textContent(), '2/2/1');
  await ensureStudy(page);
  assert.equal(await page.locator('#counts').textContent(), '2/2/1', 'an active workspace stays open');

  await page.setContent(`<div class="studyhub-page-empty"><button
    onclick="this.parentElement.outerHTML='<div class=study-app><button class=nav-menu-toggle>Menu</button></div>'">Start</button></div>`);
  const app = await ensureStudy(page);
  assert.equal(await app.innerText(), 'Menu', 'a narrow workspace is ready without a permanent sidebar');

  await page.setContent('<div class="study-app">Opening…</div>');
  await assert.rejects(ensureStudy(page, { timeout: 200 }), /Timeout|did not open/, 'the shell alone is never a pass');
});
