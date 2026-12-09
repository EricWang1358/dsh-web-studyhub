import { Store } from '../../lib/store.js';
import { STORE_LOCK } from '../../lib/store-lock.js';

const [root, workerId, countText] = process.argv.slice(2);
if (workerId === 'read') {
  const { revision, storageIssues, decks } = await new Store(root).read();
  process.send({ revision, storageIssues, decks: decks.map(deck => ({ id: deck.id, ids: deck.cards.map(card => card.id) })) });
} else {
  const count = Number(countText);
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Worker count must be a positive integer');
  // A batch writer can reacquire the lock throughout the other writer's normal wait window.
  // Allow about 100 seconds for acquisition in this fixture, within the parent's 240-second worker deadline.
  const store = new Store(root, { lockRetry: { ...STORE_LOCK.retry, retries: 55 } });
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
