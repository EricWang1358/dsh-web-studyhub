/* Coverage (lib/coverage.js) read from a library state: the coverage of one draft (its own sources, its own questions and the plans of its runs), of one document (every
   question of the library that points into it, published or still in a draft), and the numbers of every document for the snapshot (the 资料 page's chip). The top-up round of a
   draft (lib/coverage-round.js) is made here too, so the screen that offers it, the estimate under the button and the job it starts read one function. Backend side: the browser
   gets these through the `coverage.get` action and the snapshot's `materialCoverage`. */
import { coverageOf, coverageDigest, sectionKey } from './coverage.js';
import { sectionsOf } from './sections.js';
import { specNotes } from './coverage-plan.js';
import { nextPlannedKeys, wantedUncovered, isRepeating, needsReplan, roundList, owedKeys } from './coverage-run.js';
import { planRound, roundRequest, ROUND_LIMIT } from './coverage-round.js';
import { isPartDraft, nextPartOf } from './deck-parts.js';
import { findDocumentItem, groupSourcesByDocument } from './source-groups.js';
import { segmentationViews, stampSegmentations } from './document-outline.js';
import { createLocator } from './quote-locate.js';
import { documentSourceFamily, versionFamilies, recordingIndex } from './material-mastery.js';
import { materialIndex, materialReport } from './coverage-materials.js';
import { restampSelection } from './converted-chapter-stamps.js';
import { isCaseDeck } from './case-study.js';

const sourceIdMemo = new WeakMap();
const sourcesById = state => {
  const list = Array.isArray(state?.sources) ? state.sources : [];
  if (Object.isFrozen(list) && sourceIdMemo.has(list)) return sourceIdMemo.get(list);
  const map = new Map(list.map(source => [source.id, source]));
  if (Object.isFrozen(list)) sourceIdMemo.set(list, map);
  return map;
};

/** The kept chapters (a segmentation the learner applied) that belong to some sources: the sections of those sources are then the chapters, like everywhere else. */
function chaptersFor(views, ids) {
  const wanted = new Set(ids);
  return views.filter(view => view.sourceIds.some(id => wanted.has(id))).flatMap(view => view.chapters.filter(chapter => wanted.has(chapter.sourceId)));
}

/** The sources a draft was generated from, in the order of the library (a recording's volumes and a book's pages stay in reading order). */
export function sourcesOfDraft(state, draft) {
  const wanted = new Set(draft?.editorial?.generation?.sourceIds || []), library = Array.isArray(state?.sources) ? state.sources : [];
  // Pages of a book stored under an older chapter rule carry the chapters the whole book reads with now (lib/converted-chapter-stamps.js), like its 资料 row.
  return restampSelection(library.filter(source => wanted.has(source.id) && typeof source.text === 'string'), library, { documents: state?.documents });
}

/** The active questions counted for `draft`'s coverage (including the document's questions when `draft` is the next part of a published deck). */
export function cardsOfDraft(state, draft) {
  if (isPartDraft(draft)) {
    const sources = sourcesOfDraft(state, draft), ids = sources.map(source => source.id);
    const { cards } = documentCards(state, ids, { by: cardsBySource(state), skip: draft.id, related: relatedIdsOf(state, ids) });
    return [...homeCards(cards, sources), ...(draft.cards || [])];
  }
  return draft?.cards || [];
}

/**
 * The coverage of a draft: its own questions over the sources it was generated from, with the plans its runs recorded. `targets: true` keeps, on each planned-failed
 * section, the planned targets that can be written again (the top-up needs them; the browser does not).
 */
export function coverageForDraft(state, draft, { targets = false, views = segmentationViews(state) } = {}) {
  const sources = sourcesOfDraft(state, draft), chapters = chaptersFor(views, sources.map(source => source.id));
  // A draft that will be the next part of a published deck (lib/deck-parts.js) tops up a DOCUMENT: its coverage is the document's (the deck's questions count, and every other draft's), so
  // the draft page, the 任务 console and the 资料 row say the same numbers. Its own questions are the ones it holds now (the copy in `state` may be older).
  if (isPartDraft(draft)) {
    const ids = sources.map(source => source.id), { cards, plans } = documentCards(state, ids, { by: cardsBySource(state), skip: draft.id, related: relatedIdsOf(state, ids) });
    return coverageOf({ sources, cards: [...homeCards(cards, sources), ...(draft.cards || [])], partPlans: [...plans.filter(plan => plan.draftId !== draft.id).flatMap(plan => plan.list), ...(draft.editorial?.partPlans || [])], chapters, targets });
  }
  return coverageOf({ sources, cards: draft?.cards || [], partPlans: draft?.editorial?.partPlans, chapters, targets });
}

/** The quotas of the plan a draft kept (Map(section key -> questions)), or undefined: a draft that kept its plan continues it, an uncovered section costs the quota the plan gave it. */
export const quotasOfDraft = draft => (Array.isArray(draft?.editorial?.coverageSpec?.quotas) ? new Map(draft.editorial.coverageSpec.quotas.map(item => [item.sectionId, item.quota])) : undefined);

/**
 * The leaf sections of some sources and the materials they belong to: { leaves, materials } (lib/coverage-materials.js materialIndex). Each leaf has its section key and its `material`, so the plan
 * gives every material the learner chose its question (lib/coverage-strength.js).
 */
export function planningInputFor(state, sources, { views = segmentationViews(state) } = {}) {
  const list = Array.isArray(sources) ? sources : [], all = sectionsOf(list, { chapters: chaptersFor(views, list.map(source => source.id)) });
  const materials = materialIndex(list, { documents: state?.documents, sections: all });
  return { materials, leaves: all.filter(section => section.leaf).map(section => ({ ...section, key: sectionKey(section.sourceId, section.id), material: materials.keyOfSection(section) })) };
}

/** The leaf sections of some sources, in reading order, each with its section key and material: the units a coverage plan is made over (the same sections the coverage view counts). */
export const leafSectionsFor = (state, sources, options) => planningInputFor(state, sources, options).leaves;

/** A coverage with what the draft's plan says about each section (`weight`: importance, kind, the model's reason, the quota and why) and the plan itself (`spec`): the screens say why a section got its questions. */
export function annotateCoverage(coverage, spec) {
  if (!spec || !Array.isArray(spec.weights)) return coverage;
  const notes = specNotes(spec), rounds = Array.isArray(spec.rounds) ? spec.rounds : [];
  // A section of a round that has not run yet is not "never planned": it is waiting for its round (`scheduled`). A plan from before round states were kept (phase 3a) ran its first round and nothing else.
  // A section of a round that DID run (done, or failed) and still has no question was planned and did not come out: planned-and-failed, the plan came back short for it (`attempted`), never "no plan".
  // Only the sections a pass of the round was ASKED for (`triedKeys`): a section it was not asked for (cut to fit, not chosen) is still waiting while the round owes it (lib/coverage-run.js owedKeys).
  const stateOfRound = (round, index) => round.status || (index === 0 ? 'done' : 'pending'), waitingKeys = new Set(), triedKeys = new Set();
  rounds.forEach((round, index) => {
    const status = stateOfRound(round, index), ran = status === 'done' || status === 'failed';
    for (const key of Array.isArray(round.triedKeys) ? round.triedKeys : ran ? round.sectionIds || [] : []) triedKeys.add(key);
    if (status === 'pending' || status === 'running' || status === 'failed') for (const key of owedKeys(round)) waitingKeys.add(key);
  });
  let scheduled = 0, plannedFailed = coverage.plannedFailed, neverPlanned = coverage.neverPlanned;
  const sections = coverage.sections.map(section => {
    const note = notes.get(section.key), never = section.state === 'never-planned', tried = never && triedKeys.has(section.key), waiting = never && !tried && waitingKeys.has(section.key);
    if (waiting) scheduled += 1;
    if (tried) { plannedFailed += 1; neverPlanned -= 1; }
    return note || waiting || tried ? { ...section, ...(note ? { weight: note } : {}), ...(waiting ? { scheduled: true } : {}), ...(tried ? { state: 'planned-failed', reason: 'plan-short', attempted: true } : {}) } : section;
  });
  // The plan's rounds are the planned ones; the fill rounds a run appended to write the sections that did not come out again are counted apart.
  const fills = rounds.filter(round => round.fill).length;
  return { ...coverage, sections, plannedFailed, neverPlanned, scheduled, spec: { level: spec.level, goal: spec.goal, rounds: rounds.length - fills, ...(fills ? { fills } : {}), ...(spec.topup ? { topup: true } : {}), weightSource: spec.weightSource, ...(spec.weightReason ? { weightReason: spec.weightReason } : {}) } };
}

/** A coverage as the browser gets it: no planned targets (the top-up reads them on the backend). */
export const plainCoverage = coverage => ({ ...coverage, sections: coverage.sections.map(({ targets: _targets, ...section }) => section) });

/**
 * The top-up round of a draft: `{ coverage, round, request }`. `sectionIds` are the section keys the screen showed (lib/coverage.js sectionKey); without them the default round
 * (everything uncovered that fits in the generation limit). `round.error` says why a key list cannot be run.
 */
export function topUpRound(state, draft, { sectionIds, batchSize = 5, limit = ROUND_LIMIT, fit, manual = false } = {}) {
  const coverage = coverageForDraft(state, draft, { targets: true });
  // Without keys a draft that kept its plan runs the next round of it (the sections of that round that still have no question: what 「为没覆盖的部分补题」 says and the run executes); a draft whose rounds are
  // all done, or that has no plan, gets the sections with no question in the order of the quotas (planned-and-failed first).
  const planned = Array.isArray(sectionIds) ? null : nextPlannedKeys(draft?.editorial?.coverageSpec, wantedUncovered(draft?.editorial?.coverageSpec, coverage));
  const keys = Array.isArray(sectionIds) ? sectionIds : planned ? planned.keys : null;
  // `manual`: the learner pressed 补题 for one material (its sections without a question): a section that failed again and again (REPEAT_LIMIT) is asked like the others, not put last.
  const spec = draft?.editorial?.coverageSpec, late = manual ? new Set() : new Set(Object.keys(spec?.attempts || {}).filter(key => isRepeating(spec, key)));
  // A section that failed twice was already written again from the target it failed with: the next try plans it anew from its text instead of repeating the same attempt (`replan`).
  const replan = new Set(Object.keys(spec?.attempts || {}).filter(key => needsReplan(spec, key)));
  const round = planRound(coverage, { limit, quotas: quotasOfDraft(draft), late, replan, ...(keys ? { keys, fit: fit ?? (!!planned || manual) } : {}) });
  if (round.error) return { coverage, round };
  return { coverage, round, request: roundRequest(round, coverage, sourcesOfDraft(state, draft), { batchSize }), ...(planned ? { planned } : {}) };
}

/**
 * The materials of a draft and what came of each (lib/coverage-materials.js materialReport), with, for each material that has no question, the 补题 its button runs: the sections of it
 * without a question, fitted to one round (`topUp`: { keys, questions }; a section that failed again and again is asked too, the press is the learner's). `coverage`: the draft's (with targets).
 */
export function draftMaterials(state, draft, coverage, { limit = ROUND_LIMIT, views = segmentationViews(state) } = {}) {
  const sources = sourcesOfDraft(state, draft), sections = sectionsOf(sources, { chapters: chaptersFor(views, sources.map(source => source.id)) });
  const materials = materialIndex(sources, { documents: state?.documents, sections }), spec = draft?.editorial?.coverageSpec;
  const asked = draft?.editorial?.generation?.sourceIds || [], missingSources = [...new Set(asked)].filter(id => !sources.some(source => source.id === id)).length;
  const report = materialReport({ materials, coverage, spec, marker: draft?.editorial?.coverageRun, needsTopUp: draft?.editorial?.needsTopUp, missingSources: Math.max(missingSources, Number(draft?.editorial?.generation?.missingSources) || 0) });
  const replan = new Set(Object.keys(spec?.attempts || {}).filter(key => needsReplan(spec, key))), quotas = quotasOfDraft(draft), uncovered = new Set(coverage.sections.filter(section => section.state !== 'covered').map(section => section.key));
  const rows = report.rows.map(row => {
    const keys = row.keys.filter(key => uncovered.has(key));
    if (!keys.length) return row;
    const round = planRound(coverage, { limit, quotas, replan, keys, fit: true });
    return round.error ? row : { ...row, topUp: { keys: round.picks.map(pick => pick.key), questions: round.questions } };
  });
  return { ...report, rows, ...(spec?.raised ? { raised: spec.raised } : draft?.editorial?.generation?.countRaised ? { raised: draft.editorial.generation.countRaised } : {}) };
}

/* ---------- a document ---------- */

/** The sources a question points into (its selections and its citations). */
const cardSourceIds = card => new Set([...(card?.selections || []).map(selection => selection?.sourceId), ...(card?.citations || []).map(citation => citation?.selection?.sourceId || citation?.sourceId)].filter(id => typeof id === 'string' && id));

/** Every question that points into some source, once: Map<sourceId, cards[]> over the published decks (not archived, not suspended) and the drafts that are not copies of a published deck. */
const cardsBySourceMemo = new WeakMap();
function cardsBySource(state) {
  const decks = Array.isArray(state?.decks) ? state.decks : [];
  const drafts = Array.isArray(state?.drafts) ? state.drafts : [];
  const shared = Object.isFrozen(decks) && Object.isFrozen(drafts);
  if (shared) {
    const hit = cardsBySourceMemo.get(decks);
    if (hit && hit.drafts === drafts) return hit.by;
  }
  const by = new Map();
  const add = (card, scope, isTopUpTarget) => {
    if (!card || card.suspended) return;
    for (const id of cardSourceIds(card)) { if (!by.has(id)) by.set(id, []); by.get(id).push({ card, scope, isTopUpTarget }); }
  };
  for (const deck of decks) {
    if (deck.archived) continue;
    const isTopUpTarget = !deck.systemKind && !isCaseDeck(deck);
    for (const card of deck.cards || []) add(card, deck.id, isTopUpTarget);
  }
  for (const draft of drafts) {
    if (!draft || draft.editingDeckId || draft.editorial?.repairOfDeckId) continue;
    for (const card of draft.cards || []) add(card, draft.id, false);
  }
  if (shared) cardsBySourceMemo.set(decks, { drafts, by });
  return by;
}

const everyItemMemo = new WeakMap();
const everyItem = state => {
  const sources = Array.isArray(state?.sources) ? state.sources : [];
  const documents = state?.documents;
  const shared = Object.isFrozen(sources) && (!documents || Object.isFrozen(documents));
  if (shared) {
    const hit = everyItemMemo.get(sources);
    if (hit && hit.documents === documents) return hit.items;
  }
  const items = groupSourcesByDocument(stampSegmentations(sources, segmentationViews(state)), { documents });
  if (shared) everyItemMemo.set(sources, { documents, items });
  return items;
};

/**
 * The source records whose questions belong to a document besides its own (lib/material-mastery.js documentSourceFamily, the one definition the 资料 row's question count reads too): the older
 * versions of it, the other imports of the same recording, the recordings a merged material consists of. `family` is built once for many documents (`familyReader`).
 */
const familyReader = (state, listed = everyItem(state)) => {
  const context = { families: versionFamilies(state?.documents), listed, recordings: recordingIndex(state, listed) };
  return item => { const { ids, own } = documentSourceFamily(state, item, context); return ids.filter(id => !own.has(id)); };
};
/** The same for the document that holds some sources (the part draft's coverage is its document's, so it needs no item). */
function relatedIdsOf(state, ids) {
  if (!ids.length) return [];
  const listed = everyItem(state), item = listed.find(entry => ids.some(id => entry.sourceIds.includes(id)));
  return item ? familyReader(state, listed)(item) : [];
}

/**
 * A question that cites only records of OTHER materials of the document's set (an older version, another import of the recording, a recording the merged material consists of) has no
 * place in this material's sections by its source id. It stands where its quote stands in this material's text (lib/quote-locate.js: as written, else by its letters and digits), so the
 * figure over the CURRENT text counts it; a quote that is not found there covers nothing (it still is one of the material's questions). A question that cites a record of the material
 * itself is read as it is.
 */
function homeCards(cards, sources) {
  const own = new Set(sources.map(source => source.id)), locators = [];
  const locate = () => { if (!locators.length) for (const source of sources) locators.push({ source, find: createLocator(source.text) }); return locators; };
  return cards.map(card => {
    if ([...cardSourceIds(card)].some(id => own.has(id))) return card;
    const quotes = [...new Set([...(card.citations || []).map(citation => citation?.selection?.quote || citation?.quote), ...(card.selections || []).map(selection => selection?.quote)].filter(quote => typeof quote === 'string' && quote.trim()))];
    const citations = [];
    for (const quote of quotes) {
      let found = null, sourceId = '';
      for (const { source } of locate()) { const start = source.text.indexOf(quote); if (start >= 0) { found = { start, end: start + quote.length }; sourceId = source.id; break; } }
      if (!found) for (const { source, find } of locate()) { const place = find(quote); if (place) { found = place; sourceId = source.id; break; } }
      if (found) citations.push({ sourceId, quote, at: found });
    }
    return citations.length ? { ...card, selections: [], citations } : card;
  });
}

/**
 * The questions of the library that point into some sources (and, with `related`, into the records of the document's other versions and materials), once each (`skip`: a draft whose
 * questions the caller adds itself), and the plans of the drafts made from the sources ([{ draftId, list }]).
 */
function documentCards(state, ids, { by, skip, related = [] } = {}) {
  const own = new Set(ids), cards = [], seen = new Set(), plans = [];
  let hasTopUpTarget = false;
  for (const id of [...ids, ...related]) for (const { card, scope, isTopUpTarget } of by.get(id) || []) {
    if (scope === skip) continue;
    hasTopUpTarget ||= isTopUpTarget;
    const key = `${scope}|${card.id}`;
    if (!seen.has(key)) { seen.add(key); cards.push(card); }
  }
  for (const draft of Array.isArray(state?.drafts) ? state.drafts : []) {
    if (!draft?.editorial?.partPlans?.length || draft.editingDeckId || draft.editorial?.repairOfDeckId) continue;
    if ((draft.editorial.generation?.sourceIds || []).some(id => own.has(id))) plans.push({ draftId: draft.id, list: draft.editorial.partPlans });
  }
  return { cards, plans, hasTopUpTarget };
}

function coverageOfItem(state, item, { by, byId, views, related }) {
  // A converted book stored under an older chapter rule rolls up by the chapters its item lists (lib/converted-chapter-stamps.js).
  const ids = item.sourceIds, sources = restampSelection(ids.map(id => byId.get(id)).filter(source => source && typeof source.text === 'string'), state?.sources, { documents: state?.documents });
  const { cards, plans, hasTopUpTarget } = documentCards(state, ids, { by, related });
  return { sources, cards: homeCards(cards, sources), plans: plans.flatMap(plan => plan.list), chapters: chaptersFor(views, ids), hasTopUpTarget };
}

/** The coverage of the document an id names (`documentId`, `key`, or any `sourceId` of it): { item, cards, coverage } or null. */
export function coverageForDocument(state, args = {}, { targets = false } = {}) {
  const listed = everyItem(state);
  const item = findDocumentItem(listed.filter(entry => !entry.archived), args);
  if (!item) return null;
  const by = cardsBySource(state), related = familyReader(state, listed)(item);
  const context = { by, byId: sourcesById(state), views: segmentationViews(state), related };
  const { sources, cards, plans, chapters } = coverageOfItem(state, item, context);
  return { item, cards, sources, by, related, coverage: coverageOf({ sources, cards, partPlans: plans, chapters, targets }) };
}

/* ---------- the top-up of a published deck's material: a NEW draft, the deck's next part (lib/deck-parts.js) ---------- */

/** The active ordinary decks that hold a document's questions and can take its next part, the one with the most of them first. [{ id, title, questions, total, nextPart }] */
export function documentCandidates(state, ids, { by } = {}) {
  const index = by || cardsBySource(state);
  const counts = new Map();
  for (const id of ids) {
    for (const entry of index.get(id) || []) {
      if (!entry.isTopUpTarget) continue;
      let set = counts.get(entry.scope);
      if (!set) { set = new Set(); counts.set(entry.scope, set); }
      set.add(entry.card.id);
    }
  }
  return (Array.isArray(state?.decks) ? state.decks : [])
    .map((deck, at) => ({ deck, at, questions: counts.get(deck.id)?.size || 0 }))
    .filter(item => item.questions > 0).sort((a, b) => b.questions - a.questions || a.at - b.at)
    .map(({ deck, questions }) => ({ id: deck.id, title: deck.title, questions, total: (deck.cards || []).length, nextPart: nextPartOf(deck) }));
}

const LIVE_RUNS = new Set(['running', 'paused', 'waiting']);
/** The sections a draft of these sources is working on: the rounds not done of a run that is running, paused or waiting for the learner. A run that stopped is not working on its sections. */
function inFlightKeys(state, ids) {
  const own = new Set(ids), keys = new Set();
  for (const draft of Array.isArray(state?.drafts) ? state.drafts : []) {
    if (!draft || draft.editingDeckId || draft.editorial?.repairOfDeckId || !LIVE_RUNS.has(draft.editorial?.coverageRun?.state)) continue;
    if (!(draft.editorial.generation?.sourceIds || []).some(id => own.has(id))) continue;
    // A round's sections that a pass of it already tried and that did not come out are not in flight (a fill round's), unless the pass running now asks them again.
    for (const round of roundList(draft.editorial.coverageSpec)) if (round.status === 'pending' || round.status === 'running') for (const key of [...owedKeys(round), ...(round.status === 'running' && Array.isArray(round.askedKeys) ? round.askedKeys : [])]) keys.add(key);
  }
  return keys;
}

/**
 * 为没覆盖的部分补题 of a DOCUMENT whose questions were published (the 资料 row, the reader): the round a NEW draft would run now, over the document's sections that have no question (published
 * and draft questions count) and that no other draft is working on. `partOf` is the deck the draft is for (default: the deck that holds the most of the document's questions).
 * -> null (no such document) | { item, coverage, planning, candidates, chosen, inFlight, round, request?, sources, draft, canTopUp }: `coverage` is the document's (what the 资料 row says), `planning`
 * the same without the sections in flight (what the plan is made over), `draft` the draft the run starts from (no question yet).
 */
export function documentTopUp(state, args = {}, { sectionIds, limit = ROUND_LIMIT, batchSize = 5, partOf, prepared } = {}) {
  const found = prepared ?? coverageForDocument(state, args, { targets: true });
  if (!found) return null;
  const { item, sources, coverage, related, by } = found, ids = sources.map(source => source.id);
  const candidates = documentCandidates(state, [...ids, ...related], { by }), chosen = partOf === undefined ? candidates[0] : candidates.find(candidate => candidate.id === partOf);
  const draft = { cards: [], editorial: { generation: { sourceIds: ids }, part: { deckId: chosen?.id || candidates[0]?.id || '-', n: chosen?.nextPart ?? 2 } } };
  const flight = inFlightKeys(state, ids);
  const planning = flight.size ? { ...coverage, sections: coverage.sections.filter(section => section.state === 'covered' || !flight.has(section.key)) } : coverage;
  const round = planRound(planning, { limit, ...(Array.isArray(sectionIds) ? { keys: sectionIds } : {}) });
  const inFlight = coverage.sections.filter(section => section.state !== 'covered' && flight.has(section.key)).length;
  return { item, coverage, planning, candidates, chosen: chosen || null, inFlight, round, sources, draft, canTopUp: candidates.length > 0 && !round.error && round.sections > 0,
    ...(round.error ? {} : { request: roundRequest(round, planning, sources, { batchSize }) }) };
}

/** The digest (lib/coverage.js coverageDigest) of every document that has a question (published or in a draft), keyed like groupSourcesByDocument: for the 资料 rows. A document with no question has no entry. */
export function materialCoverageIndex(state) {
  const by = cardsBySource(state);
  if (!by.size) return {};
  const byId = sourcesById(state), views = segmentationViews(state), listed = everyItem(state), family = familyReader(state, listed), result = {};
  for (const item of listed) {
    if (item.archived) continue;
    const related = family(item);
    if (![...item.sourceIds, ...related].some(id => by.has(id))) continue;
    const { sources, cards, plans, chapters, hasTopUpTarget } = coverageOfItem(state, item, { by, byId, views, related });
    if (!cards.length) continue;
    result[item.key] = coverageDigest(coverageOf({ sources, cards, partPlans: plans, chapters }), { hasTopUpTarget });
  }
  return result;
}

const isFrozenCollection = value => value === undefined || (Array.isArray(value) && Object.isFrozen(value));
const memo = {
  root: undefined,
  revision: undefined,
  frozen: false,
  sources: undefined,
  documents: undefined,
  decks: undefined,
  drafts: undefined,
  courses: undefined,
  value: null,
};
/** The snapshot's `materialCoverage`, memoized by frozen collection identities (falling back to revision when mutable). */
export function materialCoverageOf(state, { root = '' } = {}) {
  const sources = state?.sources;
  const documents = state?.documents;
  const decks = state?.decks;
  const drafts = state?.drafts;
  const courses = state?.courses;
  const frozen = isFrozenCollection(sources)
    && isFrozenCollection(documents)
    && isFrozenCollection(decks)
    && isFrozenCollection(drafts)
    && isFrozenCollection(courses);
  const revision = state?.revision;
  if (memo.value && memo.root === root) {
    if (frozen) {
      if (
        memo.frozen
        && memo.sources === sources
        && memo.documents === documents
        && memo.decks === decks
        && memo.drafts === drafts
        && memo.courses === courses
      ) return memo.value;
    } else if (!memo.frozen && memo.revision === revision && revision !== undefined) {
      return memo.value;
    }
  }
  const value = materialCoverageIndex(state);
  Object.assign(memo, {
    root,
    revision,
    frozen,
    sources: frozen ? sources : undefined,
    documents: frozen ? documents : undefined,
    decks: frozen ? decks : undefined,
    drafts: frozen ? drafts : undefined,
    courses: frozen ? courses : undefined,
    value,
  });
  return value;
}
