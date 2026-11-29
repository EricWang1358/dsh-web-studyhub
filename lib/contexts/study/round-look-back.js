import { entryOptionOrder, publicCard } from '../../domain.js';
import { cardStemText, clozeContext } from '../../cloze-text.js';
import { currentFollowups } from '../../followup.js';
import { rubricAttemptPassed } from '../../course-method-progress.js';
import { cardReadingLocation } from '../../reading-order/card-reading-order.js';
import { leechLimits, leechOf } from '../../leech.js';
import { cardRef } from '../../mastery.js';
import { createTriageProjector } from '../../evidence/triage-context.js';
import { activeAttempts } from './active-attempts.js';
import { gradingPending } from './grading-marker.js';

/* The look-back of a finished practice round (#1009): one row per question of the round (a re-ask is the same question), in the order it was asked, for the
   result page's 「本轮题目」. The panel reads it once with review.lookBack {runId} (a read: it changes nothing). It is NOT part of the run's projection: every
   main-chat tool result of a run (review.get / answer / move / end) would carry a few KB per question, and the main chat is refused the read itself
   (lib/assistant-boundary.js). An answered question carries what the learner saw when it was answered (the card in its option order, the answer given, the
   solution with today's Q&A); an unanswered one carries only the question, so the answer is not spoiled before it is practised. While a question of the round
   is still open there are no rows, and a mock exam never has them (its report has its own rules). The one exception is `pendingOnly` (#1031): the misses whose
   correction waits to be read (待看订正), which are answered, so the practice header can open them during the round. */

/** How the first answer of a question went: right, wrong, self-reported (a hands-on task's 写完了), being graded (answered, pending: #1031, as the
    navigation counts it), or not answered. The result page's counts use the same rule. */
function statusOf(entry) {
  const feedback = entry.feedback;
  if (!feedback) return gradingPending(entry) ? 'grading' : 'unanswered';
  if (feedback.selfReported || feedback.assessment === 'self-report') return 'self';
  const passed = feedback.taskCheck
    ? rubricAttemptPassed({ assessment: 'task-static', taskCheck: feedback.taskCheck, correct: feedback.correct })
    : feedback.grade >= 3;
  return passed ? 'right' : 'wrong';
}

/**
 * The rows of the look-back. `s`: the library state; `run`: the finished run; `solution(card)`: the solution view the open question gets on reveal
 * (lib/study-state.js), so the look-back shows what the question showed.
 */
export function roundLookBack(s, run, solution, { pendingOnly = false } = {}) {
  const finished = run.closedAt || run.index >= run.entries.length;
  if ((!finished && !pendingOnly) || run.mode === 'exam') return [];
  const decks = new Map(s.decks.map((deck) => [deck.id, deck]));
  const live = (deckId, cardId) => decks.get(deckId)?.cards.find((card) => card.id === cardId);
  const runEntries = run.entries.filter((entry) => !entry.retry);
  const runCardKeys = new Set(runEntries.map((entry) => cardRef(entry.deckId ?? run.deckId, entry.card.id)));
  const attemptByCard = new Map();
  const attemptsByCard = new Map();
  for (const attempt of activeAttempts(s.attempts)) {
    if (!attempt) continue;
    const key = cardRef(attempt.deckId, attempt.quiz_id);
    if (runCardKeys.has(key)) {
      const bucket = attemptsByCard.get(key);
      if (bucket) bucket.push(attempt);
      else attemptsByCard.set(key, [attempt]);
    }
    if (attempt.runId === run.id && !attempt.retry) attemptByCard.set(key, attempt);
  }
  const limits = leechLimits(s.settings?.practice);
  let projector = null;
  const rows = runEntries.map((entry, at) => {
    const deckId = entry.deckId ?? run.deckId;
    const deck = decks.get(deckId) || null;
    const current = live(deckId, entry.card.id) || entry.card;
    const location = cardReadingLocation(current, s.sources);
    const status = statusOf(entry);
    // A question being graded has no verdict yet: like an unanswered one it shows only its question until the grade lands (the page says 批改中).
    const answered = !!entry.feedback;
    const attempt = attemptByCard.get(cardRef(deckId, entry.card.id)) ?? attemptByCard.get(cardRef(undefined, entry.card.id));
    const elapsedMs = answered && Number.isFinite(attempt?.elapsed_ms) && attempt.elapsed_ms > 0 ? attempt.elapsed_ms : undefined;
    let triageFields = null;
    if (status === 'wrong') {
      projector ||= createTriageProjector(s);
      const stubborn = leechOf(attemptsByCard.get(cardRef(deckId, entry.card.id)), limits);
      const projected = projector.projectRowTriage({
        deck,
        card: current,
        entryCard: entry.card,
        feedback: entry.feedback,
        attempt,
        stubborn,
        location,
      });
      triageFields = {
        ...(stubborn ? { leech: true } : {}),
        ...(projected.hid ? { hid: projected.hid } : {}),
        triage: projected.triage,
        triageByReason: projected.triageByReason,
      };
    }
    return {
      number: at + 1, entryIndex: run.entries.indexOf(entry), deckId, cardId: entry.card.id, kind: entry.card.kind, status,
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
      ...(attempt?.errorReason ? { errorReason: attempt.errorReason } : {}),
      ...(attempt?.thinkingNote ? { thinkingNote: attempt.thinkingNote } : {}),
      ...(entry.feedback?.correctionPending ? { correctionPending: true } : {}),
      ...(entry.assistance?.hintUsed || entry.feedback?.hintGraded ? { hinted: true } : {}),
      ...(triageFields || {}),
      ...(location ? {
        ...(location.sourceId ? { sourceId: location.sourceId } : {}),
        ...(location.documentSourceId ? { documentSourceId: location.documentSourceId } : {}),
        ...(location.title ? { sourceTitle: location.title } : {}),
        ...(location.page != null ? { page: location.page, ...(location.unit ? { unit: location.unit } : {}) } : {}),
      } : {}),
      // The prompt once: in the card for an answered question, alone for an unanswered one or one being graded.
      ...(answered ? (() => {
        const meta = entry.keepSnapshot ? entry.card : current;
        return {
          card: publicCard({ ...entry.card, translation: meta?.translation, focus: meta?.focus }, entryOptionOrder(entry)),
          feedback: entry.feedback,
          // The question as it was answered, with the Q&A it has now (a 帮我弄懂 answer may have arrived since).
          solution: { ...solution(entry.card, meta), followups: currentFollowups(meta) },
        };
      // Unanswered: what the practice card asked (a cloze's raw prompt may be an old wording, or hold the answer).
      })() : { prompt: [clozeContext(entry.card), cardStemText(entry.card)].filter(Boolean).join('\n\n') }),
    };
  });
  const timings = rows.map((row) => row.elapsedMs).filter((ms) => ms !== undefined).sort((a, b) => a - b);
  if (timings.length >= 3) {
    const mid = Math.floor(timings.length / 2);
    const median = timings.length % 2 === 1 ? timings[mid] : (timings[mid - 1] + timings[mid]) / 2;
    for (const row of rows) {
      if (row.status === 'right' && row.elapsedMs !== undefined && row.elapsedMs >= 25_000 && row.elapsedMs >= median * 3) {
        row.hesitant = true;
      }
    }
  }
  return pendingOnly ? rows.filter((row) => row.correctionPending) : rows;
}
