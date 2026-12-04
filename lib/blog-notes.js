import { id, get, required } from "./util.js";
import { findCard } from "./prereq.js";
import { cardRef } from "./mastery.js";
import { csdnArticle } from "./adapters/csdn-public.js";
import { validImageMarkdown } from './study-image-markdown.js';
import {
  heldFollowupIds,
  noteStudyDay,
  parseAutoQuestionNoteTitle,
  formatDailyQuestionNoteTitle,
  inferNoteCardsCourse,
  stripLeadingAutoNoteHeading,
} from './contexts/notes/question-note.js';

export const isDailyWriting = note => ['daily-recap', 'daily-recap-history'].includes(note?.kind);
const MAX_ARTICLE_CARDS = 30;
const MAX_QUESTION_NOTE_CARDS = 200;
const defaultIsRunning = generation => generation?.status === 'running';

function noteRefDeckId(state, ref) {
  if (ref?.deckId) return ref.deckId;
  try { return findCard(state, ref).deck.id; } catch { return undefined; }
}

const sameCardRef = (state, ref, { deckId, cardId }) =>
  ref?.cardId === cardId && Boolean(deckId) && noteRefDeckId(state, ref) === deckId;

function resolveNoteCard(state, ref) {
  if (typeof ref?.deckId === "string" && ref.deckId) {
    const deck = (state.decks || []).find((d) => d.id === ref.deckId);
    const card = deck?.cards?.find((c) => c.id === ref?.cardId);
    if (deck && card) return { deck, card };
    throw new Error(`Question not found (cardId ${ref?.cardId || "missing"})`);
  }
  return findCard(state, ref);
}

const cardRefKey = (state, ref) => cardRef(noteRefDeckId(state, ref) || '', ref?.cardId || '');

function mergeCardRef(state, mergedCards, ref) {
  const key = cardRefKey(state, ref);
  const existing = mergedCards.get(key);
  if (!existing || (!existing.deckId && ref?.deckId)) mergedCards.set(key, ref);
}

function countUniqueNewCardRefs(state, existingMap, refs) {
  const added = new Set();
  for (const ref of refs || []) {
    const key = cardRefKey(state, ref);
    if (!existingMap.has(key)) added.add(key);
  }
  return added.size;
}

export function checkNoteRevision(note, expectedRevision) {
  if (expectedRevision !== undefined && expectedRevision !== (note.revision || 0))
    throw new Error("笔记已有更新，请重新打开后核对；当前输入仍保留在本地草稿中");
}

export function noteView(state, note) {
  const cards = note.cards.map(ref => {
    const deck = state.decks.find(item => item.id === ref.deckId);
    const card = deck?.cards.find(item => item.id === ref.cardId);
    return { ...ref, prompt: card?.prompt || "", deckTitle: deck?.title || "",
      course: deck?.course ?? deck?.folder ?? "", missing: !card };
  });
  const { fragments: _fragments, ...daily } = note.daily || {};
  return { ...note, ...(note.daily ? { daily } : {}), revision: note.revision || 0, cards,
    courses: [...new Set([...cards.map(card => card.course), ...(isDailyWriting(note) ? [note.daily?.course] : [])].filter(Boolean))] };
}

const isOpenQuestionNote = note => note?.status === "draft" && !isDailyWriting(note) && note.origin !== "article";

function noteDayOf(state, note) {
  if (typeof note?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(note.day)) return note.day;
  const parsed = parseAutoQuestionNoteTitle(note?.title);
  if (parsed?.day) return parsed.day;
  return note?.createdAt ? noteStudyDay(state, note.createdAt) : noteStudyDay(state);
}

/** An open question-note draft that already holds every card in `cards`. */
export function openQuestionDraftHolding(state, cards) {
  if (!Array.isArray(cards) || !cards.length) return undefined;
  if (cards.length === 1) return openQuestionDraftForCard(state, cards[0].cardId, cards[0].deckId);
  return (state.notes || []).find(note => isOpenQuestionNote(note)
    && cards.every(card => note.cards.some(ref => sameCardRef(state, ref, card))));
}

/** The open question-note draft for a `(cardId, deckId)` pair (whether single-card or multi-card daily course note). */
export const openQuestionDraftForCard = (state, cardId, deckId) => {
  const notes = state.notes || [];
  deckId ||= noteRefDeckId(state, { cardId });
  if (!deckId) return undefined;
  const exact = notes.find(note =>
    isOpenQuestionNote(note) && note.cards.some(ref => ref?.cardId === cardId && ref?.deckId === deckId));
  if (exact) return exact;
  return notes.find(note =>
    isOpenQuestionNote(note) && note.cards.some(ref => sameCardRef(state, ref, { deckId, cardId })));
};

/** Today's open question-note draft for `(day, course)` (1 day + 1 course = 1 study note). */
export function openDailyCourseDraft(state, { day, course, isRunning = defaultIsRunning }) {
  if (!day || course === null || course === undefined) return undefined;
  return (state.notes || []).find(note =>
    isOpenQuestionNote(note) && !isRunning(note.generation)
    && noteDayOf(state, note) === day
    && inferNoteCardsCourse(state, note.cards, note.title) === course);
}

/** Compatibility helper: open question draft already holding `cards`, or today's `(day, course)` draft when given. */
export const openDraftOf = (state, cards, options) => {
  const existing = openQuestionDraftHolding(state, cards);
  if (existing) return existing;
  if (options?.day) {
    const course = options.course !== undefined ? options.course : inferNoteCardsCourse(state, cards);
    return openDailyCourseDraft(state, { day: options.day, course, isRunning: options.isRunning });
  }
  return undefined;
};

function replaceLeadingAutoHeading(markdown, oldTitle, nextTitle) {
  const raw = String(markdown ?? '');
  if (!raw.trim()) return `# ${nextTitle}\n`;
  const stripped = stripLeadingAutoNoteHeading(raw, oldTitle);
  return stripped ? `# ${nextTitle}\n\n${stripped}\n` : `# ${nextTitle}\n`;
}

export function createNote(state, input) {
  const origin = input.reuse === true || input.prefill === true ? "question" : "article";
  const maxCards = origin === "question" ? MAX_QUESTION_NOTE_CARDS : MAX_ARTICLE_CARDS;
  if (!Array.isArray(input.cards) || !input.cards.length || input.cards.length > maxCards)
    throw new Error("请选择 1–30 道题成文");
  const cards = [...new Map(input.cards.map((ref) => {
    const { deck, card } = resolveNoteCard(state, ref);
    const resolved = { deckId: deck.id, cardId: card.id };
    return [cardRef(deck.id, card.id), resolved];
  })).values()];
  const parsed = parseAutoQuestionNoteTitle(input.title);
  const day = input.day || parsed?.day || noteStudyDay(state);
  const course = inferNoteCardsCourse(state, cards);
  // 1) Re-clicking 写笔记 on a question already inside an open question draft reopens that draft without duplicating anything.
  if (input.reuse === true) {
    const same = openQuestionDraftHolding(state, cards);
    if (same) return { ...noteView(state, same), reused: true };
    // 2) Same day + same course appends into today's open course study note instead of spawning another 1-card row.
    const daily = course !== null ? openDailyCourseDraft(state, { day, course, isRunning: input.isRunning }) : undefined;
    if (daily && daily.cards.length + cards.length <= MAX_QUESTION_NOTE_CARDS) {
      const addedCards = cards.filter(card => !daily.cards.some(ref => sameCardRef(state, ref, card)));
      if (!addedCards.length) return { ...noteView(state, daily), reused: true };
      daily.cards = [...daily.cards, ...addedCards];
      daily.day ||= day;
      const autoTitle = parseAutoQuestionNoteTitle(daily.title);
      if (autoTitle && (autoTitle.legacy || (course && !autoTitle.course))) {
        const nextTitle = formatDailyQuestionNoteTitle({ day: autoTitle.day, course, language: input.language || autoTitle.language });
        daily.markdown = replaceLeadingAutoHeading(daily.markdown, daily.title, nextTitle);
        daily.title = nextTitle;
      }
      daily.updatedAt = new Date().toISOString();
      daily.revision = (daily.revision || 0) + 1;
      return { ...noteView(state, daily), appended: addedCards };
    }
  }
  let title = required(input.title, "文章标题");
  if (origin === "question" && parsed && (parsed.legacy || (course && !parsed.course))) {
    title = formatDailyQuestionNoteTitle({ day: parsed.day, course: course || parsed.course, language: input.language || parsed.language });
  }
  if (title.length > 200) throw new Error("文章标题过长");
  const now = new Date().toISOString();
  const [h1, h2, h3, h4] = input.language === "en"
    ? ["Core concepts", "Common misconceptions", "Explanation and examples", "Study log"]
    : ["核心概念", "常见误区", "解析与例子", "学习记录"];
  const note = { id: id(), title, cards, markdown: `# ${title}\n\n## ${h1}\n\n## ${h2}\n\n## ${h3}\n\n## ${h4}\n`,
    status: "draft", revision: 0, createdAt: now, updatedAt: now, origin, ...(origin === "question" ? { day } : {}) };
  state.notes.push(note);
  return noteView(state, note);
}

export function saveNote(state, input) {
  const note = get(state.notes, input.id, "笔记");
  if (note.status === "published" && !isDailyWriting(note)) throw new Error("已发布文章不能覆盖，请新建草稿");
  checkNoteRevision(note, input.expectedRevision);
  const previous = JSON.stringify([note.title, note.markdown, note.cards]);
  if (input.title !== undefined) {
    note.title = required(input.title, "文章标题");
    if (note.title.length > 200) throw new Error("文章标题过长");
  }
  if (input.markdown !== undefined) {
    if (!validImageMarkdown(input.markdown))
      throw new Error("Markdown 内容过长");
    note.markdown = input.markdown;
  }
  if (Array.isArray(input.cards)) {
    const maxCards = note.origin === "article" ? MAX_ARTICLE_CARDS : MAX_QUESTION_NOTE_CARDS;
    if (!isDailyWriting(note) && input.cards.length > maxCards) throw new Error("请选择 1–30 道题");
    const existingCards = note.cards || [];
    note.cards = [...new Map(input.cards.map((ref) => {
      let resolved;
      try {
        const { deck, card } = resolveNoteCard(state, ref);
        resolved = { deckId: deck.id, cardId: card.id };
      } catch (err) {
        const existing = typeof ref?.cardId === "string" && ref.cardId
          ? existingCards.find((e) => e?.cardId === ref.cardId && (e.deckId || "") === (ref.deckId || ""))
          : undefined;
        if (existing) {
          resolved = { deckId: existing.deckId || "", cardId: ref.cardId };
        } else {
          throw err;
        }
      }
      return [cardRef(resolved.deckId, resolved.cardId), resolved];
    })).values()];
  }
  if (previous === JSON.stringify([note.title, note.markdown, note.cards])) return noteView(state, note);
  note.updatedAt = new Date().toISOString();
  note.revision = (note.revision || 0) + 1;
  if (isDailyWriting(note)) note.daily.manualEditedAt = note.updatedAt;
  if (note.generation?.status === "running") note.generation.status = "superseded";
  return noteView(state, note);
}

const BARE_TEMPLATES = new Set([
  "## 核心概念\n\n## 常见误区\n\n## 解析与例子\n\n## 学习记录",
  "## Core concepts\n\n## Common misconceptions\n\n## Explanation and examples\n\n## Study log",
]);

function collectAutoQuestionNoteBuckets(state, isRunning = defaultIsRunning) {
  const buckets = new Map();
  for (const note of state?.notes || []) {
    if (!isOpenQuestionNote(note) || isRunning(note.generation)) continue;
    const parsed = parseAutoQuestionNoteTitle(note.title);
    if (!parsed) continue;
    const course = inferNoteCardsCourse(state, note.cards, note.title);
    if (course === null) continue;
    const key = JSON.stringify([parsed.day, course]);
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = { day: parsed.day, course, language: parsed.language, notes: [], parsed: [] });
    bucket.notes.push(note);
    bucket.parsed.push(parsed);
  }
  return buckets;
}

const needsTitleNormalization = (info, course) =>
  Boolean(info && (info.legacy || (course && (!info.prefixDate || info.course !== course))));

function normalizeQuestionNoteMetadata(note, info, { day, course, dryRun = false }) {
  if (!needsTitleNormalization(info, course)) return false;
  const nextTitle = formatDailyQuestionNoteTitle({ day, course, language: info.language });
  const nextMarkdown = replaceLeadingAutoHeading(note.markdown, note.title, nextTitle);
  const nextOrigin = note.origin || 'question';
  if (note.title === nextTitle && note.markdown === nextMarkdown && note.day === day && note.origin === nextOrigin) {
    return false;
  }
  if (dryRun) return true;
  note.markdown = nextMarkdown;
  note.title = nextTitle;
  note.day = day;
  note.origin = nextOrigin;
  note.revision = (note.revision || 0) + 1;
  return true;
}

function buildAutoNoteMarkdown(title, bodies) {
  const nonBare = bodies.filter(part => !BARE_TEMPLATES.has(part));
  const chosen = nonBare.length ? nonBare : bodies.slice(0, 1);
  return chosen.length ? `# ${title}\n\n${chosen.join('\n\n---\n\n')}\n` : `# ${title}\n`;
}

function processQuestionNoteBucket(state, bucket, { dryRun = false, removed = null } = {}) {
  const { day, course, language, notes, parsed } = bucket;
  if (notes.length === 1) {
    return normalizeQuestionNoteMetadata(notes[0], parsed[0], { day, course, dryRun });
  }

  const nextTitle = formatDailyQuestionNoteTitle({ day, course, language });
  const primary = notes[0];
  const mergedCards = new Map();
  for (const ref of primary.cards || []) mergeCardRef(state, mergedCards, ref);
  const mergedFollowups = [...new Set(primary.followupIds || [])];
  const bodies = [];
  const seenBodies = new Set();
  const pushBody = (body) => {
    if (!body || seenBodies.has(body)) return;
    seenBodies.add(body);
    bodies.push(body);
  };
  pushBody(stripLeadingAutoNoteHeading(primary.markdown, primary.title));
  let latestUpdated = String(primary.updatedAt || primary.createdAt || '');
  const mergedIndices = new Set();

  for (let index = 1; index < notes.length; index++) {
    const fragment = notes[index];
    if (mergedCards.size + countUniqueNewCardRefs(state, mergedCards, fragment.cards) > MAX_QUESTION_NOTE_CARDS) {
      continue;
    }
    const body = stripLeadingAutoNoteHeading(fragment.markdown, fragment.title);
    const nextBodies = [...bodies];
    if (body && !seenBodies.has(body)) nextBodies.push(body);
    const candidateMarkdown = buildAutoNoteMarkdown(nextTitle, nextBodies);
    if (!validImageMarkdown(candidateMarkdown)) continue;

    if (dryRun) return true;
    mergedIndices.add(index);
    if (body) pushBody(body);
    for (const ref of fragment.cards || []) mergeCardRef(state, mergedCards, ref);
    for (const fid of fragment.followupIds || []) if (!mergedFollowups.includes(fid)) mergedFollowups.push(fid);
    const stamp = String(fragment.updatedAt || fragment.createdAt || '');
    if (stamp > latestUpdated) latestUpdated = stamp;
    removed?.add(fragment);
  }

  if (dryRun) {
    return notes.some((note, index) => normalizeQuestionNoteMetadata(note, parsed[index], { day, course, dryRun: true }));
  }

  let changed = false;
  if (mergedIndices.size > 0) {
    primary.title = nextTitle;
    primary.markdown = buildAutoNoteMarkdown(nextTitle, bodies);
    primary.cards = [...mergedCards.values()];
    if (mergedFollowups.length || primary.followupIds) primary.followupIds = mergedFollowups;
    primary.day = day;
    primary.origin ||= 'question';
    if (latestUpdated) primary.updatedAt = latestUpdated;
    primary.revision = (primary.revision || 0) + 1;
    changed = true;
  } else if (normalizeQuestionNoteMetadata(primary, parsed[0], { day, course })) {
    changed = true;
  }

  for (let index = 1; index < notes.length; index++) {
    if (mergedIndices.has(index)) continue;
    if (normalizeQuestionNoteMetadata(notes[index], parsed[index], { day, course })) {
      changed = true;
    }
  }
  return changed;
}

export function questionNotesNeedReconciliation(state, { isRunning = defaultIsRunning } = {}) {
  for (const bucket of collectAutoQuestionNoteBuckets(state, isRunning).values()) {
    if (processQuestionNoteBucket(state, bucket, { dryRun: true })) return true;
  }
  return false;
}

/** Coalesce fragmented auto-titled `学习笔记 · <date>` drafts for the same `(day, course)` non-destructively in place. */
export function reconcileQuestionNotes(state, { isRunning = defaultIsRunning } = {}) {
  const buckets = collectAutoQuestionNoteBuckets(state, isRunning);
  const removed = new Set();
  let changed = false;
  for (const bucket of buckets.values()) {
    if (processQuestionNoteBucket(state, bucket, { dryRun: false, removed })) changed = true;
  }
  if (removed.size) state.notes = (state.notes || []).filter(note => !removed.has(note));
  return changed;
}

/** Pure read-only view of `state` with fragmented auto-titled question notes coalesced (zero mutation when already clean). */
export function coalescedNotesState(state, { isRunning = defaultIsRunning } = {}) {
  if (!questionNotesNeedReconciliation(state, { isRunning })) return state;
  const cloned = {
    ...state,
    notes: (state.notes || []).map(note => ({
      ...note,
      cards: (note.cards || []).map(ref => ({ ...ref })),
      ...(note.followupIds ? { followupIds: [...note.followupIds] } : {}),
    })),
  };
  reconcileQuestionNotes(cloned, { isRunning });
  return cloned;
}

export function publishNoteLink(state, input) {
  const note = get(state.notes, input.id, "笔记");
  checkNoteRevision(note, input.expectedRevision);
  if (!state.csdnHome) throw new Error("请先设置 CSDN 公开博客主页");
  note.publicUrl = csdnArticle(input.url, state.csdnHome);
  if (!isDailyWriting(note)) { note.status = "published"; delete note.markdown; }
  note.publishedAt = new Date().toISOString();
  note.updatedAt = note.publishedAt;
  note.revision = (note.revision || 0) + 1;
  // Linking a public copy does not change the daily writing a running job is revising.
  if (note.kind === 'daily-recap' && note.generation?.status === 'running') note.generation.revision = note.revision;
  return noteView(state, note);
}

/** Notes indexed by cardRef(deckId, cardId). `qa`: the note 存进笔记 under this question writes to; `followupIds`: the Q&A it holds
    now (recorded and still in its text), so 已存进笔记 says what the server would say. */
export function noteBadges(state) {
  const badges = {};
  const targets = new Map();
  for (const note of state.notes || []) {
    const seen = new Set();
    for (const ref of note.cards) {
      const deckId = noteRefDeckId(state, ref), cardId = ref?.cardId;
      if (!deckId || !cardId) continue;
      const key = cardRef(deckId, cardId);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!targets.has(key)) targets.set(key, openQuestionDraftForCard(state, cardId, deckId));
      const target = targets.get(key) === note;
      const card = target ? state.decks?.find(deck => deck.id === deckId)?.cards?.find(item => item.id === cardId) : null;
      (badges[key] ||= []).push({ noteId: note.id, title: note.title,
        status: note.status, url: note.publicUrl || null, qa: target, followupIds: target ? heldFollowupIds(note, card) : [] });
    }
  }
  return badges;
}
