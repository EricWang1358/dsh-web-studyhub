/* materials.annotation.*: the questions and answers a learner kept about a passage (the reader's 批注).

   Kept the way a translation is: per document REVISION, beside the document's own records, on the version of a stored document
   or, for a document with no record, on the first source of the document the 资料 page shows (`annotations: { revision, updatedAt,
   items }`, an optional field an older release leaves alone). A new revision never inherits them: the old ones are listed as stale
   (their passages and first questions are shown, they are not applied) and can be cleared. Nothing here writes a text, a source id,
   a page number, a selection, a citation or a card link; the pure rules (limits, nodes, threads) are lib/annotation.js.

   An item is one answered node, anchored to the passage it is about by source and stored offsets, and checked against the stored
   text: only a passage the document holds is ever kept. The question and the answer are untrusted data, kept as text. */
import { ANNOTATION_LIMITS, checkThread, normalizeNode, passageKey, sameNode, textHash, viewOf } from '../../annotation.js';
import { holderOf, unitOf } from './outline-operations.js';
import { reanchorPosition } from './positions.js';
import { standsAt, staleName } from './stale-identity.js';

const clone = value => structuredClone(value);
const iso = () => new Date().toISOString();
const text = value => typeof value === 'string' ? value : '';
const WHY = { stale: 'The document changed since this passage was selected; select it again.', ambiguous: 'The passage appears more than once; select a little more around it.',
  missing: 'The passage is not in this document.' };

export function createAnnotationHandlers({ read, update, findDocument, versionOf, empty, resolveSelection }) {
  const targetOf = (state, args) => {
    const document = findDocument(state, args), version = versionOf(document, document.legacy ? undefined : args.revision), unit = unitOf(state, document, version);
    if (document.legacy && args.revision && ![unit.revision, version.revision].includes(args.revision)) throw new Error('Material document revision not found');
    return { document, version, unit };
  };
  /** The document, revision and source a call is about: given outright, or the ones of its selection. */
  const identityOf = args => ({ ...args, documentId: args.documentId || args.selection?.documentId, revision: args.revision || args.selection?.revision, sourceId: args.sourceId || args.selection?.sourceId });
  const recordsOf = (state, unit) => unit.sourceIds.map(id => state.sources.find(source => source.id === id)).filter(Boolean);
  /** Whether a stored note of this unit is live (its words are where it says) or stale. Only live notes make a thread, count against the limits or answer for a passage (stale-identity.js). */
  const standsIn = (state, unit) => { const texts = new Map(recordsOf(state, unit).map(record => [record.id, record.text])); return item => standsAt(item, texts.get(item.sourceId)); };
  const currentOf = (state, unit) => { const kept = holderOf(state, unit)?.annotations; return kept?.revision === unit.revision ? kept : null; };
  /** What other revisions of the same document kept (excluding items already re-anchored onto the active revision). */
  const otherRecords = (state, document, unit, activeIds = new Set()) => {
    const seen = new Set(activeIds);
    const takeUnmatched = items => {
      const out = [];
      for (const item of items || []) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        out.push(item);
      }
      return out;
    };
    if (!document.legacy) {
      const versions = [...(state.documents.find(item => item.id === document.id)?.versions || [])]
        .filter(version => version.revision !== unit.revision && version.annotations?.items?.length)
        .reverse();
      return versions.map(version => {
        const items = takeUnmatched(version.annotations.items);
        return items.length ? { revision: version.revision, items, savedAt: version.annotations.updatedAt } : null;
      }).filter(Boolean).reverse();
    }
    const held = holderOf(state, unit)?.annotations;
    if (!held || held.revision === unit.revision || !held.items?.length) return [];
    const items = takeUnmatched(held.items);
    return items.length ? [{ revision: held.revision, items, savedAt: held.updatedAt }] : [];
  };
  /** The thread an item belongs to: its passage (key) AND the words it was made on (hash). A stale thread and a live one made on the corrected words share the key, never the hash. */
  const threadOf = item => `${item.key}|${item.hash}`;
  /** Where each item of another revision stands in the current text: `migrated` (a thread whose passage is still there, re-anchored) and `unresolved` (the passage was rewritten). */
  const reanchorItems = (records, unit, held) => {
    const migrated = [], unresolved = [];
    if (!held?.items?.length || held.revision === unit.revision) return { migrated, unresolved };
    const groups = new Map();
    for (const item of held.items) {
      const list = groups.get(threadOf(item)) || groups.set(threadOf(item), []).get(threadOf(item));
      list.push(item);
    }
    for (const group of groups.values()) {
      const sample = group[0];
      const resolved = reanchorPosition(records, { quote: sample.quote, prefix: sample.prefix, suffix: sample.suffix, page: sample.page, sourceId: sample.sourceId, revision: held.revision, revalidate: true }, { documentId: unit.id, revision: unit.revision });
      const sel = resolved.status === 'resolved' ? resolved.selection : null, src = sel && records.find(record => record.id === sel.sourceId);
      if (!src) { unresolved.push(...group); continue; }
      const slice = src.text.slice(sel.start, sel.end), key = passageKey(sel), hash = textHash(slice);
      for (const item of group) {
        migrated.push({ ...item, key, sourceId: sel.sourceId, start: sel.start, end: sel.end, hash, quote: slice.slice(0, ANNOTATION_LIMITS.quote),
          prefix: (sel.prefix || '').slice(0, ANNOTATION_LIMITS.context), suffix: (sel.suffix || '').slice(0, ANNOTATION_LIMITS.context), ...(sel.page ? { page: sel.page } : {}) });
      }
    }
    return { migrated, unresolved };
  };
  const reanchorLegacyItems = (records, unit, held) => reanchorItems(records, unit, held).migrated;
  /** Before a write to a document with no record whose text was rewritten: its 批注 of the earlier revision become the current revision's record; those of a rewritten passage stay as stale ones. */
  const carryForward = (state, unit) => {
    if (!unit.legacy) return;
    const holder = holderOf(state, unit), held = holder?.annotations;
    if (!held?.items?.length || held.revision === unit.revision) return;
    const { migrated, unresolved } = reanchorItems(recordsOf(state, unit), unit, held);
    holder.annotations = { ...held, revision: unit.revision, items: [...migrated, ...unresolved] };
  };
  const threadsOf = items => {
    const threads = new Map();
    for (const item of items) {
      const thread = threads.get(threadOf(item)) || threads.set(threadOf(item), { key: staleName(threadOf(item)), ids: [], quote: item.quote.slice(0, 200), question: '', answer: '', nodes: 0, stale: true }).get(threadOf(item));
      thread.nodes += 1;
      thread.ids.push(item.id);
      if (!item.parentId) {
        thread.question = item.label || item.question;
        thread.answer = item.answer || '';
      } else if (!thread.answer && item.answer) {
        thread.answer = item.answer;
      }
    }
    return [...threads.values()];
  };
  const limits = { items: ANNOTATION_LIMITS.items, thread: ANNOTATION_LIMITS.thread, depth: ANNOTATION_LIMITS.depth };
  const clip = (value, size) => text(value).slice(0, size);

  /** A node kept as an item: where it is anchored (the resolved passage) and what was asked and answered. */
  const itemOf = (node, anchor, prior) => {
    const now = iso();
    return { id: node.id, key: anchor.key, sourceId: anchor.sourceId, start: anchor.start, end: anchor.end, hash: anchor.hash, quote: anchor.quote, prefix: anchor.prefix, suffix: anchor.suffix,
      ...(anchor.page ? { page: anchor.page } : {}), parentId: node.parentId, question: node.question, ...(node.term ? { term: node.term } : {}), ...(node.label ? { label: node.label } : {}),
      answer: node.answer, ...(node.language ? { language: node.language } : {}), ...(node.kind ? { kind: node.kind } : {}), at: prior?.at ?? now, updatedAt: now };
  };
  const recordFor = (state, unit) => {
    const holder = holderOf(state, unit);
    if (!holder) throw new Error('Material document revision not found');
    return holder.annotations?.revision === unit.revision ? holder.annotations : (holder.annotations = { revision: unit.revision, items: [] });
  };
  const fullMessage = () => `This document revision already keeps ${ANNOTATION_LIMITS.items} questions and answers. Delete some annotations to keep more.`;

  return {
    'materials.annotation.list': async args => {
      const state = empty(await read()), { document, unit } = targetOf(state, identityOf(args)), records = recordsOf(state, unit);
      const order = new Map(records.map((record, index) => [record.id, index])), stands = standsIn(state, unit);
      const wanted = args.selection && Number.isInteger(args.selection.start) && Number.isInteger(args.selection.end) && args.selection.sourceId ? passageKey(args.selection) : '';
      const held = holderOf(state, unit)?.annotations;
      const kept = currentOf(state, unit)?.items || (document.legacy ? reanchorLegacyItems(records, unit, held) : []);
      const activeIds = new Set(kept.map(item => item.id));
      // `items` are the notes that stand; the ones whose passage was rewritten are listed once, in `stale` (where the reader draws them), as before the record was carried forward.
      const items = kept.filter(item => stands(item) && (!wanted || item.key === wanted))
        .sort((a, b) => (order.get(a.sourceId) ?? 0) - (order.get(b.sourceId) ?? 0) || a.start - b.start || a.end - b.end || String(a.at).localeCompare(String(b.at)))
        .map(item => viewOf(item, true));
      // What the reader lists as 原文已更新: the notes of other revisions, and the notes of this one whose passage was rewritten (a transcript carried forward keeps them in its record).
      const gone = kept.filter(item => !stands(item)), saved = currentOf(state, unit)?.updatedAt;
      const stale = [...otherRecords(state, document, unit, activeIds), ...(gone.length ? [{ revision: unit.revision, items: gone, savedAt: saved }] : [])]
        .map(record => ({ revision: record.revision, count: record.items.length, savedAt: record.savedAt, threads: threadsOf(record.items).slice(0, ANNOTATION_LIMITS.stale) }));
      return { documentId: unit.id, revision: unit.revision, items, count: kept.length - gone.length, stale, limits };
    },

    'materials.annotation.save': async args => {
      if (Array.isArray(args.restore)) {
        return update(state => {
          const own = empty(state), { unit } = targetOf(own, identityOf(args)), byId = new Map(recordsOf(own, unit).map(record => [record.id, record.text]));
          carryForward(own, unit);
          const record = recordFor(own, unit), added = [], groups = new Map(), stands = standsIn(own, unit);
          for (const raw of args.restore) {
            const source = byId.get(raw?.sourceId);
            if (source === undefined || !Number.isInteger(raw.start) || !Number.isInteger(raw.end) || textHash(source.slice(raw.start, raw.end)) !== raw.hash)
              throw new Error('A restored annotation does not match the text of this document');
            if (record.items.some(item => item.id === raw.id)) continue;
            const key = passageKey(raw), group = groups.get(key) || groups.set(key, { raws: new Map(), nodes: [] }).get(key);
            group.raws.set(raw.id, raw); group.nodes.push(normalizeNode(raw));
          }
          // A thread comes back whole: its answers are checked together, parents first.
          for (const [key, group] of groups) {
            const checked = checkThread(record.items.filter(item => item.key === key && stands(item)), group.nodes);
            if (!checked.ok) throw new Error('A restored annotation does not fit its thread');
            for (const node of checked.nodes) {
              const raw = group.raws.get(node.id);
              added.push(itemOf(node, { key, sourceId: raw.sourceId, start: raw.start, end: raw.end, hash: raw.hash, quote: clip(raw.quote, ANNOTATION_LIMITS.quote), prefix: clip(raw.prefix, ANNOTATION_LIMITS.context),
                suffix: clip(raw.suffix, ANNOTATION_LIMITS.context), page: raw.page }, raw));
            }
          }
          const standing = record.items.filter(stands).length;
          if (standing + added.length > ANNOTATION_LIMITS.items) return { status: 'full', saved: 0, count: standing, limit: ANNOTATION_LIMITS.items, message: fullMessage() };
          record.items.push(...added); if (added.length) record.updatedAt = iso();
          return { status: 'saved', saved: added.length, documentId: unit.id, revision: unit.revision };
        });
      }
      if (!Array.isArray(args.nodes) || !args.nodes.length) throw new Error('Nodes are required');
      if (args.nodes.length > ANNOTATION_LIMITS.thread) throw new Error(`Keep at most ${ANNOTATION_LIMITS.thread} nodes at a time`);
      if (!args.selection || typeof args.selection !== 'object') throw new Error('A selection is required');
      const nodes = args.nodes.map(normalizeNode);
      if (new Set(nodes.map(node => node.id)).size !== nodes.length) throw new Error('Annotation node ids must be different');
      return update(state => {
        const own = empty(state), { unit } = targetOf(own, identityOf(args)), resolved = resolveSelection(own, args.selection);
        carryForward(own, unit);
        if (resolved.status !== 'resolved') return { status: resolved.status, saved: 0, message: resolved.message || WHY[resolved.status] || WHY.missing };
        const selection = resolved.selection, source = own.sources.find(item => item.id === selection.sourceId);
        if (!source || !unit.sourceIds.includes(selection.sourceId) || (!unit.legacy && selection.revision !== unit.revision)) return { status: 'stale', saved: 0, message: WHY.stale };
        const key = passageKey(selection), anchor = { key, sourceId: selection.sourceId, start: selection.start, end: selection.end, hash: textHash(source.text.slice(selection.start, selection.end)),
          quote: clip(source.text.slice(selection.start, selection.end), ANNOTATION_LIMITS.quote), prefix: clip(selection.prefix, ANNOTATION_LIMITS.context), suffix: clip(selection.suffix, ANNOTATION_LIMITS.context), page: selection.page };
        const stands = standsIn(own, unit), every = currentOf(own, unit)?.items || [], kept = every.filter(stands), mine = kept.filter(item => item.key === key);
        // A stale note with the position-based key of this passage is not part of its thread; its id is still taken.
        if (nodes.some(node => every.some(item => item.id === node.id && (item.key !== key || !stands(item))))) throw new Error('This id is already kept for another passage');
        const checked = checkThread(mine, nodes);
        if (!checked.ok) return { status: checked.code, saved: 0, message: checked.message };
        const changes = checked.nodes.filter(node => { const old = mine.find(item => item.id === node.id); return !old || !sameNode(old, node); });
        const added = changes.filter(node => !mine.some(item => item.id === node.id)).length;
        if (kept.length + added > ANNOTATION_LIMITS.items) return { status: 'full', saved: 0, count: kept.length, limit: ANNOTATION_LIMITS.items, message: fullMessage() };
        if (changes.length) {
          const record = recordFor(own, unit);
          for (const node of changes) {
            const at = record.items.findIndex(item => item.id === node.id), item = itemOf(node, anchor, record.items[at]);
            if (at >= 0) record.items[at] = item; else record.items.push(item);
          }
          record.updatedAt = iso();
        }
        const items = (currentOf(own, unit)?.items || []).filter(item => item.key === key && stands(item)).map(item => viewOf(item, true));
        return { status: 'saved', saved: changes.length, unchanged: nodes.length - changes.length, documentId: unit.id, revision: unit.revision, key, items };
      });
    },

    'materials.annotation.delete': async args => {
      const ids = Array.isArray(args.ids) ? new Set(args.ids.filter(id => typeof id === 'string')) : null;
      const key = typeof args.key === 'string' && args.key ? args.key : args.selection && Number.isInteger(args.selection.start) && args.selection.sourceId ? passageKey(args.selection) : '';
      if (!ids && !key && args.all !== true && args.stale !== true) throw new Error('Name the annotations to delete, or pass all:true');
      return update(state => {
        const own = empty(state), { document, unit } = targetOf(own, identityOf(args));
        carryForward(own, unit);
        if (args.stale === true) {
          let deleted = 0;
          const records = recordsOf(own, unit), held = holderOf(own, unit)?.annotations, stands = standsIn(own, unit);
          const activeIds = new Set((currentOf(own, unit)?.items || (document.legacy ? reanchorLegacyItems(records, unit, held) : [])).map(item => item.id));
          const holders = document.legacy ? [holderOf(own, unit)] : (own.documents.find(item => item.id === document.id)?.versions || []);
          for (const holder of holders) {
            if (!holder?.annotations) continue;
            // This revision's own record holds stale notes too (a transcript carried forward keeps those whose passage was rewritten); the ones that stand are never stale.
            const isCurrent = holder.annotations.revision === unit.revision;
            const currentItems = holder.annotations.items || [];
            const doomed = new Set(currentItems.filter(item => (isCurrent ? !stands(item) : !activeIds.has(item.id)) && (!ids || ids.has(item.id))).map(item => item.id));
            for (let grew = true; grew;) {
              grew = false;
              for (const item of currentItems) if (!doomed.has(item.id) && item.parentId && doomed.has(item.parentId)) { doomed.add(item.id); grew = true; }
            }
            if (!doomed.size) continue;
            deleted += doomed.size;
            const remaining = currentItems.filter(item => !doomed.has(item.id));
            if (remaining.length) { holder.annotations.items = remaining; holder.annotations.updatedAt = iso(); }
            else delete holder.annotations;
          }
          return { deleted, removed: [], stale: true, documentId: unit.id, revision: unit.revision };
        }
        const record = currentOf(own, unit);
        if (!record) return { deleted: 0, removed: [], documentId: unit.id, revision: unit.revision };
        // A passage's key and all mean the notes that stand there; a stale note goes by its own id, or with stale:true (stale-identity.js).
        const stands = standsIn(own, unit);
        const doomed = new Set(record.items.filter(item => (args.all === true && stands(item)) || (key && item.key === key && stands(item)) || ids?.has(item.id)).map(item => item.id));
        // The answers asked inside a deleted answer go with it.
        for (let grew = true; grew;) { grew = false; for (const item of record.items) if (!doomed.has(item.id) && item.parentId && doomed.has(item.parentId)) { doomed.add(item.id); grew = true; } }
        const removed = record.items.filter(item => doomed.has(item.id)).map(item => clone(item));
        record.items = record.items.filter(item => !doomed.has(item.id));
        if (record.items.length) record.updatedAt = iso(); else delete holderOf(own, unit).annotations;
        return { deleted: removed.length, removed, documentId: unit.id, revision: unit.revision };
      });
    },
  };
}
