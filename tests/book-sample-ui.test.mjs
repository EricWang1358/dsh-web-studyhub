/* Waiting sample card and decision at a readable point, shared by the outline and reader. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { dom } from './helpers/usage-dom.mjs';

const ui = await loadUi(`
  export { CourseOutlineView } from './ui/outline/CourseOutline.jsx';
  export { default as BookSample, BookSampleNext } from './ui/book/BookSample.jsx';
  export * from './ui/outline/model.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { sampleResultLabel, taskState } from './ui/tasks/task-summary.js';
  export { setUiLanguage } from './ui/i18n.js';`);
const h = React.createElement, noop = () => {}, han = /[㐀-鿿]/;
const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };
const render = element => renderToStaticMarkup(h(ui.StudyServicesContext.Provider, { value: services }, element));
const english = fn => { ui.setUiLanguage('en'); try { return fn(); } finally { ui.setUiLanguage('zh'); } };
const textOf = html => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const buttons = html => dom(html).all.filter(item => item.tagName === 'BUTTON' || item.tagName === 'button');
const primary = html => buttons(html).filter(item => /sh-btn--primary/.test(item.getAttribute('class') || '')).map(item => item.textContent.trim());
const summary = total => ({ total, counts: { new: total, weak: 0, learning: 0, familiar: 0, mastered: 0 }, due: 0, weak: 0, fresh: total, inactive: 0, percent: null, state: total ? 'new' : 'none' });

const range = (low, high) => ({ low, high });
const estimate = (extra = {}) => ({ points: { total: 40, sample: 2, rest: 38 }, calls: range(76, 120), totalTokens: range(1200000, 2400000), inputTokens: range(1000000, 2000000),
  uncachedInputTokens: range(400000, 900000), cacheReadTokens: range(600000, 1100000), outputTokens: range(200000, 400000), minutes: range(18, 31), concurrency: 4,
  stages: [{ id: 'bookPoints', calls: 95, inputTokens: range(900000, 1800000), outputTokens: range(180000, 360000) }, { id: 'exam', calls: 3, inputTokens: range(50000, 50000), outputTokens: range(9000, 9000) }],
  feature: 'other', notes: ['cache-depends', 'retries'], ...extra });
const sample = (extra = {}) => ({ level: 'standard', written: true, points: [{ id: 'p1', title: 'Entropy', hid: 'h-1' }, { id: 'p2', title: 'Enthalpy', hid: 'h-2' }], estimate: estimate(), ...extra });
const notesLine = extra => ({ id: 'course-outline-notes-1', createdAt: '2026-10-09T00:00:00.000Z', supersedes: null, language: 'zh', leaves: 2, papers: false, stale: false, missing: 0, changed: 0, ...extra });
const point = (id, title) => ({ key: `bk:${id}`, id, title, total: 0, summary: summary(0), deckCount: 0, depth: 2, anchors: 1, opensRows: false });
const outline = notes => ({ status: 'ok', course: 'SA', total: 0, placed: 0, summary: summary(0), draftCards: 0, limit: 200, decks: [], deckId: null,
  documents: [{ key: 'doc:t', title: 'Textbook.pdf', format: 'pdf', chapters: 2, total: 0, summary: summary(0), deckCount: 0 }],
  unplaced: { key: 'unplaced', total: 0, summary: summary(0), reasons: { none: 0, uncategorised: 0, elsewhere: 0, missing: 0 }, materials: [] },
  book: { id: 'course-outline-1', title: '总纲 · SA', createdAt: null, supersedes: null, papers: 0, stale: false, orderBasis: { codes: ['logic'] },
    counts: { units: 2, leftover: 0, invalid: 0, repeated: 0 }, other: null, notes,
    nodes: [{ key: 'bk:c1', id: 'c1', title: 'Thermodynamics', total: 0, summary: summary(0), deckCount: 0, depth: 1, children: [point('p1', 'Entropy'), point('p2', 'Enthalpy')] }] }, open: {} });
const actions = { onBack: noop, onCreate: noop, onOpenSources: noop, onOpenTask: noop, onOpenSource: noop, onOpenBook: noop, organise: noop, writeBook: noop, retry: noop, toggle: noop,
  onPick: noop, onPickCard: noop, onPracticeRow: noop, clearPick: noop, practisePicked: noop, chooseDeck: noop, setCoverage: noop };
const page = (notes, extra = {}) => render(h(ui.CourseOutlineView, { course: 'SA', outline: outline(notes), details: {}, open: new Set(), pick: ui.emptyPick(), actions, coverage: 'standard', ...extra }));

const decision = (value = sample(), extra = {}) => render(h(ui.BookSampleNext, {
  sample: value, hid: 'h-1', coverage: 'standard', onAcceptSample: noop, onOpen: noop, ...extra,
}));

test('a waiting sample in the outline makes reading primary and preserves title navigation and redo', () => {
  assert.equal(ui.mainAction({ notes: notesLine({ sample: sample() }) }), 'sample');
  assert.equal(ui.mainAction({ notes: notesLine({ sample: sample(), stale: true }) }), 'sample');
  const html = page(notesLine({ sample: sample() })), text = textOf(html);
  assert.deepEqual(primary(html), ['读样例：Entropy']);
  assert.match(text, /样例已写好/);
  assert.ok(buttons(html).some(item => item.textContent.trim() === 'Enthalpy'));
  assert.match(text, /重做样例/);
  assert.match(text, /改了讲解详尽程度或样卷以后，按新的设置只重写这 2 个知识点/);
  assert.doesNotMatch(text, /更新全书|生成其余 38 个|76–120 次模型调用/);
});

test('partly written or unmapped samples link only to real explanations and pick the first readable heading', () => {
  const points = [{ id: 'p1', title: 'Entropy', hid: 'h-1', written: false }, { id: 'p2', title: 'Enthalpy', hid: 'h-2', written: true }];
  const partial = sample({ points });
  const markup = render(h(ui.BookSample, { sample: partial, inBook: true, onOpen: noop, onRedo: noop }));
  assert.deepEqual(primary(markup), ['读样例：Enthalpy']);
  assert.match(textOf(markup), /Entropy · 暂无样例讲解/);
  assert.equal(decision(partial), '');
  assert.match(textOf(decision(partial, { hid: 'h-2' })), /生成时还会重试没写成的样例/);
  const unmapped = render(h(ui.BookSample, { sample: sample({ points: [{ id: 'p3', title: 'Unavailable', written: true }] }), inBook: true, onOpen: noop, onRedo: noop }));
  assert.deepEqual(primary(unmapped), ['重做样例']);
  assert.doesNotMatch(textOf(unmapped), /样例已写好/);
});

test('failed sample offers redo and changed settings still let readers open the older sample', () => {
  const changed = page(notesLine({ sample: sample() }), { coverage: 'full' });
  assert.deepEqual(primary(changed), ['读样例：Entropy']);
  assert.match(textOf(changed), /讲解详尽程度改成了「详尽」，样例是按「标准」写的：先重做样例，再生成其余/);
  assert.ok(!buttons(decision(sample(), { coverage: 'full' })).some(item => /生成其余/.test(item.textContent)));
  const failed = page(notesLine({ sample: sample({ written: false, estimate: undefined }) }));
  assert.deepEqual(primary(failed), ['重做样例']);
  assert.match(textOf(failed), /样例没写成：模型没有给出可用的讲解/);
  assert.doesNotMatch(textOf(failed), /样例已写好/);
  assert.equal(decision(sample({ written: false })), '');
});

test('the reading footer owns the estimate, scope and actual remaining generation decision', () => {
  const html = decision(sample({ chapters: 3 })), text = textOf(html);
  assert.match(text, /读另一个样例：Enthalpy/);
  assert.match(text, /所选 3 章：共 40 个知识点，样例 2 个，其余 38 个/);
  assert.match(text, /生成其余：\s?预计 1\.2M–2\.4M tok · 76–120 次模型调用/);
  assert.match(text, /按现在的并行 4 个，大约 18–31 分钟/);
  assert.match(text, /整本比较费：可以只挑几章生成，或者把资料交给网页版 AI 生成后导入/);
  assert.ok(buttons(html).some(item => item.textContent.trim() === '生成其余 38 个'));
  assert.doesNotMatch(text, /元|￥|\$|价格|费用/);
  const disabled = buttons(decision(sample(), { off: true })).find(item => item.textContent.includes('生成其余'));
  assert.equal(disabled.hasAttribute('disabled'), true);

  const zero = decision(sample({ estimate: estimate({ points: { total: 2, sample: 2, rest: 0 } }) }));
  assert.match(textOf(zero), /所选范围内没有其余知识点/);
  assert.ok(!buttons(zero).some(item => /生成其余/.test(item.textContent)), 'no paid action for zero remaining');
});

test('missing provider usage or estimate gets honest copy', () => {
  const noTokens = textOf(decision(sample({ estimate: estimate({ totalTokens: null, minutes: range(0, 0) }) })));
  assert.match(noTokens, /生成其余：76–120 次模型调用/);
  assert.doesNotMatch(noTokens, /tok/);
  assert.match(noTokens, /按现在的并行 4 个，不到 1 分钟/);
  const noEstimate = textOf(decision(sample({ estimate: undefined, chapters: 2 })));
  assert.match(noEstimate, /只生成所选 2 章里的其余知识点/);
  assert.match(noEstimate, /暂时没有用量估算/);
  assert.doesNotMatch(noEstimate, /分钟|次模型调用|tok/);
});

test('English: navigation, settings and the decision use the same vocabulary', () => english(() => {
  const html = page(notesLine({ sample: sample() }), { coverage: 'full' });
  assert.deepEqual(primary(html), ['Read sample: Entropy']);
  assert.match(textOf(html), /Explanation depth/);
  assert.match(textOf(html), /The explanation depth is now/);
  const own = dom(decision()).all.filter(item => /book-sample/.test(item.getAttribute?.('class') || '')).map(item => item.textContent).join(' ');
  assert.match(own, /Build the other 38/);
  assert.ok(!han.test(own), own);
}));

test('Tasks distinguishes a saved sample from actual failures, cancellation and another partial book run', () => {
  const sample = { ready: true, written: true };
  const contract = (status, detail = {}, completeness = 'partial') =>
    ({ kind: 'course-book-build', status, detail, result: { completeness } });
  assert.equal(ui.sampleResultLabel(contract('complete', { book: { sample } })), '样例已写好');
  assert.equal(ui.sampleResultLabel(contract('complete', { book: { sample: { ...sample, written: false } } })), '样例没写成');
  for (const status of ['running', 'failed', 'cancelled', 'interrupted']) {
    const current = contract(status, { book: { sample } });
    assert.equal(ui.sampleResultLabel(current), '');
  }
  assert.equal(ui.sampleResultLabel(contract('complete', { book: {} })), '');
  assert.equal(ui.sampleResultLabel(contract('complete', { book: { sample: { ready: true } } })), '');
  assert.equal(ui.sampleResultLabel(contract('complete', { book: { sample } }, 'complete')), '');
  assert.equal(ui.taskState({ contract: contract('complete', { book: {} }) }), 'partial');
});
