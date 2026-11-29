import assert from 'node:assert/strict';
import test from 'node:test';
import { loadInteractiveUi } from './helpers/react-harness.mjs';

const { exports: { boardPracticeAction } } = await loadInteractiveUi("export { boardPracticeAction } from './ui/app/board-practice.js'");
const deck = { id: 'shared', title: 'Calculus', available: 12 };
const source = { id: 'shared', title: 'Calculus notes', courses: ['Math'] };
const data = {
  root: '/library/Math', decks: [deck], sources: [source],
  materialMastery: { notes: { pages: { shared: { total: 3, inactive: 1 } } } },
};
const card = { id: 'todo', origin: { workspace: '/workspace' }, studyRef: { root: data.root, kind: 'deck', id: deck.id } };
const app = { data, dailyPlan: { state: { tasks: [] } } };
const check = (application, target) => boardPracticeAction(application, target, { selfCheck: true });

test('board practice requires the live library and a playable, confirmed target', () => {
  for (const target of [
    { ...card, studyRef: undefined },
    { ...card, studyRef: { ...card.studyRef, root: '/library/math' } },
    { ...card, studyRef: { ...card.studyRef, id: 'removed' } },
    { ...card, studyRef: { ...card.studyRef, kind: 'note' } },
  ]) assert.equal(check(app, target), null);
  assert.equal(check({ ...app, data: null }, card), null);
  for (const hidden of [{ archived: true }, { inactive: true }, { available: 0 }]) {
    assert.equal(check({ ...app, data: { ...data, decks: [{ ...deck, ...hidden }] } }, card), null);
  }
  const windowsCard = { ...card, studyRef: { ...card.studyRef, root: 'D:\\Math\\' } };
  assert.ok(check({ ...app, data: { ...data, root: 'd:/math' } }, windowsCard));
  assert.match(check(app, card).label, /5/);
  const sourceCard = { ...card, studyRef: { ...card.studyRef, kind: 'source' } };
  assert.match(check(app, sourceCard).label, /2/);
  const parked = { ...data, focus: { courses: [{ name: 'Math', active: false }] } };
  assert.equal(check({ ...app, data: parked }, sourceCard), null);
  assert.equal(check({ ...app, data: { ...data, materialMastery: {} } }, sourceCard), null);
});

test('a planned action is eligible only through its own actionable practice task', () => {
  const planned = { ...card, learningTask: { kind: 'practice' } };
  const task = { id: card.id, kind: 'practice', available: true, status: 'doing' };
  for (const unavailable of [{ ...task, id: 'other' }, { ...task, status: 'done' }, { ...task, available: false }, { ...task, kind: 'reading' }]) {
    assert.equal(check({ ...app, dailyPlan: { state: { tasks: [unavailable] } } }, planned), null);
  }
  let started;
  const dailyPlan = { state: { tasks: [task] }, start: (id) => { started = id; } };
  const action = check({ ...app, dailyPlan }, planned);
  assert.doesNotMatch(action.label, /5/);
  assert.equal(started, undefined);
  action.onClick();
  assert.equal(started, card.id);
});
