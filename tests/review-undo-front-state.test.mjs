import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';

/* Issue #1449 item 6, the page's half. 撤销 puts the question on the side the library says it was on, and a question undone in place gets back the text it
   had before the answer: the answered question on screen carries none, so it must not be taken for "what the learner typed". */

const interactive = await loadInteractiveUi(`
  export { useReviewSession } from './ui/review/useReviewSession.js';
`);
const { useReviewSession } = interactive.exports;

async function withSession(fn) {
  const memory = new Map();
  const previous = { localStorage: globalThis.localStorage, raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
  globalThis.localStorage = { getItem: (key) => (memory.has(key) ? memory.get(key) : null), setItem: (key, value) => { memory.set(key, String(value)); }, removeItem: (key) => { memory.delete(key); } };
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  try {
    await withBrowserGlobals(async () => {
      const dataRef = { current: { root: '/lib-1449', settings: {}, focus: { course: null }, sources: [] } };
      let undone = null;
      const core = {
        call: async () => ({}),
        act: async (action, args, onDone) => { assert.equal(action, 'review.undo'); onDone?.(undone); return undone; },
        notify() {}, setError() {}, refresh: async () => dataRef.current,
        refs: { dataRef, bindingRoot: { current: null } },
      };
      const hook = interactive.mountHook(() => useReviewSession({ core, nav: { page: 'review', setPage() {}, show: { exam() {} } }, modalOpen: false, host: {}, rootRef: { current: null }, late: {} }));
      try { await fn(hook, (result) => { undone = result; }); } finally { hook.unmount(); }
    });
  } finally {
    Object.assign(globalThis, { localStorage: previous.localStorage, requestAnimationFrame: previous.raf, cancelAnimationFrame: previous.caf });
  }
}

const card = { id: 'c1', kind: 'open', topic: 'T', prompt: 'Explain it' };
const answered = { id: 'r1', mode: 'path', deckId: 'd', index: 0, total: 1, card, revealed: true, feedback: { correct: true, grade: 4, rubric: { total: 2, max: 2 } },
  undoable: { attemptId: 'a1', cardId: 'c1', entryIndex: 0 } };

test('undoing an open question that was graded by the assistant shows its front side and the text that was typed', async () => {
  await withSession(async (hook, willReturn) => {
    await hook.act(() => hook.current.enterRun(answered));
    assert.equal(hook.current.showBack, true, 'the graded question shows its answer');
    willReturn({ ...answered, revealed: false, feedback: null, undoable: undefined, draft: { text: 'typed before the grade' } });
    await hook.act(() => hook.current.actions.undoAnswer());
    assert.equal(hook.current.run.revealed, false);
    assert.equal(hook.current.showBack, false, 'the input and 「AI 批改」 are only on the front');
    assert.equal(hook.current.entry.response, 'typed before the grade', 'the text the library gave back is what the box holds');
  });
});

test('undoing a self-graded question keeps its back side up', async () => {
  await withSession(async (hook, willReturn) => {
    const flash = { ...answered, card: { id: 'c1', kind: 'flashcard', topic: 'T', prompt: 'Front?' } };
    await hook.act(() => hook.current.enterRun(flash));
    willReturn({ ...flash, revealed: true, feedback: null, undoable: undefined });
    await hook.act(() => hook.current.actions.undoAnswer());
    assert.equal(hook.current.showBack, true);
  });
});

test('undoing a hands-on task that was only reported done does not turn it over', async () => {
  await withSession(async (hook, willReturn) => {
    const taskRun = { ...answered, card: { id: 'c1', kind: 'task', topic: 'T', prompt: 'Build it' }, revealed: false, feedback: { correct: false, grade: 3, selfReported: true } };
    await hook.act(() => hook.current.enterRun(taskRun));
    assert.equal(hook.current.showBack, false);
    willReturn({ ...taskRun, feedback: null, undoable: undefined });
    await hook.act(() => hook.current.actions.undoAnswer());
    assert.equal(hook.current.showBack, false, 'the reference solution stays hidden');
  });
});
