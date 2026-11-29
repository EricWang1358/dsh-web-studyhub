// #1449 item 2 in the terminal: the library refuses a bare 0-5 grade on a hands-on task (it is checked, or reported as it is). The review page
// must therefore not offer 0-5 for a task round; it offers [P] 写完了（自报） and [G] AI check. The backend here is the real StudyService.
// node --test tests/task-card-self-report.test.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';
import { StudyService } from '../../../lib/service.js';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [{ AppShell }, { ReviewView }, { useTuiStore, DEFAULT_PREFERENCES }] = await Promise.all([
  import('../src/shell/AppShell.tsx'),
  import('../src/views/review/ReviewView.tsx'),
  import('../src/state/store.ts'),
]);

const task = {
  id: 't1', kind: 'task', topic: 'Search', objective: 'Write binary search', prompt: 'Write a binary search.', answer: 'REFERENCE-SOLUTION', hint: 'H',
  explanation: 'E', misconception: 'M', citations: [], marks: 2, rubric: '1. Empty array (1); 2. Absent key (1)',
  rubricCriteria: [{ id: 'c1', label: 'Empty array', marks: 1, descriptor: 'Handles empty input.' }, { id: 'c2', label: 'Absent key', marks: 1, descriptor: 'Returns -1.' }],
};

async function harness(t) {
  const root = await mkdtemp(join(tmpdir(), 'tui-task-report-'));
  const service = new StudyService(join(root, 'library'));
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'D', course: 'C', cards: [structuredClone(task)] }); });
  const started = await service.call('review.start', { mode: 'path', fresh: true, scope: [{ deckId: 'd', cardId: 't1' }] });
  const snapshot = await service.call('snapshot');
  const calls = [];
  const host = {
    mode: 'embedded',
    snapshot: async () => snapshot,
    call: async (name, args) => {
      calls.push({ name, args });
      try {
        return { ok: true, value: await service.call(name, args) };
      } catch (error) {
        return { ok: false, error: { message: error.message } };
      }
    },
    stream: async () => { throw new Error('stream unused'); },
    close: async () => {},
  };

  useTuiStore.setState({
    preferences: { ...DEFAULT_PREFERENCES, language: 'zh', asciiMode: false },
    snapshot, page: 'review', activeRunId: started.id, navContext: { runId: started.id },
    coursePickerOpen: false, commandPaletteOpen: false, helpOpen: false, inboxOpen: false, quitConfirmOpen: false,
    assistantOpen: false, assistantFocused: false, showLaunchpad: false, inputCaptured: false, practiceStack: [], toasts: [],
  });

  const stdin = new PassThrough();
  Object.assign(stdin, { isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin });
  const stdout = new PassThrough();
  Object.assign(stdout, { isTTY: true, columns: 120, rows: 40, getColorDepth: () => 1 });
  let latest = '';
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) latest = plain;
  });
  const inst = render(
    React.createElement(AppShell, {
      host,
      renderPage: (page, props) => (page === 'review' ? React.createElement(ReviewView, props) : React.createElement('ink-text', null, `PAGE:${page}`)),
      onRefresh: async () => {},
      onQuit: () => {},
    }),
    { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true },
  );
  t.after(async () => {
    inst.unmount(); stdin.destroy(); stdout.destroy();
    await service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const pause = (ms = 60) => new Promise((r) => setTimeout(r, ms));
  return {
    calls,
    pause,
    attempts: async () => (await service.store.read()).attempts,
    frame: () => latest,
    async press(key) { await pause(); stdin.write(key); await pause(); },
    async waitFor(pred, label, timeoutMs = 5000) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await pred(latest)) return latest;
        await pause(20);
      }
      throw new Error(`waitFor(${label}) timed out. Last frame:\n${latest}`);
    },
  };
}

test('a task round offers a self-report instead of 0-5, and [P] records it as unverified', async (t) => {
  const h = await harness(t);
  await h.waitFor((s) => s.includes('Write a binary search'), 'task visible');
  await h.press(' ');
  const revealed = await h.waitFor((s) => s.includes('REFERENCE-SOLUTION'), 'reference revealed');
  assert.doesNotMatch(revealed, /按数字键 0-5|FSRS评分/, 'no 0-5 rating the library would refuse');
  assert.match(revealed, /\[P\] 写完了（自报，未验收）/);

  await h.press('4');
  assert.equal(h.calls.filter((c) => c.name === 'review.answer').length, 0, 'a digit sends no grade for a task');
  assert.equal(useTuiStore.getState().page, 'review', 'and stays on the review page');

  await h.press('P');
  await h.waitFor(async () => (await h.attempts()).length === 1, 'attempt recorded');
  const [attempt] = await h.attempts();
  assert.equal(attempt.selfReported, true);
  assert.equal(attempt.unverified, true);
  assert.equal(attempt.correct, false);
});
