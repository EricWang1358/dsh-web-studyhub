/* The mastery of a practice round's own questions, before the first answer and now (「本组掌握度 41% → 58%」 on the result page).

   Every round that starts (review.start in all its modes, a learning-flow practice step, a daily-plan task) stores
   `run.mastery = { v: 1, before, cards }`: the summary of its cards at the start, from the same function the dashboard uses
   (lib/material-summary.js through `scopeSummary`), and the cards it measured. `after` is never stored: the projection
   recomputes it from the live cards, on those same stored cards, so a question skipped mid-round (review.skip) or a
   daily-plan task whose scope changed after the first answer still compares the same cards.

   Which cards: a round started from the reader (`run.reading`) is measured on the cards of the pages it was started on
   (its `scope`), as it always was; that scope is already stored with the run and never changes, so `cards` is not copied
   for it. Every other round is measured on its own questions (each once, tail retries are the same question).

   Older runs: a value stored without `cards` is measured on `masteryCards(run)`. `before` and `after` are only compared when `before` was
   stored under the rule `after` is read by (`MASTERY_RULE`; v 2 counts a self-reported task as not learned yet). A run stored under an earlier
   rule (v 1, or a reader round from before 3.6 that kept its `before` in `run.reading`) has no mastery change, and its result page shows no line.
   Pure, no I/O. */
import { cardLevelFromOutcome, cardRef, latestOutcomes, isDue, isFreshCard } from './mastery.js';
import { summarizeLinked } from './material-mastery.js';

/** The rule `before` is measured by when it is stored. A round stored under an earlier rule is never compared with an `after` read by this one. */
export const MASTERY_RULE = 2;

/** The small summary kept with a run: the numbers a result page needs. */
export const compactSummary = summary => ({ percent: summary.percent, total: summary.total, state: summary.state, due: summary.due, weak: summary.weak, fresh: summary.fresh });

/** The mastery of the cards `refs` ({ deckId, cardId }), from the live library. Archived decks and suspended cards are not counted. */
export function scopeSummary(state, refs, now = Date.now()) {
  const outcome = latestOutcomes(state.attempts || []), decks = new Map((state.decks || []).map(deck => [deck.id, deck]));
  const items = [], seen = new Set();
  for (const ref of Array.isArray(refs) ? refs : []) {
    const deck = decks.get(ref?.deckId), card = deck && !deck.archived ? deck.cards.find(item => item.id === ref.cardId) : null;
    const key = cardRef(ref?.deckId, ref?.cardId);
    if (!card || card.suspended || seen.has(key)) continue;
    seen.add(key);
    const level = cardLevelFromOutcome(card, outcome, deck.id);
    const fresh = isFreshCard(card, level);
    items.push({ level, fresh, due: !fresh && isDue(card, now) });
  }
  return compactSummary(summarizeLinked(items));
}

/** The cards a round's mastery is measured on: the reader's pages for a reader round, else the round's own questions. */
export function masteryCards(run) {
  if (run.reading) return run.scope;
  return (run.entries || []).filter(entry => !entry.retry).map(entry => ({ deckId: entry.deckId ?? run.deckId, cardId: entry.card?.id }));
}

/** What a starting round stores, before its first answer: `{ v, before, cards }` (a reader round's cards are its `scope`, not copied). */
export function masteryAtStart(state, run, now = Date.now()) {
  const cards = masteryCards(run), before = scopeSummary(state, cards, now);
  return run.reading ? { v: MASTERY_RULE, before } : { v: MASTERY_RULE, before, cards };
}

/** The cards the stored `before` was measured on: the stored ones, else (a reader round, an older value) the round's own. */
export const measuredCards = run => Array.isArray(run.mastery?.cards) ? run.mastery.cards : masteryCards(run);

/** Is the stored value measured by the current rule. */
export const hasCurrentMastery = run => run.mastery?.v >= MASTERY_RULE;

/** The stored mastery before the first answer, when it was stored under the current rule; else null. */
export const masteryBefore = run => hasCurrentMastery(run) ? run.mastery.before ?? null : null;

/** What a round shows: `{ before, after }` on the same cards, or null for a run that stored no `before`. */
export function masteryView(state, run, now = Date.now()) {
  const before = masteryBefore(run);
  return before ? { before, after: scopeSummary(state, measuredCards(run), now) } : null;
}
