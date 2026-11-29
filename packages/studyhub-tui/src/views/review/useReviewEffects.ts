import { useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ReviewRun } from '../../host/sample-actions.js';
import type { StudySnapshot, UiLanguage } from '../../types/contracts.js';
import { useTuiStore } from '../../state/store.js';
import { buildReviewWindowTitle, writeTerminalTitle } from '../../render/terminal-title.js';
import {
  currentDeckIdOf,
  extractUserAnswerText,
  reviewEntryKey,
  type CardFeedbackShape,
  type CardSolutionShape,
  type NormalizedKind,
} from './review-helpers.js';
import { shouldScheduleStuckNudge } from './stuck-nudge.js';
import {
  buildWrongStreakBanner,
  createWrongStreakState,
  recordReviewOutcome,
  shouldTriggerWrongStreakNudge,
  type WrongStreakState,
} from './wrong-streak-nudge.js';
import { buildFatigueNudgeBanner, shouldShowFatigueNudge } from './fatigue-nudge.js';
import { buildAssistantCardContextPayload } from './review-view-model.js';

export interface UseReviewEffectsParams {
  run: ReviewRun | null;
  cardId: string | null;
  cardKey: string | null;
  entryKey: string;
  kind: NormalizedKind;
  isFinished: boolean;
  hasActiveRound: boolean;
  revealed: boolean;
  feedback: CardFeedbackShape | null;
  solution: CardSolutionShape | null;
  hasCitation: boolean;
  canCoachNudge: boolean;
  nudgeModalOpen: boolean;
  setNudgeModalOpen: Dispatch<SetStateAction<boolean>>;
  proactiveHints: boolean;
  isActive: boolean;
  clozeEditing: boolean;
  openEditing: boolean;
  cardScopeActive: boolean;
  selectedIds: string[];
  clozeInputs: Record<string, string>;
  openDraft: string;
  lang: UiLanguage;
  asciiMode: boolean;
  stuckActivityTick: number;
  stuckNudgeDelayMs: number;
  sources?: StudySnapshot['sources'];
  mountedRef: MutableRefObject<boolean>;
  runRef: MutableRefObject<ReviewRun | null>;
  setStuckNudgeVisible: Dispatch<SetStateAction<boolean>>;
  setWrongStreakBanner: Dispatch<SetStateAction<string | null>>;
  setFatigueBanner: Dispatch<SetStateAction<string | null>>;
}

export function useReviewEffects(p: UseReviewEffectsParams): void {
  const {
    run,
    cardId,
    cardKey,
    entryKey,
    kind,
    isFinished,
    hasActiveRound,
    revealed,
    feedback,
    solution,
    hasCitation,
    canCoachNudge,
    nudgeModalOpen,
    setNudgeModalOpen,
    proactiveHints,
    isActive,
    clozeEditing,
    openEditing,
    cardScopeActive,
    selectedIds,
    clozeInputs,
    openDraft,
    lang,
    asciiMode,
    stuckActivityTick,
    stuckNudgeDelayMs,
    sources,
    mountedRef,
    runRef,
    setStuckNudgeVisible,
    setWrongStreakBanner,
    setFatigueBanner,
  } = p;

  const nudgedCardKeysRef = useRef<Set<string>>(new Set());
  const roundNudgeCountRef = useRef(0);
  const lastNudgeAtRef = useRef<number | null>(null);
  const wrongStreakRef = useRef<WrongStreakState>(createWrongStreakState());
  const fatigueShownRef = useRef(false);

  // Guard quit while an active review round is open
  useEffect(() => {
    if (!hasActiveRound) return undefined;
    return useTuiStore.getState().registerQuitGuard(() => {
      useTuiStore.getState().setQuitConfirmOpen(true);
      return true;
    });
  }, [hasActiveRound]);

  // Auto-close coach nudge modal when card no longer qualifies
  useEffect(() => {
    if (!canCoachNudge && nudgeModalOpen) {
      setNudgeModalOpen(false);
    }
  }, [canCoachNudge, nudgeModalOpen, setNudgeModalOpen]);

  // Clear inline proactive banners when moving to another card
  useEffect(() => {
    setStuckNudgeVisible(false);
    setWrongStreakBanner(null);
    setFatigueBanner(null);
  }, [entryKey, setStuckNudgeVisible, setWrongStreakBanner, setFatigueBanner]);

  // Round 95 Track D9: Proactive pacing fatigue rest suggestion (>= 25 answered, max 1/round)
  useEffect(() => {
    const answeredInRound = Number(run?.answered ?? 0) || 0;
    if (
      shouldShowFatigueNudge({
        enabled: proactiveHints,
        isActive,
        isEditing: clozeEditing || openEditing,
        anyModalOpen: !cardScopeActive,
        answeredInRound,
        alreadyShownInRound: fatigueShownRef.current,
      })
    ) {
      fatigueShownRef.current = true;
      setFatigueBanner(buildFatigueNudgeBanner(answeredInRound, lang, asciiMode));
    }
  }, [run?.answered, proactiveHints, isActive, clozeEditing, openEditing, cardScopeActive, lang, asciiMode, setFatigueBanner]);

  // Round 86 Track D3: Proactive 3-wrong streak attribution banner
  useEffect(() => {
    if (!cardId || !feedback) return;
    const rawCardDeckId = (run?.card as { deckId?: unknown } | null | undefined)?.deckId;
    const rawEntryDeckId = (run?.entry as { deckId?: unknown } | null | undefined)?.deckId;
    const deckId =
      (typeof rawCardDeckId === 'string' && rawCardDeckId ? rawCardDeckId : undefined) ??
      (typeof rawEntryDeckId === 'string' && rawEntryDeckId ? rawEntryDeckId : undefined) ??
      currentDeckIdOf(run) ??
      undefined;
    const next = recordReviewOutcome(wrongStreakRef.current, {
      ...(deckId ? { deckId } : {}),
      cardId,
      prompt: String(run?.card?.prompt || ''),
      userAnswer: extractUserAnswerText(run, kind, selectedIds, clozeInputs, openDraft, lang),
      topic: typeof run?.card?.topic === 'string' ? run.card.topic : undefined,
      correct: feedback.correct,
      grade: feedback.grade,
    });
    wrongStreakRef.current = next;
    if (
      shouldTriggerWrongStreakNudge({
        enabled: proactiveHints,
        isActive,
        isEditing: clozeEditing || openEditing,
        anyModalOpen: !cardScopeActive,
        state: next,
      })
    ) {
      wrongStreakRef.current = {
        recentWrong: [],
        roundNudgeCount: next.roundNudgeCount + 1,
        lastNudgeAt: Date.now(),
      };
      setWrongStreakBanner(buildWrongStreakBanner(next.recentWrong, lang, asciiMode));
    }
  }, [
    cardId,
    feedback,
    proactiveHints,
    isActive,
    clozeEditing,
    openEditing,
    cardScopeActive,
    run,
    kind,
    selectedIds,
    clozeInputs,
    openDraft,
    lang,
    asciiMode,
    setWrongStreakBanner,
  ]);

  // Round 83 Track D1: Proactive 20s stuck nudge (one-shot, never interrupts typing)
  useEffect(() => {
    if (
      !cardKey || isFinished ||
      !shouldScheduleStuckNudge({
        enabled: proactiveHints,
        isActive,
        revealed,
        hasFeedback: Boolean(feedback),
        isEditing: clozeEditing || openEditing,
        anyModalOpen: !cardScopeActive,
        cardId: cardKey,
        nudgedCardIds: nudgedCardKeysRef.current,
        roundNudgeCount: roundNudgeCountRef.current,
        lastNudgeAt: lastNudgeAtRef.current,
      })
    ) {
      return undefined;
    }
    const timer = setTimeout(() => {
      const latestRun = runRef.current;
      if (!mountedRef.current || latestRun?.complete || latestRun?.closed || reviewEntryKey(latestRun) !== entryKey) return;
      nudgedCardKeysRef.current.add(cardKey);
      roundNudgeCountRef.current += 1;
      lastNudgeAtRef.current = Date.now();
      setStuckNudgeVisible(true);
    }, Math.max(10, stuckNudgeDelayMs));
    return () => clearTimeout(timer);
  }, [
    proactiveHints,
    isActive,
    revealed,
    feedback,
    clozeEditing,
    openEditing,
    cardScopeActive,
    isFinished,
    cardKey,
    entryKey,
    stuckActivityTick,
    stuckNudgeDelayMs,
    mountedRef,
    runRef,
    setStuckNudgeVisible,
  ]);

  // Round 87 Track C4: OSC 2 terminal window title with live review progress
  useEffect(() => {
    if (!run || isFinished) return undefined;
    const total = Math.max(1, Number(run.total || run.navigation?.length || 1));
    const at = Math.min(total, Number(run.position?.at ?? run.index + 1) || 1);
    writeTerminalTitle(
      buildReviewWindowTitle({ at, total, title: typeof run.title === 'string' ? run.title : undefined, lang }),
      { asciiMode },
    );
    return undefined;
  }, [run, isFinished, lang, asciiMode]);

  useEffect(() => () => {
    writeTerminalTitle('StudyHub', { asciiMode });
  }, [asciiMode]);

  // Sync rich current card context into persistent AI Assistant (#1315/#1319/#1445)
  useEffect(() => {
    if (!run || !cardId || isFinished) return;
    useTuiStore.getState().setAssistantCardContext(
      buildAssistantCardContextPayload({
        run,
        cardId,
        kind,
        selectedIds,
        clozeInputs,
        openDraft,
        feedback,
        revealed,
        hasCitation,
        lang,
        solution,
        sources,
      }),
    );
  }, [
    run,
    cardId,
    isFinished,
    kind,
    selectedIds,
    clozeInputs,
    openDraft,
    feedback,
    revealed,
    hasCitation,
    lang,
    solution,
    sources,
  ]);
}
