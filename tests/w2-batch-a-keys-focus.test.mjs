import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { shortcutAction } from '../ui/review/session-logic.js';
import { loadUi } from './helpers/ui-module.mjs';
import { click, loadInteractiveUi, syntheticEvent, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};

const staticUi = await loadUi(`
  export { default as ShortcutHelp } from './ui/ShortcutHelp.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

test('W2-01: global A and S shortcuts do not hijack timed exam option keys or exit the exam', () => {
  const baseEvent = {
    key: 'a',
    code: 'KeyA',
    shiftKey: false,
    repeat: false,
    defaultPrevented: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    inEditable: false,
    onButton: false,
  };
  const examCtx = {
    inside: true,
    modalOpen: false,
    page: 'exam',
    run: null,
    busy: false,
    shortcutHelp: false,
    endAsked: false,
    markingTerms: false,
    choice: false,
    isCloze: false,
    rubricCard: false,
    selected: [],
    clozeValues: {},
  };

  const examA = shortcutAction(baseEvent, examCtx);
  assert.equal(examA?.action ?? null, null, 'pressing A on exam page must not toggle autopilot');

  const examS = shortcutAction({ ...baseEvent, key: 's', code: 'KeyS' }, examCtx);
  assert.equal(examS?.action ?? null, null, 'pressing S on exam page must not trigger resume');

  const homeA = shortcutAction(baseEvent, { ...examCtx, page: 'home' });
  assert.deepEqual(homeA?.action, { type: 'autopilot' }, 'A still toggles autopilot outside exam');

  const homeS = shortcutAction({ ...baseEvent, key: 's', code: 'KeyS' }, { ...examCtx, page: 'home' });
  assert.deepEqual(homeS?.action, { type: 'resume' }, 'S still resumes practice outside exam');

  staticUi.setUiLanguage('zh');
  const examHelp = renderToStaticMarkup(React.createElement(staticUi.ShortcutHelp, { page: 'exam', onClose: noop }));
  assert.match(examHelp, /模拟考试：选择选项/, 'ShortcutHelp documents exam option keys on exam page');
  assert.match(examHelp, /1–9/, 'ShortcutHelp shows 1–9 option keys on exam page');
  assert.doesNotMatch(examHelp, /从任意页继续上一轮/, 'ShortcutHelp omits S resume shortcut on exam page');

  const homeHelp = renderToStaticMarkup(React.createElement(staticUi.ShortcutHelp, { page: 'home', onClose: noop }));
  assert.match(homeHelp, /从任意页继续上一轮/, 'ShortcutHelp keeps S resume shortcut outside exam');
  assert.doesNotMatch(homeHelp, /模拟考试：选择选项/, 'ShortcutHelp omits exam option keys outside exam');
});

test('W2-02: MasteryMap search Esc clears/blurs without closing Graph, and objectScope filters decks & skips course outline', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as Graph } from './ui/Graph.jsx';
      export { default as MasteryMap } from './ui/mastery-map/MasteryMap.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { ToastContext } from './ui/components/Feedback.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;
    const toastApi = { show: noop, success: noop, info: noop, warning: noop, error: noop, dismiss: noop };

    const library = {
      root: '/lib',
      focus: { course: 'OS', courses: [{ name: 'OS' }, { name: 'DB' }] },
      decks: [
        { id: 'd-os', title: 'OS Processes', course: 'OS', cards: [{ id: 'c1', topic: 'Scheduling' }] },
        { id: 'd-db', title: 'DB Indexing', course: 'DB', cards: [{ id: 'c2', topic: 'B-Tree' }] },
      ],
      progress: {},
    };

    const initialOutline = { course: 'OS', chapters: [{ key: 'ch1', title: 'Ch1', points: [] }] };
    const calls = [];
    let closed = 0;
    const app = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
      h(ex.StudyServicesContext.Provider, {
        value: { call: async (op, args) => { calls.push([op, args]); return {}; }, act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop },
      }, h(ex.Graph, {
        scope: [{ deckId: 'd-os' }],
        library,
        defaultMode: 'mastery',
        initialOutline,
        onClose: () => { closed += 1; },
      }))));
    await app.flush();

    assert.equal(calls.filter(([op]) => op === 'course.outline').length, 0, 'objectScope skips course.outline fetch');
    assert.equal(app.find((n) => n.type === ex.MasteryMap).props.outline, null, 'objectScope passes null outline to MasteryMap even when initialOutline is provided');
    assert.match(app.text(), /OS Processes/, 'objectScope keeps targeted deck');
    assert.doesNotMatch(app.text(), /DB Indexing/, 'objectScope filters out decks outside scope');

    const searchInput = () => app.find((n) => n.type === 'input' && String(n.props?.className || '').includes('mm-search'));
    assert.ok(searchInput(), 'MasteryMap search input is mounted');

    await app.act(() => { searchInput().props.onChange({ target: { value: 'Scheduling' } }); });
    assert.equal(searchInput().props.value, 'Scheduling');

    // IME composing Escape must neither clear nor close Graph
    await app.act(() => {
      searchInput().props.onKeyDown(syntheticEvent({ key: 'Escape', isComposing: true }));
      searchInput().props.onKeyDown(syntheticEvent({ key: 'Escape', nativeEvent: { isComposing: true }, keyCode: 229 }));
    });
    assert.equal(searchInput().props.value, 'Scheduling', 'IME Escape leaves search query intact');
    assert.equal(closed, 0, 'IME Escape does not close Graph');

    // Non-empty non-IME Escape clears query and stops propagation so Graph stays open
    let stopped = 0;
    await app.act(() => {
      searchInput().props.onKeyDown(syntheticEvent({
        key: 'Escape',
        stopPropagation: () => { stopped += 1; },
      }));
    });
    assert.equal(stopped, 1, 'search Esc stops bubbling to Graph');
    assert.equal(searchInput().props.value, '', 'first Esc clears non-empty search query');
    assert.equal(closed, 0, 'search Esc does not close Graph');

    // Empty search Escape blurs the input without closing Graph
    let blurred = 0;
    await app.act(() => {
      searchInput().props.onKeyDown(syntheticEvent({
        key: 'Escape',
        stopPropagation: () => { stopped += 1; },
        currentTarget: { blur: () => { blurred += 1; } },
      }));
    });
    assert.equal(blurred, 1, 'second Esc on empty search blurs input');
    assert.equal(stopped, 2, 'empty search Esc still stops propagation');
    assert.equal(closed, 0, 'empty search Esc does not close Graph');

    // Graph-level Escape guards IME composition and closes when not composing
    const graphSection = () => app.find((n) => n.type === 'section' && String(n.props?.className || '').includes('graph'));
    await app.act(() => {
      graphSection().props.onKeyDown(syntheticEvent({ key: 'Escape', nativeEvent: { isComposing: true } }));
      graphSection().props.onKeyDown(syntheticEvent({ key: 'Escape', keyCode: 229 }));
    });
    assert.equal(closed, 0, 'Graph keydown ignores IME Escape');

    await app.act(() => { graphSection().props.onKeyDown(syntheticEvent({ key: 'Escape' })); });
    assert.equal(closed, 1, 'Graph keydown closes on non-IME Escape');
    app.unmount();

    // Non-objectScope with specific course fetches course.outline and passes outline to MasteryMap
    const normalCalls = [];
    const normalServices = {
      call: async (op, args) => { normalCalls.push([op, args]); return { course: 'OS', chapters: [] }; },
      act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop,
    };
    const normalApp = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
      h(ex.StudyServicesContext.Provider, { value: normalServices }, h(ex.Graph, { library, defaultMode: 'mastery', onClose: noop }))));
    await normalApp.flush();
    assert.deepEqual(
      normalCalls.filter(([op]) => op === 'course.outline'),
      [['course.outline', { course: 'OS' }]],
      'course mastery mode fetches course.outline when not in objectScope',
    );
    assert.deepEqual(
      normalApp.find((n) => n.type === ex.MasteryMap).props.outline,
      { course: 'OS', chapters: [] },
      'non-objectScope passes fetched outline to MasteryMap',
    );
    normalApp.unmount();
  }, { getComputedStyle: () => ({ zoom: '1', overflowY: 'auto', getPropertyValue: () => '' }) });
});

test('W2-04: AssistFormPanel keeps existing draft when setAssistMode resolves to the same mode', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { useAssistPanelState, AssistFormPanelView } from './ui/review/AssistFormPanel.jsx';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;

    let api;
    function Harness() {
      const entryKeyRef = R.useRef('card-1');
      api = ex.useAssistPanelState('card-1', entryKeyRef);
      const bodyRef = R.useRef(null);
      return h(ex.AssistFormPanelView, {
        mode: api.assistMode,
        seed: api.assistSeed,
        run: { mode: 'practice', feedback: null },
        model: { ready: true },
        modelSettings: noop,
        feedback: null,
        fixPhrases: { phrases: [], add: noop, remove: noop },
        courseRules: { rules: [], add: noop },
        voiceAskButton: null,
        reviewBodyRef: bodyRef,
        textSetterRef: api.assistTextSetterRef,
        copy: { improveLabel: () => '问题说明', askNote: () => '' },
        submitAssistAct: async () => true,
        renderThinkingField: (_m, _n, _s, el) => el,
        onClose: api.closeAssist,
      });
    }

    const app = mount(() => h(ex.StudyServicesContext.Provider, {
      value: { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop },
    }, h(Harness)));

    await app.act(() => { api.setAssistMode('ask'); });
    const textarea = () => app.find((n) => n.type === 'textarea' && String(n.props?.className || '').includes('assist-form__input'));
    assert.ok(textarea(), 'assist textarea rendered');

    await app.act(() => { textarea().props.onChange({ target: { value: 'draft question in progress' } }); });
    assert.equal(textarea().props.value, 'draft question in progress');

    const prevNonce = api.assistSeed.nonce;
    await app.act(() => {
      api.setAssistMode('ask');
      api.setAssistMode((cur) => cur || 'ask');
    });
    assert.equal(api.assistSeed.nonce, prevNonce, 're-selecting same mode does not bump seed nonce');
    assert.equal(textarea().props.value, 'draft question in progress', 'existing draft is preserved');

    await app.act(() => { api.setAssistMode('improve'); });
    assert.equal(textarea().props.value, '', 'switching to a different mode resets draft');
    app.unmount();
  });
});

test('W2-09: UpdateDialog locks close/Esc/snooze during both DSH and desktop host upgrades', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { UpdateDialog } from './ui/UpdateCenter.jsx';
      export { default as DesktopUpgradeGuide } from './ui/desktop/DesktopUpgradeGuide.jsx';
      export { registerHostParts } from './ui/host-parts.js';
      export { StudyServicesContext } from './ui/study-context.jsx';
      export { ToastContext } from './ui/components/Feedback.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;
    const toastApi = { show: noop, success: noop, info: noop, warning: noop, error: noop, dismiss: noop };

    const assertDialogLocked = (app, closedCountRef, prefCallsRef) => {
      const dialog = app.find((n) => n.type === 'dialog');
      assert.equal(dialog.props['aria-busy'], true, 'Dialog is marked aria-busy while upgrading');

      const closeBtn = app.find((n) => n.type === 'button' && String(n.props?.className || '').includes('sh-dialog__close'));
      assert.equal(closeBtn.props['aria-disabled'], true, 'Dialog close button is marked aria-disabled');
      click(closeBtn);
      assert.equal(closedCountRef.count, 0, 'close button does not close Dialog while busy');

      let prevented = false;
      dialog.props.onCancel({ cancelable: true, preventDefault: () => { prevented = true; } });
      assert.equal(prevented, true, 'Escape cancel is prevented');
      assert.equal(closedCountRef.count, 0, 'Escape does not close Dialog while busy');

      const snoozeBtn = app.find((n) => n.type === 'button' && app.text(n).includes('稍后提醒'));
      assert.equal(snoozeBtn.props.disabled, true, '稍后提醒 is locked while upgrade is running');
      if (!snoozeBtn.props.disabled) click(snoozeBtn);
      assert.equal(prefCallsRef.count, 0, 'locked 稍后提醒 does not save snooze preference');
    };

    // 1. DSH in-app upgrade path
    {
      ex.registerHostParts({ UpgradeGuide: undefined });
      let resolveInstall;
      const installDeferred = new Promise((r) => { resolveInstall = r; });
      const closedCount = { count: 0 };
      const prefCalls = { count: 0 };
      const update = {
        current: '1.0.0',
        latest: '1.1.0',
        upgradeAvailable: true,
        assetUrl: 'https://example.com/studyhub.zip',
        install: { available: true },
      };
      const app = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
        h(ex.StudyServicesContext.Provider, {
          value: {
            call: async (op) => {
              if (op === 'update.install') return installDeferred;
              if (op === 'update.preferences') prefCalls.count += 1;
              return {};
            },
            act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop,
          },
        }, h(ex.UpdateDialog, { update, onClose: () => { closedCount.count += 1; } }))));

      const startBtn = app.find((n) => n.type === 'button' && app.text(n).includes('一键升级到 1.1.0'));
      await app.act(() => click(startBtn));
      const confirmBtn = app.find((n) => n.type === 'button' && app.text(n).includes('确认升级'));
      await app.act(() => { void click(confirmBtn); });

      assertDialogLocked(app, closedCount, prefCalls);
      resolveInstall({ version: '1.1.0', restartRequired: true });
      await app.flush();
      app.unmount();
    }

    // 2. Desktop host upgrade path via GuidedUpgrade -> DesktopUpgradeGuide
    {
      // Real React guarantees useState setters are referentially stable; stabilize onBusyChange for react-harness.mjs
      function StableDesktopUpgradeGuide({ onBusyChange, ...rest }) {
        const ref = R.useRef(onBusyChange);
        ref.current = onBusyChange;
        const stableBusy = R.useCallback((v) => ref.current?.(v), []);
        return h(ex.DesktopUpgradeGuide, { ...rest, onBusyChange: stableBusy });
      }
      ex.registerHostParts({ UpgradeGuide: StableDesktopUpgradeGuide });
      let resolveDesktopInstall;
      const desktopDeferred = new Promise((r) => { resolveDesktopInstall = r; });
      const closedCount = { count: 0 };
      const prefCalls = { count: 0 };
      const update = {
        current: '1.0.0',
        latest: '1.1.0',
        upgradeAvailable: true,
        url: 'https://example.com/releases',
        install: { available: false },
      };
      const host = { updater: { install: () => desktopDeferred } };
      const app = mount(() => h(ex.ToastContext.Provider, { value: toastApi },
        h(ex.StudyServicesContext.Provider, {
          value: {
            call: async (op) => {
              if (op === 'update.preferences') prefCalls.count += 1;
              return {};
            },
            act: async () => undefined, busy: false, notify: noop, askInChat: noop, host, openSettings: noop, navigate: noop, openModal: noop,
          },
        }, h(ex.UpdateDialog, { update, onClose: () => { closedCount.count += 1; } }))));

      const desktopStartBtn = app.find((n) => n.type === 'button' && app.text(n).includes('立即下载并更新到 1.1.0'));
      assert.ok(desktopStartBtn, 'DesktopUpgradeGuide auto-update button mounted');
      await app.act(() => { void click(desktopStartBtn); });

      assertDialogLocked(app, closedCount, prefCalls);
      resolveDesktopInstall({ status: 'installed' });
      await app.flush();
      app.unmount();
    }

    // 3. DesktopUpgradeGuide unmount resets busy state
    {
      let resolveDesktop;
      const busyLog = [];
      const onBusyChange = (v) => busyLog.push(v);
      const desktopHost = { updater: { install: () => new Promise((r) => { resolveDesktop = r; }) } };
      const desktopUpdate = { current: '1.0.0', latest: '1.1.0' };
      const app = mount(() => h(ex.DesktopUpgradeGuide, {
        update: desktopUpdate,
        host: desktopHost,
        onBusyChange,
      }));
      const btn = app.find((n) => n.type === 'button' && app.text(n).includes('立即下载并更新到 1.1.0'));
      await app.act(() => { void click(btn); });
      assert.equal(busyLog.at(-1), true, 'DesktopUpgradeGuide reports working phase as busy=true');
      app.unmount();
      assert.equal(busyLog.at(-1), false, 'DesktopUpgradeGuide resets busy=false on unmount');
      resolveDesktop?.({ status: 'installed' });
    }

    ex.registerHostParts({ UpgradeGuide: undefined });
  });
});

test('W2-10: ContextMenu and Menu restore focus safely with preventScroll', async () => {
  await withBrowserGlobals(async () => {
    const ui = await loadInteractiveUi(`
      export { default as Menu, ContextMenu } from './ui/components/Menu.jsx';
      export { setUiLanguage } from './ui/i18n.js';
    `);
    const { React: R, exports: ex, mount } = ui;
    ex.setUiLanguage('zh');
    const h = R.createElement;

    // 1. Menu restores focus to trigger button with { preventScroll: true } before invoking run/onSelect
    {
      const events = [];
      let triggerEl = null;
      const app = mount(() => h(ex.Menu, {
        label: '操作',
        items: [
          { id: 'run-item', label: 'Run Item', run: () => events.push('run-item') },
          { id: 'select-item', label: 'Select Item' },
        ],
        onSelect: (id) => events.push(`select:${id}`),
        trigger: ({ props, ref }) => h('button', {
          ...props,
          type: 'button',
          ref: (el) => {
            if (el) {
              el.focus = (opts) => events.push(['menuFocus', opts]);
              triggerEl = el;
            }
            if (typeof ref === 'function') ref(el);
            else if (ref) ref.current = el;
          },
        }, 'Open'),
      }));

      assert.ok(triggerEl, 'Menu trigger element captured');
      await app.act(() => click(app.find((n) => n.type === 'button')));
      const runBtn = app.find((n) => n.type === 'button' && app.text(n).includes('Run Item'));
      assert.ok(runBtn, 'Menu item rendered when open');
      await app.act(() => click(runBtn));
      assert.deepEqual(events, [['menuFocus', { preventScroll: true }], 'run-item'], 'Menu focuses trigger with preventScroll before item.run');
      assert.equal(app.find((n) => n.props?.role === 'menu'), null, 'Menu closes on selection');

      events.length = 0;
      await app.act(() => click(app.find((n) => n.type === 'button')));
      const selectBtn = app.find((n) => n.type === 'button' && app.text(n).includes('Select Item'));
      await app.act(() => click(selectBtn));
      assert.deepEqual(events, [['menuFocus', { preventScroll: true }], 'select:select-item'], 'Menu focuses trigger with preventScroll before onSelect');
      app.unmount();
    }

    // 2. ContextMenu restores focus to connected active element, or falls back to [tabindex] container when detached, before item action
    {
      const events = [];
      const fallbackContainer = {
        contains: (el) => el === connectedPrev,
        focus: (opts) => events.push(['fallbackFocus', opts]),
      };
      const connectedPrev = {
        isConnected: true,
        focus: (opts) => events.push(['prevFocus', opts]),
      };
      const within = {
        closest: (sel) => (sel === '[tabindex]' ? fallbackContainer : null),
        getBoundingClientRect: () => ({ top: 10, left: 10, right: 100, bottom: 100, width: 90, height: 90 }),
      };

      globalThis.document.activeElement = connectedPrev;
      const app1 = mount(() => h(ex.ContextMenu, {
        label: '上下文菜单',
        point: { x: 20, y: 20 },
        within,
        items: [{ id: 'act', label: 'Action', run: () => events.push('run:act') }],
        onClose: () => events.push('close'),
      }));
      await app1.act(() => click(app1.find((n) => n.type === 'button' && app1.text(n).includes('Action'))));
      assert.deepEqual(
        events,
        ['close', ['prevFocus', { preventScroll: true }], 'run:act'],
        'ContextMenu closes, restores focus with preventScroll, then runs item.run',
      );
      app1.unmount();

      // Detached trigger ref falls back to within.closest('[tabindex]')
      events.length = 0;
      const detachedPrev = {
        isConnected: false,
        focus: (opts) => events.push(['detachedFocus', opts]),
      };
      globalThis.document.activeElement = detachedPrev;
      const app2 = mount(() => h(ex.ContextMenu, {
        label: '上下文菜单',
        point: { x: 20, y: 20 },
        within,
        items: [{ id: 'pick', label: 'Pick' }],
        onSelect: (id) => events.push(`select:${id}`),
        onClose: () => events.push('close'),
      }));
      await app2.act(() => click(app2.find((n) => n.type === 'button' && app2.text(n).includes('Pick'))));
      assert.deepEqual(
        events,
        ['close', ['fallbackFocus', { preventScroll: true }], 'select:pick'],
        'ContextMenu falls back to [tabindex] container when previous focus is detached, before onSelect',
      );
      app2.unmount();
    }
  });
});
