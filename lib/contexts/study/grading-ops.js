import { get } from '../../util.js';
import { isSlayDeck } from '../../slay.js';
import { initialReview, optionOrder, schedule } from '../../domain.js';
import { cardScheduleSettings } from '../../card-schedule.js';
import { cardLevel } from '../../mastery.js';
import { settlePrerequisiteCredit } from '../../rubric-grading.js';
import { autoGradeOf } from '../../study-progress.js';
import { onlyAddedClozeAccept, substance } from '../../card-content.js';
import { claimGrading, gradingIndexOf, gradingPending, landOnWaiting, releaseGrading } from './grading-marker.js';
import { projectRun } from './undo-ops.js';

/* What happens around a background grade of a practice answer (#1031): the marker while the job runs, the correction a learner reads before a missed
   question comes back, and the one manual change of an AI grade. The grade itself is stored by lib/rubric-grading.js commitRubricGrade. */

/**
 * One extra recall attempt per card at the tail of this run: practice after feedback, not a second spaced-repetition interval. The one place that
 * queues it, for a wrong answer (review.answer) and for a miss read after the learner had left the question (review.correction.ack).
 */
const hasTailRetry = (run, entry, deckId) => run.entries.some((e) => e.retry && e.card.id === entry.card.id && (e.deckId ?? run.deckId) === deckId);

export function queueTailRetry(run, entry, live, deckId) {
  if (entry.retry || hasTailRetry(run, entry, deckId)) return false;
  run.entries.push({
    deckId,
    card: structuredClone(live),
    // Reshuffle so the retry tests recall, not the remembered position.
    order: entry.order ? optionOrder(live) : undefined,
    startedAt: Date.now(),
    feedback: null,
    revealed: false,
    selected: null,
    retry: true,
  });
  entry.feedback.retryQueued = true;
  return true;
}

/** Drop an unanswered, non-grading tail retry for this card when a manual grade adjustment raises it above the retry threshold. */
export function removeTailRetry(run, entry, entryIndex, deckId) {
  const retryAt = run.entries.findIndex((item, idx) => idx > entryIndex && item.retry && !item.feedback && !gradingPending(item)
    && item.card.id === entry.card.id && (item.deckId ?? run.deckId) === deckId);
  if (retryAt === -1) return false;
  run.entries.splice(retryAt, 1);
  if (run.index > retryAt) run.index -= 1;
  else if (run.index === retryAt) landOnWaiting(run);
  run.queueVersion = (run.queueVersion || 0) + 1;
  if (entry.feedback) delete entry.feedback.retryQueued;
  return true;
}

/** The entry an op names by its place in the run, checked against the card the page showed. */
function namedEntry(run, a) {
  const entry = Number.isInteger(a.entryIndex) ? run.entries[a.entryIndex] : null;
  if (!entry || entry.card.id !== a.cardId) throw new Error('Question changed; refresh review');
  if (a.deckId && (entry.deckId ?? run.deckId) !== a.deckId) throw new Error('Question changed; refresh review');
  return entry;
}

const liveCardOf = (s, deckId, entry) => {
  const deck = s.decks.find((d) => d.id === deckId);
  if (!deck || isSlayDeck(deck)) return null;
  const card = deck.cards.find((c) => c.id === entry.card.id);
  return card ? { deck, card } : null;
};

function saveAcceptedClozeAnswers(live, run, entry, deckId) {
  const typedAnswers = entry.feedback?.answers;
  if (!Array.isArray(live.cloze?.answers) || !typedAnswers) return false;
  const prevSubstance = substance(live);
  if (substance(entry.card) !== prevSubstance && !onlyAddedClozeAccept(entry.card, live)) return false;
  let changed = false;
  for (const ans of live.cloze.answers) {
    if (!ans || typeof ans !== 'object' || typeof ans.id !== 'string') continue;
    const typed = typeof typedAnswers[ans.id] === 'string' ? typedAnswers[ans.id].trim() : '';
    if (!typed) continue;
    const existing = Array.isArray(ans.accept) ? ans.accept : [];
    if (typed !== ans.value && !existing.includes(typed)) {
      ans.accept = [...existing, typed];
      changed = true;
    }
  }
  if (!changed && substance(entry.card) === prevSubstance) return false;
  // Keep non-pinned snapshots for this card in the active run aligned so review.get sees contentKey(live) === contentKey(entry.card).
  for (const item of run.entries) {
    if (item.card?.id === live.id && (item.deckId ?? run.deckId) === deckId
      && !item.keepSnapshot && (substance(item.card) === prevSubstance || onlyAddedClozeAccept(item.card, live))) {
      item.card = structuredClone(live);
    }
  }
  return changed;
}

function adjustClozeEquivalent(s, a) {
  const run = get(s.runs, a.runId, 'Review');
  if (run.mode === 'exam') throw new Error('模拟考成绩不能手动改判');
  if (run.closedAt) throw new Error('这一轮已经结束，不能再改判');
  const idx = Number.isInteger(a.entryIndex) ? a.entryIndex : run.index;
  const entry = run.entries[idx];
  if (!entry || (a.cardId && entry.card.id !== a.cardId) || (a.deckId && (entry.deckId ?? run.deckId) !== a.deckId))
    throw new Error('Question changed; refresh review');
  if (entry.retry || entry.card.kind !== 'cloze' || !entry.feedback) throw new Error('只有已作答的填空题可以等价改判');
  if (entry.feedback.correct) return projectRun(s, run);
  const deckId = entry.deckId ?? run.deckId;
  const deck = get(s.decks, deckId, 'Deck');
  const live = get(deck.cards, entry.card.id, 'Question');
  const timestamp = new Date().toISOString();
  const stale = !!entry.feedback.updatedAfterOpening;
  const attempt = (s.attempts || []).findLast((item) => !item.voidedAt && item.runId === run.id && item.quiz_id === live.id
    && (!item.deckId || item.deckId === deckId)
    && !item.retry && (entry.lastAttemptId ? item.id === entry.lastAttemptId : item.entryIndex === idx));
  if (!stale && (!attempt || JSON.stringify(live.review) !== JSON.stringify(attempt.after)))
    throw new Error('这道题之后又复习过，这次的结果不能再改判');
  const targetGrade = autoGradeOf(true, entry.assistance);
  const sched = cardScheduleSettings(s, deck, live);
  const before = structuredClone((stale ? live.review : entry.reviewBefore) ?? null) ?? initialReview(s.settings);
  const after = stale ? before : schedule(before, targetGrade, timestamp, sched.settings);
  if (!stale) live.review = after;
  removeTailRetry(run, entry, idx, deckId);
  if (!stale && a.saveAccept === true) saveAcceptedClozeAnswers(live, run, entry, deckId);
  const fb = entry.feedback;
  if (!('gradeOriginal' in fb)) fb.gradeOriginal = fb.grade;
  Object.assign(fb, {
    grade: targetGrade,
    correct: true,
    clozeEquivalent: true,
    retryQueued: false,
    nextDue: after.due_at,
    adjustedAt: timestamp,
    level: cardLevel({ ...live, review: after }, targetGrade),
    ...(targetGrade === 3 && !stale ? { hintGraded: true } : {}),
  });
  if (Array.isArray(fb.details)) {
    fb.details = fb.details.map((d) => (d && !d.correct ? { ...d, correct: true, equivalent: true } : d));
  }
  if (attempt) {
    if (!('gradeOriginal' in attempt)) attempt.gradeOriginal = attempt.grade;
    Object.assign(attempt, { grade: targetGrade, correct: true, after, adjustedAt: timestamp, clozeEquivalent: true });
  }
  const assistance = attempt?.assistance || {};
  settlePrerequisiteCredit(s, {
    run, entry, deckId, cardId: live.id, timestamp,
    eligible: !assistance.used && assistance.unseenStatus !== 'unknown' && !stale && !run.similarFor,
  });
  return projectRun(s, run);
}

export const gradingMutations = {
  /* The grade job's own marker (lib/assist.js writes it when the job starts and removes it when the job fails; the commit removes it on success).
     Panel-internal: never the assistant's (lib/assistant-boundary.js). */
  'review.grading': (s, a) => {
    const run = get(s.runs, a.runId, 'Review');
    if (typeof a.taskId !== 'string' || !a.taskId) throw new Error('taskId is required');
    // The job's own marker, wherever its question is now; also once the round has ended (the job may outlive it).
    if (a.release === true) {
      const at = gradingIndexOf(run, a.taskId);
      if (at < 0 || !releaseGrading(run.entries[at], a.taskId)) throw Object.assign(new Error('Nothing to release'), { noWrite: { released: false } });
      return { released: true };
    }
    // An exam is graded after submission, a closed round is over: nothing to hold.
    if (run.mode === 'exam' || run.closedAt) throw Object.assign(new Error('No grading marker for this run'), { noWrite: { marked: false } });
    const entry = namedEntry(run, a);
    if (entry.feedback) throw new Error('这道题已经有结果了');
    claimGrading(entry, a.taskId);
    return { marked: true };
  },
  /* 我看懂了 · 加入重练: a miss whose grade landed after the learner had left the question waits for this before its tail retry is queued. */
  'review.correction.ack': (s, a) => {
    const run = get(s.runs, a.runId, 'Review');
    if (run.mode === 'exam') throw new Error('模拟考没有订正重练');
    const entry = namedEntry(run, a);
    if (!entry.feedback?.correctionPending) throw new Error('这道题没有待看的订正');
    const deckId = entry.deckId ?? run.deckId;
    entry.feedback.correctionPending = false;
    entry.feedback.correctionSeenAt = new Date().toISOString();
    const live = liveCardOf(s, deckId, entry)?.card;
    if (!run.closedAt && !entry.feedback.updatedAfterOpening && live) queueTailRetry(run, entry, live, deckId);
    else if (!hasTailRetry(run, entry, deckId)) entry.feedback.retryQueued = false;
    return projectRun(s, run);
  },
  /* The learner's one change of an AI grade: only an AI-marked answer (a rubric, made or derived), never a retry, a self-grade or an exam, and only
     while the round is open. The grade the AI gave stays next to the new one (gradeOriginal), the schedule is made again from the review the
     question had before this answer, and prerequisite credit follows the new grade through the same helper the commit uses. */
  'review.grade.adjust': (s, a) => {
    if (a?.clozeEquivalent) return adjustClozeEquivalent(s, a);
    if (!Number.isInteger(a.grade) || a.grade < 0 || a.grade > 5) throw new Error('评分必须是 0 到 5 的整数');
    const run = get(s.runs, a.runId, 'Review');
    if (run.mode === 'exam') throw new Error('模拟考成绩不能手动改分');
    if (run.closedAt) throw new Error('这一轮已经结束，不能再改分');
    const entry = namedEntry(run, a);
    const feedback = entry.feedback;
    if (entry.retry || !feedback?.rubric || feedback.taskCheck) throw new Error('只有 AI 批改的答案可以改分');
    const deckId = entry.deckId ?? run.deckId;
    const found = liveCardOf(s, deckId, entry);
    if (!found) throw new Error('这道题已不在题组里');
    const { deck, card: live } = found;
    const timestamp = new Date().toISOString();
    const stale = !!feedback.updatedAfterOpening;
    const attempt = s.attempts.findLast((item) => !item.voidedAt && item.runId === run.id && item.quiz_id === live.id && item.assessment === 'rubric' && !item.retry
      && (!item.deckId || item.deckId === deckId)
      && item.timestamp === feedback.gradedAt);
    // The schedule is made again only while it is still the one this grade made (the same guard as settlePrerequisiteCredit): a later review
    // of the question is never overwritten.
    if (!stale && (!attempt || JSON.stringify(live.review) !== JSON.stringify(attempt.after)))
      throw new Error('这道题之后又复习过，这次的分不能再改');
    const before = structuredClone((stale ? live.review : entry.reviewBefore) ?? null) ?? initialReview(s.settings);
    const after = stale ? before : schedule(before, a.grade, timestamp, cardScheduleSettings(s, deck, live).settings);
    if (!stale) live.review = after;
    if (!('gradeOriginal' in feedback)) feedback.gradeOriginal = feedback.grade;
    Object.assign(feedback, { grade: a.grade, correct: a.grade >= 3, nextDue: after.due_at, adjustedAt: timestamp,
      level: cardLevel({ ...live, review: after }, a.grade) });
    if (a.grade > 1) {
      feedback.correctionPending = false;
      removeTailRetry(run, entry, a.entryIndex, deckId);
    } else if (!stale) {
      // Keep a naturally completed round on its result screen until the learner chooses to retry.
      if (run.index >= run.entries.length) feedback.correctionPending = !hasTailRetry(run, entry, deckId);
      else {
        feedback.correctionPending = false;
        queueTailRetry(run, entry, live, deckId);
      }
    }
    if (attempt) {
      if (!('gradeOriginal' in attempt)) attempt.gradeOriginal = attempt.grade;
      Object.assign(attempt, { grade: a.grade, correct: a.grade >= 3, after, adjustedAt: timestamp });
    }
    const assistance = attempt?.assistance || {};
    settlePrerequisiteCredit(s, { run, entry, deckId, cardId: live.id, timestamp,
      eligible: a.grade >= 3 && !assistance.used && assistance.unseenStatus !== 'unknown' && !stale && !run.similarFor });
    return projectRun(s, run);
  },
};
