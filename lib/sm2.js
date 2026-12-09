/* The review scheduler: FSRS-6 powered by `ts-fsrs` (MIT), pure functions with
   no Node imports so the scheduler, answer-button interval hints and Settings
   preview run the exact same code. lib/domain.js re-exports it. (The file keeps
   its historical name so every import stays unchanged; it held SM-2 up to 3.7.)

   Scheduling runs `ts-fsrs` in long-term whole-day mode (`enable_short_term: false`)
   with two deliberate StudyHub invariants preserved on top of `ts-fsrs`:
   1. Local calendar days: `dayDiff` counts whole days on the learner's local
      calendar (rather than UTC), so 07:50 and 08:10 in Beijing are the same day
      and 23:00 -> 07:00 the next morning are two days (tests/fsrs-local-days.test.mjs).
   2. Hard maximum interval cap: `maximum_interval` caps every answer (including
      Good/Easy when ts-fsrs's monotonic ordering would otherwise push them past it).

   Fuzzing (`enable_fuzz`) defaults to `false` for deterministic tests and
   button hints, and `previewSchedule` always forces `enable_fuzz: false`.
   Real reviews can opt into `enable_fuzz: true` via settings.
   Same-day repeats (`elapsed === 0`) always run with `enable_short_term: false`
   and default to `isolate_same_day: true` (opt out via `isolate_same_day: false`):
   - Same-day passes after an earlier pass today freeze `difficulty` (preventing
     Difficulty Hell), preserve `stability` / `interval_days` / `due_at` / peak
     `last_grade` (no regression, e.g. Easy -> Good stays mastered), and keep
     `spaced_reps` & `repetitions` capped at +1 per local calendar day.
   - Same-day passes after an earlier failure today apply a bounded short-term
     stability recovery and schedule next-day (1-2 days) verification.
   - Multiple failures on the same local calendar day cap `lapses` to at most +1
     per day without repeatedly crushing `stability` or spiking `difficulty`.

   A review keeps every field the rest of the library reads (repetitions /
   interval_days / ease_factor / due_at) and adds the FSRS memory state. A review
   written by SM-2 builds migrates lazily at its next answer.

   Exam alignment (#882): when `exam_date` is set on a later local day, a gap
   reaching it becomes due at local 00:00 of the exam day while `interval_days`
   keeps FSRS's earned gap and `unaligned_due_at` records the original due date. */

import {
  Rating,
  S_MAX,
  S_MIN,
  State,
  clamp,
  createEmptyCard,
  fsrs,
  generatorParameters,
  roundTo,
} from "ts-fsrs";
import { preserveUnknownKeys } from "./contexts/system/preserve-unknown-keys.js";
import {
  FSRS6_WEIGHTS,
  defaults,
  LIMITS,
  FOCUS_RETENTION_BOOST,
  LEGACY_KEYS,
  localDay,
  localDayDiff,
  ratingOfGrade,
  weightsOf,
  checkSettingsKnown,
  focusSettingsWith,
  spacedRepsOf,
  isPassedToday,
  memoryState,
  initialReview,
  elapsedDays,
  examDayStart,
  retrievabilityAt,
  retrievability,
} from "./contexts/study/fsrs-read.js";

/** @typedef {import('./contexts/study/fsrs-read.js').ReviewRecord} ReviewRecord */
/** @typedef {import('./contexts/study/fsrs-read.js').MemoryState} MemoryState */
/** @typedef {import('./contexts/study/fsrs-read.js').ScheduleOptions} ScheduleOptions */
/** @typedef {import('./contexts/study/fsrs-read.js').ScheduleSettings} ScheduleSettings */
/** @typedef {import('./contexts/study/fsrs-read.js').FsrsRating} FsrsRating */
/** @typedef {{difficulty: number, stability: number}} CandidateMemory */
/**
 * @typedef {CandidateMemory & {
 *   algorithm: "fsrs-6", reps: number, lapses: number, repetitions: number, spaced_reps: number,
 *   last_grade: number, interval_days: number, ease_factor: number, elapsed_days: number,
 *   last_review: string, due_at: string, last_lapse_at?: string, unaligned_due_at?: string, maximum_interval?: number
 * }} ScheduledReview
 */

const DAY_MS = 864e5;
const dayDiff = localDayDiff;
const RATING_BY_NUM = Object.freeze({
  1: Rating.Again,
  2: Rating.Hard,
  3: Rating.Good,
  4: Rating.Easy,
});

export {
  FSRS6_WEIGHTS,
  defaults,
  LIMITS,
  FOCUS_RETENTION_BOOST,
  LEGACY_KEYS,
  localDayDiff,
  ratingOfGrade,
  weightsOf,
  spacedRepsOf,
  isPassedToday,
  memoryState,
  initialReview,
  examDayStart,
  retrievabilityAt,
  retrievability,
};

/** Effective scheduling settings for one question: raises target recall when `isFocus` is true (unless `focus_boost === false`).
 * @param {ScheduleOptions | null} [c]
 * @param {{isFocus?: boolean}} [options]
 */
export function focusScheduleSettings(c = defaults, { isFocus = false } = {}) {
  return focusSettingsWith(c, { isFocus, check: checkSettings });
}

/** Ease is no longer the schedule's own number; this keeps a sane one on the review for older readers.
    The inverse of the migration map below (ease 1.3 ↔ difficulty 10, ease 3.5 ↔ difficulty 1).
 * @param {number} d
 */
const easeFromDifficulty = (d) => Math.round(clamp(1.3 + ((10 - d) * 2.2) / 9, 1.3, 3.5) * 100) / 100;

/** The scheduling settings, checked: a missing value takes its default, a value outside its range fails before the
    library changes, a whole-day maximum typed as 365.0 is rounded, and the old SM-2 keys are dropped. Other keys
    (generation, practice, ...) pass through untouched: the library keeps all its settings in one object.
 * @param {ScheduleOptions} c
 * @returns {ScheduleSettings & {exam_date?: string | null} & Record<string, unknown>}
 */
export function checkSettings(c) {
  return preserveUnknownKeys(c, checkSettingsKnown(c), LEGACY_KEYS);
}

/** Build a configured ts-fsrs engine in long-term whole-day mode.
 * @param {ScheduleSettings} c
 * @param {{allowFuzz?: boolean}} [options]
 */
function buildEngine(c, { allowFuzz = false } = {}) {
  const maximumInterval = Math.max(1, Math.round(c.maximum_interval));
  const enableFuzz = allowFuzz && c.enable_fuzz === true;
  const params = generatorParameters({
    request_retention: c.request_retention,
    maximum_interval: maximumInterval,
    w: [...weightsOf(c)],
    enable_fuzz: enableFuzz,
    enable_short_term: false,
    learning_steps: [],
    relearning_steps: [],
  });
  return { engine: fsrs(params), maximumInterval };
}

/** Convert StudyHub's memory state into a ts-fsrs Card whose UTC day difference matches local `elapsed`.
 * @param {MemoryState} cur
 * @param {Date} reviewDate
 * @param {number} elapsed
 * @returns {import("ts-fsrs").Card}
 */
function toTsFsrsCard(cur, reviewDate, elapsed) {
  if (cur.isNew) return createEmptyCard(reviewDate);
  const lastReviewDate = new Date(reviewDate.getTime() - elapsed * DAY_MS);
  return {
    ...createEmptyCard(lastReviewDate),
    state: State.Review,
    stability: cur.stability,
    difficulty: cur.difficulty,
    reps: cur.reps,
    lapses: cur.lapses,
    elapsed_days: elapsed,
    scheduled_days: Math.max(1, Math.round(cur.stability)),
    last_review: lastReviewDate,
    due: reviewDate,
  };
}

/** The four candidate outcomes of one answer at `now`, computed by ts-fsrs in long-term mode with local-calendar elapsed days.
 * @param {MemoryState} cur
 * @param {number} now
 * @param {ScheduleSettings} c
 * @param {{allowFuzz?: boolean}} [options]
 */
function candidates(cur, now, c, { allowFuzz = false } = {}) {
  const { engine, maximumInterval } = buildEngine(c, { allowFuzz });
  const elapsed = elapsedDays(cur, now);
  // Map the learner's local calendar date to UTC 00:00 + sub-day offset so ts-fsrs's UTC dayDiff equals local dayDiff
  // while preserving distinct sub-day timestamps for deterministic fuzz seeding when `enable_fuzz` is explicitly enabled.
  const localMidnightMs = localDay(now) * DAY_MS;
  const subDayMs = ((now - new Date(now).getTimezoneOffset() * 60e3) % DAY_MS + DAY_MS) % DAY_MS;
  const reviewDate = new Date(localMidnightMs + subDayMs);
  const card = toTsFsrsCard(cur, reviewDate, elapsed);
  const preview = engine.repeat(card, reviewDate);
  /** @param {number} days */
  const cap = (days) => Math.min(days, maximumInterval);
  const sameDay = !cur.isNew && cur.lastReview !== null && elapsed === 0;
  const isolateSameDay = sameDay && c.isolate_same_day !== false;
  const alreadyPassedToday = sameDay && (cur.spacedReps > 0 || cur.repetitions > 0);
  const lastFailedToday = sameDay && !alreadyPassedToday;
  const alreadyLapsedToday = sameDay && (cur.lastLapseAt !== null ? dayDiff(cur.lastLapseAt, now) === 0 : lastFailedToday);
  const w = weightsOf(c);
  /** @type {Partial<Record<FsrsRating, CandidateMemory>>} */
  const next = {};
  /** @type {Partial<Record<FsrsRating, number>>} */
  const interval = {};
  for (const g of /** @type {const} */ ([1, 2, 3, 4])) {
    const outCard = preview[RATING_BY_NUM[g]].card;
    if (isolateSameDay && alreadyPassedToday && g >= 2) {
      // Same-day repeat pass: freeze difficulty (no Difficulty Hell) and guard stability/interval against regression.
      next[g] = { difficulty: cur.difficulty, stability: cur.stability };
      interval[g] = cur.intervalDays > 0 ? cap(cur.intervalDays) : cap(outCard.scheduled_days);
    } else if (isolateSameDay && lastFailedToday && g >= 2) {
      // Same-day recovery after earlier failure: bounded short-term stability recovery + next-day (1-2d) verification.
      const targetS = g === 2 ? roundTo(w[1] * 0.5, 8) : g === 3 ? roundTo(w[2] * 0.65, 8) : roundTo(w[2] * 0.75, 8);
      next[g] = { difficulty: cur.difficulty, stability: clamp(Math.max(cur.stability, targetS), S_MIN, S_MAX) };
      interval[g] = cap(g === 4 ? 2 : 1);
    } else if (isolateSameDay && alreadyLapsedToday && g === 1) {
      // Same-day repeat failure: cap lapses at 1/day without repeatedly crushing stability or spiking difficulty.
      next[g] = { difficulty: cur.difficulty, stability: cur.stability };
      interval[g] = cap(1);
    } else {
      next[g] = { difficulty: outCard.difficulty, stability: outCard.stability };
      interval[g] = cap(outCard.scheduled_days);
    }
  }
  return {
    elapsed,
    next: /** @type {Record<FsrsRating, CandidateMemory>} */ (next),
    interval: /** @type {Record<FsrsRating, number>} */ (interval),
    isolateSameDay,
    alreadyPassedToday,
    alreadyLapsedToday,
  };
}

/** Whole local days from the answer at `now` to the exam day `exam_date` (YYYY-MM-DD on the learner's calendar), or null
    without one.
 * @param {unknown} examDate
 * @param {number} now
 */
const daysToExam = (examDate, now) => {
  if (typeof examDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) return null;
  const [year, month, day] = examDate.split("-").map(Number);
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS - localDay(now));
};
/** The gap an answer at `now` really gets: FSRS's `interval`, or the days left to an exam on a later day when that is less.
 * @param {number} interval
 * @param {number | null} examDays
 */
const alignedGap = (interval, examDays) => (examDays !== null && examDays >= 1 ? Math.min(interval, examDays) : interval);

/** @param {number} grade @param {string | Date} timestamp */
const answerTime = (grade, timestamp) => {
  if (!Number.isInteger(grade) || grade < 0 || grade > 5) throw new Error("Grade must be an integer from 0 to 5");
  const now = Date.parse(String(timestamp));
  if (!Number.isFinite(now)) throw new Error("Invalid timestamp");
  return now;
};

/**
 * @param {ReviewRecord | null | undefined} before
 * @param {number} grade
 * @param {string | Date} timestamp
 * @param {ScheduleOptions} [c]
 * @returns {ScheduledReview}
 */
export function schedule(before, grade, timestamp, c = defaults) {
  const settings = checkSettings(c);
  const now = answerTime(grade, timestamp);
  const cur = memoryState(before, now);
  const rating = ratingOfGrade(grade);
  const { elapsed, next, interval: intervals, isolateSameDay, alreadyPassedToday, alreadyLapsedToday } = candidates(cur, now, settings, { allowFuzz: settings.enable_fuzz === true });
  const interval = intervals[rating], graded = next[rating];
  const prevUnalignedDue = before?.unaligned_due_at ? Date.parse(before.unaligned_due_at) : NaN;
  const prevDue = before?.due_at ? Date.parse(before.due_at) : NaN;
  const prevBaseDue = Number.isFinite(prevUnalignedDue) ? prevUnalignedDue : prevDue;
  const preserveDue = isolateSameDay && alreadyPassedToday && rating >= 2 && cur.intervalDays <= settings.maximum_interval;
  const due = preserveDue && Number.isFinite(prevBaseDue)
    ? Math.max(now + interval * DAY_MS, prevBaseDue)
    : now + interval * DAY_MS;
  const examDate = settings.exam_date;
  const examDays = daysToExam(examDate, now);
  // A gap that reaches the exam day is due from the start of that day; the date FSRS gave is kept only when it was later.
  const aligned = typeof examDate === "string" && examDays !== null && examDays >= 1 && interval >= examDays ? examDayStart(examDate) : null;
  const moved = aligned !== null && localDay(due) > localDay(aligned);
  // A lapse is a question that had been learned and was then forgotten (a new question answered wrong is not one),
  // capped to at most 1 per local calendar day under default same-day isolation.
  const lapses = rating === 1 && !cur.isNew && !(isolateSameDay && alreadyLapsedToday) ? cur.lapses + 1 : cur.lapses;
  // Cross-day effective passing streak: resets to 0 on failure and advances at most once per local calendar day.
  const spacedReps = grade < 3 ? 0 : alreadyPassedToday ? Math.max(1, cur.spacedReps) : cur.spacedReps + 1;
  // Passing streak kept in lockstep with cross-day passes under default same-day isolation (prevents same-day inflation).
  const repetitions = grade < 3 ? 0 : (isolateSameDay && alreadyPassedToday) ? Math.max(1, cur.repetitions) : cur.repetitions + 1;
  // Peak passing grade on the current day so same-day Good/Hard after Easy(5) never downgrades cardLevel().
  const lastGrade = grade < 3 ? grade : (isolateSameDay && alreadyPassedToday && cur.lastGrade !== null) ? Math.max(cur.lastGrade, grade) : grade;
  const priorLapse = cur.lastLapseAt ?? cur.lastReview;
  const lastLapseAt = rating === 1
    ? new Date(now).toISOString()
    : (isolateSameDay && alreadyLapsedToday && priorLapse !== null)
      ? new Date(priorLapse).toISOString()
      : null;
  return {
    algorithm: "fsrs-6",
    stability: graded.stability,
    difficulty: graded.difficulty,
    reps: cur.reps + 1,
    lapses,
    repetitions,
    spaced_reps: spacedReps,
    last_grade: lastGrade,
    interval_days: interval,
    ease_factor: easeFromDifficulty(graded.difficulty),
    elapsed_days: elapsed,
    last_review: new Date(now).toISOString(),
    due_at: new Date(aligned ?? due).toISOString(),
    ...(lastLapseAt ? { last_lapse_at: lastLapseAt } : {}),
    ...(moved ? { unaligned_due_at: new Date(due).toISOString() } : {}),
    // The maximum this gap was capped by, when it is below the default: lib/mastery.js lowers its 熟悉 / 已掌握 lines to
    // it, so a small maximum (an exam close by) never makes 已掌握 unreachable.
    ...(settings.maximum_interval < S_MAX ? { maximum_interval: settings.maximum_interval } : {}),
  };
}

/** The days until the next review for each grade 0–5 if the question were answered at `timestamp`: what the answer
    buttons show. Matches `schedule` deterministically (`enable_fuzz: false` unless explicitly enabled on `c`).
 * @param {ReviewRecord | null | undefined} before
 * @param {string | Date} timestamp
 * @param {ScheduleOptions} [c]
 */
export function nextIntervals(before, timestamp, c = defaults) {
  const settings = checkSettings(c);
  const now = answerTime(0, timestamp);
  const { interval } = candidates(memoryState(before, now), now, settings, { allowFuzz: settings.enable_fuzz === true });
  const examDays = daysToExam(settings.exam_date, now);
  return [0, 1, 2, 3, 4, 5].map((grade) => alignedGap(interval[ratingOfGrade(grade)], examDays));
}

/**
 * @param {ScheduleOptions} settings
 * @param {{grade?: number, reviews?: number}} [options]
 */
export function previewSchedule(settings, { grade = 4, reviews = 6 } = {}) {
  try {
    const resolved = { ...checkSettings(settings), enable_fuzz: false };
    /** @type {ReviewRecord} */
    let review = initialReview();
    let at = "2026-01-01T00:00:00.000Z", day = 0;
    const points = [];
    for (let n = 1; n <= reviews; n++) {
      const scheduled = schedule(review, grade, at, resolved);
      day += scheduled.interval_days;
      points.push({ review: n, interval: scheduled.interval_days, day, ease: scheduled.ease_factor });
      at = scheduled.due_at;
      review = scheduled;
    }
    return points;
  } catch {
    return null;
  }
}
