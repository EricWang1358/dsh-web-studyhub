import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

/* 课程准备 on the library home: one component, the state from lib/course-setup.js. A full card while the course is being
   set up, one quiet line once the first questions exist or the course is in use, a one-time "done" note, nothing otherwise.
   Each step has one primary action that reuses an existing page or dialog, a "later" and its place in n/m. */
const han = /[㐀-鿿]/;
const require = createRequire(import.meta.url);
const compiled = await build({
  stdin: { contents: "export { default as SetupChecklist, stepAction, readSetupLater, writeSetupLater, setupDoneSeen, markSetupDone } from './ui/SetupChecklist.jsx'; export { setUiLanguage } from './ui/i18n.js';", resolveDir: process.cwd() },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react'], loader: { '.css': 'text' }, logLevel: 'silent',
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
const { SetupChecklist, stepAction, readSetupLater, writeSetupLater, setupDoneSeen, markSetupDone, setUiLanguage } = mod.exports;
const h = React.createElement;
const COURSE = 'Cloud Native';
const note = (id = 's1') => ({ id, title: `Note ${id}`, text: 'a note', courses: [COURSE] });
const deck = (id = 'd1') => ({ id, title: id, course: COURSE, count: 3, available: 3, archived: false });
const library = (extra = {}) => ({ root: '/lib', focus: { mode: 'class', course: COURSE, courseId: 'course-1', courses: [{ name: COURSE }] },
  sources: [], decks: [], drafts: [], courses: [{ id: 'course-1', name: COURSE }], skeletons: [], progress: {}, model: { ready: true }, ...extra });
const render = (data, props = {}) => renderToStaticMarkup(h(SetupChecklist, { data, busy: false, on: {}, ...props }));
const newCourseInUse = () => library({ focus: { mode: 'class', course: 'New course', courseId: 'course-2', courses: [{ name: COURSE }, { name: 'New course' }] },
  sources: [{ ...note('n1'), courses: ['New course'] }], decks: [deck()], progress: { d1: { total: 3, counts: { mastered: 0, familiar: 0, learning: 1, weak: 0, new: 2 } } } });

test('a course being set up shows the card: n/m, the course, every step with its status, the next step marked, no competing primary button', () => {
  setUiLanguage('zh');
  const markup = render(newCourseInUse());
  assert.match(markup, /data-setup-checklist="" data-mode="full"/);
  assert.match(markup, /课程准备/);
  assert.match(markup, /New course/);
  assert.match(markup, /1\/2/, 'one of two steps is done');
  assert.match(markup, /<li[^>]*data-step="materials"[^>]*data-status="done"/);
  assert.match(markup, /<li[^>]*data-step="deck"[^>]*data-status="todo"/);
  // The home's one filled button is its today card; the checklist marks its next step instead of adding a second one.
  assert.equal((markup.match(/sh-btn--primary/g) || []).length, 0, 'no second primary action on the home');
  assert.equal((markup.match(/data-next="true"/g) || []).length, 1, 'the next step is marked');
  assert.match(markup, /<li[^>]*data-step="deck"[^>]*data-next="true"/);
  assert.match(markup, /用这门课的资料出题/);
  assert.match(markup, /稍后/);
  assert.doesNotMatch(markup, /aria-expanded/, 'the full card is not a disclosure');
});

test('materials only in a library without questions: one quiet line that opens the list', () => {
  setUiLanguage('zh');
  const markup = render(library({ sources: [note()] }));
  assert.match(markup, /data-mode="chip"/);
  assert.match(markup, /<button[^>]*aria-expanded="false"[^>]*>[^<]*课程准备[^<]*1\/2[^<]*查看/);
  assert.doesNotMatch(markup, /setup-steps/, 'the list stays closed until it is asked for');
  const open = render(library({ sources: [note()] }), { initialOpen: true });
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /setup-steps/);
});

test('a course with practised cards is a quiet line, and a completed course says so once', () => {
  setUiLanguage('zh');
  const used = library({ sources: [note()], decks: [deck()], progress: { d1: { total: 3, counts: { mastered: 0, familiar: 0, learning: 2, weak: 0, new: 1 } } } });
  assert.match(render(used), /data-mode="chip"/);
  const complete = library({ ...used, skeletons: [{ id: 'k', deckIds: ['d1'] }], courses: [{ id: 'course-1', name: COURSE, exam: { date: '2026-12-01', sections: [] } }] });
  const first = render(complete, { doneSeen: false });
  assert.match(first, /data-mode="done"/);
  assert.match(first, /课程准备已完成/);
  assert.equal(render(complete, { doneSeen: true }), '', 'once seen, nothing is drawn');
  assert.equal(render(library()), '', 'an empty library is the welcome page\'s business');
});

test('putting steps off keeps them out of the list, and they can be brought back', () => {
  setUiLanguage('zh');
  const used = library({ sources: [note()], decks: [deck()], progress: { d1: { total: 3, counts: { mastered: 0, familiar: 0, learning: 0, weak: 0, new: 3 } } } });
  const markup = render(used, { initialOpen: true, later: ['goal'] });
  assert.doesNotMatch(markup, /data-step="goal"/);
  assert.match(markup, /恢复已推后的 1 项/);
});

test('every step has one action that reuses an existing page or dialog, and the first questions open with the course filled in', () => {
  const calls = [];
  const on = { import: (...args) => calls.push(['import', ...args]), sources: () => calls.push(['sources']), index: () => calls.push(['index']),
    generate: (...args) => calls.push(['generate', ...args]), draft: (...args) => calls.push(['draft', ...args]), course: (...args) => calls.push(['course', ...args]), skeleton: () => calls.push(['skeleton']) };
  const setup = { course: COURSE };
  const cases = [
    [{ id: 'materials', action: 'import', detail: {} }, ['import', COURSE]],
    [{ id: 'convert', action: 'sources', detail: {} }, ['sources']],
    [{ id: 'index', action: 'index', detail: {} }, ['index']],
    [{ id: 'originals', action: 'sources', detail: {} }, ['sources']],
    [{ id: 'deck', action: 'generate', detail: {} }, ['generate', COURSE]],
    [{ id: 'deck', action: 'draft', detail: { draftId: 'dr1' } }, ['draft', 'dr1']],
    [{ id: 'goal', action: 'course', detail: { courseId: 'course-1' } }, ['course', 'course-1']],
    [{ id: 'skeleton', action: 'skeleton', detail: {} }, ['skeleton']],
  ];
  for (const [step, expected] of cases) {
    calls.length = 0;
    const action = stepAction(step, setup, on);
    assert.ok(action.label, `${step.id}/${step.action} has a label`);
    assert.equal(action.disabled, false);
    action.run();
    assert.deepEqual(calls[0], expected);
  }
  assert.equal(stepAction({ id: 'deck', action: 'generate', detail: {}, blockedBy: 'materials' }, setup, on).disabled, true, 'the questions wait for a material');
  assert.equal(stepAction({ id: 'index', action: 'index', detail: {} }, setup, {}).disabled, true, 'no handler, no button');
});

test('what was put off and which course was told it is complete are remembered per viewer; a blocked storage changes nothing', () => {
  const store = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) } });
    assert.deepEqual(readSetupLater('/lib', COURSE), []);
    writeSetupLater('/lib', COURSE, ['goal', 'skeleton']);
    assert.deepEqual(readSetupLater('/lib', COURSE), ['goal', 'skeleton']);
    assert.deepEqual(readSetupLater('/lib', 'Other'), [], 'per course');
    assert.deepEqual(readSetupLater('/elsewhere', COURSE), [], 'per library');
    store.set([...store.keys()][0], '{"bad": true}');
    assert.deepEqual(readSetupLater('/lib', COURSE), [], 'a damaged value is nothing');
    writeSetupLater('/lib', COURSE, []);
    assert.equal(store.size, 0, 'nothing put off, nothing kept');
    assert.equal(setupDoneSeen('/lib', COURSE), false);
    markSetupDone('/lib', COURSE);
    assert.equal(setupDoneSeen('/lib', COURSE), true);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } } });
    assert.deepEqual(readSetupLater('/lib', COURSE), []);
    assert.doesNotThrow(() => writeSetupLater('/lib', COURSE, ['goal']));
    assert.equal(setupDoneSeen('/lib', COURSE), false);
    assert.doesNotThrow(() => markSetupDone('/lib', COURSE));
  } finally { if (original) Object.defineProperty(globalThis, 'localStorage', original); else delete globalThis.localStorage; }
});

test('English renders without Han outside the course name, in the card, the line and the done note', () => {
  setUiLanguage('en');
  try {
    const used = library({ sources: [note()], decks: [deck()], progress: { d1: { total: 3, counts: { mastered: 0, familiar: 0, learning: 0, weak: 0, new: 3 } } } });
    const complete = library({ ...used, skeletons: [{ id: 'k', deckIds: ['d1'] }], courses: [{ id: 'course-1', name: COURSE, exam: { date: '2026-12-01', sections: [] } }] });
    const book = Array.from({ length: 320 }, (_, i) => ({ id: `b${i}`, title: `Book · p.${i + 1}`, text: 'x', courses: ['新课程'],
      document: { id: 'a'.repeat(64), format: 'pdf', page: i + 1, totalPages: 320, extractionVersion: 1 } }));
    const markups = [render(newCourseInUse()), render(library({ sources: [note()] }), { initialOpen: true }), render(used, { initialOpen: true }), render(complete, { doneSeen: false }),
      render({ ...library({ sources: book, decks: [{ ...deck(), course: '新课程' }] }), focus: { mode: 'class', course: '新课程', courseId: 'course-9', courses: [{ name: '新课程' }] } }, { initialOpen: true })];
    for (const markup of markups) assert.doesNotMatch(markup.replace(/新课程/g, ''), han);
    assert.match(markups[0], /Course setup/);
    assert.match(markups[1], /Course setup[^<]*1\/2/);
    assert.match(markups[3], /Course setup is complete/);
  } finally { setUiLanguage('zh'); }
});

test('the card is injected with its own stylesheet and App mounts it inside the library page, never in the way of the welcome page', async () => {
  const appUi = await loadInteractiveUi(`
    export { default as App } from './ui/App.jsx';
    export { default as Generate } from './ui/Generate.jsx';
    export { appearanceStore } from './ui/use-appearance.js';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { App, Generate, appearanceStore, setUiLanguage: setAppLanguage } = appUi.exports;
  setAppLanguage('zh');

  const mountApp = async (snapshotPatch, run) => {
    const store = new Map();
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;
    const root = '/tmp/setup-checklist-app-test';
    const snapshot = {
      ...library({
        root,
        fingerprint: 'fp-setup-checklist',
        revision: 1,
        contexts: ['system', 'bank', 'study', 'materials', 'authoring', 'generation'],
        runs: [],
        jobs: [],
        settings: {},
      }),
      ...snapshotPatch,
      root,
    };
    const call = async (action) => {
      if (action === 'binding.get') return { root, provider: '', model: '' };
      if (action === 'snapshot') return snapshot;
      if (action === 'usage.frequency.status') return { enabled: false, paused: false };
      if (action === 'board.get') return { revision: 1, columns: [], cards: {} };
      if (action === 'dailyPlan.get') return { date: '2026-10-03', tasks: [], budgetMinutes: 30 };
      if (action === 'notebooks.list') return { notebooks: [] };
      return {};
    };

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => store.set(key, String(value)),
        removeItem: (key) => store.delete(key),
      },
    });
    globalThis.requestAnimationFrame = () => 0;
    globalThis.cancelAnimationFrame = () => {};

    try {
      appearanceStore.update({ motion: 'reduced' });
      await withBrowserGlobals(async () => {
        const mounted = appUi.mount(() => appUi.React.createElement(App, { call, host: {} }));
        try {
          await mounted.flush(10);
          await run(mounted);
        } finally {
          mounted.unmount();
        }
      });
    } finally {
      appearanceStore.reset();
      if (prevStorage) Object.defineProperty(globalThis, 'localStorage', prevStorage);
      else delete globalThis.localStorage;
      if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
      else globalThis.requestAnimationFrame = prevRaf;
      if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
      else globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  };

  // 1. Welcome / empty library and sample-only library (no own deck): SetupChecklist never mounts in the way of the welcome page
  await mountApp({ focus: { mode: 'all', course: '', courses: [] }, courses: [], sources: [], decks: [], drafts: [], progress: {} }, async (mounted) => {
    assert.ok(mounted.find((node) => node.type === 'section' && String(node.props?.className || '').includes('first-run-page')), 'empty library renders welcome first-run page');
    assert.equal(mounted.find((node) => node.props && Object.hasOwn(node.props, 'data-setup-checklist')), null, 'empty welcome page never mounts SetupChecklist');
  });
  await mountApp({
    sources: [note()],
    decks: [{ id: 'sample-deck', title: '示例题组', course: COURSE, sample: true, count: 3, available: 3, archived: false }],
    sample: { loaded: true, deckIds: ['sample-deck'] },
    progress: {},
  }, async (mounted) => {
    const laterBtn = mounted.find((node) => node.type === 'button' && node.props?.['data-first-run'] === 'later');
    assert.ok(laterBtn, 'sample-only welcome page offers 以后再说 to inspect the home');
    await mounted.act(() => click(laterBtn));
    await mounted.flush(8);
    assert.ok(mounted.find((node) => node.type === 'div' && String(node.props?.className || '').includes('desk')), 'dismissing welcome reveals the home desk');
    assert.equal(mounted.find((node) => node.props && Object.hasOwn(node.props, 'data-setup-checklist')), null, 'without an own deck, SetupChecklist never mounts even when materials exist on the home');
  });

  // 2. Library with own deck and incomplete course setup: mounts on library page and clicking a step triggers the real App action
  const activeSetup = newCourseInUse();
  await mountApp({
    ...activeSetup,
    courses: [{ id: 'course-1', name: COURSE }, { id: 'course-2', name: 'New course' }],
  }, async (mounted) => {
    const librarySection = mounted.find((node) => node.type === 'section' && String(node.props?.className || '').includes('library-page'));
    assert.ok(librarySection, 'App renders library page');
    const checklist = mounted.find((node) => node.props && Object.hasOwn(node.props, 'data-setup-checklist'), librarySection);
    assert.ok(checklist, 'SetupChecklist mounts inside library page when own deck exists and course setup is incomplete');
    assert.equal(checklist.props['data-mode'], 'full');

    const deckStep = mounted.find((node) => node.type === 'li' && node.props?.['data-step'] === 'deck', checklist);
    assert.ok(deckStep, 'checklist renders the pending deck generation step');
    const actionBtn = mounted.find((node) => node.type === 'button' && textOf(node).includes('用这门课的资料出题'), deckStep);
    assert.ok(actionBtn, 'deck step renders its primary action button');

    await mounted.act(() => click(actionBtn));
    await mounted.flush(10);

    assert.ok(mounted.find((node) => node.props?.['data-usage-area'] === 'generate'), 'clicking the setup step button navigates App to 创建题组');
    const generateEl = mounted.find((node) => node.type === Generate);
    assert.ok(generateEl, 'Generate page renders after clicking the checklist step');
    assert.equal(generateEl.props.gen.course, 'New course', 'setup handler pre-fills the course in Generate');
    assert.deepEqual(generateEl.props.selectedSources, ['n1'], 'setup handler pre-selects the course materials');
  });

  const css = (await readFile(new URL('../ui/setup-checklist.css', import.meta.url), 'utf8')).replace(/\r/g, '');
  assert.match(css, /\.setup-card/);
  assert.match(css, /\.setup-chip/);
  assert.match(css, /@container study|@media/, 'it has a narrow layout');
  assert.match(css, /\.setup-actions\s+\.setup-actions__btn\s*\{[^}]*white-space:\s*normal/s, 'a long button label wraps instead of leaving the column');
});

test('the checklist explains itself with a Tooltip, never a title attribute: the chip, the step names and the hint stay in the page', () => {
  setUiLanguage('zh');
  for (const markup of [render(library({ sources: [note()] })), render(library({ sources: [note()] }), { initialOpen: true }), render(newCourseInUse())]) {
    assert.doesNotMatch(markup, /\stitle="/, 'no title attribute');
  }
  const chip = render(library({ sources: [note()] }));
  assert.match(chip, /role="tooltip"[^>]*>[^<]*每门课开头做一次的准备/, 'what the chip is, on hover');
  setUiLanguage('en');
  try { assert.doesNotMatch(render(newCourseInUse()).replace(/Cloud Native|New course|Note n1/g, ''), han); } finally { setUiLanguage('zh'); }
});

test('the step that opens a draft is called 检查草稿, the one name of looking at a draft before publishing', () => {
  setUiLanguage('zh');
  assert.equal(stepAction({ id: 'deck', action: 'draft', detail: { draftId: 'dr' } }, { course: '' }, { draft: () => {} }).label, '检查草稿');
  setUiLanguage('en');
  try { assert.equal(stepAction({ id: 'deck', action: 'draft', detail: { draftId: 'dr' } }, { course: '' }, { draft: () => {} }).label, 'Check the draft'); } finally { setUiLanguage('zh'); }
});
