/* 「加入复习全书」 (M3, docs/plans/review-book.md): a follow-up kept on a card (card.followups, which stay as they are, the card's own record) put into the
   course's book, or taken out again. Mutations of the state, no I/O; the ops run them in the book's writer queue (lib/contexts/library/operations.js),
   one store transaction each, the text they replace into the version history. Nothing here runs by itself: the learner presses the button, or the
   practice page calls the same op when the learner chose 自动加入 (no backend hook).

   book.qa.add { course?, deckId?, cardId, followupId } -> { status: 'added' | 'unchanged', course, file, before }
     The block (lib/course-book-qa-text.js) goes into the point's Q&A file `<leaf>.qa.md` (made on the first add), the point being the knowledge point
     whose anchors hold the card; a card of no point goes to 未归位. When nothing under the point links the card yet, its link is written at the top of the
     Q&A file first and the block under it. Once per follow-up id: adding again changes nothing. The course is the card's deck's unless given.
   book.qa.remove { course?, deckId?, cardId?, followupId } -> { status: 'removed' | 'unchanged', removed: [{ file, before }] }: only that block.
   book.qa.list { course? } -> { followupIds, answerCardIds, followups, answerCards }: old IDs plus the exact references for 已加入 · 撤回.

   The 分析题答案卡 of a case question (M5) the same way: book.qa.add { cardId, deckId?, answerCard: true } puts the card's rendered Markdown
   (lib/answer-card.js renderAnswerCard) into the point's Q&A file once per question, under its link; book.qa.remove { deckId?, cardId, answerCard: true }
   takes it out. A card without an answer card is refused (book-qa-no-card). */
import { currentCourse } from './focus.js';
import { courseParent } from './course-tree.js';
import { knownCourseNames } from './source-courses.js';
import { courseRowsOf } from './course-outline.js';
import { currentCourseOutline } from './course-outline-book.js';
import { bookKey } from './course-outline-book-view.js';
import { genFile, mineFile, openCourseBook, qaFile, recordOf, UNPLACED } from './course-book-files.js';
import { isCourseBookDocSource } from './exam-point-list.js';
import { bookLinks } from './course-book-links.js';
import { answerCardBlock, bookQaBlocks, bookQaKey, linksCard, placeBlock, qaBlock, removeBookQaBlocks } from './course-book-qa-text.js';
import { renderAnswerCard } from './answer-card.js';
import { cardStemText } from './cloze-text.js';

const fail = (message, code) => { throw Object.assign(new Error(message), { code }); };
const oneLine = (value, max = 160) => { const text = String(value ?? '').replace(/\{\{[^{}]+\}\}/g, '＿＿').replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim(); return text.length > max ? `${text.slice(0, max)}…` : text; };
const touch = doc => Object.assign(doc, { revision: doc.revision + 1, updatedAt: new Date().toISOString() });
const books = state => (state.sources || []).filter(source => isCourseBookDocSource(source) && !source.archived);
const leavesOf = nodes => (nodes || []).flatMap(node => (node.leaf ? [node] : leavesOf(node.children)));
const cardExists = (deck, cardId, fid) => (deck.cards || []).some(card => card?.id === cardId
  && (!fid || card.followups?.some(item => item.id === fid)));
const matchingDecks = (state, cardId, fid) => (state.decks || []).filter(deck => cardExists(deck, cardId, fid));
const soleDeck = decks => decks.length === 1 ? decks[0] : null;

/** An implicit card reference is accepted only when its deck can be determined. */
export function bookQaDeck(state, args) {
  if (args.deckId) return (state.decks || []).find(deck => deck.id === args.deckId);
  const matches = matchingDecks(state, args.cardId, args.followupId);
  if (matches.length > 1) fail('这道题的 ID 出现在多个题组，请指定题组 / Specify the deck for this card ID', 'book-qa-ambiguous');
  return matches[0];
}

function resolvedBlocks(state, text) {
  return bookQaBlocks(text).map(block => {
    if (!block.legacy) return block;
    // Older misplaced follow-ups can be recovered from their saved ID, even when a different deck's link preceded them.
    const followupDeck = block.fid && soleDeck(matchingDecks(state, block.cardId, block.fid));
    const deckId = followupDeck?.id ?? block.deckId ?? soleDeck(matchingDecks(state, block.cardId))?.id ?? null;
    return { ...block, deckId };
  });
}

function allowedBooks(state, course) {
  if (course === undefined) return books(state);
  const resolved = resolveBookCourse(state, course);
  return books(state).filter(record => record.bookDoc.course === course || record.bookDoc.course === resolved);
}

function removalTargets(state, args) {
  const asCard = args.answerCard === true, key = asCard ? args.cardId : args.followupId;
  if (typeof key !== 'string' || !key) return [];
  if (asCard && !args.deckId && matchingDecks(state, key).length > 1) return [];
  const targets = [];
  for (const record of allowedBooks(state, args.course)) {
    for (const [name, file] of Object.entries(record.bookDoc.files || {})) {
      const selected = resolvedBlocks(state, file.text).filter(block => (asCard ? block.kind === 'card' && block.cardId === key : block.fid === key)
        && (!args.deckId || block.deckId === args.deckId) && (!args.cardId || block.cardId === args.cardId));
      if (selected.length) targets.push({ record, name, file, selected });
    }
  }
  if (!args.deckId && new Set(targets.flatMap(({ selected }) => selected.map(bookQaKey))).size > 1) return [];
  return targets;
}

/** Resolve `course` to itself or the nearest ancestor course that holds a review book or outline. */
export function resolveBookCourse(state, course) {
  if (typeof course !== 'string' || !course.trim()) return course;
  if (recordOf(state, course) || currentCourseOutline(state?.sources, course)) return course;
  const known = knownCourseNames(state || {});
  let parent = courseParent(course, known);
  while (parent) {
    if (recordOf(state, parent) || currentCourseOutline(state?.sources, parent)) return parent;
    parent = courseParent(parent, known);
  }
  return course;
}

/** Locate the actual review-book course holding `followupId` (or `cardId` when `answerCard: true`), or null. */
export function findBookQaCourse(state, args = {}) {
  return removalTargets(state, args)[0]?.record.bookDoc.course ?? null;
}

/** The knowledge point (a manifest leaf) whose anchors' rows hold the card, or null. */
export function leafOfCard(state, course, doc, ref, rows) {
  const { rowOf, entriesOf } = rows || courseRowsOf(state, course);
  return leavesOf(doc.manifest.nodes).find(leaf => { const row = rowOf(bookKey(leaf.id)); return row && entriesOf(row).some(entry => entry.deckId === ref.deckId && entry.cardId === ref.cardId); }) ?? null;
}

/** book.qa.add (see the top of this file). */
export function addBookQa(state, args = {}) {
  const deck = bookQaDeck(state, args);
  const card = deck?.cards?.find(item => item?.id === args.cardId), asCard = args.answerCard === true;
  const followup = card && !asCard ? (card.followups || []).find(item => item.id === args.followupId) : null;
  if (asCard && !card?.answerCard) fail('这道题还没有答题卡 / This question has no answer card yet', 'book-qa-no-card');
  if (!asCard && !followup) fail('找不到这条问答 / This Q&A is not there', 'book-qa-missing');
  const rawCourse = args.course !== undefined ? args.course : deck.course ?? deck.folder ?? currentCourse(state);
  const course = resolveBookCourse(state, rawCourse);
  if (!recordOf(state, course) && openCourseBook(state, { course }).status !== 'ok') fail('这门课还没有复习全书（先生成总纲） / This course has no review book yet (organise the outline first)', 'book-qa-no-book');
  const record = recordOf(state, course), doc = record.bookDoc;
  const ref = { deckId: deck.id, cardId: card.id }, key = bookQaKey({ ...ref, followupId: followup?.id });
  if (Object.values(doc.files).some(file => resolvedBlocks(state, file.text).some(block => bookQaKey(block) === key))) return { status: 'unchanged', course, file: null, before: null };
  const leaf = leafOfCard(state, course, doc, ref), name = leaf ? qaFile(leaf.id) : UNPLACED;
  const file = doc.files[name] || (doc.files[name] = { text: '', version: 1, by: 'program' });
  const before = { file: name, version: file.version, text: file.text, by: file.by ?? 'learner' };
  let text = file.text;
  // The question's link, when nothing under the point links it yet: at the top of the Q&A file, so the block has its question above it.
  const under = leaf ? [doc.files[genFile(leaf.id)]?.text, doc.files[mineFile(leaf.id)]?.text, text] : [text];
  if (!under.some(part => linksCard(part, ref))) {
    const words = doc.language === 'en' ? { card: 'Practise', sep: ': ' } : { card: '练习', sep: '：' };
    text = `- [${words.card}${words.sep}${oneLine(cardStemText(card))}](${bookLinks.card(deck.id, card.id)})\n${text.trim() ? `\n${text.replace(/^\n+/, '')}` : ''}`;
  }
  const block = asCard ? answerCardBlock({ ...ref, markdown: renderAnswerCard(card.answerCard) }, card.answerCard.language)
    : qaBlock({ ...ref, followupId: followup.id, question: followup.question, answer: followup.answer }, doc.language);
  text = placeBlock(text, ref, block);
  Object.assign(file, { text, version: file.version + 1, by: 'learner' });
  touch(doc);
  return { status: 'added', course, file: name, before };
}

/** book.qa.remove (see the top of this file). */
export function removeBookQa(state, args = {}) {
  const asCard = args.answerCard === true, key = asCard ? args.cardId : args.followupId;
  if (typeof key !== 'string' || !key) fail(asCard ? 'cardId is required' : 'followupId is required', 'book-qa-missing');
  const removed = [];
  for (const { record, name, file, selected } of removalTargets(state, args)) {
    removed.push({ file: name, before: { file: name, version: file.version, text: file.text, by: file.by ?? 'learner' }, course: record.bookDoc.course });
    Object.assign(file, { text: removeBookQaBlocks(file.text, selected), version: file.version + 1, by: 'learner' });
    touch(record.bookDoc);
  }
  return { status: removed.length ? 'removed' : 'unchanged', removed };
}

/** book.qa.list (see the top of this file; `courses`: the courses that have a book, so a page offers the button only where it can work). Read only. */
export const bookQaList = (state, args = {}) => {
  const records = allowedBooks(state, args.course), followupIds = new Set(), answerCardIds = new Set(), followups = new Map(), answerCards = new Map();
  for (const record of records) for (const file of Object.values(record.bookDoc.files)) {
    for (const block of resolvedBlocks(state, file.text)) {
      const { kind, deckId, cardId, fid } = block, ref = { deckId, cardId };
      if (kind === 'qa') {
        followupIds.add(fid);
        if (deckId) followups.set(bookQaKey(block), { ...ref, followupId: fid });
      } else {
        answerCardIds.add(cardId);
        if (deckId) answerCards.set(bookQaKey(block), ref);
      }
    }
  }
  return { followupIds: [...followupIds], answerCardIds: [...answerCardIds], followups: [...followups.values()], answerCards: [...answerCards.values()],
    courses: records.map(record => record.bookDoc.course) };
};
