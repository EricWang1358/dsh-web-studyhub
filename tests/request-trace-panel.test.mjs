import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function withNavigator(nextNavigator, fn) {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: nextNavigator,
    configurable: true,
    writable: true,
  });
  try {
    return await fn();
  } finally {
    if (prevDescriptor) Object.defineProperty(globalThis, 'navigator', prevDescriptor);
    else delete globalThis.navigator;
  }
}

async function withUrlStubs(fn) {
  const prevCreate = URL.createObjectURL;
  const prevRevoke = URL.revokeObjectURL;
  const created = [];
  const revoked = [];
  URL.createObjectURL = (blob) => {
    const url = `blob:test-${created.length + 1}`;
    created.push({ url, blob });
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
  };
  try {
    return await fn({ created, revoked });
  } finally {
    URL.createObjectURL = prevCreate;
    URL.revokeObjectURL = prevRevoke;
  }
}

function makeCall({
  callId = 'c1',
  stage = 'Authoring',
  containsSolution = false,
  redacted = false,
  retained = true,
  deleted = false,
  unavailableReason = null,
  system = 'SYS_TEXT',
  prompt = 'PRM_TEXT',
} = {}) {
  return {
    callId,
    stage,
    purpose: 'generate',
    status: 'ok',
    model: 'gpt-test',
    runner: 'direct',
    tokenUsage: null,
    cacheHitPercent: null,
    wrapperBoundary: { mode: 'direct', payloadFormat: 'system-and-prompt', note: '' },
    reordered: false,
    supplementaryNotes: [],
    containsSolution,
    retained,
    deleted,
    unavailableReason,
    redacted,
    truncated: false,
    systemChars: retained && !redacted ? system.length : 0,
    promptChars: retained && !redacted ? prompt.length : 0,
    recordedAt: '2026-12-06T00:00:00.000Z',
    ...(retained && !redacted ? { system, prompt } : {}),
  };
}

function makeTrace(jobId, calls, extra = {}) {
  return {
    jobId,
    draftId: null,
    deckId: null,
    requirementsVersion: 'v1',
    requirementsDigest: null,
    retention: { persisted: false, maxCalls: 20, maxPromptChars: 12000 },
    messages: [],
    calls,
    ...extra,
  };
}

async function loadTraceUi(onUnmountedStateWrite) {
  return loadInteractiveUi(`
    export { default as RequestTracePanel } from './ui/tasks/RequestTracePanel.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { setUiLanguage } from './ui/i18n.js';
    export { copyTextToClipboard } from './ui/clipboard.js';
    export { copySocraticText } from './ui/review/socratic-copy.js';
  `, { onUnmountedStateWrite });
}

function mountPanel(ui, { core, jobId = 'job-a', selectedCallId = null, callCount = 0, archived = false }) {
  const { React, exports } = ui;
  const { RequestTracePanel, AppContext } = exports;
  const appValue = { core, data: {}, app: { lib: {}, host: {} } };
  const renderWith = (props = {}) => React.createElement(
    AppContext.Provider,
    { value: appValue },
    React.createElement(RequestTracePanel, {
      jobId,
      selectedCallId,
      callCount,
      archived,
      ...props,
    }),
  );
  const mounted = ui.mount(() => renderWith());
  return {
    mounted,
    update: (nextProps) => mounted.rerender(() => renderWith(nextProps)),
  };
}

test('clipboard fallback: missing navigator.clipboard + failed execCommand shows error (never success), and successful execCommand cleans up textarea', async (t) => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const ui = await loadTraceUi();
  ui.exports.setUiLanguage('zh');

  const core = {
    busy: false,
    refresh: () => {},
    call: async (method, args) => {
      if (method === 'job.trace') {
        return makeTrace(args.jobId, [makeCall({ callId: 'c1', system: 'SYS_COPY', prompt: 'PRM_COPY' })]);
      }
      return {};
    },
  };

  // Case 1: navigator.clipboard is undefined AND document.execCommand('copy') returns false
  const domState = { appended: [], removed: [], selected: 0, execCalls: 0, execResult: false, execThrows: false };
  await withBrowserGlobals(async () => {
    await withNavigator({ clipboard: undefined }, async () => {
      const { mounted } = mountPanel(ui, { core, jobId: 'job-copy' });
      await mounted.flush(4);

      const copyBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-copy-trace']);
      assert.ok(copyBtn, 'copy button renders for retained unredacted call');

      await mounted.act(() => click(copyBtn));
      await mounted.flush(4);

      const errorNode = mounted.find((n) => n.props?.role === 'alert');
      const noticeNode = mounted.find((n) => n.props?.role === 'status');
      assert.ok(errorNode, 'failed clipboard write must render an alert/error InlineMessage');
      assert.match(mounted.text(errorNode), /浏览器未允许剪贴板写入/);
      assert.equal(noticeNode, null, 'must never display a success status notice when copy returned false');
      assert.doesNotMatch(mounted.text(), /已复制当前阶段的实际请求文本/);
      assert.equal(domState.execCalls, 1, 'should attempt execCommand("copy") fallback');
      assert.equal(domState.appended.length, 1);
      assert.equal(domState.removed.length, 1, 'fallback textarea must be removed from DOM');

      // Case 2: execCommand('copy') returns true -> textarea created, selected, removed, success notice shown
      domState.execResult = true;
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-copy-trace'])));
      await mounted.flush(4);

      assert.equal(domState.execCalls, 2);
      assert.equal(domState.selected, 2);
      assert.equal(domState.appended.length, 2);
      assert.equal(domState.removed.length, 2);
      assert.equal(domState.appended[1].value, '[SYSTEM]\nSYS_COPY\n\n[PROMPT]\nPRM_COPY');
      assert.equal(mounted.find((n) => n.props?.role === 'alert'), null, 'error clears after successful copy');
      assert.match(mounted.text(mounted.find((n) => n.props?.role === 'status')), /已复制当前阶段的实际请求文本/);

      // Case 3: execCommand('copy') throws -> textarea is STILL removed in finally, error shown (never success)
      domState.execThrows = true;
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-copy-trace'])));
      await mounted.flush(4);

      assert.equal(domState.appended.length, 3);
      assert.equal(domState.removed.length, 3, 'textarea must be removed in finally even if execCommand throws');
      assert.ok(mounted.find((n) => n.props?.role === 'alert'), 'throwing execCommand shows error alert');
      assert.doesNotMatch(mounted.text(), /已复制当前阶段的实际请求文本/);

      // Case 4: shared helper & copySocraticText fall back when navigator.clipboard.writeText rejects,
      // and return true directly when navigator.clipboard.writeText resolves
      domState.execThrows = false;
      domState.execResult = true;
      await withNavigator({
        clipboard: { writeText: async () => { throw new DOMException('NotAllowedError'); } },
      }, async () => {
        const ok = await ui.exports.copySocraticText('socratic fallback text');
        assert.equal(ok, true, 'copySocraticText falls back to execCommand when writeText rejects');
        assert.equal(domState.appended.at(-1).value, 'socratic fallback text');
        assert.equal(domState.removed.length, domState.appended.length);
      });

      const written = [];
      const prevAppends = domState.appended.length;
      await withNavigator({
        clipboard: { writeText: async (txt) => { written.push(txt); } },
      }, async () => {
        const ok = await ui.exports.copyTextToClipboard('secure context text');
        assert.equal(ok, true);
        assert.deepEqual(written, ['secure context text']);
        assert.equal(domState.appended.length, prevAppends, 'fast path does not create fallback textarea');
      });

      mounted.unmount();
    });
  }, {
    document: {
      body: {
        contains: () => false,
        addEventListener: () => {},
        removeEventListener: () => {},
        appendChild: (el) => { domState.appended.push(el); return el; },
        removeChild: (el) => { domState.removed.push(el); return el; },
      },
      createElement: (tag) => ({
        tagName: String(tag).toUpperCase(),
        value: '',
        style: {},
        setAttribute: () => {},
        select: () => { domState.selected += 1; },
        setSelectionRange: () => {},
        remove: () => { domState.removed.push('remove'); },
      }),
      execCommand: (cmd) => {
        if (cmd === 'copy') domState.execCalls += 1;
        if (domState.execThrows) throw new Error('execCommand boom');
        return domState.execResult;
      },
    },
  });

  assert.equal(rejections.length, 0, 'zero unhandled promise rejections');
});

test('error handling: rejected reveal, export, and delete RPCs surface friendly InlineMessage errors without unhandled rejections', async (t) => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const ui = await loadTraceUi();
  ui.exports.setUiLanguage('zh');

  const core = {
    busy: false,
    refresh: () => {},
    call: async (method, args) => {
      if (method === 'job.trace' && !args.revealSolutions) {
        return makeTrace(args.jobId, [
          makeCall({ callId: 'c1', containsSolution: true, redacted: true }),
        ]);
      }
      if (method === 'job.trace' && args.revealSolutions) {
        throw new TypeError('Failed to fetch');
      }
      if (method === 'job.trace.export') {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }
      if (method === 'job.trace.delete') {
        throw new Error('Delete trace failed on host');
      }
      return {};
    },
  };

  await withBrowserGlobals(async () => {
    const { mounted } = mountPanel(ui, { core, jobId: 'job-err' });
    await mounted.flush(4);

    // 1. Reveal failure -> friendly network message in error alert
    const revealBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-reveal-solution-trace']);
    assert.ok(revealBtn, 'reveal button renders for redacted solution call');
    await mounted.act(() => click(revealBtn));
    await mounted.flush(4);
    const revealAlert = mounted.find((n) => n.props?.role === 'alert');
    assert.ok(revealAlert, 'reveal failure renders InlineMessage alert');
    assert.match(mounted.text(revealAlert), /检查网络后重试/);
    assert.doesNotMatch(mounted.text(revealAlert), /Failed to fetch/);

    // 2. Export failure -> friendly timeout message in error alert
    const exportBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-export-trace-safe']);
    await mounted.act(() => click(exportBtn));
    await mounted.flush(4);
    const exportAlert = mounted.find((n) => n.props?.role === 'alert');
    assert.ok(exportAlert, 'export failure renders InlineMessage alert');
    assert.match(mounted.text(exportAlert), /请求超时/);

    // 3. Delete failure -> surfaced error message in error alert
    const deleteBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-delete-trace']);
    await mounted.act(() => click(deleteBtn));
    await mounted.flush(4);
    const deleteAlert = mounted.find((n) => n.props?.role === 'alert');
    assert.ok(deleteAlert, 'delete failure renders InlineMessage alert');
    assert.match(mounted.text(deleteAlert), /Delete trace failed on host/);

    mounted.unmount();
  });

  // Give microtasks a turn to surface any stray rejections
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(rejections.length, 0, 'zero unhandled promise rejections across reveal/export/delete');
});

test('cross-job async isolation: switching jobId resets revealedByCall/notice and discards late in-flight Job A reveal/delete completions', async (t) => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const unmountedWrites = [];
  const ui = await loadTraceUi((name) => unmountedWrites.push(name));
  ui.exports.setUiLanguage('zh');

  const lateRevealA = deferred();
  const lateExportFailA = deferred();
  const lateDeleteA = deferred();
  let revealCallCount = 0;

  const core = {
    busy: false,
    refresh: () => {},
    call: async (method, args) => {
      if (method === 'job.trace' && !args.revealSolutions) {
        if (args.jobId === 'job-a') {
          return makeTrace('job-a', [
            makeCall({ callId: 'c1', containsSolution: true, redacted: true }),
            makeCall({ callId: 'c2', containsSolution: true, redacted: true }),
          ]);
        }
        return makeTrace('job-b', [
          makeCall({ callId: 'c1', containsSolution: true, redacted: true }),
          makeCall({ callId: 'c2', containsSolution: false, redacted: false, system: 'JOB_B_C2_SYS', prompt: 'JOB_B_C2_PRM' }),
        ]);
      }
      if (method === 'job.trace' && args.revealSolutions) {
        revealCallCount += 1;
        if (args.jobId === 'job-a' && args.callId === 'c1') {
          return makeTrace('job-a', [
            makeCall({ callId: 'c1', containsSolution: true, redacted: false, system: 'SECRET_JOB_A_SYS', prompt: 'SECRET_JOB_A_PRM' }),
          ], { exposureReceipt: { id: 'exp-a1' } });
        }
        if (args.jobId === 'job-a' && args.callId === 'c2') {
          return lateRevealA.promise;
        }
      }
      if (method === 'job.trace.export' && args.jobId === 'job-a') {
        return lateExportFailA.promise;
      }
      if (method === 'job.trace.delete' && args.jobId === 'job-a') {
        return lateDeleteA.promise;
      }
      return {};
    },
  };

  await withBrowserGlobals(async () => {
    const { mounted, update } = mountPanel(ui, { core, jobId: 'job-a' });
    await mounted.flush(4);

    // Reveal c1 on job-a
    const revealBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-reveal-solution-trace']);
    await mounted.act(() => click(revealBtn));
    await mounted.flush(4);
    assert.match(mounted.text(), /SECRET_JOB_A_SYS/, 'Job A c1 revealed');
    assert.match(mounted.text(), /已记录解法暴露/, 'Job A exposure notice shown');

    // Switch to c2 on job-a and start a deferred reveal (remains in-flight)
    const call2Btn = mounted.find((n) => n.type === 'button' && n.props?.['data-trace-call'] === 'c2');
    await mounted.act(() => click(call2Btn));
    await mounted.flush(2);
    const revealC2Btn = mounted.find((n) => n.type === 'button' && n.props?.['data-reveal-solution-trace']);
    click(revealC2Btn);
    await mounted.flush(2);
    assert.equal(revealCallCount, 2);

    // Switch panel to job-b BEFORE Job A's c2 reveal resolves
    update({ jobId: 'job-b' });
    await mounted.flush(5);

    // Job B must reset pickedId to c1 and show its own redacted guard — NEVER Job A's revealed payload, notice, or c2 selection!
    assert.doesNotMatch(mounted.text(), /SECRET_JOB_A_SYS/, 'Job A revealed system text must not leak into Job B');
    assert.doesNotMatch(mounted.text(), /JOB_B_C2_SYS/, 'Job A pickedId ("c2") must not carry over into Job B');
    assert.doesNotMatch(mounted.text(), /已记录解法暴露/, 'Job A exposure notice must not leak into Job B');
    assert.ok(mounted.find((n) => n.props?.['data-solution-guard']), 'Job B c1 must remain redacted');
    assert.equal(mounted.find((n) => n.props?.['data-trace-call'] === 'c1')?.props?.['aria-pressed'], true, 'Job B resets active call tab to c1');

    // Now resolve the stale in-flight Job A reveal (returning c1 payload) — must be cleanly discarded
    lateRevealA.resolve(makeTrace('job-a', [
      makeCall({ callId: 'c2', containsSolution: true, redacted: false, system: 'LATE_JOB_A_C2', prompt: 'LATE_JOB_A_PRM' }),
      makeCall({ callId: 'c1', containsSolution: true, redacted: false, system: 'LATE_JOB_A_C1', prompt: 'LATE_JOB_A_C1_PRM' }),
    ], { exposureReceipt: { id: 'exp-late' } }));
    await mounted.flush(5);

    assert.doesNotMatch(mounted.text(), /LATE_JOB_A/, 'stale Job A reveal must not pollute Job B');
    assert.doesNotMatch(mounted.text(), /已记录解法暴露/, 'stale Job A exposure notice must not appear on Job B');
    assert.ok(mounted.find((n) => n.props?.['data-solution-guard']), 'Job B c1 stays redacted after stale resolve');

    // Also verify a stale in-flight Job A action REJECTING after switching to Job B does not render an error alert on Job B
    update({ jobId: 'job-a' });
    await mounted.flush(5);
    const exportA = mounted.find((n) => n.type === 'button' && n.props?.['data-export-trace-safe']);
    click(exportA);
    await mounted.flush(2);
    update({ jobId: 'job-b' });
    await mounted.flush(5);
    lateExportFailA.reject(new TypeError('Failed to fetch'));
    await mounted.flush(5);
    assert.equal(mounted.find((n) => n.props?.role === 'alert'), null, 'stale Job A rejection must not render an error alert on Job B');

    // Verify unmount while delete is in-flight causes zero unmounted state writes
    update({ jobId: 'job-a' });
    await mounted.flush(5);
    const deleteBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-delete-trace']);
    click(deleteBtn);
    await mounted.flush(2);
    mounted.unmount();

    lateDeleteA.resolve({ jobId: 'job-a', removed: 2 });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(unmountedWrites, [], 'unmounted component must not receive state writes from settled actions');
  });

  assert.equal(rejections.length, 0, 'zero unhandled rejections');
});

test('single-flight busy lock: synchronous double-clicks fire only 1 RPC and disable action buttons while in-flight', async (t) => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const ui = await loadTraceUi();
  ui.exports.setUiLanguage('zh');

  const exportGate = deferred();
  const revealGate = deferred();
  const counts = { export: 0, reveal: 0, delete: 0 };

  const core = {
    busy: false,
    refresh: () => {},
    call: async (method, args) => {
      if (method === 'job.trace' && !args.revealSolutions) {
        return makeTrace(args.jobId, [
          makeCall({ callId: 'c1', containsSolution: true, redacted: true }),
        ]);
      }
      if (method === 'job.trace.export') {
        counts.export += 1;
        return exportGate.promise;
      }
      if (method === 'job.trace' && args.revealSolutions) {
        counts.reveal += 1;
        return revealGate.promise;
      }
      if (method === 'job.trace.delete') {
        counts.delete += 1;
        return { jobId: args.jobId, removed: 1 };
      }
      return {};
    },
  };

  const clicks = [];
  await withBrowserGlobals(async () => {
    await withUrlStubs(async ({ created, revoked }) => {
      const { mounted } = mountPanel(ui, { core, jobId: 'job-lock' });
      await mounted.flush(4);

      const exportBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-export-trace-safe']);
      const deleteBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-delete-trace']);

      // Double-click export AND click delete synchronously in the same tick
      click(exportBtn);
      click(exportBtn);
      click(deleteBtn);
      await mounted.flush(3);

      assert.equal(counts.export, 1, 'double-clicking export must only fire 1 RPC');
      assert.equal(counts.delete, 0, 'clicking another action while export is in-flight must be ignored');
      assert.equal(mounted.find((n) => n.type === 'button' && n.props?.['data-export-trace-safe']).props.disabled, true);
      assert.equal(mounted.find((n) => n.type === 'button' && n.props?.['data-delete-trace']).props.disabled, true);
      assert.equal(mounted.find((n) => n.type === 'button' && n.props?.['data-reveal-solution-trace']).props.disabled, true);

      // Resolve export -> lock releases, buttons re-enable
      exportGate.resolve({ format: 'studyhub-request-trace-v1', calls: [] });
      await mounted.flush(5);
      assert.equal(mounted.find((n) => n.type === 'button' && n.props?.['data-export-trace-safe']).props.disabled, false);
      assert.equal(clicks.length, 1, 'export download link was clicked once');
      assert.equal(created.length, 1, 'export created one blob URL');

      // Double-click reveal -> only 1 reveal RPC
      const revealBtn = mounted.find((n) => n.type === 'button' && n.props?.['data-reveal-solution-trace']);
      click(revealBtn);
      click(revealBtn);
      await mounted.flush(3);
      assert.equal(counts.reveal, 1, 'double-clicking reveal must only fire 1 RPC');

      revealGate.resolve(makeTrace('job-lock', [
        makeCall({ callId: 'c1', containsSolution: true, redacted: false, system: 'S1', prompt: 'P1' }),
      ], { exposureReceipt: { id: 'exp-lock' } }));
      await mounted.flush(5);

      mounted.unmount();
      assert.deepEqual(revoked, ['blob:test-1'], 'unmount deterministically revokes pending export blob URLs');
    });
  }, {
    document: {
      createElement: () => ({
        href: '',
        download: '',
        style: {},
        setAttribute: () => {},
        click: () => { clicks.push('download'); },
      }),
    },
  });

  assert.equal(rejections.length, 0);
});

test('i18n parity: RequestTracePanel renders error/clipboard/action messages in English with zero Han leakage', async (t) => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  t.after(() => process.off('unhandledRejection', onRejection));

  const ui = await loadTraceUi();
  ui.exports.setUiLanguage('en');

  const core = {
    busy: false,
    refresh: () => {},
    call: async (method, args) => {
      if (method === 'job.trace' && !args.revealSolutions) {
        return makeTrace(args.jobId, [
          makeCall({ callId: 'c1', stage: 'Draft', system: 'ENG_SYS', prompt: 'ENG_PRM' }),
        ]);
      }
      if (method === 'job.trace.export') {
        throw new TypeError('Failed to fetch');
      }
      return {};
    },
  };

  await withBrowserGlobals(async () => {
    await withNavigator({ clipboard: undefined }, async () => {
      const { mounted } = mountPanel(ui, { core, jobId: 'job-en' });
      await mounted.flush(4);

      assert.doesNotMatch(mounted.text(), /[\u4e00-\u9fff]/, 'initial English render has zero Han leakage');

      // Failed clipboard write in English
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-copy-trace'])));
      await mounted.flush(4);
      const clipAlert = mounted.find((n) => n.props?.role === 'alert');
      assert.ok(clipAlert, 'clipboard failure renders alert in English');
      assert.match(mounted.text(clipAlert), /Clipboard write was blocked/);
      assert.doesNotMatch(mounted.text(), /[\u4e00-\u9fff]/, 'clipboard error state has zero Han leakage');

      // Failed export RPC in English
      await mounted.act(() => click(mounted.find((n) => n.type === 'button' && n.props?.['data-export-trace-safe'])));
      await mounted.flush(4);
      const exportAlert = mounted.find((n) => n.props?.role === 'alert');
      assert.ok(exportAlert, 'export failure renders alert in English');
      assert.match(mounted.text(exportAlert), /network|connection|try again/i);
      assert.doesNotMatch(mounted.text(), /[\u4e00-\u9fff]/, 'RPC error state has zero Han leakage');

      mounted.unmount();
    });
  }, {
    document: {
      body: {
        contains: () => false,
        addEventListener: () => {},
        removeEventListener: () => {},
        appendChild: (el) => el,
        removeChild: (el) => el,
      },
      createElement: () => ({ style: {}, setAttribute: () => {}, select: () => {}, setSelectionRange: () => {}, remove: () => {} }),
      execCommand: () => false,
    },
  });

  ui.exports.setUiLanguage('zh');
  assert.equal(rejections.length, 0);
});
