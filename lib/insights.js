import {
  latestOutcomes,
  deckProgress,
  nextTopic,
  planPath,
  cardLevel,
  cardLevelFromOutcome,
  isDue,
  isFreshCard,
  cardRef,
  isImportedAttempt,
  isActiveAttempt,
  isMasteryAttempt,
  isUnverifiedSelfReport,
  isCountedWrongBookAttempt,
  isPrerequisiteCredit,
} from "./mastery.js";
import { courseOf, currentCourse, decksInCourse } from "./focus.js";
import { courseOrder } from "./course-tree.js";
import { knownCourseNames } from "./source-courses.js";
import { learningScope, learningState } from './learning-scope.js';
import { leechLimits, leechOf } from './leech.js';
import { similarWins } from './recommend.js';
import { cognitiveLevel } from './coach.js';
import { courseActivityRules, inactiveSummary } from './course-active.js';
import { dailyPlan } from './daily-path.js';
import { resolvePracticeSettings } from './practice-settings.js';
import { stateFocusPredicate } from './focus-points.js';
import { GRADED_FIRST_KIND_IDS, isGraded } from "./card-kinds.js";
import { createTriageProjector } from './evidence/triage-context.js';
import { socraticBadge, socraticTally } from './contexts/study/socratic-record.js';
import { cardStemText } from './cloze-text.js';
import { isRubricMasteryAttempt, rubricSkills } from './case-study.js';

/* Read-only projections over the library: study map, dashboard statistics,
   wrong book and the knowledge-graph data. Nothing here mutates state. */

/** Card-weighted mastery: the current course first, the whole library as context. */
function masterySummary(s, rows) {
  const measure = (list) => {
    const total = list.reduce((n, r) => n + r.total, 0);
    return total ? { value: Math.round(list.reduce((n, r) => n + r.mastery * r.total, 0) / total), cards: total } : null;
  };
  const rules = courseActivityRules(s);
  const live = rows.filter((r) => !r.deck.archived);
  const name = currentCourse(s);
  const rowById = new Map(live.map((r) => [r.deck.id, r]));
  const inCourse = name != null ? decksInCourse(s, name).map((d) => rowById.get(d.id)).filter(Boolean) : [];
  const courseMeasure = measure(inCourse);
  // The learning area is what is not parked; a parked course the learner chose as the current one is still measured.
  return { course: courseMeasure ? { name, ...courseMeasure } : null, library: measure(live.filter((r) => rules.deckActive(r.deck))) };
}

export function studyMap(s, now = Date.now()) {
  const outcome = latestOutcomes(s.attempts),
    rules = courseActivityRules(s),
    // The home's number is the current course's round, counted over the very cards it holds (lib/daily-path.js).
    daily = dailyPlan(s, { outcome, now }),
    plan = daily.plan;
  let forRecommendation = decksInCourse(s, daily.course);
  if (daily.course == null || daily.course === '*') {
    // The example is available when chosen by name, while the all-course view reads the learner's material.
    const order = courseOrder(knownCourseNames(s));
    forRecommendation = forRecommendation.filter(deck => !deck.sample).sort((a, b) => order(courseOf(a), courseOf(b)));
  }
  const rows = s.decks.map((deck) => ({ deck, ...deckProgress(deck, outcome, now) }));
  return {
    today: { ...plan.round, size: plan.size, ahead: plan.ahead, more: plan.more, course: daily.course, scope: daily.scope, elsewhere: daily.elsewhere,
      ...(plan.counts.due > 0 ? { dueTotal: plan.counts.due } : {}),
      ...(daily.focusCount > 0 ? { focusTotal: daily.focusCount, focusRound: daily.focusRound } : {}) },
    next: nextTopic(forRecommendation, outcome, now, {
      isFocus: stateFocusPredicate(s),
      sources: s.sources,
      newCardOrder: resolvePracticeSettings(s.settings?.practice).newCardOrder,
    }),
    mastery: masterySummary(s, rows),
    decks: rows.map(({ deck: d, ...progress }) => {
      return {
        id: d.id,
        title: d.title,
        folder: d.folder || "",
        archived: !!d.archived,
        total: progress.total,
        mastery: progress.mastery,
        counts: progress.counts,
        fresh: progress.fresh,
        due: progress.due,
        status: progress.status,
        topics: progress.topics,
        ...(rules.deckActive(d) ? {} : { inactive: true }),
      };
    }),
  };
}

const dayKey = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const RUBRIC_ASSESSMENTS = new Set(["rubric", "task-static"]);
const GRADED_ASSESSMENTS = new Set(["graded", "rubric", "task-static", "coach-sync", "voice"]);

/**
 * Unified assessment classifier for study statistics and WrongBook:
 * - 'graded': program-graded, AI rubric, hands-on static check, and voice/coach-sync attempts (default for studyStats)
 * - 'rubric': AI rubric and hands-on static check attempts when `{ preserveRubric: true }` is passed (WrongBook)
 * - 'self': learner self-rated flashcard/recall attempts
 * - 'oral': oral-exam attempts (tracked separately in oralAttempts / oralStrong)
 * - 'self-report': unverified hands-on self-report (never inflates verified pass rate)
 */
export function classifyAttemptAssessment(attempt, fallback = null, { preserveRubric = false } = {}) {
  if (!attempt || typeof attempt !== "object") return null;
  if (isUnverifiedSelfReport(attempt)) return "self-report";
  const raw = attempt.assessment || (typeof fallback === "function" ? fallback(attempt) : fallback);
  if (raw === "oral") return "oral";
  if (raw === "self") return "self";
  if (preserveRubric && (RUBRIC_ASSESSMENTS.has(raw) || Boolean(attempt.taskCheck))) {
    return "rubric";
  }
  if (GRADED_ASSESSMENTS.has(raw) || attempt.via === "coach-sync" || attempt.via === "voice" || Boolean(attempt.taskCheck)) {
    return "graded";
  }
  return raw || null;
}

/** Direct, active, non-retry answers with a finite grade, including historical snapshot answers. */
export function isValidStatsAttempt(attempt) {
  return isActiveAttempt(attempt) && !attempt.retry && !isPrerequisiteCredit(attempt) && Number.isFinite(attempt.grade);
}

function assessmentOf(s, options = {}) {
  const byRun = new Map();
  for (const run of s.runs) for (const entry of run.entries || []) {
    if (!entry?.card?.id) continue;
    byRun.set(JSON.stringify([run.id, entry.deckId ?? run.deckId, entry.card.id]),
      run.mode === "flashcard" || !isGraded(entry.card.kind) ? "self" : "graded");
  }
  const byCard = new Map(s.decks.flatMap((deck) => deck.cards.map((card) =>
    [cardRef(deck.id, card.id), isGraded(card.kind) ? "graded" : "self"])));
  const fallback = (attempt) =>
    byRun.get(JSON.stringify([attempt.runId, attempt.deckId, attempt.quiz_id])) ||
    byCard.get(cardRef(attempt.deckId, attempt.quiz_id));
  return (attempt) => classifyAttemptAssessment(attempt, fallback, options);
}

const FORECAST_DAYS = 14, FORECAST_CARD_CAP = 300, MASTERY_WINDOW_DAYS = 30, MASTERY_MIN_ANSWERS = 3;
const KIND_ORDER = [...GRADED_FIRST_KIND_IDS, "case"];
const LEVEL_ORDER = ["recall", "concept", "apply"];

/** The scheduled (not new, not suspended) cards of some decks, soonest first. */
function scheduledCards(decks, outcome) {
  const scheduled = [];
  for (const deck of decks) {
    if (deck.archived) continue;
    for (const card of deck.cards) {
      if (card.suspended || !card.review?.due_at) continue;
      if (isFreshCard(card, cardLevelFromOutcome(card, outcome, deck.id))) continue;
      const at = Date.parse(card.review.due_at);
      if (Number.isFinite(at)) scheduled.push({ at, deckId: deck.id, cardId: card.id });
    }
  }
  return scheduled.sort((a, b) => a.at - b.at);
}

/**
 * Cards due on each of the next 14 local days; overdue folds into today, so a bar is "what you would review that day".
 * `hidden`: the decks of parked courses this view leaves out; `forecast.hidden` counts their cards the same way
 * ("仅有效课程 · 另有 N 题在未激活的课程里"), and is absent when nothing is left out.
 */
function dueForecast(s, now, outcome, hidden = []) {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = [], index = new Map();
  for (let i = 0; i < FORECAST_DAYS; i++) {
    const d = new Date(startOfToday);
    d.setDate(d.getDate() + i);
    const date = dayKey(d);
    index.set(date, i);
    days.push({ date, count: 0, ...(i === 0 ? { overdue: 0 } : {}), cards: [] });
  }
  const bucketOf = (item) => item.at < +startOfToday ? 0 : index.get(dayKey(new Date(item.at)));
  let later = 0;
  for (const item of scheduledCards(s.decks, outcome)) {
    const overdue = item.at < +startOfToday;
    const i = bucketOf(item);
    if (i === undefined) { later++; continue; }
    const bucket = days[i];
    bucket.count++;
    if (overdue) bucket.overdue++;
    if (bucket.cards.length < FORECAST_CARD_CAP) bucket.cards.push({ deckId: item.deckId, cardId: item.cardId });
    else bucket.truncated = true;
  }
  const parked = { today: 0, count: 0, later: 0 };
  for (const item of scheduledCards(hidden, outcome)) {
    const i = bucketOf(item);
    if (i === undefined) parked.later++;
    else { parked.count++; if (i === 0) parked.today++; }
  }
  return { days, later, ...(parked.count + parked.later ? { hidden: parked } : {}) };
}

/** Pass / self-met rate of the last 30 days per cognitive level and per question kind; thin groups report no rate. */
function masteryBreakdown(s, answers, scopesByKey = null) {
  const cards = new Map(s.decks.flatMap((deck) => deck.cards.map((card) => [cardRef(deck.id, card.id), card])));
  const groups = (bucket, key, order, onlyAnswered) => {
    const rows = new Map(order.map((id) => [id, { id, n: 0, met: 0 }]));
    for (const a of answers) {
      const card = cards.get(cardRef(a.deckId, a.quiz_id));
      if (!card) continue;
      const row = rows.get(key(card));
      if (!row) continue;
      row.n++;
      if (a.grade >= 3) row.met++;
    }
    return order.map((id) => rows.get(id)).filter((r) => !onlyAnswered || r.n > 0).map((r) => {
      const enough = r.n >= MASTERY_MIN_ANSWERS;
      const scoped = scopesByKey?.[bucket]?.get(r.id);
      const practiceCards = scoped ? [...scoped.weak, ...scoped.due].slice(0, 200) : [];
      return { ...r, rate: enough ? Math.round((r.met / r.n) * 100) : null, enough, ...(practiceCards.length ? { practiceCards } : {}) };
    });
  };
  return {
    windowDays: MASTERY_WINDOW_DAYS,
    minAnswers: MASTERY_MIN_ANSWERS,
    levels: groups('levels', (card) => cognitiveLevel(card, s.learner?.levels?.[card.id]), LEVEL_ORDER, false),
    kinds: groups('kinds', (card) => card.kind, KIND_ORDER, true),
  };
}

/** Learning history keeps all attempts; current rubric skills only use available questions in this view. */
function scopedRubricSkills({ decks, attempts }) {
  const eligible = attempts.filter(isRubricMasteryAttempt);
  if (!eligible.length) return [];
  const cardsByDeck = new Map(decks.filter(deck => !deck.archived && !deck.systemKind)
    .map(deck => [deck.id, new Set(deck.cards.filter(card => !card.suspended).map(card => card.id))]));
  return rubricSkills(eligible.filter(attempt => cardsByDeck.get(attempt.deckId)?.has(attempt.quiz_id)));
}

/** Dashboard aggregates derived from the attempt log; nothing extra stored. */
export function studyStats(s, args = {}, now = new Date()) {
  // "All courses" is every active course: the cards of parked ones leave the counts, the forecast and the suggestions,
  // while the history (heat map, trend, streak) keeps every attempt the learner made.
  const full = s, left = learningScope(s, args).excluded;
  const hidden = left.size ? full.decks.filter((deck) => left.has(deck.id) && !deck.archived && !deck.systemKind) : [];
  s = learningState(s, args);
  const primary = s.attempts.filter((a) => isValidStatsAttempt(a) && !isImportedAttempt(a));
  const assessment = assessmentOf(s);
  const days = new Map();
  for (const a of primary) {
    const k = dayKey(a.timestamp);
    const cur = days.get(k) || { count: 0, gradedCount: 0, gradedSum: 0, selfCount: 0, selfSum: 0, oralCount: 0 };
    cur.count++;
    const mode = assessment(a);
    if (mode === "graded" || mode === "self") {
      cur[`${mode}Count`]++;
      cur[`${mode}Sum`] += a.grade;
    }
    if (mode === 'oral') cur.oralCount++;
    days.set(k, cur);
  }
  const heatmap = [];
  for (let i = 181; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const k = dayKey(d);
    heatmap.push({ date: k, count: days.get(k)?.count || 0 });
  }
  const trend = [...days.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({
      date,
      avg: v.gradedCount ? Math.round((v.gradedSum / v.gradedCount) * 10) / 10 : null,
      count: v.gradedCount,
      gradedAvg: v.gradedCount ? Math.round((v.gradedSum / v.gradedCount) * 10) / 10 : null,
      gradedCount: v.gradedCount,
      selfAvg: v.selfCount ? Math.round((v.selfSum / v.selfCount) * 10) / 10 : null,
      selfCount: v.selfCount,
      oralCount: v.oralCount,
    }));
  // Consecutive studied days ending today (today may not have started yet).
  let streak = 0;
  for (let i = 0; i <= 3650; i++) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    if (!days.has(dayKey(d))) {
      if (i === 0) continue;
      break;
    }
    streak++;
  }
  const outcome = latestOutcomes(s.attempts);
  let cards = 0,
    mastered = 0,
    weak = 0,
    due = 0;
  const activeWeak = [],
    caseBuckets = { weak: [], due: [], rest: [] },
    masteryScopes = { levels: new Map(), kinds: new Map() };
  const recordPracticeCard = (bucket, key, ref, isWeak) => {
    let entry = masteryScopes[bucket].get(key);
    if (!entry) masteryScopes[bucket].set(key, entry = { weak: [], due: [] });
    const target = isWeak ? entry.weak : entry.due;
    if (target.length < 200) target.push(ref);
  };
  for (const d of s.decks) {
    if (d.archived) continue;
    for (const c of d.cards) {
      if (c.suspended) continue;
      cards++;
      const ref = { deckId: d.id, cardId: c.id };
      const level = cardLevelFromOutcome(c, outcome, d.id);
      const dueNow = !isFreshCard(c, level) && isDue(c, +now);
      if (level === "mastered") mastered++;
      if (level === "weak") {
        weak++;
        if (activeWeak.length < 200) activeWeak.push(ref);
      }
      if (dueNow) due++;
      if (d.format === "case-study" || c.kind === "case" || c.kind === "open" || (Array.isArray(c.rubricCriteria) && c.rubricCriteria.length > 0)) {
        const target = level === "weak" ? caseBuckets.weak : dueNow ? caseBuckets.due : caseBuckets.rest;
        if (target.length < 200) target.push(ref);
      }
      if (level === "weak" || dueNow) {
        recordPracticeCard("levels", cognitiveLevel(c, s.learner?.levels?.[c.id]), ref, level === "weak");
        recordPracticeCard("kinds", c.kind, ref, level === "weak");
      }
    }
  }
  const recentCutoff = +now - 30 * 24 * 60 * 60 * 1000;
  const recent = primary.filter((a) => Date.parse(a.timestamp) >= recentCutoff);
  const gradedRecent = recent.filter((a) => assessment(a) === "graded");
  const selfRecent = recent.filter((a) => assessment(a) === "self");
  const oralRecent = recent.filter((a) => assessment(a) === 'oral');
  const rate = (items) => items.length
    ? Math.round((items.filter((a) => a.grade >= 3).length / items.length) * 100) : null;
  const recentRate = rate(gradedRecent);
  const lastAttempt = new Map();
  for (const a of s.attempts) {
    if (!isCountedWrongBookAttempt(a)) continue;
    const key = cardRef(a.deckId, a.quiz_id);
    if (!lastAttempt.has(key) || a.timestamp >= lastAttempt.get(key).timestamp)
      lastAttempt.set(key, a);
  }
  const weakTopics = [];
  for (const deck of s.decks) {
    if (deck.archived) continue;
    const topics = new Map();
    for (const card of deck.cards) {
      if (card.suspended) continue;
      const last = lastAttempt.get(JSON.stringify([deck.id, card.id]));
      if (!last || cardLevel(card, last.grade) !== "weak") continue;
      const name = card.topic || "未分类";
      const row = topics.get(name) || { deckId: deck.id, deckTitle: deck.title, course: courseOf(deck, s), topic: name, wrong: 0, lastAt: "", cards: [] };
      row.wrong++;
      if (row.cards.length < 200) row.cards.push({ deckId: deck.id, cardId: card.id });
      if (last.timestamp > row.lastAt) row.lastAt = last.timestamp;
      topics.set(name, row);
    }
    weakTopics.push(...topics.values());
  }
  weakTopics.sort((x, y) => y.wrong - x.wrong || y.lastAt.localeCompare(x.lastAt));
  weakTopics.length = Math.min(weakTopics.length, 12);
  const attempts = primary.length,
    gradedPrimary = primary.filter((a) => assessment(a) === "graded"),
    caseScope = [...caseBuckets.weak, ...caseBuckets.due, ...caseBuckets.rest].slice(0, 200);
  return {
    generatedAt: now.toISOString(),
    today: dayKey(now),
    totals: {
      attempts,
      activeDays: days.size,
      streak,
      correctRate: rate(gradedPrimary),
      recentRate,
      recentAttempts: gradedRecent.length,
      gradedRate: rate(gradedRecent),
      gradedAttempts: gradedRecent.length,
      selfRate: rate(selfRecent),
      selfAttempts: selfRecent.length,
      oralAttempts: oralRecent.length,
      oralStrong: oralRecent.filter(a => a.grade >= 4).length,
      // 苏格拉底带学 (#1316) is tutoring, not answers: counted from the questions it touched (card.socratic), never from the answer log.
      socratic: socraticTally(s.decks.flatMap((deck) => deck.cards), recentCutoff),
      cards,
      due,
      mastered,
      weak,
    },
    heatmap,
    trend,
    weakTopics,
    ...(activeWeak.length ? { weakScope: activeWeak } : {}),
    ...(caseScope.length ? { caseScope } : {}),
    rubricSkills: scopedRubricSkills(s),
    forecast: dueForecast(s, now, outcome, hidden),
    mastery: masteryBreakdown(s, recent.filter((a) => isMasteryAttempt(a) && ["graded", "self"].includes(assessment(a))), masteryScopes),
    // What this view leaves out because its course is parked (lib/course-active.js); `included`: nothing was left out.
    inactive: { ...inactiveSummary(full, now, left), included: !left.size },
  };
}

/**
 * Every active card's latest answer: the mistakes still unanswered right (view "weak", the default)
 * and, for view "history", the mistakes already put right. Answering a question correctly clears it
 * from "weak" — it used to clear it from the whole page, so a learner who fixed a mistake had no
 * record of it left. Attempts are the record: history keeps how often and when the card was missed,
 * newest correction first, so what the learner just fixed shows at the top.
 */
export function wrongBook(s, { offset = 0, limit = 100, view = "weak", ...selection } = {}) {
  const full = s;
  s = learningState(s, selection);
  if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100)
    throw new Error("Choose a non-negative offset and a page size from 1 to 100");
  if (view !== "weak" && view !== "history") throw new Error("Choose a wrong-book view: weak or history");
  const assessment = assessmentOf(s, { preserveRubric: true });
  const last = new Map(), missed = new Map(), attemptsOf = new Map(), cardByRef = new Map();
  for (const a of s.attempts) {
    if (!isCountedWrongBookAttempt(a)) continue;
    const k = cardRef(a.deckId, a.quiz_id),
      prev = last.get(k);
    // The same scan groups the attempts of each card, for 顽固题 (lib/leech.js): decided below for the rows of the returned page only.
    const own = attemptsOf.get(k);
    if (own) own.push(a); else attemptsOf.set(k, [a]);
    if (!prev || a.timestamp >= prev.timestamp) last.set(k, a);
    if (a.grade >= 3) continue;
    const miss = missed.get(k);
    if (!miss) missed.set(k, { count: 1, firstAt: a.timestamp, lastAt: a.timestamp, attempt: a });
    else {
      miss.count += 1;
      if (a.timestamp < miss.firstAt) miss.firstAt = a.timestamp;
      if (a.timestamp >= miss.lastAt) { miss.lastAt = a.timestamp; miss.attempt = a; }
    }
  }
  const weak = [], history = [];
  for (const d of s.decks) {
    if (d.archived) continue;
    for (const c of d.cards) {
      if (c.suspended) continue;
      const k = cardRef(d.id, c.id);
      const a = last.get(k);
      if (!a) continue;
      cardByRef.set(k, { deck: d, card: c });
      const row = {
        deckId: d.id,
        deckTitle: d.title,
        cardId: c.id,
        topic: c.topic,
        kind: c.kind,
        assessment: assessment(a),
        prompt: cardStemText(c),
        lastGrade: a.grade,
        lastAt: a.timestamp,
        suspended: !!c.suspended,
        ...(c.hid ? { hid: c.hid } : {}),
        ...(c.retell ? { retell: c.retell } : {}),
        ...(c.socratic ? { socratic: socraticBadge(c) } : {}),
        ...(c.companionRef ? { companionRef: c.companionRef } : {}),
        ...(c.citations?.length ? { citations: c.citations } : {}),
      };
      if (a.grade < 3) {
        const miss = missed.get(k);
        weak.push({ ...row, wrongCount: miss?.count ?? 1, ...(miss?.lastAt ? { lastWrongAt: miss.lastAt } : {}) });
        continue;
      }
      const miss = missed.get(k);
      if (!miss || miss.lastAt > a.timestamp) continue;
      history.push({ ...row, assessment: assessment(miss.attempt) || row.assessment, wrongCount: miss.count,
        firstWrongAt: miss.firstAt, lastWrongAt: miss.lastAt, recoveredAt: a.timestamp });
    }
  }
  weak.sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
  history.sort((a, b) => (a.recoveredAt < b.recoveredAt ? 1 : -1));
  const items = view === "history" ? history : weak;
  const limits = leechLimits(s.settings?.practice);
  // 答错 → 讲解 → 同类题答对 (#1015): a similar question answered right in a detour started after this question's last miss (lib/recommend.js similarWins).
  const wins = similarWins(s.runs);
  const wonAfter = (item) => { const win = wins.get(JSON.stringify([item.deckId, item.cardId])); return !!win && win.at >= (item.lastWrongAt ?? item.lastAt); };
  const projector = createTriageProjector(full);
  const page = items.slice(offset, offset + limit).map((item) => {
    const k = cardRef(item.deckId, item.cardId);
    const leech = leechOf(attemptsOf.get(k), limits);
    const ref = cardByRef.get(k);
    const miss = missed.get(k);
    const triage = ref ? projector.projectCard({
      deck: ref.deck,
      card: ref.card,
      attempt: miss?.attempt || null,
      stubborn: leech,
    }) : null;
    return {
      ...item,
      leech,
      ...(miss?.attempt?.errorReason ? { errorReason: miss.attempt.errorReason } : {}),
      ...(triage?.hid && !item.hid ? { hid: triage.hid } : {}),
      ...(triage ? { triage } : {}),
      ...(wonAfter(item) ? { similarWin: true } : {}),
    };
  });
  return {
    view,
    total: items.length,
    gradedTotal: items.filter((item) => item.assessment === "graded").length,
    selfTotal: items.filter((item) => item.assessment === "self").length,
    oralTotal: items.filter((item) => item.assessment === 'oral').length,
    rubricTotal: items.filter((item) => item.assessment === 'rubric').length,
    ...(view === "weak" ? { rubricSkills: scopedRubricSkills(s) } : {}),
    counts: { weak: weak.length, history: history.length },
    items: page,
  };
}

const CARD_NODE_CAP = 400;

/** Structure tree (deck › topic › card with prereq edges) or ordered path. */
export function graphData(s, a = {}) {
  const selection = learningScope(s, a);
  s = learningState(s, a);
  const mode = a.mode === "path" ? "path" : "structure",
    scope = selection.scope,
    outcome = latestOutcomes(s.attempts),
    wanted = (deck, card) =>
      !scope.length ||
      scope.some(
        (x) =>
          x.deckId === deck.id &&
          (x.cardId
            ? x.cardId === card.id
            : !x.topic || x.topic === (card.topic || "未分类")),
      );
  const nodes = [],
    edges = [],
    cardNodes = new Map();
  const cardNode = (deck, card) => {
    const node = {
      id: "card:" + JSON.stringify([deck.id, card.id]),
      kind: "card",
      label: String(card.objective || cardStemText(card)).slice(0, 48),
      deckId: deck.id,
      deckTitle: deck.title,
      topic: card.topic || "未分类",
      cardId: card.id,
      level: cardLevelFromOutcome(card, outcome, deck.id),
      cardKind: card.kind,
    };
    cardNodes.set(cardRef(deck.id, card.id), node);
    return node;
  };
  const prereqEdges = () => {
    for (const d of s.decks) {
      if (d.archived) continue;
      for (const c of d.cards) {
        const from = cardNodes.get(cardRef(d.id, c.id));
        if (!from) continue;
        for (const r of c.requires || []) {
          const to = cardNodes.get(cardRef(r.deckId, r.cardId));
          if (to) edges.push({ from: from.id, to: to.id, type: "prereq" });
        }
      }
    }
  };
  let truncated = false;
  if (mode === "path") {
    const entries = planPath(s.decks, outcome, {
      scope,
      sources: s.sources,
      newCardOrder: resolvePracticeSettings(s.settings?.practice).newCardOrder,
      settings: s.settings,
    }).entries;
    for (const { deckId, card } of entries) {
      const deck = s.decks.find((d) => d.id === deckId);
      if (deck) nodes.push(cardNode(deck, card));
    }
    nodes.forEach((n, i) => {
      if (i + 1 < nodes.length)
        edges.push({ from: n.id, to: nodes[i + 1].id, type: "order", seq: i });
    });
    prereqEdges();
  } else {
    const decks = s.decks.filter(
      (d) =>
        !d.archived && (!scope.length || scope.some((x) => x.deckId === d.id)),
    );
    outer: for (const deck of decks) {
      const progress = deckProgress(deck, outcome);
      const deckNode = {
        id: "deck:" + deck.id,
        kind: "deck",
        label: deck.title,
        deckId: deck.id,
        mastery: progress.mastery,
        due: progress.due,
        total: progress.total,
      };
      nodes.push(deckNode);
      for (const [ti, topic] of progress.topics.entries()) {
        if (
          scope.length &&
          !scope.some(
            (x) => x.deckId === deck.id && (!x.topic || x.topic === topic.name),
          )
        )
          continue;
        const topicId = "topic:" + JSON.stringify([deck.id, topic.name]);
        nodes.push({
          id: topicId,
          kind: "topic",
          label: topic.name,
          deckId: deck.id,
          topic: topic.name,
          mastery: topic.mastery,
          due: topic.due,
          total: topic.total,
        });
        edges.push({ from: deckNode.id, to: topicId, type: "tree", seq: ti });
        for (const card of deck.cards) {
          if (card.suspended) continue;
          if ((card.topic || "未分类") !== topic.name || !wanted(deck, card))
            continue;
          if (cardNodes.size >= CARD_NODE_CAP) {
            truncated = true;
            break outer;
          }
          const node = cardNode(deck, card);
          nodes.push(node);
          edges.push({ from: topicId, to: node.id, type: "tree" });
        }
      }
    }
    prereqEdges();
  }
  return {
    mode,
    scope,
    nodes,
    edges,
    ...(truncated ? { truncated: true } : {}),
  };
}
