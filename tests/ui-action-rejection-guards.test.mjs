import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

let unmountedWrites = [];
const ui = await loadInteractiveUi(`
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { ToastContext, createToastApi } from './ui/components/Feedback.jsx';
  export { QuickActionsContext } from './ui/quick-actions.js';
  export { default as CompactJobCard } from './ui/tasks/CompactJobCard.jsx';
  export { CourseRuleConfirm } from './ui/course-rules/CourseRuleAdd.jsx';
  export { errorMessage, setUiLanguage } from './ui/i18n.js';
`, {
  onUnmountedStateWrite: (name) => {
    unmountedWrites.push(name);
  },
});

const {
  AppContext,
  StudyServicesContext,
  ToastContext,
  createToastApi,
  QuickActionsContext,
  CompactJobCard,
  CourseRuleConfirm,
  errorMessage,
  setUiLanguage,
} = ui.exports;
const h = ui.React.createElement;

const finishedJob = (extra = {}) => ({
  id: 'job-1',
  type: 'generate',
  deckTitle: '微积分',
  requestedTotal: 5,
  savedCount: 5,
  status: 'complete',
  phase: 'done',
  ...extra,
});

const runningJob = (extra = {}) => ({
  id: 'job-run-1',
  type: 'generate',
  deckTitle: '线性代数',
  requestedTotal: 10,
  savedCount: 3,
  status: 'running',
  phase: 'generate',
  ...extra,
});

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function trackUnhandledRejections(fn) {
  const rejections = [];
  const onRejection = (reason) => {
    rejections.push(reason);
  };
  process.on('unhandledRejection', onRejection);
  try {
    await fn(rejections);
    await new Promise((resolve) => setImmediate(resolve));
    return rejections;
  } finally {
    process.off('unhandledRejection', onRejection);
  }
}

function makeToastSpy() {
  const notices = [];
  const errors = [];
  const raw = createToastApi({
    setNotice: (entry) => { if (entry) notices.push(entry); },
    setError: (entry) => { if (entry) errors.push(entry); },
  });
  const errorCalls = [];
  const toast = {
    ...raw,
    error(err, opts) {
      errorCalls.push(err);
      return raw.error(err, opts);
    },
  };
  return { toast, notices, errors, errorCalls };
}

function mountCard(job, { onDismiss, onStop, primary, links, coreAct = async () => ({ ok: true }), quickValue = null, toast } = {}) {
  const appValue = {
    language: 'zh',
    host: {},
    data: { jobs: [job], archivedJobs: [], drafts: [], decks: [] },
    connection: { binding: { root: '/tmp/study' } },
    core: {
      call: async () => ({}),
      act: coreAct,
      busy: false,
      notify: () => {},
      setError: () => {},
      refresh: async () => {},
    },
    nav: { show: { task: () => {} } },
    settingsEntry: {},
    learn: {},
  };
  const studyValue = { call: async () => ({}), act: coreAct, busy: false, notify: () => {}, host: {} };

  return ui.mount(() => h(
    StudyServicesContext.Provider,
    { value: studyValue },
    h(
      AppContext.Provider,
      { value: appValue },
      h(
        ToastContext.Provider,
        { value: toast },
        h(
          QuickActionsContext.Provider,
          { value: quickValue },
          h(CompactJobCard, { job, onDismiss, onStop, primary, links }),
        ),
      ),
    ),
  ));
}

function mountRuleConfirm({ courseRules, onClose, toast }) {
  const studyValue = { call: async () => ({}), act: async () => undefined, busy: false, notify: () => {}, host: {} };
  return ui.mount(() => h(
    StudyServicesContext.Provider,
    { value: studyValue },
    h(
      ToastContext.Provider,
      { value: toast },
      h(CourseRuleConfirm, { courseRules, texts: ['题干要自带条件'], onClose }),
    ),
  ));
}

const findButtonByLabel = (mounted, pattern) => mounted.find(
  (node) => node.type === 'button' && pattern.test(node.props?.['aria-label'] || ui.textOf(node)),
);

test('CompactJobCard: onDismiss rejection emits zero unhandled rejections, toasts errorMessage, guards double-clicks, and allows retry', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('en');
    unmountedWrites = [];
    try {
      const { toast, notices, errors, errorCalls } = makeToastSpy();
      const first = createDeferred();
      let calls = 0;
      const onDismiss = () => {
        calls += 1;
        if (calls === 1) return first.promise;
        return Promise.resolve({ ok: true, ids: ['job-1'] });
      };

      const mounted = mountCard(finishedJob(), { onDismiss, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const btn = findButtonByLabel(mounted, /Archive:|归档：/);
          assert.ok(btn, 'archive button renders');

          // Synchronous double-click while in flight must only invoke onDismiss once.
          await mounted.act(() => {
            click(btn);
            click(btn);
          });
          assert.equal(calls, 1, 'in-flight guard stops synchronous double-click');

          const boom = new Error('一次范围练习最多选 50 道题（这次传了 60 道）');
          await mounted.act(async () => {
            first.reject(boom);
            await Promise.resolve();
          });

          const expectedMsg = errorMessage(boom);
          assert.equal(errorCalls.length, 1);
          assert.equal(errorCalls[0], expectedMsg);
          assert.equal(errors.at(-1)?.text, expectedMsg);
          assert.equal(notices.length, 0, 'failed archive must not show restore toast');

          // Retry after failure must succeed and offer restore.
          const retryBtn = findButtonByLabel(mounted, /Archive:|归档：/);
          assert.equal(retryBtn.props.disabled, false, 'archive button is unlocked after failure');
          await mounted.act(() => click(retryBtn));
          assert.equal(calls, 2, 'retry after failure runs onDismiss again');
          assert.equal(notices.length, 1, 'successful retry posts restore toast');
        });
        assert.equal(rejections.length, 0, 'zero unhandled rejections');
        assert.deepEqual(unmountedWrites, []);
      } finally {
        mounted.unmount();
      }
    } finally {
      setUiLanguage('zh');
    }
  });
});

test('CompactJobCard: onDismiss return sentinels (false, {ok: false}, undefined) and fallback core.act undefined preserve contract', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // 1. onDismiss returning false or Promise<false> or { ok: false } must NOT show restore toast or error toast.
    for (const outcome of [false, Promise.resolve(false), { ok: false }, Promise.resolve({ ok: false })]) {
      const { toast, notices, errorCalls } = makeToastSpy();
      const mounted = mountCard(finishedJob(), { onDismiss: () => outcome, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(notices.length, 0, 'false or {ok:false} must not show restore toast');
          assert.equal(errorCalls.length, 0, 'false or {ok:false} must not double-toast');
          assert.equal(findButtonByLabel(mounted, /归档：/).props.disabled, false);
        });
        assert.equal(rejections.length, 0);
      } finally {
        mounted.unmount();
      }
    }

    // 2. onDismiss returning undefined preserves restore toast contract.
    {
      const { toast, notices, errorCalls } = makeToastSpy();
      const mounted = mountCard(finishedJob(), { onDismiss: () => undefined, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(notices.length, 1, 'onDismiss returning undefined still shows restore toast');
          assert.equal(errorCalls.length, 0);
        });
        assert.equal(rejections.length, 0);
      } finally {
        mounted.unmount();
      }
    }

    // 3. Fallback core.act('job.archive') returning undefined (single-flight lock) must NOT show restore toast.
    {
      const { toast, notices, errorCalls } = makeToastSpy();
      const mounted = mountCard(finishedJob(), { coreAct: async () => undefined, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(notices.length, 0, 'locked core.act returning undefined must not show restore toast');
          assert.equal(errorCalls.length, 0);
        });
        assert.equal(rejections.length, 0);
      } finally {
        mounted.unmount();
      }
    }
  });
});

test('CompactJobCard: Undo restore failure in English UI localizes back.message through errorMessage', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('en');
    try {
      const { toast, notices, errors, errorCalls } = makeToastSpy();
      const coreAct = async (action) => {
        if (action === 'job.archive') return { ok: true };
        if (action === 'job.unarchive') throw new Error('一次范围练习最多选 50 道题（这次传了 60 道）');
        return { ok: true };
      };
      const mounted = mountCard(finishedJob(), { onDismiss: async () => ({ ok: true, ids: ['job-1'] }), coreAct, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          await mounted.act(() => click(findButtonByLabel(mounted, /Archive:|归档：/)));
          assert.equal(notices.length, 1, 'restore notice appears');
          await mounted.act(() => notices[0].action.run());
          const expected = errorMessage('一次范围练习最多选 50 道题（这次传了 60 道）');
          assert.equal(errorCalls.length, 1);
          assert.equal(errorCalls[0], expected);
          assert.equal(errors.at(-1)?.text, expected);
        });
        assert.equal(rejections.length, 0);
      } finally {
        mounted.unmount();
      }
    } finally {
      setUiLanguage('zh');
    }
  });
});

test('CompactJobCard: onDismiss synchronous throw emits zero unhandled rejections, toasts errorMessage, and allows retry', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const { toast, notices, errors, errorCalls } = makeToastSpy();
    let calls = 0;
    const onDismiss = () => {
      calls += 1;
      if (calls === 1) throw new Error('同步归档失败');
      return Promise.resolve({ ok: true, ids: ['job-1'] });
    };

    const mounted = mountCard(finishedJob(), { onDismiss, toast });
    try {
      const rejections = await trackUnhandledRejections(async () => {
        const btn = findButtonByLabel(mounted, /归档：/);
        await mounted.act(() => click(btn));
        assert.equal(errorCalls.length, 1);
        assert.equal(errorCalls[0], '同步归档失败');
        assert.equal(errors.at(-1)?.text, '同步归档失败');
        assert.equal(notices.length, 0);

        const retryBtn = findButtonByLabel(mounted, /归档：/);
        assert.equal(retryBtn.props.disabled, false);
        await mounted.act(() => click(retryBtn));
        assert.equal(calls, 2);
        assert.equal(notices.length, 1);
      });
      assert.equal(rejections.length, 0, 'zero unhandled rejections');
    } finally {
      mounted.unmount();
    }
  });
});

test('CompactJobCard: default quick dismissJobs and default core.act(job.archive) guard rejections, sync throws, double-clicks, and retries', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // 1. Default dismissJobs path (quick.run rejects then throws synchronously then succeeds)
    {
      const { toast, notices, errors, errorCalls } = makeToastSpy();
      let quickCalls = 0;
      const first = createDeferred();
      const quickValue = {
        failures: {},
        current: () => ({ jobs: [finishedJob()] }),
        run: () => {
          quickCalls += 1;
          if (quickCalls === 1) return first.promise;
          if (quickCalls === 2) throw new Error('quick 同步失败');
          return Promise.resolve({ ok: true, result: { archived: ['job-1'] } });
        },
        release: () => {},
      };
      const mounted = mountCard(finishedJob(), { quickValue, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const btn = findButtonByLabel(mounted, /归档：/);
          await mounted.act(() => {
            click(btn);
            click(btn);
          });
          assert.equal(quickCalls, 1, 'default dismissJobs guards synchronous double-click');

          await mounted.act(async () => {
            first.reject(new Error('quick 异步拒绝'));
            await Promise.resolve();
          });
          assert.equal(errorCalls.at(-1), 'quick 异步拒绝');
          assert.equal(errors.at(-1)?.text, 'quick 异步拒绝');
          assert.equal(notices.length, 0);

          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(quickCalls, 2);
          assert.equal(errorCalls.at(-1), 'quick 同步失败');
          assert.equal(notices.length, 0);

          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(quickCalls, 3);
          assert.equal(notices.length, 1);
        });
        assert.equal(rejections.length, 0, 'zero unhandled rejections for quick path');
      } finally {
        mounted.unmount();
      }
    }

    // 2. Default app.core.act('job.archive', ...) path (no onDismiss, no quick)
    {
      const { toast, notices, errors, errorCalls } = makeToastSpy();
      let actCalls = 0;
      const first = createDeferred();
      const coreAct = (action, args) => {
        assert.equal(action, 'job.archive');
        assert.deepEqual(args, { jobId: 'job-1' });
        actCalls += 1;
        if (actCalls === 1) return first.promise;
        if (actCalls === 2) throw new Error('act 同步抛出');
        return Promise.resolve({ archived: ['job-1'] });
      };
      const mounted = mountCard(finishedJob(), { coreAct, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const btn = findButtonByLabel(mounted, /归档：/);
          await mounted.act(() => {
            click(btn);
            click(btn);
          });
          assert.equal(actCalls, 1, 'default core.act guards synchronous double-click');

          await mounted.act(async () => {
            first.reject(new Error('act 异步拒绝'));
            await Promise.resolve();
          });
          assert.equal(errorCalls.at(-1), 'act 异步拒绝');
          assert.equal(errors.at(-1)?.text, 'act 异步拒绝');
          assert.equal(notices.length, 0);

          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(actCalls, 2);
          assert.equal(errorCalls.at(-1), 'act 同步抛出');
          assert.equal(notices.length, 0);

          await mounted.act(() => click(findButtonByLabel(mounted, /归档：/)));
          assert.equal(actCalls, 3);
          assert.equal(notices.length, 1);
        });
        assert.equal(rejections.length, 0, 'zero unhandled rejections for core.act path');
      } finally {
        mounted.unmount();
      }
    }
  });
});

test('CompactJobCard: stop handler, primary go.run, and links (run / onClick) guard rejections, sync throws, double-clicks, and retries', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');

    // 1. Stop handler
    {
      const { toast, errors, errorCalls } = makeToastSpy();
      const first = createDeferred();
      let stopCalls = 0;
      const onStop = () => {
        stopCalls += 1;
        if (stopCalls === 1) return first.promise;
        if (stopCalls === 2) throw new Error('停止同步失败');
        return Promise.resolve({ ok: true });
      };

      const mounted = mountCard(runningJob(), { onStop, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const btn = findButtonByLabel(mounted, /停止：/);
          await mounted.act(() => {
            click(btn);
            click(btn);
          });
          assert.equal(stopCalls, 1, 'in-flight stop guards double-click');

          await mounted.act(async () => {
            first.reject(new Error('停止异步拒绝'));
            await Promise.resolve();
          });
          assert.equal(errorCalls.at(-1), '停止异步拒绝');
          assert.equal(errors.at(-1)?.text, '停止异步拒绝');

          await mounted.act(() => click(findButtonByLabel(mounted, /停止：/)));
          assert.equal(stopCalls, 2);
          assert.equal(errorCalls.at(-1), '停止同步失败');

          await mounted.act(() => click(findButtonByLabel(mounted, /停止：/)));
          assert.equal(stopCalls, 3);
          assert.equal(findButtonByLabel(mounted, /停止：/).props.disabled, false);
        });
        assert.equal(rejections.length, 0, 'zero unhandled rejections on stop');
      } finally {
        mounted.unmount();
      }
    }

    // 2. Primary goButton (go.run) and secondary links (link.run & link.onClick)
    {
      const { toast, errorCalls } = makeToastSpy();
      const goDeferred = createDeferred();
      const linkRunDeferred = createDeferred();
      let goCalls = 0;
      let linkRunCalls = 0;
      let linkClickCalls = 0;

      const primary = {
        label: '打开复习全书',
        run: () => {
          goCalls += 1;
          if (goCalls === 1) return goDeferred.promise;
          if (goCalls === 2) throw new Error('主按钮同步异常');
          return Promise.resolve();
        },
      };
      const links = [
        {
          label: '检查草稿',
          run: () => {
            linkRunCalls += 1;
            if (linkRunCalls === 1) return linkRunDeferred.promise;
            return Promise.resolve();
          },
        },
        {
          label: '深度定制',
          onClick: () => {
            linkClickCalls += 1;
            if (linkClickCalls === 1) throw new Error('链接同步异常');
            return Promise.reject(new Error('链接异步拒绝'));
          },
        },
      ];

      const mounted = mountCard(finishedJob(), { primary, links, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const goBtn = () => findButtonByLabel(mounted, /打开复习全书：/);
          const runLinkBtn = () => findButtonByLabel(mounted, /^检查草稿$/);
          const clickLinkBtn = () => findButtonByLabel(mounted, /^深度定制$/);

          await mounted.act(() => {
            click(goBtn());
            click(goBtn());
          });
          assert.equal(goCalls, 1, 'primary go.run guards synchronous double-click');
          assert.equal(goBtn().props.disabled, true);

          await mounted.act(async () => {
            goDeferred.reject(new Error('主按钮异步拒绝'));
            await Promise.resolve();
          });
          assert.equal(errorCalls.at(-1), '主按钮异步拒绝');
          assert.equal(goBtn().props.disabled, false);

          await mounted.act(() => click(goBtn()));
          assert.equal(goCalls, 2);
          assert.equal(errorCalls.at(-1), '主按钮同步异常');

          await mounted.act(() => click(goBtn()));
          assert.equal(goCalls, 3);
          assert.equal(goBtn().props.disabled, false);

          // Link with .run
          await mounted.act(() => {
            click(runLinkBtn());
            click(runLinkBtn());
          });
          assert.equal(linkRunCalls, 1, 'link.run guards synchronous double-click');
          assert.equal(runLinkBtn().props.disabled, true);
          await mounted.act(async () => {
            linkRunDeferred.reject(new Error('链接 run 拒绝'));
            await Promise.resolve();
          });
          assert.equal(errorCalls.at(-1), '链接 run 拒绝');
          assert.equal(runLinkBtn().props.disabled, false);
          await mounted.act(() => click(runLinkBtn()));
          assert.equal(linkRunCalls, 2);

          // Link with .onClick
          await mounted.act(() => click(clickLinkBtn()));
          assert.equal(errorCalls.at(-1), '链接同步异常');
          await mounted.act(() => click(clickLinkBtn()));
          assert.equal(errorCalls.at(-1), '链接异步拒绝');
          assert.equal(linkClickCalls, 2);
        });
        assert.equal(rejections.length, 0, 'zero unhandled rejections on primary/links');
      } finally {
        mounted.unmount();
      }
    }
  });
});

test('CourseRuleConfirm: add rejection emits zero unhandled rejections, toasts errorMessage, resets busy state, keeps modal open, and allows retry', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('en');
    try {
      const { toast, errors, errorCalls } = makeToastSpy();
      const first = createDeferred();
      let calls = 0;
      let closed = 0;
      const courseRules = {
        course: 'Algorithms',
        rules: [],
        add: () => {
          calls += 1;
          if (calls === 1) return first.promise;
          return Promise.resolve(true);
        },
      };

      const mounted = mountRuleConfirm({ courseRules, onClose: () => { closed += 1; }, toast });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const confirmBtn = () => mounted.findAll((node) => node.type === 'button').at(-1);
          const cancelBtn = () => mounted.findAll((node) => node.type === 'button').at(0);

          await mounted.act(() => {
            click(confirmBtn());
            click(confirmBtn());
          });
          assert.equal(calls, 1, 'synchronous double-click while in flight calls add once');
          assert.equal(confirmBtn().props.disabled, true, 'confirm button is busy/disabled while in flight');
          assert.equal(cancelBtn().props.disabled, true, 'cancel button is disabled while in flight');

          const boom = new Error('一次范围练习最多选 50 道题（这次传了 60 道）');
          await mounted.act(async () => {
            first.reject(boom);
            await Promise.resolve();
          });

          const expectedMsg = errorMessage(boom);
          assert.equal(errorCalls.length, 1);
          assert.equal(errorCalls[0], expectedMsg);
          assert.equal(errors.at(-1)?.text, expectedMsg);
          assert.equal(closed, 0, 'modal stays open after rejection');
          assert.equal(confirmBtn().props.disabled, false, 'busy resets so confirm button is unlocked');
          assert.equal(cancelBtn().props.disabled, false, 'busy resets so cancel button is unlocked');
          assert.equal(confirmBtn().props['aria-busy'], undefined);

          // Retry succeeds and closes modal.
          await mounted.act(() => click(confirmBtn()));
          assert.equal(calls, 2);
          assert.equal(closed, 1, 'retry after failure closes modal on success');
        });
        assert.equal(rejections.length, 0, 'zero unhandled rejections');
      } finally {
        mounted.unmount();
      }
    } finally {
      setUiLanguage('zh');
    }
  });
});

test('CourseRuleConfirm: synchronous throw from add emits zero unhandled rejections, toasts errorMessage, resets busy, and allows retry', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const { toast, errors, errorCalls } = makeToastSpy();
    let calls = 0;
    let closed = 0;
    const courseRules = {
      course: '数据库',
      rules: [],
      add: () => {
        calls += 1;
        if (calls === 1) throw new Error('保存守则同步异常');
        return Promise.resolve(true);
      },
    };

    const mounted = mountRuleConfirm({ courseRules, onClose: () => { closed += 1; }, toast });
    try {
      const rejections = await trackUnhandledRejections(async () => {
        const confirmBtn = () => mounted.findAll((node) => node.type === 'button').at(-1);
        const cancelBtn = () => mounted.findAll((node) => node.type === 'button').at(0);

        await mounted.act(() => click(confirmBtn()));
        assert.equal(errorCalls.length, 1);
        assert.equal(errorCalls[0], '保存守则同步异常');
        assert.equal(errors.at(-1)?.text, '保存守则同步异常');
        assert.equal(closed, 0);
        assert.equal(confirmBtn().props.disabled, false);
        assert.equal(cancelBtn().props.disabled, false);

        await mounted.act(() => click(confirmBtn()));
        assert.equal(calls, 2);
        assert.equal(closed, 1);
      });
      assert.equal(rejections.length, 0, 'zero unhandled rejections');
    } finally {
      mounted.unmount();
    }
  });
});

test('CourseRuleConfirm: returning false keeps modal open, resets busy, and does not double-toast', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    const { toast, errorCalls } = makeToastSpy();
    let closed = 0;
    const courseRules = {
      course: '数据库',
      rules: [],
      add: async () => false,
    };

    const mounted = mountRuleConfirm({ courseRules, onClose: () => { closed += 1; }, toast });
    try {
      const rejections = await trackUnhandledRejections(async () => {
        const confirmBtn = () => mounted.findAll((node) => node.type === 'button').at(-1);
        await mounted.act(() => click(confirmBtn()));
        assert.equal(errorCalls.length, 0);
        assert.equal(closed, 0);
        assert.equal(confirmBtn().props.disabled, false);
      });
      assert.equal(rejections.length, 0);
    } finally {
      mounted.unmount();
    }
  });
});

test('CourseRuleConfirm and CompactJobCard: unmounting while in flight skips stale onClose and unmounted state writes, and guards onClose errors', async () => {
  await withBrowserGlobals(async () => {
    setUiLanguage('zh');
    unmountedWrites = [];

    // 1. CourseRuleConfirm unmounts before pending add resolves(true) -> stale onClose not called, 0 unmounted state writes
    {
      const { toast, errorCalls } = makeToastSpy();
      const pending = createDeferred();
      let closed = 0;
      const mounted = mountRuleConfirm({
        courseRules: { course: '数据库', rules: [], add: () => pending.promise },
        onClose: () => { closed += 1; },
        toast,
      });
      const rejections = await trackUnhandledRejections(async () => {
        await mounted.act(() => click(mounted.findAll((node) => node.type === 'button').at(-1)));
        mounted.unmount();
        pending.resolve(true);
        await Promise.resolve();
      });
      assert.equal(rejections.length, 0);
      assert.equal(closed, 0, 'stale onClose must not run after unmount');
      assert.equal(errorCalls.length, 0);
      assert.deepEqual(unmountedWrites, [], 'no state write after unmount');
    }

    // 2. CourseRuleConfirm onClose throwing/rejecting is caught, toasted, and resets busy
    {
      const { toast, errorCalls } = makeToastSpy();
      const mounted = mountRuleConfirm({
        courseRules: { course: '数据库', rules: [], add: async () => true },
        onClose: () => { throw new Error('关闭回调异常'); },
        toast,
      });
      try {
        const rejections = await trackUnhandledRejections(async () => {
          const confirmBtn = () => mounted.findAll((node) => node.type === 'button').at(-1);
          await mounted.act(() => click(confirmBtn()));
          assert.equal(errorCalls.at(-1), '关闭回调异常');
          assert.equal(confirmBtn().props.disabled, false);
        });
        assert.equal(rejections.length, 0);
      } finally {
        mounted.unmount();
      }
    }

    // 3. CompactJobCard unmounts while pending primary action settles -> 0 unmounted state writes & 0 unhandled rejections
    {
      const { toast } = makeToastSpy();
      const pending = createDeferred();
      const mounted = mountCard(finishedJob(), { primary: { label: '打开', run: () => pending.promise }, toast });
      const rejections = await trackUnhandledRejections(async () => {
        await mounted.act(() => click(findButtonByLabel(mounted, /打开：/)));
        mounted.unmount();
        pending.reject(new Error('已卸载卡片'));
        await Promise.resolve();
      });
      assert.equal(rejections.length, 0);
      assert.deepEqual(unmountedWrites, [], 'CompactJobCard skips setState after unmount');
    }
  });
});
