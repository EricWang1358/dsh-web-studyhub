import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { createMaterialsOperations } from '../lib/contexts/materials/operations.js';

function makeMaterialsHarness(cards) {
  const quote = 'The Originator creates and restores its own snapshots.';
  const text = `The Caretaker manages history. ${quote}`;
  const start = text.indexOf(quote);
  const selection = { documentId: 'doc-1', revision: 1, sourceId: 'src-1', start, end: start + quote.length, quote };
  const state = {
    sources: [{ id: 'src-1', title: 'Memento Notes', text }],
    documents: [{ id: 'doc-1', title: 'Memento Notes', format: 'txt', currentRevision: 1, versions: [{ revision: 1, sourceIds: ['src-1'] }] }],
  };
  const wrapped = cards.map((card) => ({
    deckId: 'deck-1',
    deckTitle: 'Patterns',
    card: { ...card, citations: [{ sourceId: 'src-1', quote, selection }] },
  }));
  const ops = createMaterialsOperations({
    root: tmpdir(),
    read: async () => state,
    update: async (fn) => fn(state),
    bankCards: async () => ({ cards: wrapped }),
  });
  return { list: (args = {}, req = {}) => ops.handlers['materials.links.list']({ documentId: 'doc-1', ...args }, req) };
}

test('materials.links.list exposes masked cloze.text and formatted cloze.answers (with deduplicated accept and locale separators)', async () => {
  const { list } = makeMaterialsHarness([
    {
      id: 'clz-pure',
      kind: 'cloze',
      cloze: {
        text: 'The {{b1}} creates and {{b2}} its own snapshots.',
        answers: [
          { id: 'b1', value: 'Originator', accept: ['originator', 'Creator', 'creator'] },
          { id: 'b2', value: 'restores', accept: ['recovers'] },
        ],
      },
      explanation: 'Originator owns internal state.',
    },
  ]);

  const zh = await list();
  assert.equal(zh.links[0].prompt, 'The ＿＿ creates and ＿＿ its own snapshots.');
  assert.equal(zh.links[0].answer, 'Originator (Creator)；restores (recovers)');

  const en = await list({ language: 'en' });
  assert.equal(en.links[0].answer, 'Originator (Creator); restores (recovers)');
});

test('materials.links.list derives live answer from correct options for quiz, multi, and truefalse rather than stale card.answer', async () => {
  const { list } = makeMaterialsHarness([
    {
      id: 'q1',
      kind: 'quiz',
      prompt: 'Who restores snapshots?',
      answer: 'STALE_QUIZ',
      options: [
        { id: 'a', text: 'Caretaker', correct: false },
        { id: 'b', text: 'Originator', correct: true },
      ],
    },
    {
      id: 'm1',
      kind: 'multi',
      prompt: 'Which roles touch snapshots?',
      answer: 'STALE_MULTI',
      options: [
        { id: 'a', text: 'Caretaker', correct: true },
        { id: 'b', text: 'Logger', correct: false },
        { id: 'c', text: 'Originator', correct: true },
      ],
    },
    {
      id: 'tf1',
      kind: 'truefalse',
      prompt: 'Caretaker inspects snapshots.',
      answer: 'STALE_TF',
      options: [
        { id: 'true', text: 'True', correct: false },
        { id: 'false', text: 'False', correct: true },
      ],
    },
  ]);

  const zh = await list();
  const byIdZh = new Map(zh.links.map((l) => [l.cardId, l]));
  assert.equal(byIdZh.get('q1').answer, 'Originator');
  assert.equal(byIdZh.get('m1').answer, 'Caretaker；Originator');
  assert.equal(byIdZh.get('tf1').answer, 'False');

  const en = await list({}, { language: 'en' });
  assert.equal(en.links.find((l) => l.cardId === 'm1').answer, 'Caretaker; Originator');
});

test('edge cases: empty cloze/options fall back to prompt/answer/explanation and non-cloze/non-choice cards ignore stray fields', async () => {
  const { list } = makeMaterialsHarness([
    {
      id: 'clz-ws',
      kind: 'cloze',
      prompt: 'Fallback cloze stem',
      answer: 'Fallback cloze answer',
      cloze: { text: '   ', answers: [{ id: 'b1', value: '   ' }] },
    },
    {
      id: 'clz-exp',
      kind: 'cloze',
      prompt: 'Exp fallback stem',
      explanation: 'Fallback explanation answer',
      cloze: { text: '', answers: [] },
    },
    {
      id: 'q-none',
      kind: 'quiz',
      prompt: 'Quiz stem',
      answer: 'Fallback quiz answer',
      options: [
        { id: 'a', text: 'A', correct: false },
        { id: 'b', text: 'B', correct: false },
      ],
    },
    {
      id: 'fc-stray',
      kind: 'flashcard',
      prompt: 'Real flashcard prompt',
      answer: 'Real flashcard answer',
      cloze: { text: 'STRAY_CLOZE {{b1}}', answers: [{ id: 'b1', value: 'STRAY_CLOZE_ANS' }] },
      options: [{ id: 'a', text: 'STRAY_OPT', correct: true }],
    },
  ]);

  const res = await list();
  const byId = new Map(res.links.map((l) => [l.cardId, l]));
  assert.equal(byId.get('clz-ws').prompt, 'Fallback cloze stem');
  assert.equal(byId.get('clz-ws').answer, 'Fallback cloze answer');
  assert.equal(byId.get('clz-exp').answer, 'Fallback explanation answer');
  assert.equal(byId.get('q-none').answer, 'Fallback quiz answer');
  assert.equal(byId.get('fc-stray').prompt, 'Real flashcard prompt');
  assert.equal(byId.get('fc-stray').answer, 'Real flashcard answer');
});

test('E2E StudyService: card.update({ patch: { cloze } }) and card.update({ patch: { options } }) flow live fields into materials.links.list', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-materials-links-sync-'));
  const service = new StudyService(root, { language: 'en' });
  t.after(async () => {
    service.dispose?.();
    await rm(root, { recursive: true, force: true });
  });

  const quote = 'The Originator creates and restores its own snapshots.';
  const text = `The Caretaker manages snapshot history. ${quote}`;
  const filePath = join(root, 'memento.txt');
  await writeFile(filePath, text, 'utf8');
  const imported = await service.call('materials.document.import', {
    title: 'Memento Notes',
    path: filePath,
  });
  const docId = imported.document.id;
  const sourceId = imported.document.versions[0].sourceIds[0];
  const start = text.indexOf(quote);
  const selection = { documentId: docId, revision: 1, sourceId, start, end: start + quote.length, quote };

  await service.call('draft.save', {
    deck: {
      id: 'deck-mat',
      title: 'Memento Links Deck',
      cards: [
        {
          id: 'mat-cloze',
          kind: 'cloze',
          topic: 'Memento',
          objective: 'Identify snapshot creator',
          prompt: 'STALE_CLOZE_PROMPT: {{b1}} manages history.',
          answer: 'STALE_CLOZE_ANSWER',
          cloze: {
            text: 'STALE_CLOZE_PROMPT: {{b1}} manages history.',
            answers: [{ id: 'b1', value: 'Caretaker' }],
          },
          hint: 'State owner',
          explanation: 'The Originator creates and restores its own snapshots.',
          misconception: 'Confusing Caretaker with Originator.',
          citations: [{ sourceId, quote, selection }],
        },
        {
          id: 'mat-quiz',
          kind: 'quiz',
          topic: 'Memento',
          objective: 'Identify who restores snapshots',
          prompt: 'Who creates and restores its own snapshots?',
          answer: 'STALE_QUIZ_ANSWER',
          hint: 'State owner',
          explanation: 'The Originator creates and restores its own snapshots.',
          misconception: 'Confusing Caretaker with Originator.',
          citations: [{ sourceId, quote, selection }],
          options: [
            { id: 'a', text: 'Caretaker', correct: true, explanation: 'Manages history.' },
            { id: 'b', text: 'Memento', correct: false, explanation: 'Opaque snapshot.' },
            { id: 'c', text: 'Originator', correct: false, explanation: 'Creates and restores snapshots.' },
          ],
        },
      ],
    },
  });
  await service.call('draft.publish', { id: 'deck-mat' });

  await service.call('card.update', {
    deckId: 'deck-mat',
    cardId: 'mat-cloze',
    patch: {
      cloze: {
        text: 'LIVE_CLOZE: The {{b1}} creates and {{b2}} its own snapshots.',
        answers: [
          { id: 'b1', value: 'Originator', accept: ['Creator'] },
          { id: 'b2', value: 'restores', accept: ['recovers'] },
        ],
      },
    },
  });
  await service.call('card.update', {
    deckId: 'deck-mat',
    cardId: 'mat-quiz',
    patch: {
      options: [
        { id: 'a', text: 'Caretaker', correct: false, explanation: 'Manages history.' },
        { id: 'b', text: 'Memento', correct: false, explanation: 'Opaque snapshot.' },
        { id: 'c', text: 'Originator', correct: true, explanation: 'Creates and restores snapshots.' },
      ],
    },
  });

  const listed = await service.call('materials.links.list', { documentId: docId });
  const clozeLink = listed.links.find((l) => l.cardId === 'mat-cloze');
  const quizLink = listed.links.find((l) => l.cardId === 'mat-quiz');

  assert.equal(clozeLink.prompt, 'LIVE_CLOZE: The ＿＿ creates and ＿＿ its own snapshots.');
  assert.match(clozeLink.answer, /^Originator \(Creator\)(?:；|; )restores \(recovers\)$/);
  assert.ok(!clozeLink.prompt.includes('STALE_CLOZE_PROMPT'));
  assert.ok(!clozeLink.answer.includes('STALE_CLOZE_ANSWER'));
  assert.equal(quizLink.answer, 'Originator');
  assert.ok(!quizLink.answer.includes('STALE_QUIZ_ANSWER'));
});
