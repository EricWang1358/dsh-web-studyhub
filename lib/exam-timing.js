export const EXAM_LIMIT_MS = 30 * 60 * 1000;

/** The accepted time limit of a written exam, in whole minutes: the same range as a course's saved 作答时间 (lib/courses.js). */
export const LIMIT_MINUTES = Object.freeze({ min: 1, max: 1440 });
const DEFAULT_MINUTES = EXAM_LIMIT_MS / 60000;
const validMinutes = (value) => Number.isInteger(value) && value >= LIMIT_MINUTES.min && value <= LIMIT_MINUTES.max;

/**
 * The limit a request asks for, in whole minutes: undefined/null = no choice (the default), a number or a numeric text is checked,
 * anything else is refused with `fail(message)` rather than guessed.
 */
export function checkedLimitMinutes(value, fail = (message) => { throw new Error(message); }) {
  if (value === undefined || value === null) return undefined;
  const minutes = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (!validMinutes(minutes)) return fail(`限时需为 ${LIMIT_MINUTES.min}–${LIMIT_MINUTES.max} 分钟的整数`);
  return minutes;
}

/** A case paper (WP12) carries its own limit (reading + writing); paper practice has none on the server. A written exam keeps the limit chosen at its start (30 minutes before that existed). */
export const examLimitMs = (run) => run?.paper ? run.paper.limitMs || null : run?.limitMs > 0 ? run.limitMs : EXAM_LIMIT_MS;

export function examExpired(run, now = Date.now()) {
  const startedAt = Date.parse(run?.startedAt), limit = examLimitMs(run);
  return !!limit && Number.isFinite(startedAt) && now - startedAt >= limit;
}

/**
 * The limit the written exam's setup starts on: the course's own 作答时间 when the learner saved one for the course picked on the page,
 * else 30 minutes. `source` says which, so the card can show why. Several courses (`*`) have no single profile.
 */
export function defaultLimitMinutes(data, course) {
  const record = course && course !== "*" ? (data?.courses || []).find((item) => item && (item.name === course || item.id === course || item.courseId === course)) : null;
  const minutes = record?.exam?.writingMinutes;
  return validMinutes(minutes) ? { minutes, source: "course" } : { minutes: DEFAULT_MINUTES, source: "default" };
}

/** The one-click limits on the setup: a few round times, and the course's own when it is not one of them. */
export const limitPresets = (defaultMinutes = DEFAULT_MINUTES) => [...new Set([15, 30, 45, 60, defaultMinutes])].sort((a, b) => a - b);

/**
 * The time a written exam question has taken (#1449). `entry.spentMs` holds its earlier stays; the question on screen (`run.index`) adds the stay
 * that began at `entry.startedAt`. A stay never runs past the end of the exam's limit, so an exam left open and submitted later does not charge the
 * waiting to the question on screen. The whole time since the exam began, or the wait for grading, is not a question's time.
 */
export function questionSpentMs(run, entry, now = Date.now()) {
  const start = Date.parse(run?.startedAt), limit = examLimitMs(run);
  const end = limit && Number.isFinite(start) ? Math.min(now, start + limit) : now;
  const onScreen = run?.entries?.[run.index] === entry && Number.isFinite(entry.startedAt);
  return Math.round((Number.isFinite(entry.spentMs) && entry.spentMs > 0 ? entry.spentMs : 0) + (onScreen ? Math.max(0, end - entry.startedAt) : 0));
}

/** The learner leaves a question of a written exam: its stay so far is kept on it. */
export function leaveQuestion(run, entry, now = Date.now()) {
  if (entry) entry.spentMs = questionSpentMs(run, entry, now);
}

/** The case paper's recorded per-question time. Missing or zero means the paper did not measure a stay. */
export function caseQuestionElapsedMs(run, cardId) {
  const times = run?.timings?.perQuestion;
  const measured = times && Object.hasOwn(times, cardId) ? times[cardId] : undefined;
  const elapsed = Number.isFinite(measured) ? Math.round(measured) : 0;
  return elapsed > 0 ? elapsed : undefined;
}
