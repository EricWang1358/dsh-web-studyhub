import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_CATEGORIES, SETTINGS_GROUPS, categoriesFor, categoryForAnchor, initialCategory, settingsGroupState } from '../ui/settings-groups.js';

/* Settings is a list of categories on the left and ONE category on the right, instead of one long page of folded groups and sections of different shapes.
   The pure part: which categories exist for this library, where a deep link or the tour points, what starts selected and which ones need attention. */

const full = { audio: true, generation: true, system: true };

test('settings categories under the three group headings, each with a plain title', () => {
  assert.deepEqual(SETTINGS_GROUPS.map(group => group.id), ['common', 'once', 'advanced']);
  assert.deepEqual(SETTINGS_CATEGORIES.map(category => category.id),
    ['appearance', 'model', 'practice', 'generation', 'courses', 'materials', 'profile', 'data', 'advanced']);
  for (const category of SETTINGS_CATEGORIES) {
    assert.ok(SETTINGS_GROUPS.some(group => group.id === category.group), `${category.id} sits in a group`);
    assert.ok(category.title && /[㐀-鿿]/.test(category.title), `${category.id} has a Chinese title`);
  }
  assert.equal(new Set(SETTINGS_CATEGORIES.map(category => category.id)).size, SETTINGS_CATEGORIES.length);
});

test('a category stays available as long as one of its panels is supported', () => {
  const ids = capabilities => categoriesFor(capabilities).map(category => category.id);
  assert.deepEqual(ids(full), SETTINGS_CATEGORIES.map(category => category.id));
  assert.ok(ids({}).includes('materials'), 'external Marker does not need audio');
  assert.ok(ids({}).includes('generation'), 'daily notes do not need generation');
  assert.ok(!ids({ audio: true, generation: true }).includes('advanced'));
  assert.deepEqual(ids({}), ids(full).filter((id) => id !== 'advanced'));
});

test('every deep link and tour anchor lands on its category', () => {
  const expected = { 'settings-model': 'model', 'settings-generation': 'generation', 'settings-audio': 'materials', 'settings-mineru': 'materials', 'settings-extensions': 'materials', 'settings-update': 'data', 'settings-usage': 'advanced', 'settings-experimental': 'advanced', 'settings-jev': 'advanced' };
  for (const [anchor, id] of Object.entries(expected)) assert.equal(categoryForAnchor(anchor), id, anchor);
  assert.equal(categoryForAnchor('settings-generation-time'), 'generation', 'the 任务 page links to the field of the time limit (ui/tasks/time-limit.js LIMIT_ANCHOR)');
  assert.equal(categoryForAnchor('settings-nowhere'), null);
  assert.equal(categoryForAnchor('settings-science'), 'appearance');
  assert.equal(categoryForAnchor('settings-daily-recap'), 'generation');
  assert.equal(categoryForAnchor('settings-practice'), 'practice', 'the result page, the toolbar and the 错题 page link here');
  assert.equal(categoryForAnchor('settings-marker'), 'materials');
  assert.equal(categoryForAnchor('settings-exam-prep'), 'courses', '备考补习 page links here');
  assert.equal(categoryForAnchor('settings-guidance'), 'profile');
  assert.equal(categoryForAnchor('settings-data'), 'practice', 'legacy FSRS-6 anchor');
  assert.equal(categoryForAnchor('settings-exam-alignment'), 'practice');
  assert.equal(categoryForAnchor('settings-backup'), 'data');
  assert.equal(categoryForAnchor('settings-legacy-import'), 'data');
  assert.equal(categoryForAnchor(''), null);
});

test('the tour finish selects the profile category that owns the sample controls', () => {
  assert.equal(categoryForAnchor('settings-sample'), 'profile');
  assert.equal(initialCategory({ available: categoriesFor(full), focusSection: 'settings-sample', last: 'retrieval' }), 'profile');
});

test('what starts selected: the deep link, else the first category that needs attention, else the one the learner used last, else the first', () => {
  const available = categoriesFor(full);
  assert.equal(initialCategory({ available, focusSection: 'settings-mineru', missing: ['model'], last: 'update' }), 'materials');
  assert.equal(initialCategory({ available, missing: ['materials', 'model'], last: 'update' }), 'model', 'the first in the list that is missing');
  assert.equal(initialCategory({ available, missing: [], last: 'update' }), 'data', 'last session’s old category finds its new parent');
  assert.equal(initialCategory({ available, missing: [], last: 'gone' }), 'appearance');
  assert.equal(initialCategory({ available: categoriesFor({}), last: 'experimental' }), 'appearance', 'a category the host does not have cannot be selected');
});

test('what needs attention is still read from the library (the group state keeps working and names the categories)', () => {
  const state = settingsGroupState({ data: { modelReady: false, sources: [], jobs: [] }, status: {} });
  assert.deepEqual(state.common.missing, ['model']);
});
