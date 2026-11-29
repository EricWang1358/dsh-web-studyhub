import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { commitRubricGrade } from '../lib/rubric-grading.js';
import { shortcutAction } from '../ui/review/session-logic.js';

/* Issue #1449 item 6. 撤销 returns the question to the state it had before the answer: an open question that was graded by the assistant goes back
   without the answer showing and with its typed text; a hands-on task that was only reported done goes back without its reference solution shown (and
   so keeps its right to an independent acceptance); a question answered after flipping it stays flipped so the grade can be chosen again. */

const task = {
  id: 'task1', kind: 'task', topic: 'T', prompt: 'Build it', answer: 'reference solution', marks: 2,
  rubric: '1. Works (2 marks)', rubricCriteria: [{ id: 'c1', label: 'Works', marks: 2, descriptor: 'It works.' }],
};
const open = { id: 'open1', kind: 'open', topic: 'T', prompt: 'Explain it', answer: 'model answer' };
const flash = { id: 'flash1', kind: 'flashcard', topic: 'T', prompt: 'Front?', answer: 'Back' };
const rubricAnswer = (cardId, total = 2, max = 2) => ({ questions: [{ cardId, total, max, ratio: total / max, band: 'full', unanswered: false, criteria: [], unanchored: [], assumptions: [] }] });

async function library(t, cards) {
  const root = await mkdtemp(join(tmpdir(), 'study-undo-state-'));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose?.();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await service.store.update((s) => { s.decks.push({ id: 'd', title: 'Deck', course: 'C', cards: cards.map((card) => structuredClone(card)) }); });
  const run = await service.call('review.start', { deckId: 'd', mode: 'new', ordered: true });
  return { service, run };
}
const entryOf = async (service, run, cardId) => (await service.store.read()).runs.find((r) => r.id === run.id).entries.find((e) => e.card.id === cardId);
const gradeByAssistant = (service, run, cardId, answer) => service.store.update((s) => commitRubricGrade(s, { ref: { deckId: 'd', cardId }, runId: run.id, answer, grading: rubricAnswer(cardId) }));

test('undoing an open question the assistant graded gives back the unrevealed question with the text that was typed', async (t) => {
  const { service, run } = await library(t, [open]);
  await service.call('review.draft.save', { runId: run.id, cardId: 'open1', draft: { text: 'my typed answer' } });
  await gradeByAssistant(service, run, 'open1', 'my typed answer');
  assert.equal((await service.call('review.get', { runId: run.id })).undoable?.cardId, 'open1');
  const back = await service.call('review.undo', { runId: run.id });
  assert.equal(back.card.id, 'open1');
  assert.equal(back.revealed, false, 'the question is not flipped: its input and the AI grading button come back');
  assert.equal(back.feedback, null);
  assert.equal(back.draft?.text, 'my typed answer');
  assert.equal(back.solution, undefined, 'the answer is not shown');
});

test('undoing a self-graded question keeps the answer showing so the grade can be chosen again', async (t) => {
  for (const card of [open, flash]) {
    const { service, run } = await library(t, [card]);
    await service.call('review.reveal', { runId: run.id, cardId: card.id });
    await service.call('review.answer', { runId: run.id, cardId: card.id, grade: 4 });
    const back = await service.call('review.undo', { runId: run.id });
    assert.equal(back.card.id, card.id);
    assert.equal(back.revealed, true, `${card.kind}: the back stays up for choosing 0–5 again`);
    assert.equal((await service.call('review.answer', { runId: run.id, cardId: card.id, grade: 2 })).feedback.grade, 2);
  }
});

test('undoing a hands-on task that was only reported done does not show the reference solution or take away its independent acceptance', async (t) => {
  const { service, run } = await library(t, [task]);
  const reported = await service.call('review.answer', { runId: run.id, cardId: 'task1', selfReport: true });
  assert.equal(reported.revealed, false);
  const back = await service.call('review.undo', { runId: run.id });
  assert.equal(back.revealed, false, 'undo must not reveal the reference implementation');
  assert.equal(back.solution, undefined);
  assert.equal((await entryOf(service, run, 'task1')).revealed, false);
  // The learner now has it checked in the main chat: nothing was looked at, so the check is independent.
  await service.call('card.grade', { deckId: 'd', cardId: 'task1', runId: run.id, files: ['a.js'], checks: [{ id: 'c1', status: 'satisfied', feedback: 'ok' }] });
  const attempt = (await service.store.read()).attempts.filter((a) => a.quiz_id === 'task1' && !a.voidedAt).at(-1);
  assert.equal(attempt.assistance.revealedBeforeAnswer, false, 'no solution was shown before the check, so the record says so');
  assert.equal(attempt.assistance.used, false);
});

test('a round answered before undo remembered the question state goes back by the kind of its answer', async (t) => {
  const self = await library(t, [flash]);
  await self.service.call('review.reveal', { runId: self.run.id, cardId: 'flash1' });
  await self.service.call('review.answer', { runId: self.run.id, cardId: 'flash1', grade: 4 });
  await self.service.store.update((s) => { delete s.runs.find((r) => r.id === self.run.id).entries[0].revealedBefore; });
  assert.equal((await self.service.call('review.undo', { runId: self.run.id })).revealed, true, 'a self grade needed the back');

  const graded = await library(t, [open]);
  await gradeByAssistant(graded.service, graded.run, 'open1', 'typed');
  await graded.service.store.update((s) => { delete s.runs.find((r) => r.id === graded.run.id).entries[0].revealedBefore; });
  assert.equal((await graded.service.call('review.undo', { runId: graded.run.id })).revealed, false, 'an assistant grade did not need the back');
});

test('a 0–5 key never grades a question that has a rubric, even when it shows flipped', () => {
  const ctx = { inside: true, modalOpen: false, page: 'review', busy: false, choice: false, isCloze: false, rubricCard: true, selected: [], clozeValues: {}, showBack: true,
    run: { id: 'r', mode: 'path', index: 0, complete: false, revealed: true, feedback: null, card: { id: 'o', kind: 'open' } } };
  const press = (extra) => shortcutAction({ key: '3', code: 'Digit3', repeat: false, defaultPrevented: false, inEditable: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, onButton: false },
    { ...ctx, ...extra });
  assert.notEqual(press({})?.action?.type, 'answer');
  assert.equal(press({ rubricCard: false })?.action?.type, 'answer', 'a plain flipped card is still graded by the number keys');
});
