// The saved practice position is what the CURRENT library root reads, and it is always read back from storage: a copy kept in React state went stale when
// another library (or another tab) changed storage while it was not current (ui/practice-context-stack.js). Since #1753 the hook no longer returns a
// `lastPractice` field; the readers are the home's resume card and ui/app/use-intents.js savedPracticeDraft, and the guarantee lives in the storage contract
// the hook writes for the root that is current.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

const { mountHook, exports: { useLearningNavigation, clearLastPracticePosition, readLastPracticePosition } } = await loadInteractiveUi(`
  export { useLearningNavigation } from './ui/app/use-learning-navigation.js';
  export { clearLastPracticePosition, readLastPracticePosition } from './ui/practice-context-stack.js';
`);

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

const noop = () => {};
const RUN = { id: 'run-1', index: 2, total: 5, card: { id: 'card-9', prompt: 'What is a mutex?' } };

function hookArgs({ root, run }) {
  const dataRef = { current: { root, focus: { course: null } } };
  return {
    core: {
      call: async () => ({}), setError: noop, notify: noop, refresh: async () => {},
      refs: { dataRef, epoch: { current: 0 }, navigation: { current: 0 }, examLocation: { current: null } },
    },
    lib: {
      set: { setModal: noop, setContextTrail: noop, setPracticeStack: noop, setPracticeEnded: noop, setFocusRequest: noop, setDetour: noop },
      state: { contextTrail: [], practiceStack: [], practiceEnded: null, focusRequest: null, modal: null },
    },
    nav: { page: 'review', show: {}, leaving: (go) => go(), referenceRef: { current: null }, navigate: noop },
    session: { run, entry: null, getLive: () => null, flushDraft: async () => true, enterRun: noop, enterMovedRun: noop },
    rootRef: { current: null },
  };
}

test('the saved position follows storage for the current root across A -> B -> (A cleared elsewhere) -> A', async () => {
  const storage = memoryStorage();
  await withBrowserGlobals(async () => {
    globalThis.localStorage = storage;
    try {
      const hook = mountHook((props) => useLearningNavigation(props), hookArgs({ root: 'C:/lib-A', run: RUN }));
      await hook.flush();
      assert.equal(readLastPracticePosition(storage, 'C:/lib-A')?.cardId, 'card-9', 'practising in A saves a position under A');

      // Switch to library B with no run: B has no position of its own and does not read A's.
      hook.rerender(hookArgs({ root: 'C:/lib-B', run: null }));
      await hook.flush();
      assert.equal(readLastPracticePosition(storage, 'C:/lib-B'), null, 'B has nothing to continue');
      assert.equal(readLastPracticePosition(storage, 'C:/lib-A')?.cardId, 'card-9', 'and A keeps its own');

      // While B is current, A's saved position is cleared (another tab, or a run that ended there).
      clearLastPracticePosition(storage, 'C:/lib-A');

      hook.rerender(hookArgs({ root: 'C:/lib-A', run: null }));
      await hook.flush();
      assert.equal(readLastPracticePosition(storage, 'C:/lib-A'), null, 'back in A the position is storage (cleared), not a copy cached while A was current');
      hook.unmount();
    } finally {
      delete globalThis.localStorage;
    }
  });
});

test('the saved position follows the run for the current root after a bump', async () => {
  const storage = memoryStorage();
  await withBrowserGlobals(async () => {
    globalThis.localStorage = storage;
    try {
      const hook = mountHook((props) => useLearningNavigation(props), hookArgs({ root: 'C:/lib-A', run: RUN }));
      await hook.flush();
      const first = readLastPracticePosition(storage, 'C:/lib-A');
      assert.equal(first?.index, 2);

      // The run moves to the next card: what the current root holds must move with it.
      hook.rerender(hookArgs({ root: 'C:/lib-A', run: { ...RUN, index: 3, card: { id: 'card-10', prompt: 'next' } } }));
      await hook.flush();
      assert.equal(readLastPracticePosition(storage, 'C:/lib-A')?.cardId, 'card-10');
      assert.equal(readLastPracticePosition(storage, 'C:/lib-A')?.index, 3);
      hook.unmount();
    } finally {
      delete globalThis.localStorage;
    }
  });
});
