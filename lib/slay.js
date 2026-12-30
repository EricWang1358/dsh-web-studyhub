import { id, get } from "./util.js";
import { findCard } from "./prereq.js";
import { gradingPending, landOnWaiting } from "./contexts/study/grading-marker.js";
import { runOpen } from "./contexts/study/run-open.js";

export const isSlayDeck = (deck) => deck?.systemKind === "slain";

function syncDrafts(state, deck, card, remove) {
  deck.contentVersion = (deck.contentVersion || 0) + 1;
  for (const draft of state.drafts.filter((d) => d.editingDeckId === deck.id)) {
    draft.cards = draft.cards.filter((c) => c.id !== card.id);
    if (!remove) draft.cards.push(structuredClone(card));
    draft.baseVersion = deck.contentVersion;
    draft.draftVersion = (draft.draftVersion || 0) + 1;
  }
}

/**
 * Point the prerequisite links that name (`from`, `cardId`) at (`to`, `cardId`). A link to a slain question names the slay deck and the id only, and two decks'
 * `q1` can both be slain, so a slay writes on each link it moves the deck the question left (`slainFrom`), and a restore takes only its own links (`mine`) and
 * removes that note.
 */
function relocateLinks(state, from, to, cardId, { slainFrom, mine = () => true } = {}) {
  for (const holder of [...state.decks, ...state.drafts]) {
    let changed = false;
    for (const card of holder.cards) for (const ref of card.requires || []) {
      if (ref.deckId !== from || ref.cardId !== cardId || !mine(ref, holder)) continue;
      ref.deckId = to;
      if (slainFrom) ref.slainFrom = slainFrom; else delete ref.slainFrom;
      changed = true;
    }
    if (changed && holder.draftVersion) holder.draftVersion++;
  }
}

/** Why the question cannot leave its deck now, or "" when it can (#1449). The grade of a question being graded and the paper of a running exam both look the
    question up in its deck when they land, so it stays put until they are done. */
function slayRefusal(state, deck, card) {
  const holds = (run, entry) => (entry.deckId ?? run.deckId) === deck.id && entry.card.id === card.id;
  if (state.runs.some((r) => !r.closedAt && r.mode === "exam" && r.entries.some((e) => holds(r, e)))) return "这道题在进行中的模拟考试里，交卷或结束考试后才能斩";
  if (state.runs.some((r) => r.entries.some((e) => holds(r, e) && gradingPending(e)))) return "这道题正在批改，等结果出来再斩";
  return "";
}

function cleanSummaryRun(run, matches) {
  const dropUnanswered = (entry) => matches(entry) && !entry.feedback;
  let changed = false;
  if (run.entries.some(dropUnanswered)) {
    const removedBefore = run.entries.slice(0, run.index).filter(dropUnanswered).length;
    run.entries = run.entries.filter((entry) => !dropUnanswered(entry));
    run.index = Math.min(run.entries.length, Math.max(0, run.index - removedBefore));
    changed = true;
  }
  for (const entry of run.entries) {
    if (!matches(entry) || !entry.feedback) continue;
    if (entry.feedback.correctionPending) { entry.feedback.correctionPending = false; changed = true; }
    if (entry.feedback.retryQueued) { entry.feedback.retryQueued = false; changed = true; }
  }
  if (changed) run.queueVersion = (run.queueVersion || 0) + 1;
}

function cleanRunsForSlainCard(state, deckId, cardId) {
  for (const run of state.runs) {
    if (run.closedAt) continue;
    const matches = (entry) => (entry.deckId ?? run.deckId) === deckId && entry.card.id === cardId;
    if (!run.entries.some(matches)) continue;
    if (!runOpen(run)) { cleanSummaryRun(run, matches); continue; }
    run.queueVersion = (run.queueVersion || 0) + 1;
    const removedBefore = run.entries.slice(0, run.index).filter(matches).length;
    const currentRemoved = matches(run.entries[run.index] || { card: {} });
    run.entries = run.entries.filter((entry) => !matches(entry));
    run.index = Math.min(run.entries.length, Math.max(0, run.index - removedBefore));
    if (currentRemoved) landOnWaiting(run);
  }
}

export function slayCard(state, args) {
  const run = args.runId ? get(state.runs, args.runId, "Review") : null;
  if (run && (run.closedAt || run.entries[run.index]?.card.id !== args.cardId
    || (args.deckId && (run.entries[run.index]?.deckId ?? run.deckId) !== args.deckId)))
    throw new Error("当前题目已变化，请刷新后再斩");
  const { deck, card } = findCard(state, args);
  if (isSlayDeck(deck)) return { deckId: deck.id, cardId: card.id, alreadySlain: true };
  if (deck.archived) throw new Error("题组已归档，请先恢复题组再斩题");
  const refusal = slayRefusal(state, deck, card);
  if (refusal) throw new Error(refusal);
  let target = state.decks.find(isSlayDeck);
  if (!target) {
    target = { id: id(), title: "斩题组", systemKind: "slain", archived: true, folder: "", cards: [], createdAt: new Date().toISOString() };
    state.decks.push(target);
  }
  card.slain = { deckId: deck.id, deckTitle: deck.title, suspended: !!card.suspended, at: new Date().toISOString() };
  card.suspended = true;
  deck.cards = deck.cards.filter((c) => c.id !== card.id);
  target.cards.push(card);
  syncDrafts(state, deck, card, true);
  relocateLinks(state, deck.id, target.id, card.id, { slainFrom: deck.id });
  // Keep attempt records and finished-round history unchanged; strip slain cards from open rounds and clear pending
  // retries/corrections on unclosed summary screens (#1449, #2419).
  cleanRunsForSlainCard(state, deck.id, card.id);
  return { deckId: target.id, cardId: card.id };
}

/**
 * The slain question a restore names. A slain question keeps its id, so two decks' `q1` can both be in the slay deck: it is told apart by the deck it came from
 * (`card.slain.deckId`). The caller names that deck as `originDeckId`, or as `deckId` when that is not the slay deck (the undo of a slay knows only the original
 * deck). With no origin the id alone names the question only while the slay deck holds one such question: otherwise refuse, never restore the first.
 */
function slainCardOf(state, args) {
  const slay = state.decks.find(isSlayDeck);
  const held = (slay?.cards || []).filter((c) => c.id === args?.cardId && c.slain);
  const origin = args.originDeckId ?? (args.deckId && args.deckId !== slay?.id ? args.deckId : undefined);
  const named = origin === undefined ? held : held.filter((c) => c.slain.deckId === origin);
  if (!named.length) throw new Error("这道题不在斩题组中");
  if (named.length > 1) throw new Error("斩题组里有不止一道同编号的题，请在斩题组里选中要恢复的那一道");
  return { deck: slay, card: named[0], shared: held.length > 1 };
}

export function restoreSlainCard(state, args) {
  const { deck, card, shared } = slainCardOf(state, args);
  const original = get(state.decks, card.slain.deckId, "原题组");
  if (original.cards.length >= 100 || state.drafts.some((d) => d.editingDeckId === original.id && d.cards.length >= 100)) throw new Error("原题组或其草稿已达到 100 题，请先整理后恢复");
  card.suspended = card.slain.suspended;
  delete card.slain;
  deck.cards = deck.cards.filter((c) => c !== card);
  original.cards.push(card);
  syncDrafts(state, original, card, false);
  // The links that follow this question back: those noted as its own when it was slain. A link moved by a slay before that note existed says nothing: it is this
  // question's while no other slain question has the id; with another one, only a link held by the question's own deck (or the draft editing it) is taken, and
  // one from a third deck waits for the last of them to be restored.
  const ownDeck = (holder) => holder.id === original.id || holder.editingDeckId === original.id;
  relocateLinks(state, deck.id, original.id, card.id, { mine: (ref, holder) => (ref.slainFrom !== undefined ? ref.slainFrom === original.id : !shared || ownDeck(holder)) });
  return { deckId: original.id, cardId: card.id, title: original.title };
}
