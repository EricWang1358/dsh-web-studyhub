import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readAppSource } from './helpers/app-source.mjs';
import { mapProps } from './helpers/study-map-props.mjs';

/* The home ("学习库") is the daily path: one continue card, one recommendation with its reason, the other ways to start folded
   under one line, and every number with one plain label and a hover that says what it counts. Nothing else is promised above
   the fold; the once-per-course setup lives in its own checklist (tests/setup-checklist.test.mjs). */
const han = /[㐀-鿿]/;
const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: { contents: "export { default as StudyMap } from './ui/StudyMap.jsx'; export * from './ui/mastery-terms.js'; export { setUiLanguage } from './ui/i18n.js'; export { registerHostParts } from './ui/host-parts.js';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'], loader: { '.css': 'text' }, logLevel: 'silent',
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
const { StudyMap, TERMS, setUiLanguage, registerHostParts } = mod.exports;

const deck = { id: 'd1', title: 'Behavioural patterns', folder: 'CS3219', course: 'CS3219', topics: ['Memento'], available: 5, count: 5, quizCount: 3, createdAt: '2026-09-01T00:00:00Z' };
const progress = { d1: { counts: { mastered: 1, familiar: 1, learning: 1, weak: 1, new: 1 }, total: 5, mastery: 60, due: 1, status: 'active', topics: [] } };
const route = { course: 'CS3219', current: 0, learned: 3, cards: 5, chapters: [{ deckId: 'd1', title: 'Behavioural patterns', total: 5, learned: 3, weak: 1, status: 'current' }],
  next: { label: 'Behavioural patterns', fresh: 2, reviews: 1 } };
function render(patch = {}, props = {}) {
  const data = { root: '/tmp/lib', decks: [deck], progress, sources: [{ id: 's' }], drafts: [], jobs: [], runs: [], today: { due: 1, weak: 2, new: 1, size: 4 },
    next: { deckId: 'd1', deckTitle: 'Behavioural patterns', topic: 'Memento', mastery: 23 },
    coach: { ready: 4 }, focus: { mode: 'class', course: 'CS3219', courses: [{ name: 'CS3219' }], fresh: Array(14).fill({}), route }, ...patch };
  const noop = () => {};
  return renderToStaticMarkup(React.createElement(StudyMap, mapProps({ data, busy: false, start: noop, resume: noop, endRun: noop, manage: noop, openDraft: noop, continueDraft: noop,
    retryGeneration: noop, addSource: noop, createManual: noop, importLibrary: noop, askInChat: noop, notebooks: [], onFocus: noop,
    startCourseFlow: noop, onCoachPractice: noop, onWeakPoints: noop, ...props })));
}
const count = (html, pattern) => (html.match(pattern) || []).length;

test('one continue card and one recommendation, however many ways there are to start', () => {
  setUiLanguage('zh');
  for (const html of [render(), render({ runs: [{ id: 'r', mode: 'path', scope: [], index: 1, total: 4, title: 'Today' }] }),
    render({ focus: { mode: 'class', course: 'CS3219', courses: [{ name: 'CS3219' }], fresh: [] }, today: { due: 0, weak: 0, new: 0, size: 0 }, coach: { ready: 0 } })]) {
    assert.equal(count(html, /class="today-card sh-paper-card"/g), 1, 'one card');
    assert.doesNotMatch(html, /class="(?:desk-next|next-card)"/, 'no second recommendation surface');
    assert.equal(count(html, /class="sh-btn sh-btn--primary sh-btn--md[^"]*today-go/gi), 1, 'one primary button');
  }
});

test('while the card says something else first, the start of the day stays the first link under 其他开始方式 and is still recorded as the home start', () => {
  setUiLanguage('zh');
  // A draft waiting to be published takes the card (no reviews are due here); the day's round is still there to start.
  const html = render({ model: { ready: true }, today: { due: 0, weak: 2, new: 1, size: 3 }, drafts: [{ id: 'dr', title: 'Draft', course: 'CS3219', cards: [{ id: 'c' }] }] });
  assert.match(html, /data-next="draft"/);
  const more = html.slice(html.indexOf('<details class="desk-more">'), html.indexOf('</details>', html.indexOf('<details class="desk-more">')));
  assert.match(more, /<button[^>]*data-usage="home\.start"[^>]*>(?:(?!<\/button>)[\s\S])*开始今日学习/);
  assert.equal(count(html, /data-usage="home\.start"/g), 1, 'one home start on the page');
});

test('the scoped topic is an optional start with its course-order explanation', () => {
  setUiLanguage('zh');
  const html = render();
  assert.doesNotMatch(html, /推荐下一步/);
  assert.match(html, /课程里下一个没掌握的主题/);
  assert.match(html, /课程里下一个没掌握的主题 · 掌握 23%/);
  assert.match(html, /只学这个主题/);
});

test('the other ways to start sit under one folded line: new questions, due review, the flow, personalised questions, weak points', () => {
  setUiLanguage('zh');
  const html = render();
  assert.match(html, /<details class="desk-more"><summary>其他开始方式<\/summary>/);
  const more = html.slice(html.indexOf('<details class="desk-more">'), html.indexOf('</details>', html.indexOf('<details class="desk-more">')));
  assert.match(more, /课程下一批 · 3 题/);
  assert.match(more, /只学当前课程新题 · 10 题/, 'one round of new questions (10 of the default 20) or what waits when fewer do');
  assert.doesNotMatch(more, /先讲后练 · 学习流/);
  assert.match(more, /刷 4 道为你定制的题/);
  assert.match(more, /2 题薄弱/);
  assert.doesNotMatch(html.replace(more, ''), /课程下一批 · 3 题/, 'not shown twice');
  assert.match(html, /<div class="today-count"><strong>4<\/strong><span>题待学<\/span>/, 'the card itself is the day\'s path, one number');
  assert.equal(count(html, /class="coach-offer"/g), 0, 'the personalised questions are a link here, not a third card');
  // Nothing to fold: no line.
  assert.match(more, /data-hand-off="guide.start"|只学这个主题/);
});

test('a library with no questions yet keeps its way-ins in plain sight: JSON import is never hidden behind a fold', () => {
  setUiLanguage('zh');
  const html = render({ decks: [], progress: {}, today: { due: 0, weak: 0, new: 0, size: 0 }, next: null, coach: { ready: 0 }, focus: { mode: 'class', course: 'CS3219', courses: [{ name: 'CS3219' }], fresh: [] } });
  assert.doesNotMatch(html, /desk-more/, 'the first-run card is not folded');
  // An entry may draw an icon before its words (#1073): what matters is that the JSON import is a button in that line, not in a fold.
  assert.match(html, /<p class="desk-also">(?:<button[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>)*<button[^>]*>(?:(?!<\/button>)[\s\S])*已有题目？导入 JSON 题组<\/button>/);
});

test('every number has one plain label and a hover that says what it counts', () => {
  setUiLanguage('zh');
  const html = render();
  // Today's plan when nothing else leads: the breakdown names each count.
  assert.match(render({ focus: { mode: 'class', course: 'CS3219', courses: [{ name: 'CS3219' }], fresh: [] } }), /1 题到期 · 2 题薄弱 · 1 题未学/);
  assert.match(html, /<span class="desk-mastery-label"[^>]*>掌握度<\/span>/);
  assert.match(html, /role="tooltip"[^>]*>[^<]*间隔复习累积/, 'what mastered means');
  assert.match(html, /学过 3 \/ 5 题/);
  for (const key of ['due', 'learned', 'mastered', 'weak', 'new', 'mastery']) {
    assert.ok(TERMS[key]?.label && TERMS[key]?.hint, `${key} has a label and a hint`);
  }
  assert.match(TERMS.mastered.label, /已掌握（间隔复习累积）/);
  assert.match(TERMS.due.label, /到期/);
  assert.match(TERMS.learned.label, /学过/);
  // The legend carries the hints, so a colour is never the only explanation.
  assert.match(html, /<span[^>]*><i class="lv-mastered"><\/i>已掌握<\/span><span[^>]*role="tooltip"[^>]*>[^<]*间隔复习累积/);
});

test('English renders without Han outside the learner\'s own names', () => {
  setUiLanguage('en');
  try {
    const html = render({ coach: { ready: 4 } });
    assert.doesNotMatch(html.replace(/CS3219/g, ''), han);
    assert.match(render({ focus: { mode: 'class', course: 'CS3219', courses: [{ name: 'CS3219' }], fresh: [] } }), /1 due · 2 weak · 1 not started/);
    assert.match(html, /Other ways to start/);
    assert.match(html, /Mastery/);
  } finally { setUiLanguage('zh'); }
});

test('App no longer draws the personalised-questions card; the sidebar row and the home link remain', async () => {
  const app = (await readAppSource()).replace(/\r/g, '');
  assert.doesNotMatch(app, /className="coach-offer"/);
  assert.match(app, /<CoachNavItem\b/);
  assert.match(app, /onCoachPractice:/, 'the home action bag carries the personalised-questions link');
  assert.match(app, /onWeakPoints:/);
});

/* The home asks the host for one part, HomeLead (ui/host-parts.js), at the top of the page: the desktop's first-use card. The DSH plugin registers none. */
test('the home draws the host\'s HomeLead once, first on the page, on the first-run page and on the normal home; with none it draws what it always drew', () => {
  setUiLanguage('zh');
  const empty = { decks: [], progress: {}, today: { due: 0, weak: 0, new: 0, size: 0 }, next: null, coach: { ready: 0 }, sources: [], focus: { mode: 'class', course: 'CS3219', courses: [{ name: 'CS3219' }], fresh: [] } };
  const cases = { 'first-run page': () => render(empty, { firstRun: { form: 'page' } }), 'first-run card': () => render(empty), 'normal home': () => render() };
  const before = Object.fromEntries(Object.entries(cases).map(([name, draw]) => [name, draw()]));
  assert.match(before['first-run page'], /first-run-page/, 'the fixture really is the first-run page');
  for (const [name, html] of Object.entries(before)) assert.doesNotMatch(html, /data-home-lead/, `${name}: no part, no lead`);
  const seen = [];
  registerHostParts({ HomeLead: (props) => { seen.push(props.data.root); return React.createElement('i', { 'data-home-lead': '' }); } });
  try {
    for (const [name, draw] of Object.entries(cases)) {
      const html = draw();
      assert.equal(count(html, /data-home-lead/g), 1, `${name}: asked for once`);
      assert.match(html, /^<section[^>]*><i data-home-lead=""><\/i>/, `${name}: the first thing on the page`);
      assert.equal(html.replace('<i data-home-lead=""></i>', ''), before[name], `${name}: nothing else moved`);
    }
    assert.equal(seen.length, 3);
    assert.deepEqual([...new Set(seen)], ['/tmp/lib'], 'the part gets the snapshot');
    registerHostParts({ HomeLead: () => null });
    assert.equal(render(), before['normal home'], 'a part that draws nothing leaves the page as it was');
  } finally { registerHostParts({ HomeLead: undefined }); }
});
