// A new process has no in-memory library data from the authoring session.
import assert from 'node:assert/strict';
import { StudyService } from '../../lib/service.js';

const [root, deckId, cardId] = process.argv.slice(2);
assert.ok(root && deckId && cardId, 'Expected the disposable example library and its deck and card IDs');
const service = new StudyService(root, { language: 'en', coach: false });
try {
  const { deck } = await service.call('bank.get', { deckId });
  const card = deck.cards.find(item => item.id === cardId);
  assert.ok(card?.review, 'the reviewed card must survive a fresh process');
  console.log(JSON.stringify({ id: card.id, review: card.review }));
} finally {
  await service.dispose();
}
