import { courseIndex, courseOf } from "./courses.js";
import { courseAncestors, coursePath, courseScope } from "./course-tree.js";
import { knownCourseNames } from "./source-courses.js";
import { CARD_DIFFICULTIES } from "./card-kinds.js";
import { cleanFocusTopics, focusMatcher, isFocusCard } from "./contexts/study/focus-text.js";

export { CARD_DIFFICULTIES };
export {
  FOCUS_TOPIC_MAX, FOCUS_TOPIC_CHARS, normalizeFocusTerm, cleanFocusTopics, mergeFocusTopics, parseFocusText,
  focusMatcher, cardFocusSource, isFocusCard, sectionMatchesFocus,
} from "./contexts/study/focus-text.js";

/* Exam & course focus highlights ("重点"): pure, browser-safe helpers shared by
   scheduling (FSRS-6 higher target recall), queue & plan prioritisation,
   4-stage question generation (section weighting + cognitive depth escalation),
   and deterministic / AI focus intake. Zero Node I/O. */

export const MAX_FOCUS_IMAGES = 10;
export const MAX_FOCUS_IMAGE_BYTES = 10 * 1024 * 1024;

/**
 * Resolve the effective `focusTopics` for a course name in `state`.
 * A chapter course (`"OS / Ch 3"`) inherits its parent course's `focusTopics`,
 * and when `includeDescendants` is true (e.g. viewing `"OS"` as a whole), chapter-level
 * focus topics inside `"OS"` are included too.
 */
export function courseFocusTopics(state, courseName, { includeDescendants = false } = {}) {
  if (!state || typeof courseName !== "string" || !courseName.trim() || courseName === "*") return [];
  const courses = Array.isArray(state.courses) ? state.courses : [];
  if (!courses.some((record) => record?.focusTopics?.length)) return [];
  const index = courseIndex(state);
  const known = [...new Set([...knownCourseNames(state), ...courses.map((record) => record?.name).filter(Boolean)])];
  const collected = [];
  const ancestors = new Set(courseAncestors(courseName, known));
  for (const ancestor of ancestors) {
    const resolved = index.resolve(ancestor);
    if (resolved?.focusTopics?.length) collected.push(...resolved.focusTopics);
  }
  for (const record of courses) {
    if (record?.focusTopics?.length && record.name && ancestors.has(coursePath(record.name, known))) {
      collected.push(...record.focusTopics);
    }
  }
  const direct = index.resolve(courseName);
  if (direct?.focusTopics?.length) collected.push(...direct.focusTopics);
  if (includeDescendants) {
    const within = courseScope(courseName, known);
    for (const record of courses) {
      if (record?.focusTopics?.length && within(record.name)) collected.push(...record.focusTopics);
    }
  }
  return cleanFocusTopics(collected, { limit: 200 });
}

/**
 * Build a fast `(deck, card) => boolean` predicate for `state` that checks both
 * `card.focus === true` and the deck's course `focusTopics` (cached per course).
 */
export function stateFocusPredicate(state) {
  const byCourse = new Map();
  const matcherFor = (courseName) => {
    const key = typeof courseName === "string" ? courseName : "";
    let matcher = byCourse.get(key);
    if (!matcher) {
      matcher = key ? focusMatcher(courseFocusTopics(state, key)) : focusMatcher([]);
      byCourse.set(key, matcher);
    }
    return matcher;
  };
  return (deck, card) => {
    if (card?.focus === true) return true;
    const course = deck ? courseOf(deck) : "";
    const matcher = matcherFor(course);
    return !matcher.empty && isFocusCard(card, { matcher });
  };
}

/**
 * Escalate question cognitive depth for highlighted ("重点") targets:
 * foundation -> application, mixed -> advanced, application -> advanced, advanced -> advanced.
 */
export function escalateFocusDifficulty(difficulty, { status } = {}) {
  if (status === "done") return CARD_DIFFICULTIES.includes(difficulty) ? difficulty : "application";
  if (difficulty === "foundation") return "application";
  return "advanced";
}
