import assert from 'node:assert/strict';
import test from 'node:test';
import { click, loadInteractiveUi } from './helpers/react-harness.mjs';

const ui = await loadInteractiveUi("export { default as TodayTimer, TodayTimerBar } from './ui/board/TodayTimer.jsx'; export { useTimerCompletion } from './ui/board/use-timer-completion.js'");
const timer = { id: 'timer', mode: 'work', cardId: 'task' };
const card = { id: 'task', studyRef: { root: '/my-library', kind: 'deck', id: 'deck' } };
const board = { timer, cards: { task: card } };
const selfCheck = { label: 'Self-check', onClick() {} };
const props = { board, libraryRoot: card.studyRef.root, getSelfCheck: () => selfCheck, onComplete: async () => true };

test('only the recorded work timer can offer a self-check, and its original binding must still be usable', async t => {
  const hook = ui.mountHook(ui.exports.useTimerCompletion, props);
  t.after(hook.unmount);
  assert.equal(await hook.current.onComplete({ ...timer, id: 'stale' }), false);
  await hook.act(() => hook.current.onComplete(timer, 'bar'));
  assert.equal(hook.current.selfCheck, null);

  const idle = { ...board, timer: null };
  hook.rerender({ ...props, board: idle });
  assert.equal(hook.current.completedWork.surface, 'bar');
  assert.equal(hook.current.selfCheck, selfCheck);
  hook.rerender({ ...props, board: idle, getSelfCheck: () => null }); // switched library
  assert.equal(hook.current.selfCheck, null);
  const rebound = { ...card, studyRef: { ...card.studyRef, id: 'another-deck' } };
  hook.rerender({ ...props, board: { ...idle, cards: { task: rebound } } });
  assert.equal(hook.current.selfCheck, null);
  hook.rerender({ ...props, board: { ...idle, cards: {} } });
  assert.equal(hook.current.selfCheck, null);
});

test('a failed timer save can retry, concurrent clicks log once, and a late success cannot restore an old offer', async t => {
  const hook = ui.mountHook(ui.exports.useTimerCompletion, { ...props, onComplete: async () => false });
  t.after(hook.unmount);
  assert.equal(await hook.act(() => hook.current.onComplete(timer)), false);
  assert.equal(hook.current.completedWork, null);

  let finish, requests = 0;
  const response = new Promise(resolve => { finish = resolve; });
  hook.rerender({ ...props, onComplete: () => { requests += 1; return response; } });
  const pending = hook.current.onComplete(timer);
  assert.equal(await hook.current.onComplete(timer, 'bar'), false);
  assert.equal(requests, 1);
  hook.rerender({ ...props, board: { ...board, timer: { ...timer, id: 'next' } } });
  finish(true);
  await hook.act(() => pending);
  hook.rerender({ ...props, board: { ...board, timer: null } });
  assert.equal(hook.current.completedWork, null);
});

test('finishing a break, free focus, or work in a different library cannot offer practice on a later library switch', async () => {
  for (const snap of [{ ...timer, mode: 'break' }, { ...timer, cardId: undefined }, timer]) {
    const hook = ui.mountHook(ui.exports.useTimerCompletion, {
      ...props, libraryRoot: '/other-library', board: { ...board, timer: snap }, getSelfCheck: () => null,
    });
    try {
      await hook.act(() => hook.current.onComplete(snap));
      hook.rerender({ ...props, board: { ...board, timer: null } });
      assert.equal(hook.current.selfCheck, null, 'the original timer cannot offer a self-check after a switch to the linked library');
      assert.equal(Boolean(hook.current.completedWork), snap.mode === 'work');
    } finally {
      hook.unmount();
    }
  }
});

test('only the initiating timer surface offers the recorded work options and practice needs its own click', () => {
  for (const surface of ['panel', 'bar']) {
    const clicks = [];
    const actions = {
      board: { ...board, timer: null }, today: '2026-11-29', nowMs: 0,
      completedWork: { surface }, selfCheck: { label: 'Self-check', onClick: () => clicks.push('practice') },
      onStartBreak: minutes => clicks.push(minutes), dismissCompletion: () => clicks.push('close'),
    };
    const mounted = ui.mount(() => ui.React.createElement(ui.React.Fragment, null,
      ui.React.createElement(ui.exports.TodayTimer, actions), ui.React.createElement(ui.exports.TodayTimerBar, actions)));
    try {
      const containingClass = surface === 'bar' ? 'board-timer-bar--completed' : 'board-timer__idle';
      const area = mounted.find(node => node.props?.className?.split?.(' ').includes(containingClass));
      assert.ok(area);
      const button = (name, zone) => mounted.find(node => node.type === 'button' && mounted.text(node) === name, zone);
      const check = button('Self-check', area);
      assert.ok(check);
      assert.equal(mounted.findAll(node => node.type === 'button' && mounted.text(node) === 'Self-check').length, 1);
      assert.deepEqual(clicks, []);
      click(check);
      click(button('休息 5 分钟', area));
      if (surface === 'bar') click(mounted.find(node => node.type === 'button' && node.props['aria-label'] === '关闭', area));
      assert.deepEqual(clicks, surface === 'bar' ? ['practice', 5, 'close'] : ['practice', 5]);
    } finally {
      mounted.unmount();
    }
  }
});
