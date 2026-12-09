/** Identifies the question of a particular deck, including IDs that contain delimiters. */
export const cardRef = (deckId, cardId) => JSON.stringify([deckId, cardId]);
