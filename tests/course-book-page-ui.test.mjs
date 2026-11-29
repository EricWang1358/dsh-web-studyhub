/* 复习全书 page M1 (static zh and en; docs/plans/review-book.md): a closed chapter is only its heading (I8), an open one renders a point's generated file
   with its question links drawn by the book, 这道题已被删除 for a gone question and plain text for an unknown studyhub:// link (I5); a point without
   questions says nothing about it in its toolbar (给这个知识点出题 is in 更多); the live 目录 marks the heading being read (bold, an ink line, no badge) and keeps the
   printed code for hover; the 总纲 page offers 打开书页 only when the book is written. Fakes only. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { loadInteractiveUi, withBrowserGlobals } from './helpers/react-harness.mjs';
import { periodPlan } from '../lib/plan-schedule.js';

const ui = await loadUi(`
  export { default as BookChapter } from './ui/book/BookChapter.jsx';
  export { default as BookFile, citePreviewFor, citeTitlesOf } from './ui/book/BookFile.jsx';
  export { default as BookPage, handleBookFindShortcut, isBookFindShortcut, selectedBookFindQuery } from './ui/book/BookPage.jsx';
  export { default as BookToc, BookTocList, handleSearchKeyDown } from './ui/book/BookToc.jsx';
  export * from './ui/book/model.js';
  export { CourseOutlineView } from './ui/outline/CourseOutline.jsx';
  export { emptyPick } from './ui/outline/model.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { startBookBuild } from './ui/book/use-book-actions.js';
  export { createActRunner } from './ui/act-runner.js';
  export { setUiLanguage } from './ui/i18n.js';`);
const h = React.createElement, noop = () => {}, han = /[㐀-鿿]/;
const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };
const render = element => renderToStaticMarkup(h(ui.StudyServicesContext.Provider, { value: services }, element));
const english = fn => { ui.setUiLanguage('en'); try { return fn(); } finally { ui.setUiLanguage('zh'); } };
const textOf = html => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');

const gen = ['**知识梳理**', '', '- Entropy measures disorder [^1]', '', '**出处**', '', '[^1]: [「Entropy measures disorder」](studyhub://source/tb-p3) · Textbook', '',
  '**本节的题**', '', '- [练习：What is entropy?](studyhub://card/d1/q1)', '- [练习：A deleted one](studyhub://card/d1/gone)', '- [Strange](studyhub://delete/d1/q1)', '- [Web](https://example.com)', '',
  '[练 5 道：Entropy](studyhub://practice?heading=h2&n=5) · [本节问答：Entropy](studyhub://qa?heading=h2)'].join('\n');
const book = { status: 'ok', title: '复习全书 · SA', notes: true, papers: 0, missing: ['d1|gone'], unplaced: { title: '未归位', text: '' },
  nodes: [{ hid: 'h1', key: 'bk:c1', title: 'Thermodynamics', number: '1', depth: 1, leaf: false, children: [
    { hid: 'h2', key: 'bk:p1', title: 'Entropy', number: '1.1', depth: 2, leaf: true, gen, mine: '', questionTotal: 7, children: [],
      questions: Array.from({ length: 7 }, (_, i) => ({ deckId: 'd1', cardId: `live${i}`, prompt: `Live question ${i}?` })) },
    { hid: 'h3', key: 'bk:p2', title: 'Enthalpy', number: '1.2', depth: 2, leaf: true, gen: 'Heat.', mine: 'My note.', questionTotal: 0, questions: [], children: [] }] },
  { hid: 'h4', key: 'bk:c2', title: 'Kinetics', number: '2', depth: 1, leaf: true, gen: 'Rates.', mine: '', questionTotal: 1, questions: [{ deckId: 'd1', cardId: 'k1', prompt: 'Rate?' }], children: [] }] };
const handlers = { gone: ui.goneSet(book.missing), qaOpen: () => false, toggleQa: noop, source: noop, card: noop, practice: noop, create: noop };
const chapter = (node, open) => render(h(ui.BookChapter, { node, open, onToggle: noop, course: 'SA', handlers }));

test('book seen, stuck and read actions refresh the study plan after saving with the same snapshot revision', async t => {
  const interactive = await loadInteractiveUi(`
    export { default as BookPage } from './ui/book/BookPage.jsx';
    export { default as PlanSection } from './ui/book/PlanSection.jsx';
    export { FlipView, TodayPanel } from './ui/book/book-views.jsx';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  const { BookPage, PlanSection, FlipView, TodayPanel, StudyServicesContext, setUiLanguage } = interactive.exports;
  setUiLanguage('zh');
  const css = globalThis.CSS;
  globalThis.CSS = { escape: value => value };
  t.after(() => { if (css) globalThis.CSS = css; else delete globalThis.CSS; });
  const create = interactive.React.createElement;
  const date = '2026-11-12', startDate = '2026-11-10', examDate = '2026-12-10';
  const point = { id: 'h3', title: 'Enthalpy', questions: 0 };
  const plan = { version: 1, startDate, reviewCycleDays: 3 };
  const seen = {}, notices = [], events = [];
  const crunch = { status: 'ok', plan: { today: { mode: 'learn', points: [point.id] } }, points: [point] };
  let refuse = false;
  const call = async (op, args) => {
    if (op === 'course.book.open') return book;
    if (op === 'book.crunch') return crunch;
    if (op === 'book.crunch.mark') {
      events.push(`mark ${args.kind}`);
      if (refuse) throw new Error('write refused');
      if (args.kind === 'seen') seen[args.hid] = date;
      return crunch;
    }
    if (op === 'course.plan') {
      events.push('plan');
      const schedule = periodPlan({ points: [point], today: date, examDate, plan, done: { [point.id]: startDate }, seen });
      return { status: schedule.status, course: 'SA', examDate, today: date, plan, schedule, points: [point] };
    }
    return {};
  };
  await withBrowserGlobals(async () => {
    const value = { ...services, call, notify: notice => notices.push(notice) };
    const data = { root: 'study-plan-mark-test', revision: 1, focus: { course: 'SA' } };
    const mounted = interactive.mount(create(StudyServicesContext.Provider, { value }, create(BookPage, { data })));
    const props = component => mounted.find(node => node.type === component)?.props;
    try {
      await mounted.flush();
      assert.deepEqual(props(PlanSection).plan.schedule.today.done, []);
      await mounted.act(() => props(PlanSection).onFlip());
      const check = async (kind, handler) => {
        events.length = 0;
        await mounted.act(handler);
        await mounted.flush();
        assert.deepEqual(events, [`mark ${kind}`, 'plan']);
      };
      await check('seen', () => props(FlipView).onMark(point.id, true));
      await check('stuck', () => props(FlipView).onMarkStuck(point.id, true));
      await mounted.act(() => props(FlipView).onDone());
      assert.deepEqual(props(PlanSection).plan.schedule.today.points, [point.id]);
      assert.deepEqual(props(PlanSection).plan.schedule.today.done, [point.id]);
      await mounted.act(() => props(PlanSection).onToday());
      await check('read', () => props(TodayPanel).onMarkRead(point, true));
      await check('read', () => props(PlanSection).onMarkRead(point, true));
      refuse = true;
      events.length = 0;
      await mounted.act(() => props(TodayPanel).onMarkRead(point, false));
      assert.deepEqual(events, ['mark read']);
      assert.deepEqual(notices.map(notice => notice.tone), ['error']);
    } finally {
      mounted.unmount();
    }
  }, { document: { getElementById: () => null } });
});

test('a closed chapter is its heading only; an open one renders its points with the book\'s links (I5, I8)', () => {
  const closed = chapter(book.nodes[0], false);
  assert.match(closed, /id="book-h1"/);
  assert.match(closed, /aria-expanded="false"/);
  assert.doesNotMatch(closed, /Entropy measures disorder/, 'nothing of a closed chapter is rendered');
  const html = chapter(book.nodes[0], true), text = textOf(html);
  assert.match(html, /id="book-h2"[^>]*data-book-heading="h2"/);
  assert.match(text, /1\.1 Entropy/);
  assert.match(html, /data-book-link="card"[^>]*>[^<]*练习：What is entropy\?/);
  assert.match(text, /这道题已被删除/, 'a gone question says so in its place');
  assert.doesNotMatch(text, /A deleted one/);
  assert.match(html, /data-book-link="practice"/);
  assert.match(html, /data-book-link="qa"[^>]*aria-expanded="false"/);
  assert.doesNotMatch(html, /data-book-link="source"/, 'the 出处 list waits behind its chip');
  assert.match(text, /出处 1/);
  assert.doesNotMatch(text, /练 5 道：Entropy|本节问答：Entropy/, 'the line of links at the end is the toolbar now');
  assert.doesNotMatch(html, /href="studyhub:/, 'a studyhub:// link never becomes a raw link');
  assert.match(html, /<span class="md-link">Strange<\/span>/, 'an unknown studyhub:// link is plain text');
  assert.match(html, /href="https:\/\/example\.com"[^>]*rel="noopener noreferrer"/, 'an ordinary link opens normally');
  assert.match(html, /class="md-cite"/, 'the 角标 is a button');
  assert.match(text, /本节的题 \(7\) 练习：Live question 0\? 练习：Live question 1\? 练习：Live question 2\? 练习：Live question 3\? 练习：Live question 4\? 还有 2 道/, 'the point\'s questions live: the first five, then 还有 N 道');
  assert.doesNotMatch(text, /Live question 5/);
  assert.match(text, /出处 1 练 5 道 本节问答 1\.2 Enthalpy/, 'the row of actions closes a point');
  assert.match(text, /My note\. 本节问答 2 Kinetics|My note\. 本节问答/, 'a point without questions says nothing about it in its toolbar (给这个知识点出题 is in 更多)');
  assert.doesNotMatch(html, /book-node__create/);
  assert.doesNotMatch(html, /book-node__code|>H[0-9]</, 'no printed code beside the headings');
  assert.doesNotMatch(text, /暂无题|这一节还没有题。|还没出题/, 'and says nothing else about it: no badge, no standing line');
  assert.match(html, /book-file--mine[\s\S]*My note\./, 'the learner\'s file follows the generated one');
});

test('the live 目录 lists the stitched headings with their chapter, marks the one being read without a badge and keeps the printed code for hover', () => {
  const entries = ui.tocEntries(book);
  assert.deepEqual(entries.map(entry => [entry.id, entry.title, entry.chapter]), [['h1', '1 Thermodynamics', 'h1'], ['h2', '1.1 Entropy', 'h1'], ['h3', '1.2 Enthalpy', 'h1'], ['h4', '2 Kinetics', 'h4']]);
  const html = render(h(ui.BookToc, { entries, here: 'h3', onGo: noop, coverage: null }));
  assert.match(html, /aria-current="location"[^>]*>1\.2 Enthalpy/);
  assert.doesNotMatch(textOf(html), /你在这里/, 'no badge: the row is bold with an ink line');
  assert.match(html, /role="tooltip"[^>]*>编号 H3</, 'the printed code shows on hover and focus of the row');
  assert.doesNotMatch(html, /book-toc-scrim|data-overlay/, 'wide: a column, no scrim');
  const narrow = render(h(ui.BookToc, { entries, here: 'h3', onGo: noop, narrow: true, onClose: noop, coverage: null }));
  assert.match(narrow, /class="book-toc-scrim" aria-hidden="true"/, 'narrow: a scrim (a press closes it; Esc does from the keyboard)');
  assert.match(narrow, /<nav[^>]*class="book-toc"[^>]*data-overlay=""/, 'narrow: it slides over the text');
  assert.deepEqual(ui.rowOf(ui.bookRows(book.nodes), 'bk:p2'), { ...ui.bookRows(book.nodes)[2] });
  assert.equal(ui.bookRows(book.nodes)[2].chapter, 0);
  assert.deepEqual([...ui.citesOf(gen)], [[1, { sourceId: 'tb-p3', quote: 'Entropy measures disorder' }]]);
});

test('English: the page\'s own words are English (the book\'s text is the book\'s)', () => english(() => {
  const html = chapter(book.nodes[0], true), toc = render(h(ui.BookToc, { entries: ui.tocEntries(book), here: 'h2', onGo: noop, coverage: null }));
  assert.match(textOf(html), /This question was deleted/);
  assert.match(textOf(html), /Questions of this point \(7\) Practise: Live question 0\?[\s\S]*2 more Sources 1 Practise 5 Questions and answers/);
  assert.doesNotMatch(textOf(html), /No questions yet/, 'no badge for a point without questions');
  assert.match(textOf(toc), /Code H2/);
  const own = textOf(html).replace(/Thermodynamics|Entropy|Enthalpy|练习：What is entropy\?|练 5 道：Entropy|本节问答：Entropy|「Entropy measures disorder」|知识梳理|出处|本节的题|My note\.|Strange|Web|Textbook|disorder|Live question \d\?|Heat\./g, '');
  assert.equal(han.test(own), false, `no Chinese of the page left: ${own}`);
}));

test('the 总纲 page offers 打开书页 once the book is written, and on an opened point', () => {
  const summary = total => ({ total, counts: { new: total, weak: 0, learning: 0, familiar: 0, mastered: 0 }, due: 0, weak: 0, fresh: total, inactive: 0, percent: null, state: total ? 'new' : 'none' });
  const outline = notes => ({ status: 'ok', course: 'SA', total: 1, placed: 1, summary: summary(1), draftCards: 0, limit: 200, decks: [], deckId: null, documents: [],
    unplaced: { key: 'unplaced', total: 0, summary: summary(0), reasons: { none: 0, uncategorised: 0, elsewhere: 0, missing: 0 }, materials: [] }, open: {},
    book: { id: 'o1', title: '总纲', createdAt: null, supersedes: null, papers: 0, stale: false, orderBasis: { codes: ['logic'] }, counts: {}, other: null, notes,
      nodes: [{ key: 'bk:c1', id: 'c1', title: 'Thermodynamics', total: 1, summary: summary(1), deckCount: 1, depth: 1, children: [{ key: 'bk:p1', id: 'p1', title: 'Entropy', total: 1,
        summary: summary(1), deckCount: 1, depth: 2, anchors: 1, opensRows: false }] }] } });
  const actions = { onBack: noop, onCreate: noop, onOpenSources: noop, onOpenTask: noop, onOpenSource: noop, onOpenBook: noop, organise: noop, writeBook: noop, retry: noop, toggle: noop,
    onPick: noop, onPickCard: noop, onPracticeRow: noop, clearPick: noop, practisePicked: noop, chooseDeck: noop };
  const notes = { id: 'n1', createdAt: null, supersedes: null, language: 'zh', leaves: 1, papers: false, stale: false, missing: 0, changed: 0 };
  const view = (withNotes, open) => render(h(ui.CourseOutlineView, { course: 'SA', outline: outline(withNotes ? notes : null), details: { 'bk:p1': { cards: [], more: 0 } }, open, pick: ui.emptyPick(), actions }));
  assert.equal(textOf(view(true, new Set(['bk:c1']))).split('打开书页').length - 1, 1, 'one on the book line');
  assert.equal(textOf(view(true, new Set(['bk:c1', 'bk:p1']))).split('打开书页').length - 1, 2, 'and one on the opened point');
  assert.doesNotMatch(textOf(view(false, new Set(['bk:c1', 'bk:p1']))), /打开书页/, 'no book written: no 打开书页');
  assert.match(english(() => textOf(view(true, new Set(['bk:c1'])))), /Open the book page/);
});

test('生成复习全书 on a course without a book: a refused start is said (act() asked to rethrow says nothing itself), a started one says so', async () => {
  const said = [], errors = [];
  const runner = refuse => ui.createActRunner(() => ({ call: async () => { if (refuse) throw new Error('model quota is used up'); return { jobId: 'j1' }; },
    refresh: async () => {}, epoch: () => 0, setBusy: noop, setError: text => { if (text) errors.push(text); }, holdMs: 0 }));
  await ui.startBookBuild({ act: runner(true).act, course: 'SA', notify: note => said.push(note) });
  assert.equal(said.length, 1, 'the failure is said once');
  assert.equal(said[0].tone, 'error');
  assert.match(said[0].text, /model quota is used up/);
  assert.deepEqual(errors, [], 'act() itself said nothing: the notice is the only word');
  said.length = 0;
  await ui.startBookBuild({ act: runner(false).act, course: 'SA', notify: note => said.push(note) });
  assert.deepEqual(said.map(note => note.tone), ['success']);
});

test('BookFile citePreviewFor formats two-line quote + source preview for citation marks (#24)', () => {
  const cites = ui.citesOf(gen);
  const titles = ui.citeTitlesOf(gen);
  assert.deepEqual([...titles], [[1, 'Textbook']]);

  const zhHtml = renderToStaticMarkup(ui.citePreviewFor(cites, 1, titles));
  assert.match(zhHtml, /「Entropy measures disorder」<br\/>出处：Textbook/);

  english(() => {
    const enHtml = renderToStaticMarkup(ui.citePreviewFor(cites, 1, titles));
    assert.match(enHtml, /“Entropy measures disorder”<br\/>Source: Textbook/);
    assert.doesNotMatch(enHtml, han);
  });

  // Fallback to sourceId when footnote line lacks trailing title, truncate >100-char quote, null when unknown n
  const longQuote = 'A'.repeat(120);
  const noTitleText = `[^2]: [「${longQuote}」](studyhub://source/doc-p4)`;
  const fallbackHtml = renderToStaticMarkup(ui.citePreviewFor(ui.citesOf(noTitleText), 2, ui.citeTitlesOf(noTitleText)));
  assert.match(fallbackHtml, /「A{99}…」<br\/>出处：doc-p4/);
  assert.equal(ui.citePreviewFor(cites, 99, titles), null);

  const fileHtml = render(h(ui.BookFile, { text: 'Entropy measures disorder [^1]', citeText: gen, hid: 'h2', handlers }));
  assert.match(fileHtml, /class="[^"]*\bmd-cite__mark\b[^"]*"/);
});

test('#1846: parked book text keeps its AI explanation and opens both numeric and relabelled citations', () => {
  const text = [
    '普通出处[^1]和迁移出处[^h5m-注]。',
    '',
    '<!-- sh:ai id=a1 at=h:h5 state=kept -->',
    '这是保留的解释。[^1-f1]',
    '<!-- /sh:ai -->',
    '',
    '[^1]: [「第一段」](studyhub://source/s1) · 课件',
    '[^h5m-注]： [「第二段」](studyhub://source/s2) · 讲义',
    '[^1-f1]: [「第三段」](studyhub://source/s3)',
  ].join('\n');
  assert.deepEqual([...ui.citesOf(text).keys()], [1, 'h5m-注', '1-f1']);
  assert.equal(ui.citeTitlesOf(text).get('h5m-注'), '讲义');
  const fileHtml = render(h(ui.BookFile, { text, hid: 'unplaced', handlers }));
  assert.match(fileHtml, /这是保留的解释/);
  assert.doesNotMatch(fileHtml, /sh:ai/);
  assert.match(fileHtml, /看原文 h5m-注/);
  assert.match(fileHtml, /看原文 1-f1/);
});

test('BookPage Ctrl/Cmd+F shortcut selection prefill and BookToc two-stage Escape (#23)', () => {
  // 1. Ctrl/Cmd+F predicate & BookPage read-mode gating
  assert.equal(ui.isBookFindShortcut({ ctrlKey: true, key: 'f' }), true);
  assert.equal(ui.isBookFindShortcut({ metaKey: true, key: 'F' }), true);
  assert.equal(ui.isBookFindShortcut({ ctrlKey: true, altKey: true, key: 'f' }), false);

  let opens = 0, prevented = false;
  assert.equal(ui.handleBookFindShortcut({ ctrlKey: true, key: 'f', preventDefault() { prevented = true; } }, { view: 'edit', ready: true, inOverlay: false, onOpen() { opens += 1; } }), false);
  assert.equal(ui.handleBookFindShortcut({ ctrlKey: true, key: 'f', preventDefault() { prevented = true; } }, { view: 'read', ready: true, inOverlay: true, onOpen() { opens += 1; } }), false);
  assert.equal(ui.handleBookFindShortcut({ ctrlKey: true, key: 'f', preventDefault() { prevented = true; } }, { view: 'read', ready: true, inOverlay: false, onOpen() { opens += 1; } }), true);
  assert.equal(prevented, true);
  assert.equal(opens, 1);

  // 2. selectedBookFindQuery reads trimmed single-line selections <= 80 chars
  const prevWindow = globalThis.window;
  try {
    globalThis.window = { getSelection: () => ({ toString: () => '  Entropy  ' }) };
    assert.equal(ui.selectedBookFindQuery(), 'Entropy');
    globalThis.window = { getSelection: () => ({ toString: () => 'line1\nline2' }) };
    assert.equal(ui.selectedBookFindQuery(), '');
    globalThis.window = { getSelection: () => ({ toString: () => 'x'.repeat(81) }) };
    assert.equal(ui.selectedBookFindQuery(), '');
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }

  // 3. BookToc search input two-stage Escape: clears non-empty query without closing; second Escape blurs (and closes in narrow mode)
  let query = 'Entropy', clearedTo = null, blurred = 0, closed = 0, stopped = 0, escPrevented = 0;
  const makeEsc = () => ({ key: 'Escape', preventDefault() { escPrevented += 1; }, stopPropagation() { stopped += 1; }, currentTarget: { blur() { blurred += 1; } } });
  assert.equal(ui.handleSearchKeyDown(makeEsc(), { query, onQuery(next) { query = next; clearedTo = next; }, narrow: true, onClose() { closed += 1; } }), true);
  assert.equal(clearedTo, '');
  assert.equal(blurred, 0);
  assert.equal(closed, 0);

  assert.equal(ui.handleSearchKeyDown(makeEsc(), { query, onQuery(next) { query = next; }, narrow: true, onClose() { closed += 1; } }), true);
  assert.equal(blurred, 1);
  assert.equal(closed, 1);
  assert.equal(stopped, 2);
  assert.equal(escPrevented, 2);

  // Wide mode stage 2: blurs without calling onClose
  let wideBlurred = 0, wideClosed = 0;
  assert.equal(ui.handleSearchKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {}, currentTarget: { blur() { wideBlurred += 1; } } },
    { query: '', onQuery: noop, narrow: false, onClose() { wideClosed += 1; } }), true);
  assert.equal(wideBlurred, 1);
  assert.equal(wideClosed, 0);
});
