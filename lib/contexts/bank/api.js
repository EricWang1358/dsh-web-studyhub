import { createHash } from 'node:crypto';
import { cardObjectiveKey, cardPromptKey, initialReview, validateDeck } from '../../domain.js';
import { fillMissingClozePrompt } from '../../draft-fields.js';
import { id } from '../../util.js';
import { answerCardBasis, answerCardShapeErrors } from '../../answer-card.js';
import { assertDeckCanMix } from '../../deck-organization.js';

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const fingerprint = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const object = { type: 'object', additionalProperties: true };
const deckInput = { ...object, properties: { deckId: { type: 'string' }, id: { type: 'string' } } };
const appendInput = { ...object, properties: { deckId: { type: 'string' }, cards: { type: 'array', items: object },
  operationId: { type: 'string' }, expectedVersion: { type: 'integer' }, selection: object },
required: ['deckId', 'cards', 'operationId', 'expectedVersion'] };

/** New bank contracts use owned content ports; historical operations live separately. */
export function createBankOperations({ now = () => Date.now(), makeId = id } = {}) {
  const viewOf = context => (typeof context.state.view === 'function' ? context.state.view() : context.state.read());
  return {
    list: { input: object, description: 'List available destination decks and their content versions.', execute: async (_args, context) => ({
      decks: (await viewOf(context)).decks.map(deck => ({ id: deck.id, title: deck.title, archived: !!deck.archived,
        contentVersion: deck.contentVersion || 0, cards: deck.cards.length })),
    }) },
    get: { input: deckInput, description: 'Read a JSON deck and its optimistic content version.', execute: async (args, context) => {
      const deck = (await viewOf(context)).decks.find(candidate => candidate.id === (args.deckId || args.id));
      if (!deck) throw new Error('Deck not found');
      return { deck: structuredClone(deck), version: deck.contentVersion || 0 };
    } },
    cards: { input: object, description: 'Read card and explanation DTOs for cross-plugin links.', execute: async (args, context) =>
      (await viewOf(context)).decks.flatMap(deck => deck.cards.filter(card =>
        (!args.cardId || card.id === args.cardId) && (!args.deckId || deck.id === args.deckId) &&
        (!args.sourceId || card.citations?.some(citation => citation.sourceId === args.sourceId)) &&
        (!args.documentId || card.selections?.some(selection => selection.documentId === args.documentId) ||
          card.citations?.some(citation => citation.selection?.documentId === args.documentId)))
        .map(card => ({ ...card, deckId: deck.id, deckTitle: deck.title }))) },
    append: { input: appendInput, description: 'Atomically append accepted cards once, retaining all prior progress.', execute: async (args, context) => {
      if (!args.operationId.trim() || !args.cards.length) throw new Error('Append requires an operation ID and cards');
      const digest = fingerprint({ deckId: args.deckId, cards: args.cards, selection: args.selection });
      const replay = state => {
        const prior = state.decks.find(deck => deck.id === args.deckId)?.appendOperations?.[args.operationId];
        if (!prior) return undefined;
        if (prior.fingerprint !== digest) throw new Error('Append operation conflict: payload changed');
        return { ...prior.receipt, replayed: true };
      };
      const previous = replay(await viewOf(context));
      if (previous) return previous;
      return context.coordinate(args, (state, checked) => {
        const deck = state.decks.find(candidate => candidate.id === args.deckId);
        if (!deck || deck.archived || deck.systemKind) throw new Error('Append target must be an active ordinary deck');
        const prior = deck.appendOperations?.[args.operationId];
        if (prior) {
          if (prior.fingerprint !== digest) throw new Error('Append operation conflict: payload changed');
          return { ...prior.receipt, replayed: true };
        }
        assertDeckCanMix(deck);
        if ((deck.contentVersion || 0) !== args.expectedVersion) throw new Error('Deck version conflict');
        const selection = checked['materials.selection'];
        const ids = new Set(deck.cards.map(card => card.id));
        const prompts = new Set(deck.cards.map(cardPromptKey).filter(Boolean));
        const objectives = new Set(deck.cards.map(cardObjectiveKey).filter(Boolean));
        const cards = args.cards.map(candidate => {
          const card = fillMissingClozePrompt(structuredClone(candidate));
          card.id ||= makeId();
          const prompt = cardPromptKey(card), objective = cardObjectiveKey(card);
          if (ids.has(card.id) || prompts.has(prompt) || objectives.has(objective)) throw new Error('Append card duplicates an existing question');
          ids.add(card.id);
          if (prompt) prompts.add(prompt);
          if (objective) objectives.add(objective);
          card.review ||= initialReview();
          if (selection) {
            card.selections = [...(card.selections || []).filter(item => fingerprint(item) !== fingerprint(selection)), selection];
          }
          return card;
        });
        const errors = validateDeck({ title: deck.title, cards }, checked['materials.evidence'] || []).errors;
        if (errors.length) throw new Error(errors.join('\n'));
        deck.cards.push(...cards);
        deck.contentVersion = (deck.contentVersion || 0) + 1;
        const receipt = { deckId: deck.id, added: cards.length, total: deck.cards.length,
          cardIds: cards.map(card => card.id), version: deck.contentVersion, operationId: args.operationId };
        (deck.appendOperations ||= {})[args.operationId] = { fingerprint: digest, receipt };
        return receipt;
      }, [...(args.selection ? ['materials.selection'] : []),
        ...(args.cards.some(card => card.citations?.length) ? ['materials.evidence'] : [])], replay);
    } },
    'deck.ensure': { input: { ...object, properties: { course: { type: 'string' }, title: { type: 'string' }, purpose: { type: 'string', enum: ['source-qa'] } }, required: ['title', 'purpose'] },
      description: 'Find or create the one active ordinary deck of a course that is kept for a stated purpose (grounded Q&A cards). The course is written exactly as given.',
      execute: (args, context) => context.state.update(state => {
        const title = String(args.title || '').trim().slice(0, 200), course = typeof args.course === 'string' ? args.course.trim() : '';
        if (!title || args.purpose !== 'source-qa') throw new Error('A purpose and a deck title are required');
        let deck = state.decks.find(candidate => !candidate.archived && !candidate.systemKind && candidate.purpose === args.purpose && (candidate.course ?? candidate.folder ?? '') === course);
        const created = !deck;
        if (!deck) {
          const timestamp = new Date(now()).toISOString();
          deck = { id: makeId(), title, folder: '', course, purpose: args.purpose, contentVersion: 0, cards: [], createdAt: timestamp, publishedAt: timestamp };
          state.decks.push(deck);
        }
        return { deckId: deck.id, title: deck.title, version: deck.contentVersion || 0, created };
      }) },
    // 分析题答案卡 (M5, lib/answer-card.js): the checked card of a case question saved next to it, only when the question is still what the card was made for.
    // The card's answer, schedule and history are never touched (no FSRS-6 reset, no digest changes); an open edit of the deck gets it too.
    'card.answerCard.set': { input: { ...object, properties: { deckId: { type: 'string' }, cardId: { type: 'string' }, answerCard: object, basis: { type: 'string' } },
      required: ['deckId', 'cardId', 'answerCard', 'basis'] }, description: 'Save the checked answer card of a case question when the question has not changed since it was made.',
    execute: (args, context) => context.state.update(state => {
      const deck = state.decks.find(candidate => candidate.id === args.deckId), card = deck?.cards.find(candidate => candidate.id === args.cardId);
      if (!card) throw Object.assign(new Error('Card not found'), { code: 'answer-card-missing' });
      if (answerCardBasis(card) !== args.basis || args.answerCard?.basis !== args.basis)
        throw Object.assign(new Error('The question changed while its answer card was written'), { code: 'answer-card-stale' });
      const errors = answerCardShapeErrors(args.answerCard);
      if (errors.length) throw Object.assign(new Error(errors.join('; ')), { code: 'answer-card-invalid' });
      card.answerCard = structuredClone(args.answerCard);
      for (const draft of state.drafts.filter(item => item.editingDeckId === deck.id)) {
        const editing = draft.cards?.find(candidate => candidate.id === card.id);
        if (editing && answerCardBasis(editing) === args.basis) editing.answerCard = structuredClone(args.answerCard);
      }
      return { deckId: deck.id, cardId: card.id };
    }) },
    'schedule.update': { input: { ...object, properties: { deckId: { type: 'string' }, cardId: { type: 'string' }, review: object },
      required: ['deckId', 'cardId', 'review'] }, description: 'Study policy writes only a card review schedule.', execute: (args, context) => context.state.update(state => {
      const card = state.decks.find(deck => deck.id === args.deckId)?.cards.find(candidate => candidate.id === args.cardId);
      if (!card) throw new Error('Card not found');
      card.review = structuredClone(args.review);
      return { deckId: args.deckId, cardId: card.id, review: card.review };
    }) },
  };
}
