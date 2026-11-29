/* A document with no record (an audio or subtitle transcript) is named by the hash of its text, so when 「让模型复核这 N 处」 rewrites the text in place its
   revision changes. What the learner kept before (marks, 待出题, 批注, translations, 今日 重读) must still belong to the transcript after the rewrite, for the
   passages whose words are still there; a passage the review really rewrote is kept as a stale one, as for a stored document. A fake store; no model call. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../lib/store.js';
import { createMaterialsOperations } from '../lib/contexts/materials/operations.js';
import { currentMarks } from '../lib/contexts/materials/mark-current.js';

const A = 'Architecture includes the principles guiding a system design and evolution.';
const B = 'Quality attributes such as latency and availability shape which tactics a team selects.';
const B2 = 'Quality attributes such as speed and availability shape which tactics a team selects.';
const C = 'A CQRS design separates the read model from the write model.';
const BEFORE = `${A}\n\n${B}\n\n${C}`;
// What the review leaves: the first line is new (every offset moves), the middle paragraph is rewritten, the others are the same words.
const AFTER = `Preface line added by the review.\n\n${A}\n\n${B2}\n\n${C}`;
const node = (id, extra = {}) => ({ id, parentId: null, question: `Question ${id}`, answer: `Answer ${id}`, language: 'English', ...extra });

const model = { calls: 0, complete: async (system, prompt) => {
  model.calls += 1;
  return JSON.stringify({ translations: JSON.parse(prompt).passages.map(item => ({ id: item.id, text: `译文：${'字'.repeat(Math.ceil(item.text.length / 3))}` })) });
} };

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'materials-legacy-revision-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const store = new Store(root);
  model.calls = 0;
  const ops = createMaterialsOperations({ root, complete: model.complete,
    read: async () => { const state = await store.read(); return structuredClone({ sources: state.sources, documents: state.documents || [] }); },
    update: fn => store.update(async state => {
      const own = { sources: state.sources, documents: state.documents || [] };
      const result = await fn(own); state.sources = own.sources; state.documents = own.documents; return result;
    }) });
  const raw = (action, args = {}) => ops.handlers[action](args, {});
  const id = { sourceId: 'rec-1' };
  await store.update(state => { state.sources.push({ id: 'rec-1', title: 'Lecture 3 (audio)', text: BEFORE, createdAt: '2026-10-01T08:00:00.000Z' }); });
  const select = async quote => (await raw('materials.selection.resolve', { sourceId: 'rec-1', quote })).selection;
  /** 「让模型复核这 N 处」 rewrites the text in place (lib/audio-review.js). */
  const review = text => store.update(state => { state.sources.find(source => source.id === 'rec-1').text = text; });
  const mark = async (quote, style) => assert.equal((await raw('materials.marks.save', { ...id, selection: await select(quote), style })).status, 'saved', `${quote} ${style}`);
  return { store, raw, id, select, review, mark };
}
const quotes = list => list.items.map(item => `${item.style}:${item.selection.quote}`).sort();

test('marks: the first underline after the review keeps every earlier mark that still stands, and the rewritten one is stale', async t => {
  const f = await fixture(t);
  await f.mark('principles guiding', 'queue'); await f.mark('CQRS design', 'underline'); await f.mark('latency and availability', 'highlight');
  const before = await f.raw('materials.marks.list', f.id);
  await f.review(AFTER);
  const after = await f.raw('materials.marks.list', f.id);
  assert.notEqual(after.revision, before.revision, 'the review changed the revision');
  assert.deepEqual(quotes(after), ['queue:principles guiding', 'underline:CQRS design'], 'read back through the new text');
  const saved = await f.raw('materials.marks.save', { ...f.id, selection: await f.select('read model'), style: 'bold' });
  assert.equal(saved.status, 'saved');
  const list = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(quotes({ items: list.items.filter(item => item.status === 'resolved') }), ['bold:read model', 'queue:principles guiding', 'underline:CQRS design'], 'nothing was wiped');
  const stale = [...list.items.filter(item => item.status === 'stale'), ...list.stale.flatMap(entry => entry.items)];
  assert.deepEqual(stale.map(item => item.selection.quote), ['latency and availability'], 'the rewritten passage is kept as a stale mark, not dropped');
  assert.equal(list.queued, 1);
});

test('marks: deleting a mark and clearing 待出题 after the review stick', async t => {
  const f = await fixture(t);
  await f.mark('principles guiding', 'queue'); await f.mark('CQRS design', 'underline');
  await f.review(AFTER);
  const listed = await f.raw('materials.marks.list', f.id);
  const underline = listed.items.find(item => item.style === 'underline');
  const gone = await f.raw('materials.marks.delete', { ...f.id, ids: [underline.id] });
  assert.equal(gone.deleted, 1);
  const cleared = await f.raw('materials.marks.delete', { ...f.id, style: 'queue' });
  assert.equal(cleared.deleted, 1, 'the whole 待出题 list');
  const after = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(after.items, [], 'they do not come back on refresh');
  assert.equal(after.queued, 0);
});

test('marks: a stale mark of the rewritten passage can be cleared after the review', async t => {
  const f = await fixture(t);
  await f.mark('latency and availability', 'highlight'); await f.mark('CQRS design', 'underline');
  await f.review(AFTER);
  await f.raw('materials.marks.save', { ...f.id, selection: await f.select('read model'), style: 'bold' });
  const cleared = await f.raw('materials.marks.delete', { ...f.id, stale: true });
  assert.equal(cleared.deleted, 1);
  const list = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(quotes(list), ['bold:read model', 'underline:CQRS design']);
  assert.deepEqual(list.stale, []);
});

test('today re-read: marks made before the review are still offered from the new text', async t => {
  const f = await fixture(t);
  await f.mark('CQRS design', 'highlight');
  await f.review(AFTER);
  const state = await f.store.read();
  const found = currentMarks({ sources: state.sources, documents: state.documents || [] });
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].items.map(item => item.quote), ['CQRS design']);
  assert.equal(found[0].revision, (await f.raw('materials.marks.list', f.id)).revision);
});

test('today re-read: a mark made before the review can be marked as re-read afterwards', async t => {
  const f = await fixture(t);
  await f.mark('CQRS design', 'highlight');
  await f.review(AFTER);
  const state = await f.store.read();
  const [entry] = currentMarks({ sources: state.sources, documents: state.documents || [] });
  const seen = await f.raw('materials.marks.seen', { sourceId: entry.items[0].sourceId, revision: entry.revision, id: entry.items[0].id });
  assert.equal(seen.status, 'saved');
  assert.ok((await f.raw('materials.marks.list', f.id)).items[0].rereadAt);
});

test('notes: the first note saved after the review keeps every earlier note that still stands, and deleting one sticks', async t => {
  const f = await fixture(t);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('CQRS design'), nodes: [node('n1')] });
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('latency and availability'), nodes: [node('n2')] });
  await f.review(AFTER);
  const saved = await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('principles guiding'), nodes: [node('n3')] });
  assert.equal(saved.status, 'saved');
  const list = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(list.items.filter(item => item.status === 'resolved').map(item => item.id).sort(), ['n1', 'n3'], 'n1 stands, n2 was rewritten');
  const kept = [...list.items.filter(item => item.status !== 'resolved').map(item => item.id), ...list.stale.flatMap(entry => entry.threads.flatMap(thread => thread.ids))];
  assert.deepEqual(kept, ['n2'], 'the rewritten passage keeps its note as a stale one');
  const gone = await f.raw('materials.annotation.delete', { ...f.id, ids: ['n1'] });
  assert.equal(gone.deleted, 1);
  assert.deepEqual((await f.raw('materials.annotation.list', f.id)).items.filter(item => item.status === 'resolved').map(item => item.id), ['n3']);
});

test('notes: a note deleted after the review does not come back when nothing new was saved', async t => {
  const f = await fixture(t);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('CQRS design'), nodes: [node('n1')] });
  await f.review(AFTER);
  const gone = await f.raw('materials.annotation.delete', { ...f.id, ids: ['n1'] });
  assert.equal(gone.deleted, 1);
  assert.equal((await f.raw('materials.annotation.list', f.id)).items.length, 0);
});

test('notes: restoring a deleted note after the review keeps the others', async t => {
  const f = await fixture(t);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('CQRS design'), nodes: [node('n1')] });
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('principles guiding'), nodes: [node('n3')] });
  await f.review(AFTER);
  const [first] = (await f.raw('materials.annotation.delete', { ...f.id, ids: ['n3'] })).removed;
  const restored = await f.raw('materials.annotation.save', { ...f.id, restore: [first] });
  assert.equal(restored.saved, 1);
  assert.deepEqual((await f.raw('materials.annotation.list', f.id)).items.map(item => item.id).sort(), ['n1', 'n3']);
});

test('translations: words translated before the review are reused for free, and the earlier ones are kept', async t => {
  const f = await fixture(t);
  const first = await f.raw('materials.translation.translate', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  assert.equal(first.status, 'done');
  const calls = model.calls;
  await f.review(AFTER);
  const shown = await f.raw('materials.translation.list', f.id);
  assert.equal(shown.items.length, 2, 'A and C are still translated, before anything is written');
  assert.deepEqual(shown.stale.map(entry => entry.count), [1], 'and the reader is told the translation of the rewritten paragraph is not applied');
  const plan = await f.raw('materials.translation.plan', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  assert.equal(plan.counts.done + plan.counts.reuse, 2, 'A and C are the same words as before: already translated, no new call');
  assert.equal(plan.counts.todo, 2, 'the new first line and the rewritten paragraph');
  const second = await f.raw('materials.translation.translate', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  assert.equal(second.status, 'done');
  assert.equal(model.calls, calls + 1, 'only the two new passages are sent, together');
  const list = await f.raw('materials.translation.list', f.id);
  assert.equal(list.items.length, 4);
});

test('translations: the first translation after the review does not erase the older ones that still stand', async t => {
  const f = await fixture(t);
  await f.raw('materials.translation.translate', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  await f.review(AFTER);
  const one = await f.raw('materials.translation.translate', { ...f.id, passages: [{ sourceId: 'rec-1', text: 'Preface line added by the review.' }] });
  assert.equal(one.status, 'done');
  const list = await f.raw('materials.translation.list', f.id);
  const words = list.items.map(item => item.quote.slice(0, 12)).sort();
  assert.ok(words.includes('Architecture') && words.includes('A CQRS desig'), `A and C are still translated: ${words.join(' | ')}`);
  assert.ok(words.includes('Preface line'), 'and the new one too');
});
