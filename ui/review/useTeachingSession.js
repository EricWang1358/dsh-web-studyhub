import { useCallback, useRef, useState } from 'react';
import { reviewEntryKey } from '../async.js';
import { errorMessage } from '../i18n.js';
import { readTeachingDraft } from '../teaching-draft.js';
import { createFlightSet, isCurrentEntry } from './session-logic.js';

export function useTeachingSession({ run, runRef, entryRef, pageRef, call, patch, dataRoot }) {
  const [teachingPending, setTeachingPending] = useState({});
  const teachingFlights = useRef(createFlightSet());
  // Only the live review holds the recent dialogue, scoped to the teaching session (including its mode).
  const teachingHistory = useRef(new Map());
  // Each request holds a token; cancelling (or a newer request) drops the token, and a late answer carrying an old one is ignored.
  const teachingTokens = useRef(new Map());
  const [teachingFailure, setTeachingFailure] = useState({});
  const endTeaching = useCallback((key) => {
    teachingTokens.current.delete(key);
    teachingFlights.current.end(key);
    setTeachingPending((all) => { const rest = { ...all }; delete rest[key]; return rest; });
  }, []);
  const teachingAct = useCallback(async (action, args = {}) => {
    const origin = runRef.current, key = reviewEntryKey(origin), draftAtStart = entryRef.current.teachAnswer;
    if (!teachingFlights.current.begin(key)) return;
    const token = {};
    teachingTokens.current.set(key, token);
    setTeachingPending((all) => ({ ...all, [key]: action }));
    setTeachingFailure((all) => { const rest = { ...all }; delete rest[key]; return rest; });
    const isCurrent = () => teachingTokens.current.get(key) === token && isCurrentEntry(runRef.current, key, { page: pageRef.current, needPage: 'review' });
    try {
      const message = action === 'teach.answer';
      const history = message ? teachingHistory.current.get(args.id) || [] : [];
      const next = await call(action, { runId: origin.id, cardId: origin.card.id, index: origin.index, queueVersion: origin.queueVersion || 0, ...args,
        ...(history.length ? { conversationHistory: history } : {}),
      });
      if (isCurrent()) {
        if (message && !next.skipped && next.feedback) {
          const sessions = teachingHistory.current;
          sessions.delete(args.id);
          sessions.set(args.id, [...history,
            { role: 'user', content: args.answer, attemptedStep: next.conversational ? undefined : args.stepIndex },
            { role: 'assistant', content: next.feedback },
          ].slice(-16));
          if (sessions.size > 16) sessions.delete(sessions.keys().next().value);
        }
        patch((current) => {
          let teachAnswer = current.teachAnswer;
          if (action === 'teach.start' && teachAnswer === draftAtStart) teachAnswer = readTeachingDraft(dataRoot(), next);
          if (action === 'teach.skip' || (message && (next.conversational || next.index > args.stepIndex) && teachAnswer === args.answer)) teachAnswer = '';
          return { teaching: next, teachAnswer };
        });
      }
    } catch (failure) {
      // Shown beside the chips (TeachingStatus), where the learner is looking, not in the page's global error.
      if (isCurrent()) setTeachingFailure((all) => ({ ...all, [key]: { message: errorMessage(failure), action, args } }));
    } finally {
      if (teachingTokens.current.get(key) === token) endTeaching(key);
    }
  }, [runRef, entryRef, pageRef, call, patch, dataRoot, endTeaching]);
  const cancelTeaching = useCallback(() => endTeaching(reviewEntryKey(runRef.current)), [runRef, endTeaching]);
  const retryTeaching = useCallback(() => {
    const failed = teachingFailure[reviewEntryKey(runRef.current)];
    if (failed) teachingAct(failed.action, failed.args);
  }, [runRef, teachingFailure, teachingAct]);

  const key = reviewEntryKey(run);
  const teachingAction = teachingPending[key] || '';
  return { teachingAct, cancelTeaching, retryTeaching, teachingAction, teachingBusy: !!teachingAction, teachingError: teachingFailure[key]?.message || '' };
}
