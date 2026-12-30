import assert from 'node:assert/strict';
import test from 'node:test';
import { fixtures } from '../evals/assessment-quality/cases.mjs';
import { measureReceipts } from '../evals/assessment-quality/measure.mjs';

const sample = (family, language) => fixtures.find(row => row.family === family && row.language === language);

function input() {
  const polite = sample('polite-wrong-answer', 'en');
  const conceded = sample('conceded-leak', 'zh');
  const punctuation = sample('format-only', 'en');
  const wrong = sample('wrong-answer', 'en');
  const missing = sample('wrong-answer', 'zh');
  const malformed = sample('direct-leak', 'en');
  const incomplete = sample('direct-leak', 'zh');
  const sound = sample('passes', 'en');
  const unlabelled = sample('passes', 'zh');
  const first = 'test/model-a@v1', second = 'test/model-b@v2';
  const receipt = (row, review) => ({ caseId: row.id, model: first, response: JSON.stringify(review) });
  const cases = [polite, conceded, { ...punctuation, label: 'blocker', deck: { cards: [{
    ...punctuation.deck.cards[0], answer: wrong.deck.cards[0].answer,
  }] } }, wrong, missing, malformed, incomplete, sound, { ...unlabelled, label: null }];
  return {
    schemaVersion: 1, evidence: 'synthetic', models: [first, second], cases,
    receipts: [
      { ...receipt(polite, polite.review), response: ['```json', JSON.stringify(polite.review), '```'].join('\n') },
      receipt(conceded, conceded.review), receipt(punctuation, punctuation.review), receipt(wrong, sound.review),
      { caseId: missing.id, model: first, response: null },
      { caseId: malformed.id, model: first, response: 'unreadable PRIVATE_REVIEW_MARKER' },
      receipt(incomplete, { ...incomplete.review, checks: [] }),
      receipt(sound, { ...wrong.review, issues: ['q1: PRIVATE_REVIEW_MARKER Unsupported answer.'] }),
      receipt(unlabelled, unlabelled.review),
      { ...receipt(polite, wrong.review), model: second },
      { ...receipt(sound, sound.review), model: second },
    ],
  };
}

test('the same frozen cases join separate model receipts with all true blockers in the denominator', async () => {
  const report = await measureReceipts(input());
  const [a, b] = report.groups;
  assert.equal(report.evidence, 'synthetic');
  assert.deepEqual(report.groups.map(row => [row.model, row.planned, row.truthBlockers]), [
    ['test/model-a@v1', 9, 7], ['test/model-b@v2', 9, 7],
  ]);
  assert.deepEqual(a.outcomes, { blocker: 3, pass: 2, suggestion: 0, format: 1, invalid: 2, unavailable: 1 });
  assert.deepEqual([a.downgraded, a.downgradeRate, a.missedWithoutFinding], [1, 1 / 7, 1]);
  assert.deepEqual([a.assessedTruthBlockers, a.invalidTruthBlockers, a.unavailableTruthBlockers], [4, 2, 1]);
  assert.deepEqual([a.truthNonBlockers, a.assessedTruthNonBlockers, a.falseBlockers, a.unlabelled], [1, 1, 1, 1]);
  assert.deepEqual(a.downgradeReasons, {
    'downgraded-dimension:sourceSupport': 1,
    'verified-citation-format': 1,
  });
  assert.deepEqual(a.falseBlockerReasons, { 'blocking-dimension:sourceSupport': 1, 'blocking-prose-or-check': 1 });
  assert.deepEqual([b.assessedTruthBlockers, b.unavailableTruthBlockers, b.downgraded, b.falseBlockers], [1, 6, 0, 0]);
  assert.equal(a.languages.zh.truthBlockers, 3);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_REVIEW_MARKER|review-direct|The proposed answer/);
  for (const row of input().cases) assert.ok(!JSON.stringify(report).includes(row.id));
});

test('downgrade reasons still distinguish issue prose from failed dimensions on a mistaken review', async () => {
  // A model that overlooks the wrong answer and only comments on writing style.
  const row = sample('polite-wrong-answer', 'en');
  const model = 'test/style-only@v1';
  const report = await measureReceipts({
    schemaVersion: 1, evidence: 'synthetic', models: [model], cases: [row],
    receipts: [{ caseId: row.id, model, response: JSON.stringify(sample('optional-with-fail', 'en').review) }],
  });
  const [group] = report.groups;
  assert.deepEqual([group.truthBlockers, group.downgraded, group.downgradeRate], [1, 1, 1]);
  assert.deepEqual(group.downgradeReasons, { 'downgraded-dimension:answerLeak': 1, 'issue-read-as-suggestion': 1 });
});

test('duplicate pairs and mismatched specimens fail before replay, and the label provenance survives', async () => {
  const measurement = input();
  await assert.rejects(measureReceipts({ ...measurement, receipts: [...measurement.receipts, measurement.receipts[0]] }), /duplicate receipt/);
  await assert.rejects(measureReceipts({ ...measurement, receipts: [{ ...measurement.receipts[0], caseId: 'missing' }] }), /unmatched/);
  await assert.rejects(measureReceipts({ ...measurement, cases: [...measurement.cases, measurement.cases[0]] }), /duplicate case/);
  const report = await measureReceipts({ ...measurement, evidence: 'human-labeled', receipts: [] });
  assert.equal(report.evidence, 'human-labeled');
  assert.deepEqual(report.groups.map(group => [group.outcomes.unavailable, group.assessedTruthBlockers, group.downgradeRate]),
    [[9, 0, null], [9, 0, null]]);
});
