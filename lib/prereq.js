import { cardStemText } from "./cloze-text.js";
import { cardLevelFromOutcome } from "./mastery.js";

const same = (a, b) => a.deckId === b.deckId && a.cardId === b.cardId;

/**
 * Resolve a card reference. A missing or stale deck reference can follow a
 * moved card only when its ID still identifies one card in the library.
 */
export function findCard(state, ref, label = "Question") {
  const cardId = ref?.cardId;
  if (typeof cardId !== "string" || !cardId.trim()) throw new Error(`${label} not found (cardId missing)`);
  const requestedDeck = state.decks.find((deck) => deck.id === ref.deckId);
  const inDeck = requestedDeck?.cards.find((card) => card.id === cardId);
  if (inDeck) return { deck: requestedDeck, card: inDeck };
  let match;
  for (const deck of state.decks) {
    const card = deck.cards.find((c) => c.id === cardId);
    if (!card) continue;
    if (match) throw new Error(`${label} is ambiguous (cardId ${cardId}); specify its deckId`);
    match = { deck, card };
  }
  if (match) return match;
  throw new Error(`${label} not found (cardId ${cardId})`);
}
const refOf = ({ deck, card }) => ({ deckId: deck.id, cardId: card.id });

/** Whether `from` already depends (directly or transitively) on `to`. */
function reaches(state, from, to, seen = new Set()) {
  if (same(from, to)) return true;
  const key = from.deckId + "\0" + from.cardId;
  if (seen.has(key)) return false;
  seen.add(key);
  const card = state.decks
    .find((d) => d.id === from.deckId)
    ?.cards.find((c) => c.id === from.cardId);
  return (card?.requires || []).some((r) => reaches(state, r, to, seen));
}

/** What may name the origin of a link (see linkPrerequisite). */
const ORIGIN = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * Record that `dependent` requires `prerequisite`. Links are data on the
 * dependent card, can be added or removed at any time, and never touch
 * scheduling. A link that would create a cycle is refused. `origin` names what made
 * a new link when it was not the learner (e.g. 'course-organize'), so such links can
 * be told apart; a link made by hand carries none.
 */
export function linkPrerequisite(state, dependentRef, prerequisite, remove = false, origin = undefined) {
  if (origin !== undefined && !(typeof origin === "string" && ORIGIN.test(origin))) throw new Error("A link origin is a short lowercase name");
  const found = findCard(state, dependentRef),
    { card } = found,
    dependent = refOf(found);
  const ref = refOf(findCard(state, prerequisite, "Prerequisite question"));
  const current = card.requires || [];
  if (remove) {
    // With an origin, only the link that origin made goes: a hand-made link between
    // the same two questions is not the batch's to remove.
    card.requires = current.filter((r) => !same(r, ref) || (origin !== undefined && r.origin !== origin));
    return { linked: false, dependent, requires: ref };
  }
  if (same(dependent, ref)) throw new Error("A question cannot require itself");
  if (current.some((r) => same(r, ref))) return { linked: true, existing: true, dependent, requires: ref };
  if (reaches(state, ref, dependent))
    throw new Error("That link would make the two questions depend on each other");
  if (current.length >= 12) throw new Error("A question can have at most 12 prerequisites");
  card.requires = [...current, origin ? { ...ref, origin } : ref];
  return { linked: true, dependent, requires: ref };
}

export const SCOPE_LIMIT = 200;
/** How many links one `card.link.batch` call takes; a caller with more sends them in batches of this size. */
export const LINK_BATCH_LIMIT = 200;

/** Validate a scope list of {deckId, topic} or {deckId, cardId}; card refs resolve by id. */
export function checkScope(s, scope) {
  if (scope === undefined) return [];
  if (!Array.isArray(scope))
    throw new Error("Scope must be a list of {deckId, topic}");
  if (scope.length > SCOPE_LIMIT)
    throw new Error(`一次范围练习最多选 ${SCOPE_LIMIT} 道题（这次传了 ${scope.length} 道）`);
  return scope.map((x) => {
    if (x?.cardId) {
      const { deck, card } = findCard(s, x);
      return { deckId: deck.id, cardId: card.id };
    }
    if (!s.decks.some((d) => d.id === x?.deckId))
      throw new Error("Deck not found");
    return x.topic ? { deckId: x.deckId, topic: String(x.topic) } : { deckId: x.deckId };
  });
}

/** The question a stored link points at, or null when the link dangles or points into the slain deck. */
function linkTarget(state, ref) {
  const deck = state.decks.find((d) => d.id === ref.deckId),
    card = deck?.cards.find((c) => c.id === ref.cardId);
  return card && deck.systemKind !== "slain" ? { deck, card } : null;
}
const prerequisiteItem = ({ deck, card }, outcome) => ({
  deckId: deck.id,
  cardId: card.id,
  deckTitle: deck.title,
  topic: card.topic,
  prompt: cardStemText(card),
  kind: card.kind,
  level: cardLevelFromOutcome(card, outcome, deck.id),
});

/** A card's own links (the ones that can be removed) with their current mastery level. */
export function prerequisiteView(state, deckId, card, outcome) {
  return (card.requires || []).flatMap((r) => {
    const target = linkTarget(state, r);
    return target ? [prerequisiteItem(target, outcome)] : [];
  });
}

/**
 * Every question that practising this one's prerequisites asks, foundations first: its own links and, below them, theirs
 * (标生词 builds two levels, lib/contexts/study/terms-ladder.js). The practice strip's number, its list and the round it
 * starts are this one list. So a question no round asks (suspended, or in an archived deck) is left out, with whatever
 * only it reaches, as lib/mastery.js orderByPrerequisites walks. At most SCOPE_LIMIT, the nearest kept: a round takes no more.
 */
export function prerequisiteChain(state, deckId, card, outcome) {
  const keyOf = (ref) => ref.deckId + "\0" + ref.cardId;
  const self = keyOf({ deckId, cardId: card.id });
  const found = new Map(),
    nearestFirst = [card];
  // The loop also visits what it appends, so the walk is breadth first.
  for (const from of nearestFirst) {
    for (const ref of from.requires || []) {
      const key = keyOf(ref),
        target = linkTarget(state, ref);
      if (!target || target.deck.archived || target.card.suspended) continue;
      if (key === self || found.has(key) || found.size >= SCOPE_LIMIT) continue;
      found.set(key, target);
      nearestFirst.push(target.card);
    }
  }
  const placed = new Set(),
    chain = [];
  const place = (ref) => {
    const key = keyOf(ref),
      target = found.get(key);
    if (!target || placed.has(key)) return;
    placed.add(key);
    (target.card.requires || []).forEach(place);
    chain.push(prerequisiteItem(target, outcome));
  };
  (card.requires || []).forEach(place);
  return chain;
}
