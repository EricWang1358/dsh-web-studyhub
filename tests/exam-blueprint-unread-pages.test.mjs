import test from 'node:test';
import assert from 'node:assert/strict';
import { planBuild } from '../lib/contexts/generation/blueprint/plan.js';

/* A build of the exam point list can read nothing from a slide whose words are in a picture or an embedded object: such a slide holds the heading the
   reader writes, perhaps the course name every slide carries, and nothing else. The plan says which pages are like that, before any model call. */

const COURSE = '数字信号处理';
const body = page => `第 ${page} 节讲离散傅里叶变换的线性、移位和对称性质。`;

/** A deck as the library holds it: one source per page that had text; `texts` maps a page to its stored text, null for a page with none (no source). */
function deck(id, texts, { format = 'pptx', selected = null } = {}) {
  const totalPages = Object.keys(texts).length;
  const sources = Object.entries(texts).filter(([, text]) => text !== null).map(([page, text]) => ({ id: `${id}-p${page}`, title: `${id} · p.${page}`, text,
    document: { materialId: id, materialRevision: 'r1', page: Number(page), totalPages, format } }));
  return { sources, sourceIds: selected ? selected.map(page => `${id}-p${page}`) : sources.map(source => source.id) };
}
const pages = (count, textOf) => Object.fromEntries(Array.from({ length: count }, (_, index) => [index + 1, textOf(index + 1)]));
const bare = page => `## 第 ${page} 页\n\n${COURSE}`;
const titled = page => `## 第 ${page} 页 · 采样定理与混叠现象的成因分析\n\n${COURSE}`;
const full = page => `## 第 ${page} 页 · 性质\n\n${COURSE}\n\n- ${body(page)}`;
const planOf = (...decks) => planBuild({ sources: decks.flatMap(item => item.sources), documents: [] },
  { title: '考点清单', inputs: decks.map((item, index) => ({ role: 'lecture', sourceIds: item.sourceIds, title: `课件${index + 1}` })) });

test('slides that hold only their heading and the line every slide repeats are listed as unread, whatever their title', () => {
  const plan = planOf(deck('dsp', pages(8, page => (page <= 2 ? full(page) : page <= 5 ? bare(page) : titled(page)))));
  assert.deepEqual(plan.unread, [{ title: '课件1', slides: true, pages: [3, 4, 5, 6, 7, 8], total: 8 }]);
});

test('a converter\u2019s figure mark is not a page\u2019s own words', () => {
  const plan = planOf(deck('book', pages(4, page => `[Figure]\n\n![](doc:img-${page})\n${page}`), { format: 'pdf' }));
  assert.deepEqual(plan.unread, [{ title: '课件1', slides: false, pages: [1, 2, 3, 4], total: 4 }]);
});

test('a slide with words, a formula or a table of its own is read', () => {
  const kinds = { 1: '## 第 1 页\n\n$x(n)$', 2: '## 第 2 页\n\n| N |\n| --- |\n| 8 |', 3: full(3), 4: '## 第 4 页\n\n备注：\n这一页重点考圆周卷积的计算步骤。' };
  assert.deepEqual(planOf(deck('dsp', kinds)).unread, []);
});

test('pages that had no text at import count too', () => {
  const plan = planOf(deck('dsp', pages(10, page => (page <= 5 ? full(page) : null))));
  assert.deepEqual(plan.unread, [{ title: '课件1', slides: true, pages: [6, 7, 8, 9, 10], total: 10 }]);
});

test('a deck with nothing to read is named although the build leaves it out', () => {
  const plan = planOf(deck('good', pages(4, full)), deck('blank', pages(3, () => '  ')));
  assert.equal(plan.inputs.length, 1);
  assert.deepEqual(plan.unread, [{ title: '课件2', slides: true, pages: [1, 2, 3], total: 3 }]);
});

test('a few title-only slides in a long deck are ordinary dividers, not a warning', () => {
  assert.deepEqual(planOf(deck('dsp', pages(40, page => (page % 8 === 0 ? bare(page) : full(page))))).unread, []);
});

test('a scanned or exported PDF whose pages carry only a running header and a page number is unread', () => {
  const plan = planOf(deck('scan', pages(6, page => `${COURSE}课程讲义\n${page}`), { format: 'pdf' }));
  assert.deepEqual(plan.unread, [{ title: '课件1', slides: false, pages: [1, 2, 3, 4, 5, 6], total: 6 }]);
});

test('pages the learner did not choose are neither unread nor "without text"', () => {
  const chosen = deck('book', pages(30, full), { format: 'pdf', selected: [10, 11, 12, 13] });
  const plan = planOf(chosen);
  assert.deepEqual(plan.inputs[0].skippedPages, undefined);
  assert.deepEqual(plan.unread, []);
});

test('inside the chosen range a page that had no text at import is still reported', () => {
  const chosen = deck('book', pages(30, page => (page === 12 || page === 25 ? null : full(page))), { format: 'pdf', selected: [10, 11, 13] });
  assert.deepEqual(planOf(chosen).inputs[0].skippedPages, [12]);
});

test('pages of one input that is not a paged document are never judged', () => {
  const state = { sources: [{ id: 'note', title: '大纲', text: '# 第一章' }], documents: [] };
  assert.deepEqual(planBuild(state, { title: 't', inputs: [{ role: 'syllabus', sourceIds: ['note'] }] }).unread, []);
});
