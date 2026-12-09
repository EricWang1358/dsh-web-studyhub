/** Mastery levels derived from FSRS-6 state and the latest attempt; no extra storage. */
import { createReadingOrder, sortCardsByReadingOrder } from "./reading-order/card-reading-order.js";
import { isPassedToday, retrievabilityAt, spacedRepsOf } from "./contexts/study/fsrs-read.js";
import { isCourseBookDocSource } from "./exam-point-list.js";
import { bookLinks, parseBookLink } from "./course-book-links.js";
import { relocateBookQaBlocks } from "./course-book-qa-text.js";
import { followExposedQuestions } from "./solution-exposure.js";
import { cardRef } from "./contexts/study/card-reference.js";

export { cardRef };

/** Rank due cards: normally focus first then earliest due date; when an unscoped backlog exceeds the round limit (#881 Direction B), keep recall === 0 (unknown last_review) first to avoid starvation, then descending predicted recall so still-remembered cards are rescued before decaying further. */
function orderDuePool(rawDue, { scope, limit, now, settings }) {
  if (scope.length || rawDue.length <= limit) {
    return rawDue.sort(
      (a, b) =>
        Number(b.focus) - Number(a.focus) ||
        Date.parse(a.card.review.due_at) - Date.parse(b.card.review.due_at),
    );
  }
  const recallOf = retrievabilityAt(settings);
  return rawDue
    .map((x) => ({ x, recall: recallOf(x.card.review, now), dueAt: Date.parse(x.card.review.due_at) }))
    .sort(
      (a, b) =>
        Number(b.x.focus) - Number(a.x.focus) ||
        Number(b.recall === 0) - Number(a.recall === 0) ||
        b.recall - a.recall ||
        a.dueAt - b.dueAt,
    )
    .map((entry) => entry.x);
}

export const LEVELS = ["new", "weak", "learning", "familiar", "mastered"];
const WEIGHT = { new: 0, weak: 0.15, learning: 0.45, familiar: 0.75, mastered: 1 };
const MASTERED = 80;
/** The weights and the "done" line of the dashboard, shared so a material's mastery (lib/material-mastery.js) is the same number. */
export const LEVEL_WEIGHT = WEIGHT;
export const DONE_MASTERY = MASTERED;
/** Active (non-voided) learner attempt: soft-voided attempts (`review.undo`, #885) stay on disk for audit but never count as live progress. */
export const isActiveAttempt = (attempt) => Boolean(attempt && typeof attempt === "object" && !attempt.voidedAt);
/** Synthetic mistake records written by `ingest` (`imported: "mistake"`): keep in WrongBook & weak queue, exclude from pace/stats/recap (#1323-5). */
export const isImportedAttempt = (attempt) => Boolean(attempt && attempt.imported);
/** Only active answers that applied to the current question contribute to its learning state. */
export const isMasteryAttempt = (attempt) => isActiveAttempt(attempt) && !attempt.retry && !attempt.updatedAfterOpening;
/** Unverified hands-on task self-report (`写完了（自报）`, #778): enters FSRS-6 spaced scheduling, never counts as a verified pass. */
export const isUnverifiedSelfReport = (attempt) =>
  !!(attempt?.selfReported || attempt?.unverified || attempt?.assessment === "self-report");
/** A synthetic prerequisite credit, never a direct answer. The app writes `implicit: true` (`creditPrerequisites`, lib/study-state.js); no code in this repository's history
    has written `credited: true` or `assessment: "prerequisite"` on an attempt, they are read too so a record from a hand edit or another writer is not counted as an answer. */
export const isPrerequisiteCredit = (attempt) =>
  !!(attempt?.implicit || attempt?.credited || attempt?.assessment === "prerequisite");
/** Direct, verified attempts that update WrongBook (待巩固 / 已订正), wrongDetail, and openLeeches.
    Excludes retries, post-open edits, unverified self-reports (#778), and implicit prerequisite credits. */
export const isCountedWrongBookAttempt = (attempt) =>
  isMasteryAttempt(attempt) && !isUnverifiedSelfReport(attempt) && !isPrerequisiteCredit(attempt);

// The committed attempts are one deep-frozen array until a commit adds to them; the snapshot asks for the outcomes five times
// (map, focus, course route, deck progress ...), and each used to stringify a key per attempt and per lookup. A frozen
// array's outcomes are built once and remembered; a plain array (a draft being worked on) is always read afresh.
const outcomesOfFrozen = new WeakMap();
/** An unverified self-report is neither a pass nor a miss; both grade comparisons exclude it. */
export const SELF_REPORT_ONLY = Number.NaN;
export function latestOutcomes(attempts) {
  const frozen = Object.isFrozen(attempts);
  if (frozen && outcomesOfFrozen.has(attempts)) return outcomesOfFrozen.get(attempts);
  // deck -> card -> grade. A missing id counts as null, as it did when the key was JSON text.
  const byDeck = new Map(), reviewBeforeSelfReport = new Map();
  for (const attempt of attempts) {
    if (!isMasteryAttempt(attempt)) continue;
    const deck = attempt.deckId ?? null;
    let cards = byDeck.get(deck);
    if (!cards) byDeck.set(deck, cards = new Map());
    const card = attempt.quiz_id ?? null;
    if (isUnverifiedSelfReport(attempt)) {
      if (!cards.has(card)) cards.set(card, SELF_REPORT_ONLY);
      // The reminder can move while the preceding verified level stays put.
      if (cards.get(card) >= 3) {
        let reviews = reviewBeforeSelfReport.get(deck);
        if (!reviews) reviewBeforeSelfReport.set(deck, reviews = new Map());
        if (!reviews.has(card)) reviews.set(card, attempt.before ?? null);
      }
      continue;
    }
    cards.set(card, attempt.grade);
    reviewBeforeSelfReport.get(deck)?.delete(card);
  }
  const outcome = (deckId, cardId) => byDeck.get(deckId ?? null)?.get(cardId ?? null);
  if (reviewBeforeSelfReport.size) outcome.review = (deckId, card) => {
    const review = reviewBeforeSelfReport.get(deckId ?? null)?.get(card.id ?? null);
    return review === undefined ? card.review : review;
  };
  if (frozen) outcomesOfFrozen.set(attempts, outcome);
  return outcome;
}
const verifiedOutcomesOfFrozen = new WeakMap();
/** Latest verified outcome per question: an unverified self-report never counts as answered/passed and clears prior credit until re-verified (#778). */
export function latestVerifiedOutcomes(attempts) {
  const list = Array.isArray(attempts) ? attempts : [];
  const frozen = Object.isFrozen(list);
  if (frozen && verifiedOutcomesOfFrozen.has(list)) return verifiedOutcomesOfFrozen.get(list);
  const byDeck = new Map();
  for (const attempt of list) {
    if (!isMasteryAttempt(attempt)) continue;
    const deck = attempt.deckId ?? null;
    let cards = byDeck.get(deck);
    if (!cards) byDeck.set(deck, cards = new Map());
    cards.set(attempt.quiz_id ?? null, isUnverifiedSelfReport(attempt) ? SELF_REPORT_ONLY : attempt.grade);
  }
  const outcome = (deckId, cardId) => byDeck.get(deckId ?? null)?.get(cardId ?? null);
  if (frozen) verifiedOutcomesOfFrozen.set(list, outcome);
  return outcome;
}
const directAttemptsOfFrozen = new WeakMap();
/** The latest direct answer per question (`isCountedWrongBookAttempt`: not a redo, a self-report or a prerequisite credit), the later timestamp winning and the later record on a tie.
    The wrong book, the weak-topic list, the statistics' weak count and `weakScope`, and the home deck row's 待巩固 all read it, so one card is weak or not the same way everywhere. */
export function latestDirectAttempts(attempts) {
  const list = Array.isArray(attempts) ? attempts : [];
  const frozen = Object.isFrozen(list);
  if (frozen && directAttemptsOfFrozen.has(list)) return directAttemptsOfFrozen.get(list);
  const byDeck = new Map();
  for (const attempt of list) {
    if (!isCountedWrongBookAttempt(attempt)) continue;
    const deck = attempt.deckId ?? null;
    let cards = byDeck.get(deck);
    if (!cards) byDeck.set(deck, cards = new Map());
    const card = attempt.quiz_id ?? null, prev = cards.get(card);
    if (!prev || attempt.timestamp >= prev.timestamp) cards.set(card, attempt);
  }
  const latest = (deckId, cardId) => byDeck.get(deckId ?? null)?.get(cardId ?? null);
  if (frozen) directAttemptsOfFrozen.set(list, latest);
  return latest;
}
/** Is this question 待巩固 for the learner: their latest direct answer was a miss. A prerequisite credit that moved its schedule on does not clear it; answering it directly and passing does.
    The mastery level and percentage (`cardLevel`) still follow the credit. */
export const isWeakForLearner = (latestDirect, deckId, cardId) => latestDirect(deckId, cardId)?.grade < 3;
/** The interval lines of 熟悉 and 已掌握, in days. */
export const FAMILIAR_DAYS = 6, MASTERED_DAYS = 21;
/** 已掌握 also takes this many right answers in a row: no scheduler setting (a low target recall gives a first gap of
    3 weeks) makes one answer "mastered". */
export const MASTERED_STREAK = 2;
const hasReviewHistory = (review) => spacedRepsOf(review) > 0 || review?.repetitions > 0;
/** A self-reported card can still be unlearned while waiting for a scheduled reminder. */
export const isFreshCard = (card, level) => level === "new" && !hasReviewHistory(card.review);

export function cardLevel(card, lastGrade, review = card.review) {
  if (Number.isNaN(lastGrade) || (lastGrade === undefined && !hasReviewHistory(review))) return "new";
  if (lastGrade !== undefined && lastGrade < 3) return "weak";
  const streak = spacedRepsOf(review);
  // 轻松掌握 (a self-graded 5) is the learner's own call: show it as mastered at
  // once. Only self-grading gives 5 (a correct choice or cloze answer is 4, or 3 when the hint was used), and
  // the schedule still brings the card back on its interval. (Unchanged since SM-2.)
  // Preserve mastered tier across same-day passing reviews (e.g. Easy(5) -> same-day Good(4)) via card.review.last_grade.
  if (lastGrade === 5 || (review?.last_grade === 5 && streak > 0)) return "mastered";
  const days = Number(review?.interval_days) || 0;
  // A review scheduled under a maximum below a line (lib/sm2.js keeps that maximum on it) can never reach the line:
  // the line comes down to the maximum, so the level means the same whatever the settings.
  const cap = Number(review?.maximum_interval);
  const line = (value) => (Number.isFinite(cap) && cap >= 1 ? Math.min(value, cap) : value);
  if (days >= line(MASTERED_DAYS) && streak >= MASTERED_STREAK) return "mastered";
  return days >= line(FAMILIAR_DAYS) ? "familiar" : "learning";
}
export const cardLevelFromOutcome = (card, outcome, deckId) =>
  cardLevel(card, outcome(deckId, card.id), outcome.review?.(deckId, card));
export const isDue = (card, now) =>
  !!card.review?.due_at && Date.parse(card.review.due_at) <= now;

/** Counts, mastery % and status (todo / active / done) of some `{ card, level }` items; deck, topic and focus-topic progress all use it. */
export function summarize(items, now) {
  const counts = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  let weight = 0,
    due = 0,
    fresh = 0;
  for (const { card, level } of items) {
    counts[level]++;
    weight += WEIGHT[level];
    if (isFreshCard(card, level)) fresh++;
    else if (isDue(card, now)) due++;
  }
  const total = items.length,
    mastery = total ? Math.round((weight / total) * 100) : 0;
  return {
    total,
    counts,
    mastery,
    due,
    fresh,
    status:
      !total || counts.new === total
        ? "todo"
        : mastery >= MASTERED && !counts.weak
          ? "done"
          : "active",
  };
}
/** Per-deck and per-topic progress; topics keep their first-appearance (syllabus) order. */
export function deckProgress(deck, outcome, now = Date.now()) {
  const items = deck.cards
    .filter((card) => !card.suspended)
    .map((card) => ({ card, level: cardLevelFromOutcome(card, outcome, deck.id) }));
  const topics = new Map();
  for (const item of items) {
    const name = item.card.topic || "未分类";
    if (!topics.has(name)) topics.set(name, []);
    topics.get(name).push(item);
  }
  return {
    ...summarize(items, now),
    topics: [...topics].map(([name, list]) => ({
      name,
      ...summarize(list, now),
    })),
  };
}
/** The next topic in reading/syllabus order that is not yet mastered (focus topics first only when `newCardOrder === 'focus'`). */
export function nextTopic(decks, outcome, now = Date.now(), { isFocus, sources, newCardOrder = "reading" } = {}) {
  const focusFn = typeof isFocus === "function" ? isFocus : (_deck, card) => card?.focus === true;
  const focusFirst = newCardOrder === "focus";
  let fallback = null;
  for (const deck of decks) {
    if (deck.archived) continue;
    const orderedDeck = sources?.length ? { ...deck, cards: sortCardsByReadingOrder(deck.cards, sources) } : deck;
    const focusTopics = new Set();
    for (const card of orderedDeck.cards) {
      if (!card.suspended && focusFn(deck, card)) focusTopics.add(card.topic || "未分类");
    }
    for (const topic of deckProgress(orderedDeck, outcome, now).topics) {
      if (topic.status === "done") continue;
      const candidate = {
        deckId: deck.id,
        deckTitle: deck.title,
        topic: topic.name,
        mastery: topic.mastery,
        ...(focusTopics.has(topic.name) ? { focus: true } : {}),
      };
      if (focusFirst && candidate.focus) return candidate;
      if (!focusFirst) return candidate;
      fallback ||= candidate;
    }
  }
  return fallback;
}
export const scopeKey = (mode, scope = []) =>
  JSON.stringify([
    mode,
    [...scope]
      .map((x) => (x.cardId ? [x.deckId, "", x.cardId] : [x.deckId, x.topic || ""]))
      .sort((a, b) => (a.join("\0") < b.join("\0") ? -1 : 1)),
  ]);
const uniqueOwnersOfFrozenDecks = new WeakMap();

/** Resolve legacy card-only records only when their card belongs to one deck in the whole library. */
export function uniqueCardDecks(decks) {
  const owners = new Map();
  const list = Array.isArray(decks) ? decks : [];
  let stable = Object.isFrozen(list);
  if (stable && uniqueOwnersOfFrozenDecks.has(list)) return uniqueOwnersOfFrozenDecks.get(list);
  for (const deck of list) {
    stable &&= Object.isFrozen(deck) && Object.isFrozen(deck?.cards);
    if (!deck?.id || !Array.isArray(deck.cards)) continue;
    for (const card of deck.cards) {
      stable &&= Object.isFrozen(card);
      if (!card?.id) continue;
      const prior = owners.get(card.id);
      owners.set(card.id, prior === undefined || prior === deck.id ? deck.id : null);
    }
  }
  if (stable) uniqueOwnersOfFrozenDecks.set(list, owners);
  return owners;
}

// A reveal changes its run and leaves the committed deck shards intact. Both path planning and course evidence can reuse their exact card references.
const activeRefsOfFrozenDecks = new WeakMap();
/** The read-only reference and card pairs of a deck's active questions. */
export function activeCardRefs(deck) {
  if (!deck || deck.archived || !Array.isArray(deck.cards)) return [];
  let stable = Object.isFrozen(deck) && Object.isFrozen(deck.cards);
  if (stable && activeRefsOfFrozenDecks.has(deck)) return activeRefsOfFrozenDecks.get(deck);
  const refs = [];
  for (const card of deck.cards) {
    if (!card) continue;
    stable &&= Object.isFrozen(card);
    if (!card.suspended) refs.push([cardRef(deck.id, card.id), card]);
  }
  if (stable) {
    refs.forEach(Object.freeze);
    activeRefsOfFrozenDecks.set(deck, Object.freeze(refs));
  }
  return refs;
}

/** Every active, unsuspended card by reference, with its current level. */
export function cardIndex(decks, outcome) {
  const index = new Map();
  for (const deck of decks) {
    for (const [ref, card] of activeCardRefs(deck)) {
      index.set(ref, { deckId: deck.id, card, level: cardLevelFromOutcome(card, outcome, deck.id) });
    }
  }
  return index;
}
/**
 * Put prerequisites before the cards that require them. Unlearned (new or
 * weak) prerequisites outside the list are pulled in when `pull` is set;
 * learned ones are not repeated. Cycles are cut at the first revisit.
 */
export function orderByPrerequisites(items, index, pull = true) {
  const listed = new Set(items.map((x) => cardRef(x.deckId, x.card.id))),
    seen = new Set(),
    out = [];
  const visit = (item) => {
    const ref = cardRef(item.deckId, item.card.id);
    if (seen.has(ref)) return;
    seen.add(ref);
    for (const r of item.card.requires || []) {
      const pre = index.get(cardRef(r.deckId, r.cardId));
      if (!pre) continue;
      const refPre = cardRef(pre.deckId, pre.card.id);
      if (listed.has(refPre) || (pull && (pre.level === "weak" || isFreshCard(pre.card, pre.level))))
        visit(pre);
    }
    out.push(item);
  };
  items.forEach(visit);
  return out;
}
/**
 * Learning path for a scope (empty = every active deck): due reviews, then
 * weak cards, then new cards in syllabus order, with unlearned prerequisites
 * placed before the cards that need them. When nothing is pending the
 * weakest cards are offered so a session can always start.
 */
export function planPath(decks, outcome, options = {}) {
  const {
    scope = [],
    now = Date.now(),
    newLimit = 10,
    limit = 20,
    isFocus,
    focusOnly = false,
    newFilter,
    sources = [],
    newCardOrder = "reading",
    shuffle,
    settings,
    only, // 'due' | 'weak' | 'new': a round of that kind alone (本轮设置, #1010); the day's mix when absent
  } = options;
  const allowNew = typeof newFilter === "function" ? newFilter : null;
  const focusFn = typeof isFocus === "function" ? isFocus : (_deck, card) => card?.focus === true;
  const compareReading = createReadingOrder(sources);
  const wanted = (deck, card) =>
    (!focusOnly || focusFn(deck, card)) &&
    (!scope.length ||
      scope.some(
        (x) =>
          x.deckId === deck.id &&
          (x.cardId
            ? x.cardId === card.id
            : !x.topic || x.topic === (card.topic || "未分类")),
      ));
  const pool = [];
  let deckIdx = 0;
  for (const deck of decks) {
    if (deck.archived) continue;
    const currentDeckIdx = deckIdx++;
    const orderedCards = sortCardsByReadingOrder(deck.cards, sources);
    const order = new Map();
    for (const card of orderedCards)
      if (!order.has(card.topic)) order.set(card.topic, order.size);
    orderedCards.forEach((card, index) => {
      if (card.suspended || !wanted(deck, card)) return;
      const level = cardLevelFromOutcome(card, outcome, deck.id);
      pool.push({
        deckId: deck.id,
        deckIdx: currentDeckIdx,
        cardIdx: index,
        card,
        focus: !!focusFn(deck, card),
        level,
        fresh: isFreshCard(card, level),
        passedToday: isPassedToday(card.review, now),
        rank: [order.get(card.topic), index],
      });
    });
  }
  // A due prerequisite is covered when a card that builds on it is also due:
  // answering that card correctly credits the prerequisite (see review.answer).
  const covered = new Set(
    pool
      .filter((x) => !["new", "weak"].includes(x.level) && isDue(x.card, now))
      .flatMap((x) => (x.card.requires || []).map((r) => cardRef(r.deckId, r.cardId))),
  );
  const due = orderDuePool(
      pool
        .filter((x) => !x.fresh && x.level !== "weak" && isDue(x.card, now))
        .filter((x) => x.level === "new" || !covered.has(cardRef(x.deckId, x.card.id))),
      { scope, limit, now, settings },
    ),
    weak = pool
      .filter((x) => x.level === "weak")
      .sort((a, b) => Number(b.focus) - Number(a.focus) || compareReading(a.card, b.card)),
    rawFresh = pool.filter((x) => x.fresh && (!allowNew || allowNew(x.deckId, x.card))),
    // Chapter/deck order first, then within-deck reading order (aligned with freshCardsForDecks & courseBatch, #1296).
    compareChapterReading = (a, b) => a.deckIdx - b.deckIdx || a.cardIdx - b.cardIdx,
    fresh =
      newCardOrder === "focus"
        ? [...rawFresh].sort(
            (a, b) => Number(b.focus) - Number(a.focus) || compareChapterReading(a, b),
          )
        : newCardOrder === "shuffle" && typeof shuffle === "function"
          ? shuffle(rawFresh)
          : [...rawFresh].sort(compareChapterReading),
    aheadPool = allowNew ? pool.filter((x) => allowNew(x.deckId, x.card)) : pool;
  const kinds = { due, weak, new: fresh };
  let entries = only ? kinds[only].slice(0, limit) : [...due, ...weak, ...fresh.slice(0, newLimit)].slice(0, limit),
    ahead = false;
  // An explicit deck/topic selection means studying the whole selection.
  // Daily study alone uses the new-card and session limits.
  if (scope.length) {
    entries = only ? [...kinds[only]] : [...due, ...weak, ...fresh];
    const selected = new Set(entries);
    if (!only) entries.push(
      ...pool
        .filter((x) => !selected.has(x))
        .sort(
          (a, b) =>
            Number(a.passedToday) - Number(b.passedToday) ||
            Number(b.focus) - Number(a.focus) ||
            compareReading(a.card, b.card),
        ),
    );
  }
  else if (!only && !entries.length && aheadPool.length) {
    ahead = true;
    entries = [...aheadPool]
      .sort(
        (a, b) =>
          Number(a.passedToday) - Number(b.passedToday) ||
          Number(b.focus) - Number(a.focus) ||
          WEIGHT[a.level] - WEIGHT[b.level] ||
          compareReading(a.card, b.card),
      )
      .slice(0, limit);
  }
  // A round of one kind (本轮设置 only) holds that kind alone: unlearned prerequisites are not pulled in, or they would push its own questions out.
  entries = orderByPrerequisites(entries, cardIndex(decks, outcome), !focusOnly && !only).slice(
    0,
    Math.max(limit, entries.length) + 10,
  );
  /* What the round holds, counted over its own cards (so a breakdown always adds up to `size`), and how many pending cards wait
     behind it: `counts` is the whole pool, `round` the part this round takes. A round of "weakest cards" (nothing pending) has no breakdown. */
  const round = { due: 0, weak: 0, new: 0 };
  if (!ahead && !scope.length)
    for (const x of entries) round[x.fresh ? "new" : x.level === "weak" ? "weak" : "due"]++;
  const pending = due.length + weak.length + fresh.length;
  return {
    entries,
    ahead,
    counts: { due: due.length, weak: weak.length, new: fresh.length },
    round,
    more: scope.length ? 0 : Math.max(0, pending - (round.due + round.weak + round.new)),
    size: entries.length,
  };
}

/** Rewrite every stored location paired with moved card IDs (pure, browser-safe). */
export function relocateReferences(state, moved, fromId, toId, wholeDeck = false, movedTopics = new Set(), idMap = new Map()) {
  const hasIdMap = idMap instanceof Map && idMap.size > 0;
  const remapCardId = (cardId) => (hasIdMap && idMap.has(cardId) ? idMap.get(cardId) : cardId);
  // An answer-exposure receipt names the deck, draft or job of its questions (#1849), so it follows them: read before anything moves.
  const fromContainer = [...(state.decks || []), ...(state.drafts || [])].find((item) => item?.id === fromId) || { id: fromId };
  followExposedQuestions(state, { cardIds: [...moved], from: fromContainer, toDeckId: toId, idMap });
  const remapEntryIds = (entry, cardId) => {
    if (!hasIdMap || !cardId || !idMap.has(cardId)) return;
    const nextId = idMap.get(cardId);
    if (entry.cardId === cardId) entry.cardId = nextId;
    if (entry.quiz_id === cardId) entry.quiz_id = nextId;
    if (entry.card && typeof entry.card === "object" && entry.card.id === cardId) entry.card.id = nextId;
  };
  const runsToClose = new Set(
    (state.runs || []).filter(
      (run) =>
        run &&
        !run.closedAt &&
        !run.workflowSessionId &&
        run.entries?.some((e) => (e?.deckId ?? run.deckId) === fromId && moved.has(e?.card?.id || e?.cardId || e?.quiz_id)),
    ),
  );
  if (hasIdMap) {
    for (const list of [state.runs, state.oralRuns]) {
      for (const run of list || []) {
        if (!run || typeof run !== "object" || run.deckId !== fromId) continue;
        for (const entry of run.entries || []) {
          if (!entry || typeof entry !== "object" || entry.deckId != null) continue;
          const cardId = entry.cardId || entry.quiz_id || entry.card?.id;
          if (cardId && moved.has(cardId)) remapEntryIds(entry, cardId);
        }
      }
    }
  }
  const workflowScope = (scope) => scope.flatMap((ref) => {
    if (ref.deckId !== fromId && ref.deckId !== toId) return [ref];
    const deck = (state.decks || []).find((d) => d.id === ref.deckId);
    if (!deck) throw new Error("题组不存在");
    return (deck.cards || [])
      .filter((card) => ref.cardId ? card.id === ref.cardId : !ref.topic || (card.topic || "未分类") === ref.topic)
      .map((card) => ({ deckId: ref.deckId, cardId: card.id }));
  });
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    const cardId = value.cardId || value.quiz_id || value.card?.id;
    if (value.deckId === fromId && (moved.has(cardId) || (wholeDeck && !cardId) || (!cardId && movedTopics.has(value.topic)))) {
      value.deckId = toId;
      if (cardId && moved.has(cardId)) remapEntryIds(value, cardId);
    }
    // A case deck's weak-point drill deck (lib/contexts/generation/operations.js) is merged away with the rest of its deck: the case follows it.
    if (wholeDeck && value.drillDeckId === fromId) value.drillDeckId = toId;
    if (value.originDeckId === fromId && moved.has(value.originCardId)) {
      value.originDeckId = toId;
      value.originCardId = remapCardId(value.originCardId);
    }
    if (wholeDeck && value.slain?.deckId === fromId) {
      value.slain.deckId = toId;
      if (value.slain.cardId) value.slain.cardId = remapCardId(value.slain.cardId);
    }
    // A link to a slain question notes the deck that question left (lib/slay.js): it follows the deck like the question's own note above.
    if (wholeDeck && value.slainFrom === fromId) value.slainFrom = toId;
    for (const child of Object.values(value)) visit(child);
  };
  for (const session of state.workflowSessions || []) {
    const before = JSON.stringify(session.scope);
    session.scope = workflowScope(session.scope);
    visit(session.scope);
    if (JSON.stringify(session.scope) !== before) {
      session.version++;
      session.updatedAt = new Date().toISOString();
    }
  }
  for (const run of state.runs || []) if (run.workflowSessionId && run.scope)
    run.scope = workflowScope(run.scope);
  const effectiveMovedTopics = new Set(
    (movedTopics instanceof Set && movedTopics.size > 0
      ? [...movedTopics]
      : (fromContainer?.cards || [])
        .filter((card) => card && moved.has(card.id))
        .map((card) => card.topic || "未分类")
    ).map((t) => String(t ?? "").trim() || "未分类"),
  );
  const rewriteStageDeckIds = (deckIds, includeSplitTarget) => {
    if (!Array.isArray(deckIds) || !deckIds.includes(fromId)) return deckIds;
    if (wholeDeck) {
      const next = [];
      const seen = new Set();
      for (const id of deckIds) {
        const mapped = id === fromId ? toId : id;
        if (!seen.has(mapped)) { seen.add(mapped); next.push(mapped); }
      }
      return next;
    }
    if (!includeSplitTarget) return deckIds;
    return deckIds.includes(toId) ? deckIds : [...deckIds, toId];
  };
  const touchedCompanions = new Set();
  for (const course of state.courses || []) {
    if (!course || typeof course !== "object") continue;
    for (const stage of course.method?.stages || []) {
      if (!stage || typeof stage !== "object") continue;
      const rawScope = stage.scope && typeof stage.scope === "object" && !Array.isArray(stage.scope) ? stage.scope : null;
      const rawTopics = rawScope && rawScope.topics !== undefined ? rawScope.topics : stage.topics;
      const topics = Array.isArray(rawTopics)
        ? rawTopics.filter((t) => typeof t === "string" && t.trim()).map((t) => t.trim())
        : [];
      const includeSplitTarget = topics.length === 0
        || effectiveMovedTopics.size === 0
        || topics.some((t) => effectiveMovedTopics.has(t));
      if (rawScope && Array.isArray(rawScope.deckIds)) {
        const next = rewriteStageDeckIds(rawScope.deckIds, includeSplitTarget);
        if (next !== rawScope.deckIds) rawScope.deckIds = next;
      }
      if (Array.isArray(stage.deckIds)) {
        const next = rewriteStageDeckIds(stage.deckIds, includeSplitTarget);
        if (next !== stage.deckIds) stage.deckIds = next;
      }
    }
    for (const companion of course.companions || []) {
      if (!companion || typeof companion !== "object") continue;
      if (Array.isArray(companion.targetCardRefs)
        && companion.targetCardRefs.some((ref) => ref && typeof ref === "object" && ref.deckId === fromId && moved.has(ref.cardId))) {
        touchedCompanions.add(companion);
      }
      if (!hasIdMap || !Array.isArray(companion.targetCardIds) || !companion.targetCardIds.length) continue;
      const remappedFrom = new Set();
      const keptOther = new Set();
      if (Array.isArray(companion.targetCardRefs) && companion.targetCardRefs.length > 0) {
        for (const ref of companion.targetCardRefs) {
          if (!ref || typeof ref !== "object" || typeof ref.cardId !== "string") continue;
          if (ref.deckId === fromId && moved.has(ref.cardId) && idMap.has(ref.cardId)) remappedFrom.add(ref.cardId);
          else keptOther.add(ref.cardId);
        }
      } else if (companion.deckId === fromId) {
        for (const cid of companion.targetCardIds) if (moved.has(cid) && idMap.has(cid)) remappedFrom.add(cid);
      } else if (companion.id) {
        for (const deck of state.decks || []) {
          for (const card of deck?.cards || []) {
            if (!card?.id || card.companionRef?.companionId !== companion.id) continue;
            if (deck.id === fromId && moved.has(card.id) && idMap.has(card.id)) remappedFrom.add(card.id);
            else keptOther.add(card.id);
          }
        }
      }
      if (remappedFrom.size > 0) {
        const nextIds = [];
        const seen = new Set();
        const push = (cid) => { if (cid && !seen.has(cid)) { seen.add(cid); nextIds.push(cid); } };
        for (const cid of companion.targetCardIds) {
          if (remappedFrom.has(cid)) {
            if (keptOther.has(cid)) push(cid);
            push(remapCardId(cid));
          } else {
            push(cid);
          }
        }
        companion.targetCardIds = nextIds;
      }
    }
  }
  for (const field of ["decks", "drafts", "attempts", "runs", "oralRuns", "teaching", "coach", "feedback", "prepared", "inbox", "skeletons", "topicGroups", "notes", "courses"])
    visit(state[field]);
  if (state.ingest) visit(state.ingest);
  for (const companion of touchedCompanions) {
    if (!Array.isArray(companion.targetCardRefs) || companion.targetCardRefs.length < 2) continue;
    const seen = new Set();
    const nextRefs = companion.targetCardRefs.filter((ref) => {
      if (!ref || typeof ref !== "object") return true;
      const key = cardRef(ref.deckId, ref.cardId);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (nextRefs.length !== companion.targetCardRefs.length) companion.targetCardRefs = nextRefs;
  }

  // Rewrite #studyhub-cite/<deckId>/<cardId>/<index> fragment links stored in study-note Markdown.
  const NOTE_CITE_LINK = /#studyhub-cite\/([^/\s"<>[\]`]+)\/([^/\s"<>[\]`]+)\/(\d+)(?![/\w%])/g;
  for (const note of state.notes || []) {
    if (!note || typeof note.markdown !== "string" || !note.markdown.includes("#studyhub-cite/")) continue;
    const next = note.markdown.replace(NOTE_CITE_LINK, (href, rawDeckId, rawCardId, index) => {
      let deckId, cardId;
      try {
        deckId = decodeURIComponent(rawDeckId);
        cardId = decodeURIComponent(rawCardId);
      } catch {
        return href;
      }
      if (deckId === fromId && moved.has(cardId)) {
        return `#studyhub-cite/${encodeURIComponent(toId)}/${encodeURIComponent(remapCardId(cardId))}/${index}`;
      }
      return href;
    });
    if (next !== note.markdown) note.markdown = next;
  }

  // Rewrite the Q&A markers and their card links together in each stored book file and suggestion.
  const BOOK_CARD_LINK = /studyhub:\/\/card\/[^)\s]+/g;
  const rewriteCardLinks = (text) => {
    if (typeof text !== "string") return text;
    const relocated = relocateBookQaBlocks(text, fromId, toId, moved, remapCardId);
    return relocated.replace(BOOK_CARD_LINK, (href) => {
      const link = parseBookLink(href);
      if (link && link.kind === "card" && link.deckId === fromId && moved.has(link.cardId)) {
        return bookLinks.card(toId, remapCardId(link.cardId));
      }
      return href;
    });
  };
  for (const source of state.sources || []) {
    if (!isCourseBookDocSource(source) || !source.bookDoc?.files) continue;
    let docChanged = false;
    for (const file of Object.values(source.bookDoc.files)) {
      if (!file || typeof file !== "object") continue;
      let fileChanged = false;
      for (const key of ["text", "generated"]) {
        const next = rewriteCardLinks(file[key]);
        if (next !== file[key]) { file[key] = next; fileChanged = true; }
      }
      if (Array.isArray(file.suggestions)) {
        for (const sug of file.suggestions) {
          if (!sug || typeof sug.text !== "string") continue;
          const next = rewriteCardLinks(sug.text);
          if (next !== sug.text) { sug.text = next; fileChanged = true; }
        }
      }
      if (fileChanged) {
        if (Number.isInteger(file.version)) file.version += 1;
        docChanged = true;
      }
    }
    if (docChanged) {
      source.bookDoc.revision = (source.bookDoc.revision || 0) + 1;
      source.bookDoc.updatedAt = new Date().toISOString();
    }
  }

  // Relocate StudySession references, including the generated questions counted in its cost.
  for (const session of state.studySessions || []) {
    if (!session || typeof session !== "object") continue;
    let changed = false;
    if (Array.isArray(session.scope)) {
      const nextScope = [];
      let hasToDeck = session.scope.some((item) => item?.kind === "deck" && item.id === toId);
      for (const item of session.scope) {
        if (!item || typeof item !== "object") { nextScope.push(item); continue; }
        const itemCardId = item.cardId || item.id;
        if (item.kind === "card" && item.deckId === fromId && moved.has(itemCardId)) {
          const nextItem = { ...item, deckId: toId };
          if (item.cardId) nextItem.cardId = remapCardId(item.cardId);
          if (item.id) nextItem.id = remapCardId(item.id);
          nextScope.push(nextItem);
          changed = true;
        } else if (item.kind === "deck" && item.id === fromId) {
          if (wholeDeck) {
            if (!hasToDeck) { nextScope.push({ ...item, id: toId }); hasToDeck = true; }
            changed = true;
          } else {
            nextScope.push(item);
            if (!hasToDeck) { nextScope.push({ kind: "deck", id: toId }); hasToDeck = true; changed = true; }
          }
        } else {
          nextScope.push(item);
        }
      }
      if (changed) session.scope = nextScope;
    }
    if (session.focus && typeof session.focus === "object" && session.focus.deckId === fromId) {
      const focusCardId = session.focus.cardId || (session.focus.kind === "card" ? session.focus.id : undefined);
      if ((focusCardId && moved.has(focusCardId)) || (wholeDeck && !focusCardId)) {
        const nextFocus = { ...session.focus, deckId: toId };
        if (session.focus.cardId) nextFocus.cardId = remapCardId(session.focus.cardId);
        if (session.focus.kind === "card" && session.focus.id) nextFocus.id = remapCardId(session.focus.id);
        session.focus = nextFocus;
        changed = true;
      }
    }
    if (Array.isArray(session.returnPath)) {
      let returnChanged = false;
      const nextReturnPath = session.returnPath.map((ret) => {
        if (!ret || typeof ret !== "object" || ret.deckId !== fromId) return ret;
        const retCardId = ret.cardId || (ret.kind === "card" || !ret.kind ? ret.id : undefined);
        if ((retCardId && moved.has(retCardId)) || (wholeDeck && !retCardId)) {
          const nextRet = { ...ret, deckId: toId };
          if (ret.cardId) nextRet.cardId = remapCardId(ret.cardId);
          if ((ret.kind === "card" || !ret.kind) && ret.id) nextRet.id = remapCardId(ret.id);
          returnChanged = true;
          return nextRet;
        }
        return ret;
      });
      if (returnChanged) {
        session.returnPath = nextReturnPath;
        changed = true;
      }
    }
    for (const receipt of Array.isArray(session.usage) ? session.usage : []) {
      if (receipt?.kind !== "generation" || receipt.deckId !== fromId || !moved.has(receipt.cardId)) continue;
      receipt.deckId = toId;
      receipt.cardId = remapCardId(receipt.cardId);
      changed = true;
    }
    if (changed) {
      session.version = (session.version || 1) + 1;
      session.updatedAt = Date.now();
    }
  }
  for (const run of state.runs || []) {
    if (run.workflowSessionId) {
      const deckIds = new Set(run.entries.map((entry) => entry.deckId ?? run.deckId));
      run.deckId = deckIds.size === 1 ? [...deckIds][0] : null;
      continue;
    }
    if (runsToClose.has(run)) run.closedAt = new Date().toISOString();
    if (run.scope) run.key = scopeKey(run.mode, run.scope);
  }
}

/** Transfer per-card editorial review marks from `from` deck to `to` deck. */
export function transferMarks(from, to, cards, idMap = new Map()) {
  const marks = from.editorial?.reviewedCards;
  if (!marks) return;
  const hasIdMap = idMap instanceof Map && idMap.size > 0;
  to.editorial ||= {};
  to.editorial.reviewedCards ||= {};
  for (const card of cards) if (marks[card.id]) {
    const targetId = hasIdMap && idMap.has(card.id) ? idMap.get(card.id) : card.id;
    to.editorial.reviewedCards[targetId] = marks[card.id];
    delete marks[card.id];
  }
}
