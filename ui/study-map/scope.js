/** Whether two practice scopes name the exact same deck/topic entries, regardless of order. */
export const sameScope = (a = [], b = []) => a.length === b.length
  && a.every((x) => b.some((y) => y.deckId === x.deckId && (y.topic || '') === (x.topic || '')));
