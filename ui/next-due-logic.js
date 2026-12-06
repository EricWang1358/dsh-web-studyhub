import { formatGap } from './format.js';
import { LEVEL_WORDS } from './mastery-terms.js';

const DAY = 24 * 60 * 60 * 1000;
export const LEVEL_RANK = { new: 0, weak: 1, learning: 2, familiar: 3, mastered: 4 };
export const isUnverifiedFeedback = (feedback) => !!(feedback?.selfReported || feedback?.unverified || feedback?.assessment === 'self-report');

/** The local calendar date of an instant, as a day number. */
const calendarDay = (ms) => {
  const day = new Date(ms);
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / DAY;
};

/** How long until the question comes back, in the learner's words: 「3 天」 (formatGap), or '' when it is due later the same day.
    Counted in local calendar days, as the grade buttons are (lib/sm2.js): a question 考前对齐 made due at 00:00 of the exam day
    is 「1 天」 when the exam is tomorrow, whatever the clock time now; an ordinary answer (due N days after it) stays N. */
export function nextDueGap(feedback = {}, now = Date.now()) {
  const due = Date.parse(feedback.nextDue);
  return Number.isFinite(due) ? formatGap(Math.round(calendarDay(due) - calendarDay(now))) : '';
}

/** True when an answer earned a real mastery promotion (never counting first graduation from 'new'). */
export function isEarnedLevelClimb(feedback, telemetry = null) {
  if (!feedback?.correct || isUnverifiedFeedback(feedback)) return false;
  const meta = telemetry || feedback;
  const promoted = meta.beforeLevel && feedback.level && (LEVEL_RANK[feedback.level] ?? -1) > (LEVEL_RANK[meta.beforeLevel] ?? -1)
    && LEVEL_WORDS[meta.beforeLevel] && LEVEL_WORDS[feedback.level];
  return Boolean(promoted && meta.beforeLevel !== 'new');
}
