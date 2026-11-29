/* materials.marks.*: the learner's own marks on a material (下划线 / 加粗 / 荧光笔) and the passages put aside for one question run (待出题).

   Kept the way the 批注 are (annotation-operations.js): per document REVISION beside the document's own records, on the version of a stored
   document or, for a document with no record, on its first source (`marks: { revision, updatedAt, items }`, an optional field an older release
   leaves alone). A new revision never inherits them: the old ones are counted as stale and can be cleared. The passage of a mark is resolved and
   checked against the stored text by the same resolver the 批注 use, so only a passage the document holds is ever kept. Nothing here writes a
   text, a source id, a selection, a citation or a card link; the pure rules are lib/reader-marks.js. */
import { MARK_LIMITS, markId, markStyle, markView, passageKey, readingOrder, textHash } from './mark-model.js';
import { holderOf, unitOf } from './outline-operations.js';
import { carryMarksForward, lineageOf, reanchorMarks } from './mark-carry.js';
import { standsAt, staleNameOf } from './stale-identity.js';

const iso = () => new Date().toISOString();
const text = value => (typeof value === 'string' ? value : '');
const clip = (value, size) => text(value).slice(0, size);
const WHY = { stale: 'The document changed since this passage was selected; select it again.', ambiguous: 'The passage appears more than once; select a little more around it.',
  missing: 'The passage is not in this document.' };

export function createMarkHandlers({ read, update, findDocument, versionOf, empty, resolveSelection }) {
  const targetOf = (state, args) => {
    const document = findDocument(state, args), version = versionOf(document, document.legacy ? undefined : args.revision), unit = unitOf(state, document, version);
    if (document.legacy && args.revision && ![unit.revision, version.revision].includes(args.revision)) throw new Error('Material document revision not found');
    return { document, version, unit };
  };
  const identityOf = args => ({ ...args, documentId: args.documentId || args.selection?.documentId, revision: args.revision || args.selection?.revision, sourceId: args.sourceId || args.selection?.sourceId });
  const recordsOf = (state, unit) => unit.sourceIds.map(id => state.sources.find(source => source.id === id)).filter(Boolean);
  /** Whether a stored mark of this unit is live (its words are where it says) or stale: one rule for save, seen, delete, the limits and the lists (stale-identity.js). */
  const standsIn = (state, unit) => { const texts = new Map(recordsOf(state, unit).map(record => [record.id, record.text])); return item => standsAt(item, texts.get(item.sourceId)); };
  const currentOf = (state, unit) => { const kept = holderOf(state, unit)?.marks; return kept?.revision === unit.revision ? kept : null; };
  const recordFor = (state, unit) => {
    const holder = holderOf(state, unit);
    if (!holder) throw new Error('Material document revision not found');
    return holder.marks?.revision === unit.revision ? holder.marks : (holder.marks = { revision: unit.revision, items: [] });
  };
  const reanchorLegacyMarks = (records, unit, held) => reanchorMarks(records, unit, held).migrated;
  /** What other revisions of the same document kept (excluding marks already re-anchored onto the active revision). */
  const staleOf = (state, document, unit, activeLineages = new Set()) => {
    const seen = new Set(activeLineages);
    const toStaleEntry = (revision, rawItems, savedAt, taken = seen) => {
      const unmatched = [];
      for (const item of rawItems || []) {
        const lineage = lineageOf(item);
        if (taken?.has(lineage)) continue;
        taken?.add(lineage);
        unmatched.push({ ...markView(item, false), quote: item.quote, ...(item.page ? { page: item.page } : {}), revision, stale: true });
      }
      return unmatched.length ? { revision, count: unmatched.length, savedAt, items: unmatched } : null;
    };
    if (!document.legacy) {
      const versions = [...(state.documents.find(item => item.id === document.id)?.versions || [])]
        .filter(version => version.revision !== unit.revision && version.marks?.items?.length)
        .reverse();
      return versions.map(version => toStaleEntry(version.revision, version.marks.items, version.marks.updatedAt)).filter(Boolean).reverse();
    }
    const held = holderOf(state, unit)?.marks;
    if (!held || held.revision === unit.revision || !held.items?.length) return [];
    // A transcript rewritten since: the marks that could not be found again in the new text, as that step says (every one of them, and not by id: a mark made on the corrected words shares its stored id with the stale one).
    const entry = toStaleEntry(held.revision, reanchorMarks(recordsOf(state, unit), unit, held).unresolved, held.updatedAt, null);
    return entry ? [entry] : [];
  };
  const limits = { items: MARK_LIMITS.items, queue: MARK_LIMITS.queue };

  return {
    'materials.marks.list': async args => {
      const state = empty(await read()), { document, unit } = targetOf(state, identityOf(args)), records = recordsOf(state, unit);
      const order = new Map(records.map((record, index) => [record.id, index])), stands = standsIn(state, unit);
      const held = holderOf(state, unit)?.marks;
      const rawItems = readingOrder(currentOf(state, unit)?.items || (document.legacy ? reanchorLegacyMarks(records, unit, held) : []), order);
      const activeLineages = new Set();
      const items = rawItems.map(item => {
        const resolved = stands(item);
        if (resolved) activeLineages.add(lineageOf(item));
        return markView(item, resolved);
      });
      // `count` and `queued` are the marks that stand: what the limits count and what 一次性出题 would take (a stale passage is listed, but its words are gone).
      const live = items.filter(item => item.status === 'resolved');
      return { documentId: unit.id, revision: unit.revision, items, count: live.length, queued: live.filter(item => item.style === 'queue').length,
        stale: staleOf(state, document, unit, activeLineages).slice(0, MARK_LIMITS.stale), limits };
    },

    /** Mark a passage in one style. The same passage and style again changes nothing (`status: 'unchanged'`). */
    'materials.marks.save': async args => {
      const style = markStyle(args.style);
      if (!args.selection || typeof args.selection !== 'object') throw new Error('A selection is required');
      return update(state => {
        const own = empty(state), { unit } = targetOf(own, identityOf(args)), resolved = resolveSelection(own, args.selection);
        carryMarksForward(own, unit);
        if (resolved.status !== 'resolved') return { status: resolved.status, saved: 0, message: resolved.message || WHY[resolved.status] || WHY.missing };
        const selection = resolved.selection, source = own.sources.find(item => item.id === selection.sourceId);
        if (!source || !unit.sourceIds.includes(selection.sourceId) || (!unit.legacy && selection.revision !== unit.revision)) return { status: 'stale', saved: 0, message: WHY.stale };
        // Only the marks that stand answer for this passage and count against the limits; a stale one with the same position-based id is a different mark.
        const key = passageKey(selection), id = markId(key, style), stands = standsIn(own, unit), kept = (currentOf(own, unit)?.items || []).filter(stands);
        const existing = kept.find(item => item.id === id);
        if (existing) return { status: 'unchanged', saved: 0, documentId: unit.id, revision: unit.revision, item: markView(existing, true) };
        if (kept.length >= MARK_LIMITS.items) return { status: 'full', saved: 0, limit: MARK_LIMITS.items, message: `This document revision already keeps ${MARK_LIMITS.items} marks. Remove some to add more.` };
        if (style === 'queue' && kept.filter(item => item.style === 'queue').length >= MARK_LIMITS.queue)
          return { status: 'queue-full', saved: 0, limit: MARK_LIMITS.queue, message: `At most ${MARK_LIMITS.queue} passages wait for questions at a time. Start the questions or remove some first.` };
        const item = { id, key, style, sourceId: selection.sourceId, start: selection.start, end: selection.end, hash: textHash(source.text.slice(selection.start, selection.end)),
          quote: clip(source.text.slice(selection.start, selection.end), MARK_LIMITS.quote), prefix: clip(selection.prefix, MARK_LIMITS.context), suffix: clip(selection.suffix, MARK_LIMITS.context),
          ...(selection.page ? { page: selection.page } : {}), at: iso() };
        const record = recordFor(own, unit);
        record.items.push(item); record.updatedAt = item.at;
        return { status: 'saved', saved: 1, documentId: unit.id, revision: unit.revision, item: markView(item, true) };
      });
    },

    /** 已重读 (今日 「重读 N 段」): the time the learner re-read a mark, kept on the mark. Only this click writes it; opening the reader does not. */
    'materials.marks.seen': async args => {
      if (typeof args.id !== 'string' || !args.id) throw new Error('id is required');
      return update(state => {
        const own = empty(state), { unit } = targetOf(own, identityOf(args));
        carryMarksForward(own, unit);
        const stands = standsIn(own, unit), item = currentOf(own, unit)?.items.find(entry => entry.id === args.id && stands(entry));
        if (!item) return { status: 'missing', documentId: unit.id, revision: unit.revision };
        item.rereadAt = iso();
        return { status: 'saved', documentId: unit.id, revision: unit.revision, item: markView(item, true) };
      });
    },

    /** Remove marks: by id, every style of a passage (key or selection, narrowed by `style`), every mark of a style (`style` alone, e.g. the whole 待出题 list), all, or what older revisions kept (stale). */
    'materials.marks.delete': async args => {
      const ids = Array.isArray(args.ids) ? new Set(args.ids.filter(id => typeof id === 'string')) : null;
      const key = typeof args.key === 'string' && args.key ? args.key : args.selection && Number.isInteger(args.selection.start) && args.selection.sourceId ? passageKey(args.selection) : '';
      const style = args.style === undefined ? '' : markStyle(args.style);
      if (!ids && !key && !style && args.all !== true && args.stale !== true) throw new Error('Name the marks to delete, or pass all:true');
      return update(state => {
        const own = empty(state), { document, unit } = targetOf(own, identityOf(args));
        carryMarksForward(own, unit);
        if (args.stale === true) {
          let deleted = 0;
          const records = recordsOf(own, unit), stands = standsIn(own, unit);
          const held = holderOf(own, unit)?.marks;
          const currentRaw = currentOf(own, unit)?.items || (document.legacy ? reanchorLegacyMarks(records, unit, held) : []);
          const activeLineages = new Set(currentRaw.filter(stands).map(lineageOf));
          // A stale mark is named by the id it is listed under (one mark) or the one it was stored with (every stale mark of that position and style); either reaches stale marks only (a live mark may share the stored one).
          const matchesId = item => !ids || ids.has(item.id) || ids.has(staleNameOf(item.id, item)) || ids.has(lineageOf(item));
          const holders = document.legacy ? [holderOf(own, unit)] : (own.documents.find(item => item.id === document.id)?.versions || []);
          for (const holder of holders) {
            if (!holder?.marks) continue;
            if (holder.marks.revision === unit.revision) {
              const before = holder.marks.items || [];
              const remaining = before.filter(item => {
                if (!stands(item) && matchesId(item)) { deleted += 1; return false; }
                return true;
              });
              if (remaining.length !== before.length) {
                if (remaining.length) { holder.marks.items = remaining; holder.marks.updatedAt = iso(); }
                else delete holder.marks;
              }
              continue;
            }
            const before = holder.marks.items || [];
            const remaining = before.filter(item => {
              if (!activeLineages.has(lineageOf(item)) && matchesId(item)) { deleted += 1; return false; }
              return true;
            });
            if (remaining.length !== before.length) {
              if (remaining.length) { holder.marks.items = remaining; holder.marks.updatedAt = iso(); }
              else delete holder.marks;
            }
          }
          return { deleted, removed: [], stale: true, documentId: unit.id, revision: unit.revision };
        }
        const record = currentOf(own, unit);
        if (!record) return { deleted: 0, removed: [], documentId: unit.id, revision: unit.revision };
        // An id or a key names a mark as it is shown (stale-identity.js): the live id of a passage never reaches the stale mark that shares its position, and
        // all / a style alone / a passage's key mean the marks that stand; a stale mark goes by its own listed id, or with stale:true.
        const stands = standsIn(own, unit);
        const shown = item => stands(item) ? item : { ...item, id: staleNameOf(item.id, item), key: staleNameOf(item.key, item) };
        const doomed = item => {
          const at = shown(item), live = at === item;
          return (args.all === true && live) || ids?.has(at.id) || (key ? at.key === key && (!style || item.style === style) : !ids && style && live && item.style === style);
        };
        const removed = record.items.filter(doomed).map(item => markView(item, stands(item)));
        record.items = record.items.filter(item => !doomed(item));
        if (record.items.length) record.updatedAt = iso(); else delete holderOf(own, unit).marks;
        return { deleted: removed.length, removed, documentId: unit.id, revision: unit.revision };
      });
    },
  };
}
