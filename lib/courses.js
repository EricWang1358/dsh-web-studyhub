/* Course as a first-class entity (WP13).

   A course used to be only a name repeated on records: sources carry
   `courses: [name]` (older ones `course` or `audio.course`), decks and drafts
   carry `course` (older ones fall back to `folder`). A course now also has a
   record of its own in the `courses` collection:

     { id, name, aliases: [], createdAt, updatedAt,
       exam?: { format, totalMarks?, writingMinutes?, readingMinutes?, minutesPerMark?, date?,
                sections: [{ title, lecturer?, marks?, topics: [] }] },
       plan?: { version: 1, status?, startDate?, minutesPerDay?, studyWeekdays?, restDates?, mockDates?, reviewCycleDays?,
                phases: [{ name, until?, goal? }], missing?, rules?, notes?, updatedAt? },
       custom?: { version: 1, purpose, scope, book, questions, plan, sampleFirst, updatedAt? }  (the 4.4 custom plan: lib/custom-plan.js checkedCustom),
       method?: { version: 1, name, targetDate?, stages: [{ name, activity, alternatives: [], level }], updatedAt? }  (学法, lib/course-method.js checkedMethod),
       generationRules?: [text]  (出题守则, lib/course-rules.js: at most 12 short rules every generation for the course carries),
       guidanceSourceIds: [], focusTopics: [], sample? }

   and references carry its id next to the legacy name: sources `courseIds`
   beside `courses`, decks and drafts `courseId` beside `course`. The legacy
   names stay authoritative for older readers and are always written in sync:
   `syncCourseReferences` runs inside every store commit, so any writer that
   only changed a name has the matching id (and, for a new name, a course
   record) committed in the same transaction.

   Ids are `course-` + a 12-hex-digit FNV-1a hash of the normalised name (NFKC,
   whitespace collapsed, case kept), so two devices or two restores of the same
   old library derive the same ids. A rename keeps the id and moves the old
   name into `aliases`; an alias still resolves to the course.

   Sources whose course is only inferred (no `courses` array: a legacy
   `course`/`audio.course` or the decks that cite them) stay inferred: they get
   course records for the names, never an explicit assignment.

   `active` (optional boolean, lib/course-active.js): `false` parks a course so
   it stays out of due counts, the forecast, the queue and suggestions; `true`
   keeps a chapter alive inside a parked parent; no field = follow the parent,
   default active. Parking never edits a card, a run, an attempt or a schedule. */
import { sourceRelations, knownCourseNames, courseScopes, hasCourseKnowledge } from './source-courses.js';
import { courseKnown, coursePath, courseAncestors, courseRelative, courseScope } from './course-tree.js';
import { courseActivityRules, activityFields, dueOf } from './course-active.js';
import { cardRef, latestOutcomes, relocateReferences, transferMarks } from './mastery.js';
import {
  isCourseBookDocSource,
  isCourseInventorySource,
  isCourseNotesSource,
  isCourseOutlineSource,
  isLibraryListSource,
  notExamPointList,
} from './exam-point-list.js';
import { stampSourceVersions } from './material-source-versions.js';
import { cutOwnLinks, relabelFootnotes } from './book-parked-text.js';
import { checkedMethod } from './course-method.js';
import { checkedCaseTypes } from './case-types.js';
import { GENERATION_RULE_LIMITS, draftRulesChanged, normalizeGenerationRules, rulesCourseOfDraft, takesGenerationRules, validateGenerationRules } from './course-rules.js';
import { withCourseRules } from './generation-modules.js';
import { isDate } from './crunch-plan.js';
import { localDate } from './board-model.js';
import { CUSTOM_LIMITS, PLAN_BASES, checkedCustom } from './custom-plan.js';
import { NOTATION_OVERRIDE_LIMITS, checkedNotationOverrides, checkedTerms, mergeCourseTerms, mergeNotationOverrides } from './contexts/courses/contracts.js';

const newCardId = () => globalThis.crypto.randomUUID();

export { NOTATION_OVERRIDE_LIMITS };

export const EXAM_FORMATS = Object.freeze(['open-book-case', 'closed-book', 'mixed', 'other']);
/** One accepted range for saved course settings and per-paper overrides. */
export const EXAM_SETTING_LIMITS = Object.freeze({
  totalMarks: Object.freeze({ min: 1, max: 1000 }), writingMinutes: Object.freeze({ min: 1, max: 1440 }),
  readingMinutes: Object.freeze({ min: 0, max: 600 }), minutesPerMark: Object.freeze({ min: 0.1, max: 60 }),
});
/** Bounds of a stored whole-period study plan (备考计划, lib/plan-schedule.js), enforced by checkedPlan. */
export const PLAN_LIMITS = Object.freeze({ phases: 12, restDates: 60, mockDates: 20, text: 2000, goal: 500 });
export const COURSE_CARRIERS = Object.freeze(['sources', 'audioResults', 'decks', 'drafts']);
/** Default pacing when an exam profile leaves it open: 3 minutes per mark, 2 hours of writing. */
export const DEFAULT_MINUTES_PER_MARK = 3;
export const DEFAULT_WRITING_MINUTES = 120;
/** Reading time defaults to 1/5 of the writing time, kept within 5-30 minutes: an open-book final with
 * 150 writing minutes gets 30 minutes of reading, as the course lecturer describes. One rule for courses and case papers. */
export const READING_FRACTION = 1 / 5;
export const defaultReadingFor = (writingMinutes) => Math.min(30, Math.max(5, Math.round((Number(writingMinutes) || 0) * READING_FRACTION)));

/* The same few dozen names are normalised for every source, deck and course on every snapshot (hundreds of thousands of times on a
   big library), so the pure result is remembered. The cache is bounded: it is dropped whole when it would pass 4 096 names. */
const keys = new Map();
export const courseKey = name => {
  if (typeof name !== 'string') return '';
  let key = keys.get(name);
  if (key === undefined) {
    key = name.normalize('NFKC').replace(/\s+/g, ' ').trim();
    if (keys.size >= 4096) keys.clear();
    keys.set(name, key);
  }
  return key;
};

/** UTF-8 bytes without TextEncoder (some host sandboxes lack it). */
function* utf8(text) {
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code < 0x80) yield code;
    else if (code < 0x800) { yield 0xc0 | code >> 6; yield 0x80 | code & 63; }
    else if (code < 0x10000) { yield 0xe0 | code >> 12; yield 0x80 | code >> 6 & 63; yield 0x80 | code & 63; }
    else { yield 0xf0 | code >> 18; yield 0x80 | code >> 12 & 63; yield 0x80 | code >> 6 & 63; yield 0x80 | code & 63; }
  }
}
const FNV_OFFSET = 0xcbf29ce484222325n, FNV_PRIME = 0x100000001b3n, MASK = (1n << 64n) - 1n;
/** Deterministic id for a course name (isomorphic: no node:crypto). */
export function courseIdFor(name) {
  let hash = FNV_OFFSET;
  for (const byte of utf8(courseKey(name))) hash = ((hash ^ BigInt(byte)) * FNV_PRIME) & MASK;
  return `course-${hash.toString(16).padStart(16, '0').slice(0, 12)}`;
}
const allocateId = (name, taken) => {
  const base = courseIdFor(name);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
};

const validEntity = course => course && typeof course === 'object' && typeof course.id === 'string' && course.id &&
  typeof course.name === 'string' && courseKey(course.name);
const unique = values => [...new Set(values)];
const nameOf = record => record?.course ?? record?.folder;
const listOf = value => Array.isArray(value) ? value : [];
const timeOf = record => [record?.createdAt, record?.publishedAt].find(value => typeof value === 'string' && Date.parse(value)) || null;

/** Every course name a record states (explicit or legacy), in library order. */
function referencedNames(state) {
  const names = [];
  for (const field of ['decks', 'drafts']) for (const deck of listOf(state[field])) {
    const name = nameOf(deck);
    if (typeof name === 'string' && courseKey(name)) names.push(name);
  }
  for (const field of ['sources', 'audioResults']) for (const source of listOf(state[field])) {
    if (!source || typeof source !== 'object' || isLibraryListSource(source)) continue;
    if (Array.isArray(source.courses)) names.push(...source.courses.filter(name => typeof name === 'string' && courseKey(name)));
    for (const name of [source.course, source.audio?.course]) if (typeof name === 'string' && courseKey(name)) names.push(name);
  }
  return names;
}

function keyMap(courses) {
  const keys = new Map();
  for (const course of courses) if (!keys.has(courseKey(course.name))) keys.set(courseKey(course.name), course);
  for (const course of courses) for (const alias of course.aliases || []) {
    const key = courseKey(alias);
    if (key && !keys.has(key)) keys.set(key, course);
  }
  return keys;
}

/** Stored course records plus virtual ones for names no record holds yet (`virtual: true`). */
export function courseEntities(state) {
  const stored = (Array.isArray(state?.courses) ? state.courses : []).filter(validEntity);
  const keys = keyMap(stored), taken = new Set(stored.map(course => course.id)), virtual = [];
  for (const name of referencedNames(state || {})) {
    const key = courseKey(name);
    if (keys.has(key)) continue;
    const course = { id: allocateId(name, taken), name: name.trim(), aliases: [], createdAt: null, updatedAt: null,
      guidanceSourceIds: [], focusTopics: [], virtual: true };
    taken.add(course.id); keys.set(key, course); virtual.push(course);
  }
  return [...stored, ...virtual];
}

/** One lookup structure for loops; helpers accept it in place of the state. */
export function courseIndex(state) {
  if (state?.isCourseIndex) return state;
  const entities = courseEntities(state);
  const byId = new Map(entities.map(course => [course.id, course])), byKey = keyMap(entities);
  return Object.freeze({ isCourseIndex: true, state, entities, byId,
    resolve: name => byKey.get(courseKey(name)) || null,
    find: ({ id, courseId, name } = {}) => (id ?? courseId) !== undefined ? byId.get(id ?? courseId) || null : name !== undefined ? byKey.get(courseKey(name)) || null : null });
}

/** The course name of a deck or draft. Without the state this is the legacy rule. */
export function courseOf(record, state) {
  const name = nameOf(record);
  if (!state) return name ?? '';
  const index = courseIndex(state);
  if (name === undefined) return index.byId.get(record?.courseId)?.name ?? '';
  if (!courseKey(name)) return '';
  return index.resolve(name)?.name ?? name;
}

/** The course id of a deck or draft, or null when it is unassigned. */
export function courseIdOf(record, state) {
  const name = nameOf(record), index = courseIndex(state);
  if (name === undefined) return index.byId.get(record?.courseId)?.id ?? null;
  if (!courseKey(name)) return null;
  return index.resolve(name)?.id ?? courseIdFor(name);
}

/** Two copies of a targeted lesson share one course record only when they name the same cards. */
export function companionTargetScope(record) {
  const refs = record?.targetCardRefs;
  if (!Array.isArray(refs) || !refs.length) return '';
  return JSON.stringify([...new Set(refs.map(ref => cardRef(ref?.deckId, ref?.cardId)))].sort());
}

/* Which decks cite which source, built once per index. Reading it per source meant a pass over every card for each
   source and each course in the course list: seconds of synchronous work on a big library, in every snapshot poll. */
const relationsOfIndex = new WeakMap();
function citingDecks(index, source) {
  let relations = relationsOfIndex.get(index);
  if (!relations) relationsOfIndex.set(index, relations = sourceRelations(index.state));
  // A record the library does not hold is related from its own id, as before.
  return relations.has(source?.id) ? relations.get(source.id) : sourceRelations({ ...index.state, sources: [source] }).get(source?.id);
}

/** Course ids of a source: explicit assignments, else those inferred from legacy names and citing decks. */
export function courseIdsOf(source, state) {
  const index = courseIndex(state);
  const idOf = name => index.resolve(name)?.id ?? courseIdFor(name);
  if (Array.isArray(source?.courses)) return unique(source.courses.filter(courseKey).map(idOf));
  if (Array.isArray(source?.courseIds)) return unique(source.courseIds.filter(id => index.byId.has(id)));
  const citing = citingDecks(index, source) || [];
  return unique([source?.course, source?.audio?.course, ...citing.map(deck => deck.course)].filter(name => typeof name === 'string' && courseKey(name)).map(idOf));
}

/** A course record (or one created on the fly) that has knowledge of its own beyond its name. */
export { hasCourseKnowledge };

/* ---------- referential sync: runs in every store commit ---------- */

/**
 * Bring ids in line with the (authoritative) legacy names on the carriers that
 * may be written, and create course records for new names when `courses` may be
 * written. Returns the changed record ids per field and whether courses changed.
 */
export function syncCourseReferences(state, writable = null, now = () => new Date().toISOString()) {
  const can = field => !writable || writable.has(field);
  const result = { fields: {}, courses: false };
  if (!COURSE_CARRIERS.some(field => can(field) && Array.isArray(state[field]))) return result;
  if (!Array.isArray(state.courses)) {
    if (!can('courses')) return result;
    state.courses = [];
  }
  const stored = state.courses.filter(validEntity), keys = keyMap(stored), taken = new Set(stored.map(course => course.id));
  const ensure = name => {
    const key = courseKey(name);
    const known = keys.get(key);
    if (known) return known;
    const course = { id: allocateId(name, taken), name: name.trim(), aliases: [], createdAt: now(), updatedAt: now(), guidanceSourceIds: [], focusTopics: [] };
    taken.add(course.id); keys.set(key, course);
    if (can('courses')) { state.courses.push(course); result.courses = true; }
    return course;
  };
  const mark = (field, record) => (result.fields[field] ||= new Set()).add(record.id);
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  for (const field of ['sources', 'audioResults']) if (can(field) && Array.isArray(state[field])) for (const source of state[field]) {
    if (!source || typeof source !== 'object' || isLibraryListSource(source)) continue;
    for (const name of [source.course, source.audio?.course]) if (typeof name === 'string' && courseKey(name)) ensure(name);
    let courses = source.courses;
    if (!Array.isArray(courses) && Array.isArray(source.courseIds)) {
      // Written by a reader that only knew ids: restore the names.
      const byId = new Map([...keys.values()].map(course => [course.id, course]));
      courses = source.courseIds.map(id => byId.get(id)?.name).filter(Boolean);
    }
    if (!Array.isArray(courses)) continue;
    const entities = unique(courses.filter(name => typeof name === 'string' && courseKey(name)).map(ensure));
    const names = entities.map(course => course.name), ids = entities.map(course => course.id);
    // A frozen record is one this write did not take (lib/runtime/write-scope.js): the write that does take it brings it into step.
    if (!Object.isFrozen(source) && (!same(source.courses, names) || !same(source.courseIds, ids))) { source.courses = names; source.courseIds = ids; mark(field, source); }
  }
  for (const field of ['decks', 'drafts']) if (can(field) && Array.isArray(state[field])) for (const deck of state[field]) {
    if (!deck || typeof deck !== 'object') continue;
    const name = nameOf(deck);
    if (Object.isFrozen(deck)) { if (typeof name === 'string' && courseKey(name)) ensure(name); continue; }
    if (name === undefined) {
      if (deck.courseId === undefined) continue;
      const course = [...keys.values()].find(item => item.id === deck.courseId);
      if (course) deck.course = course.name; else delete deck.courseId;
      mark(field, deck);
      continue;
    }
    if (typeof name !== 'string' || !courseKey(name)) {
      if (deck.courseId !== undefined) { delete deck.courseId; mark(field, deck); }
      continue;
    }
    const course = ensure(name);
    let changed = false;
    if (name !== course.name && (deck.course !== undefined || courseKey(deck.folder) !== courseKey(course.name))) { deck.course = course.name; changed = true; }
    if (deck.courseId !== course.id) { deck.courseId = course.id; changed = true; }
    if (changed) mark(field, deck);
  }
  return result;
}

/** Store migration 3 → 4: course records for every name, ids on every explicit reference. */
export function materializeCourses(state) {
  const earliest = new Map();
  for (const field of ['decks', 'drafts', 'sources', 'audioResults']) for (const record of listOf(state[field])) {
    if (isLibraryListSource(record)) continue;
    const time = timeOf(record);
    if (!time) continue;
    const names = [nameOf(record), ...(Array.isArray(record.courses) ? record.courses : []), record.course, record.audio?.course];
    for (const name of names) if (typeof name === 'string' && courseKey(name)) {
      const key = courseKey(name), seen = earliest.get(key);
      if (!seen || Date.parse(time) < Date.parse(seen)) earliest.set(key, time);
    }
  }
  const next = { ...state, courses: Array.isArray(state.courses) ? state.courses : [] };
  syncCourseReferences(next, null, () => null);
  for (const course of next.courses) if (course.createdAt === null) {
    course.createdAt = earliest.get(courseKey(course.name)) || null;
    course.updatedAt = course.createdAt;
  }
  return next;
}

/* ---------- validation and profile ---------- */

/** Default 3-stage study method attached when migrating a legacy global interview focus into a course (#779). */
export const INTERVIEW_METHOD = Object.freeze({
  version: 1,
  name: '笔试 / 面试准备',
  targetDate: null,
  stages: Object.freeze([
    Object.freeze({ name: '整理岗位要求与资料', activity: 'publish', alternatives: Object.freeze(['explain']), level: 'loose' }),
    Object.freeze({ name: '重点刷题与针对训练', activity: 'practice', alternatives: Object.freeze(['explain', 'check']), level: 'medium' }),
    Object.freeze({ name: '模拟笔试与口头面试', activity: 'check', alternatives: Object.freeze(['review']), level: 'medium' }),
  ]),
});

/** Store migration 4 → 5 (#779): idempotently turn a legacy global interview focus into a course record and converge focus.mode. */
export function migrateInterviewFocus(state) {
  const focus = state?.focus && typeof state.focus === 'object' && !Array.isArray(state.focus) ? state.focus : null;
  if (!focus) return { ...state };
  const wasInterview = focus.mode === 'interview';
  const role = typeof focus.role === 'string' ? focus.role.trim().slice(0, 200) : '';
  const jd = typeof focus.jd === 'string' ? focus.jd.trim().slice(0, 20000) : '';
  const targetTopics = Array.isArray(focus.targetTopics)
    ? unique(focus.targetTopics.filter(item => typeof item === 'string').map(item => item.trim().slice(0, 200)).filter(Boolean)).slice(0, 50)
    : [];
  if (!wasInterview && !role && !jd && !targetTopics.length) {
    return { ...state, focus: { ...focus, mode: 'class', role: '', jd: '', targetTopics: [] } };
  }
  const targetName = role ? `笔试 / 面试 · ${role.slice(0, 188)}`.trim() : '笔试 / 面试';
  const courses = (Array.isArray(state.courses) ? state.courses : []).map(course => structuredClone(course));
  const valid = courses.filter(validEntity);
  const byKey = keyMap(valid);
  let target = valid.find(course => course.interview?.migratedFromFocus === true && (!role || course.interview?.role === role || courseKey(course.name) === courseKey(targetName)))
    || byKey.get(courseKey(targetName))
    || valid.find(course => course.interview?.migratedFromFocus === true);
  if (!target) {
    const taken = new Set(valid.map(course => course.id));
    target = { id: allocateId(targetName, taken), name: targetName, aliases: [], createdAt: null, updatedAt: null, guidanceSourceIds: [], focusTopics: [] };
    courses.push(target);
  }
  target.aliases ||= [];
  target.guidanceSourceIds ||= [];
  target.focusTopics = unique([...(target.focusTopics || []), ...targetTopics]).slice(0, 50);
  const nextRole = target.interview?.role || role;
  const nextJd = target.interview?.jd || jd;
  target.interview = {
    ...(nextRole ? { role: nextRole } : {}),
    ...(nextJd ? { jd: nextJd } : {}),
    migratedFromFocus: true,
  };
  if (!target.method) target.method = structuredClone(INTERVIEW_METHOD);
  const nextCourse = wasInterview ? target.name : (focus.course ?? null);
  return {
    ...state,
    courses,
    focus: { course: nextCourse, mode: 'class', role: '', jd: '', targetTopics: [] },
  };
}

const fail = message => { throw new Error(message); };
const checkedName = value => {
  if (typeof value !== 'string' || !courseKey(value) || value.trim().length > 200) fail('课程名称需为 1–200 字');
  return value.trim();
};
const checkedText = (value, limit, message) => {
  if (typeof value !== 'string' || value.trim().length > limit) fail(message);
  return value.trim();
};
const checkedNumber = (value, min, max, message) => {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) fail(message);
  return value;
};
const checkedTopics = (value, limit = 50) => {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > limit || value.some(topic => typeof topic !== 'string' || topic.trim().length > 200))
    fail('知识点需为不超过 50 项的列表，每项不超过 200 字');
  return unique(value.map(topic => topic.trim()).filter(Boolean));
};

/** 出题守则 (#889): the whole list, strictly read (lib/course-rules.js); null or [] removes them. */
const checkedRules = value => {
  if (value === undefined || value === null) return value;
  try { return validateGenerationRules(value); } catch { return fail(`出题守则最多 ${GENERATION_RULE_LIMITS.count} 条，每条不超过 ${GENERATION_RULE_LIMITS.length} 字`); }
};

/** Optional interview / job-role context stored on a course (#779). */
export function checkedInterview(interview) {
  if (interview === undefined || interview === null) return interview;
  if (typeof interview !== 'object' || Array.isArray(interview)) fail('岗位设置格式不对');
  const role = interview.role === undefined || interview.role === null ? '' : checkedText(interview.role, 200, '岗位名称过长或格式不对');
  const jd = interview.jd === undefined || interview.jd === null ? '' : checkedText(interview.jd, 20000, '岗位说明过长或格式不对');
  const migratedFromFocus = interview.migratedFromFocus === true;
  if (!role && !jd && !migratedFromFocus) return null;
  return { ...(role ? { role } : {}), ...(jd ? { jd } : {}), ...(migratedFromFocus ? { migratedFromFocus: true } : {}) };
}

/** How a course's questions are practised (#1031): `aiGradeFlashcards` lets a flashcard's typed or spoken answer be AI-graded (self-rating stays the default). null clears it. */
export function checkedPractice(practice) {
  if (practice === undefined || practice === null) return practice;
  if (typeof practice !== 'object' || Array.isArray(practice) || Object.keys(practice).some(key => key !== 'aiGradeFlashcards')) fail('练习设置格式不对');
  if (practice.aiGradeFlashcards !== undefined && typeof practice.aiGradeFlashcards !== 'boolean') fail('练习设置格式不对');
  return practice.aiGradeFlashcards ? { aiGradeFlashcards: true } : null;
}

/** A stored exam profile: only what the learner stated, nothing derived. */
export function checkedExam(exam) {
  if (exam === undefined || exam === null) return exam;
  if (typeof exam !== 'object' || Array.isArray(exam)) fail('考试信息格式不对');
  const format = exam.format ?? 'other';
  if (!EXAM_FORMATS.includes(format)) fail('考试形式需为开卷案例、闭卷、混合或其他');
  const out = { format };
  const totalMarks = checkedNumber(exam.totalMarks, EXAM_SETTING_LIMITS.totalMarks.min, EXAM_SETTING_LIMITS.totalMarks.max, '总分需为 1–1000');
  const writingMinutes = checkedNumber(exam.writingMinutes, EXAM_SETTING_LIMITS.writingMinutes.min, EXAM_SETTING_LIMITS.writingMinutes.max, '作答时间需为 1–1440 分钟');
  const readingMinutes = checkedNumber(exam.readingMinutes, EXAM_SETTING_LIMITS.readingMinutes.min, EXAM_SETTING_LIMITS.readingMinutes.max, '阅读时间需为 0–600 分钟');
  const minutesPerMark = checkedNumber(exam.minutesPerMark, EXAM_SETTING_LIMITS.minutesPerMark.min, EXAM_SETTING_LIMITS.minutesPerMark.max, '每分用时需为 0.1–60 分钟');
  Object.assign(out, Object.fromEntries(Object.entries({ totalMarks, writingMinutes, readingMinutes, minutesPerMark }).filter(([, value]) => value !== undefined)));
  if (exam.date !== undefined && exam.date !== null && exam.date !== '') {
    if (typeof exam.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(exam.date) || Number.isNaN(Date.parse(`${exam.date}T00:00:00Z`))) fail('考试日期需为 YYYY-MM-DD');
    out.date = exam.date;
  }
  const sections = exam.sections ?? [];
  if (!Array.isArray(sections) || sections.length > 20) fail('考试部分最多 20 个');
  out.sections = sections.map(section => {
    if (!section || typeof section !== 'object' || Array.isArray(section)) fail('考试部分格式不对');
    const item = { title: checkedText(section.title ?? '', 200, '部分标题过长或格式不对'), topics: checkedTopics(section.topics ?? []) };
    if (!item.title) fail('每个考试部分都需要标题');
    if (section.lecturer !== undefined && section.lecturer !== null && String(section.lecturer).trim()) item.lecturer = checkedText(section.lecturer, 200, '讲师名过长或格式不对');
    const marks = checkedNumber(section.marks, 0, 1000, '部分分值需为 0–1000');
    if (marks !== undefined) item.marks = marks;
    return item;
  });
  return out;
}

/** A stored whole-period study plan (备考计划, docs/review-book.md): only what the learner agreed to, nothing derived. The scheduler (lib/plan-schedule.js)
    expands it over the book's points; the prose fields (missing / rules / notes) are carried for the learner and the next re-draft, never interpreted here.
    Ported from BAXUIE's StudyHub for ZCode 0.4.8 (MIT). */
export function checkedPlan(plan) {
  if (plan === undefined || plan === null) return plan;
  if (typeof plan !== 'object' || Array.isArray(plan)) fail('备考计划格式不对');
  if (plan.version !== 1) fail('备考计划 version 需为 1');
  const out = { version: 1 };
  const status = plan.status ?? 'active';
  if (!['active', 'paused', 'done'].includes(status)) fail('备考计划 status 需为 active、paused 或 done');
  out.status = status;
  // 深度定制's weekly plan (lib/plan-weekly.js): schedule chapter by chapter from the start date, no exam date; only what the learner said is kept, `exam` being the default.
  if (plan.by !== undefined && plan.by !== null) {
    if (!PLAN_BASES.includes(plan.by)) fail('备考计划 by 需为 exam 或 weekly');
    out.by = plan.by;
  }
  const weeks = CUSTOM_LIMITS.chaptersPerWeek;
  if (out.by === 'weekly' && plan.chaptersPerWeek !== undefined && plan.chaptersPerWeek !== null) {
    if (!Number.isInteger(plan.chaptersPerWeek) || plan.chaptersPerWeek < weeks.min || plan.chaptersPerWeek > weeks.max) fail(`每周章数需为 ${weeks.min}–${weeks.max} 的整数`);
    out.chaptersPerWeek = plan.chaptersPerWeek;
  }
  if (plan.startDate !== undefined && plan.startDate !== null && plan.startDate !== '') {
    if (!isDate(plan.startDate)) fail('备考计划开始日期需为 YYYY-MM-DD');
    out.startDate = plan.startDate;
  }
  const minutesPerDay = checkedNumber(plan.minutesPerDay, 15, 960, '每日学习分钟数需为 15–960');
  if (minutesPerDay !== undefined) out.minutesPerDay = minutesPerDay;
  if (plan.studyWeekdays !== undefined && plan.studyWeekdays !== null) {
    const weekdays = plan.studyWeekdays;
    if (!Array.isArray(weekdays) || !weekdays.length || weekdays.length > 7 || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6))
      fail('studyWeekdays 需为 0–6 的星期列表（0 为周日），至少一天');
    out.studyWeekdays = [...new Set(weekdays)].sort((a, b) => a - b);
  }
  const dateList = (value, limit, label) => {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value) || value.length > limit || value.some(date => !isDate(date))) fail(`${label}需为 YYYY-MM-DD 日期列表，最多 ${limit} 个`);
    return [...new Set(value)].sort();
  };
  out.restDates = dateList(plan.restDates, PLAN_LIMITS.restDates, '休息日期 restDates');
  out.mockDates = dateList(plan.mockDates, PLAN_LIMITS.mockDates, '模拟考日期 mockDates');
  const reviewCycleDays = checkedNumber(plan.reviewCycleDays, 2, 30, '复习周期需为 2–30 天');
  if (reviewCycleDays !== undefined) out.reviewCycleDays = Math.round(reviewCycleDays);
  const phases = plan.phases ?? [];
  if (!Array.isArray(phases) || phases.length > PLAN_LIMITS.phases) fail(`备考计划阶段最多 ${PLAN_LIMITS.phases} 个`);
  let previousUntil = null;
  out.phases = phases.map((phase, at) => {
    if (!phase || typeof phase !== 'object' || Array.isArray(phase)) fail('阶段格式不对');
    const item = { name: checkedText(phase.name ?? '', 200, '阶段名称过长或格式不对') };
    if (!item.name) fail('每个阶段都需要名称');
    if (phase.until !== undefined && phase.until !== null && phase.until !== '') {
      if (!isDate(phase.until)) fail('阶段截止日期需为 YYYY-MM-DD');
      item.until = phase.until;
    }
    if (!item.until && at < phases.length - 1) fail('只有最后一个阶段可以不设截止日期');
    if (previousUntil && item.until && item.until <= previousUntil) fail('阶段截止日期需逐个推后');
    if (item.until) previousUntil = item.until;
    if (phase.goal !== undefined && phase.goal !== null && String(phase.goal).trim()) item.goal = checkedText(phase.goal, PLAN_LIMITS.goal, '阶段目标过长');
    return item;
  });
  for (const [key, label] of [['missing', '缺失材料 missing'], ['rules', '调整规则 rules'], ['notes', '备注 notes']]) {
    if (plan[key] !== undefined && plan[key] !== null && String(plan[key]).trim()) out[key] = checkedText(plan[key], PLAN_LIMITS.text, `${label}过长`);
  }
  return out;
}

/** Exam profile with defaults filled (documented at the top of this file). */
export function examProfile(exam) {
  const stated = exam && typeof exam === 'object' ? exam : {};
  const sections = Array.isArray(stated.sections) ? structuredClone(stated.sections) : [];
  const sectionMarks = sections.reduce((sum, section) => sum + (Number(section.marks) || 0), 0);
  let totalMarks = stated.totalMarks ?? (sectionMarks > 0 ? sectionMarks : undefined);
  let writingMinutes = stated.writingMinutes;
  const minutesPerMark = stated.minutesPerMark ?? (totalMarks && writingMinutes ? Math.round(writingMinutes / totalMarks * 100) / 100 : DEFAULT_MINUTES_PER_MARK);
  if (totalMarks === undefined) totalMarks = Math.max(1, Math.round((writingMinutes ?? DEFAULT_WRITING_MINUTES) / minutesPerMark));
  if (writingMinutes === undefined) writingMinutes = Math.round(totalMarks * minutesPerMark);
  const readingMinutes = stated.readingMinutes ?? defaultReadingFor(writingMinutes);
  return { format: EXAM_FORMATS.includes(stated.format) ? stated.format : 'other', totalMarks, writingMinutes, readingMinutes, minutesPerMark,
    ...(stated.date ? { date: stated.date } : {}), sections };
}

/** Whole days from today to the exam date (local calendar), or null. */
export function daysUntilExam(exam, now = new Date()) {
  if (!exam?.date || !/^\d{4}-\d{2}-\d{2}$/.test(exam.date)) return null;
  const [year, month, day] = exam.date.split('-').map(Number);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((new Date(year, month - 1, day) - today) / 86400000);
}

/* ---------- reads ---------- */

export function findCourse(state, ref = {}) {
  const course = courseIndex(state).find(ref);
  if (!course) fail('课程不存在');
  return course;
}

const liveGuidanceIds = (state, ids) => {
  const list = Array.isArray(ids) ? ids : [];
  if (!Array.isArray(state?.sources)) return [...list];
  const existing = new Set(state.sources.map(source => source?.id).filter(Boolean));
  return list.filter(id => existing.has(id));
};

const activeSourcesOf = state => stampSourceVersions(state?.sources || [], state?.documents)
  .filter(source => source && notExamPointList(source) && !source.archived && !source.historical);

/** A course with how much of the library it holds, and whether it counts (`active`; `explicit`: its own setting; `inactiveBy`: the parked parent). */
export function courseView(state, course, index = courseIndex(state), counts = null, rules = courseActivityRules(state)) {
  const count = list => (list || []).filter(deck => !deck.archived && !deck.systemKind && courseIdOf(deck, index) === course.id).length;
  const { virtual, active: _own, ...stored } = course;
  const cloned = structuredClone(stored);
  if (Array.isArray(cloned.guidanceSourceIds)) cloned.guidanceSourceIds = liveGuidanceIds(state, cloned.guidanceSourceIds);
  return { ...cloned, ...(virtual ? { virtual: true } : {}), decks: counts ? counts.decks.get(course.id) || 0 : count(state.decks),
    drafts: counts ? counts.drafts.get(course.id) || 0 : count(state.drafts),
    sources: counts ? counts.sources.get(course.id) || 0 : activeSourcesOf(state).filter(source => courseIdsOf(source, index).includes(course.id)).length,
    ...activityFields(rules, course.name) };
}

/** Courses in library order (as the course switcher lists them), then the rest. */
export function courseList(state, order = []) {
  const index = courseIndex(state);
  const ranked = unique(order.map(name => index.resolve(name)).filter(Boolean));
  const rules = courseActivityRules(state);
  // One pass over decks, drafts and active current-version sources counts them per course (#1323-6).
  const counts = { decks: new Map(), drafts: new Map(), sources: new Map() };
  const tally = (map, id) => map.set(id, (map.get(id) || 0) + 1);
  for (const [field, list] of [['decks', state.decks], ['drafts', state.drafts]])
    for (const deck of list || []) if (!deck.archived && !deck.systemKind) tally(counts[field], courseIdOf(deck, index));
  const sourceIds = activeSourcesOf(state).map(source => courseIdsOf(source, index));
  for (const ids of sourceIds) for (const id of new Set(ids)) tally(counts.sources, id);
  const views = unique([...ranked, ...index.entities]).map(course => courseView(state, course, index, counts, rules));
  // A parent course also holds what its chapters hold ("含子课程"): decksTotal / sourcesTotal add the whole subtree.
  const known = courseKnown(knownCourseNames(state)), totals = new Map();
  const bump = (name, field) => { for (const path of courseAncestors(name, known)) { const row = totals.get(path) || { decks: 0, sources: 0 }; row[field]++; totals.set(path, row); } };
  for (const deck of state.decks || []) if (!deck.archived && !deck.systemKind) { const name = courseOf(deck, index); if (name) bump(name, 'decks'); }
  for (const ids of sourceIds) {
    const names = ids.map(id => index.byId.get(id)?.name).filter(Boolean);
    for (const path of new Set(names.flatMap(name => courseAncestors(name, known)))) { const row = totals.get(path) || { decks: 0, sources: 0 }; row.sources++; totals.set(path, row); }
  }
  return views.map(view => ({ ...view, decksTotal: totals.get(coursePath(view.name, known))?.decks || 0, sourcesTotal: totals.get(coursePath(view.name, known))?.sources || 0 }));
}

/** Only this course's own saved 出题守则 (no ancestor inheritance); use for editing/write-back so parent rules are never copied into a child. */
export function ownGenerationRulesOf(state, name) {
  const course = keyMap((Array.isArray(state?.courses) ? state.courses : []).filter(validEntity)).get(courseKey(name));
  return normalizeGenerationRules(course?.generationRules);
}

/** Resolve course ancestry from most specific (self) to top-level parent along `courseAncestors`. */
export function resolveCourseChain(state, courseRef) {
  const index = courseIndex(state || {});
  const refObj = typeof courseRef === "string"
    ? (index.find({ id: courseRef }) ? { id: courseRef } : { name: courseRef })
    : (courseRef && typeof courseRef === "object" ? courseRef : {});
  const direct = index.find(refObj);
  const targetName = direct?.name || (typeof courseRef === "string" ? courseRef.trim() : typeof refObj.name === "string" ? refObj.name.trim() : "");
  if (!targetName || targetName === "*") return { direct: null, chain: [], targetName: "" };
  const hasStateCarriers = Array.isArray(state?.decks) || Array.isArray(state?.sources) || Array.isArray(state?.drafts);
  const known = unique([...(hasStateCarriers ? knownCourseNames(state) : []), ...index.entities.map(item => item.name), targetName]);
  const ancestors = courseAncestors(targetName, known);
  const chain = [];
  const seen = new Set();
  const push = record => { if (record && !seen.has(record.id)) { seen.add(record.id); chain.push(record); } };
  push(direct);
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const path = ancestors[i];
    const matched = index.entities.find(item => coursePath(item.name, known) === path) || index.resolve(path);
    push(matched);
  }
  return { direct, chain, targetName };
}

/** The effective 出题守则 of `name`, inheriting along `courseAncestors` (most specific child rules first, then nearest parent, capped at 12). `state` needs only `courses`. */
export function generationRulesOf(state, name) {
  if (typeof name !== "string" || !name.trim() || name === "*") return [];
  const courses = (Array.isArray(state?.courses) ? state.courses : []).filter(validEntity);
  if (!courses.some(course => Array.isArray(course.generationRules) && course.generationRules.length)) return [];
  const { chain } = resolveCourseChain({ ...state, courses }, name);
  const collected = [];
  for (const record of chain) {
    if (Array.isArray(record.generationRules) && record.generationRules.length) collected.push(...record.generationRules);
  }
  return normalizeGenerationRules(collected);
}
/** The module overrides a run of `kind` for `course` is sent (#889): its own `moduleOverrides`, with the course's 出题守则 as they are now in place of any it
    carried; a case paper takes none. undefined when nothing is left. The one rule for every way a run is asked: generate, a selected passage, the estimate. */
export function runModuleOverrides(state, { kind, course, moduleOverrides }) {
  return withCourseRules(moduleOverrides, takesGenerationRules(kind) ? generationRulesOf(state, course) : []);
}

/** Whether `draft` was reviewed against 出题守则 its course no longer has (lib/course-rules.js draftRulesChanged, with the rules as saved now). */
export function draftCourseRulesChanged(state, draft) {
  return draftRulesChanged(draft, generationRulesOf(state, rulesCourseOfDraft(draft)));
}

/** Unified course profile resolution along `courseAncestors` (child-first, parent-fallback) for exam, guidanceSourceIds, focusTopics, practice and caseTypes. */
export function resolveCourseProfileRecord(state, courseRef) {
  const { direct, chain, targetName } = resolveCourseChain(state, courseRef);
  if (!targetName || !chain.length) return null;
  const inheritedSources = new Set();
  const noteSource = record => { if (record && record !== direct) inheritedSources.add(record.name); };
  const mergedExam = {};
  let examFormatSource = null;
  const pickExam = (field, predicate = value => value !== undefined && value !== null && value !== "") => {
    for (const record of chain) {
      const value = record.exam?.[field];
      if (predicate(value)) { mergedExam[field] = value; noteSource(record); return record; }
    }
    return null;
  };
  const formatRec = pickExam("format", value => EXAM_FORMATS.includes(value));
  if (formatRec) examFormatSource = formatRec.name;
  pickExam("date");
  const marksRec = pickExam("totalMarks", value => Number(value) > 0);
  const paceRec = pickExam("minutesPerMark", value => Number(value) > 0);
  if (paceRec === null) {
    for (const record of chain) {
      const ex = record.exam;
      if (Number(ex?.totalMarks) > 0 && Number(ex?.writingMinutes) > 0) {
        mergedExam.minutesPerMark = Math.round(ex.writingMinutes / ex.totalMarks * 100) / 100;
        noteSource(record);
        break;
      }
    }
  }
  const childOverrodeMarks = marksRec && marksRec === direct && !(Number(direct.exam?.writingMinutes) > 0);
  if (!childOverrodeMarks) pickExam("writingMinutes", value => Number(value) > 0);
  pickExam("readingMinutes", value => Number.isFinite(Number(value)) && Number(value) >= 0);
  for (const record of chain) {
    if (Array.isArray(record.exam?.sections) && record.exam.sections.length) {
      mergedExam.sections = structuredClone(record.exam.sections);
      noteSource(record);
      break;
    }
  }
  const existingSources = Array.isArray(state?.sources) ? new Set(state.sources.map(source => source?.id).filter(Boolean)) : null;
  const guidanceSourceIds = [];
  const seenGuidance = new Set();
  for (const record of chain) {
    for (const gid of record.guidanceSourceIds || []) {
      if (typeof gid !== "string" || !gid || seenGuidance.has(gid)) continue;
      if (existingSources && !existingSources.has(gid)) continue;
      seenGuidance.add(gid);
      guidanceSourceIds.push(gid);
      noteSource(record);
    }
  }
  const focusTopics = [];
  const seenTopics = new Set();
  for (const record of chain) {
    for (const topic of record.focusTopics || []) {
      const clean = typeof topic === "string" ? topic.trim() : "";
      if (!clean || seenTopics.has(clean)) continue;
      seenTopics.add(clean);
      focusTopics.push(clean);
      noteSource(record);
    }
  }
  let practice;
  for (const record of chain) {
    if (typeof record.practice?.aiGradeFlashcards === "boolean") {
      practice = { ...structuredClone(record.practice), aiGradeFlashcards: record.practice.aiGradeFlashcards };
      noteSource(record);
      break;
    }
  }
  let caseTypes;
  for (const record of chain) {
    if (Array.isArray(record.caseTypes) && record.caseTypes.length) {
      caseTypes = structuredClone(record.caseTypes);
      noteSource(record);
      break;
    }
  }
  const hasExam = Object.keys(mergedExam).length > 0;
  const inheritedFrom = chain.filter(record => record !== direct && inheritedSources.has(record.name)).map(record => record.name);
  return {
    courseId: direct?.id ?? chain[0]?.id ?? null,
    name: direct?.name ?? targetName,
    ...(hasExam ? { exam: examProfile(mergedExam) } : {}),
    guidanceSourceIds,
    focusTopics,
    ...(practice ? { practice } : {}),
    ...(caseTypes ? { caseTypes } : {}),
    ...(examFormatSource ? { examFormatSource } : {}),
    ...(inheritedFrom.length ? { inheritedFrom } : {}),
  };
}

export function courseProfile(course, state = null) {
  if (state) {
    const resolved = resolveCourseProfileRecord(state, course?.id ? { id: course.id, name: course.name } : course);
    if (resolved) return { ...resolved, exam: resolved.exam ?? examProfile(course?.exam) };
  }
  const examFormatSource = EXAM_FORMATS.includes(course?.exam?.format) ? course.name : null;
  return { courseId: course.id, name: course.name, exam: examProfile(course.exam),
    guidanceSourceIds: state ? liveGuidanceIds(state, course.guidanceSourceIds) : [...(course.guidanceSourceIds || [])],
    focusTopics: [...(course.focusTopics || [])],
    ...(course.practice && typeof course.practice === "object" ? { practice: structuredClone(course.practice) } : {}),
    // The course's own question types of 分析题 (lib/case-types.js), when it has any.
    ...(Array.isArray(course.caseTypes) && course.caseTypes.length ? { caseTypes: structuredClone(course.caseTypes) } : {}),
    ...(examFormatSource ? { examFormatSource } : {}) };
}

/* ---------- writes (pure: callers run them inside one store transaction) ---------- */

const persist = (state, course) => {
  if (!Array.isArray(state.courses)) state.courses = [];
  let stored = state.courses.find(item => item.id === course.id);
  if (!stored) {
    const { virtual: _virtual, ...rest } = structuredClone(course);
    stored = { ...rest, createdAt: rest.createdAt || new Date().toISOString() };
    state.courses.push(stored);
  }
  return stored;
};

export function saveCourse(state, args = {}) {
  const name = checkedName(args.name);
  const index = courseIndex(state);
  let course;
  if (args.id !== undefined) {
    course = index.byId.get(args.id) || fail('课程不存在');
    if (courseKey(course.name) !== courseKey(name)) fail('课程改名请使用「改名」（course.rename），以便同步更新题组和资料');
  } else course = index.resolve(name) || { id: allocateId(name, new Set(index.byId.keys())), name, aliases: [], createdAt: null, guidanceSourceIds: [], focusTopics: [] };
  const exam = args.exam === undefined ? undefined : checkedExam(args.exam);
  const plan = args.plan === undefined ? undefined : checkedPlan(args.plan);
  const custom = checkedCustom(args.custom);
  const method = checkedMethod(args.method);
  const interview = checkedInterview(args.interview);
  const practice = checkedPractice(args.practice);
  const generationRules = checkedRules(args.generationRules);
  const terms = checkedTerms(args.terms);
  const notationOverrides = checkedNotationOverrides(args.notationOverrides);
  let guidanceSourceIds;
  if (args.guidanceSourceIds !== undefined) {
    if (!Array.isArray(args.guidanceSourceIds) || args.guidanceSourceIds.length > 50 || args.guidanceSourceIds.some(id => typeof id !== 'string' || !id))
      fail('考官指引资料最多 50 份');
    const requested = unique(args.guidanceSourceIds);
    if (Array.isArray(state.sources)) {
      const existingIds = new Set(state.sources.map(source => source.id));
      const priorDangling = new Set((course.guidanceSourceIds || []).filter(id => !existingIds.has(id)));
      // Self-heal pre-existing dangling IDs from permanently deleted sources while still rejecting newly supplied missing IDs (#1323-7).
      if (requested.some(id => !existingIds.has(id) && !priorDangling.has(id)))
        fail('考官指引里有资料不存在，请刷新后重选');
      guidanceSourceIds = requested.filter(id => existingIds.has(id));
      if (guidanceSourceIds.some(id => state.sources.some(source => source.id === id && isLibraryListSource(source))))
        fail('考点清单和课程总纲不能当作考官指引资料');
    } else {
      guidanceSourceIds = requested;
    }
  }
  const focusTopics = checkedTopics(args.focusTopics);
  let caseTypes;
  try { caseTypes = checkedCaseTypes(args.caseTypes); } catch (error) { fail(error.message); }
  const stored = persist(state, course);
  if (stored.name !== name && courseKey(stored.name) === courseKey(name)) stored.name = name;
  if (exam === null) delete stored.exam; else if (exam !== undefined) stored.exam = exam;
  if (plan === null) delete stored.plan;
  // A plan without a start date starts on the day it is agreed to, and keeps it: the schedule must not drift as the days pass, and saving the plan again
  // (a new daily minutes, a rest day) does not restart its review cycle. A new plan is one saved with no plan stored (the first, or after `plan: null`),
  // or one that names a start date.
  else if (plan !== undefined) stored.plan = { startDate: stored.plan?.startDate ?? localDate(), ...plan, updatedAt: new Date().toISOString() };
  if (custom === null) delete stored.custom;
  else if (custom !== undefined) stored.custom = { ...custom, updatedAt: new Date().toISOString() };
  // 学法 (#775): the course's own copy of a method; null detaches it and the default package applies again.
  if (method === null) delete stored.method;
  else if (method !== undefined) stored.method = { ...method, updatedAt: new Date().toISOString() };
  if (practice === null) delete stored.practice; else if (practice !== undefined) stored.practice = practice;
  if (interview === null) delete stored.interview;
  else if (interview !== undefined) stored.interview = { ...(stored.interview?.migratedFromFocus ? { migratedFromFocus: true } : {}), ...interview };
  if (guidanceSourceIds !== undefined) stored.guidanceSourceIds = guidanceSourceIds;
  else if (Array.isArray(state.sources) && Array.isArray(stored.guidanceSourceIds)) stored.guidanceSourceIds = liveGuidanceIds(state, stored.guidanceSourceIds);
  if (focusTopics !== undefined) stored.focusTopics = focusTopics;
  if (caseTypes !== undefined) { if (caseTypes.length) stored.caseTypes = caseTypes; else delete stored.caseTypes; }
  if (generationRules !== undefined) { if (generationRules?.length) stored.generationRules = generationRules; else delete stored.generationRules; }
  if (terms === null) delete stored.terms; else if (terms !== undefined) stored.terms = terms;
  if (notationOverrides === null) delete stored.notationOverrides; else if (notationOverrides !== undefined) stored.notationOverrides = notationOverrides;
  stored.aliases ||= []; stored.guidanceSourceIds ||= []; stored.focusTopics ||= [];
  stored.updatedAt = new Date().toISOString();
  return stored;
}

/** The stored record of a course (created when only a name or an implicit parent existed), for writers that must keep a setting on it. */
function ensureCourse(state, name) {
  const index = courseIndex(state);
  const course = index.resolve(name) || { id: allocateId(name, new Set(index.byId.keys())), name: name.trim(), aliases: [], createdAt: null, guidanceSourceIds: [], focusTopics: [] };
  const stored = persist(state, course);
  stored.aliases ||= []; stored.guidanceSourceIds ||= []; stored.focusTopics ||= [];
  return stored;
}

/**
 * Park or revive a course (`active` false / true). Idempotent; never touches a card, run, attempt or schedule.
 * - parking writes `active: false` on the course; its chapters follow it unless they carry their own setting, and
 *   `withSubCourses: false` keeps the chapters going by giving each one an explicit `active: true`;
 * - activating removes the setting, or, when a parked parent would still park the course, writes `active: true`.
 * Reports how much it changes: `decks`, `due`, `overdue` (cards due now, before today began) of the decks whose state
 * flipped, the `subCourses` that went with it, and whether the learner's `current` course is inside it.
 */
export function setCourseActive(state, args = {}, now = Date.now()) {
  if (typeof args.active !== 'boolean') fail('有效状态需为 true 或 false');
  if (args.withSubCourses !== undefined && typeof args.withSubCourses !== 'boolean') fail('连同子课程需为 true 或 false');
  const index = courseIndex(state), ref = args.id ?? args.courseId;
  let found = ref !== undefined ? index.byId.get(ref) : args.name !== undefined ? index.resolve(args.name) : fail('请指定课程');
  // Defense against implicit parent hijacking a renamed course via old alias (#1323-8):
  // when targeting by name and `resolve` only matched an alias while `name` itself is an implicit parent, target that parent.
  if (found && ref === undefined && typeof args.name === 'string' && courseKey(found.name) !== courseKey(args.name)
    && courseScopes(state).some(item => courseKey(item) === courseKey(args.name))) {
    found = null;
  }
  // A parent nobody filed anything under is a course too ("Lone" for "Lone / ch 1").
  if (!found && ref === undefined && typeof args.name === 'string' && courseKey(args.name) && courseScopes(state).some(name => courseKey(name) === courseKey(args.name)))
    found = { id: allocateId(args.name.trim(), new Set(index.byId.keys())), name: args.name.trim(), aliases: [], createdAt: null, guidanceSourceIds: [], focusTopics: [] };
  if (!found) fail('课程不存在');
  const name = found.name, before = courseActivityRules(state), known = courseKnown(knownCourseNames(state));
  const own = typeof found.active === 'boolean' ? found.active : undefined;
  const self = coursePath(name, known), within = courseScope(name, known), seen = new Set([self]);
  const below = courseScopes(state).filter(item => courseKey(item) && within(item) && !seen.has(coursePath(item, known)) && seen.add(coursePath(item, known)));
  let desired;
  if (!args.active) desired = false;
  else {
    const bare = { ...state, courses: (state.courses || []).map(course => course.id === found.id ? Object.fromEntries(Object.entries(course).filter(([field]) => field !== 'active')) : course) };
    desired = courseActivityRules(bare).status(name).active ? undefined : true;
  }
  const kept = !args.active && args.withSubCourses === false ? below.filter(item => { const status = before.status(item); return status.active && status.explicit === undefined; }) : [];
  const changed = desired !== own || kept.length > 0;
  const wasActive = new Map((state.decks || []).map(deck => [deck.id, before.deckActive(deck)]));
  if (changed) {
    const stamp = new Date(now).toISOString();
    if (desired !== own) {
      const stored = persist(state, found);
      stored.aliases ||= []; stored.guidanceSourceIds ||= []; stored.focusTopics ||= [];
      if (desired === undefined) delete stored.active; else stored.active = desired;
      stored.updatedAt = stamp;
    }
    for (const item of kept) { const stored = ensureCourse(state, item); stored.active = true; stored.updatedAt = stamp; }
  }
  const after = courseActivityRules(state);
  const flipped = (state.decks || []).filter(deck => !deck.archived && !deck.systemKind && wasActive.get(deck.id) !== after.deckActive(deck));
  const focus = state.focus?.course;
  return { id: found.id, name, active: after.status(name).active, explicit: changed ? desired : own, changed,
    decks: flipped.length, ...dueOf(flipped, latestOutcomes(state.attempts || []), now),
    subCourses: below.filter(item => before.status(item).active !== after.status(item).active), kept,
    current: typeof focus === 'string' && !!courseKey(focus) && within(focus) };
}

function collectBookLeaves(nodes) {
  return (nodes || []).flatMap(node => (node?.leaf ? [node] : collectBookLeaves(node?.children)));
}

/** Park learner-owned notes, Q&A, forked generated pages, and unplaced text from `sourceDoc` into `primaryDoc` unplaced.md (#1323-4). */
function parkMergedBookText(primaryDoc, sourceDoc, sourceCourseName) {
  const srcFiles = sourceDoc?.files || {};
  const chunks = [];
  let seq = 1;
  const tidy = (text, hid) => relabelFootnotes(hid ? cutOwnLinks(text, hid) : String(text), label => `${label}-m${seq++}`);
  const leaves = collectBookLeaves(sourceDoc?.manifest?.nodes);
  const visited = new Set();
  for (const leaf of leaves) {
    const parts = [];
    const genName = `${leaf.id}.gen.md`, mineName = `${leaf.id}.mine.md`, qaName = `${leaf.id}.qa.md`;
    visited.add(genName); visited.add(mineName); visited.add(qaName);
    if (srcFiles[genName]?.forked && String(srcFiles[genName]?.text ?? '').trim()) parts.push(tidy(srcFiles[genName].text, leaf.hid).trim());
    if (String(srcFiles[mineName]?.text ?? '').trim()) parts.push(tidy(srcFiles[mineName].text, leaf.hid).trim());
    if (String(srcFiles[qaName]?.text ?? '').trim()) parts.push(tidy(srcFiles[qaName].text, leaf.hid).trim());
    if (parts.length) {
      const heading = `### ${String(leaf.title || leaf.id).replace(/\s+/g, ' ').trim()} (${sourceCourseName})`;
      chunks.push([heading, ...parts].join('\n\n'));
    }
  }
  const srcUnplaced = String(srcFiles['unplaced.md']?.text ?? '').trim();
  if (srcUnplaced) chunks.push(tidy(srcUnplaced, null).trim());
  if (!chunks.length) return false;
  primaryDoc.files ||= {};
  const prev = primaryDoc.files['unplaced.md'] || { text: '', version: 1 };
  const combined = [String(prev.text ?? '').trim(), chunks.join('\n\n')].filter(Boolean).join('\n\n');
  primaryDoc.files['unplaced.md'] = { ...prev, text: combined, version: (prev.version || 0) + 1 };
  primaryDoc.revision = (primaryDoc.revision || 0) + 1;
  primaryDoc.updatedAt = new Date().toISOString();
  return true;
}

/** Point every record that belongs to one of `fromIds` at `target` (name and id). */
function relabel(state, belongs, target, { merge = false } = {}) {
  const updated = {};
  const count = field => { updated[field] = (updated[field] || 0) + 1; };
  const sources = state.sources || [];
  const hasPrimaryOutline = merge && sources.some(s => isCourseOutlineSource(s) && !s.archived && courseKey(s.courseOutline.course) === courseKey(target.name));
  const hasPrimaryNotes = merge && sources.some(s => isCourseNotesSource(s) && !s.archived && courseKey(s.courseNotes.course) === courseKey(target.name));
  const hasPrimaryInventory = merge && sources.some(s => isCourseInventorySource(s) && !s.archived && courseKey(s.courseInventory.course) === courseKey(target.name));
  const primaryBookDoc = merge ? sources.find(s => isCourseBookDocSource(s) && !s.archived && courseKey(s.bookDoc.course) === courseKey(target.name)) : null;
  for (const field of ['sources', 'audioResults']) for (const source of state[field] || []) {
    let touched = false;
    if (Array.isArray(source.courses) && source.courses.some(belongs)) {
      source.courses = unique(source.courses.map(name => belongs(name) ? target.name : name));
      touched = true;
    }
    if (belongs(source.course)) { source.course = target.name; touched = true; }
    if (belongs(source.audio?.course)) { source.audio = { ...source.audio, course: target.name }; touched = true; }
    if (field === 'sources') {
      if (isCourseOutlineSource(source) && belongs(source.courseOutline.course)) {
        source.courseOutline = { ...source.courseOutline, course: target.name };
        if (hasPrimaryOutline && !source.archived) source.archived = true;
        touched = true;
      }
      if (isCourseNotesSource(source) && belongs(source.courseNotes.course)) {
        source.courseNotes = { ...source.courseNotes, course: target.name };
        if (hasPrimaryNotes && !source.archived) source.archived = true;
        touched = true;
      }
      if (isCourseInventorySource(source) && belongs(source.courseInventory.course)) {
        source.courseInventory = { ...source.courseInventory, course: target.name };
        if (hasPrimaryInventory && !source.archived) source.archived = true;
        touched = true;
      }
      if (isCourseBookDocSource(source) && belongs(source.bookDoc.course)) {
        const oldBookCourse = source.bookDoc.course;
        if (primaryBookDoc && primaryBookDoc.id !== source.id && !source.archived) {
          parkMergedBookText(primaryBookDoc.bookDoc, source.bookDoc, oldBookCourse);
          source.archived = true;
        }
        source.bookDoc = { ...source.bookDoc, course: target.name };
        if (typeof source.title === 'string' && source.title.includes(' · ')) {
          source.title = `${source.title.split(' · ')[0]} · ${target.name}`;
        }
        touched = true;
      }
    }
    if (touched) count(field);
  }
  for (const field of ['decks', 'drafts']) for (const deck of state[field] || []) {
    let touched = false;
    if (belongs(nameOf(deck))) { deck.course = target.name; deck.courseId = target.id; if ((deck.companionDeck || deck.companionCatchup) && belongs(deck.folder)) deck.folder = target.name; if (belongs(deck.companionSupplementFor)) deck.companionSupplementFor = target.id; touched = true; }
    if (belongs(deck.editorial?.generation?.course)) { deck.editorial.generation.course = target.name; touched = true; }
    if (touched) count(field);
  }
  for (const run of state.runs || []) if (belongs(run.course)) { run.course = target.name; count('runs'); }
  for (const session of state.workflowSessions || []) if (belongs(session.course?.name)) { session.course.name = target.name; count('workflowSessions'); }
  for (const session of state.studySessions || []) {
    let touched = false;
    if (belongs(session.courseId)) { session.courseId = target.name; touched = true; }
    if (belongs(session.course)) { session.course = target.name; touched = true; }
    if (touched) count('studySessions');
  }
  if (state.focus && belongs(state.focus.course)) { state.focus = { ...state.focus, course: target.name }; updated.focus = 1; }
  if (state.learner && typeof state.learner === 'object') {
    let learnerTouched = false;
    if (state.learner.examCoach && typeof state.learner.examCoach === 'object' && !Array.isArray(state.learner.examCoach)) {
      for (const [key, spec] of Object.entries(state.learner.examCoach)) {
        if (key === '__default__' || !belongs(key) || courseKey(key) === courseKey(target.name)) continue;
        delete state.learner.examCoach[key];
        const existing = state.learner.examCoach[target.name];
        if (existing && typeof existing === 'object') {
          const mergedStems = unique([
            ...(Array.isArray(existing.exposedSampleStems) ? existing.exposedSampleStems : []),
            ...(Array.isArray(spec?.exposedSampleStems) ? spec.exposedSampleStems : []),
          ]);
          if (mergedStems.length) existing.exposedSampleStems = mergedStems;
        } else if (spec && typeof spec === 'object') {
          const moved = structuredClone(spec);
          if ('course' in moved) moved.course = target.name;
          state.learner.examCoach[target.name] = moved;
        }
        learnerTouched = true;
      }
    }
    for (const bullet of state.learner.bullets || []) {
      if (!bullet || typeof bullet !== 'object') continue;
      if (belongs(bullet.course)) { bullet.course = target.name; learnerTouched = true; }
      for (const ref of bullet.refs || []) {
        if (ref && ref.kind === 'hid' && belongs(ref.course)) { ref.course = target.name; learnerTouched = true; }
      }
    }
    for (const fact of state.learner.atomicFacts || []) {
      if (fact && typeof fact === 'object' && belongs(fact.course)) { fact.course = target.name; learnerTouched = true; }
    }
    if (learnerTouched) count('learner');
  }
  return updated;
}

export function renameCourse(state, args = {}) {
  const name = checkedName(args.name);
  const index = courseIndex(state);
  const course = index.byId.get(args.id) || fail('课程不存在');
  const previous = course.name;
  const known = courseKnown(knownCourseNames(state));
  if (courseRelative(name, previous, known) !== null) fail('不能把父课程改名为它自己的子课程');
  const clash = index.resolve(name);
  if (clash && clash.id !== course.id) fail('已有同名课程，如需并为一门请用合并');

  // Collect all descendant child courses (multi-level and no-space like OS/01) and validate atomically before writing (#1323-8).
  const descendants = index.entities
    .filter(entity => entity.id !== course.id && courseRelative(entity.name, previous, known) !== null)
    .map(entity => {
      const rel = courseRelative(entity.name, previous, known);
      const nextName = checkedName(`${name} / ${rel}`);
      return { entity, previousName: entity.name, nextName };
    });
  const renameIds = new Set([course.id, ...descendants.map(item => item.entity.id)]);
  const plannedKeys = new Set([courseKey(name)]);
  for (const item of descendants) {
    const key = courseKey(item.nextName);
    if (plannedKeys.has(key)) fail('改名后存在重名子课程，请换一个课程名');
    plannedKeys.add(key);
    const childClash = index.resolve(item.nextName);
    if (childClash && !renameIds.has(childClash.id)) fail('改名后的子课程与已有课程重名，请换一个课程名');
  }

  const stamp = new Date().toISOString();
  const updated = {};
  const mergeCounts = part => {
    for (const [k, v] of Object.entries(part)) updated[k] = (updated[k] || 0) + v;
  };

  // Rename parent + all descendant children atomically, each preserving its own ID and alias history.
  const renameOne = (entity, nextName) => {
    const belongs = value => typeof value === 'string' && index.resolve(value)?.id === entity.id;
    const stored = persist(state, entity);
    const prevName = stored.name;
    stored.aliases = unique([...(stored.aliases || []), prevName]).filter(alias => courseKey(alias) !== courseKey(nextName));
    stored.name = nextName;
    stored.updatedAt = stamp;
    stored.guidanceSourceIds ||= []; stored.focusTopics ||= [];
    mergeCounts(relabel(state, belongs, stored));
    return { stored, prevName };
  };

  const { stored } = renameOne(course, name);
  const subCourses = descendants.map(({ entity, nextName }) => {
    const { stored: childStored, prevName } = renameOne(entity, nextName);
    return { id: childStored.id, previousName: prevName, name: childStored.name };
  });
  syncCourseReferences(state);
  return { course: courseView(state, stored), previousName: previous, updated, ...(subCourses.length ? { subCourses } : {}) };
}

export function mergeCourses(state, args = {}) {
  const index = courseIndex(state);
  if (!Array.isArray(args.from) || !args.from.length || args.from.length > 20 || args.from.some(id => typeof id !== 'string'))
    fail('请选择 1–20 门要合并的课程');
  const into = index.byId.get(args.into) || fail('课程不存在');
  const from = unique(args.from).map(id => index.byId.get(id) || fail('课程不存在'));
  if (from.some(course => course.id === into.id)) fail('不能把课程合并到它自己，请选择要合并的其他课程');
  const fromIds = new Set(from.map(course => course.id));
  const belongs = value => typeof value === 'string' && fromIds.has(index.resolve(value)?.id);
  const stored = persist(state, into);
  stored.aliases = unique([...(stored.aliases || []), ...from.flatMap(course => [course.name, ...(course.aliases || [])])])
    .filter(alias => courseKey(alias) !== courseKey(stored.name));
  stored.guidanceSourceIds = liveGuidanceIds(state, unique([...(stored.guidanceSourceIds || []), ...from.flatMap(course => course.guidanceSourceIds || [])]));
  stored.focusTopics = unique([...(stored.focusTopics || []), ...from.flatMap(course => course.focusTopics || [])]);
  if (!stored.exam) { const exam = from.find(course => course.exam)?.exam; if (exam) stored.exam = structuredClone(exam); }
  if (!stored.plan) { const plan = from.find(course => course.plan)?.plan; if (plan) stored.plan = structuredClone(plan); }
  if (!stored.custom) { const custom = from.find(course => course.custom)?.custom; if (custom) stored.custom = structuredClone(custom); }
  if (!stored.method) { const method = from.find(course => course.method)?.method; if (method) stored.method = structuredClone(method); }
  if (!stored.interview) { const interview = from.find(course => course.interview)?.interview; if (interview) stored.interview = structuredClone(interview); }
  const mergedRules = normalizeGenerationRules([
    ...(stored.generationRules || []),
    ...from.flatMap(course => course.generationRules || []),
  ]);
  if (mergedRules.length) stored.generationRules = mergedRules;
  let mergedTerms = stored.terms;
  for (const course of from) if (course.terms) mergedTerms = mergeCourseTerms(mergedTerms, course.terms);
  if (mergedTerms?.items?.length) stored.terms = mergedTerms;
  let mergedNotation = stored.notationOverrides;
  for (const course of from) if (course.notationOverrides?.length) mergedNotation = mergeNotationOverrides(mergedNotation, course.notationOverrides);
  if (mergedNotation?.length) stored.notationOverrides = mergedNotation;
  const mergedCompanions = [];
  const companionRedirects = new Map();
  for (const raw of [...(stored.companions || []), ...from.flatMap(course => course.companions || [])]) {
    if (!raw?.id) continue;
    const item = structuredClone(raw);
    const hitIdx = mergedCompanions.findIndex(cur =>
      cur.id === item.id
      || (item.linkedPath && cur.linkedPath && item.linkedPath === cur.linkedPath)
      || (item.lessonId && item.lessonId === cur.lessonId && companionTargetScope(item) === companionTargetScope(cur)));
    if (hitIdx < 0) {
      mergedCompanions.push(item);
      continue;
    }
    const cur = mergedCompanions[hitIdx];
    const lComp = Boolean(cur?.progress?.completed), rComp = Boolean(item?.progress?.completed);
    const lProg = Boolean(cur?.progress), rProg = Boolean(item?.progress);
    const lTime = String(cur?.updatedAt || cur?.createdAt || ''), rTime = String(item?.updatedAt || item?.createdAt || '');
    const pickRight = lComp !== rComp ? rComp : lProg !== rProg ? rProg : rTime > lTime;
    const preferred = pickRight ? item : cur;
    const other = pickRight ? cur : item;
    const winner = {
      ...other,
      ...preferred,
      progress: preferred.progress ?? other.progress ?? null,
      ...(preferred.sourceId || other.sourceId ? { sourceId: preferred.sourceId || other.sourceId } : {}),
    };
    mergedCompanions[hitIdx] = winner;
    if (other.id && other.id !== winner.id) companionRedirects.set(other.id, winner.id);
  }
  if (mergedCompanions.length) stored.companions = mergedCompanions;
  if (companionRedirects.size > 0) {
    for (const field of ['decks', 'drafts']) for (const deck of state[field] || []) {
      if (deck?.companionId && companionRedirects.has(deck.companionId)) deck.companionId = companionRedirects.get(deck.companionId);
      for (const card of deck?.cards || []) {
        if (card?.companionRef?.companionId && companionRedirects.has(card.companionRef.companionId)) {
          card.companionRef.companionId = companionRedirects.get(card.companionRef.companionId);
        }
      }
    }
    for (const source of state.sources || []) {
      if (source?.companionId && companionRedirects.has(source.companionId)) source.companionId = companionRedirects.get(source.companionId);
    }
  }
  if (Array.isArray(state.decks)) {
    const isSupOfStored = deck => deck && !deck.archived && deck.companionSupplementFor === stored.id;
    const isSupOfFrom = deck => deck && !deck.archived && (fromIds.has(deck.companionSupplementFor) || belongs(deck.companionSupplementFor));
    const isCatchupOfStored = deck => deck && !deck.archived && deck.companionCatchup && (deck.courseId === stored.id || courseKey(deck.course) === courseKey(stored.name));
    const isCatchupOfFrom = deck => deck && !deck.archived && deck.companionCatchup && (fromIds.has(deck.courseId) || belongs(deck.course));
    const supDecks = [...state.decks.filter(isSupOfStored), ...state.decks.filter(d => !isSupOfStored(d) && isSupOfFrom(d))];
    const catchupDecks = [...state.decks.filter(isCatchupOfStored), ...state.decks.filter(d => !isCatchupOfStored(d) && isCatchupOfFrom(d))];
    const dropDecks = new Set();
    const mergeCompanionGroup = (group) => {
      if (!group.length) return;
      const primary = group[0];
      primary.cards ||= [];
      for (let i = 1; i < group.length; i++) {
        const donor = group[i];
        if (!donor || donor === primary || dropDecks.has(donor)) continue;
        const donorCards = donor.cards || [];
        const moved = new Set(donorCards.map(c => c.id).filter(Boolean));
        const primaryIds = new Set(primary.cards.map(c => c.id).filter(Boolean));
        const usedIds = new Set([...primaryIds, ...moved]);
        const idMap = new Map();
        for (const card of donorCards) {
          if (!card?.id) continue;
          if (primaryIds.has(card.id) && !idMap.has(card.id)) {
            let nextId = newCardId();
            while (usedIds.has(nextId)) nextId = newCardId();
            idMap.set(card.id, nextId);
            usedIds.add(nextId);
          }
        }
        relocateReferences(state, moved, donor.id, primary.id, true, new Set(), idMap);
        transferMarks(donor, primary, donorCards, idMap);
        for (const card of donorCards) {
          if (card?.id && idMap.has(card.id)) card.id = idMap.get(card.id);
          if (card?.id && primaryIds.has(card.id)) {
            let nextId = newCardId();
            while (usedIds.has(nextId)) nextId = newCardId();
            card.id = nextId;
            usedIds.add(nextId);
          }
          primary.cards.push(card);
          if (card?.id) primaryIds.add(card.id);
        }
        primary.contentVersion = (primary.contentVersion || 0) + 1;
        dropDecks.add(donor);
      }
    };
    if (supDecks.length) {
      supDecks[0].companionSupplementFor = stored.id;
      mergeCompanionGroup(supDecks);
    }
    if (catchupDecks.length) mergeCompanionGroup(catchupDecks);
    if (dropDecks.size > 0) state.decks = state.decks.filter(d => !dropDecks.has(d));
  }
  stored.updatedAt = new Date().toISOString();
  state.courses = state.courses.filter(course => !fromIds.has(course.id));
  const updated = relabel(state, belongs, stored, { merge: true });
  syncCourseReferences(state);
  return { course: courseView(state, stored), merged: [...fromIds], updated };
}
