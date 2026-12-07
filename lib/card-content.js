
import { CARD_KINDS, initialReview, optionOrder, validateDeck } from "./domain.js";
import { hasOptions, kindOf } from "./card-kinds.js";
import { findCard } from "./prereq.js";
import { followupDigest } from "./followup.js";
import { translateSource } from "./translation-source.js";
import { CLOZE_MARK, clozeContext, isClozeStemCopy } from "./cloze-text.js";
import { isCaseDeck } from "./case-study.js";
import { isSlayDeck } from "./slay.js";
import { gradingPending, landOnWaiting } from "./contexts/study/grading-marker.js";
import { runOpen } from "./study-state.js";


const UNGRADABLE_ISSUE = /(?:expected object|answer is required|prompt is required|need 3–6 options|options have an invalid shape|invalid correct option count|duplicate option id|each option requires|cloze |scoring rubric|acceptance criteria|unsupported kind)/i;

function markPublicationIssues(deck, sources) {
  const issues = deck.cards.map(() => []);
  for (const issue of validateDeck(deck, sources).errors) {
    const match = /^Card (\d+): (.*)$/.exec(issue);
    if (match && issues[Number(match[1]) - 1])
      issues[Number(match[1]) - 1].push(match[2]);
  }
  deck.cards.forEach((card, index) => {
    if (issues[index].length) {
      card.publicationIssues = issues[index];
      card.publicationUngrable = issues[index].some((issue) => UNGRADABLE_ISSUE.test(issue));
    } else {
      delete card.publicationIssues;
      delete card.publicationUngrable;
    }
  });
}

const EDITABLE = ["topic", "objective", "prompt", "answer", "hint", "explanation", "misconception", "rubric", "rubricCriteria", "marks", "options", "citations", "cloze", "companionRef"];
const SCORING_FIELDS = ["rubric", "rubricCriteria", "marks"];

const scoringKey = (card) => SCORING_FIELDS.some((key) => card[key] != null)
  ? [SCORING_FIELDS.map((key) => card[key] ?? null)] : [];

/* What a question is: its kind, wording, answer, options and blanks, and how an open or hands-on question is scored (its rubric, criteria and marks). Another
   rubric is another question: answers graded against the old one no longer stand, a running exam must not change under its learner. A card with no rubric
   fields serializes as it always did (the digest derived criteria are kept under, lib/rubric-grading.js, is stored in the library). */
const substance = (c) =>
  JSON.stringify([
    c.kind,
    c.prompt,
    c.answer,
    (c.options || []).map((o) => [o.id, o.text, o.correct]),
    c.cloze ? [c.cloze.text, c.cloze.answers] : null,
    ...scoringKey(c),
  ]);

const GRADING_EDIT_BUSY = "这道题正在批改，等结果出来再修改题目、答案或评分标准";
const CASE_KIND_LOCKED = "案例分析题组的题目不能改题型：改了就没有评分标准，这道题也会从案例卷里消失";
const EDIT_BLOCKED = "CARD_EDIT_BLOCKED";

const holdsCard = (run, entry, deckId, cardId) => (entry.deckId ?? run.deckId) === deckId && entry.card.id === cardId;

function assertCardEditable(state, deck, card, { changesQuestion = true, keepAnswered = false } = {}) {
  const refuse = (message) => { throw Object.assign(new Error(message), { code: EDIT_BLOCKED }); };
  if (isSlayDeck(deck)) refuse("请先将题目恢复到原题组再编辑");
  if (!changesQuestion) return;
  const runs = state.runs || [];
  const carries = (run, entry) => holdsCard(run, entry, deck.id, card.id);
  if (!keepAnswered && runs.some((run) => run.mode !== "exam" && runOpen(run) &&
    run.entries.some((entry) => carries(run, entry) && gradingPending(entry)))) refuse(GRADING_EDIT_BUSY);
  if (runs.some((run) => run.mode === "exam" && !run.closedAt && run.entries.some((entry) => carries(run, entry))))
    refuse("Finish or end the active exam before changing this question or its answer");
}

const substantiveChange = (from, to) => substance(from) !== substance(to) && !onlyAddedClozeAccept(from, to);

function pruneEntries(run, removed, deckId, cardId) {
  const isRemoved = (entry) => removed.has(entry);
  const removedBefore = run.entries.slice(0, run.index).filter(isRemoved).length;
  const currentRemoved = isRemoved(run.entries[run.index]);
  run.entries = run.entries.filter((entry) => !isRemoved(entry));
  run.index = Math.min(run.entries.length, Math.max(0, run.index - removedBefore));
  if (currentRemoved) landOnWaiting(run);
  for (const entry of run.entries) {
    if (holdsCard(run, entry, deckId, cardId) && entry.feedback?.retryQueued) entry.feedback.retryQueued = false;
  }
}

function syncKeptAnswered(entry, next) {
  if (answerKey(entry.card) === answerKey(next)) {
    entry.card = structuredClone(next);
    delete entry.keepSnapshot;
    return 1;
  }
  entry.keepSnapshot = true;
  return 0;
}

const keepPinnedOnNonSubstantive = (entry, next, { substantive, keepAnswered }) =>
  !keepAnswered && !substantive && !!entry.keepSnapshot && (!!entry.feedback || substantiveChange(entry.card, next));

function syncOpenEntry(run, entry, next, opts) {
  if (opts.changed && gradingPending(entry)) { entry.keepSnapshot = true; return { reset: false, refreshed: 0 }; }
  // A background fix must not change an unanswered question while it is on screen.
  if (opts.keepAnswered && !entry.feedback && run.entries[run.index] === entry) { entry.keepSnapshot = true; return { reset: false, refreshed: 0 }; }
  // A coach fix after answering must not wipe the feedback on screen.
  if (opts.keepAnswered && entry.feedback) return { reset: false, refreshed: syncKeptAnswered(entry, next) };
  if (keepPinnedOnNonSubstantive(entry, next, opts)) return { reset: false, refreshed: 0 };
  return { reset: syncReviewEntry(entry, next), refreshed: 1 };
}

function handleRetryAction(entry, next, { substantive, keepAnswered, hasPrimary, hasWaitingPrimary }) {
  if (keepAnswered) {
    if (answerKey(entry.card) === answerKey(next)) return "sync";
    return hasPrimary ? "drop" : "demote";
  }
  if (!substantive || !substantiveChange(entry.card, next)) return "sync";
  if (hasWaitingPrimary) return "drop";
  return hasPrimary ? "sync" : "demote";
}

function syncRetryEntry(run, entry, next, ctx) {
  if (ctx.changed && gradingPending(entry)) { entry.keepSnapshot = true; return { reset: false, refreshed: 0 }; }
  if (ctx.keepAnswered && !entry.feedback && run.entries[run.index] === entry) { entry.keepSnapshot = true; return { reset: false, refreshed: 0 }; }
  if (ctx.keepAnswered && entry.feedback) return { reset: false, refreshed: syncKeptAnswered(entry, next) };
  const action = handleRetryAction(entry, next, ctx);
  if (action === "drop") return { drop: true, reset: true, refreshed: 0 };
  if (action === "demote") delete entry.retry;
  return syncOpenEntry(run, entry, next, ctx);
}

function syncOpenRunCard(run, deckId, next, opts) {
  const matching = run.entries.filter((entry) => holdsCard(run, entry, deckId, next.id));
  let resetEntry = false;
  let refreshed = 0;
  for (const entry of matching) {
    if (entry.retry) continue;
    const out = syncOpenEntry(run, entry, next, opts);
    resetEntry = out.reset || resetEntry;
    refreshed += out.refreshed;
  }
  const ctx = {
    ...opts,
    hasPrimary: matching.some((entry) => !entry.retry),
    hasWaitingPrimary: matching.some((entry) => !entry.retry && !entry.feedback && !gradingPending(entry)),
  };
  const removedRetries = new Set();
  for (const entry of matching) {
    if (!entry.retry) continue;
    const out = syncRetryEntry(run, entry, next, ctx);
    if (out.drop) removedRetries.add(entry);
    resetEntry = out.reset || resetEntry;
    refreshed += out.refreshed;
  }
  if (removedRetries.size) pruneEntries(run, removedRetries, deckId, next.id);
  if (resetEntry) run.queueVersion = (run.queueVersion || 0) + 1;
  return refreshed;
}

function applyCardContent(s, ref, content, revision, { keepAnswered = false, keepSchedule = false, kind, drop = [] } = {}) {
  const { deck, card } = findCard(s, ref),
    index = deck.cards.indexOf(card);
  // `kind` is set only by card.convert (#550); every other edit keeps the kind the card has. `drop`: the fields the new kind does not have.
  const next = { ...card, ...content, id: card.id, kind: kind ?? card.kind };
  if (next.companionRef === null) delete next.companionRef;
  for (const key of drop) delete next[key];
  // A model can echo null for an unused field. Keep actual scoring changes subject to validation.
  for (const key of SCORING_FIELDS) if (next[key] === null && card[key] == null) delete next[key];
  const changed = substance(card) !== substance(next);
  const substantive = changed && !onlyAddedClozeAccept(card, next);
  const reset = !keepSchedule && substantive;
  assertCardEditable(s, deck, card, { changesQuestion: changed, keepAnswered });
  const cards = deck.cards.map((c, i) => (i === index ? next : c));
  const ofCard = (list) => validateDeck({ title: deck.title, systemKind: deck.systemKind, cards: list }, s.sources).errors.filter((e) => e.startsWith(`Card ${index + 1}:`));
  const errors = ofCard(cards);
  // What the card already fails, judged by today's rules on the deck as it stands (an older deck can hold what a newer rule refuses, such as two cloze cards with
  // the same sentence), and what it was marked with when it was published: an edit is refused only for an error it adds.
  const previousIssues = new Set([...(card.publicationIssues || []).map((issue) => `Card ${index + 1}: ${issue}`), ...ofCard(deck.cards)]);
  if (errors.some((issue) => !previousIssues.has(issue))) throw new Error(errors.join("\n"));
  // A case set's paper is its open questions with a rubric: a question that changes kind loses its rubric and is gone from the paper (the deck check above refuses an emptied rubric).
  if (isCaseDeck(deck) && next.kind !== card.kind) throw new Error(CASE_KIND_LOCKED);
  const previous = cardQuestionContent(card);
  next.review = reset ? initialReview(s.settings) : card.review;
  // 讲清楚过 (#1016) and the Socratic drawer's record (#1316, #1325) follow the review: what was said about the old question says nothing about the new one.
  if (reset) { delete next.retell; delete next.socratic; }
  next.revisions = revision
    ? [...(card.revisions || []), { at: new Date().toISOString(), reason: revision, content: previous }].slice(-5)
    : (card.revisions || []).slice(0, -1);
  /* 追问是学习者自己问出来的，不能因为改题就消失：把它们的内容摘要迁到新版
     题目上（内容变了的标 stale，界面提示这条基于旧版题目），而不是留在旧摘要
     下再也显示不出来。 */
  if (card.followups?.length) next.followups = migrateFollowups(card, next, { markStale: reset });
  delete next.followupSuggestions;
  if (translateSource(card).digest !== translateSource(next).digest) delete next.terms;
  deck.cards[index] = next;
  if (card.publicationIssues?.length) markPublicationIssues(deck, s.sources);
  const editing = s.drafts.find((d) => d.editingDeckId === deck.id);
  if (editing) {
    editing.cards = editing.cards.map((c) => (c.id === card.id ? structuredClone(next) : c));
    editing.draftVersion = (editing.draftVersion || 0) + 1;
  }
  let refreshed = 0;
  /* Only a round that is still open follows the edit. A round that finished by itself (every question answered, nobody closed it) keeps what it was
     graded on, and so does an exam: its questions are the paper the learner sat. */
  for (const run of s.runs) {
    if (run.closedAt || run.mode === "exam") continue;
    if (!runOpen(run)) {
      // A queue edit or a correction can reopen a naturally finished round. Preserve its answer then too.
      for (const entry of run.entries) {
        if (holdsCard(run, entry, deck.id, card.id) && changed && entry.feedback) entry.keepSnapshot = true;
      }
      continue;
    }
    refreshed += syncOpenRunCard(run, deck.id, next, { changed, substantive, keepAnswered });
  }
  return { deckId: deck.id, cardId: card.id, scheduleReset: reset, revisions: next.revisions.length, refreshedInOpenRuns: refreshed };
}

const answerKey = (c) =>
  JSON.stringify([
    c.kind,
    (c.options || []).map((o) => [o.id, o.correct === true]).sort(),
    c.cloze ? c.cloze.answers?.map((a) => [a.id, a.value]) : null,
    ...scoringKey(c),
  ]);

const HIDDEN_CLOZE_STEM = "填空题的题干是带空位的那句话。这次想改题干，却没有改到那句话，所以没有保存，题目保持原样（改题干要改 cloze.text，并保留原有的 {{…}} 空位标记）";

/* A card whose prompt is its sentence a second time keeps the two together, and its stem changes in that sentence or not at all. On any card a new
   stem it would not draw is refused, with a reason a repair sends back to its model, instead of being saved and announced while the question stays. */
function keepClozeStemShown(card, content) {
  const before = String(card.prompt ?? "").trim();
  const asked = typeof content.prompt === "string" ? content.prompt.trim() : before;
  const sentence = String(content.cloze?.text ?? card.cloze.text);
  const reworded = sentence.trim() !== String(card.cloze.text).trim();
  const secondCopy = isClozeStemCopy(before, card.cloze);
  if (asked === before) {
    if (secondCopy && content.cloze && (reworded || !isClozeStemCopy(asked, content.cloze))) content.prompt = sentence;
    return;
  }
  // The sentence changes too, or the second copy is only brought back to it.
  if (reworded || asked === sentence.trim()) return;
  if ((before && secondCopy) || !clozeContext({ ...card, ...content })) throw new Error(HIDDEN_CLOZE_STEM);
}

function patchContent(card, raw, { allowEmpty = false } = {}) {
  const patch = raw && typeof raw === "object" ? raw : {};
  // The kind is not an edit (#550): a different kind is a conversion, with its own checks and its own action.
  if (patch.kind !== undefined && patch.kind !== card.kind)
    throw new Error(`kind is not editable with card.update; use card.convert {cardId, deckId?, kind: "${patch.kind}", patch, reason} to turn this ${card.kind} question into another kind`);
  const content = {};
  for (const key of EDITABLE) if (patch[key] !== undefined) content[key] = patch[key];
  if (!Object.keys(content).length) {
    if (allowEmpty) return content;
    throw new Error(patch.kind !== undefined ? `This question is already ${card.kind}; nothing else to update` : "Nothing to update");
  }
  if (card.kind === "cloze") {
    // A cloze card shows cloze.text, not prompt. Patches may change just the
    // text (answers stay), and a reworded prompt that carries exactly the
    // card's blank markers is the new cloze text too (an unchanged one echoed
    // back is not: it may be an older wording).
    if (content.cloze && typeof content.cloze === "object")
      content.cloze = { ...card.cloze, ...content.cloze, answers: content.cloze.answers ?? card.cloze?.answers };
    const ids = (text) => JSON.stringify([...String(text).matchAll(CLOZE_MARK)].map((m) => m[1]).sort());
    if (!content.cloze && typeof content.prompt === "string" && content.prompt !== card.prompt && card.cloze?.answers?.length &&
      ids(content.prompt) === JSON.stringify(card.cloze.answers.map((x) => x.id).sort()))
      content.cloze = { ...card.cloze, text: content.prompt };
    if (card.cloze?.text) keepClozeStemShown(card, content);
  }
  if (content.cloze !== undefined && card.kind !== "cloze") delete content.cloze;
  /* 修题 must not change what kind of question this is: blank markers {{…}} on a card that is not a fill-in-the-blank would be shown to the learner as raw text. */
  if (card.kind !== "cloze") {
    const marker = /\{\{[^{}]+\}\}/, introduced = (key) => {
      const was = card[key], next = content[key];
      if (Array.isArray(next)) return next.some((option, index) => marker.test(String(option?.text ?? "")) && !marker.test(String((was?.find?.((x) => x.id === option?.id) ?? was?.[index])?.text ?? "")));
      return typeof next === "string" && marker.test(next) && !marker.test(String(was ?? ""));
    };
    if (["prompt", "answer", "hint", "explanation", "misconception", "options"].some(introduced))
      throw new Error("这不是填空题，题目、答案和选项里不能出现 {{…}} 填空标记；请保持原题型，把题干写成完整的问句");
  }
  if (!Object.keys(content).length && !allowEmpty) throw new Error("Nothing to update");
  // Options may be patched by id, e.g. only their explanations.
  if (Array.isArray(content.options) && card.options) {
    const byId = (o) => card.options.find((x) => x.id === o?.id);
    content.options = content.options.every(byId)
      ? card.options.map((o) => ({ ...o, ...content.options.find((x) => x.id === o.id) }))
      : content.options.map((o) => ({ ...(byId(o) || {}), ...o }));
  }
  return content;
}

/* What each kind of question has besides the shared fields; a conversion drops what the new kind does not have, so no stale options or blanks stay behind. */
const KIND_FIELDS = Object.fromEntries(CARD_KINDS.map((kind) =>
  [kind, hasOptions(kind) ? ["options"] : kind === "cloze" ? ["cloze"] : kind === "open" || kind === "task" ? ["rubric", "rubricCriteria", "marks"] : []]));
const ALL_KIND_FIELDS = [...new Set(Object.values(KIND_FIELDS).flat())];

/**
 * 改题型 (#550): the content of `card` as a question of `kind`, from `raw` (the same fields card.update takes). The new kind's structure must be
 * complete after the patch (the options and their correct answers of quiz / multi, the blanks of cloze, the rubric of open): the deck check
 * in applyCardContent refuses anything else, with its reason. Returns { content, kind, drop }.
 */
function convertContent(card, kind, raw) {
  if (!CARD_KINDS.includes(kind)) throw new Error(`kind must be one of ${CARD_KINDS.join(", ")}`);
  if (kind === card.kind) throw new Error(`This question is already ${kind}; use card.update to change its content`);
  // The patch is read as an edit of a question of the new kind: a cloze patch keeps its blanks, and no other kind may gain {{…}} markers.
  const target = { ...card, kind, ...(kind === "cloze" ? {} : { cloze: undefined }) };
  const content = patchContent(target, { ...(raw && typeof raw === "object" ? raw : {}), kind }, { allowEmpty: true });
  if (kind === "cloze" && !content.cloze) throw new Error("A cloze question needs patch.cloze {text with {{id}} blanks, answers:[{id,value}]}");
  if (hasOptions(kind) && !content.options && !card.options?.length)
    throw new Error(`A ${kind} question needs patch.options: ${kindOf(kind).options.min === kindOf(kind).options.max ? `exactly ${kindOf(kind).options.min}` : `${kindOf(kind).options.min}–${kindOf(kind).options.max}`} options, each {id,text,correct,explanation}`);
  if (kind === "open" && !content.rubric && !card.rubric) throw new Error("An open question needs patch.rubric: how an answer is scored");
  if (kind === "task" && !content.rubric && !card.rubric) throw new Error("A task question needs patch.rubric: the acceptance criteria");
  const keep = new Set(KIND_FIELDS[kind]);
  return { content, kind, drop: ALL_KIND_FIELDS.filter((key) => !keep.has(key) && content[key] === undefined) };
}

/** card.revert of a conversion: the earlier version's kind, and the fields of the current kind it did not have. */
function revertShape(content) {
  const kind = CARD_KINDS.includes(content?.kind) ? content.kind : undefined;
  return kind ? { kind, drop: ALL_KIND_FIELDS.filter((key) => content[key] === undefined) } : {};
}

/** True when `next` differs from `prev` solely by appending accepted synonyms to existing cloze blanks (keeping prompt, text, primary answers, and every existing accept intact). */
function onlyAddedClozeAccept(prev, next) {
  if (!Array.isArray(prev?.cloze?.answers) || !Array.isArray(next?.cloze?.answers)) return false;
  const stripAccept = (c) => ({
    ...c,
    cloze: {
      ...c.cloze,
      answers: c.cloze.answers.map((ans) =>
        (ans && typeof ans === "object" ? (({ accept: _accept, ...rest }) => rest)(ans) : ans)),
    },
  });
  if (substance(stripAccept(prev)) !== substance(stripAccept(next))) return false;
  const prevAnswers = prev.cloze.answers;
  const nextAnswers = next.cloze.answers;
  if (prevAnswers.length !== nextAnswers.length) return false;
  return prevAnswers.every((pa, i) => {
    const na = nextAnswers[i];
    if (!pa || typeof pa !== "object" || !na || typeof na !== "object" || pa.id !== na.id || pa.value !== na.value) return false;
    const prevAccept = Array.isArray(pa.accept) ? pa.accept : [];
    const nextAccept = new Set(Array.isArray(na.accept) ? na.accept : []);
    return prevAccept.every((item) => nextAccept.has(item));
  });
}

function syncReviewEntry(entry, next) {
  const reset = substantiveChange(entry.card, next);
  const sameOptions = JSON.stringify((entry.card.options || []).map((o) => [o.id, o.correct])) ===
    JSON.stringify((next.options || []).map((o) => [o.id, o.correct]));
  if (reset) {
    // Only a question the learner already answered needs "please answer again".
    const hadAnswer = !!entry.feedback || !!entry.revealed;
    if (entry.feedback) entry.previousVersions = [...(entry.previousVersions || []), {
      card: structuredClone(entry.card), feedback: structuredClone(entry.feedback),
      order: entry.order ? [...entry.order] : undefined,
      signature: entry.signature, at: new Date().toISOString(),
    }];
    entry.feedback = null;
    entry.revealed = false;
    entry.selected = null;
    delete entry.signature;
    delete entry.reviewBefore;
    delete entry.revealedBefore;
    delete entry.lastAttemptId;
    delete entry.answeredAt;
    delete entry.prerequisitesCredited;
    delete entry.creditedAt;
    delete entry.draftBeforeAnswer;
    delete entry.keepSnapshot;
    entry.startedAt = Date.now();
    entry.contentUpdated = hadAnswer;
  }
  entry.card = structuredClone(next);
  if (!sameOptions && next.options) entry.order = optionOrder(next);
  return reset;
}

/**
 * Non-content fields written directly onto library cards outside what the question asks:
 * learner schedules, flags, links, revisions, deck-part & lifecycle stamps, Q&A follow-ups,
 * cached suggestions/translations/terms/rubrics, focus/slain markers, the link a companion lesson writes onto a card (`companionRef`), and the Socratic drawer's record (#1316).
 * Shared single source of truth for `contentKey(card)` and `lib/teaching.js` snapshots/prompts.
 */
const NON_CONTENT_CARD_FIELDS = Object.freeze([
  "review",
  "flag",
  "suspended",
  "requires",
  "revisions",
  "part",
  "retell",
  "socratic",
  "followups",
  "followupSuggestions",
  "translation",
  "terms",
  "focus",
  "companionRef",
  "autoRubric",
  "addedAt",
  "slain",
  "answerCard",
]);
const NON_CONTENT_CARD_FIELD_SET = new Set(NON_CONTENT_CARD_FIELDS);

/** Pure projection of a card holding only what the question asks (no learner records or derived caches). `alsoKeep`: fields of the list to keep anyway (lib/teaching.js reads an older save). */
function cardQuestionContent(card, alsoKeep = []) {
  if (!card || typeof card !== "object") return card;
  const content = {};
  for (const [key, value] of Object.entries(card)) {
    if (!NON_CONTENT_CARD_FIELD_SET.has(key) || alsoKeep.includes(key)) content[key] = value;
  }
  return content;
}

/**
 * Carry learner follow-ups from `previous` to `next`, migrating the content digest when the
 * question changed and stamping `staleFrom` when `markStale` is true.
 */
function migrateFollowups(previous, next, { markStale = false, at = new Date().toISOString() } = {}) {
  if (!previous?.followups?.length) return undefined;
  const before = followupDigest(previous),
    after = followupDigest(next);
  if (before === after) return structuredClone(previous.followups);
  return previous.followups.map((item) =>
    item.digest === before
      ? { ...structuredClone(item), digest: after, ...(markStale ? { staleFrom: item.staleFrom || at } : {}) }
      : structuredClone(item),
  );
}

const contentKey = (card) => JSON.stringify(cardQuestionContent(card));

/** What a queued coach rewrite compares. A publication check (markPublicationIssues) writes its markers onto the card: one that lands during the model call changes what is shown, not what the question asks. */
const PUBLICATION_MARKER_FIELDS = Object.freeze(["publicationIssues", "publicationUngrable"]);
const rewriteKey = (card) => contentKey(Object.fromEntries(Object.entries(card || {}).filter(([key]) => !PUBLICATION_MARKER_FIELDS.includes(key))));

export { EDIT_BLOCKED, CASE_KIND_LOCKED, UNGRADABLE_ISSUE, markPublicationIssues, EDITABLE, NON_CONTENT_CARD_FIELDS, cardQuestionContent, migrateFollowups, substance, onlyAddedClozeAccept, assertCardEditable, applyCardContent, answerKey, patchContent, convertContent, revertShape, syncReviewEntry, contentKey, rewriteKey };
