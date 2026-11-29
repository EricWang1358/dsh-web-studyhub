import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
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

/* home-3: a sentence that sends the learner to 「设置 › X」 names a category the settings list really shows (the list shows only the category titles, and a
   section inside a category is a third step: 「设置 › 资料解析与检索扩展 › PDF 转换」). The old names (出题偏好, 练习, PDF 转换, 检索扩展, 音频转写, 关于与更新 ...) are
   section headings now, not places in the list. 模型 is DSH's own settings. A line that is only a code comment is not read by a learner. */
const UI_ROOT = fileURLToPath(new URL('../ui/', import.meta.url));
const PATH_AFTER_SETTINGS = /(?<!更多|系统|音频)设置 › ([^」'\s›，。；、）)（(\\`"<,.:：]+)/g;
/* Files another lane still has to rewrite (ui/tasks, ui/tour and ui/wrongbook-model.js were not in the lane that renamed these places): remove an entry when its file is fixed. */
const STILL_TO_REWRITE = new Set(['tasks/TimeLimit.jsx', 'tasks/call-model.js', 'tour/SampleControls.jsx', 'tour/steps.js', 'wrongbook-model.js']);
const sourceFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? (entry.name === 'locales' ? [] : sourceFiles(join(dir, entry.name)))
  : /\.jsx?$/.test(entry.name) ? [join(dir, entry.name)] : []));
function settingsPathsOf(text) {
  const found = [];
  let inBlock = false;
  text.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (inBlock) { inBlock = !trimmed.includes('*/'); return; }
    if (trimmed.startsWith('/*')) { inBlock = !trimmed.includes('*/'); return; }
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
    for (const match of line.matchAll(PATH_AFTER_SETTINGS)) {
      const before = line.slice(0, match.index), comment = before.search(/\s\/\/\s/);
      if (comment >= 0 && (before.slice(0, comment).match(/['"`]/g) || []).length % 2 === 0) continue;
      found.push({ line: index + 1, first: match[1] });
    }
  });
  return found;
}

test('home-3: every 「设置 › X」 in the app names a category of the settings list', () => {
  const titles = new Set([...SETTINGS_CATEGORIES.map(category => category.title), '模型']);
  const wrong = sourceFiles(UI_ROOT).filter(file => !STILL_TO_REWRITE.has(relative(UI_ROOT, file).replace(/\\/g, '/')))
    .flatMap(file => settingsPathsOf(readFileSync(file, 'utf8')).filter(({ first }) => !titles.has(first)).map(({ line, first }) => `${relative(UI_ROOT, file).replace(/\\/g, '/')}:${line} 设置 › ${first}`));
  assert.deepEqual(wrong, [], 'name the category the learner sees (设置 › 出题与笔记偏好), then the section if there is one (设置 › 资料解析与检索扩展 › PDF 转换)');
  for (const file of STILL_TO_REWRITE) assert.ok(settingsPathsOf(readFileSync(join(UI_ROOT, file), 'utf8')).some(({ first }) => !titles.has(first)), `${file} is fixed: drop it from STILL_TO_REWRITE`);
});
