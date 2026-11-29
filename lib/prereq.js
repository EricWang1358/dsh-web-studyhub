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

/** Prerequisites of a card with their current mastery level; dangling links are skipped. */
export function prerequisiteView(state, deckId, card, outcome) {
  return (card.requires || []).flatMap((r) => {
    const deck = state.decks.find((d) => d.id === r.deckId),
      pre = deck?.cards.find((c) => c.id === r.cardId);
    if (!pre || deck.systemKind === "slain") return [];
    return [
      {
        deckId: deck.id,
        cardId: pre.id,
        deckTitle: deck.title,
        topic: pre.topic,
        prompt: cardStemText(pre),
        kind: pre.kind,
        level: cardLevelFromOutcome(pre, outcome, deck.id),
      },
    ];
  });
}
