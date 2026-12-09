import { browserStorage, readJSON, writeJSON } from '../storage.js';

// Where the learner was ({ heading, offset }) survives a reload and the next day: kept in this browser per library and course (ui/storage.js, a small JSON).
// Everything else the page is handed is a one-shot of this page load, in memory and never written: `target` (a node key an entry link opens at), `view`
// (the home's card: 'flip' or 'today'), `back` and `point` (the way back from practice: focus that point's heading), `switched` (the home switched the course),
// `chapter` (the chapter of the heading the way back left from), `folds` (the folds open in the point it left).
const kept = new Map();
const keyOf = (root, course) => JSON.stringify([root, course]);
const PLACE = new Set(['heading', 'offset']);
/** The storage key of a course's place in the book. */
export const placeKey = (root, course) => `study-book-place:${root}:${course}`;
const readPlace = (root, course, storage) => {
  const place = readJSON(placeKey(root, course), null, storage);
  return place && typeof place.heading === 'string' && place.heading ? { heading: place.heading, offset: Number.isFinite(place.offset) ? place.offset : null } : null;
};
/** Where the learner was in the book of a course: { heading, offset } (offset: the heading's distance from the top of the window), and the one-shots above.
    The place is also kept in memory: within one page load that copy is the latest (and the only one when the storage is missing, blocked or full, so the way
    back from practice still lands where the learner left); a fresh page load has only the stored one. */
export function keptBook(root, course, storage = browserStorage()) {
  const place = readPlace(root, course, storage), once = kept.get(keyOf(root, course));
  return place || once ? { ...place, ...once } : null;
}
export function keepBook(root, course, view, storage = browserStorage()) {
  const place = {}, once = {};
  for (const [key, value] of Object.entries(view || {})) (PLACE.has(key) ? place : once)[key] = value;
  if ('heading' in place || 'offset' in place) {
    const before = kept.get(keyOf(root, course))?.heading ? kept.get(keyOf(root, course)) : readPlace(root, course, storage) || {};
    const heading = place.heading ?? before.heading ?? null, offset = place.offset ?? before.offset ?? null;
    if (heading) {
      const next = { heading, offset: Number.isFinite(offset) ? Math.round(offset) : 0 };
      writeJSON(placeKey(root, course), next, storage);
      Object.assign(once, next);
    }
  }
  if (!Object.keys(once).length) return;
  kept.set(keyOf(root, course), { ...(kept.get(keyOf(root, course)) || {}), ...once });
  if (kept.size > 20) kept.delete(kept.keys().next().value);
}
