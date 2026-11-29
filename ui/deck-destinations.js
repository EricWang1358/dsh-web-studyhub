/** Snapshot rows carry the case format alone. The full case record stays in the bank. */
export const isCaseDeckRow = (deck) => deck?.format === 'case-study';

export const isDeckMergeTarget = (deck) => !!deck && !deck.archived && !deck.systemKind && !isCaseDeckRow(deck);
