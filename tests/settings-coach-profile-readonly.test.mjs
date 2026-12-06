import test from 'node:test';
import assert from 'node:assert/strict';
import { defaults } from '../lib/domain.js';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeProfile(overrides = {}) {
  return {
    consent: true,
    goal: 'exam',
    summary: '先给直觉例子再推导。',
    preferences: ['先给直觉例子再推导'],
    bullets: [],
    memoryRevision: 1,
    signals: { got: 4, confused: 1, easy: 2, hard: 0, up: 3, down: 0 },
    updatedAt: '2026-10-01T08:00:00.000Z',
    ready: 2,
    ...overrides,
  };
}

function makeData(root = '/library-a') {
  return {
    root,
    contexts: ['generation', 'system'],
    settings: { ...defaults },
    sources: [],
    decks: [],
    drafts: [],
    courses: [],
    runs: [],
    jobs: [],
    model: { ready: true },
    focus: { mode: 'class', course: '', courses: [] },
  };
}

async function createSettingsHarness({ callImpl, refreshImpl, onUnmountedStateWrite } = {}) {
  const ui = await loadInteractiveUi(`
    export { default as Settings } from './ui/Settings.jsx';
    export { SETTINGS_CATEGORIES } from './ui/settings-groups.js';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyBusyProvider, StudyServicesContext, createBusyStore } from './ui/study-context.jsx';
    export { createActRunner } from './ui/act-runner.js';
    export { setUiLanguage } from './ui/i18n.js';
  `, { onUnmountedStateWrite });

  const {
    Settings,
    SETTINGS_CATEGORIES,
    AppContext,
    StudyBusyProvider,
    createBusyStore,
    createActRunner,
    setUiLanguage,
  } = ui.exports;

  // Preload lazy category panes so Suspense renders real controls deterministically without timers.
  await Promise.all(SETTINGS_CATEGORIES.map((category) => category.load()));

  const busyStore = createBusyStore(false);
  const busyTrace = [];
  const unsubscribe = busyStore.subscribe(() => busyTrace.push(busyStore.get()));

  const callLog = [];
  const errors = [];
  let refreshCount = 0;
  const epoch = 0;
  const navigation = 0;

  const call = async (action, args = {}) => {
    callLog.push({ action, args });
    if (callImpl) return callImpl(action, args);
    return {};
  };

  const refresh = async () => {
    refreshCount += 1;
    if (refreshImpl) return refreshImpl();
    return undefined;
  };

  const runner = createActRunner(() => ({
    call,
    refresh,
    epoch: () => epoch,
    navigation: () => navigation,
    setBusy: (flag) => busyStore.set(flag),
    setError: (msg) => { if (msg) errors.push(msg); },
    holdMs: 10,
  }));

  const study = {
    call,
    act: runner.act,
    busy: false,
    notify: noop,
    askInChat: noop,
    host: {},
    openSettings: noop,
    navigate: noop,
    openModal: noop,
  };

  let currentData = makeData('/library-a');
  let currentFocusSection = 'settings-generation';

  const makeAppValue = () => ({
    language: 'zh',
    host: {},
    data: currentData,
    canChat: false,
    connection: {
      binding: {
        root: currentData.root,
        rootSource: 'workspace',
        modelSource: 'session',
        provider: '',
        model: '',
        effort: { current: '' },
      },
      setBinding: noop,
      updateBinding: noop,
      running: false,
    },
    core: { call, act: runner.act, busy: busyStore.get(), notify: noop, setError: noop },
    settingsEntry: { setCourseSettings: noop, openSettings: noop, openModelSettings: noop },
    tour: { tourResume: null, sampleBusy: false, startTour: noop, loadSampleOnly: noop, setRemovingSample: noop },
  });

  const h = ui.React.createElement;
  const renderTree = () => h(
    StudyBusyProvider,
    { store: busyStore, study },
    h(
      AppContext.Provider,
      { value: makeAppValue() },
      h(Settings, {
        data: currentData,
        settings: { ...defaults },
        setSettings: noop,
        legacy: '',
        setLegacy: noop,
        exportData: noop,
        onRestored: noop,
        focusSection: currentFocusSection,
        onFocused: noop,
      }),
    ),
  );

  return {
    ui,
    setUiLanguage,
    busyStore,
    busyTrace,
    callLog,
    errors,
    runner,
    getRefreshCount: () => refreshCount,
    setData: (next) => { currentData = next; },
    setFocusSection: (next) => { currentFocusSection = next; },
    mount: () => ui.mount(renderTree),
    cleanup: () => { unsubscribe(); },
  };
}

async function withSettingsGlobals(fn) {
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  const kv = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => (kv.has(key) ? kv.get(key) : null),
      setItem: (key, value) => { kv.set(key, String(value)); },
      removeItem: (key) => { kv.delete(key); },
    },
  });
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = noop;
  try {
    return await withBrowserGlobals(fn);
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
    else delete globalThis.localStorage;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCancelRaf;
  }
}

test('opening Settings loads coach.profile via call() without flipping busy, disabling generation controls, or refreshing snapshot', async () => {
  await withSettingsGlobals(async () => {
    const profileReq = deferred();
    const harness = await createSettingsHarness({
      callImpl: async (action) => {
        if (action === 'coach.profile') return profileReq.promise;
        return {};
      },
    });
    harness.setUiLanguage('zh');
    const mounted = harness.mount();
    try {
      await mounted.flush(6);
      assert.equal(
        harness.callLog.filter((entry) => entry.action === 'coach.profile').length,
        1,
        'mount issues one read-only coach.profile request',
      );
      assert.equal(harness.busyStore.get(), false, 'read-only coach.profile must not flip busy to true while in flight');
      assert.deepEqual(harness.busyTrace, [], 'opening Settings must never toggle global busy state');

      const quizBox = mounted.find((node) => node.type === 'input' && node.props?.name === 'kinds-quiz');
      const multiBox = mounted.find((node) => node.type === 'input' && node.props?.name === 'kinds-multi');
      assert.ok(quizBox && multiBox, 'generation question-type checkboxes render in settings-generation pane');
      assert.equal(Boolean(multiBox.props.disabled), false, 'other question-type checkbox must not flash disabled while coach.profile loads');

      profileReq.resolve(makeProfile());
      await mounted.flush(6);

      assert.deepEqual(harness.busyTrace, [], 'resolving coach.profile must leave busy untouched');
      assert.equal(harness.getRefreshCount(), 0, 'read-only coach.profile must not trigger a redundant full-library snapshot refresh');
    } finally {
      profileReq.resolve(makeProfile());
      mounted.unmount();
      harness.cleanup();
      harness.setUiLanguage('zh');
    }
  });
});

test('a concurrent user write via act() executes immediately while coach.profile is still in flight', async () => {
  await withSettingsGlobals(async () => {
    const profileReq = deferred();
    const writes = [];
    const harness = await createSettingsHarness({
      callImpl: async (action, args) => {
        if (action === 'coach.profile') return profileReq.promise;
        if (action === 'settings') {
          writes.push(args);
          return { ok: true };
        }
        return {};
      },
    });
    harness.setUiLanguage('zh');
    const mounted = harness.mount();
    try {
      await mounted.flush(4);
      assert.equal(harness.callLog.filter((entry) => entry.action === 'coach.profile').length, 1);

      const result = await harness.runner.act('settings', { request_retention: 0.85 }, undefined, { refreshAfter: false });
      assert.deepEqual(result, { ok: true }, 'concurrent user write must not be dropped while coach.profile is pending');
      assert.deepEqual(writes, [{ request_retention: 0.85 }]);
    } finally {
      profileReq.resolve(makeProfile());
      mounted.unmount();
      harness.cleanup();
      harness.setUiLanguage('zh');
    }
  });
});

test('mounting Settings while another act() write is already in flight still loads coach.profile and renders CoachSection', async () => {
  await withSettingsGlobals(async () => {
    const inFlightWrite = deferred();
    const loadedProfile = makeProfile({ summary: '并发写进行中也要加载出这份学习画像。' });
    const harness = await createSettingsHarness({
      callImpl: async (action) => {
        if (action === 'settings') return inFlightWrite.promise;
        if (action === 'coach.profile') return loadedProfile;
        return {};
      },
    });
    harness.setUiLanguage('zh');
    harness.setFocusSection('settings-profile');

    const writePromise = harness.runner.act('settings', { maximum_interval: 180 }, undefined, { refreshAfter: false });
    assert.equal(harness.busyStore.get(), true, 'prior write holds single-flight act lock');

    const mounted = harness.mount();
    try {
      await mounted.flush(8);
      assert.equal(
        harness.callLog.filter((entry) => entry.action === 'coach.profile').length,
        1,
        'coach.profile read must not be dropped when another act() is already running',
      );
      assert.match(mounted.text(), /学习画像与陪学/, 'CoachSection renders once coach.profile resolves');
      assert.match(mounted.text(), /并发写进行中也要加载出这份学习画像。/);
    } finally {
      inFlightWrite.resolve({ ok: true });
      await writePromise;
      mounted.unmount();
      harness.cleanup();
      harness.setUiLanguage('zh');
    }
  });
});

test('unmounting or switching data.root drops stale in-flight coach.profile responses, and read failures degrade safely', async () => {
  await withSettingsGlobals(async () => {
    const unmountedWrites = [];
    const reqA = deferred();
    const reqB = deferred();
    let reqCount = 0;

    const harness = await createSettingsHarness({
      onUnmountedStateWrite: (name) => unmountedWrites.push(name),
      callImpl: async (action) => {
        if (action === 'coach.profile') {
          reqCount += 1;
          if (reqCount === 1) return reqA.promise;
          if (reqCount === 2) return reqB.promise;
          throw new Error('offline read failure');
        }
        return {};
      },
    });
    harness.setUiLanguage('zh');
    harness.setFocusSection('settings-profile');

    const mounted = harness.mount();
    const unhandled = [];
    const onUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      await mounted.flush(6);
      assert.equal(reqCount, 1);

      // Switch library root while lib-a request is still in flight.
      harness.setData(makeData('/library-b'));
      mounted.rerender();
      await mounted.flush(6);
      assert.equal(reqCount, 2, 'switching data.root triggers a fresh coach.profile read');

      // lib-b resolves first, then stale lib-a resolves later and must be ignored.
      reqB.resolve(makeProfile({ summary: '图书馆B的画像摘要。' }));
      await mounted.flush(6);
      assert.match(mounted.text(), /图书馆B的画像摘要。/);

      reqA.resolve(makeProfile({ summary: '陈旧图书馆A的画像摘要。' }));
      await mounted.flush(6);
      assert.match(mounted.text(), /图书馆B的画像摘要。/, 'late response from previous root must not overwrite current root profile');
      assert.doesNotMatch(mounted.text(), /陈旧图书馆A的画像摘要。/);

      // Switch to lib-c whose coach.profile read rejects: clears old profile and leaves no crash or unhandled rejection.
      harness.setData(makeData('/library-c'));
      mounted.rerender();
      await mounted.flush(6);
      assert.equal(reqCount, 3);
      assert.doesNotMatch(mounted.text(), /图书馆B的画像摘要。/, 'switching to a new root clears the previous library profile');
      assert.deepEqual(harness.errors, [], 'rejected read-only coach.profile does not raise global write error banner');
      assert.deepEqual(unhandled, [], 'rejected coach.profile leaves zero unhandled promise rejections');

      // Unmount while a new request is in flight: resolving after unmount must not write state.
      const reqUnmount = deferred();
      const harness2 = await createSettingsHarness({
        onUnmountedStateWrite: (name) => unmountedWrites.push(name),
        callImpl: async (action) => (action === 'coach.profile' ? reqUnmount.promise : {}),
      });
      harness2.setUiLanguage('zh');
      const mounted2 = harness2.mount();
      try {
        await mounted2.flush(4);
        mounted2.unmount();
        reqUnmount.resolve(makeProfile({ summary: '卸载后才返回的画像。' }));
        await Promise.resolve();
        await Promise.resolve();
        assert.deepEqual(unmountedWrites, [], 'late coach.profile after unmount must not trigger setState');
      } finally {
        reqUnmount.resolve(makeProfile());
        harness2.cleanup();
      }
    } finally {
      reqA.resolve(makeProfile());
      reqB.resolve(makeProfile());
      process.off('unhandledRejection', onUnhandled);
      mounted.unmount();
      harness.cleanup();
      harness.setUiLanguage('zh');
    }
  });
});
