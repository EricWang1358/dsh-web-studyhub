import test from 'node:test';
import assert from 'node:assert/strict';
import { citationMetrics, spanOverlap } from '../evals/quality/judge.mjs';

const sources = [
  { id: 's1', charCount: 100, pageBreaks: [25, 45] },
  { id: 's2', charCount: 100, pageBreaks: [25, 45] },
];
const gold = [
  { id: 'g1', sourceId: 's1', eligible: true, page: 1, pageEnd: 1, charStart: 10, charEnd: 20 },
  { id: 'g2', sourceId: 's1', eligible: true, page: 2, pageEnd: 2, charStart: 30, charEnd: 40 },
  { id: 'n1', sourceId: 's1', eligible: false, page: 3, pageEnd: 3, charStart: 50, charEnd: 60 },
];

const score = predictions => citationMetrics({ sources, targets: gold, predictions });

test('spanOverlap is zero for different sources and disjoint spans', () => {
  assert.equal(spanOverlap(gold[0], { ...gold[0], sourceId: 's2' }), 0);
  assert.equal(spanOverlap(gold[0], gold[1]), 0);
  assert.equal(spanOverlap(gold[0], { ...gold[0], charStart: 12, charEnd: 22 }), 8 / 12);
});

test('quality metrics distinguish explicit refusal and original versus repaired schema', () => {
  const predictions = [
    { ...gold[0], schemaOriginalValid: true, schemaRepairedValid: true },
    { ...gold[1], schemaOriginalValid: false, schemaRepairedValid: true },
    { targetId: 'n1', refused: true },
  ];
  const metrics = score(predictions);
  assert.equal(metrics.precision, 1);
  assert.equal(metrics.recall, 1);
  assert.equal(metrics.negativeRefusalRate, 1);
  assert.equal(metrics.originalValidRate, 0.5);
  assert.equal(metrics.repairedValidRate, 1);
  assert.equal(metrics.matchedGoldCount, 2);
  assert.deepEqual(metrics.denominators, {
    predictedSpans: 2, eligibleTargets: 2, negativeTargets: 1, attemptedNegativeTargets: 1,
    originalSchemaChecks: 2, repairedSchemaChecks: 2,
  });
});

test('wrong page, wrong source and unsupported span each reduce anchor precision', () => {
  for (const bad of [
    { ...gold[1], page: 1, pageEnd: 1 },
    { ...gold[1], sourceId: 's2' },
    { ...gold[1], page: 3, pageEnd: 3, charStart: 70, charEnd: 80 },
    { ...gold[1], charEnd: 101 },
  ]) {
    const metrics = score([gold[0], bad]);
    assert.equal(metrics.precision, 0.5);
    assert.equal(metrics.recall, 0.5);
  }
});

test('coordinate validity allows a matching subsection of a cross-page span', () => {
  const cross = { ...gold[0], charStart: 20, charEnd: 32, page: 1, pageEnd: 2 };
  const partial = { ...cross, charStart: 25, page: 2 };
  const metrics = citationMetrics({ sources, targets: [cross], predictions: [partial] });
  assert.equal(metrics.precision, 1);
  assert.equal(metrics.recall, 1);
});

test('a hallucination on a negative input fails refusal even when the citation points elsewhere', () => {
  const metrics = score([{ ...gold[0], targetId: 'n1' }]);
  assert.equal(metrics.negativeRefusalRate, 0);
  assert.equal(metrics.precision, 0);
  assert.equal(metrics.recall, 0);
});

test('a missing attempt is unmeasured and a failed attempt does not imply refusal', () => {
  assert.equal(score([]).negativeRefusalRate, null);
  assert.equal(score([]).originalValidRate, null);
  assert.equal(score([{ targetId: 'n1', schemaOriginalValid: false }]).negativeRefusalRate, 0);
});
