import assert from 'node:assert/strict';
import test from 'node:test';
import { loadInteractiveUi } from './helpers/react-harness.mjs';

const ui = await loadInteractiveUi("export { useBoardTimer } from './ui/board/use-board-timer.js'");

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('useBoardTimer single-flight guard drops overlapping start calls while board.timer.start is in flight', async (t) => {
  const calls = [];
  const messages = [];
  let changed = 0;
  let pending = deferred();
  const mutate = (action, args, options) => {
    calls.push({ action, args, options });
    return pending.promise;
  };
  const hook = ui.mountHook(ui.exports.useBoardTimer, {
    mutate,
    say: (msg) => messages.push(msg),
    onBoardChanged: () => { changed += 1; },
  });
  t.after(hook.unmount);

  const card = { id: 'task-1', title: '复习梯度下降' };
  const otherCard = { id: 'task-2', title: '复习线性代数' };

  const first = hook.current.startTimer(card);
  assert.equal(calls.length, 1);

  const overlapFree = hook.current.startFreeFocus('自由专注');
  const overlapBreak = hook.current.startBreak(5);
  const overlapCard = hook.current.startTimer(otherCard);

  assert.equal(calls.length, 1, 'overlapping timer starts must not enqueue extra board.timer.start RPCs');
  assert.equal(await overlapFree, false);
  assert.equal(await overlapBreak, false);
  assert.equal(await overlapCard, false);
  assert.deepEqual(calls[0], {
    action: 'board.timer.start',
    args: { id: 'task-1', mode: 'work' },
    options: { optimistic: false },
  });
  assert.equal(messages.length, 0);
  assert.equal(changed, 0);

  pending.resolve(true);
  assert.equal(await first, true);
  assert.equal(messages.length, 1);
  assert.equal(changed, 1);

  // Once the first start settles, subsequent starts are allowed again and also guard against overlaps.
  pending = deferred();
  const second = hook.current.startFreeFocus('自由专注', { durationMinutes: 20 });
  const overlapAfterFreeCard = hook.current.startTimer(card);
  const overlapAfterFreeBreak = hook.current.startBreak(5);
  assert.equal(calls.length, 2);
  assert.equal(await overlapAfterFreeCard, false);
  assert.equal(await overlapAfterFreeBreak, false);
  assert.deepEqual(calls[1].args, { mode: 'work', cardTitle: '自由专注', durationMinutes: 20 });
  pending.resolve(true);
  assert.equal(await second, true);

  pending = deferred();
  const third = hook.current.startBreak(5);
  const overlapAfterBreakFree = hook.current.startFreeFocus();
  const overlapAfterBreakCard = hook.current.startTimer(card);
  assert.equal(calls.length, 3);
  assert.equal(await overlapAfterBreakFree, false);
  assert.equal(await overlapAfterBreakCard, false);
  assert.equal(calls[2].args.mode, 'break');
  assert.equal(calls[2].args.durationMinutes, 5);
  pending.resolve(true);
  assert.equal(await third, true);
});

test('useBoardTimer releases the single-flight guard after false return or rejection', async (t) => {
  const calls = [];
  let responder = () => Promise.resolve(false);
  const hook = ui.mountHook(ui.exports.useBoardTimer, {
    mutate: (action, args, options) => {
      calls.push({ action, args, options });
      return responder();
    },
  });
  t.after(hook.unmount);

  const card = { id: 'task-1', title: '复习梯度下降' };

  // Returning false (e.g. revision conflict or read-only board) must not wedge the guard.
  const failed = deferred();
  responder = () => failed.promise;
  const first = hook.current.startTimer(card);
  const overlap1 = hook.current.startFreeFocus();
  assert.equal(calls.length, 1);
  assert.equal(await overlap1, false);
  failed.resolve(false);
  assert.equal(await first, false);

  // Rejecting must propagate and still release the guard via finally.
  const boom = new Error('network down');
  const rejected = deferred();
  responder = () => rejected.promise;
  const second = hook.current.startFreeFocus('自由专注');
  const overlap2 = hook.current.startBreak(5);
  assert.equal(calls.length, 2);
  assert.equal(await overlap2, false);
  rejected.reject(boom);
  await assert.rejects(second, /network down/);

  // Subsequent start succeeds normally.
  responder = () => Promise.resolve(true);
  assert.equal(await hook.current.startBreak(5), true);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].args.mode, 'break');
});
