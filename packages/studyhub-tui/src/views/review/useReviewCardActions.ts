import { useCallback, useLayoutEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { HostClient, UiLanguage } from '../../types/contracts.js';
import { t, useTuiStore } from '../../state/store.js';
import { getReview, startReview, tryAction, type ReviewRun } from '../../host/sample-actions.js';
import type { LruCache } from '../../render/lru.js';
import {
  currentDeckIdOf,
  reviewEntryKey,
  type CardFeedbackShape,
  type CardTranslation,
  type NormalizedKind,
} from './review-helpers.js';
import { buildGuidedStudyCardContext, type CardGradeResponse } from './review-view-model.js';

export interface UseReviewCardActionsParams {
  host: HostClient;
  lang: UiLanguage;
  notify: (message: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
  refresh: () => Promise<void>;
  applyRun: (next: ReviewRun | null, shouldRefreshSnapshot?: boolean) => void;
  clearDraftTimer: () => void;
  run: ReviewRun | null;
  cardId: string | null;
  deckId: string | null;
  cardKey: string | null;
  entryKey: string;
  kind: NormalizedKind;
  isRubricEligibleKind: boolean;
  revealed: boolean;
  feedback: CardFeedbackShape | null;
  busy: boolean;
  gradingBusy: boolean;
  focusBusy: boolean;
  translating: boolean;
  showTranslation: boolean;
  userAnswerText: string;
  gradeAnswerText: string;
  flagReason: string;
  focusOverrideByCard: Record<string, boolean>;
  canAdjustGrade: boolean;
  canAckCorrection: boolean;
  mountedRef: MutableRefObject<boolean>;
  busyRef: MutableRefObject<boolean>;
  runRef: MutableRefObject<ReviewRun | null>;
  translationCacheRef: MutableRefObject<LruCache<string, CardTranslation>>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  setFlagModalOpen: Dispatch<SetStateAction<boolean>>;
  setFlagReason: Dispatch<SetStateAction<string>>;
  setGradeAdjustModalOpen: Dispatch<SetStateAction<boolean>>;
  setOpenEditing: Dispatch<SetStateAction<boolean>>;
  setFocusOverrideByCard: Dispatch<SetStateAction<Record<string, boolean>>>;
  setFocusBusy: Dispatch<SetStateAction<boolean>>;
  setGradingBusy: Dispatch<SetStateAction<boolean>>;
  setGradeResult: Dispatch<SetStateAction<CardGradeResponse | null>>;
  setGradeError: Dispatch<SetStateAction<string | null>>;
  setShowTranslation: Dispatch<SetStateAction<boolean>>;
  setTranslating: Dispatch<SetStateAction<boolean>>;
}

export function useReviewCardActions(p: UseReviewCardActionsParams) {
  const {
    host,
    lang,
    notify,
    refresh,
    applyRun,
    clearDraftTimer,
    run,
    cardId,
    deckId,
    cardKey,
    entryKey,
    kind,
    isRubricEligibleKind,
    revealed,
    feedback,
    busy,
    gradingBusy,
    focusBusy,
    translating,
    showTranslation,
    userAnswerText,
    gradeAnswerText,
    flagReason,
    focusOverrideByCard,
    canAdjustGrade,
    canAckCorrection,
    mountedRef,
    busyRef,
    runRef,
    translationCacheRef,
    setBusy,
    setFlagModalOpen,
    setFlagReason,
    setGradeAdjustModalOpen,
    setOpenEditing,
    setFocusOverrideByCard,
    setFocusBusy,
    setGradingBusy,
    setGradeResult,
    setGradeError,
    setShowTranslation,
    setTranslating,
  } = p;

  // Monotonic tokens invalidate stale in-flight card actions across rapid card/run switches.
  const translateSeqRef = useRef(0);
  const gradeSeqRef = useRef(0);
  const focusSeqRef = useRef(0);

  useLayoutEffect(() => {
    translateSeqRef.current += 1;
    gradeSeqRef.current += 1;
  }, [entryKey]);

  const isCurrentEntry = useCallback(() => {
    const latestRun = runRef.current;
    return Boolean(
      mountedRef.current && latestRun && !latestRun.complete && !latestRun.closed &&
        reviewEntryKey(latestRun) === entryKey,
    );
  }, [mountedRef, runRef, entryKey]);

  const handleSubmitFlag = useCallback(async () => {
    if (!deckId || !cardId) {
      setFlagModalOpen(false);
      return;
    }
    const res = await tryAction(host, 'card.flag', {
      deckId,
      cardId,
      reason: flagReason.trim() || t(lang, '需复核/待改进', 'Flagged in review'),
    });
    if (!mountedRef.current) return;
    setFlagModalOpen(false);
    setFlagReason('');
    if (res.ok) notify(t(lang, '已标记题目', 'Card flagged'), 'success');
    else notify(res.error?.message || t(lang, '标记失败', 'Flag failed'), 'error');
  }, [deckId, cardId, flagReason, host, lang, notify, mountedRef, setFlagModalOpen, setFlagReason]);

  const handleToggleTranslate = useCallback(async () => {
    if (!run?.card || !cardId || !cardKey || translating) return;
    if (showTranslation) {
      setShowTranslation(false);
      return;
    }
    const cached = translationCacheRef.current.get(cardKey);
    if (cached) {
      setShowTranslation(true);
      return;
    }
    const seq = ++translateSeqRef.current;
    setTranslating(true);
    const res = await tryAction<{ translation?: CardTranslation | null }>(host, 'card.translate', {
      ...(deckId ? { deckId } : {}),
      cardId,
    });
    if (translateSeqRef.current !== seq || !isCurrentEntry()) return;
    setTranslating(false);
    if (res.ok && res.value?.translation) {
      translationCacheRef.current.set(cardKey, res.value.translation);
      setShowTranslation(true);
      return;
    }
    notify(
      res.error?.message ||
        t(lang, '翻译失败：请先在设置中配置可用模型', 'Translation unavailable: configure a model in Settings'),
      'warning',
    );
  }, [
    run,
    cardId,
    deckId,
    cardKey,
    translating,
    showTranslation,
    host,
    notify,
    lang,
    isCurrentEntry,
    translationCacheRef,
    setShowTranslation,
    setTranslating,
  ]);

  const handleRubricGrade = useCallback(async () => {
    if (!run?.id || !cardId || busyRef.current || busy || gradingBusy || !isRubricEligibleKind) return;
    clearDraftTimer();
    const answer = gradeAnswerText;
    if (!answer) {
      notify(
        t(lang, '请先按 [i] 输入作答后再按 [G] AI 评分', 'Press [i] to type your answer before [G] AI rubric grading'),
        'warning',
      );
      return;
    }
    const runAtStart = run.id;
    const seq = ++gradeSeqRef.current;
    const isStillCurrent = () => gradeSeqRef.current === seq && isCurrentEntry();

    setGradingBusy(true);
    setGradeError(null);
    const res = await tryAction<CardGradeResponse>(host, 'card.grade', {
      cardId,
      ...(deckId ? { deckId } : {}),
      answer,
      runId: runAtStart,
      language: lang,
    });
    if (!isStillCurrent()) return;
    setGradingBusy(false);
    if (!res.ok || !res.value) {
      const msg = res.error?.message || t(lang, 'AI 按标准批改失败', 'AI rubric grading failed');
      setGradeError(msg);
      notify(msg, 'warning');
      return;
    }
    setGradeResult(res.value);
    setOpenEditing(false);
    const scoreTotal = res.value.total ?? res.value.rubric?.total ?? 0;
    const scoreMax = res.value.max ?? res.value.rubric?.max ?? 0;
    notify(
      res.value.message ||
        t(lang, `AI 批改完成：${scoreTotal}/${scoreMax} 分`, `AI grading complete: ${scoreTotal}/${scoreMax} marks`),
      'success',
    );
    try {
      const refreshed = await getReview(host, runAtStart);
      if (!isStillCurrent()) return;
      applyRun(refreshed, true);
    } catch {
      // Keep local gradeResult displayed even if run refresh fails
    }
  }, [
    run,
    cardId,
    deckId,
    busyRef,
    busy,
    gradingBusy,
    isRubricEligibleKind,
    clearDraftTimer,
    gradeAnswerText,
    host,
    lang,
    notify,
    applyRun,
    isCurrentEntry,
    setGradingBusy,
    setGradeError,
    setGradeResult,
    setOpenEditing,
  ]);

  const handleToggleFocus = useCallback(async () => {
    if (!run?.id || !cardId || !cardKey || focusBusy) return;
    const runIdAtStart = run.id;
    const seq = ++focusSeqRef.current;
    setFocusBusy(true);
    const res = await tryAction<{ ok?: boolean; focus?: boolean }>(host, 'card.focus', {
      ...(deckId ? { deckId } : {}),
      cardId,
    });
    if (!mountedRef.current || focusSeqRef.current !== seq) return;
    setFocusBusy(false);
    if (!res.ok) {
      if (isCurrentEntry()) notify(res.error?.message || t(lang, '切换重点标记失败', 'Failed to toggle focus'), 'error');
      return;
    }
    const nextFocus =
      typeof res.value?.focus === 'boolean'
        ? res.value.focus
        : !(focusOverrideByCard[cardKey] ?? Boolean(run.card?.focus));
    // The write succeeded even if the user moved. Keep the result on the original card.
    setFocusOverrideByCard((prev) => ({ ...prev, [cardKey]: nextFocus }));
    void refresh();
    if (!isCurrentEntry()) return;
    notify(
      nextFocus
        ? t(lang, '已标为考纲重点（优先安排复习）', 'Marked as Focus (priority review)')
        : t(lang, '已取消考纲重点标记', 'Removed Focus mark'),
      'success',
    );
    const beforeRefresh = runRef.current;
    try {
      const refreshed = await getReview(host, runIdAtStart);
      if (focusSeqRef.current === seq && runRef.current === beforeRefresh && isCurrentEntry()) {
        applyRun(refreshed);
      }
    } catch {
      // Local focusOverrideByCard keeps badge accurate even if getReview fails
    }
  }, [
    run,
    cardId,
    deckId,
    cardKey,
    focusBusy,
    host,
    notify,
    lang,
    focusOverrideByCard,
    refresh,
    applyRun,
    mountedRef,
    runRef,
    isCurrentEntry,
    setFocusBusy,
    setFocusOverrideByCard,
  ]);

  const handleAdjustGrade = useCallback(
    async (grade: number) => {
      if (!run?.id || !cardId || busyRef.current || busy || !canAdjustGrade) return;
      const runIdAtStart = run.id;
      busyRef.current = true;
      setBusy(true);
      try {
        const res = await tryAction<ReviewRun>(host, 'review.grade.adjust', {
          runId: runIdAtStart,
          entryIndex: run.index,
          cardId,
          grade,
        });
        if (!mountedRef.current || runRef.current?.id !== runIdAtStart) return;
        if (!res.ok || !res.value) {
          notify(res.error?.message || t(lang, '调整评分失败', 'Failed to adjust grade'), 'error');
          return;
        }
        setGradeAdjustModalOpen(false);
        setGradeResult(null);
        applyRun(res.value, true);
        notify(t(lang, `已将 AI 评分调整为 ${grade}`, `Adjusted AI grade to ${grade}`), 'success');
      } finally {
        busyRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    },
    [
      run,
      cardId,
      busy,
      canAdjustGrade,
      host,
      applyRun,
      notify,
      lang,
      busyRef,
      mountedRef,
      runRef,
      setBusy,
      setGradeAdjustModalOpen,
      setGradeResult,
    ],
  );

  const handleAckCorrection = useCallback(async () => {
    if (!run?.id || !cardId || busyRef.current || busy || !canAckCorrection) return;
    const runIdAtStart = run.id;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await tryAction<ReviewRun>(host, 'review.correction.ack', {
        runId: runIdAtStart,
        entryIndex: run.index,
        cardId,
      });
      if (!mountedRef.current || runRef.current?.id !== runIdAtStart) return;
      if (!res.ok || !res.value) {
        notify(res.error?.message || t(lang, '确认订正失败', 'Failed to acknowledge correction'), 'error');
        return;
      }
      applyRun(res.value, true);
      notify(t(lang, '已确认订正并加入本轮重练', 'Correction acknowledged and queued for retry'), 'success');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [run, cardId, busy, canAckCorrection, host, applyRun, notify, lang, busyRef, mountedRef, runRef, setBusy]);

  const handleRedoCard = useCallback(async () => {
    if (!run || !cardId || busyRef.current || busy) return;
    if (!revealed && !feedback) {
      notify(t(lang, '请先作答或翻看答案后再重做本题', 'Answer or reveal first to redo this card'), 'info');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const nextRun = await startReview(host, {
        mode: 'path',
        scope: [{ deckId: currentDeckIdOf(run) ?? '', cardId }],
        fresh: true,
      });
      if (!mountedRef.current) return;
      applyRun(nextRun, true);
      notify(t(lang, '已重做当前题目', 'Restarted current card'), 'info');
    } catch (err) {
      if (!mountedRef.current) return;
      notify(err instanceof Error ? err.message : t(lang, '重做题目失败', 'Failed to redo card'), 'error');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }, [run, cardId, busy, revealed, feedback, host, applyRun, notify, lang, busyRef, mountedRef, setBusy]);

  const openGuidedStudy = useCallback(
    (opts?: { focused?: boolean; extra?: { isWrong?: boolean; revealed?: boolean } }) => {
      if (!run) return;
      const store = useTuiStore.getState();
      store.openAssistant({
        tab: 'guided',
        stage: 'question',
        focused: opts?.focused ?? true,
        cardContext: buildGuidedStudyCardContext({
          prevCtx: store.assistantCardContext,
          run,
          cardId,
          userAnswer: userAnswerText,
          kind,
          extra: opts?.extra,
        }),
      });
    },
    [run, cardId, userAnswerText, kind],
  );

  return {
    handleSubmitFlag,
    handleToggleTranslate,
    handleRubricGrade,
    handleToggleFocus,
    handleAdjustGrade,
    handleAckCorrection,
    handleRedoCard,
    openGuidedStudy,
  };
}
