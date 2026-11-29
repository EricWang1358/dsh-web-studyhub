import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { FINDER_ENTRIES } from '../ui/finder/entries.js';

/* 创建题组 › 更多选项 › 定制 (#1642): how a run is asked to write its questions is one block. The default way is 题量, 想练什么 and 难度 and nothing to set up;
   定制 holds 这门课一直用 (the course's 出题守则, edited in place with the course settings' own editor), 只这一次 (额外要求) and 考察方式 (each type's count and
   the sample questions). The clicks, the saving and the request are in tests/generate-custom-block-browser.test.mjs. */

const m = await loadUi(`
  export { default as Generate } from './ui/Generate.jsx';
  export * as form from './ui/generate-form.js';
  export * as status from './ui/generation-status.js';
  export * as custom from './ui/generate-custom-focus.js';
  export * as draft from './ui/course-rules/rule-draft.js';
  export { CoachCourseRules } from './ui/course-rules/CoachCourseRules.jsx';
  export { setUiLanguage } from './ui/i18n.js';`);

const noop = () => {};
const han = /[㐀-鿿]/;
const sources = [{ id: 'a', title: '索引笔记', text: '数据库索引加快查找。', courses: ['数据库'], usedBy: [], chars: 12 },
  { id: 's', title: '往年样卷', text: '一、单选题', courses: ['数据库'], usedBy: [], chars: 5 }];
const gen = { kind: 'quiz', kinds: ['quiz'], count: 10, difficulty: 'mixed', language: '中文', focus: '', role: '', coverageLevel: 'standard', customCount: '', notation: 'auto' };
const RULES = ['题干要自带情境和条件。', '干扰项各对应一个真实误解。'];
const courses = [{ id: 'db', name: '数据库', aliases: [], generationRules: RULES }];
function render(patch = {}, props = {}, data = {}) {
  const library = { root: 'lib', decks: [], drafts: [], jobs: [], sources, courses, modelReady: true, focus: { course: '数据库', courses: [{ name: '数据库' }] }, ...data };
  return renderToStaticMarkup(React.createElement(m.Generate, { data: library, busy: false, running: false, act: noop, call: noop, openDraft: noop, setPage: noop, setNotice: noop,
    genSource: 'files', setGenSource: noop, gen: { ...gen, ...patch }, setGen: noop, selectedSources: ['a'], setSelectedSources: noop, setModal: noop, askInChat: noop, openModelSettings: noop, ...props }));
}
// The matrix of 写法 and the course's rules arrive in chunks of their own (deferredView): one render asks for them, and once they are in every render below draws them.
render();
await new Promise(resolve => setTimeout(resolve, 50));

const text = html => html.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const FOLD = '<details class="sh-disclosure generate-more';
const fold = html => html.slice(html.indexOf(FOLD), html.indexOf('data-tour="generate-summary"'));
const details = (html, name) => new RegExp(`<details class="sh-disclosure[^"]*\\b${name}(?: [^"]*)?"([^>]*)>`).exec(html);
const open = (html, name) => / open(?:=|\s|$)/.test(details(html, name)?.[1] ?? '');
const at = (html, marker) => { const index = html.indexOf(marker); assert.ok(index >= 0, `${marker} is on the page`); return index; };
const group = (html, name) => `role="group" aria-label="${name}"`;
const inOrder = (html, markers) => { const places = markers.map(marker => at(html, marker)); assert.deepEqual(places, [...places].sort((a, b) => a - b), `in this order: ${markers.join(' , ')}`); };

test('更多选项 reads 题量, 想练什么, 难度, then the one fold 定制', () => {
  const body = fold(render());
  inOrder(body, ['data-tour="generate-coverage"', 'id="generate-focus"', 'data-tour="generate-difficulty"', 'data-tour="generate-custom"']);
  assert.ok(details(body, 'generate-custom'), '定制 is a fold of its own');
  assert.equal(open(body, 'generate-custom'), false, 'shut by default: nothing to set up, even with the course\'s rules saved');
  assert.match(text(body.slice(0, 600)), /题量、想练什么、难度、花费、定制/, 'the closed 更多选项 names it');
});

test('定制 holds 这门课一直用, 只这一次 and 考察方式, and nothing of them stands outside it', () => {
  const body = fold(render({ kinds: ['quiz', 'open'], kind: 'quiz' }));
  const start = at(body, 'data-tour="generate-custom"');
  const block = body.slice(start, at(body, 'id="generate-title"'));
  inOrder(block, [group(block, '这门课一直用'), 'data-course-rules=""', group(block, '只这一次'), 'data-tour="generate-extra"', group(block, '考察方式'), 'data-quota-editor', 'data-tour="generate-reference"']);
  const before = body.slice(0, start);
  assert.doesNotMatch(before, /generate-reference|generate-extra|data-quota-editor|data-course-rules=/, 'no second place for any of them above the fold');
  const advanced = body.slice(at(body, 'aria-label="高级"'));
  assert.match(advanced, /data-tour="generate-budget"/, '高级 keeps the spending limit');
  assert.doesNotMatch(advanced, /generate-extra|generate-reference|data-quota-editor/);
  assert.doesNotMatch(details(block, 'generate-extra') && block.slice(block.indexOf('generate-extra'), block.indexOf(group(block, '考察方式'))), /data-quota-editor/, 'the counts per type are a 考察方式, not an extra sentence');
});

test('one type has no count per type to set; the sample questions are always in 考察方式', () => {
  const body = fold(render());
  assert.doesNotMatch(body, /data-quota-editor/);
  inOrder(body, [group(body, '考察方式'), 'data-tour="generate-reference"']);
});

test('a value of this run opens 定制, so nothing set is hidden; only a written sentence opens 额外要求', () => {
  const quota = { kinds: ['quiz', 'open'], kind: 'quiz', kindCounts: { quiz: 3, open: 1 } };
  for (const patch of [quota, { moduleOverrides: { reasoning: { enabled: true, instruction: '多考边界条件' } } }, { referenceSourceIds: ['s'] }]) {
    const body = fold(render(patch));
    assert.equal(open(body, 'generate-custom'), true, `${Object.keys(patch)} opens 定制`);
    assert.equal(open(render(patch), 'generate-more'), true, 'and 更多选项');
    assert.equal(m.form.customValuesOf({ ...gen, ...patch }), true);
  }
  assert.equal(open(fold(render(quota)), 'generate-extra'), false, 'a count per type stands in 考察方式');
  assert.equal(open(fold(render({ moduleOverrides: { reasoning: { enabled: true, instruction: '多考边界条件' } } })), 'generate-extra'), true);
  for (const patch of [{}, { moduleOverrides: {} }, { referenceSourceIds: [] }, { focus: '死锁' }, { kinds: ['quiz', 'open'] }])
    assert.equal(m.form.customValuesOf({ ...gen, ...patch }), false, `${JSON.stringify(patch)} is not a custom value`);
});

test('这门课一直用 edits the course\'s own rules with the course settings\' editor, and its 从样卷提炼', () => {
  const block = fold(render());
  for (const rule of RULES) assert.ok(block.includes(`value="${rule}"`), `${rule} is an editable line`);
  assert.match(block, /aria-label="第 1 条守则"/);
  assert.match(text(block), /从样卷提炼守则/);
  assert.doesNotMatch(block, /data-course-rules-save/, 'nothing changed, nothing to save');
  assert.match(text(block), /本课守则 2 条/, 'the shut fold says the course has rules this run will carry');
});

test('a parent course\'s rules are said and not editable here, so saving never copies them into the child', () => {
  const nested = [{ id: 'p', name: '数据库', aliases: [], generationRules: ['父课程的守则。'] }, { id: 'c', name: '数据库/索引', aliases: [], generationRules: ['子课程的守则。'] }];
  const block = fold(render({ course: '数据库/索引' }, {}, { courses: nested }));
  assert.ok(block.includes('value="子课程的守则。"'));
  assert.ok(!block.includes('value="父课程的守则。"'), 'not a line of this editor');
  assert.match(block, /data-course-rules-inherited[\s\S]*父课程的守则。/);
});

test('with no course there are no rules to write, and the block says what to do', () => {
  const block = fold(render({ course: '' }));
  assert.doesNotMatch(block, /data-course-rules=""/);
  assert.match(text(block), /选好新题组放进的课程后，才能给这门课立守则。/);
});

test('the quota message and the English page name the new place', () => {
  const invalid = render({ kinds: ['quiz', 'open'], kind: 'quiz', kindCounts: { quiz: 0, open: 0 } });
  assert.match(text(invalid), /请到「更多选项 › 定制 › 考察方式」为至少一种题型分配 1 道题。/);
  m.setUiLanguage('en');
  try {
    const block = fold(render({ kinds: ['quiz', 'open'], kind: 'quiz', kindCounts: { quiz: 3, open: 1 } }, {}, { courses: [{ id: 'db', name: '数据库', aliases: [], generationRules: ['Cite the page.'] }] }));
    const said = text(block.replace(/\bvalue="[^"]*"/g, '').replace(/placeholder="[^"]*"/g, '').replace(/>中文</g, '><')).replace(/数据库|索引笔记|往年样卷/g, '');
    assert.doesNotMatch(said, han, said);
    assert.match(said, /Customise/);
    assert.match(said, /Always for this course/);
    assert.match(said, /This run only/);
    assert.match(said, /How it tests you/);
  } finally { m.setUiLanguage('zh'); }
});

test('a default run sends the same request as before the merge (recorded on 5.5.1)', () => {
  const defaults = m.status.generationFormDefaults(undefined, 'zh');
  assert.deepEqual(m.form.generationRequest(defaults, { course: '数据库', sourceIds: ['n1', 'n2'] }), {
    kind: 'quiz', kinds: ['quiz'], difficulty: 'mixed', focus: '', notation: 'auto', role: '', coverageLevel: 'standard', language: '中文', course: '数据库',
    sourceIds: ['n1', 'n2'], autoComplete: true, performance: { strategy: 'one-pass', writeStyle: 'scenario' }, learnerLevel: '',
  });
});

test('the unsaved rules follow what is saved elsewhere and keep what the learner typed', () => {
  const clean = m.draft.rebaseRules(['a'], ['a'], ['a', 'b']);
  assert.deepEqual(clean, ['a', 'b'], 'nothing edited: the draft is what is saved');
  assert.deepEqual(m.draft.rebaseRules(['a2'], ['a'], ['a', 'b']), ['a2', 'b'], 'an edit stays, and a rule added elsewhere is not lost');
  assert.equal(m.draft.rulesDirty(['a'], ['a']), false);
  assert.equal(m.draft.rulesDirty(['a', ''], ['a']), false, 'an emptied or blank line is not a change');
  assert.equal(m.draft.rulesDirty([], ['a']), true, 'deleting the last rule is');
});

test('考试教练 says the course\'s rules its run carries and links to the block; with none it says nothing', () => {
  const draw = (rules, course = '数据库') => renderToStaticMarkup(React.createElement(m.CoachCourseRules, { data: { courses: [{ id: 'db', name: '数据库', aliases: [], generationRules: rules }] }, course, onOpen: noop }));
  assert.match(text(draw(RULES)), /出题时会带上本课的 2 条出题守则。 查看或修改/);
  assert.equal(draw([]), '');
  assert.equal(draw(RULES, ''), '');
  assert.equal(renderToStaticMarkup(React.createElement(m.CoachCourseRules, { data: { courses }, course: '数据库' })), '', 'no way to the block, no link and no line');
});

test('a link that asks for 定制 finds 更多选项 and 定制 open; the request is read once', () => {
  m.custom.requestGenerateCustom();
  assert.equal(m.custom.peekGenerateCustom(), true);
  const html = render();
  assert.equal(open(html, 'generate-more'), true);
  assert.equal(open(fold(html), 'generate-custom'), true);
  m.custom.clearGenerateCustom();
  assert.equal(open(render(), 'generate-more'), false);
});

test('找功能 says where each control went', () => {
  const byId = new Map(FINDER_ENTRIES.map(entry => [entry.id, entry]));
  const path = id => byId.get(id)?.path.join(' › ');
  assert.equal(path('generate-extra'), '创建题组 › 更多选项 › 定制 › 只这一次 › 额外要求（可选）');
  assert.equal(path('generate-quota'), '创建题组 › 更多选项 › 定制 › 考察方式 › 各题型题数');
  assert.equal(path('reference-questions'), '创建题组 › 更多选项 › 定制 › 考察方式 › 参考样题（可选）');
  assert.equal(path('course-generation-rules'), '创建题组 › 更多选项 › 定制 › 这门课一直用');
  assert.match(byId.get('course-generation-rules').what, /课程设置/, 'the other door is still said');
  for (const [id, old] of [['reference-questions', '想练什么'], ['generate-extra', '高级']]) assert.ok(byId.get(id).what.includes(old), `${id}: says where it was (${old})`);
  assert.ok(byId.get('generate-quota').aliases.includes('题型配额'));
});
