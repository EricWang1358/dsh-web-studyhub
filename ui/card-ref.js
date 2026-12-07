/** A question as the page and the service name it, one key for a set of them. */
export const refKey = ({ deckId, cardId }) => JSON.stringify([deckId, cardId]);
