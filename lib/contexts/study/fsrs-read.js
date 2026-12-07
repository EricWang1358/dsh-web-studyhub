/* Pure, `ts-fsrs`-free FSRS-6 defaults, constants, and read/projection helpers.
   Kept free of `ts-fsrs` and `lib/contexts/system/` so first-load workspace
   callers (`ui/schedule-settings.js`, `lib/mastery.js`, `lib/evidence/point-evidence.js`)
   never pull the ~21 KB scheduler dependency into the initial bundle closure.
   `lib/sm2.js` re-exports these symbols for full caller compatibility. */

const DAY_MS = 864e5;
const S_MIN = 0.001;
const S_MAX = 36500;
const FSRS6_DEFAULT_DECAY = 0.1542;
const W20_MIN = 0.1;
const W20_MAX = 0.8;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const roundTo = (num, decimals) => {
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
};

/** FSRS-6 default parameters w0..w20 (matching ts-fsrs default_w). */
export const FSRS6_WEIGHTS = Object.freeze([
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666,
  0.796, 1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658,
  FSRS6_DEFAULT_DECAY,
]);

/** The two numbers a learner may change, saved flat in the library settings
    beside `generation` / `dailyRecap` / `practice`. */
export const defaults = Object.freeze({
  request_retention: 0.9, // the chance of still recalling a question when it comes back
  maximum_interval: S_MAX, // days
});

/** The allowed range of each, shared with the Settings pane. */
export const LIMITS = Object.freeze({
  request_retention: Object.freeze({ min: 0.7, max: 0.97 }),
  maximum_interval: Object.freeze({ min: 1, max: S_MAX }),
});

/** Target-recall boost for highlighted ("重点") cards: ~2x review frequency at default 0.90 -> 0.94 while keeping pure FSRS-6 stability & difficulty. */
export const FOCUS_RETENTION_BOOST = 0.04;

/** The SM-2 keys FSRS replaced: ignored on read, dropped on the next save. */
export const LEGACY_KEYS = Object.freeze(["minimum_ease_factor", "initial_ease_factor", "first_interval_days", "second_interval_days"]);

/** The local calendar date of an instant, as a day number: the learner's own day, in the time zone of the machine
    StudyHub runs on (the learner's). */
export const localDay = (ms) => {
  const day = new Date(ms);
  return Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()) / DAY_MS;
};

/** Whole local calendar days between two instants. ts-fsrs (dateDiffInDays) counts UTC days; this is the one deliberate
    change: "the same day" is the learner's day, so answering again at 08:10 after 07:50 in Beijing is the same day,
    and 23:00 then 07:00 the next morning are two (tests/fsrs-local-days.test.mjs). */
export const localDayDiff = (fromMs, toMs) => Math.round(localDay(toMs) - localDay(fromMs));

/** The 0–5 grade every call site passes, as an FSRS rating 1–4: 0–2 Again, 3 (勉强答对) Hard, 4 (熟练) Good,
    5 (轻松掌握) Easy. The passing line (grade >= 3) is where it always was; an auto-graded right answer is 4, Good, or 3, Hard, when the hint was used (lib/study-progress.js autoGradeOf). */
export const ratingOfGrade = (grade) => (grade <= 2 ? 1 : grade === 3 ? 2 : grade === 4 ? 3 : 4);

/** The weights in play: the settings' own `w` (21 numbers, for a learner who optimised them elsewhere), else the FSRS-6 defaults. */
export function weightsOf(c) {
  const w = Array.isArray(c?.w) ? c.w : FSRS6_WEIGHTS;
  if (w.length !== 21 || w.some((x) => !Number.isFinite(x)))
    throw new Error("Invalid scheduling value: w (21 finite FSRS-6 weights)");
  return w;
}

/** Effective target recall for one question: raises target recall when `isFocus` is true (unless `focus_boost === false`). */
export function focusTargetRetention(c = defaults, { isFocus = false } = {}) {
  const base = c ?? defaults;
  if (!isFocus || (base && typeof base === "object" && base.focus_boost === false)) {
    return Number((base && typeof base === "object" ? base.request_retention : undefined) ?? defaults.request_retention);
  }
  if (!base || typeof base !== "object" || Array.isArray(base)) throw new Error("Invalid scheduling settings");
  const retention = Number(base.request_retention ?? defaults.request_retention);
  const { min: rMin, max: rMax } = LIMITS.request_retention;
  if (!Number.isFinite(retention) || retention < rMin || retention > rMax)
    throw new Error(`Invalid scheduling value: request_retention (${rMin}–${rMax})`);
  const boosted = Math.min(rMax, Math.round((retention + FOCUS_RETENTION_BOOST) * 1000) / 1000);
  return boosted > retention ? boosted : retention;
}

/** Validate scheduling settings and return the normalized known fields (without unknown-key cloning). */
export function checkSettingsKnown(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("Invalid scheduling settings");
  const retention = Number(c.request_retention ?? defaults.request_retention);
  const { min: rMin, max: rMax } = LIMITS.request_retention;
  if (!Number.isFinite(retention) || retention < rMin || retention > rMax)
    throw new Error(`Invalid scheduling value: request_retention (${rMin}–${rMax})`);
  const maximum = Number(c.maximum_interval ?? defaults.maximum_interval);
  const { min: mMin, max: mMax } = LIMITS.maximum_interval;
  if (!Number.isFinite(maximum) || maximum < mMin || maximum > mMax)
    throw new Error(`Invalid scheduling value: maximum_interval (${mMin}–${mMax} days)`);
  if (c.w !== undefined) weightsOf(c);
  if (c.exam_alignment !== undefined && typeof c.exam_alignment !== "boolean")
    throw new Error("Invalid scheduling value: exam_alignment (true or false)");
  if (c.enable_fuzz !== undefined && typeof c.enable_fuzz !== "boolean")
    throw new Error("Invalid scheduling value: enable_fuzz (true or false)");
  if (c.isolate_same_day !== undefined && typeof c.isolate_same_day !== "boolean")
    throw new Error("Invalid scheduling value: isolate_same_day (true or false)");
  return {
    request_retention: retention,
    maximum_interval: Math.round(maximum),
    ...(c.w !== undefined ? { w: [...c.w] } : {}),
    ...(c.exam_alignment !== undefined ? { exam_alignment: c.exam_alignment } : {}),
    ...(c.enable_fuzz !== undefined ? { enable_fuzz: c.enable_fuzz } : {}),
    ...(c.isolate_same_day !== undefined ? { isolate_same_day: c.isolate_same_day } : {}),
  };
}

/** Effective scheduling settings for one question using an injected unknown-key-preserving checker. */
export function focusSettingsWith(c = defaults, { isFocus = false, check = checkSettingsKnown } = {}) {
  if (!isFocus || (c && typeof c === "object" && c.focus_boost === false)) return c;
  const checked = check(c ?? defaults);
  const boosted = focusTargetRetention(checked, { isFocus: true });
  return boosted > checked.request_retention ? { ...checked, request_retention: boosted } : checked;
}

const count = (value) => (Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);
const difficultyFromEase = (ease) => clamp(10 - ((ease - 1.3) * 9) / 2.2, 1, 10);

/** An instant in milliseconds, from a number, an ISO time or a Date; anything else fails. */
export const instant = (at) => {
  const ms = at instanceof Date ? at.getTime() : typeof at === "number" ? at : Date.parse(at);
  if (!Number.isFinite(ms)) throw new Error("Invalid timestamp");
  return ms;
};

/** Cross-day effective passing streak on a review (lazily initializes from `repetitions` on legacy cards). */
export function spacedRepsOf(review) {
  if (!review || typeof review !== "object" || Array.isArray(review)) return 0;
  if (Number.isFinite(review.spaced_reps) && review.spaced_reps >= 0) return Math.floor(review.spaced_reps);
  return count(review.repetitions);
}

/** Whether `review` records a passing answer on the same local calendar day as `now`. */
export function isPassedToday(review, now = Date.now()) {
  if (!review || typeof review !== "object" || Array.isArray(review)) return false;
  const ts = review.last_review ? Date.parse(review.last_review) : NaN;
  if (!Number.isFinite(ts)) return false;
  return localDayDiff(ts, instant(now)) === 0 && spacedRepsOf(review) > 0;
}

/** The memory state a stored review stands for at `now`: its FSRS state when it has one; otherwise the SM-2 interval
    and ease it carries (any review with an interval: answered at least once); otherwise a new question. */
export function memoryState(before, now = Date.now()) {
  const b = before && typeof before === "object" && !Array.isArray(before) ? before : {};
  const repetitions = count(b.repetitions);
  const spacedReps = spacedRepsOf(b);
  const lastGrade = Number.isInteger(b.last_grade) && b.last_grade >= 0 && b.last_grade <= 5 ? b.last_grade : null;
  const lastLapse = b.last_lapse_at ? Date.parse(b.last_lapse_at) : NaN;
  const lastLapseAt = Number.isFinite(lastLapse) ? lastLapse : null;
  const intervalDays = Number(b.interval_days);
  const storedInterval = Number.isFinite(intervalDays) && intervalDays > 0 ? Math.round(intervalDays) : 0;
  const stability = Number(b.stability), difficulty = Number(b.difficulty);
  if (Number.isFinite(stability) && stability > 0 && Number.isFinite(difficulty) && difficulty > 0) {
    const last = b.last_review ? Date.parse(b.last_review) : NaN;
    return {
      stability: clamp(stability, S_MIN, S_MAX),
      difficulty: clamp(difficulty, 1, 10),
      isNew: false,
      reps: Number.isFinite(b.reps) && b.reps >= 0 ? Math.floor(b.reps) : repetitions,
      lapses: count(b.lapses),
      repetitions,
      spacedReps,
      intervalDays: storedInterval,
      lastGrade,
      lastLapseAt,
      lastReview: Number.isFinite(last) ? last : null,
    };
  }
  // An exam may have moved due_at earlier (lib/exam-alignment.js); the SM-2 due date it came from is unaligned_due_at.
  const ownDue = b.unaligned_due_at ?? b.due_at;
  const due = ownDue ? Date.parse(ownDue) : NaN;
  if (Number.isFinite(intervalDays) && intervalDays > 0) {
    const ease = Number.isFinite(b.ease_factor) && b.ease_factor > 0 ? b.ease_factor : 2.5;
    return {
      stability: clamp(intervalDays, S_MIN, S_MAX),
      difficulty: difficultyFromEase(ease),
      isNew: false,
      reps: repetitions,
      lapses: 0,
      repetitions,
      spacedReps,
      intervalDays: storedInterval,
      lastGrade,
      lastLapseAt,
      // SM-2 stored due = last answer + interval days, so the last answer is derived from it. Without a usable due date
      // (a legacy import can lack one) the question is taken as due now: its streak and interval are kept.
      lastReview: (Number.isFinite(due) ? due : now) - clamp(intervalDays, S_MIN, S_MAX) * DAY_MS,
    };
  }
  return {
    stability: 0,
    difficulty: 0,
    isNew: true,
    reps: 0,
    lapses: 0,
    repetitions: 0,
    spacedReps: 0,
    intervalDays: 0,
    lastGrade: null,
    lastLapseAt: null,
    lastReview: null,
  };
}

/** A question nobody has answered yet: the same four fields as ever (memoryState reads it as new), so a new card, and every
    prompt or export that carries one, is byte for byte what it was. The argument (the library settings) is accepted for the
    old call sites and not needed. */
export const initialReview = () => ({
  repetitions: 0,
  interval_days: 0,
  ease_factor: 2.5,
  due_at: null,
});

/** Whole local days from the last review to `now`, as an answer at `now` counts them: 0 for a new question, and 0 for one whose last
    review is unknown (an FSRS record without `last_review`). */
export const elapsedDays = (cur, now) => (cur.isNew || cur.lastReview === null ? 0 : Math.max(0, localDayDiff(cur.lastReview, now)));

/** Local 00:00 of the exam day (from the calendar fields, so a daylight-saving change in between moves nothing): a question
    due then is served all day long, whatever the time of the answer that scheduled it. The exam-day band (lib/exam-day-band.js)
    projects recall to this same instant. */
export const examDayStart = (examDate) => {
  const [year, month, day] = examDate.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
};

/**
 * Retrievability under one settings object, built once: `(review, at) => R`, for a pass that asks it of many questions
 * (it builds the model once, not once per question). R is the chance of still recalling the question at `at`
 * (milliseconds, an ISO time or a Date): ts-fsrs's forgetting_curve over whole local days since the last review.
 */
export function retrievabilityAt(c = defaults) {
  const w = weightsOf(c);
  const decay = -clamp(w[20] || 0, W20_MIN, W20_MAX);
  const factor = roundTo(Math.exp(Math.pow(decay, -1) * Math.log(0.9)) - 1, 8);
  return (review, at = Date.now()) => {
    const now = instant(at);
    const cur = memoryState(review, now);
    if (cur.isNew || cur.lastReview === null) return 0;
    return roundTo(Math.pow(1 + (factor * elapsedDays(cur, now)) / cur.stability, decay), 8);
  };
}

/** The chance of recalling one question at `at` under the library settings `c` (retrievabilityAt). A pass over many questions
    builds retrievabilityAt(c) once instead. */
export const retrievability = (review, at = Date.now(), c = defaults) => retrievabilityAt(c)(review, at);
