import { useCallback, useEffect, useRef, useState } from 'react';
import { reviewEntryKey } from '../async.js';
import { PRACTICE_TIP, markPracticeTipSeen, practiceTipFor, practiceTipState } from '../guidance/practice-tips.js';
import { isPassed, isSelfGradedRun } from './session-logic.js';

/*
 * The first-use tip of the practice page that is on screen now (ui/review/PracticeTip.jsx draws it; the rule is ui/guidance/practice-tips.js). The page says which
 * moments hold; this hook asks the rule, once the question has settled, and remembers what the learner did with the answer:
 *   知道了 or Esc            seen;
 *   the control it points at (a click on it, or the 修题 box opened by a tag of 「这题有问题」)   seen, quietly;
 *   the learner moves to another question while it was on screen   seen (it was shown once);
 *   the tour starts or an exam run is open   it goes away, unseen (it comes back at its next moment).
 * Moments that held while another tip was chosen wait for the next question: two tips never queue up behind each other on one question.
 */
const SHOW_AFTER_MS = 450; // the options of a just-answered question open one after another; the tip waits for them
const CONTROL_OF = Object.freeze({ 'review.help': PRACTICE_TIP.help, 'review.improve': PRACTICE_TIP.fix, 'review.derive-prereq': PRACTICE_TIP.prereq });

/** { tip, claimed, close, onShown }: `tip` is the id of the tip to draw, or null. `claimed`: this question has a first-use tip (waiting to show, on screen or
 *  already closed), so no other prompt of the page may ask beside it or after it (#1799; ui/DESIGN.md: one at a time, the tips first). `answerShown`: an answer of 帮我弄懂 or 追问 stands under the question; `votedDown`: 「这题有问题」 is marked. */
export function usePracticeTip({ run, votedDown = false, tooHard = false, answerShown = false, tourRunning = false, modelReady = true, assistMode = '' }) {
  const [tip, setTip] = useState(null);
  const active = useRef({ id: null, shown: false });
  const held = useRef({ key: '', ids: [] });
  const modelReadyRef = useRef(modelReady);
  modelReadyRef.current = modelReady;
  const key = reviewEntryKey(run), exam = run?.mode === 'exam', feedbackWrong = !!run?.feedback && !isSelfGradedRun(run) && (!isPassed(run) || tooHard);
  const choose = useCallback(id => { active.current = { id, shown: false }; setTip(id); }, []);
  // Decided while rendering, before the tip's own delay: a prompt that shows at once must already know a tip is coming. Only this question's own moments claim
  // it: a tip carried over from the question before is still `tip` on the first render of the next one. A ref, not state: it only remembers what this same
  // render worked out, so it adds no render.
  const claimedKey = useRef('');
  if (!tip && claimedKey.current !== key && (feedbackWrong || votedDown || answerShown)) {
    const state = practiceTipState();
    if (practiceTipFor({ feedbackWrong, votedDown, answerShown, exam, tourRunning, modelReady, seen: state.seen, allowed: state.allowed })) claimedKey.current = key;
  }
  const seen = useCallback(id => { markPracticeTipSeen(id); if (active.current.id === id) choose(null); }, [choose]);

  // Leaving the question with a tip on screen: it was shown, so it is seen.
  useEffect(() => () => { if (active.current.id && active.current.shown) markPracticeTipSeen(active.current.id); choose(null); }, [key, choose]);
  // Using the control a tip points at (only counts when a model is ready to back it up).
  useEffect(() => {
    const used = event => { const id = CONTROL_OF[event.target?.closest?.('[data-usage]')?.getAttribute('data-usage')]; if (id && modelReadyRef.current) seen(id); };
    document.addEventListener('click', used, true);
    return () => document.removeEventListener('click', used, true);
  }, [seen]);
  useEffect(() => { if (assistMode === 'improve' && modelReady) seen(PRACTICE_TIP.fix); }, [assistMode, modelReady, seen]);
  // The tour, an exam run, an unready model, or switching a 👎 to difficulty-only tags before the tip appeared takes it away without spending it.
  useEffect(() => { if ((tourRunning || exam || !modelReady) && active.current.id) choose(null); }, [tourRunning, exam, modelReady, choose]);
  useEffect(() => { if (active.current.id === PRACTICE_TIP.fix && !votedDown && !active.current.shown) choose(null); }, [votedDown, choose]);
  // Which one, if any, once the question has settled.
  useEffect(() => {
    if (tip) return undefined;
    const timer = setTimeout(() => {
      const state = practiceTipState(), waiting = held.current.key === key ? held.current.ids : [];
      const next = practiceTipFor({ feedbackWrong, votedDown, answerShown, exam, tourRunning, modelReady, seen: [...state.seen, ...waiting], allowed: state.allowed });
      if (!next) return;
      const holding = Object.entries({ [PRACTICE_TIP.help]: feedbackWrong, [PRACTICE_TIP.fix]: votedDown, [PRACTICE_TIP.prereq]: answerShown }).filter(([, now]) => now).map(([id]) => id);
      held.current = { key, ids: [...new Set([...waiting, ...holding])].filter(id => id !== next) };
      choose(next);
    }, SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [tip, key, feedbackWrong, votedDown, answerShown, exam, tourRunning, modelReady, choose]);

  return {
    tip,
    claimed: claimedKey.current === key,
    close: useCallback(() => { if (active.current.id) seen(active.current.id); }, [seen]),
    onShown: useCallback(() => { active.current.shown = true; }, []),
  };
}
