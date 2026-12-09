import { useCallback, useRef } from 'react';
import { ui, uiFormat } from '../i18n.js';
import { localDate } from '../../lib/contracts/board.js';

/**
 * Shared focus timer controls backed by `board.timer.*` mutations.
 * Reused by `ui/Board.jsx` and `ui/review/ReviewFocusPill.jsx` so starting,
 * pausing, resuming, cancelling, completing, or updating duration prefs stays
 * synced with `board.json` and logs work sessions into `board.timeLog`.
 */
export function useBoardTimer({ mutate, today: todayProp, say, onBoardChanged } = {}) {
  const startingRef = useRef(false);
  const run = useCallback(
    (action, args, options) => (mutate ? mutate(action, args, options) : Promise.resolve(false)),
    [mutate],
  );

  // Single-flight guard for `board.timer.start` so an overlapping click (e.g. idle
  // "fullscreen free focus" while a card start RPC is still in flight) cannot queue
  // a second start that silently overwrites the card timer on the server.
  const runStart = useCallback(async (args, onSuccess) => {
    if (startingRef.current) return false;
    startingRef.current = true;
    try {
      const ok = await run('board.timer.start', args, { optimistic: false });
      if (ok) onSuccess?.();
      return ok;
    } finally {
      startingRef.current = false;
    }
  }, [run]);

  const startTimer = useCallback(async (card) => runStart(
    { id: card.id, mode: 'work' },
    () => {
      say?.(uiFormat('已开始专注：{0}', [card.title]));
      onBoardChanged?.();
    },
  ), [runStart, say, onBoardChanged]);

  const startFreeFocus = useCallback(async (title, options = {}) => {
    const focusTitle = typeof title === 'string' && title.trim() ? title.trim() : ui('自由专注');
    const durationMinutes = Number.isInteger(options?.durationMinutes) ? options.durationMinutes : undefined;
    return runStart(
      {
        mode: 'work',
        cardTitle: focusTitle,
        ...(durationMinutes !== undefined ? { durationMinutes } : {}),
      },
      () => {
        say?.(uiFormat('已开始专注：{0}', [focusTitle]));
        onBoardChanged?.();
      },
    );
  }, [runStart, say, onBoardChanged]);

  const startBreak = useCallback(async (durationMinutes) => runStart(
    {
      mode: 'break',
      cardTitle: ui('休息片刻'),
      ...(Number.isInteger(durationMinutes) ? { durationMinutes } : {}),
    },
    () => {
      say?.(Number.isInteger(durationMinutes) ? uiFormat('已开始休息 {0} 分钟', [durationMinutes]) : ui('休息片刻'));
    },
  ), [runStart, say]);

  const pauseTimer = useCallback(async () => {
    const ok = await run('board.timer.pause', {});
    if (ok) say?.(ui('已暂停专注'));
    return ok;
  }, [run, say]);

  const resumeTimer = useCallback(async () => {
    const ok = await run('board.timer.resume', {});
    if (ok) say?.(ui('继续专注'));
    return ok;
  }, [run, say]);

  const cancelTimer = useCallback(async () => {
    const ok = await run('board.timer.cancel', {});
    if (ok) say?.(ui('已放弃本次计时'));
    return ok;
  }, [run, say]);

  const completeTimer = useCallback(async (snap) => {
    const isWork = snap?.mode === 'work';
    const mins = snap?.loggedMinutes;
    const title = snap?.cardTitle || '';
    const date = todayProp || localDate();
    const ok = await run('board.timer.complete', {
      ...(snap?.id ? { timerId: snap.id } : {}),
      ...(isWork && Number.isInteger(mins) ? { minutes: mins, date } : {}),
    }, { optimistic: false });
    if (ok) {
      onBoardChanged?.();
      say?.(isWork ? uiFormat('已记录专注 {0} 分钟：{1}', [mins, title]) : ui('休息已结束'));
    }
    return ok;
  }, [run, todayProp, say, onBoardChanged]);

  const saveTimerPrefs = useCallback(async (prefs) => {
    const ok = await run('board.timer.prefs', prefs);
    if (ok) say?.(ui('已保存计时设置'));
    return ok;
  }, [run, say]);

  return {
    startTimer,
    startFreeFocus,
    startBreak,
    pauseTimer,
    resumeTimer,
    cancelTimer,
    completeTimer,
    saveTimerPrefs,
  };
}
