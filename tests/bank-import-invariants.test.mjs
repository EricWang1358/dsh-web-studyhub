// Behavioral regression guards for lib/bank-import.js: publicationTarget, mergeContinuedDraft, importJsonDeck, and cleanFolder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { publicationTarget, mergeContinuedDraft, importJsonDeck, cleanFolder } from '../lib/bank-import.js';
import { CASE_FORMAT } from '../lib/case-study.js';
import { CASE_DECK_FIXED } from '../lib/deck-organization.js';

const ordinaryDeck = (id, extra = {}) => ({
  id,
  title: `Deck ${id}`,
  folder: '',
  course: 'CS',
  cards: [],
  ...extra,
});

const caseDeck = (id, extra = {}) => ({
  id,
  title: `Case ${id}`,
  folder: '',
  course: 'CS',
  format: CASE_FORMAT,
  case: { sourceId: `src-${id}`, title: `Scenario ${id}` },
  cards: [],
  ...extra,
});

const flashCard = (id, sourceIds = ['s1'], extra = {}) => ({
  id,
  kind: 'flashcard',
  topic: 'Networks',
  objective: `Objective ${id}`,
  prompt: `Prompt ${id}?`,
  answer: `Answer ${id}`,
  explanation: `Explanation ${id}`,
  citations: sourceIds.map((sourceId) => ({ sourceId, quote: `quote-${sourceId}` })),
  ...extra,
});

const baseDraft = ({ editorial = {}, ...rest } = {}) => ({
  id: 'draft-1',
  title: 'Networks Draft',
  cards: [flashCard('c1', ['s1'])],
  ...rest,
  editorial: {
    requested: 4,
    parts: 2,
    completedParts: 2,
    failures: [],
    previousFailures: [],
    audits: [],
    reviewedCards: {},
    ...editorial,
    generation: {
      sourceIds: ['s1'],
      course: 'CS',
      referenceSourceIds: ['ref-1'],
      performance: { batchSize: 5 },
      ...editorial.generation,
    },
  },
});

const freshDraft = ({ editorial = {}, ...rest } = {}) => ({
  cards: [flashCard('c2', ['s2'])],
  ...rest,
  editorial: {
    parts: 1,
    completedParts: 1,
    failures: [],
    audits: [],
    reviewedCards: {},
    ...editorial,
    generation: {
      course: 'CS',
      ...editorial.generation,
    },
  },
});

/* ---------------- Group A: publicationTarget ---------------- */

test('publicationTarget rejects conflicting targets across explicit args and retained draft target, extracts deck object IDs, and guards blank IDs', () => {
  const deckA = ordinaryDeck('deck-a');
  const deckB = ordinaryDeck('deck-b');
  const state = { decks: [deckA, deckB] };

  assert.equal(publicationTarget(state, {}, {}), null);
  assert.equal(publicationTarget(state, {}, { deck: { id: '  deck-a  ' } }), deckA);
  assert.equal(publicationTarget(state, {}, { deck: 'deck-a' }), deckA);
  assert.equal(
    publicationTarget(state, { mergeTargetId: 'deck-a' }, { mergeTargetId: 'deck-a', deckId: 'deck-a', deck: { id: ' deck-a ' } }),
    deckA,
  );

  assert.throws(() => publicationTarget(state, {}, { mergeTargetId: 'deck-a', deckId: 'deck-b' }), /发布目标题组冲突/);
  assert.throws(() => publicationTarget(state, {}, { mergeTargetId: 'deck-a', deck: { id: 'deck-b' } }), /发布目标题组冲突/);
  assert.throws(() => publicationTarget(state, { mergeTargetId: 'deck-a' }, { deckId: 'deck-b' }), /发布目标题组冲突/);
  assert.throws(() => publicationTarget(state, { editingDeckId: 'deck-a' }, { mergeTargetId: 'deck-b' }), /发布目标题组冲突/);
  assert.throws(() => publicationTarget(state, { editorial: { repairOfDeckId: 'deck-a' } }, { deck: { id: 'deck-b' } }), /发布目标题组冲突/);

  for (const badArgs of [
    { deck: { id: '   ' } },
    { deck: { id: 123 } },
    { deck: null },
    { mergeTargetId: '   ' },
    { deckId: '' },
  ]) {
    assert.throws(() => publicationTarget(state, {}, badArgs), /发布目标题组必须是有效 ID/);
  }
});

test('publicationTarget ignores a retained case deck mergeTargetId on normal drafts but allows editing/repairing its own case deck', () => {
  const cDeck = caseDeck('case-1');
  const normal = ordinaryDeck('deck-1');
  const state = { decks: [cDeck, normal] };

  assert.equal(publicationTarget(state, { mergeTargetId: cDeck.id }, {}), null);
  assert.equal(publicationTarget(state, { mergeTargetId: cDeck.id }, { mergeTargetId: normal.id }), normal);

  assert.equal(publicationTarget(state, { editingDeckId: cDeck.id }, {}), cDeck);
  assert.equal(publicationTarget(state, { editorial: { repairOfDeckId: cDeck.id } }, {}), cDeck);
});

test('publicationTarget rejects missing, archived, systemKind, and foreign unmixable case decks', () => {
  const archived = ordinaryDeck('arch-1', { archived: true });
  const wrongbook = ordinaryDeck('sys-1', { systemKind: 'wrongbook' });
  const cDeck = caseDeck('case-1');
  const state = { decks: [archived, wrongbook, cDeck] };

  assert.throws(() => publicationTarget(state, {}, { mergeTargetId: 'missing-id' }), /发布目标题组不存在/);
  assert.throws(() => publicationTarget(state, {}, { mergeTargetId: archived.id }), /发布目标必须是未归档的普通题组/);
  assert.throws(() => publicationTarget(state, {}, { mergeTargetId: wrongbook.id }), /发布目标必须是未归档的普通题组/);
  assert.throws(() => publicationTarget(state, {}, { mergeTargetId: cDeck.id }), new RegExp(CASE_DECK_FIXED));
});

/* ---------------- Group B: mergeContinuedDraft ---------------- */

test('mergeContinuedDraft strips base moduleOverrides when fresh omits them and replaces them when fresh provides new overrides', () => {
  const sources = [{ id: 's1', title: 'S1' }, { id: 's2', title: 'S2' }];
  const withBaseOverrides = baseDraft({
    editorial: {
      generation: {
        sourceIds: ['s1'],
        course: 'CS',
        moduleOverrides: [{ id: 'old-rule', text: 'Avoid jargon' }],
      },
    },
  });

  const stripped = mergeContinuedDraft(withBaseOverrides, freshDraft(), sources, { addSourceIds: ['s2'] });
  assert.equal('moduleOverrides' in stripped.editorial.generation, false);
  assert.equal(stripped.editorial.generation.moduleOverrides, undefined);

  const replacement = [{ id: 'new-rule', text: 'Require step-by-step proofs' }];
  const replaced = mergeContinuedDraft(
    withBaseOverrides,
    freshDraft({ editorial: { generation: { course: 'CS', moduleOverrides: replacement } } }),
    sources,
    { addSourceIds: ['s2'] },
  );
  assert.deepEqual(replaced.editorial.generation.moduleOverrides, replacement);
});

test('mergeContinuedDraft falls back oldPlanned to base.editorial.audits when base.editorial.coverage.sources is absent', () => {
  const sources = [
    { id: 's1', title: 'Transport' },
    { id: 's2', title: 'Routing' },
    { id: 's3', title: 'Link Layer' },
  ];
  const base = baseDraft({
    cards: [flashCard('c1', ['s1'])],
    editorial: {
      generation: { sourceIds: ['s1', 's2'], course: 'CS' },
      coverage: undefined,
      audits: [
        {
          part: 1,
          targets: [
            // Duplicate citation to s1 inside one target counts once for that target.
            { citations: [{ sourceId: 's1' }, { sourceId: 's1' }, { sourceId: 's2' }] },
            { citations: [{ sourceId: 's1' }] },
          ],
        },
        {
          part: 2,
          targets: [{ citations: [{ sourceId: 's2' }] }],
        },
      ],
    },
  });
  const fresh = freshDraft({
    cards: [flashCard('c2', ['s2'])],
    editorial: {
      coverage: {
        sources: [
          { id: 's2', title: 'Routing', planned: 3 },
          { id: 's3', title: 'Link Layer', planned: 2 },
        ],
      },
    },
  });

  const merged = mergeContinuedDraft(base, fresh, sources, { addSourceIds: ['s3'] });
  assert.equal(merged.editorial.coverage.selected, 3);
  assert.equal(merged.editorial.coverage.cited, 2);
  assert.deepEqual(merged.editorial.coverage.sources, [
    { id: 's1', title: 'Transport', planned: 2, accepted: 1 },
    { id: 's2', title: 'Routing', planned: 5, accepted: 1 },
    { id: 's3', title: 'Link Layer', planned: 2, accepted: 0 },
  ]);
  assert.deepEqual(merged.editorial.coverage.uncited, [{ id: 's3', title: 'Link Layer' }]);

  const withCoverage = mergeContinuedDraft(
    { ...base, editorial: { ...base.editorial, coverage: { sources: [{ id: 's1', planned: 10 }, { id: 's2', planned: 1 }] } } },
    fresh,
    sources,
    { addSourceIds: ['s3'] },
  );
  assert.deepEqual(withCoverage.editorial.coverage.sources.map((row) => [row.id, row.planned]), [
    ['s1', 10],
    ['s2', 4],
    ['s3', 2],
  ]);
});

test('mergeContinuedDraft carries over base reviewedCards only when reviewedRequirementsDigest matches', () => {
  const sources = [{ id: 's1', title: 'S1' }, { id: 's2', title: 'S2' }];
  const base = baseDraft({
    cards: [flashCard('c1', ['s1'])],
    editorial: {
      reviewedRequirementsDigest: 'digest-v1',
      reviewedCards: { c1: { status: 'passed', note: 'from-base' } },
    },
  });

  const sameDigest = mergeContinuedDraft(
    base,
    freshDraft({
      cards: [flashCard('c2', ['s2'])],
      editorial: {
        reviewedRequirementsDigest: 'digest-v1',
        reviewedCards: { c2: { status: 'passed', note: 'from-fresh' } },
      },
    }),
    sources,
    { addSourceIds: ['s2'] },
  );
  assert.deepEqual(sameDigest.editorial.reviewedCards, {
    c1: { status: 'passed', note: 'from-base' },
    c2: { status: 'passed', note: 'from-fresh' },
  });

  const changedDigest = mergeContinuedDraft(
    base,
    freshDraft({
      cards: [flashCard('c2', ['s2'])],
      editorial: {
        reviewedRequirementsDigest: 'digest-v2',
        reviewedCards: { c2: { status: 'passed', note: 'from-fresh' } },
      },
    }),
    sources,
    { addSourceIds: ['s2'] },
  );
  assert.equal('c1' in changedDigest.editorial.reviewedCards, false);
  assert.deepEqual(changedDigest.editorial.reviewedCards, {
    c2: { status: 'passed', note: 'from-fresh' },
  });
});

test('mergeContinuedDraft prunes suggestions for missing cards, caps suggestions at last 40, and offsets/caps omitted parts at last 40', () => {
  const sources = [{ id: 's1', title: 'S1' }, { id: 's2', title: 'S2' }];
  const baseSuggestions = [
    { cardId: 'removed-card', text: 'stale suggestion' },
    ...Array.from({ length: 24 }, (_, i) => ({ cardId: 'c1', text: `base-s-${i}` })),
    { text: 'general-base-note' },
  ];
  const freshSuggestions = [
    { cardId: 'ghost-card', text: 'fresh stale suggestion' },
    ...Array.from({ length: 20 }, (_, i) => ({ cardId: 'c2', text: `fresh-s-${i}` })),
  ];
  const baseOmitted = Array.from({ length: 25 }, (_, i) => ({ part: 1, reason: `base-o-${i}` }));
  const freshOmitted = Array.from({ length: 25 }, (_, i) => ({ part: (i % 2) + 1, reason: `fresh-o-${i}` }));

  const merged = mergeContinuedDraft(
    baseDraft({
      editorial: {
        completedParts: 3,
        suggestions: baseSuggestions,
        omitted: baseOmitted,
      },
    }),
    freshDraft({
      editorial: {
        parts: 2,
        completedParts: 2,
        suggestions: freshSuggestions,
        omitted: freshOmitted,
      },
    }),
    sources,
    { addSourceIds: ['s2'] },
  );

  assert.equal(merged.editorial.suggestions.length, 40);
  assert.equal(merged.editorial.suggestions.some((s) => s.cardId === 'removed-card' || s.cardId === 'ghost-card'), false);
  assert.deepEqual(merged.editorial.suggestions[0], { cardId: 'c1', text: 'base-s-5' });
  assert.deepEqual(merged.editorial.suggestions[19], { text: 'general-base-note' });
  assert.deepEqual(merged.editorial.suggestions[20], { cardId: 'c2', text: 'fresh-s-0' });
  assert.deepEqual(merged.editorial.suggestions.at(-1), { cardId: 'c2', text: 'fresh-s-19' });

  assert.equal(merged.editorial.omitted.length, 40);
  assert.deepEqual(merged.editorial.omitted[0], { part: 1, reason: 'base-o-10' });
  assert.deepEqual(merged.editorial.omitted[14], { part: 1, reason: 'base-o-24' });
  assert.deepEqual(merged.editorial.omitted[15], { part: 4, reason: 'fresh-o-0' });
  assert.deepEqual(merged.editorial.omitted[16], { part: 5, reason: 'fresh-o-1' });
  assert.deepEqual(merged.editorial.omitted.at(-1), { part: 4, reason: 'fresh-o-24' });
});

/* ---------------- Group C: importJsonDeck & cleanFolder ---------------- */

const jsonImportFile = (title, cards) => ({
  name: `${title}.json`,
  text: JSON.stringify({ title, cards }),
});

const rawImportCard = (prompt, objective) => ({
  kind: 'flashcard',
  topic: 'Networks',
  objective,
  prompt,
  answer: 'SYN, SYN-ACK, ACK',
  explanation: 'Three-way handshake establishes reliable delivery.',
});

test('importJsonDeck rejects a.into targeting an archived, systemKind, or case deck without mutating state', () => {
  const archived = ordinaryDeck('arch-1', { archived: true });
  const system = ordinaryDeck('sys-1', { systemKind: 'wrongbook' });
  const cDeck = caseDeck('case-1');
  const state = { decks: [archived, system, cDeck], sources: [], drafts: [], documents: [] };
  const snapshot = structuredClone(state);
  const file = jsonImportFile('Networks', [rawImportCard('What is TCP handshake?', 'TCP handshake')]);
  const ports = { mutate() { throw new Error('mutate must not run on rejected target'); } };

  assert.throws(() => importJsonDeck(state, file, { into: archived.id }, 'CS', ports), /只能并入普通题组/);
  assert.throws(() => importJsonDeck(state, file, { into: system.id }, 'CS', ports), /只能并入普通题组/);
  assert.throws(() => importJsonDeck(state, file, { into: cDeck.id }, 'CS', ports), new RegExp(CASE_DECK_FIXED));
  assert.deepEqual(state, snapshot);
});

test('importJsonDeck returns early with added 0 and leaves sources and drafts untouched when all cards are duplicates', () => {
  const existingCard = flashCard('e1', [], { prompt: 'What is TCP handshake?', objective: 'TCP handshake' });
  const target = ordinaryDeck('deck-1', { title: 'Networks', course: 'CS', cards: [existingCard] });
  const file = jsonImportFile('Networks', [
    rawImportCard('What is TCP handshake?', 'TCP handshake'),
    rawImportCard('  what is tcp handshake? ', 'TCP handshake duplicate'),
  ]);
  const ports = { mutate() { throw new Error('mutate must not run when nothing is fresh'); } };

  const liveState = { decks: [target], sources: [], drafts: [], documents: [] };
  const liveSnapshot = structuredClone(liveState);
  const liveResult = importJsonDeck(liveState, file, { into: target.id }, 'CS', ports);
  assert.deepEqual(liveResult, {
    file: 'Networks.json',
    title: 'Networks',
    deckId: target.id,
    folder: '',
    created: false,
    added: 0,
    skipped: 2,
    total: 1,
  });
  assert.deepEqual(liveState, liveSnapshot);

  const draftState = {
    decks: [],
    sources: [],
    drafts: [{ id: 'waiting-1', title: 'Networks', folder: '', course: 'CS', cards: [existingCard] }],
    documents: [],
  };
  const draftSnapshot = structuredClone(draftState);
  const draftResult = importJsonDeck(draftState, file, { draft: true }, 'CS', ports);
  assert.deepEqual(draftResult, {
    file: 'Networks.json',
    title: 'Networks',
    deckId: null,
    folder: '',
    created: false,
    added: 0,
    skipped: 2,
    total: 0,
  });
  assert.deepEqual(draftState, draftSnapshot);
});

test('cleanFolder normalizes slashes and whitespace, handles non-strings, and enforces the 200-char cap', () => {
  assert.equal(cleanFolder('  CS /  Networks //  TCP  /  '), 'CS / Networks / TCP');
  assert.equal(cleanFolder(' / / '), '');
  assert.equal(cleanFolder(''), '');
  assert.equal(cleanFolder(null), '');
  assert.equal(cleanFolder(undefined), '');
  assert.equal(cleanFolder(42), '');

  const long = Array.from({ length: 30 }, (_, i) => `Segment${String(i).padStart(2, '0')}`).join('/');
  const cleaned = cleanFolder(long);
  assert.equal(cleaned.length, 200);
  assert.equal(cleaned, long.split('/').join(' / ').slice(0, 200));
});
