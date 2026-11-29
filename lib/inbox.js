import { id } from "./util.js";
import { INBOX_REGISTRY, isJobKind, inboxDeckTitle } from "./inbox-kinds.js";
import { cardStemText } from "./cloze-text.js";
import { isSlayDeck } from "./slay.js";
import { findCard } from "./prereq.js";

/* 信箱：会话或后台替某道题做完的事（提升质量、关联前置题、按反馈改题、陪学
   回复、定制变式、讲解追问）。学习者往往已经去做下一题了，这里留一条可跳回
   去的记录，而不是让他翻目录找。条目持久化在 s.inbox，只存引用和一句摘要；
   题干与题组名在视图里按当前题库解析，题被删了也不会带着旧内容。 */

/** kind → 标题（中文原文）。种类的全部知识在 lib/inbox-kinds.js；这里只保留旧的导出形状。 */
export const INBOX_KINDS = Object.freeze(Object.fromEntries(Object.entries(INBOX_REGISTRY).map(([kind, info]) => [kind, info.label])));
const MAX_ITEMS = 200;
const VIEW_ITEMS = 50;
const clip = (text, n) => {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

/** The whole text (whitespace trimmed, bounded) for the preview card; the list line is clip()ped from it. */
const full = (text, n = 4000) => String(text ?? "").trim().slice(0, n);

/** Record one finished background result for a card. Call inside store.update. */
export function notify(s, { kind, deckId, cardId, noteId, jobId, filename, sourceIds, detail = "" }) {
  const audio = isJobKind(kind);
  if (!Object.hasOwn(INBOX_KINDS, kind) || (audio ? !jobId : !cardId)) return null;
  if (!Array.isArray(s.inbox)) s.inbox = [];
  const at = new Date().toISOString();
  // Several results of one kind for the same card fold into one unread letter.
  const open = s.inbox.find((m) => !m.read && m.kind === kind &&
    (audio ? m.jobId === jobId : kind === "note" ? m.noteId === noteId : m.cardId === cardId && (m.deckId ?? null) === (deckId || null)));
  if (open) {
    s.inbox.splice(s.inbox.indexOf(open), 1);
    Object.assign(open, { at, detail: full(detail) || open.detail, count: (open.count || 1) + 1 });
    s.inbox.push(open);
    return open;
  }
  const item = { id: id(), kind, deckId: deckId || null, cardId,
    ...(audio ? { jobId, filename: clip(filename, 120), sourceIds: sourceIds || [] } : {}),
    ...(kind === "note" && noteId ? { noteId } : {}), detail: full(detail), at, read: false };
  s.inbox.push(item);
  if (s.inbox.length > MAX_ITEMS) s.inbox.splice(0, s.inbox.length - MAX_ITEMS);
  return item;
}

export function inboxView(s) {
  const items = Array.isArray(s.inbox) ? s.inbox : [];
  const unread = items.filter((m) => !m.read);
  // Never count unread letters that the view cannot expose. Keep every unread
  // result first, then fill the recent-history budget with read letters.
  const readSlots = Math.max(0, VIEW_ITEMS - unread.length);
  const recentRead = readSlots ? items.filter((m) => m.read).slice(-readSlots).reverse() : [];
  const currentCard = (ref) => {
    try { return findCard(s, ref); } catch { return null; }
  };
  return {
    unread: unread.length,
    items: [...unread.reverse(), ...recentRead]
      .map((m) => {
        // The list shows `prompt` and `detail` clipped; `promptFull` and `detailFull` are what the preview card shows.
        const lines = { detail: clip(m.detail, 160), detailFull: m.detail ?? "" };
        if (isJobKind(m.kind)) return { ...m, ...lines, label: INBOX_KINDS[m.kind], prompt: m.filename, promptFull: m.filename ?? "",
          deckTitle: inboxDeckTitle(m.kind), missing: false, canRevert: false };
        const found = currentCard(m);
        const note = m.kind === "note" ? (s.notes || []).find((n) => n.id === m.noteId) : null;
        const latestRevision = found?.card.revisions?.at(-1);
        const promptFull = note ? full(note.title) : found ? full(cardStemText(found.card)) : "";
        return {
          ...m,
          ...lines,
          label: INBOX_KINDS[m.kind],
          deckId: found?.deck.id ?? m.deckId,
          deckTitle: found?.deck.title || "",
          prompt: clip(promptFull, 90),
          promptFull,
          missing: m.kind === "note" ? !note : !found,
          canRevert: (m.kind === "rewrite" &&
            latestRevision?.reason?.startsWith("陪学按反馈修改") &&
            (s.coach || []).some((n) => n.cardId === m.cardId && n.revertable &&
              (n.deckId === found.deck.id || (!n.deckId && currentCard(n)?.deck.id === found.deck.id)))) ||
            (m.kind === "improve" && !!latestRevision &&
              clip(latestRevision.reason, 160) === lines.detail),
        };
      }),
  };
}

/* Why a letter's question cannot be opened now, decided before anything is written: the same three states the interface already words for a
   question moved to the retired deck, one that was paused, and one whose deck is archived. Null when it can be opened. */
const UNAVAILABLE = Object.freeze({
  slain: "已移入斩题组，不再参与复习，可在斩题组恢复。",
  paused: "已暂停这道题：它不再出现在练习和错题里。在题组的管理页点「恢复学习」可以恢复。",
  archived: "请先恢复已归档的题组",
});
export function unavailableQuestion(deck, card) {
  const reason = isSlayDeck(deck) ? "slain" : deck?.archived ? "archived" : card?.suspended ? "paused" : null;
  return reason ? { kind: "unavailable", reason, message: UNAVAILABLE[reason] } : null;
}

/** Mark letters read: explicit ids, every letter for some cards, or all. */
export function markRead(s, { ids, cardIds, all } = {}) {
  if (!Array.isArray(s.inbox)) s.inbox = [];
  const idSet = new Set(Array.isArray(ids) ? ids : []),
    cardSet = new Set(Array.isArray(cardIds) ? cardIds : []);
  let changed = 0;
  for (const m of s.inbox)
    if (!m.read && (all === true || idSet.has(m.id) || cardSet.has(m.cardId))) {
      m.read = true;
      changed++;
    }
  return changed;
}

/** Mark letters unread: explicit ids, every letter for some cards, or all. */
export function markUnread(s, { ids, cardIds, all } = {}) {
  if (!Array.isArray(s.inbox)) s.inbox = [];
  const idSet = new Set(Array.isArray(ids) ? ids : []),
    cardSet = new Set(Array.isArray(cardIds) ? cardIds : []);
  let changed = 0;
  for (const m of s.inbox)
    if (m.read && (all === true || idSet.has(m.id) || cardSet.has(m.cardId))) {
      m.read = false;
      changed++;
    }
  return changed;
}
