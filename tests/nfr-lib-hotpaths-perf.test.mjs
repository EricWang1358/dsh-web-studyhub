import test from 'node:test';
import assert from 'node:assert/strict';
import { recommendSimilar, similarWins } from '../lib/recommend.js';
import { studyStats, graphData, wrongBook } from '../lib/insights.js';
import {
  materialMasteryIndex,
  pagesCardsView,
  chapterIndexOf,
  documentSourceFamily,
  relatedMaterials,
  recordingIndex,
} from '../lib/material-mastery.js';

const NOW_MS = Date.parse('2026-10-15T12:00:00.000Z');
const NOW_DATE = new Date(NOW_MS);
const DAY = 86400000;
const isoAt = (ms) => new Date(ms).toISOString();

// ---------------------------------------------------------------------------
// 1. Deterministic non-quadratic complexity / access-count tests
// ---------------------------------------------------------------------------

test('recommendSimilar avoids O(pool * mistakes) pairwise scans and O(decks * scope) deck scans', () => {
  const deckCount = 50;
  const decks = [];
  const mistakes = [];
  let idReads = 0;

  for (let d = 0; d < deckCount; d++) {
    const rawId = `deck-${d}`;
    const cards = [];
    for (let c = 0; c < 6; c++) {
      const cardId = `card-${d}-${c}`;
      cards.push({
        id: cardId,
        kind: 'quiz',
        topic: `UniqueTopic-${d}-${c}`,
        prompt: `Prompt alpha${d}x${c} beta${d}y${c}`,
        answer: 'A',
        citations: [],
      });
      if (d < 10 && c < 5) mistakes.push({ deckId: rawId, cardId });
    }
    const deck = {
      title: `Deck ${d}`,
      course: 'PERF',
      cards,
      get id() {
        idReads++;
        return rawId;
      },
    };
    decks.push(deck);
  }

  const state = { sources: [], documents: [], decks, attempts: [], runs: [] };

  let filterCalls = 0;
  let setHasCalls = 0;
  const origFilter = Array.prototype.filter;
  const origSetHas = Set.prototype.has;
  Array.prototype.filter = function (...args) {
    filterCalls++;
    return origFilter.apply(this, args);
  };
  Set.prototype.has = function (...args) {
    setHasCalls++;
    return origSetHas.apply(this, args);
  };
  let result;
  try {
    result = recommendSimilar(state, { mistakes, course: 'PERF', now: NOW_MS });
  } finally {
    Array.prototype.filter = origFilter;
    Set.prototype.has = origSetHas;
  }

  assert.equal(result.items.length, 0);
  // Before optimization: 250 pool * 50 mistakes = 12,500 Array.filter calls and ~50k+ Set.has calls.
  assert.ok(filterCalls < 500, `Expected non-quadratic filterCalls (< 500), got ${filterCalls}`);
  assert.ok(setHasCalls < 4000, `Expected non-quadratic setHasCalls (< 4000), got ${setHasCalls}`);
  // Before optimization: inScope scans selection.scope (50 entries) for 50 decks (~2500+ id reads).
  assert.ok(idReads < 1000, `Expected O(decks) deck.id reads (< 1000), got ${idReads}`);
});

test('graphData structure and path modes avoid O(topics * cards) and O(entries * decks) scans', () => {
  const topicCount = 40;
  const cardCount = 200;
  let suspendedReads = 0;
  const cards = [];
  for (let i = 0; i < cardCount; i++) {
    const susp = false;
    cards.push({
      id: `c-${i}`,
      kind: 'quiz',
      topic: `T-${i % topicCount}`,
      prompt: `Q ${i}`,
      answer: 'A',
      get suspended() {
        suspendedReads++;
        return susp;
      },
    });
  }
  const structState = {
    sources: [],
    decks: [{ id: 'd1', title: 'D1', course: 'C1', cards }],
    attempts: [],
    runs: [],
  };
  const gStruct = graphData(structState, { mode: 'structure' });
  assert.equal(gStruct.nodes.filter((n) => n.kind === 'card').length, cardCount);
  // Before optimization: 40 topics * 200 cards = 8,000+ card.suspended reads.
  assert.ok(suspendedReads < 1000, `Expected O(cards) suspended reads (< 1000), got ${suspendedReads}`);

  // Path mode: 100 decks, 1 due card each -> planPath returns 20 entries without scope (learningState keeps original deck objects)
  let deckIdReads = 0;
  const pathDecks = [];
  for (let d = 0; d < 100; d++) {
    const rawId = `pd-${d}`;
    pathDecks.push({
      get id() {
        deckIdReads++;
        return rawId;
      },
      title: `PD ${d}`,
      course: 'PATH',
      cards: [{
        id: `pc-${d}`,
        kind: 'quiz',
        topic: 'T',
        prompt: `PQ ${d}`,
        answer: 'A',
        review: { repetitions: 2, interval_days: 1, due_at: isoAt(NOW_MS - DAY) },
      }],
    });
  }
  deckIdReads = 0;
  const gPath = graphData({ sources: [], decks: pathDecks, attempts: [], runs: [] }, { mode: 'path' });
  assert.equal(gPath.nodes.length, 20);
  // Before optimization: 20 entries * ~50 avg deck scans = 1000+ extra deck.id reads (total ~1500+).
  // After optimization: deckById Map reads deck.id once per deck (~600 total across learningScope/planPath/graphData).
  assert.ok(deckIdReads < 800, `Expected O(decks + entries) deck.id reads (< 800), got ${deckIdReads}`);
});

test('studyStats evaluates attempt assessment once per attempt instead of 6x per attempt', () => {
  const attempts = [];
  let viaReads = 0;
  const deck = {
    id: 'd1',
    title: 'D1',
    course: 'C1',
    cards: [{ id: 'c1', kind: 'quiz', topic: 'T1', prompt: 'Q1', answer: 'A1' }],
  };
  for (let i = 0; i < 300; i++) {
    attempts.push({
      id: `a-${i}`,
      deckId: 'd1',
      quiz_id: 'c1',
      grade: (i % 4) + 1,
      assessment: 'custom',
      timestamp: isoAt(NOW_MS - (i % 20) * DAY),
      get via() {
        viaReads++;
        return 'coach-sync';
      },
    });
  }
  const stats = studyStats({ sources: [], decks: [deck], attempts, runs: [] }, {}, NOW_DATE);
  assert.equal(stats.totals.attempts, 300);
  // Before optimization: assessment(a) called 6x per attempt (1800 attempt.via reads).
  // After optimization: called once per attempt (300 attempt.via reads).
  assert.ok(viaReads <= 300, `Expected assessment evaluated once per attempt (<= 300), got ${viaReads}`);
});

test('chapterIndexOf avoids O(chapters * pages) indexOf scans on segmented items', () => {
  const pageCount = 120;
  const chapterCount = 30;
  const rawSourceIds = Array.from({ length: pageCount }, (_, i) => `p-${i}`);
  let elementReads = 0;
  const sourceIds = new Proxy(rawSourceIds, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^\d+$/.test(prop)) elementReads++;
      return Reflect.get(target, prop, receiver);
    },
  });
  const chapters = Array.from({ length: chapterCount }, (_, c) => ({
    index: c,
    startSourceId: `p-${c * 4}`,
    startOffset: 10,
  }));
  const item = { sourceIds, chapters, segmentation: { kept: true } };

  const ch = chapterIndexOf(item, 'p-118', 25);
  assert.equal(ch, 29);
  // Before optimization: 30 chapters * up to 120 element reads in indexOf = ~1800+ reads for a single call.
  // After optimization: O(pages + chapters) = <= 300 reads.
  assert.ok(elementReads <= 300, `Expected non-quadratic sourceIds element reads (<= 300), got ${elementReads}`);
});

test('materialMasteryIndex avoids O(docs * sources) sourceMap rebuilds and O(docs^2) recording scans', () => {
  const docCount = 60;
  let sourceIdReads = 0;
  const sources = [];
  const documents = [];
  const cards = [];

  for (let d = 0; d < docCount; d++) {
    const hash = String(d).padStart(16, 'f');
    const rawId = `audio-${hash}-0`;
    sources.push({
      get id() {
        sourceIdReads++;
        return rawId;
      },
      title: `Audio ${d}`,
      text: `Speech ${d}`,
      audio: { hash: `${hash}0000000000000000` },
    });
    documents.push({
      id: `adoc-${d}`,
      title: `Audio ${d}`,
      currentRevision: 'r1',
      versions: [{ revision: 'r1', sourceIds: [rawId] }],
    });
    cards.push({
      id: `card-${d}`,
      kind: 'flashcard',
      topic: 'T',
      prompt: `Q ${d}`,
      answer: 'A',
      citations: [{ sourceId: rawId, quote: 'q' }],
    });
  }

  let spreadChecks = 0;
  const origValues = Set.prototype.values;
  // In relatedMaterials, [...theirs] invokes Set.prototype[Symbol.iterator] on entry.recordings.
  // Before optimization: 60 docs * 60 recordings = 3600 spreads; after optimization with byHash index: only matching buckets.
  const origSetIter = Set.prototype[Symbol.iterator];
  Set.prototype[Symbol.iterator] = function (...args) {
    spreadChecks++;
    return origSetIter.apply(this, args);
  };

  let idx;
  try {
    idx = materialMasteryIndex({
      sources,
      documents,
      decks: [{ id: 'd1', title: 'D1', cards }],
      attempts: [],
      drafts: [],
    }, { now: NOW_MS });
  } finally {
    Set.prototype[Symbol.iterator] = origSetIter;
    assert.ok(origValues);
  }

  assert.equal(Object.keys(idx).length, docCount);
  // Before optimization: sourceMap rebuilt 60 times -> 60 * 60 = 3600+ extra source.id reads.
  assert.ok(sourceIdReads < 1500, `Expected O(sources + docs) source.id reads (< 1500), got ${sourceIdReads}`);
  // Before optimization: O(docs^2) Set spreads in relatedMaterials (~4000+ iterator calls).
  assert.ok(spreadChecks < 1500, `Expected non-quadratic recording Set iterations (< 1500), got ${spreadChecks}`);
});

test('pagesCardsView avoids O(matched * deckSize) linear card.id scans', () => {
  const totalCards = 300;
  let cardIdReads = 0;
  const cards = [];
  for (let i = 0; i < totalCards; i++) {
    const rawId = `c-${i}`;
    cards.push({
      get id() {
        cardIdReads++;
        return rawId;
      },
      kind: 'quiz',
      topic: 'T',
      prompt: `Q ${i}`,
      answer: 'A',
      citations: i < 80 ? [{ sourceId: 's1', quote: 'q' }] : [],
    });
  }
  const state = {
    sources: [{ id: 's1', title: 'Doc 1 · p.1', text: 'text', document: { id: 'doc1', materialId: 'doc1', filename: 'doc1.pdf', page: 1 } }],
    documents: [{ id: 'doc1', currentRevision: 'r1', versions: [{ revision: 'r1', sourceIds: ['s1'] }] }],
    decks: [{ id: 'd1', title: 'D1', cards }],
    drafts: [],
    attempts: [],
  };
  const view = pagesCardsView(state, { documentId: 'doc1' }, { now: NOW_MS });
  assert.equal(view.cards.length, 80);
  // Before optimization: 80 matched cards * ~150 avg scan = 12,000+ card.id reads.
  assert.ok(cardIdReads < 2000, `Expected O(deckCards) card.id reads (< 2000), got ${cardIdReads}`);
});

// ---------------------------------------------------------------------------
// 2. Collision-safety & edge-case output equivalence tests
// ---------------------------------------------------------------------------

test('IDs containing ":", "\\0", and "|" never collide across recommendSimilar, insights, and material-mastery', () => {
  const deckA = 'a|b:c\0d';
  const cardA = 'e';
  const deckB = 'a';
  const cardB = 'b:c\0d|e';
  const deckC = 'a|b';
  const cardC = 'c\0d|e';

  const state = {
    sources: [
      { id: 'src:1|2\x003', title: 'Doc · p.1', text: 'text', document: { id: 'doc|1', materialId: 'doc|1', filename: 'f.pdf', page: 1 } },
      { id: 'src:1|2', title: 'Doc · p.2', text: 'text', document: { id: 'doc|1', materialId: 'doc|1', filename: 'f.pdf', page: 2 } },
    ],
    documents: [{ id: 'doc|1', currentRevision: 'r1', versions: [{ revision: 'r1', sourceIds: ['src:1|2\x003', 'src:1|2'] }] }],
    decks: [
      {
        id: deckA,
        title: 'Deck A',
        course: 'C',
        cards: [{ id: cardA, kind: 'quiz', topic: 'Alpha', prompt: 'Circuit breaker state transition', answer: 'a', citations: [{ sourceId: 'src:1|2\x003', quote: 'q' }] }],
      },
      {
        id: deckB,
        title: 'Deck B',
        course: 'C',
        cards: [{ id: cardB, kind: 'flashcard', topic: 'Alpha', prompt: 'Circuit breaker open state', answer: 'b', citations: [{ sourceId: 'src:1|2', quote: 'q' }] }],
      },
      {
        id: deckC,
        title: 'Deck C',
        course: 'C',
        cards: [{ id: cardC, kind: 'quiz', topic: 'Beta', prompt: 'Unrelated beta question', answer: 'c', citations: [] }],
      },
    ],
    attempts: [
      { id: 'att-1', runId: 'r|1\0a', deckId: deckA, quiz_id: cardA, grade: 1, timestamp: isoAt(NOW_MS - 2 * DAY) },
      { id: 'att-2', runId: 'r|1', deckId: `${'a'}\0${deckB}`, quiz_id: cardB, grade: 5, timestamp: isoAt(NOW_MS - 1 * DAY) },
      { id: 'att-3', runId: 'r|1\0a', deckId: deckC, quiz_id: cardC, grade: 2, timestamp: isoAt(NOW_MS - 3 * DAY) },
    ],
    runs: [
      {
        id: 'r|1\0a',
        mode: 'flashcard',
        startedAt: isoAt(NOW_MS - 1 * DAY),
        similarFor: { deckId: deckA, cardId: cardA },
        returnTo: 'ret-1',
        entries: [
          { deckId: deckA, card: { id: cardA, kind: 'quiz' }, feedback: { grade: 4 } },
          { deckId: deckC, card: { id: cardC, kind: 'quiz' }, feedback: { grade: 2 } },
        ],
      },
    ],
    drafts: [],
  };

  // cardA is the mistake; cardB is a separate card even with colliding delimiter characters, and must be recommended!
  const rec = recommendSimilar(state, { mistakes: [{ deckId: deckA, cardId: cardA }], course: 'C', now: NOW_MS });
  assert.deepEqual(rec.items.map((x) => [x.deckId, x.cardId]), [[deckB, cardB]]);

  // similarWins must preserve JSON.stringify([deckId, cardId]) external key contract
  const wins = similarWins(state.runs);
  assert.equal(wins.has(JSON.stringify([deckA, cardA])), true);
  assert.equal(wins.has(JSON.stringify([deckB, cardB])), false);

  // wrongBook sees cardA and cardC separately and attaches similarWin only to cardA
  const wb = wrongBook(state, { view: 'weak' }, NOW_DATE);
  const wbA = wb.items.find((x) => x.deckId === deckA && x.cardId === cardA);
  const wbC = wb.items.find((x) => x.deckId === deckC && x.cardId === cardC);
  assert.equal(wbA.similarWin, true);
  assert.equal(wbC.similarWin, undefined);
  assert.equal(wbA.assessment, 'self');

  // graphData keeps all 3 distinct card nodes without key collision
  const gd = graphData(state, { mode: 'structure' });
  assert.equal(gd.nodes.filter((n) => n.kind === 'card').length, 3);

  // materialMasteryIndex and pagesCardsView keep both cards distinct on the same doc
  const mat = materialMasteryIndex(state, { now: NOW_MS });
  assert.equal(mat['pdf:doc|1'].document.total, 2);
  const view = pagesCardsView(state, { documentId: 'doc|1' }, { now: NOW_MS });
  assert.equal(view.cards.length, 2);
});

test('recommendSimilar preserves buildsOnLeftOut 2-hop exclusion, tie-breaking, and empty inputs', () => {
  assert.deepEqual(recommendSimilar({ sources: [], documents: [], decks: [], attempts: [] }, { mistakes: [] }), { items: [], considered: 0 });

  const state = {
    sources: [{ id: 's-nonpaged', title: 'Lecture Notes', text: 'abc' }],
    documents: [],
    decks: [
      {
        id: 'd1',
        title: 'D1',
        course: 'C',
        cards: [
          { id: 'm1', kind: 'quiz', topic: 'T1', prompt: 'Distributed consensus raft leader election', answer: 'a', citations: [{ sourceId: 's-nonpaged', quote: 'q' }] },
          { id: 'm2', kind: 'quiz', topic: 'T2', prompt: 'Distributed consensus paxos quorum', answer: 'a', citations: [{ sourceId: 's-nonpaged', quote: 'q' }] },
          { id: 'hop1', kind: 'quiz', topic: 'T1', prompt: 'Builds directly on m1', answer: 'a', requires: [{ deckId: 'd1', cardId: 'm1' }] },
          { id: 'hop2', kind: 'quiz', topic: 'T1', prompt: 'Builds 2 hops on m1', answer: 'a', requires: [{ deckId: 'd1', cardId: 'hop1' }] },
          { id: 'hop3', kind: 'quiz', topic: 'T1', prompt: 'Builds 3 hops on m1 (allowed)', answer: 'a', requires: [{ deckId: 'd1', cardId: 'hop2' }] },
          { id: 'tie-b', kind: 'quiz', topic: 'T2', prompt: 'Tied card B', answer: 'a' },
          { id: 'tie-a', kind: 'quiz', topic: 'T1', prompt: 'Tied card A distributed consensus', answer: 'a', citations: [{ sourceId: 's-nonpaged', quote: 'q' }] },
        ],
      },
    ],
    attempts: [],
    runs: [],
  };

  const res = recommendSimilar(state, { mistakes: [{ deckId: 'd1', cardId: 'm1' }, { deckId: 'd1', cardId: 'm2' }], course: 'C', now: NOW_MS });
  const ids = res.items.map((x) => x.cardId);
  assert.ok(!ids.includes('hop1'));
  assert.ok(!ids.includes('hop2'));
  assert.ok(ids.includes('hop3'));
  // tie-a matches both m1 (topic+source+terms) and m2 (terms+source), and appears before tie-b
  // Real equal-score tie-break where matched Set insertion order ([m2, m1]) differs from mistakes order ([m1, m2]):
  // m2 enters matched FIRST via byTopic (weight 6) + non-paged source (+1) = 7;
  // m1 enters matched LATER via byDocId/byToken: near page (weight 3) + 2 Latin & 1 CJK tokens (strength 5 -> +4) = 7.
  const tieState = {
    sources: [
      { id: 's-tie-nonpaged', title: 'Shared Notes', text: 'notes' },
      { id: 's-tie-p1', title: 'Book p1', text: 'a', document: { id: 'doc-tie', materialId: 'doc-tie', filename: 'book.pdf', page: 1 } },
      { id: 's-tie-p2', title: 'Book p2', text: 'b', document: { id: 'doc-tie', materialId: 'doc-tie', filename: 'book.pdf', page: 2 } },
      { id: '', title: 'Falsy Id Page', text: 'c', document: { page: 4 } },
    ],
    documents: [],
    decks: [
      {
        id: 'd-tie',
        title: 'Tie Deck',
        course: 'CTie',
        cards: [
          // Noise cards so informative-token ceiling keeps alpha/beta/算法 informative
          ...Array.from({ length: 12 }, (_, i) => ({
            id: `noise-${i}`, kind: 'quiz', topic: `Noise${i}`, prompt: `Distinct filler item ${i} question`, answer: 'a',
          })),
          { id: 'm1', kind: 'quiz', topic: 'OtherTopic', prompt: 'alpha beta 算法细节', answer: 'a', citations: [{ sourceId: 's-tie-p1', quote: 'q' }] },
          { id: 'm2', kind: 'quiz', topic: 'MatchTopic', prompt: 'unrelated phrasing', answer: 'a', citations: [{ sourceId: 's-tie-nonpaged', quote: 'q' }] },
          {
            id: 'cand-tie', kind: 'quiz', topic: 'MatchTopic', prompt: 'alpha beta 算法细节', answer: 'a',
            citations: [{ sourceId: 's-tie-p2', quote: 'q' }, { sourceId: 's-tie-nonpaged', quote: 'q' }],
          },
          { id: 'm-falsy', kind: 'quiz', topic: 'FalsyA', prompt: 'unique1', answer: 'a', citations: [{ sourceId: '', quote: 'q' }] },
          { id: 'cand-falsy', kind: 'quiz', topic: 'FalsyB', prompt: 'unique2', answer: 'a', citations: [{ sourceId: '', quote: 'q' }] },
        ],
      },
    ],
    attempts: [],
    runs: [],
  };
  const tieRes = recommendSimilar(tieState, {
    mistakes: [{ deckId: 'd-tie', cardId: 'm1' }, { deckId: 'd-tie', cardId: 'm2' }],
    course: 'CTie',
    now: NOW_MS,
  });
  const candTie = tieRes.items.find((x) => x.cardId === 'cand-tie');
  assert.ok(candTie, 'equal-score candidate found');
  assert.equal(candTie.matches[0].score, 7);
  assert.equal(candTie.matches[1].score, 7);
  assert.deepEqual(candTie.forCardIds, ['m1', 'm2'], 'equal-score tie preserves mistakes input order regardless of inverted-index Set insertion order');

  // Falsy source id ("") with a page and no docId still matches via bySourceId
  const falsyRes = recommendSimilar(tieState, {
    mistakes: [{ deckId: 'd-tie', cardId: 'm-falsy' }],
    course: 'CTie',
    now: NOW_MS,
  });
  assert.equal(falsyRes.items.some((x) => x.cardId === 'cand-falsy'), true, 'falsy source id with page matches via bySourceId');
});

test('duplicate-id semantics match pre-change behavior across graphData and pagesCardsView', () => {
  // 1) graphData structure mode: 401 cards sharing one id must NOT hit CARD_NODE_CAP (400) or set truncated
  const dupCardDeck = {
    id: 'd-dup-cards',
    title: 'Dup Cards',
    cards: Array.from({ length: 401 }, (_, i) => ({
      id: 'same-card-id',
      kind: 'quiz',
      topic: 'SameTopic',
      prompt: `Duplicate prompt ${i}`,
      answer: 'A',
    })),
  };
  const gStruct = graphData({ sources: [], decks: [dupCardDeck], attempts: [], runs: [] }, { mode: 'structure' });
  assert.equal(gStruct.truncated, undefined, 'duplicate (deckId, cardId) pairs do not inflate unique cardNodeCount past CARD_NODE_CAP');
  assert.equal(gStruct.nodes.filter((n) => n.kind === 'card').length, 401);

  // 2) graphData path mode: duplicate deck ids keep first-wins semantics (matching decks.find)
  const gPath = graphData({
    sources: [],
    decks: [
      { id: 'd-dup', title: 'First Deck Title', cards: [{ id: 'c1', kind: 'quiz', topic: 'T1', prompt: 'Q1', answer: 'A' }] },
      { id: 'd-dup', title: 'Second Deck Title', cards: [] },
    ],
    attempts: [],
    runs: [],
  }, { mode: 'path' });
  const pathCards = gPath.nodes.filter((n) => n.kind === 'card');
  assert.equal(pathCards.length, 1);
  assert.equal(pathCards[0].deckTitle, 'First Deck Title', 'duplicate deck id in path mode resolves first deck');

  // 3) pagesCardsView: duplicate card ids within a deck keep first-wins semantics (matching cards.find)
  const dupViewState = {
    sources: [{ id: 'sp1', title: 'P1', text: 't', document: { id: 'doc-dup', materialId: 'doc-dup', filename: 'd.pdf', page: 1 } }],
    documents: [{ id: 'doc-dup', currentRevision: 'r1', versions: [{ revision: 'r1', sourceIds: ['sp1'] }] }],
    decks: [{
      id: 'dk-dup',
      title: 'DK',
      cards: [
        { id: 'c-dup', kind: 'quiz', topic: 'T', prompt: 'First Prompt Wins', answer: 'A', citations: [{ sourceId: 'sp1', quote: 'q' }] },
        { id: 'c-dup', kind: 'quiz', topic: 'T', prompt: 'Second Prompt Must Lose', answer: 'B', citations: [{ sourceId: 'sp1', quote: 'q' }] },
      ],
    }],
    drafts: [],
    attempts: [],
  };
  const dupView = pagesCardsView(dupViewState, { documentId: 'doc-dup' }, { now: NOW_MS });
  assert.equal(dupView.cards.length, 1);
  assert.equal(dupView.cards[0].prompt, 'First Prompt Wins', 'duplicate card id in pagesCardsView resolves first card');
});

test('studyStats full value equivalence (heatmap, streak, trend, weakTopics, forecast, mastery, numeric timestamp)', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const todayIso = '2026-12-01T08:00:00Z';
  const yestIso = '2026-11-30T08:00:00Z';
  const twoDaysAgoMs = Date.parse('2026-11-29T08:00:00Z');
  const state = {
    sources: [],
    documents: [],
    decks: [{
      id: 'dk1',
      title: 'Deck 1',
      course: 'CS',
      cards: [
        { id: 'c-weak', kind: 'quiz', topic: 'Networks', prompt: 'Q1', answer: 'A', review: { due_at: '2026-11-30T10:00:00Z', reps: 2 } },
        { id: 'c-mastered', kind: 'quiz', topic: 'OS', prompt: 'Q2', answer: 'A', review: { due_at: '2026-12-02T10:00:00Z', reps: 4, interval: 21, stability: 25 } },
        { id: 'c-self', kind: 'flashcard', topic: 'OS', prompt: 'Q3', answer: 'A', review: { due_at: '2026-12-25T10:00:00Z', reps: 2 } },
      ],
    }],
    attempts: [
      { deckId: 'dk1', quiz_id: 'c-mastered', grade: 4, timestamp: twoDaysAgoMs },
      { deckId: 'dk1', quiz_id: 'c-mastered', grade: 4, timestamp: yestIso },
      { deckId: 'dk1', quiz_id: 'c-weak', grade: 1, timestamp: todayIso },
      { deckId: 'dk1', quiz_id: 'c-self', grade: 3, timestamp: todayIso, selfReport: true },
    ],
    runs: [],
  };

  const stats = studyStats(state, {}, now);
  assert.equal(stats.totals.attempts, 4);
  assert.equal(stats.totals.activeDays, 3);
  assert.equal(stats.totals.streak, 3);
  // Numeric timestamp enters dayKey (activeDays=3, streak=3) while Date.parse(ms) is NaN so 30-day recent graded count stays 2 (pre-change parity)
  assert.equal(stats.totals.gradedAttempts, 2);
  assert.equal(stats.totals.selfAttempts, 1);
  assert.equal(stats.totals.correctRate, 67);
  assert.equal(stats.totals.cards, 3);
  assert.equal(stats.totals.weak, 1);
  assert.equal(stats.heatmap.length, 182);
  assert.equal(stats.heatmap.reduce((sum, d) => sum + d.count, 0), 4);
  assert.equal(stats.trend.length, 3);
  assert.equal(stats.trend[2].gradedCount, 1);
  assert.equal(stats.trend[2].selfCount, 1);
  assert.equal(stats.weakTopics.length, 1);
  assert.equal(stats.weakTopics[0].topic, 'Networks');
  assert.equal(stats.weakTopics[0].wrong, 1);
  assert.equal(stats.forecast.days[0].overdue, 1);
  assert.equal(stats.forecast.days[1].count, 1);
  assert.equal(stats.forecast.later, 1);
  assert.ok(Array.isArray(stats.mastery.levels) && stats.mastery.levels.length === 3);
  assert.ok(stats.mastery.kinds.some((k) => k.id === 'quiz' && k.n === 2));
  // weakTopics ref objects are independent copies from weakScope
  assert.equal(stats.weakScope.length, 1);
  assert.notEqual(stats.weakTopics[0].cards[0], stats.weakScope[0]);
  stats.weakTopics[0].cards[0].mutated = true;
  assert.equal(stats.weakScope[0].mutated, undefined);
});

test('differential equivalence: chapterIndexOf and relatedMaterials match legacy linear implementations across all branches', () => {
  // Exact pre-change reference implementations
  const legacyChapterIndexOf = (item, sourceId, offset) => {
    const chapters = item?.chapters || [];
    if (!chapters.length) return null;
    if (!item.segmentation) return chapters.find((ch) => ch.sourceIds?.includes(sourceId))?.index ?? null;
    const at = item.sourceIds.indexOf(sourceId);
    if (at < 0) return null;
    const where = Number.isInteger(offset) ? offset : 0;
    let owner = null;
    for (const ch of chapters) {
      if (ch.front || ch.startSourceId === undefined) continue;
      const start = item.sourceIds.indexOf(ch.startSourceId);
      if (start < 0) continue;
      if (start < at || (start === at && (ch.startOffset || 0) <= where)) owner = ch;
    }
    return owner ? owner.index : (chapters.find((ch) => ch.front)?.index ?? null);
  };

  const legacyRelatedMaterials = (mine, recordings, ownIds) => {
    const result = { same: [], constituents: [] };
    if (!mine.size) return result;
    const isSub = (a, b) => [...a].every((x) => b.has(x));
    for (const entry of recordings) {
      if (entry.item.sourceIds.some((id) => ownIds.has(id))) continue;
      const theirs = entry.recordings;
      if (theirs.size === mine.size && isSub(theirs, mine)) result.same.push(entry.item);
      else if (mine.size > 1 && theirs.size === 1 && isSub(theirs, mine)) result.constituents.push(entry.item);
    }
    return result;
  };

  const chapterItems = [
    // 1) Sorted with front chapter & same-offset tie
    {
      sourceIds: ['p0', 'p1', 'p2', 'p3'],
      segmentation: { kept: true },
      chapters: [
        { index: 0, front: true },
        { index: 1, startSourceId: 'p1', startOffset: 10 },
        { index: 2, startSourceId: 'p1', startOffset: 10 },
        { index: 3, startSourceId: 'p2', startOffset: 50 },
      ],
    },
    // 2) Unsorted chapters (forces linear fallback)
    {
      sourceIds: ['p0', 'p1', 'p2', 'p3'],
      segmentation: { kept: true },
      chapters: [
        { index: 0, front: true },
        { index: 2, startSourceId: 'p2', startOffset: 20 },
        { index: 1, startSourceId: 'p1', startOffset: 5 },
        { index: 3, startSourceId: 'p1', startOffset: 5 },
      ],
    },
    // 3) No segmentation (whole-page sourceIds)
    {
      sourceIds: ['p0', 'p1', 'p2'],
      chapters: [
        { index: 0, sourceIds: ['p0', 'p1'] },
        { index: 1, sourceIds: ['p1', 'p2'] },
      ],
    },
    // 4) Front-only chapters
    {
      sourceIds: ['p0', 'p1'],
      segmentation: { kept: true },
      chapters: [{ index: 9, front: true }],
    },
  ];
  for (const item of chapterItems) {
    for (const sid of [...item.sourceIds, 'missing']) {
      for (const off of [undefined, null, 0, 5, 10, 20, 50, 100]) {
        assert.equal(chapterIndexOf(item, sid, off), legacyChapterIndexOf(item, sid, off));
      }
    }
  }

  // Frozen outer item with mutable nested chapter object: must NEVER return stale cached index
  const mutableChapter = { index: 1, startSourceId: 'p1', startOffset: 0 };
  const frozenItem = Object.freeze({
    sourceIds: Object.freeze(['p0', 'p1', 'p2']),
    chapters: Object.freeze([{ index: 0, front: true }, mutableChapter]),
    segmentation: { kept: true },
  });
  assert.equal(chapterIndexOf(frozenItem, 'p1', 0), 1);
  mutableChapter.startSourceId = 'p2';
  assert.equal(chapterIndexOf(frozenItem, 'p1', 0), 0, 'mutated chapter inside frozen item is reflected immediately');

  // relatedMaterials with mine.size > 1 (same + constituents order via byHash vs legacy linear)
  const recItems = [
    { key: 'merged-self', sourceIds: ['s-m0'] },
    { key: 'part-b', sourceIds: ['s-b'] },
    { key: 'merged-dup', sourceIds: ['s-m1'] },
    { key: 'part-a', sourceIds: ['s-a'] },
    { key: 'other-2', sourceIds: ['s-o'] },
    { key: 'part-c-overlap', sourceIds: ['s-m0', 's-c'] },
  ];
  const recordings = [
    { item: recItems[0], recordings: new Set(['h1', 'h2']) },
    { item: recItems[1], recordings: new Set(['h2']) },
    { item: recItems[2], recordings: new Set(['h2', 'h1']) },
    { item: recItems[3], recordings: new Set(['h1']) },
    { item: recItems[4], recordings: new Set(['h1', 'h3']) },
    { item: recItems[5], recordings: new Set(['h1']) },
  ];
  const byHash = new Map();
  recordings.forEach((entry, idx) => {
    for (const h of entry.recordings) {
      if (!byHash.has(h)) byHash.set(h, []);
      byHash.get(h).push({ entry, idx });
    }
  });
  const mine = new Set(['h1', 'h2']);
  const ownIds = new Set(['s-m0']);
  const expectedRel = legacyRelatedMaterials(mine, recordings, ownIds);
  const actualByHash = relatedMaterials(mine, recordings, ownIds, { byHash });
  const actualLinear = relatedMaterials(mine, recordings, ownIds);
  assert.deepEqual(actualByHash, expectedRel, 'byHash relatedMaterials matches legacy linear same & constituents order');
  assert.deepEqual(actualLinear, expectedRel, 'linear relatedMaterials matches legacy linear same & constituents order');
  assert.deepEqual(actualByHash.same.map((x) => x.key), ['merged-dup']);
  assert.deepEqual(actualByHash.constituents.map((x) => x.key), ['part-b', 'part-a']);
});

test('graphData scope filtering distinguishes deck-only, topic, cardId, and combined topic+cardId scopes', () => {
  const state = {
    sources: [],
    decks: [
      {
        id: 'd1',
        title: 'D1',
        cards: [
          { id: 'c1', kind: 'quiz', topic: 'T1', prompt: 'Q1', answer: 'A' },
          { id: 'c2', kind: 'quiz', topic: 'T1', prompt: 'Q2', answer: 'A', requires: [{ deckId: 'd1', cardId: 'c1' }] },
          { id: 'c3', kind: 'quiz', topic: 'T2', prompt: 'Q3', answer: 'A' },
        ],
      },
    ],
    attempts: [],
    runs: [],
  };
  const byCard = graphData(state, { mode: 'structure', scope: [{ deckId: 'd1', cardId: 'c1' }] });
  assert.deepEqual(byCard.nodes.filter((n) => n.kind === 'card').map((n) => n.cardId), ['c1']);
  assert.deepEqual(byCard.nodes.filter((n) => n.kind === 'topic').map((n) => n.topic), ['T1']);

  const byTopicCard = graphData(state, { mode: 'structure', scope: [{ deckId: 'd1', topic: 'T1', cardId: 'c2' }] });
  assert.deepEqual(byTopicCard.nodes.filter((n) => n.kind === 'card').map((n) => n.cardId), ['c2']);
  assert.deepEqual(byTopicCard.nodes.filter((n) => n.kind === 'topic').map((n) => n.topic), ['T1']);
});

test('WeakMap caches never return stale results when mutable state/items/recordings are modified between calls', () => {
  const item = {
    sourceIds: ['p1', 'p2'],
    chapters: [
      { index: 0, startSourceId: 'p1', startOffset: 0 },
      { index: 1, startSourceId: 'p2', startOffset: 0 },
    ],
    segmentation: { kept: true },
  };
  assert.equal(chapterIndexOf(item, 'p2', 0), 1);
  // Mutate chapters in place between calls: must not read stale cached lookup!
  item.chapters.pop();
  assert.equal(chapterIndexOf(item, 'p2', 0), 0);

  const state = {
    sources: [{ id: 's1', title: 'S1', text: 't', document: { id: 'd1', materialId: 'd1', filename: 'd1.pdf', page: 1 } }],
    documents: [{ id: 'd1', currentRevision: 'r1', versions: [{ revision: 'r1', sourceIds: ['s1'] }] }],
    decks: [{ id: 'dk1', title: 'DK1', cards: [{ id: 'c1', kind: 'quiz', topic: 'T', prompt: 'Q1', answer: 'A', citations: [{ sourceId: 's1', quote: 'q' }] }] }],
    drafts: [],
    attempts: [],
  };
  assert.equal(materialMasteryIndex(state, { now: NOW_MS })['pdf:d1'].document.total, 1);
  state.decks[0].cards.push({ id: 'c2', kind: 'quiz', topic: 'T', prompt: 'Q2', answer: 'A', citations: [{ sourceId: 's1', quote: 'q' }] });
  assert.equal(materialMasteryIndex(state, { now: NOW_MS })['pdf:d1'].document.total, 2);

  // relatedMaterials on mutable recordings array
  const recState = {
    sources: [
      { id: 'audio-aaaaaaaaaaaaaaaa-0', title: 'A1', text: 't', audio: { hash: 'aaaaaaaaaaaaaaaa0000' } },
      { id: 'audio-aaaaaaaaaaaaaaaa-1', title: 'A2', text: 't', audio: { hash: 'aaaaaaaaaaaaaaaa0000' } },
    ],
    documents: [],
  };
  const listed = [
    { key: 'a1', sourceIds: ['audio-aaaaaaaaaaaaaaaa-0'] },
    { key: 'a2', sourceIds: ['audio-aaaaaaaaaaaaaaaa-1'] },
  ];
  const recs = recordingIndex(recState, listed);
  assert.equal(relatedMaterials(new Set(['aaaaaaaaaaaaaaaa']), recs, new Set(['audio-aaaaaaaaaaaaaaaa-0'])).same.length, 1);
  recs.pop();
  assert.equal(relatedMaterials(new Set(['aaaaaaaaaaaaaaaa']), recs, new Set(['audio-aaaaaaaaaaaaaaaa-0'])).same.length, 0);
  assert.ok(documentSourceFamily(recState, listed[0], { listed }).same instanceof Set);
});
