import { normalizeLearner } from '../../learner.js';

/** Minimal state fields required for the coach status badge without copying the whole library. */
export const COACH_STATUS_FIELDS = Object.freeze(['learner', 'prepared']);

function isCompleteLearner(learner) {
  return Boolean(
    learner?.consent
    && learner.signals
    && learner.levels
    && typeof learner.goal === 'string'
    && Array.isArray(learner.preferences)
    && Array.isArray(learner.bullets),
  );
}

/** Lightweight read projection of recent coach task activity for snapshot fingerprinting. */
export function coachActivityOf({ root, workOwner, coachTasks, prepPending }) {
  return [
    (coachTasks.get(root) || []).slice(-5).map(task => [task.id, task.status]),
    prepPending.get(workOwner)?.targets.length || 0,
  ];
}

function variantStatesOf(prepared, tasks, workOwner, prepPending) {
  const prep = tasks.filter(task => task.kind === 'prep');
  const readyRows = prepared.filter(item => item.status === 'ready');
  const readyIds = new Set(readyRows.map(item => item.originCardId));
  const pending = prepPending.get(workOwner)?.targets || [];
  const preparing = new Set([
    ...pending.map(item => item.cardId),
    ...prep.filter(task => task.status === 'running').flatMap(task => task.cardIds || []),
  ]);
  const latest = new Map();
  for (const task of prep) for (const cardId of task.cardIds || []) latest.set(cardId, task);
  const failedCards = [];
  for (const [cardId, task] of latest) {
    if (task.status === 'running' || preparing.has(cardId) || readyIds.has(cardId)) continue;
    if (prepared.some(item => item.originCardId === cardId && item.createdAt >= task.startedAt)) continue;
    failedCards.push({
      cardId,
      message: task.status === 'failed' || !/^备好/.test(task.message || '')
        ? task.message || '没有写出通过校验的变式'
        : '这道题没有写出通过校验的变式，已跳过',
    });
  }
  return {
    preparingCards: [...preparing],
    readyCards: readyRows.map(item => ({
      id: item.id,
      originDeckId: item.originDeckId,
      originCardId: item.originCardId,
      reason: item.reason,
      prompt: item.card.prompt,
    })),
    failedCards,
  };
}

/** Pure read projection of coach status, shared between runtime fast-path and coach worker. */
export function coachStatusOf(state, { root, workOwner, enabled, coachTasks, prepPending }) {
  const learner = isCompleteLearner(state?.learner) ? state.learner : normalizeLearner(state?.learner);
  const prepared = Array.isArray(state?.prepared) ? state.prepared : [];
  const tasks = coachTasks.get(root) || [];
  return {
    enabled: Boolean(enabled),
    consent: learner.consent.prep,
    goal: learner.goal,
    ready: prepared.filter(item => item.status === 'ready').length,
    preparing: tasks.some(task => task.kind === 'prep' && task.status === 'running') || Boolean(prepPending.get(workOwner)?.targets.length),
    ...variantStatesOf(prepared, tasks, workOwner, prepPending),
    tasks: tasks.slice(-5).map(({ id, kind, label, status, message, cardId, cardIds, finishedAt }) => ({
      id,
      kind,
      label,
      status,
      message,
      cardId,
      ...(cardIds ? { cardIds } : {}),
      finishedAt,
    })),
  };
}
