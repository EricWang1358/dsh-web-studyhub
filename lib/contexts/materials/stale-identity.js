/* Who is who when a stale item sits beside a live one: the rule of the reader's marks (mark-operations.js) and notes (annotation-operations.js).

   A mark or note is anchored by source and stored offsets and checked by the hash of the words between them. When the text of a document with no record
   is rewritten in place (「让模型复核这 N 处」) an item whose passage was really rewritten cannot be re-anchored; it is kept in the current revision's record
   with the id and key it was made with, which come from its position. The corrected words sit at the same position, so a new item on them gets the very
   same id and key.

   One rule: an item is LIVE when its words still hash the same where it says (standsAt), STALE when they do not. Stored records are not rewritten; the
   difference is made on every read:
   - save, seen, the limits and the lists of what is waiting look at live items only, so a stale item never answers for a live one;
   - a stale item is SHOWN under a stale name (its id and its key), so nothing that groups or deletes by id or key can mix the two. The name carries the
     hash of the words the item was made on: after a second rewrite two stale items sit at one position, and they are two items;
   - an id or a key given to a delete names an item as it is shown, so a live id (or the key of a passage) reaches live items only, and a stale one is
     reached by the name the list gave it (or, with stale:true, by the name it was stored with). */
import { textHash } from '../../passage-translation.js';

/** True when the words between the item's stored offsets are the words it was made on (`text`: the stored text of its source, if any). */
export const standsAt = (item, text) => typeof text === 'string' && textHash(text.slice(item.start, item.end)) === item.hash;

/** The id or key of a stale item as it is shown. */
export const staleName = name => `stale|${name}`;

/** The stale name of an id or key of `item`, told apart from another stale item of the same position by the words it was made on. */
export const staleNameOf = (name, item) => staleName(`${name}|${item.hash}`);
