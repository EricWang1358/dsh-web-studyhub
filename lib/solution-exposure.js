/* Pure solution-exposure and unseen-status contract (#852 / #847 / #853).
   Whenever a learner reveals, copies, or exports stage requests containing answer blueprints,
   option truth values, candidate answers, or marking rubrics — or inspects answers/explanations
   during representative sample calibration — an immutable exposure receipt is recorded on
   `learner.solutionExposures`. Exposed cards can never count as unseen independent passes;
   batches exposed before card IDs exist honestly downgrade unseen status to `unknown`. */

const MAX_EXPOSURES = 500;
const SOLUTION_PURPOSES = new Set(["blueprint", "author", "review", "repair", "case-author", "case-review"]);

const cleanIds = (list) => [...new Set((Array.isArray(list) ? list : []).filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))];

/**
 * Does a model stage / trace record carry answer blueprints, option truth values, candidate answers, or marking rubrics?
 * Stage 1 (`plan` / `weights`) carries only evidence quotes and learning targets, never answers or rubrics.
 */
export function containsSolutionContent(meta = {}) {
  const purpose = String(meta?.purpose || meta?.kind || "").toLowerCase();
  if (SOLUTION_PURPOSES.has(purpose)) return true;
  const stage = String(meta?.stage || "").toLowerCase();
  if (!stage) return false;
  if (stage.includes("weight") || stage.startsWith("planning ") || stage.startsWith("规划")) return false;
  return /blueprint|answer|author|writ|review|repair|patch|rubric|审阅|修复|写题|答案|蓝图/i.test(stage);
}

function exposureKey(entry) {
  return JSON.stringify([
    entry.source || "request-trace",
    entry.jobId || "",
    entry.draftId || "",
    entry.deckId || "",
    entry.stage || "",
    entry.requirementsVersion || "",
    (entry.cardIds || []).slice().sort(),
    entry.unmapped ? "unmapped" : "mapped",
    entry.relocatedFrom || "",
  ]);
}

// The fields a receipt keeps besides its time, source, action and cards; a receipt that followed its questions to another deck
// (relocateSolutionExposures) names the receipt it came from.
const SCOPE_FIELDS = ["jobId", "draftId", "deckId", "callId", "stage", "requirementsVersion", "requirementsDigest", "relocatedFrom"];
const scopeFieldsOf = (raw) => Object.fromEntries(SCOPE_FIELDS.filter((field) => typeof raw[field] === "string" && raw[field]).map((field) => [field, raw[field]]));

/** Normalize an existing `learner.solutionExposures` array without mutating inputs. */
export function normalizeSolutionExposures(list) {
  if (!Array.isArray(list)) return [];
  return list.filter((item) => item && typeof item === "object" && typeof item.at === "string").map((item) => {
    const cardIds = cleanIds(item.cardIds);
    return {
      id: typeof item.id === "string" && item.id ? item.id : `exp-${item.at}`,
      at: item.at,
      source: typeof item.source === "string" && item.source ? item.source : "request-trace",
      action: typeof item.action === "string" && item.action ? item.action : "reveal",
      ...scopeFieldsOf(item),
      cardIds,
      unmapped: item.unmapped === true || cardIds.length === 0,
    };
  });
}

// Readers ask once per stored answer: the receipts are normalized, and their times parsed, once per stored list (a write makes a new list).
const readCache = new WeakMap();
function receiptsOf(exposures) {
  if (!Array.isArray(exposures)) return { list: [], ms: [], raw: 0 };
  const cached = readCache.get(exposures);
  if (cached && cached.raw === exposures.length) return cached;
  const list = normalizeSolutionExposures(exposures);
  const read = { list, ms: list.map((item) => Date.parse(item.at) || 0), raw: exposures.length };
  readCache.set(exposures, read);
  return read;
}

/**
 * Append a solution-exposure receipt to `learner` (idempotent for identical scope + version).
 * Returns `{ learner, receipt, added }`.
 */
export function recordSolutionExposure(learner, raw = {}) {
  const base = learner && typeof learner === "object" && !Array.isArray(learner) ? { ...learner } : {};
  const existing = normalizeSolutionExposures(base.solutionExposures);
  const cardIds = cleanIds(raw.cardIds);
  const at = typeof raw.at === "string" && raw.at ? raw.at : new Date().toISOString();
  const receipt = {
    id: typeof raw.id === "string" && raw.id ? raw.id : `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at,
    source: typeof raw.source === "string" && raw.source ? raw.source : "request-trace",
    action: typeof raw.action === "string" && raw.action ? raw.action : "reveal",
    ...scopeFieldsOf(raw),
    cardIds,
    unmapped: raw.unmapped === true || cardIds.length === 0,
  };
  const key = exposureKey(receipt);
  const duplicate = existing.find((item) => exposureKey(item) === key);
  if (duplicate) return { learner: { ...base, solutionExposures: existing }, receipt: duplicate, added: false };
  const next = [...existing, receipt].slice(-MAX_EXPOSURES);
  return { learner: { ...base, solutionExposures: next }, receipt, added: true };
}

/**
 * How one receipt marks one question, named by its card and the deck, draft and job it is in (#1849): `"direct"` (its answer was seen),
 * `"batch"` (its batch was seen before card IDs existed: unseen status unknown) or `null`. A receipt marks only questions of its own
 * deck, draft or job; card IDs repeat across decks. A receipt with no scope at all (an older sample calibration) still marks by card ID.
 * A batch receipt with card IDs is one that followed those questions to another deck (relocateSolutionExposures): it marks only them.
 */
function receiptMatch(item, { cardId, draftId, deckId, jobId }) {
  // A published deck can inherit the draft's ID, and older readers may pass that ID in either field.
  const sameDraft = draftId && (item.draftId === draftId || item.deckId === draftId);
  const sameDeck = deckId && (item.deckId === deckId || item.draftId === deckId);
  const sameJob = jobId && item.jobId === jobId;
  // A shared job cannot override an explicit different deck or draft (#1841, #1842): one run can write several decks.
  const bothHaveCardScope = (deckId || draftId) && (item.deckId || item.draftId);
  const sameScope = sameDraft || sameDeck || (!bothHaveCardScope && sameJob);
  const unscoped = !item.draftId && !item.deckId && !item.jobId;
  const listed = Boolean(cardId) && item.cardIds.includes(cardId);
  if (item.unmapped) return sameScope && (!item.cardIds.length || listed) ? "batch" : null;
  return listed && (sameScope || unscoped) ? "direct" : null;
}

/**
 * Evaluate whether a card / batch has recorded solution exposure before `beforeAt` (optional timestamp).
 * - Direct card match -> `{ exposed: true, unseenStatus: "exposed", receipts }`
 * - Batch/draft/job match where card IDs could not yet be mapped (`unmapped: true`) -> `{ exposed: false, unseenStatus: "unknown", receipts }`
 * - No match -> `{ exposed: false, unseenStatus: "unseen", receipts: [] }`
 */
export function cardExposureStatus(exposures, { cardId, draftId, deckId, jobId, beforeAt } = {}) {
  const { list, ms } = receiptsOf(exposures);
  const cutoff = typeof beforeAt === "number" ? beforeAt : Date.parse(beforeAt);
  const limitMs = Number.isNaN(cutoff) ? Infinity : cutoff;
  const direct = [];
  const batchUnmapped = [];
  for (let at = 0; at < list.length; at += 1) {
    if (ms[at] > limitMs) continue;
    const item = list[at];
    const match = receiptMatch(item, { cardId, draftId, deckId, jobId });
    if (match === "direct") direct.push(item);
    else if (match === "batch") batchUnmapped.push(item);
  }
  if (direct.length) return { exposed: true, unseenStatus: "exposed", receipts: direct };
  if (batchUnmapped.length) return { exposed: false, unseenStatus: "unknown", receipts: batchUnmapped };
  return { exposed: false, unseenStatus: "unseen", receipts: [] };
}

/** Stamp attempt assistance metadata when a card has prior solution or batch exposure. */
export function applyExposureToAssistance(assistance, exposures, scope = {}) {
  const status = cardExposureStatus(exposures, scope);
  const base = assistance && typeof assistance === "object" ? { ...assistance } : {};
  if (status.exposed) {
    const fromSample = status.receipts.some((item) => item.source === "sample-calibration");
    return {
      ...base,
      used: true,
      blueprintExposed: status.receipts.some((item) => item.source !== "sample-calibration") || !fromSample,
      ...(fromSample ? { sampleExposed: true } : {}),
      unseenStatus: "exposed",
    };
  }
  if (status.unseenStatus === "unknown") {
    return { ...base, unseenStatus: "unknown" };
  }
  return base;
}

const STAMP_FIELDS = new Set(["used", "blueprintExposed", "sampleExposed"]);

/**
 * Readers of stored answers (#1849 follow-up): before #1849 a receipt of deck A's q1 also stamped deck B's q1 "exposed" when B's q1 was
 * answered (applyExposureToAssistance wrote used, blueprintExposed or sampleExposed and unseenStatus "exposed" on the attempt). Stored
 * attempts are not rewritten; this tells such a stamp apart where the library shows it. `library` is `{ decks, drafts }`.
 * Returns `(assistance, scope) => assistance`: the assistance without the stamp when it came from another question, else the same object.
 * A stamp came from another question when no receipt made before the answer marks this question (its deck, draft or job) and every such
 * receipt that lists its card ID still marks a question that is where the receipt says: its deck or draft (or the deck its own receipt
 * followed it to) holds that card. A receipt whose question has left (moved before receipts followed questions, or deleted) may have been
 * this very question's, so the stamp stands; so does a stamp no stored receipt explains. Hints, revealing and tutoring keep counting.
 * Every stamp stands once the list is at its limit: the oldest receipts are dropped there (recordSolutionExposure), and the one that
 * made a stamp may be among them while another deck's receipt of the same card ID is still kept.
 */
export function exposureStampReader(exposures, library) {
  const { list, ms, raw } = receiptsOf(exposures);
  if (!library || !list.length || raw >= MAX_EXPOSURES) return (assistance) => assistance;
  // Which deck or draft holds which cards, built the first time a stamp is looked at (most answers carry none).
  let index = null;
  const libraryIndex = () => {
    if (index) return index;
    index = { holders: new Map(), byRun: new Map(), runOf: new Map() };
    for (const item of [...(Array.isArray(library.decks) ? library.decks : []), ...(Array.isArray(library.drafts) ? library.drafts : [])]) {
      if (!item?.id) continue;
      const cards = new Set((item.cards || []).map((card) => card?.id).filter(Boolean));
      index.holders.set(item.id, cards);
      const runId = item.editorial?.generation?.runId;
      if (runId) { index.byRun.set(runId, [...(index.byRun.get(runId) || []), cards]); index.runOf.set(item.id, runId); }
    }
    return index;
  };
  const placed = (item, cardId) => {
    const { holders, byRun } = libraryIndex();
    return [holders.get(item.deckId), holders.get(item.draftId), ...(byRun.get(item.jobId) || [])].some((cards) => cards?.has(cardId));
  };
  return (assistance, { cardId, deckId, draftId, jobId, beforeAt } = {}) => {
    if (!assistance || !cardId || !(assistance.blueprintExposed || assistance.sampleExposed || assistance.unseenStatus === "exposed")) return assistance;
    const { runOf } = libraryIndex();
    const cutoff = typeof beforeAt === "number" ? beforeAt : Date.parse(beforeAt);
    const before = list.filter((item, at) => Number.isNaN(cutoff) || ms[at] <= cutoff);
    const listing = before.filter((item) => !item.unmapped && item.cardIds.includes(cardId));
    // A reader that names only the deck still means that deck's run.
    const scope = { cardId, deckId, draftId, jobId: jobId ?? runOf.get(deckId) ?? runOf.get(draftId) };
    if (!listing.length || listing.some((item) => receiptMatch(item, scope) === "direct")) return assistance;
    const elsewhere = (item) => placed(item, cardId) || before.some((next) => next.relocatedFrom === item.id && next.cardIds.includes(cardId) && placed(next, cardId));
    if (!listing.every(elsewhere)) return assistance;
    const kept = Object.fromEntries(Object.entries(assistance).filter(([field, value]) => !STAMP_FIELDS.has(field) && !(field === "unseenStatus" && value === "exposed")));
    return { ...kept, used: Boolean(kept.hintUsed || kept.revealedBeforeAnswer || kept.askedTutorBeforeAnswer) };
  };
}

/**
 * A receipt follows its questions when they go to another deck (a merge, a split, a draft published into a deck, a repair or an edit
 * published over its deck: #1849 follow-up). For each receipt that marks some of `cardIds` in the `from` scope (the deck, draft and job
 * the questions leave, the same scope readers pass), a receipt is added that marks the same questions in `toDeckId`, with their new
 * IDs when `idMap` renames them. It keeps the original's time, source and stage and names it in `relocatedFrom`; the original is
 * left as it is (receipts are immutable), so the questions that stay keep it. A question that comes back to a deck whose receipt
 * of that same moment still marks it needs none, so moving questions out and back does not grow the list. Returns `{ learner, added }`;
 * `learner` is the input itself when nothing was added.
 */
export function relocateSolutionExposures(learner, { cardIds, from = {}, toDeckId, idMap } = {}) {
  const moved = cleanIds(cardIds);
  const existing = normalizeSolutionExposures(learner?.solutionExposures);
  if (!moved.length || !existing.length || typeof toDeckId !== "string" || !toDeckId) return { learner, added: 0 };
  const renamed = (cardId) => (idMap instanceof Map && idMap.has(cardId) ? idMap.get(cardId) : cardId);
  let next = learner;
  let added = 0;
  for (const item of existing) {
    // A receipt with no scope (an older sample calibration) already marks these card IDs in every deck.
    if (!item.jobId && !item.draftId && !item.deckId) continue;
    const sameMoment = existing.filter((other) => other.at === item.at);
    const markedThere = (cardId, kind) => sameMoment.some((other) => receiptMatch(other, { deckId: toDeckId, draftId: toDeckId, cardId: renamed(cardId) }) === kind);
    for (const kind of ["direct", "batch"]) {
      const marked = moved.filter((cardId) => receiptMatch(item, { ...from, cardId }) === kind && !markedThere(cardId, kind));
      if (!marked.length) continue;
      const recorded = recordSolutionExposure(next, {
        ...(item.stage ? { stage: item.stage } : {}),
        ...(item.requirementsVersion ? { requirementsVersion: item.requirementsVersion } : {}),
        ...(item.requirementsDigest ? { requirementsDigest: item.requirementsDigest } : {}),
        at: item.at,
        source: item.source,
        action: item.action,
        deckId: toDeckId,
        cardIds: marked.map(renamed),
        unmapped: kind === "batch",
        relocatedFrom: item.id,
      });
      if (recorded.added) { next = recorded.learner; added += 1; }
    }
  }
  return { learner: next, added };
}

/**
 * relocateSolutionExposures on a library: `from` is the deck or draft the questions leave, read with the scope the readers use
 * (its ID as deck and draft, its generation run as job). Sets `state.learner` only when a receipt was added, so an operation
 * whose library has no receipts writes no learner record. Returns how many receipts were added.
 */
export function followExposedQuestions(state, { cardIds, from, toDeckId, idMap } = {}) {
  if (!state?.learner?.solutionExposures?.length || !from?.id) return 0;
  const scope = { deckId: from.id, draftId: from.id, jobId: from.editorial?.generation?.runId };
  const result = relocateSolutionExposures(state.learner, { cardIds, from: scope, toDeckId, idMap });
  if (result.added) state.learner = result.learner;
  return result.added;
}
