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
import { textHash } from '../lib/passage-translation.js';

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

async function fixture(t, before = BEFORE) {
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
  await store.update(state => { state.sources.push({ id: 'rec-1', title: 'Lecture 3 (audio)', text: before, createdAt: '2026-10-01T08:00:00.000Z' }); });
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

/* ---- a stale item beside a new one on the same place (FU-materials M1-M3) ----
   The review corrects "teh" to "the": the underlined words keep their offsets but are no longer the same words, so the old mark cannot be re-anchored and is kept as
   a stale one. Marking the corrected words must make a NEW mark: a stale item never answers for a live one (save, delete, limits, 重读) and a live one never for a
   stale one, whatever they share (the position-derived id and key). */
const TYPO = 'Architecture includes teh principles guiding a system.\n\nA CQRS design separates the read model.';
const FIXED = TYPO.replace('teh', 'the');
const staleOf = list => list.items.filter(item => item.status === 'stale');
const liveOf = list => list.items.filter(item => item.status === 'resolved');
/** What the merged code stores for a stale mark of a rewritten transcript: it keeps its position-based id and key inside the current revision's record. */
const mergedStaleMark = (style, quote = 'teh principles', start = 22) => ({ id: `${style}|rec-1|${start}|${start + quote.length}`, key: `rec-1|${start}|${start + quote.length}`, style, sourceId: 'rec-1',
  start, end: start + quote.length, hash: textHash(quote), quote, prefix: 'Architecture includes ', suffix: ' guiding a system.', at: '2026-11-29T13:03:27.580Z' });
const mergedStaleNote = (id, quote = 'teh principles', start = 22) => ({ id, key: `rec-1|${start}|${start + quote.length}`, sourceId: 'rec-1', start, end: start + quote.length, hash: textHash(quote), quote,
  prefix: 'Architecture includes ', suffix: ' guiding a system.', parentId: null, question: `Q ${id}`, answer: `A ${id}`, language: 'English', at: '2026-11-29T13:03:27.706Z', updatedAt: '2026-11-29T13:03:27.706Z' });

test('marks: the corrected words can be marked again after the review, and the stale mark of the typo stays apart from the new one', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'underline');
  await f.review(FIXED);
  const again = await f.raw('materials.marks.save', { ...f.id, selection: await f.select('the principles'), style: 'underline' });
  assert.equal(again.status, 'saved', 'the typo mark does not stand in for a mark of the corrected words');
  assert.equal(again.item.status, 'resolved');
  assert.equal(again.item.selection.quote, 'the principles');
  const list = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(liveOf(list).map(item => item.selection.quote), ['the principles']);
  assert.deepEqual(staleOf(list).map(item => item.selection.quote), ['teh principles'], 'the old mark is still listed, as a stale one');
  assert.equal(new Set(list.items.map(item => item.id)).size, 2, 'two marks, two ids');
  assert.notEqual(staleOf(list)[0].key, liveOf(list)[0].key, 'and two keys, so nothing that groups by key mixes them');
  assert.equal((await f.raw('materials.marks.save', { ...f.id, selection: await f.select('the principles'), style: 'underline' })).status, 'unchanged', 'the same stroke twice is still one mark');
});

test('marks: deleting the new mark leaves the stale one, and clearing the stale one leaves the new one', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'underline');
  await f.review(FIXED);
  await f.mark('the principles', 'underline');
  const list = await f.raw('materials.marks.list', f.id);
  const [live] = liveOf(list), [stale] = staleOf(list);
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, ids: [live.id] })).deleted, 1);
  assert.deepEqual(staleOf(await f.raw('materials.marks.list', f.id)).map(item => item.selection.quote), ['teh principles'], 'the stale mark was not deleted with it');
  await f.mark('the principles', 'underline');
  const cleared = await f.raw('materials.marks.delete', { ...f.id, ids: [stale.id], stale: true });
  assert.equal(cleared.deleted, 1);
  const after = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(after.items.map(item => [item.status, item.selection.quote]), [['resolved', 'the principles']], 'only the stale one went');
  assert.deepEqual(after.stale, []);
});

test('marks: removing a stale mark by the id the list gave it, without stale:true, removes that one only (the terminal reader does this)', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'underline');
  await f.review(FIXED);
  await f.mark('the principles', 'underline');
  const [stale] = staleOf(await f.raw('materials.marks.list', f.id));
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, ids: [stale.id] })).deleted, 1);
  assert.deepEqual((await f.raw('materials.marks.list', f.id)).items.map(item => [item.status, item.selection.quote]), [['resolved', 'the principles']]);
});

test('marks: after a second review two stale marks sit at one position; each has its own id, and clearing one leaves the other', async t => {
  const THIRD = FIXED.replace('the principles', 'thy principles');
  for (const carried of [false, true]) {
    const f = await fixture(t, TYPO);
    await f.mark('teh principles', 'underline');
    await f.review(FIXED);
    await f.mark('the principles', 'underline');
    await f.review(THIRD);
    // carried: a new mark was saved on the third text, so the record is this revision's and the stale ones are in `items`; else they are in `stale`
    // until the first write (the delete below) carries the record forward. The page shows both lists as one.
    if (carried) await f.mark('thy principles', 'underline');
    const staleMarks = list => [...staleOf(list), ...list.stale.flatMap(entry => entry.items)];
    const quoteOf = item => item.selection?.quote ?? item.quote;
    const before = staleMarks(await f.raw('materials.marks.list', f.id));
    assert.deepEqual(before.map(quoteOf).sort(), ['teh principles', 'the principles'], `carried ${carried}: both stale marks are listed`);
    assert.equal(new Set(before.map(item => item.id)).size, 2, `carried ${carried}: two stale marks, two ids (the page shows one row per id)`);
    assert.equal(new Set(before.map(item => item.key)).size, 2, `carried ${carried}: and two keys`);
    const one = before.find(item => quoteOf(item) === 'teh principles');
    assert.equal((await f.raw('materials.marks.delete', { ...f.id, ids: [one.id], ...(carried ? {} : { stale: true }) })).deleted, 1, `carried ${carried}: its listed id names one mark`);
    assert.deepEqual(staleMarks(await f.raw('materials.marks.list', f.id)).map(quoteOf), ['the principles'], `carried ${carried}: the other stale mark is still there`);
  }
});

test('marks: clearing by style, by passage or all takes the live marks only; a stale one is cleared as a stale one', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'queue'); await f.mark('teh principles', 'underline');
  await f.review(FIXED);
  await f.mark('the principles', 'queue'); await f.mark('the principles', 'underline');
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, style: 'queue' })).deleted, 1, 'the whole 待出题 list is the live one');
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, selection: await f.select('the principles') })).deleted, 1, 'the passage as it stands now');
  const list = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(liveOf(list), []);
  assert.deepEqual(staleOf(list).map(item => `${item.style}:${item.selection.quote}`).sort(), ['queue:teh principles', 'underline:teh principles']);
  await f.mark('the principles', 'bold');
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, all: true })).deleted, 1);
  assert.equal(staleOf(await f.raw('materials.marks.list', f.id)).length, 2, 'all: true is every mark of the text as it stands');
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, stale: true })).deleted, 2);
  assert.deepEqual((await f.raw('materials.marks.list', f.id)).items, []);
});

test('marks: 已重读 on the new mark does not touch the stale one with the same position', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'highlight');
  await f.review(FIXED);
  await f.mark('the principles', 'highlight');
  const [live] = liveOf(await f.raw('materials.marks.list', f.id));
  const seen = await f.raw('materials.marks.seen', { ...f.id, id: live.id });
  assert.equal(seen.status, 'saved');
  const list = await f.raw('materials.marks.list', f.id);
  assert.ok(liveOf(list)[0].rereadAt, 'the new mark was marked as re-read');
  assert.equal(staleOf(list)[0].rereadAt, undefined, 'the stale one was not');
});

test('marks: stale 待出题 passages are not in the waiting list and do not fill it', async t => {
  const lines = Array.from({ length: 41 }, (_, index) => `Line ${index + 1} says teh rule number ${index + 1} holds.`);
  const before = lines.join('\n\n'), after = before.replaceAll('teh rule', 'the rule');
  const f = await fixture(t, before);
  for (let index = 0; index < 40; index += 1) await f.mark(`teh rule number ${index + 1} holds`, 'queue');
  assert.equal((await f.raw('materials.marks.save', { ...f.id, selection: await f.select('teh rule number 41 holds'), style: 'queue' })).status, 'queue-full', 'the list is full while the 40 stand');
  await f.review(after);
  const stale = await f.raw('materials.marks.list', f.id);
  assert.equal(stale.stale.flatMap(entry => entry.items).filter(item => item.style === 'queue').length, 40, 'before any write the old passages are only listed as stale');
  assert.equal(stale.queued, 0, 'and none of them is waiting for a question');
  const saved = await f.raw('materials.marks.save', { ...f.id, selection: await f.select('the rule number 41 holds'), style: 'queue' });
  assert.equal(saved.status, 'saved', 'the stale ones do not use up the 40');
  const list = await f.raw('materials.marks.list', f.id);
  assert.equal(list.queued, 1);
  assert.equal(staleOf(list).length, 40, 'they are still listed, as stale marks');
  assert.equal(liveOf(list).length, list.count, 'one count for one fact: count is the marks that stand');
});

test('marks: starting 一次性出题 takes the waiting passages that stand and leaves the stale ones listed', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'queue'); await f.mark('CQRS design', 'queue');
  await f.review(FIXED);
  await f.mark('the principles', 'queue');
  // The reader's run: the waiting list is the queue marks that stand (what queued counts), and once the run has started it removes exactly those by id.
  const list = await f.raw('materials.marks.list', f.id);
  const waiting = liveOf(list).filter(item => item.style === 'queue');
  assert.deepEqual(waiting.map(item => item.selection.quote), ['the principles', 'CQRS design'], 'the passage whose words are gone is not asked about');
  assert.equal(list.queued, waiting.length, 'the number the list gives is the number the reader shows');
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, ids: waiting.map(item => item.id) })).deleted, 2);
  const after = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(after.items.map(item => [item.status, item.style, item.selection.quote]), [['stale', 'queue', 'teh principles']]);
  assert.equal(after.queued, 0);
});

test('marks and notes: a second review moves the new mark and note with the text and keeps the stale ones apart', async t => {
  const f = await fixture(t, TYPO);
  await f.mark('teh principles', 'underline');
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('teh principles'), nodes: [node('n1')] });
  await f.review(FIXED);
  await f.mark('the principles', 'underline');
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n2')] });
  await f.review(`A line the second review adds.

${FIXED}`);
  const marks = await f.raw('materials.marks.list', f.id), notes = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(marks.items.map(item => [item.status, item.selection.quote]), [['resolved', 'the principles']], 'the mark that stands moved with the text');
  assert.deepEqual(marks.stale.flatMap(entry => entry.items.map(item => item.selection.quote)), ['teh principles'], 'the stale one is listed once');
  assert.deepEqual(notes.items.map(item => item.id), ['n2']);
  assert.deepEqual(notes.stale.flatMap(entry => entry.threads.flatMap(thread => thread.ids)), ['n1']);
  assert.equal((await f.raw('materials.marks.save', { ...f.id, selection: await f.select('the principles'), style: 'underline' })).status, 'unchanged', 'the moved mark is the one that answers for the passage');
  const written = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(written.items.map(item => [item.status, item.selection.quote]).sort(), [['resolved', 'the principles'], ['stale', 'teh principles']], 'and the same after the record was carried');
});

test('marks: a record stored by the merged code (stale marks under their position ids) still loads, stays stale, and no new mark is confused with it', async t => {
  const f = await fixture(t, TYPO);
  await f.review(FIXED);
  const { revision } = await f.raw('materials.marks.list', f.id);
  // Exactly what 3a95a4a99 writes: the carried record under the current revision, the unresolved marks in it with the ids and keys they were made with.
  await f.store.update(state => { state.sources[0].marks = { revision, updatedAt: '2026-11-29T13:03:27.802Z', items: [mergedStaleMark('underline'), mergedStaleMark('queue')] }; });
  const listed = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(listed.items.map(item => [item.status, item.style, item.selection.quote]), [['stale', 'underline', 'teh principles'], ['stale', 'queue', 'teh principles']], 'listed once each, as stale marks');
  assert.equal(listed.queued, 0);
  const saved = await f.raw('materials.marks.save', { ...f.id, selection: await f.select('the principles'), style: 'underline' });
  assert.equal(saved.status, 'saved');
  const stored = (await f.store.read()).sources[0].marks.items;
  assert.equal(stored.length, 3, 'nothing was lost or duplicated in the stored record');
  assert.deepEqual(stored.filter(item => item.quote === 'teh principles').map(item => item.style), ['underline', 'queue'], 'the stored stale marks are as they were');
  const after = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(liveOf(after).map(item => item.selection.quote), ['the principles']);
  assert.equal(staleOf(after).length, 2);
  assert.equal((await f.raw('materials.marks.delete', { ...f.id, stale: true })).deleted, 2);
  const left = await f.raw('materials.marks.list', f.id);
  assert.deepEqual(left.items.map(item => [item.status, item.selection.quote]), [['resolved', 'the principles']]);
});

test('notes: a new note on the corrected words is its own thread, apart from the stale note of the typo', async t => {
  const f = await fixture(t, TYPO);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('teh principles'), nodes: [node('n1')] });
  await f.review(FIXED);
  const saved = await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n2')] });
  assert.equal(saved.status, 'saved');
  assert.deepEqual(saved.items.map(item => [item.id, item.status]), [['n2', 'resolved']], 'the reply is the thread of the corrected words only');
  const list = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(list.items.map(item => [item.id, item.status, item.selection.quote]), [['n2', 'resolved', 'the principles']], 'the notes that stand');
  assert.deepEqual(list.stale.map(entry => entry.threads.map(thread => [thread.ids, thread.quote])), [[[['n1'], 'teh principles']]], 'and the stale one, in the list the reader draws');
  assert.notEqual(list.stale[0].threads[0].key, list.items[0].key, 'two threads, two keys');
  const own = await f.raw('materials.annotation.list', { ...f.id, selection: await f.select('the principles') });
  assert.deepEqual(own.items.map(item => item.id), ['n2'], 'asking for the passage gives the notes that stand on it');
  // a follow-up answer to the new note stays in the new thread
  const follow = await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n3', { parentId: 'n2' })] });
  assert.deepEqual(follow.items.map(item => item.id).sort(), ['n2', 'n3']);
});

test('notes: deleting the new thread by its passage keeps the stale note, and clearing the stale note keeps the new thread', async t => {
  const f = await fixture(t, TYPO);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('teh principles'), nodes: [node('n1')] });
  await f.review(FIXED);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n2')] });
  const gone = await f.raw('materials.annotation.delete', { ...f.id, selection: await f.select('the principles') });
  assert.deepEqual(gone.removed.map(item => item.id), ['n2'], 'by the passage it stands on');
  const left = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(left.items, []);
  assert.deepEqual(left.stale.flatMap(entry => entry.threads.flatMap(thread => thread.ids)), ['n1'], 'the stale note is still listed');
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n4')] });
  const cleared = await f.raw('materials.annotation.delete', { ...f.id, stale: true });
  assert.equal(cleared.deleted, 1);
  const end = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(end.items.map(item => [item.id, item.status]), [['n4', 'resolved']]);
  assert.deepEqual(end.stale, []);
});

test('notes: the list says the same before the record is carried forward and after', async t => {
  const f = await fixture(t, TYPO);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('teh principles'), nodes: [node('n1')] });
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('CQRS design'), nodes: [node('n9')] });
  await f.review(FIXED);
  const shape = list => [list.items.map(item => item.id), list.stale.flatMap(entry => entry.threads.flatMap(thread => thread.ids)), list.count];
  const before = shape(await f.raw('materials.annotation.list', f.id));
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('read model'), nodes: [node('n5')] });
  const after = shape(await f.raw('materials.annotation.list', f.id));
  assert.deepEqual(before, [['n9'], ['n1'], 1]);
  assert.deepEqual(after, [['n9', 'n5'], ['n1'], 2]);
});

test('notes: a stale note of the current record is listed with the stale ones, so the reader shows it, and one dismiss removes it alone', async t => {
  const f = await fixture(t, TYPO);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('teh principles'), nodes: [node('n1')] });
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('CQRS design'), nodes: [node('n9')] });
  await f.review(FIXED);
  await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n2')] });
  const list = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(list.stale.flatMap(entry => entry.threads.flatMap(thread => thread.ids)), ['n1'], 'the reader draws its 原文已更新 list from stale, which names the typo note');
  assert.deepEqual(list.stale.map(entry => entry.count), [1]);
  const cleared = await f.raw('materials.annotation.delete', { ...f.id, ids: ['n1'], stale: true });
  assert.equal(cleared.deleted, 1);
  const after = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(after.items.map(item => [item.id, item.status]).sort(), [['n2', 'resolved'], ['n9', 'resolved']]);
  assert.deepEqual(after.stale, []);
  assert.equal((await f.raw('materials.annotation.delete', { ...f.id, ids: ['n2'], stale: true })).deleted, 0, 'stale:true never removes a note that stands');
});

test('notes: a record stored by the merged code (stale notes under the position key) still loads, stays stale, and a new note does not join its thread', async t => {
  const f = await fixture(t, TYPO);
  await f.review(FIXED);
  const { revision } = await f.raw('materials.annotation.list', f.id);
  await f.store.update(state => { state.sources[0].annotations = { revision, updatedAt: '2026-11-29T13:03:27.850Z', items: [mergedStaleNote('n1'), { ...mergedStaleNote('n1b'), parentId: 'n1' }] }; });
  const listed = await f.raw('materials.annotation.list', f.id);
  assert.deepEqual(listed.items, [], 'no note stands');
  assert.deepEqual(listed.stale.flatMap(entry => entry.threads.flatMap(thread => thread.ids)), ['n1', 'n1b'], 'both are listed to be cleared');
  const saved = await f.raw('materials.annotation.save', { ...f.id, selection: await f.select('the principles'), nodes: [node('n2')] });
  assert.equal(saved.status, 'saved');
  assert.deepEqual(saved.items.map(item => item.id), ['n2']);
  assert.deepEqual((await f.store.read()).sources[0].annotations.items.map(item => item.id), ['n1', 'n1b', 'n2'], 'nothing lost, nothing duplicated');
  assert.equal((await f.raw('materials.annotation.delete', { ...f.id, ids: ['n1'], stale: true })).deleted, 2, 'a stale note goes with its own answers');
  assert.deepEqual((await f.raw('materials.annotation.list', f.id)).items.map(item => item.id), ['n2']);
});

/* ---- the translations the review dropped (FU M4) ---- */
const countOf = list => list.stale.reduce((total, entry) => total + entry.count, 0);

test('translations: the panel still says how many paragraphs were not applied after the first new translation', async t => {
  const f = await fixture(t);
  await f.raw('materials.translation.translate', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  await f.review(AFTER);
  assert.equal(countOf(await f.raw('materials.translation.list', f.id)), 1, 'told as soon as the text was rewritten');
  const one = await f.raw('materials.translation.translate', { ...f.id, passages: [{ sourceId: 'rec-1', text: 'Preface line added by the review.' }] });
  assert.equal(one.status, 'done');
  const list = await f.raw('materials.translation.list', f.id);
  assert.equal(countOf(list), 1, 'and still told after the learner translated something');
  assert.equal(list.items.length, 3, 'the dropped paragraph is not one of the translations of this text: A, C and the new first line');
  assert.ok(!list.items.some(item => item.quote.startsWith('Quality attributes')), 'its words are not in the text any more');
});

test('translations: a paragraph the review dropped gets its translation back when a later review puts the old words back, with no model call', async t => {
  const f = await fixture(t);
  await f.raw('materials.translation.translate', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  await f.review(AFTER);
  await f.raw('materials.translation.translate', { ...f.id, passages: [{ sourceId: 'rec-1', text: 'Preface line added by the review.' }] });
  const calls = model.calls;
  await f.review(BEFORE);
  const list = await f.raw('materials.translation.list', f.id);
  assert.deepEqual(list.items.map(item => item.quote.slice(0, 12)).sort(), ['A CQRS desig', 'Architecture', 'Quality attr'], 'the three paragraphs of the text, translated');
  assert.equal(countOf(list), 1, 'the new first line is the one that is not applied now');
  assert.equal(model.calls, calls, 'nothing was sent to the model');
});

test('translations: deleting all of the translations of the text does not delete, or lose count of, the dropped ones', async t => {
  const f = await fixture(t);
  await f.raw('materials.translation.translate', { ...f.id, scope: { sourceIds: ['rec-1'] } });
  await f.review(AFTER);
  const gone = await f.raw('materials.translation.delete', { ...f.id, all: true });
  assert.equal(gone.deleted, 2, 'A and C');
  const restored = await f.raw('materials.translation.save', { ...f.id, restore: gone.removed });
  assert.equal(restored.saved, 2, 'they can be put back');
  const list = await f.raw('materials.translation.list', f.id);
  assert.equal(list.items.length, 2);
  assert.equal(countOf(list), 1);
});
