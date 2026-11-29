import { useCallback, useRef } from 'react';
import { useLiveEffect } from '../use-async.js';

/* A side question (支线题) of a guided session: the main chat opens it (study.branch.open) and the session's focus moves to its round (#1449).
   The workbench follows that focus, so the question shows up without the learner doing anything, and it hands the learner the way back to the
   question they came from once the side question is answered (or earlier, when they would rather not do it now): study.branch.return, then the
   original round. Nothing here answers or grades a question: tutoring is not an attempt, the learner's own answer is.

   `call` reads (review.get / review.start), `act` is the app's single-flight writer, `enterRun(run, input, moved, options)` puts a round on screen,
   `setSession(session)` hands the session the answer of study.branch.return, `refresh()` reads the session now, `clearRun()` empties the panel. */

const ON_GUIDED = { stayOnGuided: true };

/** Whether the question on screen is the session's side question: the session has somewhere to return to and its focus is this round. */
export function inGuidedBranch(session, run) {
  const focus = session?.focus;
  return Array.isArray(session?.returnPath) && session.returnPath.length > 0
    && focus?.kind === 'card' && !!focus.runId && !!run?.id && run.id === focus.runId;
}

export function useGuidedBranch({ session, run, call, act, enterRun, setSession, refresh, clearRun }) {
  const focusRunId = session?.focus?.kind === 'card' ? session.focus.runId || null : null;
  const sessionId = session?.id || null;
  const shown = useRef(run);
  shown.current = run;
  const followed = useRef({ sessionId: null, runId: null });

  // The session's focus moved to another round (the main chat opened a side question, or left it): show that round. What is on screen when the
  // workbench first reads a session is the learner's own pick (改用已有题练习) and stays; later moves of the focus are the session's.
  useLiveEffect((isLive) => {
    if (!sessionId || !focusRunId || typeof call !== 'function') return;
    const before = followed.current;
    if (before.sessionId === sessionId && before.runId === focusRunId) return;
    const acknowledge = () => { followed.current = { sessionId, runId: focusRunId }; };
    const current = shown.current;
    if (current?.id === focusRunId || (before.sessionId !== sessionId && current)) {
      acknowledge();
      return;
    }
    call('review.get', { runId: focusRunId })
      .then((next) => {
        if (!isLive()) return;
        acknowledge();
        if (next && !next.closed) enterRun(next, undefined, false, ON_GUIDED);
      })
      .catch(() => { if (isLive()) acknowledge(); });
  }, [sessionId, focusRunId, call, enterRun]);

  /* The way back. The round the learner left is read again (their draft and answers as they were); one that has ended, or that never had a round,
     is opened afresh from its question, so the panel is never left on a finished side question. */
  const returnToOriginal = useCallback(() => {
    if (!sessionId || typeof act !== 'function') return undefined;
    return act('study.branch.return', { sessionId }, async (result) => {
      const back = result?.returnedTo;
      if (result?.session) setSession?.(result.session);
      let next = null;
      if (back?.runId) next = await call('review.get', { runId: back.runId }).catch(() => null);
      if ((!next || next.closed) && back?.deckId && back?.cardId) {
        next = await call('review.start', { mode: 'path', scope: [{ deckId: back.deckId, cardId: back.cardId }] }).catch(() => null);
      }
      if (next && !next.closed) {
        followed.current = { sessionId, runId: next.id };
        enterRun(next, undefined, true, ON_GUIDED);
      } else clearRun?.();
      void refresh?.();
    });
  }, [sessionId, act, call, enterRun, setSession, refresh, clearRun]);

  return { returnToOriginal };
}
