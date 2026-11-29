import { learningScope } from './learning-scope.js';
import { isJsonCardSource } from './source-provenance.js';
import { normalizeTopic, promptTokens, deckShortTitles } from './recommend-text.js';
import { isCountedWrongBookAttempt, isUnverifiedSelfReport } from './mastery.js';

export { normalizeTopic, promptTokens, deckShortTitles };

/* "为你推荐" (WP26): similar EXISTING questions for the learner's current
   mistakes. Pure and model-free: same normalised topic, the same page (or a
   neighbouring page) of the same document, or shared key terms in the prompt.
   Reasons are structured so the UI can say why in either language. */

const NEAR_PAGES = 2;
const isLatin = (token) => /^[a-z]/.test(token);
const WEIGHT = { topic: 6, page: 5, near: 3 };
const key = (deckId, cardId) => JSON.stringify([deckId, cardId]);

const PDF_MATERIAL_RE = /^document-([a-f0-9]{64})-pdf$/;
const cleanId = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function canonicalMaterialKey(matId) {
  if (matId.startsWith('legacy-') && matId.length > 7) return `doc:${matId.slice(7)}`;
  if (matId.startsWith('source-') && matId.length > 7) return `src:${matId.slice(7)}`;
  const pdf = PDF_MATERIAL_RE.exec(matId);
  return pdf ? `doc:${pdf[1]}` : `doc:${matId}`;
}

function sourceDocKey(source, docOwners) {
  const srcId = cleanId(source?.id);
  const matId = (srcId && docOwners.get(srcId)) || cleanId(source?.document?.materialId);
  if (matId) return canonicalMaterialKey(matId);
  const rawDocId = cleanId(source?.document?.id);
  return rawDocId ? `doc:${rawDocId}` : srcId ? `src:${srcId}` : null;
}

const clozeText = (card) => (card.kind === 'cloze' && typeof card.cloze?.text === 'string' && card.cloze.text.trim() ? card.cloze.text : null);
const cardPrompt = (card) => clozeText(card) ?? String(card.prompt ?? '');
const cardTokens = (card) => {
  const text = cardPrompt(card);
  return promptTokens(card.kind === 'cloze' ? text.replace(/\{\{[^{}]+\}\}/g, ' ') : text);
};

function sourceFacts(state) {
  const docOwners = new Map();
  for (const doc of state.documents || []) {
    const owner = cleanId(doc?.id);
    if (!owner) continue;
    for (const version of doc.versions || []) {
      for (const sid of version.sourceIds || []) {
        const id = cleanId(sid);
        if (id && !docOwners.has(id)) docOwners.set(id, owner);
      }
    }
  }
  const facts = new Map();
  for (const source of state.sources || []) {
    if (isJsonCardSource(source)) continue;
    const document = source.document;
    facts.set(source.id, {
      id: source.id,
      title: (!source.renamedFrom && document?.filename) || String(source.title || source.id).replace(/\s*·\s*p\.\d+$/i, ''),
      docId: sourceDocKey(source, docOwners),
      page: Number.isInteger(document?.page) ? document.page : null,
    });
  }
  return facts;
}
const citedSources = (card, facts) => [...new Set((card.citations || []).map((ref) => ref?.sourceId))]
  .map((id) => facts.get(id)).filter(Boolean);

function citationReason(a, b) {
  let best = null;
  for (const x of a) for (const y of b) {
    if (x.id === y.id && x.page !== null) return { type: 'page', sourceTitle: y.title, page: y.page };
    if (x.docId && x.docId === y.docId && x.page !== null && y.page !== null) {
      const distance = Math.abs(x.page - y.page);
      if (distance === 0) return { type: 'page', sourceTitle: y.title, page: y.page };
      if (distance <= NEAR_PAGES && (!best || distance < best.distance)) best = { distance, reason: { type: 'near', sourceTitle: y.title, page: y.page } };
    }
  }
  return best?.reason ?? null;
}
const sameNonPagedSource = (x, y) =>
  (x.page === null || y.page === null) && (x.id === y.id || (Boolean(x.docId) && x.docId === y.docId));

/**
 * Similar existing questions for `mistakes` ([{deckId, cardId}]) within `course`
 * ('*' or undefined = whole library). Excludes the mistakes, every card still
 * in the wrong book, cards answered correctly in the last `days` days and the
 * cards of `exclude` ([{deckId, cardId}]: practice leaves out its own round).
 * The wrong book (wrongbook.recommend) and practice (review.similar) both ask this one finder.
 */
export function recommendSimilar(state, { mistakes = [], exclude = [], course, includeInactive, days = 7, limit = 10, now = Date.now() } = {}) {
  // Parked courses (lib/course-active.js) are not recommended from, unless the learner picked one or asked to show them.
  const selection = learningScope(state, { course, includeInactive });
  const inScope = (deck) => !deck.archived && !deck.systemKind && (selection.all ? !selection.excluded.has(deck.id) : selection.scope.some((ref) => ref.deckId === deck.id));
  const facts = sourceFacts(state);

  const deckOrder = new Map(), cardIndex = new Map(), byRef = new Map();
  state.decks.forEach((deck, d) => {
    deckOrder.set(deck.id, d);
    deck.cards.forEach((card, c) => { cardIndex.set(key(deck.id, card.id), c); byRef.set(key(deck.id, card.id), { deck, card }); });
  });

  const last = new Map(), recentCorrect = new Set(), attempted = new Set();
  const since = now - days * 86400000;
  for (const attempt of state.attempts || []) {
    if (!isCountedWrongBookAttempt(attempt)) continue;
    const ref = key(attempt.deckId, attempt.quiz_id);
    const previous = last.get(ref);
    if (!previous || attempt.timestamp >= previous.timestamp) last.set(ref, attempt);
    attempted.add(ref);
    if (attempt.grade >= 3 && Date.parse(attempt.timestamp) >= since) recentCorrect.add(ref);
  }
  const stillWrong = new Set([...last].filter(([, attempt]) => attempt.grade < 3).map(([ref]) => ref));

  const mistakeRefs = new Set(), excluded = new Set(exclude.map((ref) => key(ref?.deckId, ref?.cardId)));
  const sources = [];
  for (const ref of mistakes) {
    const found = byRef.get(key(ref?.deckId, ref?.cardId));
    if (!found || mistakeRefs.has(key(ref.deckId, ref.cardId))) continue;
    mistakeRefs.add(key(ref.deckId, ref.cardId));
    sources.push({ ref: key(ref.deckId, ref.cardId), cardId: found.card.id, card: found.card, topic: normalizeTopic(found.card.topic), rawTopic: String(found.card.topic).trim(),
      cited: citedSources(found.card, facts), tokens: cardTokens(found.card) });
  }
  if (!sources.length) return { items: [], considered: 0 };

  /* A question that builds on a mistake or a left-out question (`requires`, within the two steps creditPrerequisites in lib/study-state.js reaches) is not a similar
     one: a round of it pulls that question back in (lib/mastery.js orderByPrerequisites) and a right answer credits it. */
  const buildsOnLeftOut = (card, depth = 1, seen = new Set()) => (card.requires || []).some((r) => {
    const ref = key(r?.deckId, r?.cardId);
    if (seen.has(ref)) return false;
    seen.add(ref);
    if (mistakeRefs.has(ref) || excluded.has(ref)) return true;
    const next = byRef.get(ref);
    return depth < 2 && !!next && buildsOnLeftOut(next.card, depth + 1, seen);
  });
  const pool = [];
  for (const deck of state.decks) {
    if (!inScope(deck)) continue;
    for (const card of deck.cards) {
      const ref = key(deck.id, card.id);
      if (card.suspended || mistakeRefs.has(ref) || excluded.has(ref) || stillWrong.has(ref) || recentCorrect.has(ref) || buildsOnLeftOut(card)) continue;
      pool.push({ ref, deck, card, topic: normalizeTopic(card.topic), cited: citedSources(card, facts), tokens: cardTokens(card) });
    }
  }

  // Terms found in many prompts say nothing about *this* concept.
  const frequency = new Map();
  for (const entry of [...pool, ...sources]) for (const token of entry.tokens) frequency.set(token, (frequency.get(token) || 0) + 1);
  const ceiling = Math.max(3, Math.floor((pool.length + sources.length) * 0.25));
  const informative = (token) => (frequency.get(token) || 0) <= ceiling;

  const items = [];
  for (const candidate of pool) {
    const related = [];
    for (const mistake of sources) {
      const reasons = [];
      let score = 0;
      if (mistake.topic && mistake.topic === candidate.topic) {
        reasons.push({ type: 'topic', topic: mistake.rawTopic });
        score += WEIGHT.topic;
      }
      const cite = citationReason(mistake.cited, candidate.cited);
      if (cite) { reasons.push(cite); score += WEIGHT[cite.type]; }
      const shared = [...candidate.tokens].filter((token) => mistake.tokens.has(token) && informative(token));
      const strength = shared.reduce((sum, token) => sum + (isLatin(token) ? 2 : 1), 0);
      if (strength >= 2) {
        shared.sort((a, b) => Number(isLatin(b)) - Number(isLatin(a)) || b.length - a.length);
        reasons.push({ type: 'terms', terms: shared.slice(0, 3) });
        score += Math.min(4, strength * 0.8);
      }
      if (reasons.length && !cite) {
        const source = candidate.cited.find((x) => mistake.cited.some((y) => sameNonPagedSource(x, y)));
        if (source) {
          reasons.push({ type: 'source', sourceTitle: source.title });
          score += 1;
        }
      }
      if (score > 0 && reasons.length) related.push({ mistake, reasons, score });
    }
    if (!related.length) continue;
    related.sort((a, b) => b.score - a.score);
    const [best] = related;
    items.push({
      deckId: candidate.deck.id, deckTitle: candidate.deck.title, cardId: candidate.card.id, topic: candidate.card.topic || '',
      kind: candidate.card.kind, prompt: cardPrompt(candidate.card),
      score: best.score + Math.min(2, (related.length - 1) * 0.5),
      reasons: best.reasons, forCardIds: related.map((entry) => entry.mistake.cardId),
      // Why it fits each related mistake, for the opened-row view.
      matches: related.map((entry) => ({ cardId: entry.mistake.cardId, reasons: entry.reasons, score: entry.score })),
      _tie: [attempted.has(candidate.ref) ? 1 : 0, deckOrder.get(candidate.deck.id), cardIndex.get(candidate.ref)],
    });
  }
  items.sort((a, b) => b.score - a.score || a._tie[0] - b._tie[0] || a._tie[1] - b._tie[1] || a._tie[2] - b._tie[2]);
  const cap = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 50) : 10;
  return { items: items.slice(0, cap).map(({ _tie, ...item }) => item), considered: pool.length };
}

/**
 * 答错 → 讲解 → 同类题答对 (#1015), told from the runs: a detour round started for a question (`similarFor`, review.start with returnTo) whose similar
 * question was answered right (a counted answer: not a retry, not changed after opening, not self-reported). -> Map of JSON [deckId, cardId] of the ORIGINAL question -> { at (when the detour started), runId (the round
 * it returned to) }, the latest per question. Nothing is stored for it: the detour run is the record.
 */
export function similarWins(runs = []) {
  const wins = new Map();
  for (const run of runs) {
    const origin = run?.similarFor;
    if (!origin?.cardId || !run.entries?.some((entry) => entry.feedback && !entry.retry && !entry.feedback.updatedAfterOpening && !isUnverifiedSelfReport(entry.feedback) && entry.feedback.grade >= 3)) continue;
    const ref = key(origin.deckId, origin.cardId), previous = wins.get(ref);
    if (!previous || String(run.startedAt) > previous.at) wins.set(ref, { at: String(run.startedAt || ''), runId: run.returnTo || null });
  }
  return wins;
}
