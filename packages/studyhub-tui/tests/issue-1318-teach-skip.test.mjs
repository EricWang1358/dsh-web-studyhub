// Tests for #1318: Guided teaching allows skipping any step with 0 model calls,
// skip-phrase handling, consecutive wrong-try nudge, and early finish.
// node --test tests/issue-1318-teach-skip.test.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { Box, render } from 'ink';
import { setupCalculation } from '../../../tests/helpers/calculation-session.mjs';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [{ StudyService }, { useTuiStore, DEFAULT_PREFERENCES }, { AssistantPanel, _resetAssistantSessionMemory }] = await Promise.all([
  import('../../../lib/service.js'),
  import('../src/state/store.ts'),
  import('../src/shell/AssistantPanel.tsx'),
]);

const PLAN = {
  diagnosis: '对矩阵对角化与正交基的关系还不清晰',
  transfer: '遇到实对称矩阵对角化题，先想谱定理，再核对正交矩阵性质。',
  rungs: [
    {
      lesson: '第1步要点：实对称矩阵的特征值全为实数，不同特征值的特征向量正交。',
      check: '实对称矩阵不同特征值对应的特征向量有什么几何关系？',
      answer: '它们彼此正交（内积为 0）。',
    },
    {
      lesson: '第2步要点：将各特征空间的正交基单位化后拼成正交矩阵 Q。',
      check: '得到正交特征向量后，如何构造正交矩阵 Q？',
      answer: '对正交基做单位化，按列排成 Q。',
    },
    {
      lesson: '第3步要点：正交矩阵满足 Q^T Q = I，因此 Q^{-1} A Q = Q^T A Q = Λ。',
      check: '为什么可以把 Q^{-1} 换成 Q^T？',
      answer: '因为正交矩阵的逆等于它的转置。',
    },
  ],
};

async function setupTeachingService(t, { answerVerdict = { passed: false, feedback: '再想想几何关系。' } } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'studyhub-1318-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));

  let modelCalls = 0;
  let currentVerdict = answerVerdict;
  const service = new StudyService(root, {
    complete: async (system, prompt) => {
      modelCalls += 1;
      const parsed = JSON.parse(prompt);
      if (parsed.question) {
        return JSON.stringify(PLAN);
      }
      return JSON.stringify(typeof currentVerdict === 'function' ? currentVerdict(system, parsed) : currentVerdict);
    },
  });

  await service.store.update((s) => {
    s.decks.push({
      id: 'd-1318',
      title: '线性代数',
      cards: [
        {
          id: 'c-1318',
          kind: 'flashcard',
          topic: '谱定理',
          prompt: '为什么实对称矩阵可以正交对角化？',
          answer: '由谱定理存在正交矩阵 Q 使得 Q^T A Q = Λ。',
          explanation: '实对称矩阵可被正交矩阵对角化。',
        },
      ],
    });
  });

  const run = await service.call('review.start', { deckId: 'd-1318', mode: 'flashcard' });
  await service.call('review.reveal', { runId: run.id, cardId: 'c-1318' });
  await service.call('review.answer', { runId: run.id, cardId: 'c-1318', grade: 1 });

  return {
    service,
    run,
    getModelCalls: () => modelCalls,
    setVerdict: (v) => {
      currentVerdict = v;
    },
  };
}

function makeHostFromService(service) {
  return {
    mode: 'embedded',
    snapshot: async () => service.snapshot(),
    call: async (name, args) => {
      try {
        const value = await service.call(name, args);
        return { ok: true, value };
      } catch (err) {
        return { ok: false, error: { message: err instanceof Error ? err.message : String(err) } };
      }
    },
    stream: async () => {
      throw new Error('stream unused');
    },
    close: async () => {},
  };
}

function createInkHarness(element, { cols = 104, rows = 34 } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;

  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 1;

  let latest = '';
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) latest = plain;
  });

  const instance = render(element, { stdout, stdin, exitOnCtrlC: false, patchConsole: false, debug: true });

  return {
    write: (data) => stdin.write(data),
    frame: () => latest,
    async waitFor(pred, timeoutMs = 4000, label = 'condition') {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (pred(latest)) return latest;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error(`waitFor(${label}) timed out. Last frame:\n${latest}`);
    },
    cleanup() {
      instance.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

function resetStore(lang = 'zh') {
  useTuiStore.setState({
    preferences: { ...DEFAULT_PREFERENCES, language: lang, asciiMode: false },
    toasts: [],
  });
}

test('#1318 backend: teach.skip advances step with 0 model calls, reveals lesson, and excludes from mastered_rungs', async (t) => {
  const { service, run, getModelCalls } = await setupTeachingService(t);
  const started = await service.call('teach.start', { runId: run.id, cardId: 'c-1318', language: 'zh' });
  assert.equal(getModelCalls(), 1, 'teach.start calls model once to build plan');
  assert.equal(started.index, 0);
  assert.equal(started.total, 3);

  // Skip step 1 via teach.skip — MUST NOT call model
  const afterSkip = await service.call('teach.skip', { id: started.id, stepIndex: 0 });
  assert.equal(getModelCalls(), 1, 'teach.skip must make 0 model calls');
  assert.equal(afterSkip.index, 1, 'progress advances to step 2');
  assert.equal(afterSkip.complete, false);
  assert.ok(afterSkip.feedback.includes('第1步要点'), 'feedback must reveal skipped step lesson');
  assert.equal(afterSkip.skippedSteps.length, 1);
  assert.equal(afterSkip.skippedSteps[0].index, 0);
  assert.equal(afterSkip.masteredCount, 0);

  // Verify persisted record: skipped step is NOT in mastered_rungs
  const state = await service.store.read();
  const rec = state.teaching.find((x) => x.id === started.id);
  assert.equal(rec.mastered_rungs.length, 0, 'skipped step must not be recorded in mastered_rungs');
  assert.equal(rec.skipped_rungs.length, 1, 'skipped step must be recorded in skipped_rungs');
});

test('#1318 backend: typing "跳过，下一问" into teach.answer skips with 0 model calls, tracks wrongTries, and supports early finish', async (t) => {
  const { service, run, getModelCalls, setVerdict } = await setupTeachingService(t);
  const started = await service.call('teach.start', { runId: run.id, cardId: 'c-1318', language: 'zh' });
  assert.equal(getModelCalls(), 1);

  // Typing skip phrase in teach.answer -> 0 model calls
  const skipped = await service.call('teach.answer', {
    id: started.id,
    stepIndex: 0,
    answer: '跳过，下一问',
  });
  assert.equal(getModelCalls(), 1, 'skip phrase in teach.answer must not call model');
  assert.equal(skipped.index, 1);
  assert.ok(skipped.feedback.includes('第1步要点'));
  assert.equal(skipped.skippedSteps.length, 1);
  assert.equal(skipped.masteredCount, 0);

  // Step 2: 2 consecutive wrong answers increment wrongTries to 2
  setVerdict({ passed: false, feedback: '还不对，再想想单位化。' });
  const wrong1 = await service.call('teach.answer', { id: started.id, stepIndex: 1, answer: '直接拼起来' });
  assert.equal(getModelCalls(), 2);
  assert.equal(wrong1.index, 1);
  assert.equal(wrong1.wrongTries, 1);

  const wrong2 = await service.call('teach.answer', { id: started.id, stepIndex: 1, answer: '取行列式' });
  assert.equal(getModelCalls(), 3);
  assert.equal(wrong2.index, 1);
  assert.equal(wrong2.wrongTries, 2);

  // Early finish: reveal all remaining steps (step 2 & step 3) at once with 0 model calls
  const finished = await service.call('teach.skip', { id: started.id, stepIndex: 1, all: true });
  assert.equal(getModelCalls(), 3, 'early finish (all: true) must make 0 model calls');
  assert.equal(finished.complete, true);
  assert.equal(finished.index, 3);
  assert.equal(finished.skippedSteps.length, 3);
  assert.equal(finished.masteredCount, 0);
  assert.ok(finished.feedback.includes('第2步要点'));
  assert.ok(finished.feedback.includes('第3步要点'));
  assert.ok(finished.transfer.includes('谱定理'));
});

test('returning to saved calculation teaching opens the existing session without starting another lesson', async t => {
  resetStore('zh');
  _resetAssistantSessionMemory();
  const { service, run } = await setupCalculation(t);
  const saved = await service.call('teach.start', { runId: run.id, cardId: run.card.id, mode: 'calculation', language: 'zh' });
  const resumed = await service.call('review.get', { runId: run.id });
  assert.equal(resumed.teaching.id, saved.id);
  const modelCalls = t.mock.fn(() => { throw new Error('resuming a saved lesson must not call a model'); });
  service.complete = modelCalls;
  const host = makeHostFromService(service);
  const call = host.call, teachingCalls = [];
  host.call = (name, args) => {
    if (name === 'teach.start' || name === 'teach.get') teachingCalls.push([name, args]);
    return call(name, args);
  };
  useTuiStore.setState({
    page: 'review',
    assistantOpen: true,
    assistantFocused: true,
    assistantTab: 'guided',
    assistantStage: 'question',
    assistantFullscreen: false,
    assistantCardContext: {
      runId: resumed.id,
      deckId: resumed.card.deckId,
      cardId: resumed.card.id,
      cardIndex: resumed.index ?? 0,
      queueVersion: resumed.queueVersion ?? 0,
      prompt: resumed.card.prompt || '',
      kind: resumed.card.kind || 'flashcard',
      teachingId: resumed.teaching.id,
      teachingMode: resumed.teaching.mode,
    },
  });
  const view = createInkHarness(React.createElement(Box, { width: 104, height: 34 }, React.createElement(AssistantPanel, {
    host, width: 100, height: 34, isActive: true, onClose: () => {},
  })));
  t.after(() => view.cleanup());
  await view.waitFor(frame => frame.includes('第 1/5 步'), 6000, 'stored calculation lesson');
  assert.deepEqual(teachingCalls, [['teach.get', { id: saved.id }]]);
  assert.equal(modelCalls.mock.callCount(), 0);
});

test('#1318 / #1354 P3-c unified AssistantPanel Guided Study: skip shortcut, "继续，下一步", 2-wrong nudge, and completion skipped summary', async (t) => {
  resetStore('zh');
  _resetAssistantSessionMemory();
  const { service, run, getModelCalls, setVerdict } = await setupTeachingService(t);
  const host = makeHostFromService(service);

  useTuiStore.setState({
    page: 'review',
    assistantOpen: true,
    assistantFocused: true,
    assistantTab: 'guided',
    assistantStage: 'question',
    assistantFullscreen: false,
    assistantCardContext: {
      runId: run.id,
      deckId: 'd-1318',
      cardId: 'c-1318',
      cardIndex: 0,
      queueVersion: run.queueVersion ?? 0,
      prompt: '实对称矩阵为什么一定能正交对角化？',
      kind: 'flashcard',
    },
  });

  const h = createInkHarness(
    React.createElement(
      Box,
      { width: 104, height: 34 },
      React.createElement(AssistantPanel, {
        host,
        width: 100,
        height: 34,
        isActive: true,
        onClose: () => {},
      }),
    ),
  );
  t.after(() => h.cleanup());

  // Wait for Step 1/3 to load (1 model call for plan) and let Ink attach TextInput useInput effect
  await h.waitFor((s) => s.includes('第 1/3 步') && s.includes('检验提问'), 4000, 'step 1 loaded');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(getModelCalls(), 1);

  // 1) Press Esc (blur input) then 'S' to skip Step 1 -> 0 extra model calls, shows Step 1 key point & advances to Step 2/3
  h.write('\x1b');
  await new Promise((r) => setTimeout(r, 40));
  h.write('S');
  const afterSkipKey = await h.waitFor(
    (s) => s.includes('第 2/3 步') && s.includes('第1步要点'),
    4000,
    'step 2 after skip key',
  );
  assert.equal(getModelCalls(), 1, 'pressing skip key in unified Guided Study must make 0 extra model calls');
  assert.ok(afterSkipKey.includes('第1步要点'), 'screen should reveal step 1 lesson');

  // 2) Focus input and submit 2 wrong answers on Step 2 -> shows 2-wrong nudge
  h.write('i');
  await new Promise((r) => setTimeout(r, 40));
  setVerdict({ passed: false, feedback: '再核对单位化步骤。' });
  h.write('随便答1');
  await new Promise((r) => setTimeout(r, 30));
  h.write('\r');
  await h.waitFor((s) => s.includes('再核对单位化步骤'), 4000, 'wrong try 1');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(getModelCalls(), 2);

  h.write('随便答2');
  await new Promise((r) => setTimeout(r, 30));
  h.write('\r');
  const afterTwoWrong = await h.waitFor((s) => s.includes('已经试过两次'), 4000, 'nudge after 2 wrong tries');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(getModelCalls(), 3);
  assert.ok(afterTwoWrong.includes('可以直接问我'));

  const helpReply = '把每根特征向量除以它的长度，得到单位向量，然后按列排进矩阵 Q。';
  setVerdict((system, input) => {
    assert.match(system, /do what they ask/);
    assert.equal(input.learnerAnswer, '你讲给我听吧，我不太会');
    assert.deepEqual(input.conversation.slice(-2), [
      { role: 'user', content: '随便答2', answerToCurrentCheck: true },
      { role: 'assistant', content: '再核对单位化步骤。' },
    ]);
    return { passed: null, feedback: helpReply };
  });
  h.write('你讲给我听吧，我不太会');
  await h.waitFor((s) => s.includes('你讲给我听吧'), 4000, 'help request typed');
  h.write('\r');
  const helpFrame = await h.waitFor((s) => s.includes(helpReply), 4000, 'direct explanation');
  assert.ok(helpFrame.includes('第 2/3 步'));
  assert.doesNotMatch(helpFrame.slice(helpFrame.indexOf('你讲给我听吧')), /继续第 2\/3 步|已经试过两次/);
  const helped = await service.call('review.get', { runId: run.id });
  assert.equal(helped.teaching.wrongTries, 2);
  assert.equal(helped.teaching.masteredCount, 0);

  // 3) An acknowledgment stays conversational. An explicit next-step command advances without a model call.
  const acknowledgement = '收到。你可以用自己的话回答，或输入「下一步」。';
  setVerdict({ passed: null, feedback: acknowledgement });
  h.write('懂了');
  await h.waitFor((s) => s.includes('懂了'), 4000, 'acknowledgment typed');
  h.write('\r');
  const afterAcknowledgment = await h.waitFor((s) => s.includes(acknowledgement), 4000, 'acknowledgment reply');
  assert.ok(afterAcknowledgment.includes('第 2/3 步'));
  assert.equal(getModelCalls(), 5);

  h.write('继续，下一步');
  await new Promise((r) => setTimeout(r, 30));
  h.write('\r');
  await h.waitFor((s) => s.includes('第 3/3 步'), 4000, 'step 3 after phrase skip');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(getModelCalls(), 5, 'typing 继续，下一步 must make 0 extra model calls');
  const advanced = await service.call('review.get', { runId: run.id });
  assert.equal(advanced.teaching.masteredCount, 0);
  assert.deepEqual(advanced.teaching.skippedSteps.map((step) => step.index), [0, 1]);

  // 4) Press Esc then 'X' (early finish remaining) -> completes with 0 extra model calls, lists skipped steps
  h.write('\x1b');
  await new Promise((r) => setTimeout(r, 40));
  h.write('X');
  const completeFrame = await h.waitFor(
    (s) => s.includes('已跳过步骤') && s.includes('第 1 步') && s.includes('第 3 步'),
    4000,
    'complete frame with skipped steps summary',
  );
  assert.equal(getModelCalls(), 5, 'early finish must make 0 extra model calls');
  assert.ok(!completeFrame.includes('✓ 已掌握'), 'all-skipped completion must not claim mastered');
});

test('#1318 x #1322/#1355 rebase merge conflict guard: skip-before-model + nonRetryableError + TeachingPanel + domain-contracts coexist', async (t) => {
  const { fileURLToPath } = await import('node:url');
  const { dirname, resolve } = await import('node:path');
  const { createRequire } = await import('node:module');
  const { build } = await import('esbuild');
  const { Writable } = await import('node:stream');
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const rootReq = createRequire(resolve(repoRoot, 'package.json'));
  const RootReact = rootReq('react');
  const { renderToPipeableStream, renderToStaticMarkup } = rootReq('react-dom/server');

  // 1) lib/teaching.js runtime: skip phrase succeeds with complete=null (0 calls),
  //    while non-skip answer with complete=null throws main's nonRetryableError('teaching-no-model').
  const { service, run, getModelCalls } = await setupTeachingService(t);
  const started = await service.call('teach.start', { runId: run.id, index: 0, mode: 'understanding' });
  assert.equal(getModelCalls(), 1);

  const { answerTeaching } = await import('../../../lib/teaching.js');
  const noModelErr = await answerTeaching(service.store, null, {
    id: started.id,
    stepIndex: 0,
    answer: 'normal non-skip answer',
  }).then(
    () => null,
    (err) => err,
  );
  assert.ok(noModelErr, 'non-skip answerTeaching without model must throw');
  assert.equal(noModelErr.code, 'teaching-no-model', 'must preserve main nonRetryableError code teaching-no-model');
  assert.equal(noModelErr.retryable, false, 'must preserve nonRetryableError retryable=false');

  const skippedWithoutModel = await answerTeaching(service.store, null, {
    id: started.id,
    stepIndex: 0,
    answer: '跳过',
  });
  assert.equal(skippedWithoutModel.skipped, true, 'skip phrase must bypass model requirement with 0 calls');
  assert.equal(skippedWithoutModel.index, 1, 'skip phrase must advance to step 1');
  assert.equal(getModelCalls(), 1, 'skip phrase without model must make 0 extra model calls');

  // 2) lib/runtime/domain-contracts.js & lib/contexts/study/operations.js: teach.skip & socratic.* coexist at runtime.
  const { writesFor } = await import('../../../lib/runtime/domain-contracts.js');
  assert.deepEqual(writesFor('study', 'teach.skip'), ['teaching'], 'domain-contracts must keep teach.skip write scope');
  assert.deepEqual(writesFor('study', 'socratic.get'), ['runs'], 'domain-contracts must keep socratic.get write scope');
  assert.deepEqual(writesFor('study', 'socratic.step'), ['decks', 'runs'], 'domain-contracts must keep socratic.step write scope');

  const socraticState = await service.call('socratic.get', { runId: run.id, cardId: 'c-1318' });
  assert.equal(typeof socraticState, 'object', 'socratic.get must be wired and callable on StudyService');
  const skippedViaService = await service.call('teach.skip', { id: started.id, stepIndex: 1 });
  assert.equal(skippedViaService.index, 2, 'teach.skip must be wired and advance step on StudyService');
  const socraticStepOutcome = await service
    .call('socratic.step', { runId: run.id, cardId: 'c-1318', answer: '它可正交对角化' })
    .then(
      (value) => ({ ok: true, value }),
      (err) => ({ ok: false, message: err instanceof Error ? err.message : String(err) }),
    );
  assert.ok(
    socraticStepOutcome.ok || !/unknown action|未注册|不支持的操作/i.test(socraticStepOutcome.message),
    `socratic.step must be registered in study operations (got: ${JSON.stringify(socraticStepOutcome)})`,
  );

  // 3) ui/review/TeachingPanel.jsx runtime render: preserves LazySimilarTry + TeachingStatus + busyLabel AND #1318 skip UI.
  const built = await build({
    stdin: {
      contents: `
        export { setUiLanguage } from './ui/i18n.js';
        export { StudyServicesContext } from './ui/study-context.jsx';
        export { default as TeachingPanel } from './ui/review/TeachingPanel.jsx';
      `,
      resolveDir: repoRoot,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    external: ['react', 'react-dom', '@codemirror/*', '@lezer/*', '@base-ui/*', 'markdown-it', 'markdown-it-texmath', 'dompurify', 'katex', 'katex/*'],
    loader: { '.css': 'text' },
    logLevel: 'silent',
  });
  const panelMod = { exports: {} };
  new Function('require', 'module', 'exports', built.outputFiles[0].text)(rootReq, panelMod, panelMod.exports);
  const { setUiLanguage, StudyServicesContext, TeachingPanel } = panelMod.exports;

  const renderPanel = (session) => {
    const el = RootReact.createElement(
      StudyServicesContext.Provider,
      {
        value: {
          call: async () => ({}),
          act: async () => undefined,
          busy: false,
          notify: () => {},
          askInChat: () => {},
          host: {},
          openSettings: () => {},
          navigate: () => {},
          openModal: () => {},
        },
      },
      RootReact.createElement(TeachingPanel, {
        session,
        data: { sources: [], decks: [] },
        model: { ready: true },
        onModelSettings: () => {},
      }),
    );
    return { el, html: renderToStaticMarkup(el) };
  };

  const renderPipeable = (el) =>
    new Promise((resolveHtml, rejectHtml) => {
      let out = '';
      const writable = new Writable({
        write(chunk, _enc, cb) {
          out += chunk.toString('utf8');
          cb();
        },
      });
      const { pipe } = renderToPipeableStream(el, {
        onAllReady() {
          pipe(writable);
        },
        onError(err) {
          rejectHtml(err);
        },
      });
      writable.on('finish', () => resolveHtml(out));
      writable.on('error', rejectHtml);
    });

  const noopActions = {
    teachingAct: () => {},
    setTeachAnswer: () => {},
    cancelTeaching: () => {},
    retryTeaching: () => {},
  };

  setUiLanguage('zh');
  try {
    // Active step with wrongTries=2: renders skip & skip-all buttons + wrong nudge.
    const activeHtml = renderPanel({
      run: { id: run.id, mode: 'flashcard', feedback: { passed: false, grade: 1 } },
      entry: {
        teaching: {
          id: started.id,
          mode: 'understanding',
          index: 1,
          total: 3,
          complete: false,
          lesson: '第2步要点',
          check: '如何构造正交矩阵 Q？',
          skippedSteps: [],
          wrongTries: 2,
        },
        teachAnswer: '单位化正交基',
      },
      teachingBusy: false,
      teachingAction: '',
      teachingError: '',
      actions: noopActions,
    }).html;
    assert.match(activeHtml, /teaching-panel__skip"/, 'TeachingPanel must render #1318 skip button');
    assert.match(activeHtml, /teaching-panel__skip-all/, 'TeachingPanel must render #1318 skip-all button');
    assert.match(activeHtml, /跳过这一步/);
    assert.match(activeHtml, /剩下的直接讲给我听/);
    assert.match(activeHtml, /teaching-wrong-nudge/);

    // Sending a message shows both the reply label and the shared status.
    const busyHtml = renderPanel({
      run: { id: run.id, mode: 'flashcard', feedback: { passed: false, grade: 1 } },
      entry: {
        teaching: {
          id: started.id,
          mode: 'understanding',
          index: 1,
          total: 3,
          complete: false,
          lesson: '第2步要点',
          check: '如何构造正交矩阵 Q？',
          skippedSteps: [],
          wrongTries: 0,
        },
        teachAnswer: '单位化正交基',
      },
      teachingBusy: true,
      teachingAction: 'teach.answer',
      teachingError: '',
      actions: noopActions,
    }).html;
    assert.match(busyHtml, /正在回复…/, 'TeachingPanel shows that the tutor is replying');
    assert.match(busyHtml, /class="teaching-status"/, 'TeachingPanel must render TeachingStatus while busy');

    // Error state: TeachingStatus renders error note with retry action.
    const errHtml = renderPanel({
      run: { id: run.id, mode: 'flashcard', feedback: { passed: false, grade: 1 } },
      entry: {
        teaching: {
          id: started.id,
          mode: 'understanding',
          index: 1,
          total: 3,
          complete: false,
          lesson: '第2步要点',
          check: '如何构造正交矩阵 Q？',
          skippedSteps: [],
          wrongTries: 0,
        },
        teachAnswer: '单位化正交基',
      },
      teachingBusy: false,
      teachingAction: '',
      teachingError: '请求超时',
      actions: noopActions,
    }).html;
    assert.match(errHtml, /teaching-status-note/, 'TeachingPanel must render TeachingStatus error note');
    assert.match(errHtml, /请求超时/);

    // Completed teaching with skippedSteps & wrong feedback: renders #1318 skipped summary AND resolves LazySimilarTry.
    const { el: completeEl } = renderPanel({
      run: {
        id: run.id,
        mode: 'flashcard',
        card: { id: 'c-1318', prompt: '为什么实对称矩阵可以正交对角化？' },
        feedback: { passed: false, grade: 1 },
      },
      entry: {
        teaching: {
          id: started.id,
          mode: 'understanding',
          index: 3,
          total: 3,
          complete: true,
          transfer: '遇到实对称矩阵先想谱定理。',
          skippedSteps: [{ index: 0, lesson: '第1步要点', answer: '彼此正交' }],
        },
        teachAnswer: '',
      },
      teachingBusy: false,
      teachingAction: '',
      teachingError: '',
      actions: noopActions,
    });
    const completeHtml = await renderPipeable(completeEl);
    assert.match(completeHtml, /teaching-skipped-summary/, 'TeachingPanel must render #1318 skipped summary on completion');
    assert.match(completeHtml, /第 1 步/);
    assert.match(completeHtml, /第1步要点/);
    assert.match(completeHtml, /彼此正交/);
    assert.match(completeHtml, /similar-try|同类题|再练一道相似题/, 'TeachingPanel must mount LazySimilarTry on completion after a wrong answer');
  } finally {
    setUiLanguage('zh');
  }
});

test('#1354 P3-c: reopening a card whose saved guided study is in calculation mode resumes it without starting a new understanding plan', async (t) => {
  resetStore('zh');
  _resetAssistantSessionMemory();
  const { service, run, getModelCalls } = await setupTeachingService(t);
  // A calculation session needs a cited source; reuse a real session view and mark it as a saved calculation one.
  const real = await service.call('teach.start', { runId: run.id, cardId: 'c-1318', language: 'zh' });
  const saved = { ...real, id: 'saved-calculation', mode: 'calculation' };
  const callsBefore = getModelCalls();

  const base = makeHostFromService(service);
  const calls = [];
  const host = {
    ...base,
    call: async (name, args) => {
      calls.push({ name, mode: args?.mode });
      if (name === 'teach.get' && args?.id === saved.id) return { ok: true, value: saved };
      return base.call(name, args);
    },
  };

  useTuiStore.setState({
    page: 'review',
    assistantOpen: true,
    assistantFocused: true,
    assistantTab: 'guided',
    assistantStage: 'question',
    assistantFullscreen: false,
    assistantCardContext: {
      runId: run.id,
      deckId: 'd-1318',
      cardId: 'c-1318',
      cardIndex: 0,
      queueVersion: run.queueVersion ?? 0,
      prompt: '实对称矩阵为什么一定能正交对角化？',
      kind: 'flashcard',
      teachingId: saved.id,
      teachingMode: 'calculation',
    },
  });

  const h = createInkHarness(
    React.createElement(
      Box,
      { width: 104, height: 34 },
      React.createElement(AssistantPanel, { host, width: 100, height: 34, isActive: true, onClose: () => {} }),
    ),
  );
  t.after(() => h.cleanup());

  await h.waitFor((s) => s.includes('第 1/3 步') && s.includes('计算推导'), 4000, 'saved calculation session shown');
  await new Promise((r) => setTimeout(r, 80));
  const starts = calls.filter((c) => c.name === 'teach.start');
  assert.deepEqual(starts, [], `resuming must not call teach.start; calls: ${JSON.stringify(calls)}`);
  assert.equal(getModelCalls(), callsBefore, 'resuming a saved session must make no model call');
});
