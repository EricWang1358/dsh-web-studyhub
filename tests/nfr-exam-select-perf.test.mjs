import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
import { oneAnswer } from '../lib/card-kinds.js';
import { shuffled } from '../lib/domain.js';
import { balancedExamQuestions, submittedExam } from '../lib/study-state.js';

/** Reference copy of the pre-optimization balancedExamQuestions logic for exact equivalence checks. */
function referenceBalancedExamQuestions(pool, count, pastRuns = [], balanceKinds = false, isFocus = null) {
  const focusItem = (item) => (typeof isFocus === 'function' ? !!isFocus(item) : !!item?.card?.focus);
  const lastSeen = new Map();
  for (const run of pastRuns.filter(submittedExam)) {
    const at = Date.parse(run.submittedAt || run.closedAt);
    if (!Number.isFinite(at)) continue;
    for (const entry of run.entries) {
      const key = JSON.stringify([entry.deckId ?? run.deckId, entry.card.id]);
      lastSeen.set(key, Math.max(lastSeen.get(key) ?? -Infinity, at));
    }
  }
  const seenAt = ({ deckId, card }) => lastSeen.get(JSON.stringify([deckId, card.id])) ?? -Infinity;
  const compare = (a, b) => (seenAt(a) < seenAt(b) ? -1 : seenAt(a) > seenAt(b) ? 1 : 0);
  if (balanceKinds) {
    const availableQuiz = pool.filter((item) => oneAnswer(item.card.kind)).length;
    const availableMulti = pool.length - availableQuiz;
    let quotaQuiz = Math.min(Math.ceil(count / 2), availableQuiz);
    let quotaMulti = Math.min(Math.floor(count / 2), availableMulti);
    let remaining = count - quotaQuiz - quotaMulti;
    const moreQuiz = Math.min(remaining, availableQuiz - quotaQuiz);
    quotaQuiz += moreQuiz;
    remaining -= moreQuiz;
    quotaMulti += remaining;
    const candidates = shuffled(pool), picked = [], topics = new Set();
    let pickedQuiz = 0, pickedMulti = 0;
    while (picked.length < count) {
      const eligible = candidates.filter((item) => (oneAnswer(item.card.kind)
        ? pickedQuiz < quotaQuiz : pickedMulti < quotaMulti));
      eligible.sort((a, b) => {
        const topicA = JSON.stringify([a.deckId, a.card.topic || '未分类']);
        const topicB = JSON.stringify([b.deckId, b.card.topic || '未分类']);
        return Number(topics.has(topicA)) - Number(topics.has(topicB)) || Number(focusItem(b)) - Number(focusItem(a)) || compare(a, b);
      });
      const chosen = eligible[0];
      if (!chosen) break;
      picked.push(chosen);
      topics.add(JSON.stringify([chosen.deckId, chosen.card.topic || '未分类']));
      if (oneAnswer(chosen.card.kind)) pickedQuiz++;
      else pickedMulti++;
      candidates.splice(candidates.indexOf(chosen), 1);
    }
    return shuffled(picked);
  }
  const byTopic = new Map();
  for (const item of shuffled(pool)) {
    const key = JSON.stringify([item.deckId, item.card.topic || '未分类']);
    if (!byTopic.has(key)) byTopic.set(key, []);
    byTopic.get(key).push(item);
  }
  const lanes = shuffled([...byTopic.values()]);
  for (const lane of lanes) lane.sort((a, b) => Number(focusItem(a)) - Number(focusItem(b)) || compare(b, a));
  lanes.sort((a, b) => Number(focusItem(b.at(-1))) - Number(focusItem(a.at(-1))) || compare(a.at(-1), b.at(-1)));
  const picked = [];
  while (picked.length < count && lanes.length) {
    for (let i = 0; i < lanes.length && picked.length < count;) {
      picked.push(lanes[i].pop());
      if (lanes[i].length) i++;
      else lanes.splice(i, 1);
    }
  }
  return picked;
}

function makeRng(seed) {
  let state = seed >>> 0;
  return (min, max) => {
    const lo = max === undefined ? 0 : min;
    const hi = max === undefined ? min : max;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return lo + (state % (hi - lo));
  };
}

function withDeterministicRandomInt(seed, fn) {
  const original = crypto.randomInt;
  crypto.randomInt = makeRng(seed);
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    crypto.randomInt = original;
    syncBuiltinESMExports();
  }
}

function itemRef(item) {
  return `${item.deckId}::${item.card.id}`;
}

test('balancedExamQuestions evaluates isFocus at most once per pool item for both balanceKinds modes', () => {
  const pool = Array.from({ length: 600 }, (_, i) => ({
    deckId: `deck-${i % 6}`,
    card: {
      id: `c-${i}`,
      kind: i % 3 === 0 ? 'multi' : (i % 5 === 0 ? 'truefalse' : 'quiz'),
      topic: `topic-${i % 25}`,
      focus: i % 4 === 0,
    },
  }));
  const pastRuns = Array.from({ length: 20 }, (_, r) => ({
    id: `run-${r}`,
    mode: 'exam',
    deckId: `deck-${r % 6}`,
    submittedAt: new Date(1700000000000 + r * 60000).toISOString(),
    closedAt: new Date(1700000000000 + r * 60000).toISOString(),
    entries: Array.from({ length: 15 }, (__, j) => {
      const idx = (r * 15 + j) % pool.length;
      return { deckId: pool[idx].deckId, card: pool[idx].card, feedback: { correct: j % 2 === 0 } };
    }),
  }));

  for (const balanceKinds of [true, false]) {
    let calls = 0;
    const isFocus = (item) => {
      calls++;
      return !!item.card.focus;
    };
    const picked = balancedExamQuestions(pool, 60, pastRuns, balanceKinds, isFocus);
    assert.equal(picked.length, 60);
    assert.ok(
      calls <= pool.length,
      `balanceKinds=${balanceKinds}: expected isFocus calls <= ${pool.length}, got ${calls}`,
    );
  }
});

test('deckId, card.id, and topic with delimiter characters never collide in lastSeen or topic grouping', () => {
  const pairs = [
    { a: ['a|b', 'c'], b: ['a', 'b|c'] },
    { a: ['a","b', 'c'], b: ['a', 'b","c'] },
    { a: ['a\0b', 'c'], b: ['a', 'b\0c'] },
    { a: ['a:b', 'c'], b: ['a', 'b:c'] },
  ];

  // lastSeen collision check: first of each pair was seen recently; second was never seen.
  for (const balanceKinds of [true, false]) {
    for (const { a, b } of pairs) {
      const seenItem = { deckId: a[0], card: { id: a[1], kind: 'quiz', topic: 'T1', focus: false } };
      const unseenItem = { deckId: b[0], card: { id: b[1], kind: 'quiz', topic: 'T2', focus: false } };
      const pastRuns = [{
        id: 'r1',
        mode: 'exam',
        deckId: a[0],
        submittedAt: '2026-11-01T00:00:00Z',
        closedAt: '2026-11-01T00:00:00Z',
        entries: [{ deckId: a[0], card: seenItem.card, feedback: { correct: true } }],
      }];
      const picked = balancedExamQuestions([seenItem, unseenItem], 1, pastRuns, balanceKinds);
      assert.equal(picked.length, 1);
      assert.deepEqual(
        [picked[0].deckId, picked[0].card.id],
        b,
        `balanceKinds=${balanceKinds}: unseen (${b[0]}, ${b[1]}) must not collide with seen (${a[0]}, ${a[1]})`,
      );
    }
  }

  // Topic key collision check: deckId + topic pairs must remain distinct topics.
  const topicPool = [];
  for (let i = 0; i < pairs.length; i++) {
    const { a, b } = pairs[i];
    topicPool.push(
      { deckId: a[0], card: { id: `ta-${i}-1`, kind: 'quiz', topic: a[1], focus: true } },
      { deckId: a[0], card: { id: `ta-${i}-2`, kind: 'quiz', topic: a[1], focus: false } },
      { deckId: b[0], card: { id: `tb-${i}-1`, kind: 'multi', topic: b[1], focus: false } },
    );
  }

  // With 8 distinct (deckId, topic) keys (4 quiz + 4 multi), picking 8 with balanceKinds=true must cover all 8 distinct topics.
  const pickedBalanced = balancedExamQuestions(topicPool, 8, [], true);
  assert.equal(pickedBalanced.length, 8);
  const coveredBalanced = new Set(pickedBalanced.map((item) => JSON.stringify([item.deckId, item.card.topic])));
  assert.equal(coveredBalanced.size, 8);

  // With balanceKinds=false, picking 8 must pick one from each of the 8 distinct topic lanes before any lane gets a second pick.
  const pickedLanes = balancedExamQuestions(topicPool, 8, [], false);
  assert.equal(pickedLanes.length, 8);
  const coveredLanes = new Set(pickedLanes.map((item) => JSON.stringify([item.deckId, item.card.topic])));
  assert.equal(coveredLanes.size, 8);
});

test('balanceKinds = true enforces quota split, kind fallback, priority hierarchy, and edge cases', () => {
  // Empty pool and count = 0
  assert.deepEqual(balancedExamQuestions([], 5, [], true), []);
  const smallPool = [
    { deckId: 'd1', card: { id: 'q1', kind: 'quiz', topic: 'A' } },
    { deckId: 'd1', card: { id: 'm1', kind: 'multi', topic: 'B' } },
  ];
  assert.deepEqual(balancedExamQuestions(smallPool, 0, [], true), []);
  assert.equal(balancedExamQuestions(smallPool, 10, [], true).length, 2);

  // Odd count quota split: count=5 -> ceil(5/2)=3 oneAnswer (quiz/truefalse), floor(5/2)=2 multi/open
  const splitPool = [
    { deckId: 'd1', card: { id: 'q1', kind: 'quiz', topic: 'T1' } },
    { deckId: 'd1', card: { id: 'q2', kind: 'quiz', topic: 'T2' } },
    { deckId: 'd1', card: { id: 'tf1', kind: 'truefalse', topic: 'T3' } },
    { deckId: 'd1', card: { id: 'q3', kind: 'quiz', topic: 'T4' } },
    { deckId: 'd1', card: { id: 'm1', kind: 'multi', topic: 'T5' } },
    { deckId: 'd1', card: { id: 'm2', kind: 'multi', topic: 'T6' } },
    { deckId: 'd1', card: { id: 'o1', kind: 'open', topic: 'T7' } },
  ];
  const splitPicked = balancedExamQuestions(splitPool, 5, [], true);
  assert.equal(splitPicked.length, 5);
  assert.equal(splitPicked.filter((item) => oneAnswer(item.card.kind)).length, 3);
  assert.equal(splitPicked.filter((item) => !oneAnswer(item.card.kind)).length, 2);

  // Fallback when oneAnswer runs out
  const quizScarce = [
    { deckId: 'd1', card: { id: 'q1', kind: 'quiz', topic: 'T1' } },
    { deckId: 'd1', card: { id: 'm1', kind: 'multi', topic: 'T2' } },
    { deckId: 'd1', card: { id: 'm2', kind: 'multi', topic: 'T3' } },
    { deckId: 'd1', card: { id: 'm3', kind: 'multi', topic: 'T4' } },
    { deckId: 'd1', card: { id: 'm4', kind: 'multi', topic: 'T5' } },
  ];
  const scarcePicked = balancedExamQuestions(quizScarce, 4, [], true);
  assert.equal(scarcePicked.filter((item) => oneAnswer(item.card.kind)).length, 1);
  assert.equal(scarcePicked.filter((item) => !oneAnswer(item.card.kind)).length, 3);

  // Fallback when multi runs out
  const multiScarce = [
    { deckId: 'd1', card: { id: 'q1', kind: 'quiz', topic: 'T1' } },
    { deckId: 'd1', card: { id: 'q2', kind: 'quiz', topic: 'T2' } },
    { deckId: 'd1', card: { id: 'q3', kind: 'quiz', topic: 'T3' } },
    { deckId: 'd1', card: { id: 'q4', kind: 'quiz', topic: 'T4' } },
    { deckId: 'd1', card: { id: 'm1', kind: 'multi', topic: 'T5' } },
  ];
  const multiScarcePicked = balancedExamQuestions(multiScarce, 4, [], true);
  assert.equal(multiScarcePicked.filter((item) => oneAnswer(item.card.kind)).length, 3);
  assert.equal(multiScarcePicked.filter((item) => !oneAnswer(item.card.kind)).length, 1);

  // Priority: unseen topic > focus > oldest seenAt, plus missing topic -> "未分类"
  const priorityPool = [
    // Topic "" ("未分类") has 2 focus quiz items; Topic "B" has 1 non-focus quiz; Topic "C" has 1 multi.
    // Pick 1 (multi or quiz): suppose count=3 -> 2 quiz, 1 multi.
    // Both missing-topic cards share "未分类", so after picking one of them (seen recently vs older),
    // the next quiz pick MUST pick Topic "B" (unseen topic, non-focus) over the remaining focus card in "未分类"!
    { deckId: 'd1', card: { id: 'u-old', kind: 'quiz', topic: '', focus: true } },
    { deckId: 'd1', card: { id: 'u-new', kind: 'quiz', focus: true } },
    { deckId: 'd1', card: { id: 'b-plain', kind: 'quiz', topic: 'B', focus: false } },
    { deckId: 'd1', card: { id: 'c-multi', kind: 'multi', topic: 'C', focus: false } },
  ];
  const priorityRuns = [
    {
      id: 'run-old',
      mode: 'exam',
      deckId: 'd1',
      submittedAt: '2026-10-01T00:00:00Z',
      closedAt: '2026-10-01T00:00:00Z',
      entries: [{ deckId: 'd1', card: priorityPool[0].card, feedback: { correct: true } }],
    },
    {
      id: 'run-new',
      mode: 'exam',
      deckId: 'd1',
      submittedAt: '2026-11-01T00:00:00Z',
      closedAt: '2026-11-01T00:00:00Z',
      entries: [{ deckId: 'd1', card: priorityPool[1].card, feedback: { correct: true } }],
    },
  ];
  const priorityPicked = balancedExamQuestions(priorityPool, 3, priorityRuns, true);
  const ids = new Set(priorityPicked.map((item) => item.card.id));
  assert.deepEqual(ids, new Set(['u-old', 'b-plain', 'c-multi']));
});

test('balanceKinds = false orders lanes by head priority, intra-lane by focus and seenAt, and round-robins', () => {
  const pool = [
    // Lane (d1, A): head is focus + unseen
    { deckId: 'd1', card: { id: 'a-plain', kind: 'quiz', topic: 'A', focus: false } },
    { deckId: 'd1', card: { id: 'a-focus', kind: 'quiz', topic: 'A', focus: true } },
    // Lane (d1, B): head is non-focus + unseen, second is seen
    { deckId: 'd1', card: { id: 'b-seen', kind: 'quiz', topic: 'B', focus: false } },
    { deckId: 'd1', card: { id: 'b-unseen', kind: 'quiz', topic: 'B', focus: false } },
    // Lane (d2, A): separate deck with same topic name "A", seen more recently than B's head
    { deckId: 'd2', card: { id: 'd2a-seen', kind: 'multi', topic: 'A', focus: false } },
  ];
  const pastRuns = [
    {
      id: 'r1',
      mode: 'exam',
      deckId: 'd1',
      submittedAt: '2026-10-10T00:00:00Z',
      closedAt: '2026-10-10T00:00:00Z',
      entries: [
        { deckId: 'd1', card: pool[2].card, feedback: { correct: true } },
        { deckId: 'd2', card: pool[4].card, feedback: { correct: false } },
      ],
    },
  ];
  const picked = balancedExamQuestions(pool, 5, pastRuns, false);
  // Round 1 picks heads in order: (d1,A)=a-focus, (d1,B)=b-unseen, (d2,A)=d2a-seen
  // Round 2 picks next in remaining lanes: (d1,A)=a-plain, (d1,B)=b-seen
  assert.deepEqual(
    picked.map(itemRef),
    ['d1::a-focus', 'd1::b-unseen', 'd2::d2a-seen', 'd1::a-plain', 'd1::b-seen'],
  );
});

test('balancedExamQuestions matches pre-fix reference output across diverse pools, runs, and seeds', () => {
  const pool = [
    { deckId: 'd1', card: { id: 'c1', kind: 'quiz', topic: 'Alpha', focus: true } },
    { deckId: 'd1', card: { id: 'c2', kind: 'quiz', topic: 'Alpha', focus: false } },
    { deckId: 'd1', card: { id: 'c3', kind: 'truefalse', topic: 'Alpha', focus: false } },
    { deckId: 'd1', card: { id: 'c4', kind: 'multi', topic: 'Alpha', focus: true } },
    { deckId: 'd1', card: { id: 'c5', kind: 'quiz', topic: '', focus: false } },
    { deckId: 'd1', card: { id: 'c6', kind: 'multi', focus: true } },
    { deckId: 'd1', card: { id: 'c7', kind: 'open', topic: 'Beta', focus: false } },
    { deckId: 'd1', card: { id: 'c8', kind: 'quiz', topic: 'Beta', focus: true } },
    { deckId: 'd2', card: { id: 'c1', kind: 'quiz', topic: 'Alpha', focus: false } },
    { deckId: 'd2', card: { id: 'c9', kind: 'multi', topic: 'Gamma', focus: false } },
    { deckId: 'd2', card: { id: 'c10', kind: 'multi', topic: 'Gamma', focus: true } },
    { deckId: 'd2', card: { id: 'c11', kind: 'quiz', topic: 'Gamma', focus: false } },
    { deckId: 'd2', card: { id: 'c12', kind: 'truefalse', topic: 'Delta', focus: true } },
  ];

  const sparseRuns = [
    {
      id: 'run-ignored-mode',
      mode: 'path',
      deckId: 'd1',
      submittedAt: '2026-11-10T00:00:00Z',
      closedAt: '2026-11-10T00:00:00Z',
      entries: [{ deckId: 'd1', card: pool[1].card, feedback: { correct: true } }],
    },
    {
      id: 'run-unclosed',
      mode: 'exam',
      deckId: 'd1',
      entries: [{ deckId: 'd1', card: pool[1].card, feedback: { correct: true } }],
    },
    {
      id: 'run-abandoned-no-feedback',
      mode: 'exam',
      deckId: 'd1',
      closedAt: '2026-11-11T00:00:00Z',
      entries: [{ deckId: 'd1', card: pool[1].card }],
    },
    {
      id: 'run-invalid-date',
      mode: 'exam',
      deckId: 'd1',
      submittedAt: 'not-a-date',
      closedAt: 'not-a-date',
      entries: [{ deckId: 'd1', card: pool[1].card, feedback: { correct: true } }],
    },
    {
      id: 'run-valid-1',
      mode: 'exam',
      deckId: 'd1',
      closedAt: '2026-11-01T00:00:00Z',
      entries: [
        // Uses run.deckId fallback when entry.deckId is omitted
        { card: pool[0].card, feedback: { correct: true } },
        { deckId: 'd2', card: pool[8].card, feedback: { correct: false } },
      ],
    },
  ];

  const denseRuns = [
    ...sparseRuns,
    {
      id: 'run-valid-2',
      mode: 'exam',
      deckId: 'd2',
      submittedAt: '2026-11-05T00:00:00Z',
      closedAt: '2026-11-05T00:00:00Z',
      entries: [
        { deckId: 'd1', card: pool[0].card, feedback: { correct: false } },
        { deckId: 'd1', card: pool[3].card, feedback: { correct: true } },
        { deckId: 'd1', card: pool[6].card, feedback: { correct: true } },
        { deckId: 'd2', card: pool[9].card, feedback: { correct: true } },
        { deckId: 'd2', card: pool[11].card, feedback: { correct: true } },
      ],
    },
    {
      id: 'run-valid-3-older',
      mode: 'exam',
      deckId: 'd1',
      submittedAt: '2026-10-01T00:00:00Z',
      closedAt: '2026-10-01T00:00:00Z',
      entries: [
        { deckId: 'd1', card: pool[0].card, feedback: { correct: true } },
        { deckId: 'd1', card: pool[7].card, feedback: { correct: true } },
      ],
    },
  ];

  const customFocus = (item) => item.deckId === 'd2' || item.card.kind === 'truefalse';

  for (const seed of [1, 42, 1337]) {
    for (const runs of [[], sparseRuns, denseRuns]) {
      for (const balanceKinds of [true, false]) {
        for (const isFocus of [null, customFocus]) {
          for (const count of [0, 1, 5, pool.length, pool.length + 5]) {
            const actual = withDeterministicRandomInt(seed, () =>
              balancedExamQuestions(pool, count, runs, balanceKinds, isFocus));
            const expected = withDeterministicRandomInt(seed, () =>
              referenceBalancedExamQuestions(pool, count, runs, balanceKinds, isFocus));
            assert.deepEqual(
              actual.map(itemRef),
              expected.map(itemRef),
              `mismatch for seed=${seed}, runs=${runs.length}, balanceKinds=${balanceKinds}, customFocus=${!!isFocus}, count=${count}`,
            );
          }
        }
      }
    }
  }

  // Skewed 2-topic pool where one kind exhausts quota while remaining items share already-used topics
  const skewedPool = [
    { deckId: 'd1', card: { id: 's1', kind: 'quiz', topic: 'OnlyA', focus: true } },
    { deckId: 'd1', card: { id: 's2', kind: 'quiz', topic: 'OnlyA', focus: true } },
    { deckId: 'd1', card: { id: 's3', kind: 'quiz', topic: 'OnlyA', focus: false } },
    { deckId: 'd1', card: { id: 's4', kind: 'quiz', topic: 'OnlyB', focus: false } },
    { deckId: 'd1', card: { id: 's5', kind: 'multi', topic: 'OnlyA', focus: true } },
    { deckId: 'd1', card: { id: 's6', kind: 'multi', topic: 'OnlyB', focus: false } },
  ];
  for (const seed of [7, 99]) {
    for (const balanceKinds of [true, false]) {
      for (const count of [2, 4, 6]) {
        const actual = withDeterministicRandomInt(seed, () =>
          balancedExamQuestions(skewedPool, count, denseRuns, balanceKinds));
        const expected = withDeterministicRandomInt(seed, () =>
          referenceBalancedExamQuestions(skewedPool, count, denseRuns, balanceKinds));
        assert.deepEqual(
          actual.map(itemRef),
          expected.map(itemRef),
          `skewed mismatch for seed=${seed}, balanceKinds=${balanceKinds}, count=${count}`,
        );
      }
    }
  }
});
