import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { cardSummary } from '../lib/workflow-course.js';
import { saveWorkflow, startSession } from '../lib/workflows.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

test('reading summarizes a pure cloze with accepted spellings and uses the saved fields on older incomplete cards', () => {
  const card = { kind: 'cloze', cloze: { text: 'The {{b1}} restores state.', answers: [
    { id: 'b1', value: 'Originator', accept: ['source', 'source ', 'Originator', ''] },
  ] } };
  assert.deepEqual(cardSummary(card, 'Patterns'), { kind: 'cloze', prompt: 'The ＿＿ restores state.', answer: 'Originator (source)', deck: 'Patterns' });
  assert.deepEqual(cardSummary({ ...card, prompt: 'Saved prompt', answer: 'Saved answer', cloze: { text: '  ', answers: [{ value: ' ' }] } }),
    { kind: 'cloze', prompt: 'Saved prompt', answer: 'Saved answer', deck: '' });
});

test('only choice kinds use the current correct options in reading summaries', () => {
  const card = { prompt: 'Which ones?', answer: 'Saved answer', options: [
    { text: 'Old key', correct: false }, { text: 'New key', correct: true }, { text: 'Other key', correct: true },
  ], cloze: { text: 'Stray {{b1}}', answers: [{ value: 'Stray answer' }] } };
  for (const kind of ['quiz', 'multi', 'truefalse']) {
    assert.equal(cardSummary({ ...card, kind }).answer, 'New key / Other key');
    assert.equal(cardSummary({ ...card, kind, options: [] }).answer, 'Saved answer');
  }
  assert.deepEqual(cardSummary({ ...card, kind: 'open' }), { kind: 'open', prompt: 'Which ones?', answer: 'Saved answer', deck: '' });
});

test('historical workflow reading shows the cloze and choices saved by card.update', async (t) => {
  let service = null;
  service = new StudyService(await privateRoot(t, 'workflow-current-', () => service?.dispose()));
  let session;
  await service.store.update((state) => {
    const common = { topic: 'Patterns', hint: 'think', explanation: 'Because.', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [] };
    state.decks.push({ id: 'd', title: 'Patterns', cards: [
      { ...common, id: 'c', kind: 'cloze', objective: 'Explain the process', prompt: 'Old sentence', answer: 'Old value', cloze: { text: 'Old {{b1}}.', answers: [{ id: 'b1', value: 'Old value' }] } },
      { ...common, id: 'q', kind: 'quiz', objective: 'Pick the author', prompt: 'Which one?', answer: 'Old key', options: [
        { id: 'a', text: 'Old key', correct: true }, { id: 'b', text: 'New key', correct: false }, { id: 'c', text: 'Other', correct: false },
      ] },
    ] });
    const template = saveWorkflow(state, { title: 'Patterns', steps: [{ id: 'p', kind: 'practice', title: 'Practice' }] });
    session = startSession(state, { templateId: template.id, topic: 'Patterns', scope: [{ deckId: 'd' }], requestId: 'read' });
  });
  const update = (cardId, patch) => service.call('card.update', { deckId: 'd', cardId, patch, reason: 'Correct the question' });
  await update('c', { cloze: { text: 'New {{b1}} sentence.', answers: [{ id: 'b1', value: 'New value' }] } });
  await update('q', { options: [
    { id: 'a', text: 'Old key', correct: false, explanation: 'Wrong' },
    { id: 'b', text: 'New key', correct: true, explanation: 'Right' },
    { id: 'c', text: 'Other', correct: false, explanation: 'Wrong' },
  ] });
  const { resources } = await service.call('workflow.session.get', { id: session.id });
  assert.deepEqual(resources.readings.map(({ card }) => [card.prompt, card.answer]), [['New ＿＿ sentence.', 'New value'], ['Which one?', 'New key']]);
});
