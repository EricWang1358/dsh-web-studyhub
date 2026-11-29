import { isAbsolute } from 'node:path';
import { canonicalPathKey } from '../../store-lock.js';
import { isBoardBindingTarget } from '../system/board-study-targets.js';
import { courseActivityRules } from '../../course-active.js';
import { activeMaterialSources } from '../../source-courses.js';
import { linkedCardIndex } from '../../material-mastery.js';
import { pickPracticeRefs } from '../materials/material-practice.js';
import { cardRef } from '../../mastery.js';

/** Resolve the saved board link in the library that is actually starting the round. */
export function boardPracticeSelection(state, root, ref) {
  if (typeof ref?.root !== 'string' || !isAbsolute(ref.root) || canonicalPathKey(ref.root) !== canonicalPathKey(root))
    throw new Error('这条待办来自另一个学习库');
  const source = ref.kind === 'source';
  if (!source && ref.kind !== 'deck' && ref.kind !== 'card')
    throw new Error('这条待办没有关联可练习的题组、题目或资料');

  const rules = courseActivityRules(state);
  const deckId = ref.kind === 'deck' ? ref.id : ref.deckId;
  let decks = state.decks.filter(deck => (source || deck.id === deckId)
    && isBoardBindingTarget('deck', deck) && rules.deckActive(deck));
  decks = decks.map(deck => ({ ...deck, cards: deck.cards.filter(card => !card.suspended && !card.publicationUngrable
    && (ref.kind !== 'card' || card.id === ref.cardId)) })).filter(deck => deck.cards.length);

  let scope;
  if (source) {
    const material = activeMaterialSources(state).find(item => item.id === ref.id);
    if (!isBoardBindingTarget('source', material, name => rules.status(name).active))
      throw new Error('关联资料已删除、归档或停用');
    const index = linkedCardIndex({ ...state, decks }, { onlySources: new Set([ref.id]) });
    scope = pickPracticeRefs(index.bySource.get(ref.id) || []).refs;
    const linked = new Set(scope.map(({ deckId, cardId }) => cardRef(deckId, cardId)));
    decks = decks.map(deck => ({ ...deck, cards: deck.cards.filter(card => linked.has(cardRef(deck.id, card.id))) }))
      .filter(deck => deck.cards.length);
  } else {
    scope = decks.map(deck => ref.kind === 'card' ? { deckId: deck.id, cardId: ref.cardId } : { deckId: deck.id });
  }
  if (!scope.length) throw new Error('关联内容中没有可练习的题目');
  return { decks, scope };
}

/** A deck keeps its scope key when one of its questions leaves. Resume only a still-playable queue. */
export function boardRunAvailable({ decks }, run) {
  const live = new Set(decks.flatMap(deck => deck.cards.map(card => cardRef(deck.id, card.id))));
  return run.entries.every(entry => entry.feedback || live.has(cardRef(entry.deckId ?? run.deckId, entry.card.id)));
}
