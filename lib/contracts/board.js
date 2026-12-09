/* Board projections and optimistic actions shared with the library and Study Board host. */
export {
  ACTUAL_MINUTES_MAX, CHECKLIST_MAX_ITEMS, CHECKLIST_MAX_TEXT, TIMER_BREAK_MAX, TIMER_WORK_MAX, TODAY_LANES,
  applyBoardAction, cardActualMinutes, cardTodaySource, checklistProgress, dayInTimeZone, doneToggleTarget, dueState,
  dueSummary, filterCards, isFiltering, isMeaningfulTitle, isMemoCard, labelCounts, labelHue, localDate, locateCard,
  memoBody, normalizeBoardRoot, recentLocalDays, resolveTimerPrefs, selectTodayBoard, selectTodayMemos,
  selectTodayTimeLog, splitMemoDraft, summarizeFocusDuration, taskCardCount, timerSnapshot,
} from '../board-model.js';
export { isBoardBindingTarget } from '../contexts/system/board-study-targets.js';
