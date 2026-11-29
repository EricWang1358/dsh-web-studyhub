import { isBoardBindingTarget } from '../../lib/contexts/system/board-study-targets.js';

// Match names already in the open library. A task may mention a complete title or
// deck topic inside a sentence. Typing in the picker searches the titles directly.
const fold = (value) => String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
const latinWord = /[\p{Script=Latin}\p{N}_]/u;
const specific = (value) => /[\p{L}]/u.test(value) && Array.from(value).length >= 2;
const SUGGESTION_LIMIT = 5;

function mentions(text, name) {
  if (!specific(name)) return false;
  for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
    // "stat" is not a mention in "station", and "Chapter 3" is not "Chapter 30".
    if (latinWord.test(name[0]) && latinWord.test(text[at - 1] || '')) continue;
    if (latinWord.test(name.at(-1)) && latinWord.test(text[at + name.length] || '')) continue;
    return true;
  }
  return false;
}

export function boardStudySuggestions(library, taskTitle, search = '') {
  if (!library?.root) return [];
  const task = fold(taskTitle);
  const query = fold(search);
  const byRank = [[], [], []];
  const parked = new Set((library.focus?.courses || []).filter(course => course?.active === false).map(course => course.name));
  const courseActive = name => !parked.has(name);
  for (const [kind, entries] of [['deck', library.decks], ['source', library.sources]]) {
    for (const item of entries || []) {
      if (!isBoardBindingTarget(kind, item, courseActive) || !item.title) continue;
      const name = fold(item.title);
      let rank;
      if (query) {
        if (!name.includes(query)) continue;
        rank = name === query ? 0 : name.startsWith(query) ? 1 : 2;
      } else if (name === task || mentions(task, name)) rank = 0;
      else if (kind === 'deck' && item.topics?.some(topic => mentions(task, fold(topic)))) rank = 1;
      else continue;
      if (byRank[rank].length < SUGGESTION_LIMIT) {
        byRank[rank].push({ title: item.title, course: item.course || item.courses?.[0] || '',
          ref: { root: library.root, kind, id: item.id } });
      }
    }
  }
  return byRank.flat().slice(0, SUGGESTION_LIMIT);
}
