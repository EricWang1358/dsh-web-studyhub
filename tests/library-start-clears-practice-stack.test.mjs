// Leaving round A pushes a practice frame (ui/app/use-learning-navigation.js). A round started or resumed from the library home is no detour, so the home drops
// that frame: otherwise round B's page offers only the stale chip 回到第 N 题 (round A) and 返回学习库 is gone (ui/Review.jsx headerBack).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const noop = () => {};
const libMod = await loadInteractiveUi(`
  export { PAGE_VIEWS } from './ui/app/page-views.jsx';
  export { default as StudyMap } from './ui/StudyMap.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
  export { useLearningNavigation } from './ui/app/use-learning-navigation.js';
`);
const { PAGE_VIEWS, StudyMap, AppContext, StudyServicesContext, setUiLanguage, useLearningNavigation } = libMod.exports;

test('start, resume and the coach practice from the library home clear the stale practice stack first; asking to confirm a start does not', async () => {
  setUiLanguage('zh');
  const calls = [];
  const data = { root: '/lib-stack', model: { ready: true }, decks: [], sources: [], drafts: [], jobs: [], runs: [], today: { due: 0, weak: 0, new: 0, size: 0 }, focus: { mode: 'all', course: '*', courses: [], fresh: [] } };
  const app = {
    data,
    core: { call: async () => ({}), act: async () => ({}), notify: noop, refresh: async () => data, setError: noop, refs: { dataRef: { current: data } } },
    nav: { page: 'library', navigate: noop, show: { page: noop } },
    lib: { gen: {} },
    set: { setGen: noop, setModal: noop, setRemovingDeck: noop, setGraphScope: noop, setGraphCanvas: noop, setGraphMode: noop, setBoardView: noop },
    session: { enterRun: noop, onCoachPractice: (...args) => calls.push(['coach', ...args]) },
    intents: {
      startReview: (...args) => calls.push(['start', ...args]), confirmStart: (...args) => calls.push(['confirm', ...args]), openRun: (...args) => calls.push(['resume', ...args]),
      openDeck: noop, goGenerate: noop, revealHome: 0, setRevealHome: noop,
    },
    drafts: { openDraft: noop, topUpDraft: noop, createManual: noop },
    notebooks: { notebooks: [] },
    tour: { tourStep: null, lineLater: false, sampleBusy: false, sampleForTour: false, openFirstImport: noop, loadSampleAndTour: noop, hideWelcome: noop, startTour: noop, setRemovingSample: noop },
    dailyPlan: { date: '2026-11-26', items: [] },
    settingsEntry: { openModelSettings: noop, setCourseSettings: noop },
    learn: { captureContext: () => ({}), rememberContext: noop, clearPracticeStack: () => calls.push(['clear']) },
    connection: { binding: { effort: { current: '' } } },
  };
  await withBrowserGlobals(async () => {
    const mounted = libMod.mount(() => libMod.React.createElement(
      StudyServicesContext.Provider,
      { value: { busy: false, call: app.core.call, act: app.core.act, host: {} } },
      libMod.React.createElement(AppContext.Provider, { value: app }, libMod.React.createElement(PAGE_VIEWS.library)),
    ));
    try {
      const { actions } = mounted.find((n) => n.type === StudyMap).props;
      actions.start({ deck: 'd1' });
      // Pressing ▶ only opens the confirm dialog: cancelling it must leave the earlier round's chip alone.
      actions.confirmStart({ deck: 'd2' }, () => calls.push(['confirmed']));
      assert.deepEqual(calls.map((call) => call[0]), ['clear', 'start', 'confirm']);
      // The dialog's confirm runs the row's start, which is the wrapped one: it clears first.
      calls.length = 0;
      actions.confirmStart({ deck: 'd2' }, () => actions.start({ mode: 'path' }));
      calls[0][2]();
      assert.deepEqual(calls.map((call) => call[0]), ['confirm', 'clear', 'start']);
      calls.length = 0;
      actions.resume('run-1');
      actions.onCoachPractice();
      assert.deepEqual(calls, [['clear'], ['resume', 'run-1'], ['clear'], ['coach']]);
    } finally {
      mounted.unmount();
    }
  });
});

test('the learning navigation hook offers clearPracticeStack, which empties the stack', async () => {
  await withBrowserGlobals(async () => {
    const setPracticeStack = [];
    const dataRef = { current: { root: '/lib-stack', focus: { course: null } } };
    const hook = libMod.mountHook((props) => useLearningNavigation(props), {
      core: { call: async () => ({}), setError: noop, notify: noop, refresh: async () => {}, refs: { dataRef, epoch: { current: 0 }, navigation: { current: 0 }, examLocation: { current: null } } },
      lib: {
        set: { setModal: noop, setContextTrail: noop, setPracticeStack: (value) => setPracticeStack.push(value), setPracticeEnded: noop, setFocusRequest: noop, setDetour: noop },
        state: { contextTrail: [], practiceStack: [{ runId: 'A', index: 1, cardId: 'c2' }], practiceEnded: null, focusRequest: null, modal: null },
      },
      nav: { page: 'library', show: {}, leaving: (go) => go(), referenceRef: { current: null }, navigate: noop },
      session: { run: null, entry: null, getLive: () => null, flushDraft: async () => true, enterRun: noop, enterMovedRun: noop },
      rootRef: { current: null },
    });
    await hook.flush();
    assert.equal(typeof hook.current.clearPracticeStack, 'function');
    setPracticeStack.length = 0;
    hook.current.clearPracticeStack();
    assert.deepEqual(setPracticeStack, [[]]);
    hook.unmount();
  });
});
