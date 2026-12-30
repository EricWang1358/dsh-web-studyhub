import { optionOrder } from '../../domain.js';
import { gradingPending, landOnWaiting } from './grading-marker.js';


/**
 * One extra recall attempt per card at the tail of this run: practice after feedback, not a second spaced-repetition interval. The one place that
 * queues it, for a wrong answer (review.answer) and for a miss read after the learner had left the question (review.correction.ack).
 */
export const hasTailRetry = (run, entry, deckId) => run.entries.some((e) => e.retry && e.card.id === entry.card.id && (e.deckId ?? run.deckId) === deckId);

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
