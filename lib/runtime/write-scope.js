import { findCard } from '../prereq.js';
import { jobDomainOf, inboxKind } from '../inbox-kinds.js';

/* Which records a small write changes. A transaction that does not say copies and serializes every deck, material and round of its fields, on the
   one thread that also answers the learner's clicks: on a 100 MB library that was 2 s per background fix and per opened letter.
   A hint is a function of the committed library; the store calls it under its lock (lib/store.js), so what it reads is what gets written.
   A record that is not named stays the shared frozen one: writing it throws, it is never dropped in silence. Adding records is always allowed.
   `null` means "cannot tell", and the transaction copies everything its fields hold, as before. */

const only = ({ decks = [], drafts = [], runs = [] } = {}) => ({
  decks: new Set(decks), drafts: new Set(drafts), runs: new Set(runs), sources: new Set(),
  // Attempts are stored in chunks, and a chunked collection that a hint leaves out is taken as unchanged: say it may have changed.
  attempts: 'all',
});

/** A write that adds or changes no deck, draft, round or material (a letter, a log line, the learner's profile). */
export const letterScope = () => only();

/** A write that changes these rounds and no deck, draft or material. */
export const runScope = runIds => () => only({ runs: runIds });

const holdsCard = (run, ids) => (run.entries || []).some(entry => ids.has(entry.card?.id)) || (run.scope || []).some(item => ids.has(item?.cardId));

function aroundCard(state, ref) {
  let found;
  try { found = findCard(state, ref); }
  catch { return null; } // The write says what is wrong in its own words.
  const ids = new Set([found.card.id]);
  return { deckId: found.deck.id, runs: (state.runs || []).filter(run => !run.closedAt && holdsCard(run, ids)).map(run => run.id) };
}

/** A write on one question: its deck, the draft that is editing that deck, and the unfinished rounds that ask it. */
export const cardScope = ref => state => {
  const around = aroundCard(state, ref);
  return around && only({ decks: [around.deckId], runs: around.runs,
    drafts: (state.drafts || []).filter(draft => draft.editingDeckId === around.deckId).map(draft => draft.id) });
};

/* Opening a letter moves to its question, or starts a round of it: rounds change, the question does not. */
const letterOpenScope = ({ id }) => state => {
  const letter = (state.inbox || []).find(item => item.id === id);
  if (!letter) return null;
  if (jobDomainOf(letter.kind) || inboxKind(letter.kind)?.group === 'note') return only();
  // 定制题 that are ready are practised from the letter: that takes questions into a deck.
  if (letter.kind === 'variant' && (state.prepared || []).some(item => item.status === 'ready' && item.originCardId === letter.cardId)) return null;
  const around = aroundCard(state, letter);
  return around && only({ runs: around.runs });
};

// A background helper's modes that stay with the asked question. `terms` links checks across decks and `grade` records an attempt: both copy everything.
const ONE_CARD_ASSISTS = new Set(['ask', 'improve', 'derive']);

const ACTIONS = {
  'card.update': args => cardScope(args),
  'card.followup.add': args => cardScope(args),
  'card.link': args => cardScope(args),
  'assist.commit': args => (ONE_CARD_ASSISTS.has(args.mode) ? cardScope(args.ref) : null),
  'inbox.open': letterOpenScope,
};

/** The hint of a whole action, or null. */
export const writeScopeFor = (action, args) => (Object.hasOwn(ACTIONS, action) ? ACTIONS[action](args) : null);
