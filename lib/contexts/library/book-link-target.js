// @ts-check
/** @typedef {(
 *   {kind: 'card', deckId: string, cardId: string} |
 *   {kind: 'practice', heading: string, n: number} |
 *   {kind: 'qa', heading: string} |
 *   {kind: 'source', sourceId: string}
 * )} BookLinkTarget */

/** How many questions a 练 N 道 link practises by default. */
export const CHUNK = 5;

/** Parse an internal link target. @param {unknown} href @returns {BookLinkTarget | null} */
export function parseBookLink(href) {
  const match = /^studyhub:\/\/([a-z]+)(\/[^?#]*)?(?:\?([^#]*))?$/.exec(String(href ?? ''));
  if (!match) return null;
  const [, kind, path = '', query = ''] = match, parts = path.split('/').filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return null; } });
  const params = new URLSearchParams(query), heading = params.get('heading');
  const [deckId, cardId] = parts;
  if (kind === 'card' && parts.length === 2 && deckId && cardId) return { kind, deckId, cardId };
  if (kind === 'source' && parts.length === 1 && parts[0]) return { kind, sourceId: parts[0] };
  if (kind === 'qa' && heading) return { kind, heading };
  if (kind === 'practice' && heading) { const n = Number(params.get('n')); return { kind, heading, n: Number.isInteger(n) && n > 0 && n <= 50 ? n : CHUNK }; }
  return null;
}

/** The same identity is used in stored note markers and the practice-page membership view.
 * @param {{deckId?: string | null, cardId: string, fid?: string | null, followupId?: string | null}} ref
 */
export const bookQaKey = ref => JSON.stringify([ref.deckId ?? null, ref.cardId, ref.fid ?? ref.followupId ?? null]);

/** The internal target for versioned book structure, separate from the readable Markdown files. */
export const STRUCTURE_FILE = 'book.structure';
