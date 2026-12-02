import { runTitle, runTitleInfo } from "./run-title.js";
import { courseOf, decksInCourse, currentCourse } from "./focus.js";
import { learningState } from "./learning-scope.js";
import { COURSE_BATCH, courseBatch, courseRoute } from "./course-route.js";
import { id, get } from "./util.js";
import { matchesTeachingOrigin, teachingView } from "./teaching.js";
import { entryOptionOrder, initialReview, schedule, shuffled, publicCard } from "./domain.js";
import { cardFocusSource, courseFocusTopics, stateFocusPredicate } from "./focus-points.js";
import { cardScheduleSettings } from "./card-schedule.js";
import { nextIntervals } from "./sm2.js";
import { examLimitMs } from "./exam-timing.js";
import { findCard, prerequisiteChain } from "./prereq.js";
import { currentFollowups } from "./followup.js";
import { cardLevel, cardLevelFromOutcome, cardRef, isCountedWrongBookAttempt, isFreshCard, latestOutcomes, latestVerifiedOutcomes, scopeKey } from "./mastery.js";
import { cognitiveLevel, threadView } from "./coach.js";
import { answerKey, contentKey, substance } from './card-content.js';
import { casePaperReport } from './case-study.js';
import { answerCardState } from './answer-card.js';
import { readingView } from './reading-return.js';
import { masteryBefore, masteryView } from './run-mastery.js';
import { currentTranslation } from './translation-source.js';
import { currentCardTerms } from './contexts/study/card-terms.js';
import { roundPosition } from './round-position.js';
import { QUESTION_COUNT, isQuestionCount } from './limits.js';
import { EXAM_KIND_IDS, isGraded, oneAnswer } from "./card-kinds.js";
import { rubricAttemptPassed } from "./course-method-progress.js";
import { leechLimits, leechOf, openLeeches } from "./leech.js";
import { similarWins } from "./recommend.js";
import { cardReadingLocation } from "./reading-order/card-reading-order.js";
import { gradingPending } from "./contexts/study/grading-marker.js";
import { chapterSegments, courseChaptersBefore, finishedChapters } from "./contexts/study/course-chapters-before.js";


const compareSeenAt = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function buildLastSeen(pastRuns) {
  const lastSeen = new Map();
  for (const run of pastRuns) {
    if (!submittedExam(run)) continue;
    const at = Date.parse(run.submittedAt || run.closedAt);
    if (!Number.isFinite(at)) continue;
    for (const entry of run.entries) {
      const deckId = entry.deckId ?? run.deckId;
      const cardId = entry.card.id;
      let byCard = lastSeen.get(deckId);
      if (!byCard) {
        byCard = new Map();
        lastSeen.set(deckId, byCard);
      }
      const prev = byCard.get(cardId);
      if (prev === undefined || at > prev) byCard.set(cardId, at);
    }
  }
  return lastSeen;
}

function balancedExamQuestions(pool, count, pastRuns = [], balanceKinds = false, isFocus = null) {
  const focusItem = (item) => (typeof isFocus === "function" ? !!isFocus(item) : !!item?.card?.focus);
  const lastSeen = buildLastSeen(pastRuns);
  const seenAtOf = ({ deckId, card }) => lastSeen.get(deckId)?.get(card.id) ?? -Infinity;
  const topicIds = new Map();
  let topicCount = 0;
  const topicIdOf = (deckId, topic) => {
    let byTopic = topicIds.get(deckId);
    if (!byTopic) {
      byTopic = new Map();
      topicIds.set(deckId, byTopic);
    }
    let tid = byTopic.get(topic);
    if (tid === undefined) {
      tid = topicCount++;
      byTopic.set(topic, tid);
    }
    return tid;
  };
  if (balanceKinds) {
    // 单双均衡: questions with one answer (单选, 判断) on one side, 多选 on the other.
    let availableQuiz = 0;
    const candidates = shuffled(pool).map((item, origIdx) => {
      const isQuiz = oneAnswer(item.card.kind);
      if (isQuiz) availableQuiz++;
      return {
        item,
        origIdx,
        isQuiz,
        topicId: topicIdOf(item.deckId, item.card.topic || "未分类"),
        focus: focusItem(item),
        seenAt: seenAtOf(item),
        picked: false,
      };
    });
    const availableMulti = pool.length - availableQuiz;
    let quotaQuiz = Math.min(Math.ceil(count / 2), availableQuiz);
    let quotaMulti = Math.min(Math.floor(count / 2), availableMulti);
    let remaining = count - quotaQuiz - quotaMulti;
    const moreQuiz = Math.min(remaining, availableQuiz - quotaQuiz);
    quotaQuiz += moreQuiz;
    remaining -= moreQuiz;
    quotaMulti += remaining;
    candidates.sort((a, b) =>
      Number(b.focus) - Number(a.focus) || compareSeenAt(a.seenAt, b.seenAt) || a.origIdx - b.origIdx);
    const usedTopics = new Uint8Array(topicCount);
    const picked = [];
    let pickedQuiz = 0, pickedMulti = 0, scanStart = 0, allEligibleTopicsUsed = false;
    while (picked.length < count) {
      while (
        scanStart < candidates.length &&
        (candidates[scanStart].picked || (candidates[scanStart].isQuiz ? pickedQuiz >= quotaQuiz : pickedMulti >= quotaMulti))
      ) scanStart++;
      if (scanStart >= candidates.length) break;
      let chosen = null;
      if (allEligibleTopicsUsed) {
        chosen = candidates[scanStart];
      } else {
        let fallback = null;
        for (let i = scanStart; i < candidates.length; i++) {
          const candidate = candidates[i];
          if (candidate.picked) continue;
          if (candidate.isQuiz ? pickedQuiz >= quotaQuiz : pickedMulti >= quotaMulti) continue;
          if (!usedTopics[candidate.topicId]) {
            chosen = candidate;
            break;
          }
          if (!fallback) fallback = candidate;
        }
        if (!chosen) {
          allEligibleTopicsUsed = true;
          chosen = fallback;
        }
      }
      if (!chosen) break;
      chosen.picked = true;
      picked.push(chosen.item);
      usedTopics[chosen.topicId] = 1;
      if (chosen.isQuiz) pickedQuiz++;
      else pickedMulti++;
    }
    return shuffled(picked);
  }
  const byTopic = new Map();
  for (const item of shuffled(pool)) {
    const tid = topicIdOf(item.deckId, item.card.topic || "未分类");
    let lane = byTopic.get(tid);
    if (!lane) {
      lane = [];
      byTopic.set(tid, lane);
    }
    lane.push({ item, focus: focusItem(item), seenAt: seenAtOf(item) });
  }
  const lanes = shuffled([...byTopic.values()]);
  for (const lane of lanes) {
    lane.sort((a, b) => Number(a.focus) - Number(b.focus) || compareSeenAt(b.seenAt, a.seenAt));
  }
  lanes.sort((a, b) => {
    const headA = a[a.length - 1], headB = b[b.length - 1];
    return Number(headB.focus) - Number(headA.focus) || compareSeenAt(headA.seenAt, headB.seenAt);
  });
  const picked = [];
  while (picked.length < count && lanes.length) {
    let write = 0;
    for (let i = 0; i < lanes.length && picked.length < count; i++) {
      const lane = lanes[i];
      picked.push(lane.pop().item);
      if (lane.length) lanes[write++] = lane;
    }
    if (picked.length < count) lanes.length = write;
  }
  return picked;
}

function roleExamQuestions(state, pool, count, balanceKinds, targetTopics = []) {
  const deckById = new Map((state.decks || []).map((deck) => [deck.id, deck]));
  const focusPred = stateFocusPredicate(state);
  const itemFocus = ({ deckId, card }) => focusPred(deckById.get(deckId), card);
  const targets = new Set(Array.isArray(targetTopics) ? targetTopics : []);
  const candidates = targets.size ? pool.filter(({ card }) => targets.has(card.topic || "未分类")) : pool;
  if (!candidates.length) throw new Error("所选题组没有目标岗位的知识点，请调整题组或岗位范围");
  const limit = Math.min(count, candidates.length);
  if (!targets.size || balanceKinds) return balancedExamQuestions(candidates, limit, state.runs, balanceKinds, itemFocus);
  const outcome = latestOutcomes(state.attempts);
  const weak = candidates.filter(({ deckId, card }) => {
    const grade = outcome(deckId, card.id);
    return grade !== undefined && grade < 3;
  });
  const bonus = balancedExamQuestions(weak, Math.min(Math.floor(limit / 4), weak.length), state.runs, false, itemFocus);
  const used = new Set(bonus.map(({ deckId, card }) => `${deckId}:${card.id}`));
  const covered = new Set(bonus.map(({ card }) => card.topic || "未分类"));
  const otherTopics = candidates.filter(({ deckId, card }) =>
    !used.has(`${deckId}:${card.id}`) && !covered.has(card.topic || "未分类"));
  const breadth = balancedExamQuestions(otherTopics, Math.min(limit - bonus.length, otherTopics.length), state.runs, false, itemFocus);
  for (const { deckId, card } of breadth) used.add(`${deckId}:${card.id}`);
  const left = limit - bonus.length - breadth.length;
  const fill = left > 0
    ? balancedExamQuestions(candidates.filter(({ deckId, card }) => !used.has(`${deckId}:${card.id}`)), left, state.runs, false, itemFocus)
    : [];
  return shuffled([...bonus, ...breadth, ...fill]);
}

function examScorePct(run, paper) {
  const earned = paper ? paper.total : run.entries.filter(entry => entry.feedback?.correct === true).length;
  const maximum = paper ? paper.max : run.entries.length;
  return maximum ? Math.round((earned / maximum) * 100) : 0;
}

function examReport(s, run) {
  const byTopic = new Map(), byDeck = new Map(), byKind = new Map(), wrong = [], skipped = [];
  const deckTitles = new Map(s.decks.map((deck) => [deck.id, deck.title]));
  const liveCards = new Map((s.decks || []).map((deck) => [deck.id, new Map((deck.cards || []).map((card) => [card.id, card]))]));
  const bump = (map, key, label, ok) => {
    const row = map.get(key) || { ...label, correct: 0, total: 0 };
    row.total++;
    if (ok) row.correct++;
    map.set(key, row);
  };
  let correct = 0;
  for (const entry of run.entries) {
    const deckId = entry.deckId ?? run.deckId;
    const deckTitle = deckTitles.get(deckId) || "已移除题组";
    const topic = entry.card.topic || "未分类";
    const ok = entry.feedback?.correct === true;
    bump(byTopic, JSON.stringify([deckId, topic]), { deckId, deckTitle, topic }, ok);
    bump(byDeck, deckId, { deckId, title: deckTitle }, ok);
    bump(byKind, entry.card.kind, { kind: entry.card.kind }, ok);
    if (ok) {
      correct++;
      continue;
    }
    const live = liveCards.get(deckId)?.get(entry.card.id) || entry.card;
    const citations = Array.isArray(live.citations) && live.citations.length ? live.citations : undefined;
    const selections = Array.isArray(live.selections) && live.selections.length ? live.selections : undefined;
    const rawOptions = (entryOptionOrder(entry) || []).map((oid) => entry.card.options.find((o) => o.id === oid)).filter(Boolean);
    const liveOptById = rawOptions.length && Array.isArray(live.options)
      ? new Map(live.options.map((o) => [o.id, o]))
      : null;
    const options = rawOptions.length
      ? rawOptions.map((o) => {
        const current = liveOptById?.get(o.id);
        const optExplain = o.explanation || current?.explanation;
        return {
          id: o.id,
          text: o.text,
          correct: !!o.correct,
          ...(optExplain ? { explanation: optExplain } : {}),
        };
      })
      : undefined;
    const selected = Array.isArray(entry.feedback?.selected)
      ? entry.feedback.selected
      : Array.isArray(entry.selected) && entry.selected.length
        ? entry.selected
        : undefined;
    const explanation = entry.card.explanation || live.explanation || undefined;
    const misconception = entry.card.misconception || live.misconception || undefined;
    const answer = !options && (entry.card.answer || live.answer) ? (entry.card.answer || live.answer) : undefined;
    const multiple = entry.card.multiple || entry.card.kind === "multi" ? true : undefined;
    const ref = {
      deckId,
      cardId: entry.card.id,
      topic,
      prompt: entry.card.prompt,
      kind: entry.card.kind,
      ...(multiple ? { multiple } : {}),
      ...(selected ? { selected } : {}),
      ...(options ? { options } : {}),
      ...(answer ? { answer } : {}),
      ...(explanation ? { explanation } : {}),
      ...(misconception ? { misconception } : {}),
      ...(citations ? { citations } : {}),
      ...(selections ? { selections } : {}),
    };
    if (!entry.feedback) skipped.push(ref);
    else wrong.push(ref);
  }
  const total = run.entries.length;
  // A case paper (WP12) is scored in marks, question by question, as its answers are graded.
  const paper = run.examKinds === "case" ? casePaperReport(run, { title: deckTitles.get(run.paper?.deckId ?? run.deckId) || "" }) : null;
  const scorePct = examScorePct(run, paper);
  // The kind mix of a paper: how many questions of each kind an exam takes (single, multiple, true/false); two papers compare only when it is the same.
  const kindMix = (past) => JSON.stringify(EXAM_KIND_IDS.map((kind) => past.entries.filter((entry) => entry.card.kind === kind).length));
  const mix = kindMix(run);
  const priorIndex = s.runs.indexOf(run);
  const previous = priorIndex < 0 || paper?.pending ? null : s.runs.slice(0, priorIndex).findLast((past) =>
    submittedExam(past) && runKey(past) === runKey(run) && past.entries.length === total &&
    (past.examKinds || "all") === (run.examKinds || "all") &&
    JSON.stringify(past.examTargetTopics || []) === JSON.stringify(run.examTargetTopics || []) &&
    kindMix(past) === mix &&
    (!paper || casePaperReport(past).pending === 0));
  const previousScorePct = previous
    ? examScorePct(previous, paper ? casePaperReport(previous) : null)
    : null;
  return {
    runId: run.id, startedAt: run.startedAt, submittedAt: run.submittedAt || run.closedAt,
    examKinds: run.examKinds || "all", examRole: run.examRole || "",
    total, answered: total - skipped.length, unanswered: skipped.length, correct,
    scorePct,
    comparison: previous ? { runId: previous.id, scorePct: previousScorePct, deltaPct: scorePct - previousScorePct } : null,
    durationMs: run.paper ? Math.max(0, Date.parse(run.closedAt) - Date.parse(run.startedAt)) : Math.min(examLimitMs(run),
      Math.max(0, Date.parse(run.closedAt) - Date.parse(run.startedAt))),
    ...(paper ? { case: paper } : {}),
    byTopic: [...byTopic.values()], byDeck: [...byDeck.values()], byKind: [...byKind.values()], wrong, skipped,
    weakScope: [...wrong, ...skipped].map(({ deckId, cardId }) => ({ deckId, cardId })),
  };
}

const submittedExam = (run) => run.mode === "exam" && !!run.closedAt &&
  (!!run.submittedAt || run.entries.some((entry) => !!entry.feedback));

function courseProgress(s, course, run = null) {
  const route = courseRoute(s, { course });
  if (!route) return { name: course };
  const chapter = route.current === null ? null : route.chapters[route.current];
  const segments = chapterSegments(route.chapters);
  const doneChapters = segments.filter((status) => status === "done").length;
  const finished = finishedChapters(run?.chaptersBefore, route.chapters);
  return {
    name: course,
    cards: route.cards,
    learned: route.learned,
    chapters: route.chapters.length,
    doneChapters,
    chapter: chapter ? { index: route.current, title: chapter.title, learned: chapter.learned, total: chapter.total } : null,
    finished,
    segments,
    next: route.next,
  };
}

function startCourseRun(s, a, ports) {
  const course = typeof a.course === 'string' ? a.course.trim() : currentCourse(s);
  if (course == null || course === '*' || !decksInCourse(s, course).length) throw new Error("请先选择一门课程");
  const open = s.runs.filter((r) => r.purpose === "course" && r.course === course && runOpen(r));
  if (open.length && a.fresh !== true && !a.deckId) return projection(s, open.at(-1));
  const count = Number(a.count ?? COURSE_BATCH);
  if (!isQuestionCount(count)) throw new Error(`每批 ${QUESTION_COUNT.min}–${QUESTION_COUNT.max} 道题`);
  const batch = courseBatch(s, { course, count, fromDeckId: a.deckId, shuffle: true });
  const scope = [...batch.reviews, ...batch.fresh].map(({ deckId, card }) => ({ deckId, cardId: card.id }));
  if (!scope.length) throw new Error("这门课程已经全部学完，也没有需要巩固的题");
  const closedAt = new Date().toISOString();
  for (const r of open) r.closedAt ||= closedAt;
  const started = ports.mutate("review.start", s, { mode: "path", scope, fresh: true });
  const run = get(s.runs, started.id, "Review");
  const chaptersBefore = courseChaptersBefore(courseRoute(s, { course }), run);
  Object.assign(run, { purpose: "course", course, batchLabel: batch.label, ...(chaptersBefore.length ? { chaptersBefore } : {}) });
  return projection(s, run);
}

function workflowOrigin(s, run) {
  const session = s.workflowSessions.find((x) => x.id === run.workflowSessionId);
  if (!session) return null;
  const steps = session.template.steps, stepId = run.key?.split(":").pop();
  const index = steps.findIndex((x) => x.id === stepId);
  return { sessionId: session.id, topic: session.topic, stepTitle: steps[index]?.title || "题目练习",
    stepIndex: index, stepCount: steps.length, current: session.currentStepId === stepId && session.status !== "completed" };
}

function feedbackTelemetryOf(s, run, entry) {
  if (!entry?.feedback || entry.retry || entry.feedback.updatedAfterOpening) return null;
  const deckId = entry.deckId ?? run.deckId, cardId = entry.card.id, attempts = s.attempts || [];
  let at = -1;
  for (let i = attempts.length - 1; i >= 0; i--) {
    const item = attempts[i];
    if (!item?.voidedAt && item.runId === run.id && item.quiz_id === cardId && (item.deckId ?? deckId) === deckId && !item.retry && !item.updatedAfterOpening) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  const current = attempts[at], before = current.before, after = current.after;
  if (!after) return null;
  // What the map read for this question before the answer: the outcome of the answers recorded earlier (a redo, a voided answer and a self-report are not one).
  const previousGrade = latestOutcomes(attempts.slice(0, at))(deckId, cardId);
  const beforeLevel = cardLevel({ ...entry.card, review: before?.repetitions > 0 ? before : undefined }, previousGrade);
  return {
    beforeLevel,
    beforeDays: Number(before?.repetitions > 0 ? before.interval_days : 0) || 0,
    afterDays: Number(after.interval_days) || 0,
    // The course exam brought it back earlier than that gap (lib/sm2.js exam alignment): the line under the answer says so.
    ...(after.unaligned_due_at ? { examAligned: true } : {}),
    ...(Number.isFinite(after.stability) && after.stability > 0 ? { stability: Math.round(after.stability * 10) / 10 } : {}),
  };
}

/** The questions of a round, once each (a re-ask is the same question): [{ deckId, cardId }]. */
const roundCards = (run) => [...new Map(run.entries.filter((x) => !x.retry).map((x) => {
  const ref = { deckId: x.deckId ?? run.deckId, cardId: x.card.id };
  return [cardRef(ref.deckId, ref.cardId), ref];
})).values()];

function projection(s, run) {
  const entry = run.closedAt ? null : run.entries[run.index];
  const outcome = latestOutcomes(s.attempts);
  const deckObjects = new Map(s.decks.map((d) => [d.id, d]));
  const decks = new Map(s.decks.map((d) => [d.id, new Map(d.cards.map((c) => [c.id, c]))]));
  const focusPred = stateFocusPredicate(s);
  const entryDeck = entry ? deckObjects.get(entry.deckId ?? run.deckId) : null;
  const entryLive = entry ? (decks.get(entry.deckId ?? run.deckId)?.get(entry.card.id) || entry.card) : null;
  const entryMeta = entry ? (entry.keepSnapshot ? entry.card : entryLive) : null;
  const entryFocusSource = entryLive
    ? cardFocusSource(entryLive, { focusTopics: entryDeck ? courseFocusTopics(s, courseOf(entryDeck)) : [] })
    : null;
  const entrySource = entryLive ? cardReadingLocation(entryLive, s.sources) : null;
  return {
    id: run.id,
    startedAt: run.startedAt,
    mode: run.mode,
    ...(run.mode === "exam" ? { examKinds: run.examKinds || "all", examRole: run.examRole || "" } : {}),
    // A written exam says how long it lasts (a case paper says so in its `paper`), so the page's clock and the server's check agree.
    ...(run.mode === "exam" && !run.paper ? { limitMs: examLimitMs(run) } : {}),
    scope: run.scope ?? [{ deckId: run.deckId }],
    // A course's daily round (lib/daily-path.js): the result page carries on with the same course's next round.
    ...(run.dailyCourse !== undefined ? { dailyCourse: run.dailyCourse } : {}),
    ...(run.focusOnly ? { focusOnly: true } : {}),
    ...(run.mode === 'new' ? { freshRemaining: learningState(s, { scope: run.scope ?? [{ deckId: run.deckId }] }).decks
      .filter(deck => !deck.archived && !deck.systemKind).reduce((n, deck) => n + deck.cards.filter(card =>
        !card.suspended && isFreshCard(card, cardLevelFromOutcome(card, outcome, deck.id))).length, 0) } : {}),
    deckId: entry?.deckId ?? run.deckId,
    title: runTitle(s, run),
    titleInfo: runTitleInfo(s, run),
    // A learning-flow practice step runs in the ordinary review page; say where to go back to.
    ...(run.workflowSessionId ? { workflow: workflowOrigin(s, run) } : {}),
    // A course batch reports where the course stands, for the way on from the result page.
    ...(run.purpose === "course" ? { course: courseProgress(s, run.course, run) } : {}),
    sourceIds: [
      ...new Set(
        run.entries.flatMap((e) => (Array.isArray(e.card.citations) ? e.card.citations : [])
          .map((c) => c?.sourceId).filter(Boolean)),
      ),
    ],
    index: run.index,
    queueVersion: run.queueVersion || 0,
    // The round's own size: a re-ask queued by a wrong answer is not a bigger round (lib/round-position.js, #660); `index` stays the place in the queue.
    total: roundPosition(run).total,
    position: roundPosition(run),
    ...(run.mode !== "exam" ? { navigation: run.entries.map((e, index) => {
      const deckId = e.deckId ?? run.deckId;
      const card = decks.get(deckId)?.get(e.card.id) || e.card;
      const entryPassed = e.feedback
        ? !e.feedback.selfReported && e.feedback.assessment !== "self-report"
          && (e.feedback.taskCheck
            ? rubricAttemptPassed({ assessment: "task-static", taskCheck: e.feedback.taskCheck, correct: e.feedback.correct })
            : e.feedback.grade >= 3)
        : false;
      const loc = cardReadingLocation(card, s.sources);
      // A question being graded in the background (#1031) is answered, pending: no way back to it sends the learner to answer it again.
      const grading = !e.feedback && gradingPending(e);
      return { index, cardId: card.id, deckId, topic: card.topic,
        level: cardLevelFromOutcome(card, outcome, deckId), answered: !!e.feedback || grading, ...(grading ? { grading: true } : {}),
        // What the question rail says of each stop: right or wrong once answered, and that a stop is a re-ask (#673, #660).
        ...(e.feedback ? { passed: entryPassed } : {}), ...(e.retry ? { retry: true } : {}),
        ...(focusPred(deckObjects.get(deckId), card) ? { focus: true } : {}),
        ...(loc?.page != null ? { page: loc.page } : {}),
        ...(loc?.documentKey ? { documentKey: loc.documentKey } : {}) };
    }) } : {}),
    complete: !entry,
    closed: !!run.closedAt,
    weakTopics: [
      ...new Set(
        run.entries
          .filter((e) => e.feedback && !e.feedback.selfReported && e.feedback.assessment !== "self-report"
            && (e.feedback.taskCheck
              ? !rubricAttemptPassed({ assessment: "task-static", taskCheck: e.feedback.taskCheck, correct: e.feedback.correct })
              : e.feedback.grade < 3))
          .map((e) => e.card.topic),
      ),
    ],
    // Where each weak topic lives, so the result page can start practice of just that topic: { topic: [{ deckId, topic }] }.
    weakScopes: weakScopesOf(run),
    // 顽固题 of this round that the wrong book still holds (lib/leech.js): the result page's one line that opens the wrong book on them. Not for a mock exam, which has its own report.
    // Only what the wrong book can show (a suspended question, or one of an archived deck, is not on its list), so the page's line and its rows are one number.
    ...(!entry && run.mode !== "exam" ? { leechCards: openLeeches(s.attempts, roundCards(run).filter(({ deckId, cardId }) => {
      const card = decks.get(deckId)?.get(cardId);
      return card && !card.suspended && !deckObjects.get(deckId)?.archived;
    }), leechLimits(s.settings?.practice)) } : {}),
    ...(!entry ? {
      missedCards: run.entries
        .filter((x) => !x.retry && x.feedback && !x.feedback.selfReported && x.feedback.assessment !== "self-report"
          && ((x.feedback.rubric || x.feedback.taskCheck)
            ? !rubricAttemptPassed({
              assessment: x.feedback.taskCheck ? "task-static" : "rubric",
              score: x.feedback.rubric?.total,
              maxScore: x.feedback.rubric?.max,
              rubric: x.feedback.rubric,
              taskCheck: x.feedback.taskCheck,
              correct: x.feedback.correct,
              grade: x.feedback.grade,
              adjustedAt: x.feedback.adjustedAt,
            })
            : !(x.feedback.grade >= 3)))
        .slice(0, 20)
        .map((x) => ({
          deckId: x.deckId ?? run.deckId,
          cardId: x.card.id,
          topic: x.card.topic || "",
          prompt: String(x.card.prompt || "").slice(0, 240),
        })),
      // 答错 → 讲解 → 同类题答对 (#1015): questions of this round whose similar question, practised as a detour from here, was answered right.
      similarWins: [...similarWins(s.runs.filter((r) => r.returnTo === run.id))].flatMap(([ref]) => {
        const [deckId, cardId] = JSON.parse(ref), entry = run.entries.find((x) => (x.deckId ?? run.deckId) === deckId && x.card.id === cardId);
        return entry ? [{ deckId, cardId, topic: entry.card.topic || "" }] : [];
      }),
    } : {}),
    // Tail retries are extra practice on a question already counted once.
    questions: run.entries.filter((x) => !x.retry).length,
    answered: run.entries.filter((x) => !x.retry && x.feedback).length,
    // Of those, the answers the learner graded themselves (flashcards, open questions): the score is worded by how it was measured, as the 点评 splits it.
    selfAnswered: run.entries.filter((x) => !x.retry && x.feedback && (run.mode === "flashcard" || !isGraded(x.card.kind))).length,
    correct: run.entries.filter((x) => !x.retry && x.feedback && !x.feedback.selfReported && x.feedback.assessment !== "self-report"
      && (x.feedback.taskCheck
        ? rubricAttemptPassed({ assessment: "task-static", taskCheck: x.feedback.taskCheck, correct: x.feedback.correct })
        : x.feedback.grade >= 3)).length,
    retries: run.entries.filter((x) => x.retry && x.feedback).length,
    card: entry ? { ...publicCard({ ...entry.card, translation: entryMeta?.translation, focus: entryMeta?.focus, flag: entryMeta?.flag ?? entry.card.flag }, entryOptionOrder(entry)), ...(entryFocusSource ? { focus: true, focusSource: entryFocusSource } : {}) } : null,
    ...(entrySource ? { cardSource: entrySource } : {}),
    prerequisites: entry ? currentPrerequisites(s, run, entry) : [],
    revision: entry ? liveCard(s, run, entry)?.revisions?.length || 0 : 0,
    returnTo: run.returnTo || null,
    // Started from the reader: where to go back to, and the mastery of those cards before and now.
    ...(run.reading ? { reading: readingView(s, run) } : {}),
    // Finished: the mastery of this round's questions before the first answer and now (lib/run-mastery.js); absent on a run that stored no `before`.
    ...(!entry && masteryBefore(run) ? { mastery: masteryView(s, run) } : {}),
    ...(entry && masteryBefore(run) ? { liveMastery: masteryView(s, run) } : {}),
    feedback: entry?.feedback ?? null,
    // 正在批改 (#1031): the open question's answer is with a background grade job.
    ...(entry && !entry.feedback && gradingPending(entry) ? { grading: true } : {}),
    // Misses whose correction waits to be read (待看订正, ui/review/RoundLookBack.jsx): the count the practice header shows.
    ...(run.mode !== "exam" && run.entries.some((e) => e.feedback?.correctionPending)
      ? { correctionsPending: run.entries.filter((e) => e.feedback?.correctionPending).length } : {}),
    ...(entry ? (() => { const t = feedbackTelemetryOf(s, run, entry); return t ? { feedbackTelemetry: t } : {}; })() : {}),
    revealed: entry?.revealed ?? false,
    draft: entry?.draft ?? null,
    assistance: entry?.assistance ?? null,
    // While the 0–5 buttons are up: the days until the next review each grade would give (the answer gets exactly that).
    ...(gradeButtonsUp(run, entry) ? { intervals: answerIntervals(s, run, entry) } : {}),
    retry: !!entry?.retry,
    contentUpdated: !!entry?.contentUpdated,
    ...(entry && run.mode !== "exam"
      ? {
          coach: threadView(s, entry.deckId ?? run.deckId, entry.card.id),
          vote: (({ vote, tags } = {}) => (vote ? { vote, tags } : null))(
            (s.feedback || []).findLast((f) => {
              const deckId = entry.deckId ?? run.deckId;
              return f.cardId === entry.card.id && (!f.deckId || !deckId || f.deckId === deckId);
            }),
          ),
          level: cognitiveLevel(entry.card, s.learner?.levels?.[entry.card.id]),
          origin: originView(s, entry.card.origin),
          ...activeStubbornMeta(s, run, entry),
        }
      : {}),
    teaching: entry
      ? teachingView(
          s.teaching.findLast((t) => matchesTeachingOrigin(t, run, entry, run.index)),
        )
      : null,
    // An open exam exposes the learner's own recorded selections so a panel
    // can restore them; correctness stays hidden until submit.
    ...(run.mode === "exam" && !run.closedAt
      ? {
          picks: run.entries.map((e) => ({
            deckId: e.deckId ?? run.deckId,
            cardId: e.card.id,
            selected: e.selected || null,
          })),
          // A case paper restores the learner's typed answers too (WP12).
          ...(run.examKinds === "case" ? { responses: run.entries.map((e) => ({ deckId: e.deckId ?? run.deckId, cardId: e.card.id, response: e.response || "" })),
            paperCards: run.entries.map((e) => {
              const live = decks.get(e.deckId ?? run.deckId)?.get(e.card.id) || e.card;
              const meta = e.keepSnapshot ? e.card : live;
              return { deckId: e.deckId ?? run.deckId, ...publicCard({ ...e.card, translation: meta?.translation, focus: meta?.focus }) };
            }) } : {}),
        }
      : {}),
    ...(run.paper ? { paper: run.paper } : {}),
    ...(run.highlights?.length || run.paper ? { highlights: run.highlights || [] } : {}),
    ...(entry && !entry.feedback && entry.card.rubricCriteria ? lastRubric(s, entry, run) : {}),
    ...(entry && entry.card.kind === "task" ? taskReviewMeta(s, entry, run, entryLive) : {}),
    ...(entry && run.mode !== "exam" ? { followups: currentFollowups(entryMeta) } : {}),
    ...(entry?.revealed ? { solution: solution(entry.card, entryMeta) } : {}),
  };
}

/** Repeated-mistake / leech metadata for the active review card (zero model calls, read-only). */
function activeStubbornMeta(s, run, entry) {
  const deckId = entry.deckId ?? run.deckId;
  const cardId = entry.card.id;
  const own = [];
  let missCount = 0;
  for (const attempt of s.attempts || []) {
    if (!isCountedWrongBookAttempt(attempt)) continue;
    if (attempt.quiz_id !== cardId || attempt.deckId !== deckId) continue;
    own.push(attempt);
    if (attempt.grade < 3) missCount++;
  }
  const isLeech = own.length > 0 && leechOf(own, leechLimits(s.settings?.practice));
  if (!missCount && !isLeech) return {};
  const fb = entry.feedback;
  const currentCountedMiss = Boolean(
    fb && !entry.retry && !fb.updatedAfterOpening && !fb.selfReported && fb.assessment !== "self-report"
    && (fb.taskCheck
      ? !rubricAttemptPassed({ assessment: "task-static", taskCheck: fb.taskCheck, correct: fb.correct })
      : fb.grade < 3),
  );
  const priorMisses = currentCountedMiss ? Math.max(0, missCount - 1) : missCount;
  return { stubborn: { missCount, priorMisses, isLeech } };
}

/** The latest grading of a rubric card, shown when it comes back in a new round. */
function lastRubric(s, entry, run) {
  const deckId = entry.deckId ?? run.deckId;
  const attempt = s.attempts.findLast((item) => !item?.voidedAt && item.assessment === "rubric" && !item.updatedAfterOpening && item.quiz_id === entry.card.id && item.deckId === deckId);
  return attempt ? { lastRubric: { total: attempt.score, max: attempt.maxScore, at: attempt.timestamp, criteria: attempt.rubric?.criteria || [] } } : {};
}

function originView(s, origin) {
  if (!origin?.cardId) return null;
  try {
    const { card } = findCard(s, origin);
    return { reason: origin.reason, deckId: origin.deckId, cardId: card.id, prompt: String(card.prompt).slice(0, 60) };
  } catch {
    return { reason: origin.reason, prompt: "" };
  }
}

/** The self-grading buttons are on screen: the answer is shown, not yet graded, and the grade will move the schedule
    (a tail retry and a question edited since it opened keep their schedule; operations.js review.answer). */
function gradeButtonsUp(run, entry) {
  return !!entry && run.mode !== "exam" && entry.revealed && !entry.feedback && !entry.retry
    && (run.mode === "flashcard" || entry.card.kind !== "task");
}

/** FSRS due-review flag and latest attempt history for a hands-on task card (#778). */
function taskReviewMeta(s, entry, run, entryLive) {
  const deckId = entry.deckId ?? run.deckId;
  const repetitions = Number(entryLive?.review?.repetitions) || 0;
  const reps = Number(entryLive?.review?.reps) || 0;
  const dueNow = !!entryLive?.review?.due_at && Date.parse(entryLive.review.due_at) <= Date.now();
  const latest = (s.attempts || []).findLast((item) => !item?.voidedAt && !item.updatedAfterOpening && item.quiz_id === entry.card.id && item.deckId === deckId);
  return {
    dueReview: !entry.retry && (repetitions >= 1 || (reps >= 1 && (dueNow || run.mode === "due"))),
    repetitions,
    ...(latest ? { lastTaskAttempt: {
      at: latest.timestamp,
      assessment: latest.assessment,
      selfReported: !!(latest.selfReported || latest.assessment === "self-report"),
      unverified: !!(latest.unverified || latest.assessment === "self-report"),
      revealedBeforeAnswer: !!latest.assistance?.revealedBeforeAnswer,
      ...(Number.isFinite(latest.score) ? { score: latest.score, maxScore: latest.maxScore } : {}),
      ...(latest.taskCheck ? { taskCheck: latest.taskCheck } : {}),
    } } : {}),
  };
}
function answerIntervals(s, run, entry) {
  const deckId = entry.deckId ?? run.deckId;
  const deck = s.decks.find((d) => d.id === deckId);
  const live = deck?.cards.find((c) => c.id === entry.card.id);
  if (!live || (entry.keepSnapshot && substance(entry.card) !== substance(live))) return null;
  // A setting out of range (a hand-edited or restored library) shows no gaps rather than breaking the page; answering
  // still refuses it with its own message (schedule checks the settings).
  try { return nextIntervals(live.review ?? initialReview(), new Date().toISOString(), cardScheduleSettings(s, deck, live).settings); } catch { return null; }
}

function liveCard(s, run, entry) {
  const deckId = entry.deckId ?? run.deckId;
  return s.decks.find((d) => d.id === deckId)?.cards.find((c) => c.id === entry.card.id);
}

function staleReviewEntries(s, run) {
  // A round that finished by itself keeps the grades it was given on the questions as asked, like one the learner ended or an exam.
  if (!runOpen(run) || run.mode === "exam") return [];
  return run.entries.flatMap((entry, index) => {
    // A question being graded is graded as it was sent; it follows the card once the result is in.
    if (gradingPending(entry)) return [];
    const live = liveCard(s, run, entry);
    if (!live || contentKey(live) === contentKey(entry.card)) return [];
    if (entry.keepSnapshot && !entry.feedback && index === run.index) return [];
    // A snapshot kept after a coach fix only waits while the answer key differs;
    // older versions kept it even for wording fixes, so such entries heal here.
    if (entry.keepSnapshot && answerKey(live) !== answerKey(entry.card)) return [];
    return [{ entry, live }];
  });
}

function currentPrerequisites(s, run, entry) {
  const deckId = entry.deckId ?? run.deckId,
    live = s.decks.find((d) => d.id === deckId)?.cards.find((c) => c.id === entry.card.id);
  // The level the learner sees: the one the map shows. Only the credit decision below reads the verified-only outcome.
  return live ? prerequisiteChain(s, deckId, live, latestOutcomes(s.attempts)) : [];
}

function currentRun(s) {
  let best = null;
  for (const run of s.runs) {
    if (run.workflowSessionId) continue;
    const entry = !run.closedAt && run.entries[run.index];
    if (entry && (!best || (entry.startedAt || 0) > (best.entry.startedAt || 0)))
      best = { run, entry };
  }
  return best;
}

function currentCard(s) {
  const best = currentRun(s);
  if (!best) throw new Error("No question is open in the study panel");
  return { deckId: best.entry.deckId ?? best.run.deckId, cardId: best.entry.card.id };
}

function creditPrerequisites(s, ref, runId, timestamp) {
  const outcome = latestVerifiedOutcomes(s.attempts),
    seen = new Set(),
    now = Date.parse(timestamp);
  let credited = 0;
  const visit = (from, depth) => {
    let card;
    try {
      card = findCard(s, from).card;
    } catch {
      return;
    }
    for (const r of card.requires || []) {
      const key = r.deckId + "\0" + r.cardId;
      if (seen.has(key)) continue;
      seen.add(key);
      let pre;
      try {
        pre = findCard(s, r);
      } catch {
        continue;
      }
      if (pre.deck.archived || pre.card.suspended) continue;
      const last = outcome(pre.deck.id, pre.card.id),
        due = !pre.card.review?.due_at || Date.parse(pre.card.review.due_at) <= now;
      if (due || (last !== undefined && last < 3)) {
        const before = pre.card.review ?? initialReview(s.settings),
          after = schedule(before, 4, timestamp, cardScheduleSettings(s, pre.deck, pre.card).settings);
        pre.card.review = after;
        s.attempts.push({
          id: id(),
          runId,
          quiz_id: pre.card.id,
          deckId: pre.deck.id,
          topic: pre.card.topic,
          timestamp,
          grade: 4,
          implicit: true,
          via: ref,
          before,
          after,
        });
        credited++;
      }
      if (depth < 2) visit(r, depth + 1);
    }
  };
  visit(ref, 1);
  return credited;
}

const runOpen = (r) => !r.closedAt && r.index < r.entries.length;

function weakScopesOf(run) {
  const scopes = {};
  for (const e of run.entries) {
    const deckId = e.deckId ?? run.deckId, topic = e.card.topic;
    if (!(e.feedback?.grade < 3) || !deckId || typeof topic !== "string" || !topic) continue;
    const list = (scopes[topic] ||= []);
    if (!list.some((ref) => ref.deckId === deckId)) list.push({ deckId, topic });
  }
  return scopes;
}

/* A round stored without a key is the round of its deck. A side question stored without one (lib/study-branch.js gave it a key later) is the round of
   its one question: read as the deck's, it was resumed in place of the deck's ordinary round. */
const runKey = (r) => r.key ?? scopeKey(r.mode, [r.branchOf && r.entries[0] ? { deckId: r.deckId, cardId: r.entries[0].card.id } : { deckId: r.deckId }]);

const runTouches = (r, deckId) =>
  r.deckId === deckId || r.entries.some((e) => e.deckId === deckId);

/** How many runs archiving each deck ends (deck.archive's rule: every run that touches the deck and has no closedAt, learning-flow rounds and answered-to-the-end ones included), by deck id. */
const openRunCounts = (runs) => {
  const counts = new Map();
  for (const r of runs) {
    if (r.closedAt) continue;
    for (const id of new Set([r.deckId, ...r.entries.map((e) => e.deckId)].filter(Boolean))) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
};

const solution = (q, live = q) => {
  const meta = live || q;
  const translated = currentTranslation({ ...q, translation: meta.translation }) || currentTranslation(q);
  const terms = currentCardTerms({ ...q, terms: meta.terms }) || currentCardTerms(q);
  const followups = currentFollowups({ ...q, followups: meta.followups });
  const cardAnswerCard = meta.answerCard ?? q.answerCard;
  return {
    followups: followups.length ? followups : currentFollowups(q),
    answer: q.answer,
    explanation: q.explanation,
    misconception: q.misconception,
    rubric: q.rubric,
    ...(q.rubricCriteria ? { rubricCriteria: q.rubricCriteria } : {}),
    // The 分析题答案卡 (M5) comes with the reveal like the reference answer (never before: an exam refuses the reveal), with its state now (被改过 is read here).
    ...(cardAnswerCard ? { answerCard: { ...cardAnswerCard, state: answerCardState({ ...q, answerCard: cardAnswerCard }) } } : {}),
    citations: q.citations,
    ...((q.companionRef || live?.companionRef) ? { companionRef: q.companionRef || live.companionRef } : {}),
    options: q.options,
    ...(q.kind === "cloze" ? { cloze: q.cloze } : {}),
    // The English answer side arrives with the reveal, never before.
    ...(translated
      ? { translation: {
          answer: translated.answer,
          explanation: translated.explanation,
          ...(Array.isArray(translated.options)
            ? { options: translated.options.map(({ id, explanation }) => ({ id, explanation })) }
            : {}),
          ...(Array.isArray(translated.blanks) ? { blanks: translated.blanks } : {}),
        } }
      : {}),
    // Candidate unfamiliar words also stay reveal-gated (wrong-answer strip only).
    ...(terms ? { terms } : {}),
  };
};

export { balancedExamQuestions, roleExamQuestions, examReport, submittedExam, courseProgress, startCourseRun, workflowOrigin, projection, originView, liveCard, staleReviewEntries, currentPrerequisites, currentRun, currentCard, creditPrerequisites, runOpen, runKey, runTouches, openRunCounts, solution };
