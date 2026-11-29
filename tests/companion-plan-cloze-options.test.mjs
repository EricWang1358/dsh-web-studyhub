import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateCalls, planCompanionBuild } from '../lib/contexts/generation/companion/plan.js';
import { StudyService } from '../lib/service.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const rescue = (state, args) => planCompanionBuild(state, { mode: 'rescue', course: 'Networks', language: 'en', ...args });
const deck = (id, course, cards) => ({ id, title: id, course, cards });
const cloze = (id, extra = {}) => ({ id, kind: 'cloze', cloze: {
  text: 'A mutex prevents {{b1}}.', answers: [{ id: 'b1', value: 'contention' }],
}, ...extra });

test('rescue without a deck stays inside the named course and classifies the current stem', () => {
  const state = { courses: [{ id: 'networks', name: 'Networks', aliases: ['Networking'] }],
    decks: [deck('other', 'Databases', [cloze('same', { prompt: 'old database prompt' })]),
      { id: 'target', courseId: 'networks', cards: [cloze('same')] }] };
  const plan = rescue(state, { cardIds: ['same'] });
  assert.deepEqual(plan.rescueContext.cards.map(({ deckId }) => deckId), ['target']);
  assert.equal(plan.displayTopic, 'A mutex prevents ＿＿.');
  assert.equal(plan.archetype, 'empirical');
  assert.equal(plan.rescueContext.suggestSpotSlide, true);
  assert.deepEqual(rescue(state, { course: 'Networking', cardIds: ['same'] }).rescueContext.cards.map(({ deckId }) => deckId), ['target']);
});

test('rescue matches confusables from the current cloze and its accepted answers', () => {
  const state = { decks: [deck('d', 'Networks', [cloze('c', { cloze: {
    text: 'A {{b1}} control packet.', answers: [{ id: 'b1', value: 'ACK', accept: ['acknowledgement'] }],
  } })])], sources: [{ id: 'notes', courses: ['Networks'], provenance: 'course-outline-notes',
    text: '# Notes', courseNotes: { version: 1, leaves: [{ id: 'H1', title: 'TCP controls', cards: [
      { item: 'ack', name: 'acknowledgement', relations: [{ kind: 'parallel', item: 'syn' }] },
      { item: 'syn', name: 'synchronisation' },
    ] }], confusables: [{ items: ['ack', 'syn'], rows: [{ aspect: 'difference', cells: ['confirms', 'starts'] }] }] } }] };
  const plan = rescue(state, { deckId: 'd', cardIds: ['c'] });
  assert.equal(plan.archetype, 'dialectic');
  assert.deepEqual(plan.rescueContext.confusables?.[0]?.names, ['acknowledgement', 'synchronisation']);
});

test('rescue estimate uses the cloze and choice key saved by card.update', async (t) => {
  let service = null;
  service = new StudyService(await privateRoot(t, 'rescue-current-', () => service?.dispose()), { language: 'en' });
  const common = { topic: 'Networking', hint: 'think', explanation: 'Because.', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [] };
  await service.store.update((state) => state.decks.push(deck('d', 'Networks', [
    cloze('c', { prompt: 'STALE PROMPT', answer: 'STALE CLOZE' }),
    { id: 'q', kind: 'quiz', prompt: 'Which one?', answer: 'STALE QUIZ', options: [
      { id: 'a', text: 'Old right', correct: true }, { id: 'b', text: 'Wrong', correct: false }, { id: 'c', text: 'Other', correct: false },
    ] },
    { id: 'o', kind: 'open', prompt: 'Explain.', answer: 'A saved answer', options: [{ text: 'STRAY', correct: true }] },
  ].map((card) => ({ ...common, ...card, objective: `Explain ${card.id}` })))));
  const update = (cardId, patch) => service.call('card.update', { deckId: 'd', cardId, patch, reason: 'Correct the question' });
  await update('c', { cloze: { text: 'Current {{b1}} sentence.', answers: [{ id: 'b1', value: 'Current value', accept: ['Alternative'] }] } });
  await update('q', { options: [
    { id: 'a', text: 'Old right', correct: false, explanation: 'Wrong' },
    { id: 'b', text: 'New right', correct: true, explanation: 'Right' },
    { id: 'c', text: 'Other', correct: false, explanation: 'Wrong' },
  ] });
  const args = { mode: 'rescue', course: 'Networks', deckId: 'd', cardIds: ['c', 'q', 'o'] };
  const plan = rescue(await service.store.read(), args);
  const [clozeCard, choiceCard, openCard] = JSON.parse(estimateCalls(plan)[0].prompt).rescueContext.cards;
  assert.equal(clozeCard.prompt, 'Current ＿＿ sentence.');
  assert.equal(clozeCard.correctAnswer, 'Current value');
  assert.deepEqual(clozeCard.clozeAnswers, [{ id: 'b1', value: 'Current value', accept: ['Alternative'] }]);
  assert.equal(choiceCard.correctAnswer, 'New right');
  assert.equal(choiceCard.options.find(({ correct }) => correct).text, 'New right');
  assert.equal(openCard.correctAnswer, 'A saved answer');
  assert.equal(openCard.options, undefined);
  const result = await service.call('generation.companion.build', { ...args, estimate: true });
  assert.equal(result.status, 'estimate');
  assert.deepEqual(result.estimate.calls, { low: 1, high: 2 });
});

test('rescue reads the wrong answer of the matching deck in a mixed or legacy round', () => {
  const target = cloze('same'), other = cloze('same');
  const entry = (card, answer, fields = {}) => ({ card, feedback: { answers: { b1: answer } }, ...fields });
  const state = {
    decks: [deck('d', 'Networks', [target]), deck('other', 'Networks', [other])],
    attempts: [{ deckId: 'd', quiz_id: 'same', runId: 'run', grade: 1 }],
    runs: [{ id: 'run', deckId: 'd', entries: [entry(target, 'the chosen wrong answer', { deckId: 'd' }),
      entry(target, 'retry answer', { deckId: 'd', retry: true }), entry(other, 'from the other deck', { deckId: 'other' })] }],
  };
  const wrong = () => rescue(state, { deckId: 'd', cardIds: ['same'] }).rescueContext.cards[0].chosenWrongAnswer;
  assert.equal(wrong(), 'the chosen wrong answer');
  state.runs[0].entries = [entry(target, 'legacy wrong answer')];
  assert.equal(wrong(), 'legacy wrong answer');
});
