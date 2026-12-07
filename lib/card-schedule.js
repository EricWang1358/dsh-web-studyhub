/* The scheduling settings of one question, derived in one place (#882). Every path that schedules a question passes
   these to lib/sm2.js `schedule` / `nextIntervals`: a practice answer and its button preview, a mock exam, prerequisite
   credit, rubric grading, the oral mock and the sample library's history. The library's own settings are the base; a
   focus question (重点, lib/focus-points.js) gets the raised target recall (lib/sm2.js focusScheduleSettings); a question
   whose course has an exam date carries it as `exam_date`, so the answer comes back by the exam (lib/sm2.js, exam
   alignment), unless the learner switched that off (`exam_alignment: false` in the library settings). */
import { preserveUnknownKeys } from "./contexts/system/preserve-unknown-keys.js";
import { LEGACY_KEYS, checkSettingsKnown, focusSettingsWith, isPassedToday, spacedRepsOf } from "./contexts/study/fsrs-read.js";
import { courseOf } from "./focus.js";
import { courseFocusTopics, isFocusCard } from "./focus-points.js";
import { courseKey, resolveCourseChain } from "./courses.js";
import { courseAncestors, courseKnown, coursePath } from "./course-tree.js";
import { knownCourseNames } from "./source-courses.js";
import { isDate } from "./crunch-plan.js";
import {
  collectOriginTargets,
  dayNumberOf,
  dayNumberOfDate,
  fuzzRange,
  normalizeRestRules,
  pickBalancedDay,
  siblingGroupKeys,
  startOfLocalDay,
} from "./contexts/study/load-balance.js";

/** Whether answers are aligned to the course exam: on unless the learner switched it off. */
export const examAlignmentOn = (settings) => settings?.exam_alignment !== false;

/** Whether deterministic FSRS4Anki-style load balancing is enabled (opt-in for safe backward compatibility). */
export const loadBalanceOn = (settings) => settings?.load_balance === true;

/** Whether sibling dispersal across same-source/same-page/same-point cards is enabled (opt-in). */
export const siblingDispersalOn = (settings) => settings?.disperse_siblings === true;

/** The exam a deck's course sits: `{ date: YYYY-MM-DD, course }` with the name of the course record the date is on (the course's
    own, else the nearest parent course's: a chapter shares its course's exam); null for a deck without a course or a course
    without a date. */
const examLookupCache = new WeakMap();

const isFrozenCourseList = (courses) =>
  Array.isArray(courses) &&
  Object.isFrozen(courses) &&
  courses.every((c) => !c || (Object.isFrozen(c) && Object.isFrozen(c.exam) && Object.isFrozen(c.aliases)));

const isFrozenDeckList = (list) =>
  list == null || (Array.isArray(list) && Object.isFrozen(list) && list.every((d) => !d || Object.isFrozen(d)));

const isFrozenSourceList = (sources) =>
  sources == null ||
  (Array.isArray(sources) &&
    Object.isFrozen(sources) &&
    sources.every((s) => !s || (Object.isFrozen(s) && Object.isFrozen(s.courses) && Object.isFrozen(s.audio))));

function buildExamLookup(state, courses) {
  if (!courses.some((record) => isDate(record?.exam?.date))) return null;
  const stored = courses.filter(
    (c) => c && typeof c === "object" && typeof c.id === "string" && c.id && typeof c.name === "string" && courseKey(c.name),
  );
  const byKey = new Map();
  for (const course of stored) {
    const key = courseKey(course.name);
    if (!byKey.has(key)) byKey.set(key, course);
  }
  for (const course of stored) {
    for (const alias of course.aliases || []) {
      const key = courseKey(alias);
      if (key && !byKey.has(key)) byKey.set(key, course);
    }
  }
  const known = [...new Set([...knownCourseNames(state), ...courses.map((record) => record?.name).filter(Boolean)])];
  const knownSet = courseKnown(known);
  const byPath = new Map();
  for (const record of courses) {
    if (!isDate(record?.exam?.date) || typeof record.name !== "string") continue;
    const path = coursePath(record.name, knownSet);
    if (!byPath.has(path)) byPath.set(path, { date: record.exam.date, course: record.name });
  }
  return { byKey, knownSet, byPath };
}

/** Nearest exam date on `name` or its ancestor course ({ date, course }), or null when none applies. */
export function courseExamByName(state, name) {
  if (typeof name !== "string" || !name.trim()) return null;
  const courses = Array.isArray(state?.courses) ? state.courses : [];
  if (!courses.length) return null;
  const decks = state?.decks, drafts = state?.drafts, sources = state?.sources;
  let lookup;
  if (Object.isFrozen(courses)) {
    const hit = examLookupCache.get(courses);
    if (hit && hit.decks === decks && hit.drafts === drafts && hit.sources === sources) {
      lookup = hit.lookup;
    } else {
      lookup = buildExamLookup(state, courses);
      if (isFrozenCourseList(courses) && isFrozenDeckList(decks) && isFrozenDeckList(drafts) && isFrozenSourceList(sources)) {
        examLookupCache.set(courses, { decks, drafts, sources, lookup });
      }
    }
  } else {
    lookup = buildExamLookup(state, courses);
  }
  if (!lookup) return null;
  const own = lookup.byKey.get(courseKey(name));
  if (isDate(own?.exam?.date)) return { date: own.exam.date, course: own.name };
  const ancestors = courseAncestors(name, lookup.knownSet);
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const match = lookup.byPath.get(ancestors[i]);
    if (match) return { date: match.date, course: match.course };
  }
  return null;
}

export function courseExam(state, deck) {
  if (!deck || deck.systemKind) return null;
  return courseExamByName(state, courseOf(deck));
}

/** The exam date (YYYY-MM-DD) of a deck's course (see courseExam), or null. */
export const courseExamDate = (state, deck) => courseExam(state, deck)?.date ?? null;

/** `{ settings, isFocus }` for `card` in `deck` (a deck without a course, such as a system deck, takes no course focus topics
    and no exam date). */
export function cardScheduleSettings(state, deck, card) {
  const focusTopics = deck ? courseFocusTopics(state, courseOf(deck)) : [];
  const isFocus = isFocusCard(card, { focusTopics });
  const check = (raw) => preserveUnknownKeys(raw, checkSettingsKnown(raw), LEGACY_KEYS);
  const { exam_date: _stray, ...settings } = focusSettingsWith(state.settings, { isFocus, check }) ?? {};
  const examDate = examAlignmentOn(state.settings) ? courseExamDate(state, deck) : null;
  return { settings: examDate ? { ...settings, exam_date: examDate } : settings, isFocus };
}

/** Resolve each rest rule from the deck's course or the nearest ancestor that sets it. */
export function courseRestRules(state, deck) {
  if (!deck || deck.systemKind) return normalizeRestRules();
  const name = courseOf(deck);
  if (typeof name !== "string" || !name.trim()) return normalizeRestRules();
  const { chain } = resolveCourseChain(state, { name });
  // Saved plans default restDates to []; an empty list carries no override of a parent's dates.
  const restDates = chain.find(record => Array.isArray(record.plan?.restDates) && record.plan.restDates.length)?.plan.restDates;
  const studyWeekdays = chain.find(record => Array.isArray(record.plan?.studyWeekdays) && record.plan.studyWeekdays.length)?.plan.studyWeekdays;
  return normalizeRestRules({ restDates, studyWeekdays });
}

/**
 * Pure post-schedule pass (FSRS4Anki Load Balance + Sibling Dispersal) applied on top of a review
 * returned by `lib/sm2.js` `schedule()`. Never alters FSRS memory state (`stability`, `difficulty`,
 * `interval_days`); only shifts `due_at` inside the permissible FSRS fuzz window when enabled.
 */
export function balanceCardReview(state, deck, card, review, {
  now = Date.now(),
  loadBalance = loadBalanceOn(state?.settings),
  disperseSiblings = siblingDispersalOn(state?.settings),
  dailyCap = null,
  minSiblingGap = 2,
  easyDayWeights = null,
} = {}) {
  if (!review || (!loadBalance && !disperseSiblings)) return review;
  const dueMs = Date.parse(review.due_at);
  const interval = Number(review.interval_days);
  if (!Number.isFinite(dueMs) || !Number.isFinite(interval) || interval < 2.5) return review;

  const today = dayNumberOf(now);
  const targetDay = dayNumberOf(dueMs);
  const maxInterval = Number(state?.settings?.maximum_interval) || 36500;
  const fuzz = fuzzRange(interval, { maxInterval });
  let minDay = Math.max(today + 1, today + fuzz.min);
  let maxDay = Math.max(minDay, today + fuzz.max);
  // Same-day repeat pass guard: load balancing must never pull due_at earlier than an already-earned due date from today.
  if (review.elapsed_days === 0 && spacedRepsOf(review) > 0 && isPassedToday(card?.review, now)) {
    const prevDueMs = Date.parse(card.review.due_at);
    if (Number.isFinite(prevDueMs)) {
      minDay = Math.max(minDay, dayNumberOf(prevDueMs));
      maxDay = Math.max(minDay, maxDay);
    }
  }

  const examDate = examAlignmentOn(state?.settings) ? courseExamDate(state, deck) : null;
  const examDay = examDate ? dayNumberOfDate(examDate) : null;
  if (examDay !== null && examDay > today && targetDay <= examDay) {
    maxDay = Math.min(maxDay, examDay);
    minDay = Math.min(minDay, maxDay);
  }
  if (maxDay <= minDay) return review;

  const sourcesById = new Map((Array.isArray(state?.sources) ? state.sources : []).filter((s) => s?.id).map((s) => [s.id, s]));
  const activeDecks = (state?.decks || []).filter(candidate => !candidate.archived && !candidate.systemKind);
  const originTargets = disperseSiblings ? collectOriginTargets(activeDecks) : null;
  const myKeys = disperseSiblings ? new Set(siblingGroupKeys(card, { sourcesById, deckId: deck?.id, originTargets })) : new Set();

  const dailyLoad = new Map();
  const siblingDays = [];
  for (const d of activeDecks) {
    for (const other of d.cards || []) {
      if (other.suspended || (d.id === deck?.id && other.id === card?.id)) continue;
      const at = Date.parse(other.review?.due_at);
      if (!Number.isFinite(at)) continue;
      const otherDay = dayNumberOf(at);
      if (otherDay >= minDay && otherDay <= maxDay) {
        dailyLoad.set(otherDay, (dailyLoad.get(otherDay) || 0) + 1);
      }
      if (myKeys.size) {
        const otherKeys = siblingGroupKeys(other, { sourcesById, deckId: d.id, originTargets });
        if (otherKeys.some((k) => myKeys.has(k))) siblingDays.push(otherDay);
      }
    }
  }

  const picked = pickBalancedDay({
    targetDay,
    minDay,
    maxDay,
    dailyLoad,
    restRules: courseRestRules(state, deck),
    easyDayWeights,
    dailyCap,
    siblingDays,
    minSiblingGap,
    preferLowerLoad: loadBalance,
  });
  if (picked.day === targetDay) return review;
  return {
    ...review,
    due_at: new Date(startOfLocalDay(picked.day)).toISOString(),
  };
}
