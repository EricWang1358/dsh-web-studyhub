// Behavioral EN/ZH i18n verification for AssistantPanel (Issue #2289).
// Mounts real AssistantPanel via Ink harness in both language: 'en' and language: 'zh'
// to verify zero hardcoded Chinese leaks, spacing, ASCII punctuation, and parity.
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [{ AssistantPanel, _resetAssistantSessionMemory }, { useKeyDispatcherBridge }, { useTuiStore, DEFAULT_PREFERENCES }] =
  await Promise.all([
    import('../src/shell/AssistantPanel.tsx'),
    import('../src/input/hooks.ts'),
    import('../src/state/store.ts'),
  ]);

const HAN_RE = /[\u3400-\u9fff]/;

function createInkHarness(element, { cols = 104, rows = 30 } = {}) {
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

  const frames = [];
  const waiters = new Set();
  const notify = () => {
    const latest = frames.at(-1) ?? '';
    for (const w of [...waiters]) {
      if (w.predicate(latest)) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(latest);
      }
    }
  };
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim().length > 0) {
      frames.push(plain);
      notify();
    }
  });

  const inst = render(element, {
    stdout,
    stdin,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  });

  return {
    latest: () => frames.at(-1) ?? '',
    write: (s) => stdin.write(s),
    waitFor: (predicate, timeoutMs = 3000) => {
      const cur = frames.at(-1) ?? '';
      if (predicate(cur)) return Promise.resolve(cur);
      return new Promise((resolve, reject) => {
        const entry = {
          predicate,
          resolve,
          timer: setTimeout(() => {
            waiters.delete(entry);
            reject(new Error(`Timed out waiting for frame. Last frame:\n${frames.at(-1) ?? '<empty>'}`));
          }, timeoutMs),
        };
        waiters.add(entry);
      });
    },
    cleanup: () => {
      inst.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

function resetStore(language, overrides = {}) {
  _resetAssistantSessionMemory();
  useTuiStore.setState({
    page: 'review',
    navContext: {},
    history: [],
    inputCaptured: false,
    commandPaletteOpen: false,
    helpOpen: false,
    coursePickerOpen: false,
    voicePackOpen: false,
    inboxOpen: false,
    notificationHistoryOpen: false,
    quitConfirmOpen: false,
    showLaunchpad: false,
    practiceStack: [],
    pendingPracticeRestore: null,
    assistantOpen: true,
    assistantFocused: true,
    assistantTab: 'assistant',
    assistantStage: 'question',
    assistantFullscreen: false,
    assistantCardContext: null,
    snapshot: {
      focus: { course: language === 'en' ? 'Operating Systems' : '操作系统' },
      courses: [{ id: 'c1', name: language === 'en' ? 'Operating Systems' : '操作系统' }],
      decks: [{ id: 'd1', title: language === 'en' ? 'Virtual Memory' : '虚拟内存', cardCount: 12, dueCount: 4 }],
      sources: [{ id: 's1', title: language === 'en' ? 'Chapter 1' : '第1章' }],
      jobs: [],
    },
    binding: { root: '/tmp' },
    desktopConfig: null,
    loading: false,
    refreshing: false,
    lastError: null,
    activeRunId: null,
    toasts: [],
    footerHints: [],
    preferences: {
      ...DEFAULT_PREFERENCES,
      language,
      asciiMode: false,
      assistantCommandStats: undefined,
    },
    ...overrides,
  });
}

function mountPanel({ host, width = 104, height = 30, slowNoticeMs = 2000, copyStdout } = {}) {
  function PanelHost() {
    useKeyDispatcherBridge();
    return React.createElement(
      Box,
      { width, height },
      React.createElement(AssistantPanel, {
        host,
        isActive: true,
        width,
        height,
        docked: true,
        slowNoticeMs,
        ...(copyStdout ? { copyStdout } : {}),
        onClose: () => {},
      }),
    );
  }
  return createInkHarness(React.createElement(PanelHost), { cols: width, rows: height });
}

async function submitCommand(h, text, lang = 'en') {
  const sendMarker = lang === 'en' ? 'Enter sends' : 'Enter发送';
  await new Promise((r) => setTimeout(r, 30));
  h.write('i');
  await h.waitFor((s) => s.includes(sendMarker));
  await new Promise((r) => setTimeout(r, 30));
  h.write(text);
  await h.waitFor((s) => s.includes(text.slice(-6)));
  await new Promise((r) => setTimeout(r, 40));
  h.write('\r');
}

describe('AssistantPanel EN/ZH i18n behavioral parity (#2289)', () => {
  test('EN: context ribbon, input hints, enter_guided, pick_error_reason (no card), and zero Han characters', async (t) => {
    resetStore('en', {
      page: 'review',
      assistantCardContext: {
        cardId: 'card-en-1',
        cardIndex: 2,
        total: 8,
        isWrong: true,
        prompt: 'Why does TLB improve hit rate?',
      },
    });
    const host = { call: async () => ({ ok: true, value: {} }), getLibraryRoot: () => '/tmp', streamComplete: async () => 'ok' };
    const h = mountPanel({ host });
    t.after(h.cleanup);

    const initFrame = await h.waitFor((s) => s.includes('Context: Review') && s.includes('[c/C/y]Copy'));
    assert.ok(initFrame.includes('#3/8 (wrong)'), `Expected English card position in context ribbon:\n${initFrame}`);
    assert.doesNotMatch(initFrame, HAN_RE, `EN initial screen must contain zero Han chars:\n${initFrame}`);
    assert.doesNotMatch(initFrame, /[：（）]/, `EN initial screen must not contain full-width Chinese punctuation:\n${initFrame}`);

    await submitCommand(h, 'enter guided', 'en');
    const guidedFrame = await h.waitFor((s) => s.includes('Switched: Guided Study') && s.includes('Switched to Guided Study.'));
    assert.doesNotMatch(guidedFrame, HAN_RE, `EN enter_guided must contain zero Han chars:\n${guidedFrame}`);

    // Switch back to assistant tab and clear card context -> pick_error_reason shows English "No question open"
    await new Promise((r) => setTimeout(r, 30));
    h.write('\t');
    await h.waitFor((s) => s.includes('● Assistant'));
    useTuiStore.setState({ assistantCardContext: null });
    await submitCommand(h, 'mark mistake', 'en');
    const noCardFrame = await h.waitFor((s) => s.includes('No question open') && s.includes('Open a question in Review first.'));
    assert.doesNotMatch(noCardFrame, HAN_RE, `EN pick_error_reason no-card must contain zero Han chars:\n${noCardFrame}`);
  });

  test('EN: write_confirm summary, ConfirmDialog cancel, and error-reason picker cancel show English copy with zero Han chars', async (t) => {
    resetStore('en', {
      page: 'wrongbook',
      assistantCardContext: {
        runId: 'run-en-2',
        deckId: 'd1',
        cardId: 'card-en-2',
        prompt: 'Deadlock prevention strategies',
      },
    });
    const host = { call: async () => ({ ok: true, value: {} }), getLibraryRoot: () => '/tmp' };
    const h = mountPanel({ host });
    t.after(h.cleanup);

    await h.waitFor((s) => s.includes('Context: Mistakes'));
    await submitCommand(h, 'export mistakes', 'en');
    const confirmFrame = await h.waitFor((s) => s.includes('Confirm Export Wrong-Book'));
    assert.doesNotMatch(confirmFrame, HAN_RE, `EN write_confirm dialog must contain zero Han chars:\n${confirmFrame}`);

    h.write('n');
    const cancelWriteFrame = await h.waitFor(
      (s) => s.includes('Will run:') && s.includes('Cancelled') && s.includes('Cancelled; unchanged.'),
    );
    assert.doesNotMatch(cancelWriteFrame, HAN_RE, `EN write_confirm cancel must contain zero Han chars:\n${cancelWriteFrame}`);

    await submitCommand(h, 'mark mistake', 'en');
    const pickFrame = await h.waitFor((s) => s.includes('Pick a reason'));
    assert.doesNotMatch(pickFrame, HAN_RE, `EN error-reason modal must contain zero Han chars:\n${pickFrame}`);

    h.write('\x1b');
    const cancelPickFrame = await h.waitFor((s) => !s.includes('Pick a reason') && s.includes('Cancelled; unchanged.'));
    assert.doesNotMatch(cancelPickFrame, HAN_RE, `EN reason picker cancel must contain zero Han chars:\n${cancelPickFrame}`);
  });

  test('EN: model-unavailable fallback spacing + [A] open settings, streaming busy indicator, and AI error [P] hint', async (t) => {
    // Part A: no model configured -> fallback spacing & [A] altCommand ('open settings')
    resetStore('en', {
      page: 'review',
      assistantCardContext: { cardId: 'card-en-3', prompt: 'Explain Belady anomaly' },
    });
    const offlineHost = { call: async () => ({ ok: true, value: {} }), getLibraryRoot: () => '/tmp' };
    const hOffline = mountPanel({ host: offlineHost });
    t.after(hOffline.cleanup);

    await hOffline.waitFor((s) => s.includes('Model offline:'));
    await submitCommand(hOffline, 'why does Belady anomaly happen?', 'en');
    const unavailableFrame = await hOffline.waitFor(
      (s) =>
        s.includes('Model unavailable') &&
        s.includes('No AI model configured. Alternative: Settings (, -> 1) or [P] copy prompt'),
    );
    assert.doesNotMatch(unavailableFrame, HAN_RE, `EN model-unavailable must contain zero Han chars:\n${unavailableFrame}`);

    hOffline.write('A');
    const settingsFrame = await hOffline.waitFor(
      (s) => useTuiStore.getState().page === 'settings' && s.includes('open settings'),
    );
    assert.doesNotMatch(settingsFrame, HAN_RE, `EN [A] fallback command must contain zero Han chars:\n${settingsFrame}`);
    hOffline.cleanup();

    // Part B: streaming busy indicator (>2s slow notice), AI error outcome, and plain-explain busy label
    resetStore('en', {
      page: 'review',
      assistantCardContext: { cardId: 'card-en-4', prompt: 'What is thrashing?' },
    });
    const firstAnswer = Promise.withResolvers();
    const plainAnswer = Promise.withResolvers();
    let callCount = 0;
    const streamHost = {
      call: async () => ({ ok: true, value: {} }),
      getLibraryRoot: () => '/tmp',
      streamComplete: async () => {
        callCount += 1;
        if (callCount === 1) return firstAnswer.promise;
        if (callCount === 2) {
          throw new Error('Upstream gateway 502');
        }
        return plainAnswer.promise;
      },
    };
    const hStream = mountPanel({ host: streamHost, slowNoticeMs: 25 });
    t.after(hStream.cleanup);

    try {
      await hStream.waitFor((s) => s.includes('AI Assistant'));
      await submitCommand(hStream, 'what is thrashing?', 'en');
      const busyFrame = await hStream.waitFor(
        (s) => s.includes('Running: Generating reply') && s.includes('(taking >2s, Esc to abort)'),
      );
      assert.doesNotMatch(busyFrame, HAN_RE, `EN streaming busy indicator must contain zero Han chars:\n${busyFrame}`);
    } finally {
      firstAnswer.resolve('Thrashing occurs when paging takes more time than execution.');
    }
    await hStream.waitFor((s) => s.includes('Thrashing occurs when paging takes more time than execution.'));

    await submitCommand(hStream, 'why does it happen?', 'en');
    const errFrame = await hStream.waitFor(
      (s) => s.includes('Failed') && s.includes('(press [P] to copy prompt)'),
    );
    assert.doesNotMatch(errFrame, HAN_RE, `EN AI error fallback must contain zero Han chars:\n${errFrame}`);
    assert.doesNotMatch(errFrame, /[：（）]/, `EN AI error fallback must use ASCII punctuation:\n${errFrame}`);

    try {
      await submitCommand(hStream, 'plain explain', 'en');
      const plainBusyFrame = await hStream.waitFor((s) => s.includes('Running: Generating plain explanation'));
      assert.doesNotMatch(plainBusyFrame, HAN_RE, `EN plain-explain busy label must contain zero Han chars:\n${plainBusyFrame}`);
    } finally {
      plainAnswer.resolve('Plain thrashing explanation.');
    }
    await hStream.waitFor((s) => s.includes('Save Plain Explanation'));
    hStream.write('n');
    await hStream.waitFor((s) => s.includes('Cancelled; unchanged.'));
  });

  test('EN: Guided Study teach.* & retell failure use ASCII parentheses and English fallback', async (t) => {
    resetStore('en', {
      page: 'review',
      assistantTab: 'guided',
      assistantStage: 'question',
      assistantCardContext: {
        runId: 'run-guided-en',
        deckId: 'd1',
        cardId: 'card-guided-en',
        prompt: 'Paging vs Segmentation',
        revealed: true,
        answered: true,
      },
    });
    const host = {
      call: async (action) => {
        if (action === 'teach.start' || action === 'teach.retell') {
          return { ok: false, error: { code: 'MODEL_UNAVAILABLE', message: 'No model configured' } };
        }
        return { ok: true, value: {} };
      },
      getLibraryRoot: () => '/tmp',
      streamComplete: async () => 'ok',
    };
    const h = mountPanel({ host });
    t.after(h.cleanup);

    const teachErrFrame = await h.waitFor(
      (s) =>
        s.includes('Model unavailable') &&
        s.replace(/[│\s]+/g, ' ').includes('(Configure a model in Settings, then press [A] to retry; or [P] to copy prompt)'),
    );
    assert.doesNotMatch(teachErrFrame, HAN_RE, `EN teach.start failure must contain zero Han chars:\n${teachErrFrame}`);
    assert.doesNotMatch(teachErrFrame, /[：（）]/, `EN teach.start failure must not use full-width punctuation:\n${teachErrFrame}`);

    useTuiStore.getState().setAssistantStage('retell');
    await h.waitFor((s) => s.includes('Retell'));
    await submitCommand(h, 'Paging uses fixed-size frames.', 'en');
    const retellErrFrame = await h.waitFor(
      (s) => s.includes('Alternative: [S] skip or [P] copy prompt'),
    );
    assert.doesNotMatch(retellErrFrame, HAN_RE, `EN retell failure must contain zero Han chars:\n${retellErrFrame}`);

    h.write('A');
    const statsFrame = await h.waitFor((s) => s.includes('show stats') && s.includes('Read-only stats'));
    assert.doesNotMatch(statsFrame, HAN_RE, `EN retell [A] show stats must contain zero Han chars:\n${statsFrame}`);
  });

  test('ZH parity: context ribbon, actionSummary, busy indicator, model fallback, and error suffix remain localized Chinese', async (t) => {
    resetStore('zh', {
      page: 'review',
      assistantCardContext: {
        runId: 'run-zh-1',
        deckId: 'd1',
        cardId: 'card-zh-1',
        cardIndex: 2,
        total: 8,
        isWrong: true,
        prompt: '为什么 TLB 命中率高？',
      },
    });
    const offlineHost = { call: async () => ({ ok: true, value: {} }), getLibraryRoot: () => '/tmp' };
    const hOffline = mountPanel({ host: offlineHost });
    t.after(hOffline.cleanup);

    const initFrame = await hOffline.waitFor(
      (s) => s.includes('当前：刷题复习') && s.includes('第 3/8 题(答错)') && s.includes('[c/C/y]复制'),
    );
    assert.ok(initFrame.includes('当前：刷题复习'));

    await submitCommand(hOffline, '进入带学模式', 'zh');
    await hOffline.waitFor((s) => s.includes('● 带学') && s.includes('已切换：带学模式') && s.includes('已进入带学工作台'));

    hOffline.write('\t');
    await hOffline.waitFor((s) => s.includes('● 助手'));
    await submitCommand(hOffline, '导出错题', 'zh');
    await hOffline.waitFor((s) => s.includes('确认导出错题本'));
    hOffline.write('n');
    await hOffline.waitFor((s) => s.includes('将执行：') && s.includes('已取消') && s.includes('已取消，数据未改动。'));

    await submitCommand(hOffline, '解释一下 Belady 异常', 'zh');
    await hOffline.waitFor(
      (s) =>
        s.includes('模型暂不可用') &&
        s.includes('当前未配置可用模型。改为：按 , → 1 配模型，或按 [P] 复制提示词'),
    );
    hOffline.cleanup();

    resetStore('zh', {
      page: 'review',
      assistantCardContext: { cardId: 'card-zh-2', prompt: '什么是抖动？' },
    });
    const firstAnswer = Promise.withResolvers();
    let step = 0;
    const streamHost = {
      call: async () => ({ ok: true, value: {} }),
      getLibraryRoot: () => '/tmp',
      streamComplete: async () => {
        step += 1;
        if (step === 1) return firstAnswer.promise;
        throw new Error('上游网关异常 502');
      },
    };
    const hStream = mountPanel({ host: streamHost, slowNoticeMs: 25 });
    t.after(hStream.cleanup);

    try {
      await hStream.waitFor((s) => s.includes('AI 助手'));
      await submitCommand(hStream, '什么是抖动？', 'zh');
      await hStream.waitFor((s) => s.includes('正在执行：生成回答') && s.includes('耗时较长'));
    } finally {
      firstAnswer.resolve('抖动是频繁换页导致 CPU 利用率下降。');
    }
    await hStream.waitFor((s) => s.includes('抖动是频繁换页'));

    await submitCommand(hStream, '为什么会抖动？', 'zh');
    await hStream.waitFor((s) => s.includes('执行失败') && s.includes('（按 [P] 可复制提示词兜底）'));
  });

  test('EN: input header tiers stay untruncated at width 44 and 55, and non-TTY unbound [P] emits English copy-failure toast', async (t) => {
    const host = { call: async () => ({ ok: true, value: {} }), getLibraryRoot: () => '' };

    // 1) 120x36 SideNav dock width (frameW = 44, innerW = 40): no ellipsis truncation on input header
    resetStore('en', {
      page: 'library',
      binding: null,
      snapshot: { focus: { course: 'Operating Systems' }, courses: [], decks: [], sources: [], jobs: [] },
    });
    const h44 = mountPanel({ host, width: 44, height: 28, copyStdout: { isTTY: false } });
    t.after(h44.cleanup);

    const frame44 = await h44.waitFor((s) => s.includes('[i]Type [Tab]Tab [F]Full'));
    const inputRow44 = frame44.split('\n').find((line) => line.includes('Ask / Command')) ?? '';
    assert.ok(!inputRow44.includes('…'), `width=44 input header must not truncate:\n${inputRow44}`);
    assert.doesNotMatch(frame44, HAN_RE, `width=44 EN frame must contain zero Han chars:\n${frame44}`);

    // Focused input hint at width=44 fits without truncation
    h44.write('i');
    const focused44 = await h44.waitFor((s) => s.includes('Enter sends · Esc done'));
    const focusedRow44 = focused44.split('\n').find((line) => line.includes('Ask / Command')) ?? '';
    assert.ok(!focusedRow44.includes('…'), `width=44 focused input header must not truncate:\n${focusedRow44}`);
    h44.write('\x1b');
    await h44.waitFor((s) => s.includes('[i]Type [Tab]Tab [F]Full'));

    // Non-TTY unbound [P] copy failure produces English warning toast (zero Han chars)
    const toastPromise = new Promise((resolve, reject) => {
      if (useTuiStore.getState().toasts.length > 0) return resolve(useTuiStore.getState().toasts.at(-1));
      const timer = setTimeout(() => {
        unsub();
        reject(new Error('Timed out waiting for copy-failure toast'));
      }, 2000);
      const unsub = useTuiStore.subscribe((state) => {
        if (state.toasts.length > 0) {
          clearTimeout(timer);
          unsub();
          resolve(state.toasts.at(-1));
        }
      });
    });
    h44.write('P');
    const toast = await toastPromise;
    const toastMsg = toast?.text ?? '';
    assert.ok(toastMsg.includes('Clipboard unavailable'), `Expected English copy failure toast, got: ${toastMsg}`);
    assert.doesNotMatch(toastMsg, HAN_RE, `Copy failure toast in EN must contain zero Han chars: ${toastMsg}`);
    h44.cleanup();

    // 2) 120x36 Review focus dock width (frameW = 55, innerW = 51): keeps [c/C/y]Copy & [F]Full untruncated
    resetStore('en', { page: 'review' });
    const h55 = mountPanel({ host, width: 55, height: 28 });
    t.after(h55.cleanup);

    const frame55 = await h55.waitFor((s) => s.includes('[c/C/y]Copy [F]Full'));
    const inputRow55 = frame55.split('\n').find((line) => line.includes('Ask / Command')) ?? '';
    assert.ok(!inputRow55.includes('…'), `width=55 input header must not truncate:\n${inputRow55}`);
    assert.doesNotMatch(frame55, HAN_RE, `width=55 EN frame must contain zero Han chars:\n${frame55}`);
  });
});
