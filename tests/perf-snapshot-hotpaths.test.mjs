import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocator, locateQuote, locateQuoteDetailed } from '../lib/quote-locate.js';
import { materialCoverageOf } from '../lib/coverage-state.js';
import {
  cardMatchesReview,
  legacyReviewedCardFingerprint,
  reviewedCardFingerprint,
  reviewedCardStatus,
} from '../lib/review-integrity.js';
import { StudyService } from '../lib/service.js';
import { assertCpuBudget } from './helpers/perf-gate.mjs';

const REVIEW_FIELDS = [
  'kind', 'topic', 'objective', 'prompt', 'answer', 'hint', 'explanation',
  'misconception', 'citations', 'options', 'rubric', 'cloze', 'followUp', 'debrief', 'answerCard',
];

/** Reference oracle matching the exact original BigInt FNV-1a + recursive canonical() specification. */
function referenceFingerprint(card, { places = false } = {}) {
  const canonical = (value) => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
    }
    return value;
  };
  const withoutPlaces = (citations) => (Array.isArray(citations)
    ? citations.map((citation) => {
      if (!citation || typeof citation !== 'object' || Array.isArray(citation) || !('at' in citation)) return citation;
      const { at: _place, ...rest } = citation;
      return rest;
    })
    : citations);
  const cardWithoutPlaces = (answerCard) => (answerCard && typeof answerCard === 'object' && !Array.isArray(answerCard)
    ? Object.fromEntries(Object.entries(answerCard).map(([key, value]) => [
      key,
      ['signals', 'facts', 'concepts'].includes(key) ? withoutPlaces(value) : value,
    ]))
    : answerCard);
  const fields = card?.kind === 'task' ? [...REVIEW_FIELDS, 'rubricCriteria', 'marks'] : REVIEW_FIELDS;
  const content = Object.fromEntries(
    fields
      .filter((key) => card[key] !== undefined)
      .map((key) => [
        key,
        key === 'citations' && !places
          ? withoutPlaces(card[key])
          : key === 'answerCard'
            ? cardWithoutPlaces(card[key])
            : card[key],
      ]),
  );
  const serialized = JSON.stringify(canonical(content));
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < serialized.length; i++) {
    hash ^= BigInt(serialized.charCodeAt(i));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return `${serialized.length}:${hash.toString(16).padStart(16, '0')}`;
}

test('quote-locate preserves exact offsets across ASCII, CJK, combining marks, NFKC, footnote marks, and astral surrogates across 8 KB chunk boundaries', () => {
  const cases = [
    [
      'mixed CJK + ASCII punctuation & fullwidth',
      '第１章：分布式共识协议（Raft）保证状态机在多数派节点存活时线性一致。',
      '第1章 分布式共识协议 Raft 保证状态机在多数派节点存活时线性一致',
      '第１章：分布式共识协议（Raft）保证状态机在多数派节点存活时线性一致',
    ],
    [
      'combining diacritics (non-composing combining mark via normalized path)',
      'The x\u0301-protocol verifies q\u0301-tokens strictly.',
      'x\u0301 protocol verifies q\u0301 tokens',
      'x\u0301-protocol verifies q\u0301-tokens',
    ],
    [
      'NFKC ligature expansion (fi -> 2 chars, fl -> 2 chars)',
      'The ﬁrst step of the ﬂow checks ﬁle integrity carefully.',
      'first step of the flow checks file integrity',
      'ﬁrst step of the ﬂow checks ﬁle integrity',
    ],
    [
      'footnote mark stripped without shifting offsets',
      '分布式系统[^12]在网络分区[^e3]发生时必须权衡一致性与可用性。',
      '分布式系统在网络分区发生时必须权衡一致性与可用性',
      '分布式系统[^12]在网络分区[^e3]发生时必须权衡一致性与可用性',
    ],
    [
      'astral surrogate pairs (CJK Ext B + Mathematical Bold NFKC)',
      '前缀文字 𝐀𝐁𝐂 𠀀𠀁𠀂 核心段落内容 结束标记',
      'abc 𠀀𠀁𠀂 核心段落内容',
      '𝐀𝐁𝐂 𠀀𠀁𠀂 核心段落内容',
    ],
  ];

  for (const [label, text, quote, expectedSlice] of cases) {
    const res = locateQuoteDetailed(text, quote, { approx: false });
    assert.equal(res.status, 'normalized', `${label}: expected normalized match`);
    assert.equal(text.slice(res.start, res.end), expectedSlice, `${label}: literal slice must match`);
  }

  // Span past 8,192 UTF-16 code units with an astral surrogate pair straddling the 8,192 boundary.
  const padBefore = '甲'.repeat(8191);
  const longText = `${padBefore}𠀀核心关键段落验证跨分块边界的精确定位能力结束`;
  const targetQuote = '甲𠀀核心关键段落验证跨分块边界的精确定位能力';
  const hit = locateQuote(longText, targetQuote, { approx: false });
  assert.ok(hit, 'quote spanning the 8,192-char chunk boundary with a surrogate pair must resolve');
  assert.equal(longText.slice(hit.start, hit.end), targetQuote);
});

test('quote-locate approx search has zero false negatives at maxErrors boundaries and preserves missing/ambiguous/digit-check semantics', () => {
  const cjkBase = '分布式一致性算法在网络分区发生时必须在强一致性与高可用性之间进行明确权衡与取舍';
  const doc = `导语部分说明背景知识。${cjkBase}。结尾部分总结工程实践经验。`;
  const locate = createLocator(doc);

  // 10-char/11-char quote -> maxErrors = 1: test substitution, insertion, deletion at start/middle/end
  const q10 = cjkBase.slice(0, 10); // 分布式一致性算法在网
  const q11 = cjkBase.slice(0, 11); // 分布式一致性算法在网络 (after 1 deletion -> length 10 >= MIN_APPROX_KEY)
  const boundary10 = [
    ['sub start', `X${q10.slice(1)}`],
    ['sub mid', `${q10.slice(0, 5)}X${q10.slice(6)}`],
    ['sub end', `${q10.slice(0, 9)}X`],
    ['del mid', `${q11.slice(0, 5)}${q11.slice(6)}`],
    ['ins mid', `${q10.slice(0, 5)}X${q10.slice(5)}`],
  ];
  for (const [why, mutated] of boundary10) {
    const res = locate.detailed(mutated);
    assert.equal(res.status, 'approx', `10-char boundary (${why}) must still match with 1 error`);
    assert.equal(res.errors, 1, `10-char boundary (${why}) errors`);
  }

  // 30-char quote -> maxErrors = 3: spread 3 edits right across the 4 pigeonhole blocks
  const q30 = cjkBase.slice(0, 30);
  const spread3 = `X${q30.slice(1, 10)}Y${q30.slice(11, 20)}Z${q30.slice(21)}`;
  const hit3 = locate.detailed(spread3);
  assert.equal(hit3.status, 'approx', '3 edits spread across 30-char quote must still match');
  assert.equal(hit3.errors, 3);
  assert.equal(doc.slice(hit3.start, hit3.end), q30);

  // 4 edits on 30-char quote exceeds 10% -> must be missing
  const spread4 = `W${q30.slice(1, 8)}X${q30.slice(9, 16)}Y${q30.slice(17, 24)}Z${q30.slice(25)}`;
  assert.equal(locate.detailed(spread4).status, 'missing');

  // Digit sequence guard still rejects altered numbers even within 1 edit
  const numDoc = 'The p99 latency budget for every request is 200 ms under peak load.';
  assert.equal(locateQuoteDetailed(numDoc, 'The p95 latency budget for every request is 200 ms under peak load').status, 'missing');

  // Ambiguous approx match with and without context disambiguation
  const dupDoc = 'Alpha section: caching reduces database load for hot keys. Beta section: caching reduces database load for hot keys.';
  const typo = 'caching reduces databas load for hot keys';
  assert.equal(locateQuoteDetailed(dupDoc, typo).status, 'ambiguous');
  const disambiguated = locateQuoteDetailed(dupDoc, typo, { prefix: 'Beta section' });
  assert.equal(disambiguated.status, 'approx');
  assert.ok(disambiguated.start > 50, 'context disambiguation picks the second occurrence');

  // `from > 0` offset works on approx matches too
  const fromSecond = locateQuoteDetailed(dupDoc, typo, { from: 60 });
  assert.equal(fromSecond.status, 'approx');
  assert.ok(fromSecond.start >= 60);
});

test('quote-locate fast-paths CJK Unified Ideographs without calling String.prototype.normalize and fast-rejects unmatched approx quotes within CPU budget', (t) => {
  // Deterministic work invariant: pure CJK Unified Ideographs + ASCII must trigger 0 normalize() calls.
  const cjkBlock = '分布式系统一致性算法架构设计核心原则与工程权衡性能分析'.repeat(400);
  const asciiBlock = 'Distributed systems architecture consensus latency throughput 2026 '.repeat(120);
  const pureText = `${cjkBlock} ${asciiBlock}`;
  const origNormalize = String.prototype.normalize;
  let normalizeCalls = 0;
  String.prototype.normalize = function (...args) {
    normalizeCalls += 1;
    return origNormalize.apply(this, args);
  };
  try {
    const locate = createLocator(pureText);
    const res = locate.detailed('分布式系统一致性算法架构设计核心原则', { approx: false });
    assert.equal(res.status, 'exact');
    // Force indexOfText build via a normalized miss
    const miss = locate.detailed('不存在的纯中文检索关键词序列验证索引构建', { approx: false });
    assert.equal(miss.status, 'missing');
  } finally {
    String.prototype.normalize = origNormalize;
  }
  // Only the small quote keyChars() calls (at most 2) may call normalize; the 10,000+ CJK chars in indexOfText must call 0.
  assert.ok(
    normalizeCalls <= 4,
    `expected <= 4 normalize() calls (quote keys only), got ${normalizeCalls} (indexOfText normalized CJK chars individually)`,
  );

  // CPU budget on CJK-heavy indexOfText across 24 unique ~16 KB texts (~384 KB)
  const cjkSentence = '软件架构决定了系统的核心质量属性，包括可扩展性、可维护性、容错能力与延迟预算。分布式一致性协议在网络分区时必须在强一致性与可用性之间权衡。';
  const enSentence = 'Architectural decisions constrain future evolution, coupling, cohesion, and operational latency budgets across services. ';
  const chunk = (cjkSentence + enSentence).repeat(85);
  let seq = 0;
  const indexStats = assertCpuBudget(() => {
    for (let i = 0; i < 16; i++) {
      seq += 1;
      createLocator(`章${seq}：` + chunk)('trigger-index-build-miss-9999', { approx: false });
    }
  }, {
    maxMedianMs: 120,
    warmup: 1,
    samples: 5,
    batch: 1,
    label: 'indexOfText over 16 unique ~16KB mixed CJK/EN texts',
  });
  t.diagnostic(`indexOfText (16x16KB CJK/EN): median ${indexStats.median.toFixed(2)} ms CPU`);

  // CPU budget on findApproxDetailed rejecting 40 unmatched quotes on a 40 KB mixed CJK/EN document
  const bigText = (cjkSentence + enSentence).repeat(200);
  const bigLocator = createLocator(bigText);
  bigLocator('warmup-index-build-abcdef', { approx: false });
  const unmatchedQuotes = Array.from(
    { length: 40 },
    (_, i) => `完全不存在于原文中的改写引用文本用于验证鸽巢快速拒绝路径编号${String(i).padStart(4, '0')}以及补充说明`,
  );
  const approxStats = assertCpuBudget(() => {
    // Use fresh prefix-free distinct quotes per call via `from: 1` so approxCache doesn't hide the fast-reject path.
    for (let i = 0; i < unmatchedQuotes.length; i++) {
      const res = bigLocator.detailed(unmatchedQuotes[i], { from: 1 });
      assert.equal(res.status, 'missing');
    }
  }, {
    maxMedianMs: 25,
    warmup: 2,
    samples: 5,
    batch: 1,
    label: 'findApproxDetailed fast-reject over 40 unmatched quotes on 40KB text',
  });
  t.diagnostic(`findApproxDetailed (40 misses on 40KB): median ${approxStats.median.toFixed(2)} ms CPU`);
});

test('materialCoverageOf reuses O(1) cache across non-citation writes when frozen and invalidates immediately when any of the 5 collections changes', async (t) => {
  const mkSource = (id, title, body) => Object.freeze({
    id,
    title,
    text: `## Section A\n${body}\n\n## Section B\nSecond section content for ${id} with plenty of detail.`,
    courses: Object.freeze(['CS101']),
  });
  const src1 = mkSource('s1', 'Doc 1', 'First section discusses caching and latency budgets in detail.');
  const src2 = mkSource('s2', 'Doc 2', 'Another document discussing consensus and replication protocols.');
  const card1 = Object.freeze({
    id: 'c1',
    citations: Object.freeze([Object.freeze({ sourceId: 's1', quote: 'First section discusses caching and latency budgets in detail.' })]),
  });
  const card2 = Object.freeze({
    id: 'c2',
    citations: Object.freeze([Object.freeze({ sourceId: 's1', quote: 'Second section content for s1 with plenty of detail.' })]),
  });

  const sources = Object.freeze([src1]);
  const documents = Object.freeze([]);
  const decks = Object.freeze([Object.freeze({ id: 'd1', title: 'Deck 1', cards: Object.freeze([card1]) })]);
  const drafts = Object.freeze([]);
  const courses = Object.freeze([Object.freeze({ id: 'cs101', name: 'CS101' })]);

  const s1 = { revision: 1, sources, documents, decks, drafts, courses, settings: { dailyGoal: 20 } };
  const first = materialCoverageOf(s1, { root: 'hotpaths-cov-root' });
  const keys = Object.keys(first);
  assert.equal(keys.length, 1);
  assert.equal(first[keys[0]][0], 1, '1 section covered initially');

  // Unrelated writes (settings, runs, notes) bump revision while keeping the 5 frozen array identities intact -> O(1) cache hit!
  const afterSettings = materialCoverageOf(
    { ...s1, revision: 2, settings: { dailyGoal: 30 } },
    { root: 'hotpaths-cov-root' },
  );
  assert.equal(afterSettings, first, 'settings write must reuse cached materialCoverage by reference');

  const afterRuns = materialCoverageOf(
    { ...s1, revision: 3, runs: Object.freeze([{ id: 'r1' }]), notes: Object.freeze([{ id: 'n1' }]) },
    { root: 'hotpaths-cov-root' },
  );
  assert.equal(afterRuns, first, 'runs/notes write must reuse cached materialCoverage by reference');

  // Invalidating each of the 5 arrays individually MUST recompute (even if revision is unchanged!)
  const newDecks = Object.freeze([Object.freeze({ id: 'd1', title: 'Deck 1', cards: Object.freeze([card1, card2]) })]);
  const afterDecks = materialCoverageOf({ ...s1, decks: newDecks }, { root: 'hotpaths-cov-root' });
  assert.notEqual(afterDecks, first, 'changing decks must invalidate cache');
  assert.equal(afterDecks[keys[0]][0], 2, 'new deck card updates covered count to 2');

  const newDrafts = Object.freeze([Object.freeze({
    id: 'dr1',
    title: 'Draft',
    cards: Object.freeze([card2]),
    editorial: Object.freeze({ generation: Object.freeze({ sourceIds: Object.freeze(['s1']) }) }),
  })]);
  const afterDrafts = materialCoverageOf({ ...s1, drafts: newDrafts }, { root: 'hotpaths-cov-root' });
  assert.notEqual(afterDrafts, first, 'changing drafts must invalidate cache');
  assert.equal(afterDrafts[keys[0]][0], 2, 'new draft card updates covered count to 2');

  const newSources = Object.freeze([src1, src2]);
  const afterSources = materialCoverageOf({ ...s1, sources: newSources }, { root: 'hotpaths-cov-root' });
  assert.notEqual(afterSources, afterDrafts, 'changing sources must invalidate cache');

  const newDocuments = Object.freeze([Object.freeze({ id: 'doc-1', title: 'Doc 1', currentRevision: 'r1', versions: Object.freeze([]) })]);
  const afterDocuments = materialCoverageOf({ ...s1, sources: newSources, documents: newDocuments }, { root: 'hotpaths-cov-root' });
  assert.notEqual(afterDocuments, afterSources, 'changing documents must invalidate cache');

  const newCourses = Object.freeze([Object.freeze({ id: 'cs101', name: 'CS101' }), Object.freeze({ id: 'cs102', name: 'CS102' })]);
  const afterCourses = materialCoverageOf(
    { ...s1, sources: newSources, documents: newDocuments, courses: newCourses },
    { root: 'hotpaths-cov-root' },
  );
  assert.notEqual(afterCourses, afterDocuments, 'changing courses must invalidate cache');

  // Unfrozen (mutable) state falls back to revision caching
  const mutable = {
    revision: 10,
    sources: [src1],
    documents: [],
    decks: [{ id: 'd1', title: 'Deck 1', cards: [card1] }],
    drafts: [],
    courses: [],
  };
  const mutFirst = materialCoverageOf(mutable, { root: 'hotpaths-mutable-root' });
  assert.equal(materialCoverageOf(mutable, { root: 'hotpaths-mutable-root' }), mutFirst, 'unfrozen same revision hits cache');
  const mutNext = materialCoverageOf(
    { ...mutable, revision: 11, decks: [{ id: 'd1', title: 'Deck 1', cards: [card1, card2] }] },
    { root: 'hotpaths-mutable-root' },
  );
  assert.notEqual(mutNext, mutFirst, 'unfrozen revision bump invalidates cache');
  assert.equal(Object.values(mutNext)[0][0], 2);

  // End-to-end Store check: real StudyService settings write preserves frozen collection refs and hits cache
  const root = await mkdtemp(join(tmpdir(), 'study-hotpaths-cov-'));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true });
  });
  await service.call('source.add', {
    id: 'src-live',
    title: 'Live Source',
    text: '## Part 1\nArchitectural invariants keep modules decoupled.\n\n## Part 2\nCaching prevents redundant computation.',
  });
  const saved = await service.call('draft.save', {
    deck: {
      id: 'deck-live',
      title: 'Live Deck',
      cards: [{
        id: 'q-live',
        kind: 'flashcard',
        topic: 'Arch',
        objective: 'Explain invariants',
        prompt: 'What keeps modules decoupled?',
        answer: 'Architectural invariants.',
        hint: 'Think of boundaries.',
        explanation: 'The source says architectural invariants keep modules decoupled.',
        misconception: 'Shared global state keeps modules decoupled.',
        citations: [{ sourceId: 'src-live', quote: 'Architectural invariants keep modules decoupled.' }],
      }],
    },
  });
  await service.call('draft.publish.quick', { id: saved.id, draftVersion: saved.draftVersion });
  const beforeView = await service.store.read();
  const covBefore = materialCoverageOf(beforeView, { root });
  await service.call('settings', { dailyGoal: 42 });
  const afterView = await service.store.read();
  assert.notEqual(afterView.revision, beforeView.revision, 'settings write advances store revision');
  const covAfter = materialCoverageOf(afterView, { root });
  assert.equal(covAfter, covBefore, 'real StudyService non-citation write hits O(1) materialCoverageOf cache');
});

test('review-integrity streaming fingerprint matches reference BigInt canonical FNV-1a bit-for-bit across all JS types and edge cases', () => {
  const trickyCards = [
    // Minimal card
    { id: 'c0', kind: 'flashcard', prompt: 'P', answer: 'A' },
    // Full card with unsorted keys, escapes, unicode, surrogates, undefined props
    {
      answer: 'Line 1\nLine 2\t"quoted"\\backslash\r\b\f',
      prompt: '什么是分布式一致性？🚀 𠀀 control:\u0000\u001f lone:\uD800',
      kind: 'quiz',
      topic: 'Systems',
      objective: 'Compare CP vs AP',
      hint: undefined,
      explanation: 'Explained with nested unsorted keys.',
      misconception: 'None',
      options: [
        { text: 'B', id: 'b', correct: false, extra: undefined },
        { correct: true, id: 'a', text: 'A', meta: { z: 1, a: -0, m: null, f: false, t: true, nan: Number.NaN, inf: Infinity, ninf: -Infinity } },
        undefined,
      ],
      citations: [
        { quote: 'verbatim quote', sourceId: 's1', at: { start: 5, end: 19 }, selection: { at: { start: 1, end: 2 }, quote: 'nested at kept' } },
        null,
        ['array-in-citations'],
        { sourceId: 's2', quote: 'no at field' },
      ],
      rubric: { '10': 'ten', '2': 'two', '0': 'zero', '01': 'leading-zero', '4294967294': 'max-idx', '4294967295': 'not-idx', z: 'z', a: 'a' },
      cloze: { emptyObj: {}, onlyUndef: { a: undefined, b: undefined }, emptyArr: [], sparse: [1, undefined, 'x'] },
      followUp: { b: 2, a: 1 },
      debrief: 'Summary',
      review: { repetitions: 99, ignoredField: true },
      answerCard: {
        zField: { at: { start: 0, end: 1 }, keep: true },
        signals: [{ quote: 'sig', at: { start: 1, end: 4 }, note: 'n' }, { quote: 'sig2' }],
        facts: [{ quote: 'fact', at: { start: 5, end: 9 } }],
        concepts: [{ name: 'CAP', at: { start: 0, end: 3 } }, null],
        undefField: undefined,
      },
    },
    // Task card with rubricCriteria and marks
    {
      id: 'task-1',
      kind: 'task',
      topic: 'Design',
      objective: 'Design a cache',
      prompt: 'Design an LRU cache.',
      answer: 'Hash map + doubly linked list.',
      marks: 10,
      rubricCriteria: [
        { points: 5, id: 'r2', description: 'O(1) eviction' },
        { description: 'O(1) lookup', points: 5, id: 'r1' },
      ],
      citations: [{ sourceId: 's1', quote: 'LRU evicts least recently used', at: { start: 0, end: 30 } }],
    },
    // Non-task card with rubricCriteria and marks (must be ignored for non-task!)
    {
      id: 'non-task',
      kind: 'flashcard',
      prompt: 'Q',
      answer: 'A',
      marks: 10,
      rubricCriteria: [{ id: 'r1' }],
    },
  ];

  for (const [idx, card] of trickyCards.entries()) {
    assert.equal(
      reviewedCardFingerprint(card),
      referenceFingerprint(card, { places: false }),
      `card[${idx}] reviewedCardFingerprint must match reference bit-for-bit`,
    );
    assert.equal(
      legacyReviewedCardFingerprint(card),
      referenceFingerprint(card, { places: true }),
      `card[${idx}] legacyReviewedCardFingerprint must match reference bit-for-bit`,
    );
  }

  // Verify cardMatchesReview with current mark, legacy mark (including `at`), and later-added answerCard
  const card = trickyCards[1];
  assert.equal(cardMatchesReview(referenceFingerprint(card, { places: false }), card), true);
  assert.equal(cardMatchesReview(referenceFingerprint(card, { places: true }), card), true);
  const { answerCard: _ac, ...withoutAnswerCard } = card;
  assert.equal(cardMatchesReview(referenceFingerprint(withoutAnswerCard, { places: false }), card), true);
  assert.equal(cardMatchesReview('wrong-mark', card), false);
});

test('review-integrity avoids JSON.stringify on normal cards and meets CPU budget on 1,200 cards', (t) => {
  const cjkQuote = '分布式一致性协议在网络分区时必须在强一致性与可用性之间权衡。';
  const cards = Array.from({ length: 1200 }, (_, i) => ({
    id: `c-${i}`,
    kind: i % 5 === 0 ? 'task' : 'flashcard',
    topic: `系统设计 / 分布式存储 ${i % 20}`,
    objective: `理解并对比分布式一致性协议在网络分区下的权衡机制 #${i}`,
    prompt: `在出现网络分区时，系统为何无法同时保证线性一致性与高可用性？请结合第 ${i} 节说明。`,
    answer: '根据 CAP 定理，当发生网络分区时，节点之间无法同步最新状态，必须在拒绝写入/读取或返回可能过期的数据之间做出选择。',
    hint: '回顾 CAP 与 PACELC 的核心约束条件。',
    explanation: '原文指出"分布式一致性协议在网络分区时必须在强一致性与可用性之间权衡"。\n因此系统需要根据业务场景选择 CP 或 AP。',
    misconception: '误以为通过增加副本数量即可同时满足一致性、可用性与分区容错性。',
    citations: [{ sourceId: `s-${i % 60}`, quote: cjkQuote, at: { start: 10, end: 40 } }],
    options: [{ id: 'a', text: '选项 A', correct: true }, { id: 'b', text: '选项 B', correct: false }],
    ...(i % 5 === 0 ? { rubricCriteria: [{ id: 'r1', description: '说明分区影响', points: 2 }], marks: 5 } : {}),
    answerCard: {
      signals: [{ quote: '网络分区', at: { start: 20, end: 24 }, note: '关键条件' }],
      facts: [{ quote: '强一致性', at: { start: 30, end: 34 }, note: '核心概念' }],
      concepts: [{ name: 'CAP', at: { start: 0, end: 3 } }],
    },
  }));

  // Deterministic work invariant: streaming canonical writer performs 0 JSON.stringify calls on normal cards.
  const origStringify = JSON.stringify;
  let stringifyCalls = 0;
  JSON.stringify = (...args) => {
    stringifyCalls += 1;
    return origStringify(...args);
  };
  const marks = {};
  try {
    for (let i = 0; i < 200; i++) {
      marks[cards[i].id] = reviewedCardFingerprint(cards[i]);
    }
  } finally {
    JSON.stringify = origStringify;
  }
  assert.equal(stringifyCalls, 0, `expected 0 JSON.stringify calls for 200 normal cards, got ${stringifyCalls}`);

  for (let i = 200; i < cards.length; i++) marks[cards[i].id] = reviewedCardFingerprint(cards[i]);
  // Unfrozen draft forces full recomputation on each call
  const draft = { id: 'd-bench', cards, editorial: { reviewedCards: marks } };
  const stats = assertCpuBudget(() => {
    const status = reviewedCardStatus(draft);
    assert.deepEqual(status, { unchanged: 1200, changed: 0, total: 1200 });
  }, {
    maxMedianMs: 140,
    warmup: 1,
    samples: 5,
    batch: 1,
    label: 'reviewedCardStatus over 1,200 unfrozen cards',
  });
  t.diagnostic(`reviewedCardStatus (1,200 cards): median ${stats.median.toFixed(2)} ms CPU`);
});
