/**
 * Deck-scoped card reference helpers (#1856).
 *
 * Cards in different decks may share the same `cardId` (e.g. `deckA/q1` vs `deckB/q1`).
 * These helpers key, match, and index cards by `(deckId, cardId)` while staying
 * 100% backward compatible with legacy payloads where `deckId` is omitted.
 */

export interface CardRefLike {
  deckId?: string | null;
  cardId?: string | null;
}

export function normalizeDeckId(deckId: string | null | undefined): string | undefined {
  return typeof deckId === 'string' && deckId.length > 0 ? deckId : undefined;
}

/** Stable, collision-free map/set key for `(deckId, cardId)`. */
export function cardRefKey(deckId: string | null | undefined, cardId: string): string {
  const deck = normalizeDeckId(deckId);
  return deck ? `d:${JSON.stringify([deck, cardId])}` : `c:${cardId}`;
}

/**
 * Compare two card references:
 * - Always requires equal non-empty `cardId`.
 * - When both sides provide a non-empty `deckId`, requires exact `deckId` equality.
 * - When either side omits `deckId` (legacy payload), falls back to `cardId` equality.
 */
export function sameCardRef(
  a: CardRefLike | null | undefined,
  b: CardRefLike | null | undefined,
): boolean {
  if (!a?.cardId || !b?.cardId || a.cardId !== b.cardId) return false;
  const deckA = normalizeDeckId(a.deckId);
  const deckB = normalizeDeckId(b.deckId);
  if (deckA && deckB) return deckA === deckB;
  return true;
}

export interface DeckScopedCardIndex<T> {
  get(deckId: string | null | undefined, cardId: string | null | undefined): T | undefined;
}

/**
 * Build a lookup index keyed by `(deckId, cardId)` with unambiguous legacy fallback:
 * - Lookup with `deckId`: exact `(deckId, cardId)` match first; falls back to an unscoped
 *   entry lacking `deckId` ONLY when no deck-scoped entries exist for that `cardId`.
 * - Lookup without `deckId`: matches an unscoped entry, or a single unambiguous deck-scoped
 *   entry when only one distinct deck holds that `cardId`. Never leaks across decks.
 */
export function createDeckScopedCardIndex<T>(
  items: ReadonlyArray<T>,
  getRef: (item: T) => CardRefLike,
): DeckScopedCardIndex<T> {
  const byScoped = new Map<string, T>();
  const byUnscoped = new Map<string, T>();
  const decksByCardId = new Map<string, Set<string>>();

  for (const item of items) {
    const ref = getRef(item);
    if (!ref?.cardId) continue;
    const deck = normalizeDeckId(ref.deckId);
    if (deck) {
      byScoped.set(cardRefKey(deck, ref.cardId), item);
      let decks = decksByCardId.get(ref.cardId);
      if (!decks) {
        decks = new Set<string>();
        decksByCardId.set(ref.cardId, decks);
      }
      decks.add(deck);
    } else {
      byUnscoped.set(ref.cardId, item);
    }
  }

  return {
    get(deckId, cardId) {
      if (!cardId) return undefined;
      const deck = normalizeDeckId(deckId);
      const decks = decksByCardId.get(cardId);
      if (deck) {
        const exact = byScoped.get(cardRefKey(deck, cardId));
        if (exact !== undefined) return exact;
        if (!decks && byUnscoped.has(cardId)) return byUnscoped.get(cardId);
        return undefined;
      }
      if (!decks && byUnscoped.has(cardId)) return byUnscoped.get(cardId);
      if (!byUnscoped.has(cardId) && decks?.size === 1) {
        const [onlyDeck] = decks;
        return byScoped.get(cardRefKey(onlyDeck, cardId));
      }
      return undefined;
    },
  };
}
