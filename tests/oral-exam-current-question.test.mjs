/* 口头模拟 (#1858): the question view, the report and what the interviewer and the grader are sent come from the question as it is now. A cloze by its
   sentence and blank values, a choice question by the options marked right, never by the `prompt` / `answer` left from before an edit (a cloze with no
   prompt used to show nothing and be graded against an empty reference). The list of answers uses the interface language's semicolon. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const card = (id, extra) => ({ id, topic: 'Network', objective: 'say it', hint: 'think', explanation: 'Because.', misconception: 'Thinks otherwise.', importedFromJson: true, citations: [], ...extra });
const pureCloze = (id, extra = {}) => card(id, { kind: 'cloze', prompt: '', answer: '', cloze: {
  text: 'TCP uses {{b1}} and {{b2}}.', answers: [{ id: 'b1', value: 'SYN' }, { id: 'b2', value: 'ACK', accept: ['acknowledgement', 'ACK', ' acknowledgement '] }] }, ...extra });
const quiz = (id, extra = {}) => card(id, { kind: 'quiz', prompt: 'Who restores?', answer: 'STALE_OPT', options: [
  { id: 'a', text: 'Originator', correct: true, explanation: 'x' }, { id: 'b', text: 'Caretaker', correct: false, explanation: 'x' }, { id: 'c', text: 'Observer', correct: false, explanation: 'x' }], ...extra });

async function setup(t, cards, options = {}) {
  let service = null;
  service = new StudyService(await privateRoot(t, 'oral-current-', () => service?.dispose()), options);
  await service.store.update((state) => { state.decks.push({ id: 'd', title: 'Net', cards }); });
  return service;
}
const start = (service, cardId) => service.call('oral.start', { scope: [{ deckId: 'd', cardId }], count: 1 });
const recorder = (reply) => { const calls = []; return { calls, fn: async (system, prompt) => { calls.push(JSON.parse(prompt)); return typeof reply === 'function' ? reply(JSON.parse(prompt)) : reply; } }; };

test('a cloze with no prompt: the question view shows its sentence with blanks and never the answer', async (t) => {
  const service = await setup(t, [pureCloze('c1')], { language: 'en' });
  const view = await start(service, 'c1');
  assert.equal(view.entry.prompt, 'TCP uses ＿＿ and ＿＿.');
  assert.deepEqual(view.entry.options, []);
  assert.equal(JSON.stringify(view).includes('SYN'), false, 'the view does not carry the answer');
});

test('edit the cloze with card.update, then start the mock: the view, the interviewer, the grader and the report use the new sentence and answers', async (t) => {
  const light = recorder('Why that?');
  const grader = recorder(JSON.stringify({ results: [{ cardId: 'c1', band: 'strong', reason: 'ok' }] }));
  const service = await setup(t, [pureCloze('c1', { prompt: 'STALE_PROMPT', answer: 'STALE_ANS' })], { language: 'en', light: light.fn, complete: grader.fn });
  await service.call('card.update', { deckId: 'd', cardId: 'c1', reason: 'reword', patch: { cloze: { text: 'Updated {{b1}} text.', answers: [{ id: 'b1', value: 'NewVal' }] } } });
  const view = await start(service, 'c1');
  assert.equal(view.entry.prompt, 'Updated ＿＿ text.');
  await service.call('oral.answer', { runId: view.id, cardId: 'c1', answer: 'I think NewVal' });
  await service.call('oral.followup', { runId: view.id, cardId: 'c1' });
  assert.equal(light.calls[0].question, 'Updated ＿＿ text.', 'the interviewer is asked about the new sentence');
  const report = await service.call('oral.submit', { runId: view.id });
  assert.equal(grader.calls[0].questions[0].prompt, 'Updated ＿＿ text.');
  assert.equal(grader.calls[0].questions[0].referenceAnswer, 'NewVal');
  assert.equal(report.entries[0].prompt, 'Updated ＿＿ text.');
  assert.equal(report.entries[0].expected, 'NewVal');
});

test('the reference answer of a cloze lists its blanks with the interface language semicolon', async (t) => {
  const grader = recorder(JSON.stringify({ results: [{ cardId: 'c1', band: 'strong', reason: 'ok' }] }));
  const en = await setup(t, [pureCloze('c1')], { language: 'en', complete: grader.fn });
  const enRun = await start(en, 'c1');
  await en.call('oral.answer', { runId: enRun.id, cardId: 'c1', answer: 'Synchronize and acknowledge.' });
  const enReport = await en.call('oral.submit', { runId: enRun.id });
  const zh = await setup(t, [pureCloze('c1')], { complete: grader.fn });
  const zhRun = await start(zh, 'c1');
  const zhReport = await zh.call('oral.submit', { runId: zhRun.id });
  assert.equal(grader.calls[0].questions[0].referenceAnswer, 'SYN; ACK (acknowledgement)');
  assert.equal(enReport.entries[0].expected, 'SYN; ACK (acknowledgement)');
  assert.equal((await en.call('oral.report', { runId: enRun.id })).entries[0].expected, enReport.entries[0].expected);
  assert.equal(zhReport.entries[0].expected, 'SYN；ACK (acknowledgement)');
});

test('edit the options of a choice question: the report expects the option marked right now, and the view lists the options', async (t) => {
  const service = await setup(t, [quiz('q1')], { language: 'en' });
  await service.call('card.update', { deckId: 'd', cardId: 'q1', reason: 'fix key', patch: { options: [
    { id: 'a', text: 'Originator', correct: false, explanation: 'no' }, { id: 'b', text: 'Caretaker holds it', correct: true, explanation: 'yes' }, { id: 'c', text: 'Observer', correct: false, explanation: 'no' }] } });
  const view = await start(service, 'q1');
  assert.equal(view.entry.options.length, 3);
  const report = await service.call('oral.submit', { runId: view.id });
  assert.equal(report.entries[0].expected, 'Caretaker holds it');
});

test('a question that is not a choice question shows no stray options and keeps its own answer', async (t) => {
  const service = await setup(t, [card('o1', { kind: 'open', prompt: 'Explain TCP.', answer: 'A reliable transport.', options: [{ id: 'a', text: 'STRAY', correct: true }] })], { language: 'en' });
  const view = await start(service, 'o1');
  assert.deepEqual(view.entry.options, []);
  assert.equal((await service.call('oral.submit', { runId: view.id })).entries[0].expected, 'A reliable transport.');
});

test('a legacy cloze with blank live fields uses the saved prompt and answer', async (t) => {
  const service = await setup(t, [pureCloze('c1', { prompt: 'Legacy question', answer: 'Legacy answer', cloze: {
    text: ' ', answers: [{ id: 'b1', value: ' ' }],
  } })]);
  const view = await start(service, 'c1');
  assert.equal(view.entry.prompt, 'Legacy question');
  assert.equal((await service.call('oral.submit', { runId: view.id })).entries[0].expected, 'Legacy answer');
});

test('oral start and the snapshot count only active cards answerable without a case scenario or a task check', async (t) => {
  const kinds = ['quiz', 'multi', 'truefalse', 'flashcard', 'open', 'cloze'];
  const question = (id, kind) => card(id, { kind, prompt: `Question ${id}`, answer: `Answer ${id}` });
  const caseDeck = { id: 'case', title: 'Case', course: 'Case course', format: 'case-study', case: { sourceId: 'case-source' }, cards: [question('case-q', 'open')] };
  const service = await setup(t, [...kinds.map(kind => question(kind, kind)), question('task-in-mix', 'task'),
    { ...question('suspended', 'open'), suspended: true }]);
  await service.store.update(state => {
    state.decks.push(caseDeck,
      { id: 'tasks', title: 'Tasks', course: 'Task course', cards: [question('task-only', 'task')] },
      { id: 'archived', title: 'Archived', archived: true, cards: [question('archived-q', 'open')] },
      { id: 'system', title: 'System', systemKind: 'coach', cards: [question('system-q', 'open')] });
  });

  const snapshot = await service.call('snapshot');
  assert.deepEqual(Object.fromEntries(snapshot.decks.map(deck => [deck.id, deck.oralCount])), { d: 6, case: 0, tasks: 0, archived: 0, system: 0 });
  const run = await service.call('oral.start', { course: '*', count: 10 });
  assert.equal(run.total, kinds.length);
  assert.deepEqual((await service.call('export')).oralRuns[0].entries.map(entry => entry.card.kind), kinds);

  for (const course of ['Case course', 'Task course']) {
    await assert.rejects(service.call('oral.start', { course }), /没有可用于口头模拟的题目/);
  }
  await assert.rejects(start(service, 'task-in-mix'), /没有可用于口头模拟的题目/);
});

test('submitting a run that predates the task exclusion cannot update task mastery', async (t) => {
  const grader = recorder(JSON.stringify({ results: [{ cardId: 'legacy-task', band: 'strong', grade: 5, reason: 'ok' }] }));
  const service = await setup(t, [card('legacy-task', { kind: 'open', prompt: 'Demonstrate a task', answer: 'An implementation' })], { complete: grader.fn });
  const run = await start(service, 'legacy-task');
  await service.store.update(state => {
    state.decks[0].cards[0].kind = 'task';
    state.oralRuns[0].entries[0].card.kind = 'task';
  });
  await service.call('oral.answer', { runId: run.id, cardId: 'legacy-task', answer: 'I can explain an implementation' });
  const report = await service.call('oral.submit', { runId: run.id });
  assert.equal(report.answered, 1);
  const state = await service.call('export');
  assert.equal(state.attempts.length, 0);
  assert.equal(state.decks[0].cards[0].review, undefined);
});
