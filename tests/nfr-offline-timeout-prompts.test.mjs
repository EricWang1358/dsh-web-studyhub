/* global document, window */
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { loadUi } from './helpers/ui-module.mjs';
import { launchChromium } from '../scripts/qa/browser.mjs';
import { jobContract } from '../lib/job-contract.js';
import { localizedAppError } from '../lib/application-messages.js';
import { createBoardStore as createNodeBoardStore } from '../ui/board/store.js';

const ui = await loadUi(`
  export { friendlyErrorMessage, createAsyncRunner } from './ui/use-async.js';
  export { useDailyPlan } from './ui/daily-plan.js';
  export { createBoardStore } from './ui/board/store.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

test('friendlyErrorMessage classifies network and timeout errors in zh and en without false positives', async () => {
  assert.equal(typeof ui.friendlyErrorMessage, 'function');
  const cases = [
    [new TypeError('Failed to fetch'), '检查网络后重试。', 'Check the network and try again.'],
    [new TypeError('fetch failed'), '检查网络后重试。', 'Check the network and try again.'],
    [new Error('Load failed'), '检查网络后重试。', 'Check the network and try again.'],
    [new Error('NetworkError when attempting to fetch resource.'), '检查网络后重试。', 'Check the network and try again.'],
    [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }), '检查网络后重试。', 'Check the network and try again.'],
    [Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }), '检查网络后重试。', 'Check the network and try again.'],
    [Object.assign(new Error('dns'), { code: 'ENOTFOUND' }), '检查网络后重试。', 'Check the network and try again.'],
    [new DOMException('The operation was aborted due to timeout', 'TimeoutError'), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
    [Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
    [Object.assign(new Error('upstream'), { status: 504 }), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
    [new Error('HTTP 504 Gateway Timeout'), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
    [new Error('Status: 503'), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
    [new Error('StudyHub sidecar returned HTTP 502'), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
    [new Error('Request timed out'), '请求超时，请检查网络后重试。', 'The request timed out. Check the network and try again.'],
  ];
  const googleProxyMsg = '连不上 Google 服务：ECONNREFUSED。请检查网络；需要代理时，设置环境变量 NODE_USE_ENV_PROXY=1 和 HTTPS_PROXY，再完全退出并重新打开运行 StudyHub 的程序（StudyHub 或 DSH）';
  const zhDomainErrors = [
    new Error('第 504 页缺失'),
    new Error(googleProxyMsg, { cause: Object.assign(new TypeError('fetch failed'), { code: 'ECONNREFUSED' }) }),
    Object.assign(new Error('模型长时间没有响应（请求超时），可以稍后重试'), { name: 'TimeoutError' }),
  ];
  const enDomainErrors = [
    'Unable to connect to Google: ECONNREFUSED. Check the network. If a proxy is needed, set the environment variables NODE_USE_ENV_PROXY=1 and HTTPS_PROXY, then quit and reopen the program that runs StudyHub (StudyHub or DSH)',
    'DSH could not install the search extension (request timed out).',
    'Marker exited with code 1: connect ECONNREFUSED 127.0.0.1:8000',
    'Groq request failed (503 Service Unavailable): upstream busy',
  ];
  try {
    ui.setUiLanguage('zh');
    for (const [failure, expectedZh] of cases) {
      assert.equal(ui.friendlyErrorMessage(failure), expectedZh);
    }
    // False-positive guards in zh (including cause-wrapped/TimeoutError-tagged Chinese domain errors)
    for (const failure of zhDomainErrors) {
      assert.equal(ui.friendlyErrorMessage(failure), failure.message);
    }
    assert.equal(ui.friendlyErrorMessage('504 chars'), '504 chars');
    assert.equal(ui.friendlyErrorMessage(new DOMException('The user aborted a request', 'AbortError')), 'The user aborted a request');
    assert.equal(ui.friendlyErrorMessage(null), '');

    ui.setUiLanguage('en');
    for (const [failure, , expectedEn] of cases) {
      const msg = ui.friendlyErrorMessage(failure);
      assert.equal(msg, expectedEn);
      assert.doesNotMatch(msg, /[\u3400-\u9fff]/);
    }
    assert.equal(ui.friendlyErrorMessage(new Error('504 chars')), '504 chars');
    assert.equal(ui.friendlyErrorMessage(new DOMException('The user aborted a request', 'AbortError')), 'The user aborted a request');
    for (const text of enDomainErrors) {
      assert.equal(ui.friendlyErrorMessage(new Error(text)), text);
    }
    const localizedGoogle = localizedAppError(new Error(googleProxyMsg), 'en');
    assert.equal(ui.friendlyErrorMessage(localizedGoogle), localizedGoogle.message);
    const localizedExtension = localizedAppError(new Error('DSH 没能安装检索扩展（request timed out）。'), 'en');
    assert.equal(ui.friendlyErrorMessage(localizedExtension), localizedExtension.message);
    const localizedMarker = localizedAppError(new Error('Marker 退出码 1：connect ECONNREFUSED 127.0.0.1:8000'), 'en');
    assert.equal(ui.friendlyErrorMessage(localizedMarker), localizedMarker.message);
    const localizedGroq = localizedAppError(new Error('Groq 请求失败（503 Service Unavailable）：upstream busy'), 'en');
    assert.equal(ui.friendlyErrorMessage(localizedGroq), localizedGroq.message);

    const runner = ui.createAsyncRunner();
    await runner.run('load', () => Promise.reject(new TypeError('Failed to fetch')));
    assert.equal(runner.state().error, 'Check the network and try again.');
    await runner.run('timeout', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError')));
    assert.equal(runner.state().error, 'The request timed out. Check the network and try again.');
  } finally {
    ui.setUiLanguage('zh');
  }
});

test('createBoardStore normalizes offline/timeout errors while keeping conflict detection intact', async () => {
  const board = {
    version: 1,
    revision: 1,
    columns: [{ id: 'todo', title: '待办', done: false, cardIds: ['a'] }],
    cards: { a: { id: 'a', title: 'a', note: '', due: '', labels: [] } },
    archived: [],
  };

  // Node ESM path
  const nodeOffline = createNodeBoardStore(async () => { throw new TypeError('Failed to fetch'); });
  await nodeOffline.refresh();
  assert.equal(nodeOffline.getState().error, '检查网络后重试。');
  assert.equal(nodeOffline.getState().conflict, false);

  // Bundled UI path in zh and en
  try {
    ui.setUiLanguage('zh');
    const storeZh = ui.createBoardStore(async (action) => {
      if (action === 'board.get') return structuredClone(board);
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    await storeZh.refresh();
    assert.equal(await storeZh.mutate('board.card.edit', { id: 'a', title: 'b' }, { optimistic: false }), false);
    assert.equal(storeZh.getState().error, '请求超时，请检查网络后重试。');
    assert.equal(storeZh.getState().conflict, false);

    ui.setUiLanguage('en');
    const storeEn = ui.createBoardStore(async (action) => {
      if (action === 'board.get') return structuredClone(board);
      throw new TypeError('Failed to fetch');
    });
    await storeEn.refresh();
    assert.equal(await storeEn.mutate('board.card.edit', { id: 'a', title: 'b' }, { optimistic: false }), false);
    assert.equal(storeEn.getState().error, 'Check the network and try again.');
    assert.equal(storeEn.getState().conflict, false);

    // Conflict handling stays intact on raw error message
    const conflictStore = ui.createBoardStore(async (action) => {
      if (action === 'board.get') return structuredClone(board);
      throw new Error('Board revision conflict: expected 1, current 2.');
    });
    await conflictStore.refresh();
    assert.equal(await conflictStore.mutate('board.card.move', { id: 'a', column: 'todo', index: 0 }), false);
    assert.equal(conflictStore.getState().conflict, true);
    assert.match(conflictStore.getState().error, /revision conflict/i);
  } finally {
    ui.setUiLanguage('zh');
  }
});

test('RequestTracePanel, ExamPrepDetail, AudioCorrections, AudioFiles, and useDailyPlan normalize offline/timeout errors and retry cleanly in browser', { timeout: 60000 }, async (t) => {
  const contract = jobContract({
    id: 'audio-job-1',
    type: 'audio-import',
    status: 'failed',
    filename: 'lecture.mp3',
    startedAt: new Date(2026, 9, 5, 10, 0, 0).toISOString(),
    retryable: true,
    members: [
      { filename: 'lecture.mp3', status: 'blocked', phase: 'queued', steps: { transcribe: { done: 0, total: 1 } } },
    ],
  });
  contract.detail.blocked = { index: 0, filename: 'lecture.mp3' };

  const bundle = await build({
    stdin: {
      contents: `
        import React, { useEffect, useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { AppContext } from './ui/app/app-context.js';
        import { StudyServicesContext } from './ui/study-context.jsx';
        import { setUiLanguage } from './ui/i18n.js';
        import RequestTracePanel from './ui/tasks/RequestTracePanel.jsx';
        import ExamPrepDetail from './ui/exam-prep/ExamPrepDetail.jsx';
        import { AudioCorrections } from './ui/audio/AudioCorrections.jsx';
        import AudioFiles from './ui/tasks/AudioFiles.jsx';
        import { useDailyPlan } from './ui/daily-plan.js';

        const audioFixture = {
          corrections: {
            appliedCount: 0,
            applied: [],
            skipped: [{ wrong: 'unit', right: 'init', context: 'business unit', skipped: 'low-confidence' }],
          },
        };
        const audioFixtureB = {
          corrections: {
            appliedCount: 0,
            applied: [],
            skipped: [{ wrong: 'cache', right: 'catch', context: 'second audio', skipped: 'low-confidence' }],
          },
        };
        const listRow = {
          id: 'list-1',
          title: '网络考点清单',
          scope: '传输层',
          course: '计算机网络',
          counts: { total: 1, must: 1, extra: 0 },
          basis: { kind: 'samples', count: 1 },
          updatedAt: '2026-10-05T10:00:00.000Z',
          stale: false,
          archived: false,
        };
        const audioContract = ${JSON.stringify(contract)};

        window.counts = { trace: 0, sourceGet: 0, review: 0, skip: 0 };
        window.deferred = {};

        function DailyPlanProbe() {
          const plan = useDailyPlan({
            root: '/library',
            visible: true,
            call: async (action) => {
              if (action === 'daily.plan.get') throw new TypeError('Failed to fetch');
              if (action === 'daily.plan.suggest') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
              return {};
            },
          });
          useEffect(() => { window.triggerSuggest = () => plan.suggest({ feedback: 'test' }); }, [plan]);
          return <div data-plan-error>{plan.error}</div>;
        }

        function Harness() {
          const [view, setView] = useState('trace');
          const [lang, setLang] = useState('zh');
          const [traceJobId, setTraceJobId] = useState('job-1');
          const [examId, setExamId] = useState('list-1');
          const [reviewKey, setReviewKey] = useState(0);
          const [currentAudio, setCurrentAudio] = useState(audioFixture);
          window.setView = setView;
          window.setLang = (next) => { setUiLanguage(next); setLang(next); };
          window.resetTrace = (id) => { setTraceJobId(id); setView('trace'); };
          window.resetExam = (id) => { setExamId(id); setView('exam'); };
          window.resetReview = () => { setCurrentAudio(audioFixture); setReviewKey((k) => k + 1); };
          window.switchAudioToA = () => setCurrentAudio(audioFixture);
          window.switchAudioToB = () => setCurrentAudio(audioFixtureB);

          const core = {
            busy: false,
            refresh: () => {},
            call: async (method, args) => {
              if (method === 'job.trace') {
                window.counts.trace += 1;
                if (args.jobId === 'job-1' && window.counts.trace === 1) throw new TypeError('Failed to fetch');
                if (args.jobId === 'job-1' && window.counts.trace === 2) {
                  return new Promise((resolve) => { window.deferred.resolveTrace = resolve; });
                }
                if (args.jobId === 'job-en') throw new TypeError('Failed to fetch');
                return {
                  calls: [{ callId: 'c1', stage: 'Authoring', system: 'SYS_OK', prompt: 'PRM_OK', retained: true, systemChars: 6, promptChars: 6 }],
                };
              }
              return {};
            },
            act: async (action) => {
              if (action === 'audio.retry') {
                window.counts.skip += 1;
                if (window.counts.skip === 1) throw new TypeError('Failed to fetch');
                throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
              }
              return {};
            },
          };

          const services = {
            busy: false,
            call: async (method, args) => {
              if (method === 'source.get') {
                window.counts.sourceGet += 1;
                if (args.id === 'list-1' && window.counts.sourceGet === 1) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
                if (args.id === 'list-1' && window.counts.sourceGet === 2) {
                  return new Promise((resolve) => { window.deferred.resolveExam = resolve; });
                }
                if (args.id === 'list-en') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
                return {
                  id: args.id,
                  blueprint: {
                    basis: { kind: 'samples', count: 1 },
                    points: [{ id: 'p1', title: 'TCP 三次握手', tier: 'must', summary: '建立连接', refs: [] }],
                  },
                };
              }
              if (method === 'materials.pages.cards') return { status: 'ok', points: {} };
              return {};
            },
            act: async () => ({}),
            notify: () => {},
            askInChat: () => {},
            host: {},
            openSettings: () => {},
            navigate: () => {},
            openModal: () => {},
          };

          const onReview = async () => {
            window.counts.review += 1;
            if (window.counts.review === 1) throw new TypeError('Failed to fetch');
            if (window.counts.review === 2) {
              return new Promise((resolve) => { window.deferred.resolveReview = resolve; });
            }
            if (window.counts.review === 3) {
              return new Promise((_, reject) => { window.deferred.rejectStaleReview = reject; });
            }
            if (window.counts.review === 4) throw new TypeError('Failed to fetch');
          };

          return (
            <AppContext.Provider value={{ core, data: {}, app: { lib: { taskFocus: null }, host: {} } }}>
              <StudyServicesContext.Provider value={services}>
                <div className="study-app" key={lang}>
                  {view === 'trace' && <RequestTracePanel jobId={traceJobId} />}
                  {view === 'exam' && (
                    <ExamPrepDetail
                      key={examId}
                      row={{ ...listRow, id: examId }}
                      onBack={() => {}}
                      onOpenSource={() => {}}
                      onOpenTask={() => {}}
                      onRegenerate={() => {}}
                      onDeleted={() => {}}
                    />
                  )}
                  {view === 'corrections' && <AudioCorrections key={reviewKey} audio={currentAudio} onReview={onReview} />}
                  {view === 'files' && <AudioFiles contract={audioContract} />}
                  {view === 'plan' && <DailyPlanProbe />}
                </div>
              </StudyServicesContext.Provider>
            </AppContext.Provider>
          );
        }

        createRoot(document.getElementById('root')).render(<Harness />);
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

  let browser;
  try {
    browser = await launchChromium();
  } catch (error) {
    if (!/browserType\.launch: Executable doesn't exist/.test(String(error.message))) throw error;
    t.skip('Chromium unavailable');
    return;
  }
  t.after(() => browser.close());

  const page = await browser.newPage({ locale: 'zh-CN' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setContent('<main id="root"></main>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });

  // 1. RequestTracePanel: offline error -> friendly copy -> Retry clears error & loads -> recovers
  await page.getByText('检查网络后重试。').waitFor();
  assert.equal(await page.getByText('Failed to fetch').count(), 0);
  await page.getByRole('button', { name: '重试' }).click();
  await page.getByText('正在读取实际请求轨迹…').waitFor();
  assert.equal(await page.getByRole('button', { name: '重试' }).count(), 0);
  await page.evaluate(() => window.deferred.resolveTrace({
    calls: [{ callId: 'c1', stage: 'Authoring', system: 'SYS_OK', prompt: 'PRM_OK', retained: true, systemChars: 6, promptChars: 6 }],
  }));
  await page.locator('[data-trace-system]').waitFor();
  assert.equal(await page.evaluate(() => window.counts.trace), 2);
  assert.equal(await page.locator('[data-trace-system]').textContent(), 'SYS_OK');

  // 2. ExamPrepDetail: TimeoutError -> friendly timeout copy -> Retry clears error & loads -> recovers
  await page.evaluate(() => window.setView('exam'));
  await page.getByText('请求超时，请检查网络后重试。').waitFor();
  assert.equal(await page.getByText(/TimeoutError|aborted due to timeout/i).count(), 0);
  await page.getByRole('button', { name: '重试' }).click();
  await page.locator('.exam-prep-tree.is-loading').waitFor({ state: 'attached' });
  assert.equal(await page.getByRole('button', { name: '重试' }).count(), 0);
  await page.evaluate(() => window.deferred.resolveExam({
    id: 'list-1',
    blueprint: {
      basis: { kind: 'samples', count: 1 },
      points: [{ id: 'p1', title: 'TCP 三次握手', tier: 'must', summary: '建立连接', refs: [] }],
    },
  }));
  await page.getByText('TCP 三次握手').waitFor();
  assert.equal(await page.evaluate(() => window.counts.sourceGet), 2);

  // 3. AudioCorrections: Failed to fetch -> friendly copy -> synchronous double-click guarded -> recovers -> audio switch ignores stale flight
  await page.evaluate(() => window.setView('corrections'));
  await page.locator('summary').click();
  await page.getByRole('button', { name: /让模型复核/ }).click();
  await page.getByText('检查网络后重试。').waitFor();
  assert.equal(await page.getByText('Failed to fetch').count(), 0);
  // Synchronous double-click on Retry in the same tick fires onReview only once
  await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.audio-corrections button')];
    const retry = buttons.find((btn) => btn.textContent?.trim() === '重试');
    retry.click();
    retry.click();
  });
  assert.equal(await page.getByRole('button', { name: '重试' }).count(), 0);
  assert.equal(await page.getByRole('button', { name: /让模型复核/ }).isDisabled(), true);
  assert.equal(await page.evaluate(() => window.counts.review), 2);
  await page.evaluate(() => window.deferred.resolveReview());
  await page.getByText('已开始复核，进度见音频任务卡片').waitFor();
  assert.equal(await page.evaluate(() => window.counts.review), 2);

  // Switching audio prop without key change resets state and ignores stale in-flight rejection from previous audio
  await page.evaluate(() => window.switchAudioToB());
  await page.getByText('cache → catch').waitFor();
  assert.equal(await page.getByText('已开始复核，进度见音频任务卡片').count(), 0);
  await page.getByRole('button', { name: /让模型复核/ }).click();
  assert.equal(await page.evaluate(() => window.counts.review), 3);
  await page.evaluate(() => window.switchAudioToA());
  await page.getByText('unit → init').waitFor();
  await page.evaluate(() => window.deferred.rejectStaleReview(new TypeError('Failed to fetch')));
  assert.equal(await page.getByText('检查网络后重试。').count(), 0);

  // 4. AudioFiles: Failed to fetch & TimeoutError -> friendly copies in .tc-strip__problem
  await page.evaluate(() => window.setView('files'));
  await page.getByRole('button', { name: '跳过这个文件继续' }).click();
  await page.locator('.tc-strip__problem', { hasText: '检查网络后重试。' }).waitFor();
  await page.getByRole('button', { name: '跳过这个文件继续' }).click();
  await page.locator('.tc-strip__problem', { hasText: '请求超时，请检查网络后重试。' }).waitFor();

  // 5. useDailyPlan: Failed to fetch & TimeoutError -> friendly copies
  await page.evaluate(() => window.setView('plan'));
  await page.locator('[data-plan-error]', { hasText: '检查网络后重试。' }).waitFor();
  await page.evaluate(() => window.triggerSuggest());
  await page.locator('[data-plan-error]', { hasText: '请求超时，请检查网络后重试。' }).waitFor();

  // 6. English mode verification across Retry views (no Han leak)
  await page.evaluate(() => { window.setLang('en'); window.resetTrace('job-en'); });
  await page.getByText('Check the network and try again.').waitFor();
  await page.getByRole('button', { name: 'Retry' }).waitFor();
  assert.doesNotMatch(await page.locator('.tc-trace').textContent(), /[\u3400-\u9fff]/);

  await page.evaluate(() => window.resetExam('list-en'));
  await page.getByText('The request timed out. Check the network and try again.').waitFor();
  await page.getByRole('button', { name: 'Retry' }).waitFor();
  assert.doesNotMatch(await page.locator('.exam-prep-tree, .sh-error-state').first().textContent(), /[\u3400-\u9fff]/);

  await page.evaluate(() => { window.resetReview(); window.setView('corrections'); });
  await page.locator('summary').click();
  await page.getByRole('button', { name: /Review this .* passage/ }).click();
  await page.getByText('Check the network and try again.').waitFor();
  await page.getByRole('button', { name: 'Retry' }).waitFor();
  assert.doesNotMatch(await page.locator('.audio-corrections').textContent(), /[\u3400-\u9fff]/);

  assert.deepEqual(errors, []);
});
