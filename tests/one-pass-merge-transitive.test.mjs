import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAcrossPortions, mergeSameFacts, DUPLICATE_REASON, SAME_FACT_REASON } from '../lib/one-pass/merge.js';
import { portionDeck } from '../lib/one-pass/deck.js';
import { buildPartPlans } from '../lib/plan-record.js';

const card = (id, objective, quote, sectionIndex = 0) => ({
  id,
  targetId: `t-${id}`,
  kind: 'quiz',
  topic: 'T',
  objective,
  prompt: `Question ${id}?`,
  answer: 'a',
  hint: 'h',
  explanation: 'e',
  misconception: 'm',
  options: [
    { id: 'option-1', text: 'a', correct: true, explanation: 'x' },
    { id: 'option-2', text: 'b', correct: false, explanation: 'y' },
    { id: 'option-3', text: 'c', correct: false, explanation: 'z' },
  ],
  citations: [{ sourceId: 'doc', quote, at: { start: sectionIndex * 100 + 10, end: sectionIndex * 100 + 20 } }],
});

const section = n => ({ key: `doc#s${n}`, sectionId: `doc#s${n}`, sourceId: 'doc', start: n * 100, end: n * 100 + 100, quota: 1 });
const deckOf = (cards, omitted = []) => portionDeck({ cards, targets: [], omitted, checks: cards.map(item => ({ cardId: item.id, explanation: 'ok' })) });
const replying = groups => async () => JSON.stringify({ groups });

const survivingIds = outcomes => new Set(outcomes.flatMap(outcome => (outcome?.deck?.cards || []).map(item => item.id)));
const allOmitted = outcomes => outcomes.flatMap(outcome => outcome?.deck?.editorial?.omitted || []);

function buildSequentialRound(count) {
  const indexes = Array.from({ length: count }, (_, n) => n);
  const planned = [{ onePass: true, count, assignments: indexes.map(section) }];
  const outcomes = [{ deck: deckOf(indexes.map(n => card(`c${n}`, `Objective ${n}`, `quote ${n}`, n))) }];
  return { planned, outcomes };
}

test('mergeSameFacts resolves backward overlapping groups [[1, 2], [0, 1]] so every omitted card points to surviving c0', async () => {
  const { planned, outcomes } = buildSequentialRound(20);
  const [c0, c1, c2] = outcomes[0].deck.cards;

  const merged = await mergeSameFacts(planned, outcomes, replying([[1, 2], [0, 1]]));
  const survivors = survivingIds(merged);

  assert.ok(survivors.has(c0.id), 'c0 survives');
  assert.ok(!survivors.has(c1.id), 'c1 is omitted');
  assert.ok(!survivors.has(c2.id), 'c2 is omitted');
  assert.equal(merged[0].deck.cards.length, 18);

  const byObjective = new Map(merged[0].deck.editorial.omitted.map(item => [item.objective, item]));
  assert.equal(byObjective.get(c1.objective)?.coveredBy, c0.id, 'c1 points to surviving c0');
  assert.equal(byObjective.get(c2.objective)?.coveredBy, c0.id, 'c2 resolves transitively to surviving c0 instead of omitted c1');
  for (const item of merged[0].deck.editorial.omitted) {
    assert.ok(survivors.has(item.coveredBy), `omitted ${item.objective} coveredBy must exist in surviving cards`);
  }
  assert.equal(outcomes[0].deck.cards.length, 20, 'input outcomes are not mutated in place');
});

test('mergeSameFacts resolves multi-hop chain [[2, 3], [1, 2], [0, 1]] to surviving root c0', async () => {
  const { planned, outcomes } = buildSequentialRound(30);
  const [c0, c1, c2, c3] = outcomes[0].deck.cards;

  const merged = await mergeSameFacts(planned, outcomes, replying([[2, 3], [1, 2], [0, 1]]));
  const survivors = survivingIds(merged);

  assert.ok(survivors.has(c0.id));
  assert.ok(!survivors.has(c1.id) && !survivors.has(c2.id) && !survivors.has(c3.id));
  assert.equal(merged[0].deck.cards.length, 27);
  assert.equal(merged[0].deck.editorial.dropped, 3);
  assert.equal(Object.keys(merged[0].deck.editorial.reviewedCards).length, 27);
  assert.equal(merged[0].deck.editorial.audit.checks.length, 27);

  const byObjective = new Map(merged[0].deck.editorial.omitted.map(item => [item.objective, item]));
  assert.equal(byObjective.get(c1.objective)?.coveredBy, c0.id);
  assert.equal(byObjective.get(c2.objective)?.coveredBy, c0.id);
  assert.equal(byObjective.get(c3.objective)?.coveredBy, c0.id);
  assert.deepEqual(merged[0].deck.editorial.omittedIssues, [SAME_FACT_REASON]);
});

test('cross-stage mergeAcrossPortions -> mergeSameFacts immutably repoints prior coveredBy even in a portion losing zero new cards', async () => {
  const portion0Cards = Array.from({ length: 9 }, (_, n) => card(`p0-${n}`, `Objective ${n}`, `quote ${n}`, n));
  const cDup = card('p2-dup', 'Objective 1', 'distinct quote in portion 2', 9);
  const cKeep = card('p2-keep', 'Unique portion 2 objective', 'unique quote 2', 10);
  const stagedCard = card('s0', 'Staged objective', 'staged quote', 0);

  const planned = [
    { onePass: true, count: 9, assignments: Array.from({ length: 9 }, (_, n) => section(n)), sources: [{ id: 'doc', text: '' }] },
    { count: 1, sources: [{ id: 'doc', text: '' }] },
    { onePass: true, count: 2, assignments: [section(9), section(10)], sources: [{ id: 'doc', text: '' }] },
  ];
  const outcomes = [
    { deck: deckOf(portion0Cards) },
    { deck: deckOf([stagedCard]) },
    { deck: deckOf([cDup, cKeep]) },
  ];
  const [c0, c1] = outcomes[0].deck.cards;
  const keepId = outcomes[2].deck.cards[1].id;

  // Stage 1: exact lib/batch.js pipeline order
  const afterPortions = mergeAcrossPortions(planned, outcomes);
  assert.equal(afterPortions[2].deck.cards.length, 1);
  assert.equal(afterPortions[2].deck.editorial.omitted.length, 1);
  assert.equal(afterPortions[2].deck.editorial.omitted[0].coveredBy, c1.id);
  const priorOmissionSnapshot = structuredClone(afterPortions[2].deck.editorial.omitted[0]);

  // Stage 2: mergeSameFacts omits c1 -> c0 in Portion 0; Portion 2 loses 0 new cards
  const afterSameFact = await mergeSameFacts(planned, afterPortions, replying([[0, 1]]));
  const survivors = survivingIds(afterSameFact);

  assert.ok(survivors.has(c0.id), 'c0 survives');
  assert.ok(!survivors.has(c1.id), 'c1 is omitted by mergeSameFacts');
  assert.equal(afterSameFact[1], afterPortions[1], 'staged part preserves object identity');

  // Portion 2 repointed immutably without mutating afterPortions or polluting editorial fields
  const p2 = afterSameFact[2].deck;
  assert.equal(p2.editorial.omitted.length, 1);
  assert.equal(p2.editorial.omitted[0].coveredBy, c0.id, 'Portion 2 prior omission repointed to surviving c0');
  assert.equal(afterPortions[2].deck.editorial.omitted[0].coveredBy, c1.id, 'afterPortions is NOT mutated in place');
  assert.deepEqual(afterPortions[2].deck.editorial.omitted[0], priorOmissionSnapshot);
  assert.deepEqual(p2.cards.map(item => item.id), [keepId], 'Portion 2 cards stay intact');
  assert.equal(p2.editorial.dropped, 1, 'Portion 2 dropped count stays accurate');
  assert.deepEqual(p2.editorial.omittedIssues, [DUPLICATE_REASON], 'Portion 2 omittedIssues does not gain SAME_FACT_REASON when losing 0 new cards');
  assert.deepEqual(Object.keys(p2.editorial.reviewedCards), [keepId], 'Portion 2 reviewedCards stays accurate');
  assert.deepEqual(p2.editorial.audit.checks.map(item => item.cardId), [keepId], 'Portion 2 audit checks stay accurate');

  // Downstream plan-record consumes the repointed coveredBy cleanly
  const plans = new Map([
    [0, { targets: outcomes[0].deck.cards.map(item => ({ targetId: item.targetId, objective: item.objective, citations: item.citations })) }],
    [2, { targets: outcomes[2].deck.cards.map(item => ({ targetId: item.targetId, objective: item.objective, citations: item.citations })) }],
  ]);
  const partPlans = buildPartPlans({ planned, outcomes: afterSameFact, plans });
  const coveredTargets = partPlans.flatMap(part => part.targets).filter(target => target.coveredBy);
  assert.equal(coveredTargets.length, 2);
  for (const target of coveredTargets) {
    assert.equal(target.status, 'kept');
    assert.equal(target.coveredBy, c0.id);
    assert.ok(survivors.has(target.coveredBy));
  }
});

test('cross-stage mergeAcrossPortions -> mergeSameFacts with overlapping [[1, 2], [0, 1]] repoints prior coveredBy across multiple hops', async () => {
  const portion0Cards = Array.from({ length: 19 }, (_, n) => card(`p0-${n}`, `Objective ${n}`, `quote ${n}`, n));
  const cDup = card('p1-dup', 'Objective 2', 'distinct quote matching c2', 19);
  const cKeep = card('p1-keep', 'Unique portion 1 objective', 'unique quote 1', 20);

  const planned = [
    { onePass: true, count: 19, assignments: Array.from({ length: 19 }, (_, n) => section(n)) },
    { onePass: true, count: 2, assignments: [section(19), section(20)] },
  ];
  const outcomes = [{ deck: deckOf(portion0Cards) }, { deck: deckOf([cDup, cKeep]) }];
  const [c0, c1, c2] = outcomes[0].deck.cards;

  const afterPortions = mergeAcrossPortions(planned, outcomes);
  assert.equal(afterPortions[1].deck.editorial.omitted[0].coveredBy, c2.id);

  const afterSameFact = await mergeSameFacts(planned, afterPortions, replying([[1, 2], [0, 1]]));
  const survivors = survivingIds(afterSameFact);

  assert.ok(survivors.has(c0.id));
  assert.ok(!survivors.has(c1.id) && !survivors.has(c2.id));
  assert.equal(afterSameFact[1].deck.editorial.omitted[0].coveredBy, c0.id);
  for (const item of allOmitted(afterSameFact)) {
    assert.equal(item.coveredBy, c0.id);
    assert.ok(survivors.has(item.coveredBy));
  }
});

test('same-portion repoint + new omission updates prior coveredBy, preserves unrelated omissions, and appends new omission immutably', async () => {
  const portion0Cards = Array.from({ length: 18 }, (_, n) => card(`p0-${n}`, `Objective ${n}`, `quote ${n}`, n));
  const cDup = card('p1-dup', 'Objective 1', 'portion 1 duplicate quote', 18);
  const cAlsoMerged = card('p1-merged', 'Same fact as 17', 'portion 1 adjacent quote', 18);
  const cKeep = card('p1-keep', 'Portion 1 survivor', 'portion 1 survivor quote', 19);

  const qualityOmission = { kind: 'quiz', topic: 'T', objective: 'Dropped in review', prompt: 'Q?', reasons: ['unclear stem'] };
  const deck1 = deckOf([cDup, cAlsoMerged, cKeep], [qualityOmission]);

  const planned = [
    { onePass: true, count: 18, assignments: Array.from({ length: 18 }, (_, n) => section(n)) },
    { onePass: true, count: 3, assignments: [section(18), section(19)] },
  ];
  const outcomes = [{ deck: deckOf(portion0Cards) }, { deck: deck1 }];
  const [c0, c1] = outcomes[0].deck.cards;
  const c17 = outcomes[0].deck.cards[17];
  const keepId = outcomes[1].deck.cards[2].id;
  const alsoMergedId = outcomes[1].deck.cards[1].id;

  const afterPortions = mergeAcrossPortions(planned, outcomes);
  // Surviving indexes in `all`: 0..17 are portion0Cards, 18 is cAlsoMerged (section 18, adjacent to 17), 19 is cKeep (section 19)
  const afterSameFact = await mergeSameFacts(planned, afterPortions, replying([[0, 1], [17, 18]]));
  const survivors = survivingIds(afterSameFact);

  const p1 = afterSameFact[1].deck;
  assert.deepEqual(p1.cards.map(item => item.id), [keepId]);
  assert.ok(!survivors.has(c1.id) && !survivors.has(alsoMergedId));
  assert.equal(p1.editorial.dropped, 3);
  assert.deepEqual(p1.editorial.omittedIssues, ['unclear stem', DUPLICATE_REASON, SAME_FACT_REASON]);
  assert.deepEqual(Object.keys(p1.editorial.reviewedCards), [keepId]);
  assert.deepEqual(p1.editorial.audit.checks.map(item => item.cardId), [keepId]);

  const [keptQuality, repointedDup, newlyMerged] = p1.editorial.omitted;
  assert.equal(keptQuality, qualityOmission, 'unrelated omission without coveredBy keeps exact object identity');
  assert.equal(repointedDup.objective, 'Objective 1');
  assert.equal(repointedDup.coveredBy, c0.id, 'prior duplicate omission repointed to surviving c0');
  assert.deepEqual(repointedDup.reasons, [DUPLICATE_REASON]);
  assert.equal(newlyMerged.objective, 'Same fact as 17');
  assert.equal(newlyMerged.coveredBy, c17.id, 'newly omitted card points to surviving c17');
  assert.deepEqual(newlyMerged.reasons, [SAME_FACT_REASON]);

  // Original afterPortions[1] was not mutated
  assert.equal(afterPortions[1].deck.cards.length, 2);
  assert.equal(afterPortions[1].deck.editorial.omitted.length, 2);
  assert.equal(afterPortions[1].deck.editorial.omitted[1].coveredBy, c1.id);
});

test('untouched outcomes, missing editorial, failed/undefined outcomes, and staged parts preserve exact object identity', async () => {
  const portion0Cards = Array.from({ length: 8 }, (_, n) => card(`p0-${n}`, `Objective ${n}`, `quote ${n}`, n));
  const deck0 = deckOf(portion0Cards);
  const [c0, c1] = deck0.cards;

  const untouchedWithOmitted = {
    deck: deckOf(
      [card('p1-0', 'Portion 1 objective', 'quote p1', 8)],
      [
        { kind: 'quiz', topic: 'T', objective: 'Covered by unaffected c0', prompt: 'Q?', reasons: [DUPLICATE_REASON], coveredBy: c0.id },
        { kind: 'quiz', topic: 'T', objective: 'No coveredBy', prompt: 'Q?', reasons: ['review'] },
      ],
    ),
  };
  const noEditorialOutcome = { deck: { id: 'no-ed', title: '', cards: [card('p2-0', 'No editorial card', 'quote p2', 9)] } };
  const stagedWithCollidingCoveredBy = {
    deck: deckOf(
      [card('s-0', 'Staged card', 'quote s', 0)],
      [{ kind: 'quiz', topic: 'T', objective: 'Staged omission', prompt: 'Q?', reasons: ['staged'], coveredBy: c1.id }],
    ),
  };
  const failedOutcome = { error: 'timeout' };

  const planned = [
    { onePass: true, count: 8, assignments: Array.from({ length: 8 }, (_, n) => section(n)) },
    { onePass: true, count: 1, assignments: [section(8)] },
    { onePass: true, count: 1, assignments: [section(9)] },
    { count: 1 },
    { onePass: true, count: 1, assignments: [] },
    { onePass: true, count: 1, assignments: [] },
  ];
  const outcomes = [{ deck: deck0 }, untouchedWithOmitted, noEditorialOutcome, stagedWithCollidingCoveredBy, failedOutcome, undefined];

  const merged = await mergeSameFacts(planned, outcomes, replying([[0, 1]]));

  assert.notEqual(merged[0], outcomes[0], 'portion losing c1 is replaced');
  assert.equal(merged[1], untouchedWithOmitted, 'one-pass portion with unaffected coveredBy keeps exact object identity');
  assert.equal(merged[2], noEditorialOutcome, 'one-pass portion without editorial keeps exact object identity');
  assert.equal(merged[3], stagedWithCollidingCoveredBy, 'staged part is never modified even if omitted mentions a one-pass id');
  assert.equal(merged[4], failedOutcome, 'failed outcome keeps exact object identity');
  assert.equal(merged[5], undefined, 'undefined outcome stays undefined');
});

test('sameFactShare overflow returns outcomes unchanged and does not alter prior editorial.omitted coveredBy', async () => {
  // 10 surviving one-pass cards after mergeAcrossPortions => floor(10 * 0.1) = 1 max removal
  const portion0Cards = Array.from({ length: 9 }, (_, n) => card(`p0-${n}`, `Objective ${n}`, `quote ${n}`, n));
  const cDup = card('p1-dup', 'Objective 1', 'duplicate quote', 9);
  const cKeep = card('p1-keep', 'Portion 1 unique', 'unique quote', 9);

  const planned = [
    { onePass: true, count: 9, assignments: Array.from({ length: 9 }, (_, n) => section(n)) },
    { onePass: true, count: 2, assignments: [section(9)] },
  ];
  const outcomes = [{ deck: deckOf(portion0Cards) }, { deck: deckOf([cDup, cKeep]) }];
  const c1 = outcomes[0].deck.cards[1];

  const afterPortions = mergeAcrossPortions(planned, outcomes);
  assert.equal(afterPortions[1].deck.editorial.omitted[0].coveredBy, c1.id);

  // [[1, 2], [0, 1]] would remove 2 of 10 cards (> 10% share), so reply must be ignored whole
  const afterOverflow = await mergeSameFacts(planned, afterPortions, replying([[1, 2], [0, 1]]));
  assert.equal(afterOverflow, afterPortions, 'overflow returns exact outcomes reference');
  assert.equal(afterOverflow[0].deck.cards.length, 9);
  assert.equal(afterOverflow[1].deck.editorial.omitted[0].coveredBy, c1.id, 'prior coveredBy is untouched on overflow');
});

test('forward [[0, 1], [1, 2]] and backward [[1, 2], [0, 1]] overlaps both satisfy surviving-coveredBy invariant while preserving bounds', async () => {
  const forward = buildSequentialRound(20);
  const [f0, f1, f2] = forward.outcomes[0].deck.cards;
  const forwardMerged = await mergeSameFacts(forward.planned, forward.outcomes, replying([[0, 1], [1, 2]]));
  const forwardSurvivors = survivingIds(forwardMerged);
  assert.ok(forwardSurvivors.has(f0.id) && !forwardSurvivors.has(f1.id) && forwardSurvivors.has(f2.id));
  for (const item of allOmitted(forwardMerged)) {
    assert.ok(forwardSurvivors.has(item.coveredBy), 'forward overlap omitted card points to a surviving card');
  }

  const backward = buildSequentialRound(20);
  const [b0, b1, b2] = backward.outcomes[0].deck.cards;
  const backwardMerged = await mergeSameFacts(backward.planned, backward.outcomes, replying([[1, 2], [0, 1]]));
  const backwardSurvivors = survivingIds(backwardMerged);
  assert.ok(backwardSurvivors.has(b0.id) && !backwardSurvivors.has(b1.id) && !backwardSurvivors.has(b2.id));
  for (const item of allOmitted(backwardMerged)) {
    assert.equal(item.coveredBy, b0.id);
    assert.ok(backwardSurvivors.has(item.coveredBy), 'backward overlap omitted cards all point to surviving b0');
  }

  // Adjacency bound: [1, 3] spans two sections apart and must be rejected while [0, 1] proceeds
  const adj = buildSequentialRound(20);
  const [a0, a1, , a3] = adj.outcomes[0].deck.cards;
  const adjMerged = await mergeSameFacts(adj.planned, adj.outcomes, replying([[1, 3], [0, 1]]));
  const adjSurvivors = survivingIds(adjMerged);
  assert.ok(adjSurvivors.has(a0.id) && !adjSurvivors.has(a1.id) && adjSurvivors.has(a3.id), 'non-adjacent group [1, 3] rejected');
  assert.equal(adjMerged[0].deck.editorial.omitted[0].coveredBy, a0.id);

  // sameFactGroup bound: [1, 2, 3, 4] has 4 cards (> 3) and must be rejected while [0, 1] proceeds
  const grouped = buildSequentialRound(20);
  grouped.outcomes[0].deck.cards.slice(0, 5).forEach(item => { item.citations[0].at = { start: 10, end: 20 }; });
  const [g0, g1, g2, g3, g4] = grouped.outcomes[0].deck.cards;
  const groupMerged = await mergeSameFacts(grouped.planned, grouped.outcomes, replying([[1, 2, 3, 4], [0, 1]]));
  const groupSurvivors = survivingIds(groupMerged);
  assert.ok(groupSurvivors.has(g0.id) && !groupSurvivors.has(g1.id));
  assert.ok(groupSurvivors.has(g2.id) && groupSurvivors.has(g3.id) && groupSurvivors.has(g4.id), 'oversized group > sameFactGroup rejected');
  assert.equal(groupMerged[0].deck.editorial.omitted[0].coveredBy, g0.id);

  // Synthetic duplicate card IDs inside a group never self-omit into a dangling self-reference
  const dupIdRound = buildSequentialRound(10);
  const duplicatedId = dupIdRound.outcomes[0].deck.cards[0].id;
  dupIdRound.outcomes[0].deck.cards[1].id = duplicatedId;
  const dupMerged = await mergeSameFacts(dupIdRound.planned, dupIdRound.outcomes, replying([[0, 1]]));
  assert.equal(dupMerged, dupIdRound.outcomes, 'duplicate card IDs sharing a group do not self-omit');
});

test('mergeAcrossPortions is idempotent and isolates staged parts', () => {
  const p0 = deckOf([card('a', 'Shared objective', 'shared quote', 0)]);
  const staged = { deck: deckOf([card('s', 'Shared objective', 'shared quote', 0)]) };
  const p2 = deckOf([card('b', 'shared objective!', 'different quote', 1), card('c', 'Other objective', 'other quote', 2)]);
  const planned = [{ onePass: true, count: 1 }, { count: 1 }, { onePass: true, count: 2 }];
  const outcomes = [{ deck: p0 }, staged, { deck: p2 }];

  const once = mergeAcrossPortions(planned, outcomes);
  assert.equal(once[0], outcomes[0]);
  assert.equal(once[1], staged, 'staged part is untouched even with matching objective and quote');
  assert.equal(once[2].deck.cards.length, 1);
  assert.equal(once[2].deck.editorial.omitted[0].coveredBy, p0.cards[0].id);

  const twice = mergeAcrossPortions(planned, once);
  assert.equal(twice, once, 'second mergeAcrossPortions call returns exact same outcomes');
  assert.equal(twice[2].deck.editorial.omitted.length, 1);
  assert.equal(twice[2].deck.editorial.omitted[0].coveredBy, p0.cards[0].id);
});
