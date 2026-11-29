/* Marks of a document with no record (an audio or subtitle transcript) across a change of its text.

   Such a document has no stored versions: its revision is the hash of its text and its marks sit on its first source. When the text is rewritten in place
   (「让模型复核这 N 处」) the revision changes while the marks still say the old one. The marks whose words are still in the text are moved onto the new
   revision (re-anchored, as a stored document's marks are on a new version); the ones whose passage was really rewritten stay as they were, so they are
   read as stale marks (their words no longer hash the same) and can be cleared, like a mark of a stored document whose text changed. Nothing is dropped. */
import { MARK_LIMITS, markId, passageKey, textHash } from './mark-model.js';
import { holderOf } from './outline-operations.js';
import { reanchorPosition } from './positions.js';

const text = value => (typeof value === 'string' ? value : '');
const clip = (value, size) => text(value).slice(0, size);

export const lineageOf = item => item.originId || item.id;

/** Where each mark of another revision stands in the current text: `migrated` (re-anchored, in the new revision's terms) and `unresolved` (the words are gone). */
export function reanchorMarks(records, unit, held) {
  const migrated = [], unresolved = [], seenIds = new Set();
  if (!held?.items?.length || held.revision === unit.revision) return { migrated, unresolved };
  for (const item of held.items) {
    const resolved = reanchorPosition(records, { quote: item.quote, prefix: item.prefix, suffix: item.suffix, page: item.page, sourceId: item.sourceId, revision: held.revision, revalidate: true }, { documentId: unit.id, revision: unit.revision });
    const sel = resolved.status === 'resolved' ? resolved.selection : null, src = sel && records.find(record => record.id === sel.sourceId);
    if (!src) { unresolved.push(item); continue; }
    const slice = src.text.slice(sel.start, sel.end), key = passageKey(sel), id = markId(key, item.style);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    migrated.push({ id, originId: lineageOf(item), key, style: item.style, sourceId: sel.sourceId, start: sel.start, end: sel.end, hash: textHash(slice),
      quote: clip(slice, MARK_LIMITS.quote), prefix: clip(sel.prefix, MARK_LIMITS.context), suffix: clip(sel.suffix, MARK_LIMITS.context),
      ...(sel.page ? { page: sel.page } : {}), at: item.at, ...(item.rereadAt ? { rereadAt: item.rereadAt } : {}) });
  }
  return { migrated, unresolved };
}

/** Before a write to a document with no record: its marks of an earlier revision become the current revision's record (the one read-time view of them, kept). */
export function carryMarksForward(state, unit) {
  if (!unit.legacy) return;
  const holder = holderOf(state, unit), held = holder?.marks;
  if (!held?.items?.length || held.revision === unit.revision) return;
  const records = unit.sourceIds.map(id => state.sources.find(source => source.id === id)).filter(Boolean);
  const { migrated, unresolved } = reanchorMarks(records, unit, held);
  holder.marks = { ...held, revision: unit.revision, items: [...migrated, ...unresolved] };
}
