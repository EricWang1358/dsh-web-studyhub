/* The questions behind a 复习全书 (M6, docs/plans/review-book.md): the answer cards of the book's questions and the course's question-type catalogue,
   for the 查找页 (lib/course-book-lookup.js) and the export (lib/course-book-export.js). Read from the state, never stored in the book.

   bookCardsOf(state, { course, leaves, files, questionsOf }) -> { answerCards, caseTypes, cardOf }
     answerCards: [{ deckId, cardId, prompt, hid, questionType: { id, label }, concepts: [{ name }], pitfalls, cost }] once per question, in reading
       order: the questions of each point (the outline places them, as the page lists them), then the ones the files link (a card put into 未归位, a link
       the learner wrote), with the heading id of the point that holds them ('unplaced' for 未归位).
     caseTypes: lib/case-types.js caseTypesFor of the course, a course's own type marked `own: true`.
     cardOf(deckId, cardId): the card when it is live (its deck not archived, the card there and not suspended), else null: what a link may resolve to. */
import { caseTypesFor } from './case-types.js';
import { courseProfileFromState } from './case-study.js';
import { cardBookLinks } from './course-book-qa-text.js';
import { cardStemText } from './cloze-text.js';

const squash = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const clip = (text, max) => { const value = squash(text); return value.length > max ? `${value.slice(0, max - 1)}…` : value; };

/** See the top of this file. `leaves`: the manifest's leaves in reading order ({ id, hid }); `files`: the book's files by name. */
export function bookCardsOf(state, { course, leaves = [], files = {}, questionsOf = () => [], fileNames }) {
  const live = new Map();
  for (const deck of state.decks || []) if (!deck.archived) {
    live.set(deck.id, new Map((deck.cards || []).filter(card => card && !card.suspended).map(card => [card.id, card])));
  }
  const cardOf = (deckId, cardId) => live.get(deckId)?.get(cardId) ?? null;
  const answerCards = [], seen = new Map();
  const take = (deckId, cardId, hid) => {
    const card = cardOf(deckId, cardId), answerCard = card?.answerCard;
    if (!answerCard || typeof answerCard !== 'object' || seen.get(deckId)?.has(cardId)) return;
    if (!seen.has(deckId)) seen.set(deckId, new Set());
    seen.get(deckId).add(cardId);
    answerCards.push({ deckId, cardId, prompt: clip(cardStemText(card), 160), hid,
      questionType: { id: answerCard.questionType?.id || 'general', label: answerCard.questionType?.label || '' },
      concepts: (Array.isArray(answerCard.concepts) ? answerCard.concepts : []).map(item => ({ name: clip(item?.name, 80) })).filter(item => item.name),
      pitfalls: (Array.isArray(answerCard.pitfalls) ? answerCard.pitfalls : []).map(item => clip(item, 300)).filter(Boolean), cost: clip(answerCard.justification?.cost, 300) });
  };
  for (const leaf of leaves) for (const entry of questionsOf(leaf)) take(entry.deckId, entry.cardId, leaf.hid);
  for (const { hid, name } of fileNames(leaves)) for (const link of cardBookLinks(files[name]?.text)) take(link.deckId, link.cardId, hid);
  const profile = courseProfileFromState(state, course ?? ''), ownIds = new Set((profile.caseTypes || []).map(type => type.id));
  const caseTypes = caseTypesFor(profile.caseTypes).map(type => ({ ...type, ...(ownIds.has(type.id) ? { own: true } : {}) }));
  return { answerCards, caseTypes, cardOf };
}
