/* The study coach tells its model what a question says now (#1830): after a fill-in-the-blank is edited, or the options of a choice question, the coach
   context (briefCard, 点拨, 追问, 变式出题, the cognitive level) carries the new sentence, the current blanks with their accepted wordings, and the options
   marked right, never the `prompt` / `answer` left over from before the edit. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { briefCard, cognitiveLevel, writeFollowup, writeNudge, writeVariants } from '../lib/coach.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const card = (id, extra) => ({ id, topic: 'Memento', objective: 'say who restores', hint: 'think', explanation: 'Because.', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [], ...extra });
const pureCloze = (id, extra = {}) => card(id, { kind: 'cloze', prompt: '', answer: '', cloze: {
  text: 'The {{b1}} restores {{b2}}.', answers: [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: 'snapshots', accept: ['saved checkpoints'] }] }, ...extra });
const quiz = (id, extra = {}) => card(id, { kind: 'quiz', prompt: 'Who restores?', answer: 'STALE_OPT', options: [
  { id: 'a', text: 'Originator', correct: true, explanation: 'x' }, { id: 'b', text: 'Caretaker', correct: false, explanation: 'x' }, { id: 'c', text: 'Observer', correct: false, explanation: 'x' }], ...extra });

async function setup(t, cards) {
  const service = new StudyService(await privateRoot(t, 'coach-current-'));
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'Patterns', cards }); });
  const read = async (id) => (await service.store.read()).decks[0].cards.find((c) => c.id === id);
  return { service, read };
}
const capture = (reply) => { const sent = []; return { sent, complete: async (_system, prompt) => { sent.push(JSON.parse(prompt)); return JSON.stringify(reply); } }; };
const NUDGE = { point: 'a point', explain: 'an explanation' };

test('a cloze with no prompt: the coach context has its sentence, its blank values and the accepted wordings', async (t) => {
  const { read } = await setup(t, [pureCloze('c1')]);
  const brief = briefCard(await read('c1'));
  assert.equal(brief.prompt, 'The ＿＿ restores ＿＿.');
  assert.equal(brief.answer, 'Originator / snapshots');
  assert.deepEqual(brief.clozeAnswers, [{ id: 'b1', value: 'Originator' }, { id: 'b2', value: 'snapshots', accept: ['saved checkpoints'] }]);
  const nudge = capture(NUDGE);
  await writeNudge(nudge.complete, { card: await read('c1'), answer: { kind: 'self-assessment', grade: 2, text: 'x' }, learner: {}, language: 'en' });
  assert.equal(nudge.sent[0].referenceAnswer, 'Originator / snapshots');
  const followup = capture({ explain: 'again' });
  await writeFollowup(followup.complete, { card: await read('c1'), note: { point: 'p', explain: 'e' }, learner: {}, language: 'en' });
  assert.deepEqual(followup.sent[0].card, { topic: 'Memento', prompt: 'The ＿＿ restores ＿＿.', answer: 'Originator / snapshots', clozeAnswers: brief.clozeAnswers });
});

test('edit the cloze with card.update, then ask the coach again: the new sentence and answers reach every coach call', async (t) => {
  const { service, read } = await setup(t, [pureCloze('c1', { prompt: 'STALE_PROMPT {{b1}}', answer: 'STALE_ANS' })]);
  await service.call('card.update', { deckId: 'd', cardId: 'c1', reason: 'reword', patch: { cloze: { text: 'Updated {{b1}} text.', answers: [{ id: 'b1', value: 'NewVal', accept: ['New value'] }] } } });
  const edited = await read('c1');
  const brief = briefCard(edited);
  assert.equal(brief.prompt, 'Updated ＿＿ text.');
  assert.equal(brief.answer, 'NewVal');
  assert.deepEqual(brief.clozeAnswers, [{ id: 'b1', value: 'NewVal', accept: ['New value'] }]);
  const nudge = capture(NUDGE);
  await writeNudge(nudge.complete, { card: edited, answer: { kind: 'self-assessment', grade: 1, text: 'x' }, learner: {}, language: 'en' });
  assert.equal(nudge.sent[0].referenceAnswer, 'NewVal');
  const followup = capture({ explain: 'again' });
  await writeFollowup(followup.complete, { card: edited, note: { point: 'p', explain: 'e' }, learner: {}, language: 'en' });
  assert.equal(followup.sent[0].card.prompt, 'Updated ＿＿ text.');
  assert.equal(followup.sent[0].card.answer, 'NewVal');
  const variants = capture({ cards: [] });
  await writeVariants(variants.complete, { targets: [{ card: edited, kind: 'cloze', reason: 'wrong', deck: { id: 'd' } }], sources: [], learner: {}, language: 'en' });
  assert.equal(variants.sent[0].targets[0].card.prompt, 'Updated ＿＿ text.');
  assert.equal(variants.sent[0].targets[0].card.answer, 'NewVal');
});

test('edit the options of a choice question: the answer the coach sends is the option marked right now', async (t) => {
  const { service, read } = await setup(t, [quiz('q1')]);
  await service.call('card.update', { deckId: 'd', cardId: 'q1', reason: 'fix key', patch: { options: [
    { id: 'a', text: 'Originator', correct: false, explanation: 'no' }, { id: 'b', text: 'Caretaker holds it', correct: true, explanation: 'yes' }, { id: 'c', text: 'Observer', correct: false, explanation: 'no' }] } });
  const edited = await read('q1');
  assert.equal(briefCard(edited).answer, 'Caretaker holds it');
  const nudge = capture(NUDGE);
  await writeNudge(nudge.complete, { card: edited, answer: { kind: 'self-assessment', grade: 1, text: 'x' }, learner: {}, language: 'en' });
  assert.equal(nudge.sent[0].referenceAnswer, 'Caretaker holds it');
  const followup = capture({ explain: 'again' });
  await writeFollowup(followup.complete, { card: edited, note: { point: 'p', explain: 'e' }, learner: {}, language: 'en' });
  assert.equal(followup.sent[0].card.answer, 'Caretaker holds it');
  const variants = capture({ cards: [] });
  await writeVariants(variants.complete, { targets: [{ card: edited, kind: 'quiz', reason: 'wrong', deck: { id: 'd' } }], sources: [], learner: {}, language: 'en' });
  assert.equal(variants.sent[0].targets[0].card.answer, 'Caretaker holds it');
});

test('a question that is not a choice question or a cloze keeps its own answer and sends no stray options or blanks', async (t) => {
  const { read } = await setup(t, [card('o1', { kind: 'open', prompt: 'Explain mementos.', answer: 'Snapshots of state.',
    options: [{ id: 'a', text: 'STRAY', correct: true }], cloze: { text: 'STRAY {{x}}', answers: [{ id: 'x', value: 'STRAY' }] } })]);
  const brief = briefCard(await read('o1'));
  assert.equal(brief.answer, 'Snapshots of state.');
  assert.equal(brief.prompt, 'Explain mementos.');
  assert.equal(brief.options, undefined);
  assert.equal(brief.clozeAnswers, undefined);
});

test('the cognitive level reads the sentence a cloze shows now', async (t) => {
  const { read } = await setup(t, [pureCloze('c1', { cloze: { text: '在某公司的系统里，如果{{b1}}出现故障，团队应该怎么排查？', answers: [{ id: 'b1', value: '主库' }] } })]);
  assert.equal(cognitiveLevel(await read('c1')), 'apply');
});

test('a cloze that has no blank values falls back to card.answer', async (t) => {
  const { read } = await setup(t, [pureCloze('c1', { answer: 'Fallback answer', cloze: { text: 'A {{b1}}.', answers: [{ id: 'b1', value: '  ' }] } })]);
  const brief = briefCard(await read('c1'));
  assert.equal(brief.answer, 'Fallback answer');
  assert.equal(brief.clozeAnswers, undefined);
});
