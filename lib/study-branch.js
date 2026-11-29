import { id as defaultId } from './util.js';
import { MAX_RETURN_DEPTH } from './study-session.js';
import { optionOrder } from './domain.js';
import { scopeKey } from './mastery.js';

/**
 * Opens a branch question (prerequisite, contrast, or variation) with isolated run and return path.
 */
export function openBranchCard(state, { sessionId, targetDeckId, targetCardId, reason = '', branchKind = 'prerequisite' }, now = Date.now()) {
  const session = state.studySessions?.find((s) => s.id === sessionId);
  if (!session) throw new Error(`StudySession not found: ${sessionId}`);

  session.returnPath ||= [];
  if (session.returnPath.length >= MAX_RETURN_DEPTH) {
    const err = new Error(`Branch return path exceeded maximum depth of ${MAX_RETURN_DEPTH}`);
    err.code = 'study-return-path-overflow';
    throw err;
  }

  // Find target deck and card
  const deck = state.decks?.find((d) => d.id === targetDeckId);
  const card = deck?.cards?.find((c) => c.id === targetCardId);
  if (!deck || !card) throw new Error(`Target card ${targetCardId} in deck ${targetDeckId} not found`);

  // Record current focus onto returnPath
  if (session.focus) {
    const parentRun = state.runs?.find((r) => r.id === session.focus.runId);
    const parentDeck = state.decks?.find((d) => d.id === session.focus.deckId);
    const parentCard = parentDeck?.cards?.find((c) => c.id === session.focus.id) ||
      state.decks?.flatMap((d) => d.cards || []).find((c) => c.id === session.focus.id);
    session.returnPath.push({
      kind: 'card',
      runId: session.focus.runId || null,
      deckId: session.focus.deckId || null,
      cardId: session.focus.id,
      digest: session.focus.digest || parentCard?.digest || null,
      revision: session.focus.revision || parentCard?.revision || (parentCard?.revisions?.length ?? null),
      index: parentRun?.index ?? 0,
      reason: String(reason || '').slice(0, 200),
      branchKind,
    });
  }

  // Create isolated branch run: made like every other round of review.start (its own scope and key, the options' order), so the practice page
  // can serve it and it neither shares a key with nor closes the learner's ordinary round of the same deck.
  const scope = [{ deckId: targetDeckId, cardId: targetCardId }];
  const branchRun = {
    id: defaultId(),
    mode: 'path',
    deckId: targetDeckId,
    scope,
    key: scopeKey('path', scope),
    branchOf: {
      sessionId: session.id,
      parentRunId: session.focus?.runId || null,
      parentCardId: session.focus?.id || null,
      branchKind,
    },
    startedAt: new Date(now).toISOString(),
    index: 0,
    entries: [
      {
        deckId: targetDeckId,
        card: structuredClone(card),
        order: optionOrder(card),
        startedAt: now,
        feedback: null,
        revealed: false,
        selected: null,
      },
    ],
  };

  state.runs ||= [];
  state.runs.push(branchRun);

  // Update session focus
  session.focus = {
    kind: 'card',
    id: targetCardId,
    deckId: targetDeckId,
    runId: branchRun.id,
    digest: card.digest || null,
    revision: card.revision || (card.revisions?.length ?? null),
  };
  session.version = (session.version || 1) + 1;
  session.updatedAt = now;

  return { session, branchRun };
}

/**
 * Pops from returnPath and restores focus to parent question.
 */
export function returnFromBranch(state, { sessionId, targetStepIndex = null } = {}, now = Date.now()) {
  const session = state.studySessions?.find((s) => s.id === sessionId);
  if (!session) throw new Error(`StudySession not found: ${sessionId}`);

  session.returnPath ||= [];
  if (session.returnPath.length === 0) {
    const err = new Error('No return path available');
    err.code = 'study-return-path-empty';
    throw err;
  }

  const leavingRunIds = [session.focus?.runId];
  let popped;
  if (typeof targetStepIndex === 'number' && targetStepIndex >= 0 && targetStepIndex < session.returnPath.length) {
    popped = session.returnPath[targetStepIndex];
    leavingRunIds.push(...session.returnPath.slice(targetStepIndex + 1).map((step) => step.runId));
    session.returnPath = session.returnPath.slice(0, targetStepIndex);
  } else {
    popped = session.returnPath.pop();
  }
  // The branch rounds the learner leaves are over: closed, so none stays on as the last open round (the practice page's 接着做) in place of the
  // round they came from. Closing never touches an answer or a schedule.
  const closedAt = new Date(now).toISOString();
  for (const run of state.runs || []) {
    if (run.branchOf && !run.closedAt && run.id !== popped.runId && leavingRunIds.includes(run.id)) run.closedAt = closedAt;
  }

  session.focus = {
    kind: 'card',
    id: popped.cardId,
    deckId: popped.deckId,
    runId: popped.runId,
    ...(popped.digest !== undefined ? { digest: popped.digest } : {}),
    ...(popped.revision !== undefined ? { revision: popped.revision } : {}),
  };
  session.version = (session.version || 1) + 1;
  session.updatedAt = now;

  return { session, returnedTo: popped };
}
