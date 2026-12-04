/* global localStorage */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { StudyService } from '../lib/service.js';
import { createPreviewServer } from '../scripts/preview-server.mjs';
import { buildPreview } from '../scripts/build.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';

test('browser calculation flow preserves corrections, mode drafts, reload and edits during checking', { timeout: 90000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-calculation-browser-'));
  const screenshots = process.env.STUDY_CALCULATION_SCREENSHOTS || join(root, 'screenshots');
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(screenshots, { recursive: true });
  const quote = 'Distance equals speed multiplied by elapsed time.';
  const rungs = ['conditions', 'formula', 'substitution', 'computation', 'verification'].map((stage, i) => ({
    stage, lesson: `Current relationship ${i}`, check: i === 0 ? 'What speed and duration are given?' : `Work on stage ${i}`, answer: `Secret scoring reference ${i}`,
    assumptions: 'Constant speed', units: 'Metres and seconds', rounding: 'Round only at the final result',
    citations: [{ sourceId: 'source', quote }],
  }));
  const gradingRelease = Promise.withResolvers();
  t.after(gradingRelease.resolve);
  const gradingStarted = Promise.withResolvers();
  const explanationRequest = 'Could you explain the units using a walking example?';
  const explanation = 'At a walking speed of 2 metres per second, you walk 2 metres in each second.';
  const followup = 'How far is that in three seconds?';
  const followupReply = 'You walk 6 metres in three seconds.';
  const teachingRequests = [];
  const model = async (_system, prompt) => {
    const input = JSON.parse(prompt);
    if (input.learnerAnswer !== undefined) {
      teachingRequests.push(input);
      if (input.learnerAnswer === explanationRequest) return JSON.stringify({ passed: null, feedback: explanation });
      if (input.learnerAnswer === followup) return JSON.stringify({ passed: null, feedback: followupReply });
      if (input.learnerAnswer === 'The speed is 3 m/s.') return JSON.stringify({ passed: false, feedback: 'Right about the speed. How long was it moving?' });
      if (input.learnerAnswer === 'For 4 seconds.') {
        const hasSpeed = input.conversation.some(turn => turn.answerToCurrentCheck && turn.content === 'The speed is 3 m/s.');
        gradingStarted.resolve();
        await gradingRelease.promise;
        return JSON.stringify({ passed: hasSpeed, feedback: hasSpeed ? 'Right, 3 m/s for 4 seconds.' : 'What speed was given?' });
      }
      return JSON.stringify({ passed: false, feedback: 'Try checking the time unit' });
    }
    return JSON.stringify({ diagnosis: 'Unit gap', transfer: 'Hidden transfer rule',
      rungs: _system.includes('calculation tutor') ? rungs : [{ lesson: 'Generic current relationship', check: 'Generic check', answer: 'Generic private' }, { lesson: 'Generic future', check: 'Future check', answer: 'Future private' }] });
  };
  const libraryRoot = join(root, 'library');
  const service = new StudyService(libraryRoot);
  await service.store.update(s => {
    s.sources.push({ id: 'source', title: 'Motion', text: quote });
    s.decks.push({ id: 'deck', title: 'Motion', cards: [{ id: 'card', kind: 'flashcard', prompt: 'At 3 m/s for 4 s, how far?', answer: '12 m', explanation: 'Multiply speed by time.', citations: [{ sourceId: 'source', quote }] }] });
  });
  const run = await service.call('review.start', { deckId: 'deck', mode: 'flashcard' });
  await service.call('review.reveal', { runId: run.id, cardId: run.card.id });
  await service.call('review.answer', { runId: run.id, cardId: run.card.id, grade: 2 });
  const distDir = join(root, 'dist');
  await buildPreview({ outdir: distDir });
  const server = await createPreviewServer({ libraryRoot, home: join(root, 'home'), port: 0, model, distDir });
  t.after(() => server.close());
  let browser;
  try { browser = await launchChromium(); }
  catch (error) {
    if (!/browserType\.launch: Executable doesn't exist/.test(String(error.message))) throw error;
    t.skip(`Chromium unavailable: ${String(error.message).split('\n')[0]}`);
    return;
  }
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => { localStorage.setItem('study-ui-language', 'en'); localStorage.setItem('study-autopilot', 'off'); });
  await page.goto(server.url);
  // A narrow window has the sidebar in a drawer behind the top bar's menu button (#657).
  const resume = async () => {
    const menu = page.locator('.nav-menu-toggle:visible');
    const resumeButton = page.locator('[data-usage="nav.resume"]:visible');
    await menu.or(resumeButton).first().waitFor();
    if (await menu.isVisible()) await menu.click();
    await resumeButton.click();
    // The calculation guide is one of the 「其他巩固方式」 under the answer (#1752), a fold of its own beside the solution's.
    const more = page.locator('details.post-answer-more').filter({ has: page.locator('summary', { hasText: /^(Other ways to practise|其他巩固方式)$/ }) });
    await more.waitFor();
    if (!await more.evaluate(element => element.open)) await more.locator('summary').click();
  };
  await resume();
  await page.getByRole('button', { name: 'Guided calculation', exact: true }).click();
  const answer = page.getByRole('textbox', { name: 'Message to the tutor' });
  await page.getByRole('heading', { name: 'Known conditions and unknown quantity' }).waitFor();
  assert.equal((await page.locator('.teaching-panel').innerText()).includes('Secret scoring'), false);
  assert.equal((await page.locator('.teaching-panel').innerText()).includes('Work on stage 1'), false);
  assert.equal(await page.locator('.teaching-context dt').count(), 3);
  assert.equal(await page.locator('.teaching-progress').getAttribute('aria-valuenow'), '0');
  await answer.fill('wrong');
  const check = page.locator('.teaching-panel').getByRole('button', { name: 'Send', exact: true });
  await check.click();
  await page.getByText('Try checking the time unit', { exact: true }).waitFor();
  assert.equal(await answer.inputValue(), 'wrong');
  await page.reload();
  await resume();
  await page.getByRole('heading', { name: 'Known conditions and unknown quantity' }).waitFor();
  assert.equal(await answer.inputValue(), 'wrong');
  await answer.fill(explanationRequest);
  await check.click();
  await page.getByText(explanation, { exact: true }).waitFor();
  assert.equal(await answer.inputValue(), '');
  await answer.fill(followup);
  await check.click();
  await page.getByText(followupReply, { exact: true }).waitFor();
  assert.equal(await page.locator('.teaching-progress').getAttribute('aria-valuenow'), '0');
  assert.deepEqual(teachingRequests.at(-1).conversation, [
    { role: 'user', content: explanationRequest },
    { role: 'assistant', content: explanation },
  ]);
  await answer.fill('The speed is 3 m/s.');
  await check.click();
  await page.getByText('Right about the speed. How long was it moving?', { exact: true }).waitFor();
  await answer.fill('For 4 seconds.');
  await check.click();
  await gradingStarted.promise;
  await answer.fill('typed while checking');
  gradingRelease.resolve();
  await page.getByRole('heading', { name: 'Formula and why it applies' }).waitFor();
  assert.equal(await page.locator('.teaching-progress').getAttribute('aria-valuenow'), '1');
  assert.equal(await answer.inputValue(), 'typed while checking');
  await page.getByRole('button', { name: 'Guided understanding', exact: true }).click();
  await page.getByText('Generic current relationship', { exact: true }).waitFor();
  await answer.fill('generic draft');
  await page.getByRole('button', { name: 'Guided calculation', exact: true }).click();
  await page.getByRole('heading', { name: 'Formula and why it applies' }).waitFor();
  assert.equal(await answer.inputValue(), 'typed while checking');
  await page.screenshot({ path: resolve(screenshots, 'calculation-desktop.png'), fullPage: true });
  await page.locator('.teaching-panel').screenshot({ path: resolve(screenshots, 'calculation-panel-desktop.png') });
  await page.setViewportSize({ width: 420, height: 900 });
  await page.screenshot({ path: resolve(screenshots, 'calculation-mobile.png'), fullPage: true });
  await page.locator('.teaching-panel').screenshot({ path: resolve(screenshots, 'calculation-panel-mobile.png') });
  assert.ok(await page.locator('.teaching-panel').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await page.setViewportSize({ width: 320, height: 900 });
  assert.ok(await page.locator('.teaching-panel').evaluate(element => element.scrollWidth <= element.clientWidth + 1));
  await page.evaluate(() => localStorage.setItem('study-ui-language', 'zh'));
  await page.addInitScript(() => localStorage.setItem('study-ui-language', 'zh'));
  await page.reload(); await resume();
  await page.getByRole('heading', { name: '公式与适用理由' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '发给带学助手的消息' }).inputValue(), 'typed while checking');
  const callsBeforeContinue = teachingRequests.length;
  await page.getByRole('textbox', { name: '发给带学助手的消息' }).fill('继续，下一步');
  await page.locator('.teaching-panel').getByRole('button', { name: '发送', exact: true }).click();
  await page.locator('.teaching-progress[aria-valuenow="2"]').waitFor();
  assert.equal(teachingRequests.length, callsBeforeContinue);
  assert.deepEqual(errors, []);
});
