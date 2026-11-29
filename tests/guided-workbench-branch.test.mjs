/* #1449 item 3 on the guided workbench: a side question leaves by 回到原题, the workbench follows the session to a side question the main chat
   opened, and the way back shows the original question. Fakes only; the workbench is mounted and its buttons are pressed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const m = await loadInteractiveUi(`
  export { default as GuidedStudyWorkbench } from './ui/guided-study/GuidedStudyWorkbench.jsx';
  export { useGuidedBranch, inGuidedBranch } from './ui/guided-study/use-guided-branch.js';
  export { setUiLanguage } from './ui/i18n.js';
`);
const h = m.React.createElement, noop = () => {};
m.exports.setUiLanguage('zh');

const session = (extra = {}) => ({ id: 's1', courseId: 'C', status: 'active', goal: { title: 'Goal' }, focus: { kind: 'card', id: 'q2', deckId: 'd', runId: 'branch' },
  returnPath: [{ kind: 'card', cardId: 'q1', deckId: 'd', runId: 'main' }], ...extra });
const choiceRun = (extra = {}) => ({ id: 'branch', deckId: 'd', mode: 'path', index: 0, revealed: false, feedback: null,
  card: { id: 'q2', kind: 'quiz', prompt: 'Pick one', options: [{ id: 'a', text: 'yes' }, { id: 'b', text: 'no' }] }, ...extra });

const mountWorkbench = (props) => m.mount(() => h(m.exports.GuidedStudyWorkbench, { modelReady: true, ...props }));
const buttons = (mounted) => mounted.findAll((node) => node.type === 'button');
const labelled = (mounted, label) => buttons(mounted).filter((node) => textOf(node).includes(label));

test('an answered side question offers 回到原题, which leaves it for the original question; elsewhere the button is 下一题', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    const answered = choiceRun({ feedback: { correct: true, selected: ['a'] } });
    const inBranch = mountWorkbench({ session: session(), run: answered, onNext: () => calls.push('next'), onReturnToOriginal: () => calls.push('return') });
    assert.equal(labelled(inBranch, '下一题').length, 0, 'a side question does not run on to a next question of its own');
    const back = labelled(inBranch, '回到原题');
    assert.equal(back.length, 1);
    click(back[0]);
    assert.deepEqual(calls, ['return']);
    const plain = mountWorkbench({ session: session({ returnPath: [] }), run: answered, onNext: () => calls.push('next'), onReturnToOriginal: () => calls.push('return') });
    assert.equal(labelled(plain, '回到原题').length, 0);
    click(labelled(plain, '下一题')[0]);
    assert.deepEqual(calls, ['return', 'next']);
  });
});

test('a side question that is not answered can still be left', async () => {
  await withBrowserGlobals(async () => {
    const calls = [];
    const open = mountWorkbench({ session: session(), run: choiceRun(), onAnswer: noop, onReturnToOriginal: () => calls.push('return') });
    assert.equal(labelled(open, '提交答案').length, 1, 'it is still answered on its options');
    click(labelled(open, '回到原题')[0]);
    assert.deepEqual(calls, ['return']);
    const own = mountWorkbench({ session: session(), run: choiceRun({ id: 'main' }), onAnswer: noop, onReturnToOriginal: () => calls.push('x') });
    assert.equal(labelled(own, '回到原题').length, 0, 'the original question has nowhere to return to');
  });
});

test('inGuidedBranch: only the round the session is on, with somewhere to return to', () => {
  const { inGuidedBranch } = m.exports;
  assert.equal(inGuidedBranch(session(), { id: 'branch' }), true);
  assert.equal(inGuidedBranch(session(), { id: 'main' }), false);
  assert.equal(inGuidedBranch(session({ returnPath: [] }), { id: 'branch' }), false);
  assert.equal(inGuidedBranch(null, { id: 'branch' }), false);
});

/* ── following the session's focus, and the way back ── */
const flush = async (hook) => { await hook.flush(5); await new Promise((done) => setTimeout(done, 0)); await hook.flush(5); };
const branchHook = (props) => m.mountHook(m.exports.useGuidedBranch, props);

test('the workbench follows the session to a side question the main chat opened, once', async () => {
  const reads = [], entered = [];
  const call = async (action, args) => { reads.push([action, args.runId]); return { id: args.runId, closed: false, card: { id: 'q2' } }; };
  const enterRun = (next, ...rest) => entered.push([next.id, rest]);
  const props = (focusRunId, run) => ({ session: { id: 's1', focus: { kind: 'card', id: 'x', runId: focusRunId }, returnPath: [] }, run, call, act: noop, enterRun, setSession: noop, refresh: noop, clearRun: noop });
  // What is on screen when the workbench first reads the session is the learner's own pick: left alone.
  const hook = branchHook(props('main', { id: 'picked' }));
  await flush(hook);
  assert.deepEqual(reads, []);
  // The main chat opens a side question: the session's focus moves to its round.
  hook.rerender(props('branch', { id: 'picked' }));
  await flush(hook);
  assert.deepEqual(reads, [['review.get', 'branch']]);
  assert.equal(entered.length, 1);
  assert.equal(entered[0][0], 'branch');
  assert.deepEqual(entered[0][1], [undefined, false, { stayOnGuided: true }], 'it stays on the guided page');
  // The same focus read again does not fetch again; neither does a round already on screen.
  hook.rerender(props('branch', { id: 'branch' }));
  hook.rerender(props('branch', { id: 'branch' }));
  await flush(hook);
  assert.equal(reads.length, 1);
  hook.unmount();
});

test('a workbench opened with nothing on screen takes the session round', async () => {
  const reads = [], entered = [];
  const call = async (action, args) => { reads.push(args.runId); return { id: args.runId, closed: false }; };
  const hook = branchHook({ session: { id: 's1', focus: { kind: 'card', id: 'x', runId: 'main' }, returnPath: [] }, run: null, call, act: noop,
    enterRun: (next) => entered.push(next.id), setSession: noop, refresh: noop, clearRun: noop });
  await flush(hook);
  assert.deepEqual(entered, ['main']);
  hook.unmount();
});

test('refreshing the request while a round is loading follows the current reply', async () => {
  const oldRead = Promise.withResolvers(), currentRead = Promise.withResolvers(), entered = [];
  const props = { session: session(), run: null, call: () => oldRead.promise, enterRun: (next) => entered.push(next.card.id) };
  const hook = branchHook(props);
  try {
    await hook.flush(5);
    hook.rerender({ ...props, call: () => currentRead.promise });
    await hook.flush(5);
    oldRead.resolve({ id: 'branch', card: { id: 'obsolete' } });
    currentRead.resolve({ id: 'branch', card: { id: 'current' } });
    await flush(hook);
    assert.deepEqual(entered, ['current']);
  } finally {
    oldRead.resolve(null);
    currentRead.resolve(null);
    hook.unmount();
  }
});

test('the way back returns the session to the original round and shows it; an ended original is opened afresh from its question', async () => {
  const entered = [], sessions = [], started = [];
  let originalClosed = false;
  const call = async (action, args) => {
    if (action === 'review.get') return { id: args.runId, closed: originalClosed };
    started.push(args);
    return { id: 'fresh', closed: false };
  };
  const act = async (action, args, after) => {
    assert.equal(action, 'study.branch.return');
    assert.deepEqual(args, { sessionId: 's1' });
    await after({ session: { id: 's1', returnPath: [], focus: { runId: 'main' } }, returnedTo: { runId: 'main', deckId: 'd', cardId: 'q1' } });
  };
  const base = { session: session(), run: { id: 'branch' }, call, act, enterRun: (next, input, moved, options) => entered.push([next.id, moved, options]),
    setSession: (value) => sessions.push(value.id), refresh: noop, clearRun: () => entered.push('cleared') };
  const hook = branchHook(base);
  await hook.current.returnToOriginal();
  assert.deepEqual(entered, [['main', true, { stayOnGuided: true }]]);
  assert.deepEqual(sessions, ['s1']);
  originalClosed = true;
  await hook.current.returnToOriginal();
  assert.deepEqual(started, [{ mode: 'path', scope: [{ deckId: 'd', cardId: 'q1' }] }]);
  assert.deepEqual(entered.at(-1), ['fresh', true, { stayOnGuided: true }]);
  hook.unmount();
});

test('the way back reads in English too', async () => {
  await withBrowserGlobals(async () => {
    m.exports.setUiLanguage('en');
    try {
      const mounted = mountWorkbench({ session: session(), run: choiceRun({ feedback: { correct: true, selected: ['a'] } }), onNext: noop, onReturnToOriginal: noop });
      assert.equal(labelled(mounted, 'Return to original question').length, 1);
      assert.doesNotMatch(mounted.text(), /回到原题/);
    } finally { m.exports.setUiLanguage('zh'); }
  });
});
