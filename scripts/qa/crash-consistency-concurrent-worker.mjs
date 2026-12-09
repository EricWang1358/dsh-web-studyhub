import { Store } from '../../lib/store.js';

const [root, workerId, countText] = process.argv.slice(2);
const store = new Store(root);
if (workerId === 'read') {
  const { revision, storageIssues, decks } = await store.read();
  process.send({ revision, storageIssues, decks: decks.map(deck => ({ id: deck.id, ids: deck.cards.map(card => card.id) })) });
} else {
  const count = Number(countText);
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Worker count must be a positive integer');
  let succeeded = 0;
  let failure;
  const deckId = 'worker-' + workerId;
  try {
    for (; succeeded < count; succeeded++) {
      await store.update(state => {
        const deck = state.decks.find(deck => deck.id === deckId);
        deck.cards.push({ id: deckId + '-card-' + succeeded, kind: 'flashcard', prompt: 'Question ' + succeeded, answer: 'Answer' });
      }, { decks: new Set([deckId]) }, ['decks']);
    }
  } catch (error) {
    failure = { code: error.code, message: error.message };
  }
  process.send({ workerId: Number(workerId), succeeded, failed: failure ? 1 : 0, failure });
}
process.disconnect();
