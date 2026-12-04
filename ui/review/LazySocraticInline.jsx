/* Lightweight on-demand loader for SocraticInlineDrawer.jsx so the Socratic drawer,
   its stylesheet, and transcript formatter stay out of the workspace first-load closure
   until the learner actually opens inline Socratic tutoring (#1316). */
import React from 'react';
import { getUiLanguage, ui } from '../i18n.js';
import { voiceScopeKey } from '../async.js';
import { LoadingState } from '../components/index.js';
import { QUESTION_TUTOR_LABEL } from '../../locale/question-tutor-copy.js';

let cachedDrawer = null;

/** Local open state for inline Socratic tutoring inside QuestionRun. */
export function useSocraticInlineState({ run, closeAssist, reviewBodyRef }) {
  const [openKey, setOpenKey] = React.useState('');
  const allowed = run?.mode !== 'exam' && !run?.complete && Boolean(run?.card?.id);
  const scopeKey = voiceScopeKey(run);
  // A drawer is open for one question only: when the question changes the key is cleared (while rendering, so there is no frame in between),
  // otherwise A -> B -> A would find the old key again and re-open the drawer and ask the tutor by itself.
  if (openKey && openKey !== scopeKey) setOpenKey('');
  const open = Boolean(allowed && scopeKey && openKey === scopeKey);
  const cardAnswered = Boolean(run?.feedback);
  const retryQueued = Boolean(
    run?.feedback && run?.mode !== 'exam'
    && (run.feedback.correct === false || (Number.isInteger(run.feedback.grade) && run.feedback.grade <= 1)),
  );
  const toggle = React.useCallback(() => {
    if (!allowed || !scopeKey) return;
    setOpenKey((prev) => (prev === scopeKey ? '' : scopeKey));
  }, [allowed, scopeKey]);
  const activate = React.useCallback(() => {
    if (!allowed || !scopeKey) return;
    closeAssist?.();
    setOpenKey(scopeKey);
  }, [closeAssist, allowed, scopeKey]);
  const close = React.useCallback(() => setOpenKey(''), []);
  const returnToQuestion = React.useCallback(() => {
    setOpenKey('');
    requestAnimationFrame(() => {
      const question = reviewBodyRef?.current?.querySelector?.('.question-card');
      question?.focus?.({ preventScroll: true });
      question?.scrollIntoView?.({ block: 'start' });
    });
  }, [reviewBodyRef]);
  return {
    open,
    allowed,
    cardAnswered,
    retryQueued,
    toggle,
    activate,
    close,
    returnToQuestion,
  };
}

export default function LazySocraticInlineDrawer(props) {
  const [Drawer, setDrawer] = React.useState(() => cachedDrawer);

  React.useEffect(() => {
    if (Drawer) return undefined;
    let cancelled = false;
    import('./SocraticInlineDrawer.jsx')
      .then((mod) => {
        const Comp = mod?.default || null;
        if (!Comp) return;
        cachedDrawer = Comp;
        if (!cancelled) setDrawer(() => Comp);
      })
      .catch(() => { /* Keep QuestionRun uninterrupted if chunk load fails. */ });
    return () => { cancelled = true; };
  }, [Drawer]);

  if (!Drawer) {
    return (
      <aside className="socratic-inline-drawer" aria-label={QUESTION_TUTOR_LABEL[getUiLanguage()]}>
        <LoadingState label={ui('正在载入带学进度…')} />
      </aside>
    );
  }
  return <Drawer {...props} />;
}
