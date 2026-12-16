import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { compare, loadInputs } from '../evals/quality/compare.mjs';
import { calibration, reviewSheet, scoreReview } from '../evals/quality/calibration.mjs';

const { samples, sources } = await loadInputs('full');
const plan = samples.slice(0, 48);
const manifest = {
  status: 'measured', revision: 'a'.repeat(40), model: 'private-model-label', subset: 'full',
  planned: plan.map(sample => sample.target.id), matchedSamples: plan.length,
  sources: sources.filter(source => plan.some(s => s.source.id === source.id)).map(({ id, sha256 }) => ({ id, sha256 })),
};
function fixture() {
  const rows = plan.map(({ source, target }, index) => {
    const quote = index % 2 === 0 ? source.text : 'A substitute summary that has no literal match.';
    const card = {
      prompt: 'Review question ' + index, explanation: 'Proposed explanation',
      options: [{ text: 'Proposed answer', correct: true }, { text: 'Other option', correct: false }],
      citations: [{ sourceId: source.id, quote }], privateField: 'not for review',
    };
    return { id: target.id, outcome: 'generated', cards: [card] };
  });
  return { ...structuredClone(manifest), arms: { batch: { rows } } };
}

function votes(sheet, decide) {
  return { version: sheet.version, packetId: sheet.packetId, labels: sheet.cards.flatMap(card =>
    card.citations.map(citation => ({ id: citation.id, label: decide(citation, card) }))) };
}

test('blind sampling is reproducible, strips scores and does not count filtered copies twice', async () => {
  const raw = fixture();
  raw.arms['one-pass'] = { rows: raw.arms.batch.rows.map(row => ({
    ...row, cards: row.cards.map(card => ({ ...card, quote: card.citations[0].quote })),
  })) };
  raw.arms['one-pass-hard'] = structuredClone(raw.arms['one-pass']);
  const { sheet, poolSize, duplicates } = await calibration(raw);
  assert.equal(poolSize, plan.length);
  assert.equal(duplicates, plan.length);
  assert.deepEqual((await calibration(structuredClone(raw))).sheet, sheet);
  assert.equal(sheet.cards.length, 30);
  assert.equal(new Set(sheet.cards.map(card => card.question)).size, 30);
  assert.doesNotMatch(JSON.stringify(sheet), /not for review|private-model-label/);
  assert.deepEqual(Object.keys(sheet).sort(), ['cards', 'packetId', 'version']);
  for (const card of sheet.cards) {
    assert.deepEqual(Object.keys(card).sort(), ['answer', 'citations', 'explanation', 'passage', 'question']);
    for (const ref of card.citations) assert.deepEqual(Object.keys(ref).sort(), ['id', 'quote']);
  }
  assert.ok(sheet.cards.every(card => card.answer === 'Proposed answer' && card.passage && card.citations.length === 1));
  const first = raw.arms.batch.rows.findIndex(row => row.cards[0].prompt === sheet.cards[0].question);
  assert.equal(sheet.cards[0].passage, plan[first].source.text);
  assert.equal(sheet.cards[0].citations[0].quote, raw.arms.batch.rows[first].cards[0].citations[0].quote);
});

test('only the common prefix is used and partial or sanitized evidence never pads a sheet', async () => {
  const short = fixture();
  short.status = 'stopped';
  short.matchedSamples = 29;
  await assert.rejects(calibration(short), /29.*30/);
  const duplicate = fixture();
  for (const row of duplicate.arms.batch.rows) row.cards[0].prompt = 'Only one question';
  await assert.rejects(calibration(duplicate), /1.*30/);
  const bad = fixture();
  bad.sources[0].sha256 = '0'.repeat(64);
  await assert.rejects(calibration(bad), /source/i);
  const shifted = fixture();
  shifted.arms.batch.rows[2].id = shifted.planned[3];
  await assert.rejects(calibration(shifted), /order/i);
  const sanitized = JSON.parse(await readFile(new URL('../evals/quality/report-2026-12-09-smoke20.json', import.meta.url)));
  await assert.rejects(calibration(sanitized), /raw card/i);
});

test('reviewer decisions give hand-counted misses and separate paraphrases, false positives and empty rates', async () => {
  const report = fixture();
  for (const [i, row] of report.arms.batch.rows.entries()) {
    row.cards[0].citations = [
      { sourceId: plan[i].source.id, quote: plan[i].source.text },
      { sourceId: plan[i].source.id, quote: 'Not literally in the source.' },
    ];
  }
  const prepared = await calibration(report);
  const { sheet } = prepared;
  const labels = votes(sheet, () => 'unsupported');
  const result = scoreReview(prepared, labels);
  const eligible = sheet.cards.filter(card => plan[Number(card.question.split(' ').at(-1))].target.eligible).length;
  assert.equal(result.cards, 30);
  assert.equal(result.references, 60);
  assert.equal(result.falsePositives, eligible);
  assert.equal(result.missRate, null);
  assert.equal(result.paraphraseMissRate, null);
  const first = sheet.cards.findIndex(card => plan[Number(card.question.split(' ').at(-1))].target.eligible);
  labels.labels[first * 2].label = 'supported';
  labels.labels[first * 2 + 1].label = 'paraphrase';
  const changed = scoreReview(prepared, labels);
  assert.equal(changed.falseNegatives, 1);
  assert.equal(changed.falsePositives, eligible - 1);
  assert.equal(changed.missRate, 0.5);
  assert.equal(changed.paraphraseMissRate, 1);
  assert.ok(changed.disagreements.some(item => item.label === 'paraphrase' && item.overlap === null));
  assert.deepEqual(scoreReview(prepared, { ...labels, labels: labels.labels.toReversed() }), changed);
});

test('missing, duplicate, foreign and unrecognized decisions cannot produce a calibration result', async () => {
  const p = await calibration(fixture());
  const good = votes(p.sheet, () => 'supported');
  const partial = structuredClone(good);
  partial.labels.pop();
  assert.throws(() => scoreReview(p, partial), /complete/i);
  const duplicate = structuredClone(good);
  duplicate.labels[0] = duplicate.labels[1];
  assert.throws(() => scoreReview(p, duplicate), /duplicate/i);
  assert.throws(() => scoreReview(p, { ...good, packetId: 'different' }), /packet/i);
  assert.throws(() => scoreReview(p, { ...good, version: 2 }), /version/i);
  assert.throws(() => scoreReview(p, votes(p.sheet, () => 'unsure')), /decision/i);
  const foreign = structuredClone(good);
  foreign.labels[0].id = 'foreign';
  assert.throws(() => scoreReview(p, foreign), /decision/i);
  const other = await calibration({ ...fixture(), revision: 'b'.repeat(40) });
  assert.throws(() => scoreReview(other, good), /packet/i);
});

test('a quoted end tag stays plain text in the offline sheet', async () => {
  const p = await calibration(fixture());
  p.sheet.cards[0].question = '</script><b>quoted</b>';
  const html = await reviewSheet(p.sheet);
  assert.ok(!html.includes('</script><b>quoted</b>'));
  assert.ok(!html.includes('private-model-label'));
  const data = html.match(/<script type="application\/json" id="packet">(.+?)<\/script>/s);
  assert.deepEqual(JSON.parse(data[1]), p.sheet);
});

test('one-pass-only report uses the same anchors at the default threshold and both comparison thresholds', async () => {
  const raw = fixture();
  raw.status = 'stopped';
  raw.matchedSamples = 30;
  const i = plan.findIndex(({ target, source }) => target.eligible && source.text.length >= 80);
  assert.ok(i >= 0 && i < 30);
  const text = plan[i].source.text;
  const rows = raw.arms.batch.rows.map((row, n) => ({
    ...row, cards: [{ prompt: 'Question ' + n, answer: 'Short answer', quote: n === i ? text.slice(0, Math.ceil(text.length * 0.6)) : '' }],
  }));
  raw.arms = { 'one-pass-hard': { rows } };
  const prepared = await calibration(raw);
  const result = scoreReview(prepared, votes(prepared.sheet, (_, card) => card.question === 'Question ' + i ? 'supported' : 'unsupported'));
  assert.equal(result.threshold, 0.5);
  assert.equal(result.missRate, 0);
  assert.equal(result.falsePositiveRate, 0);
  assert.deepEqual(result.alternatives.map(row => [row.threshold, row.missRate]), [[0.25, 0], [0.75, 1]]);
  assert.equal(result.references, 30);
  assert.ok(!JSON.stringify(result).includes(text));
  raw.arms['one-pass'] = { rows: rows.slice(0, 29) };
  await assert.rejects(calibration(raw), /matched prefix/i);
});

test('missing references stay in the denominator and ambiguous answers cannot fill the sample', async () => {
  const raw = fixture();
  const rows = raw.arms.batch.rows;
  for (const row of rows) row.cards[0].citations = [];
  rows[0].cards[0].options[1].correct = true;
  rows[1].cards[0].options[0].correct = false;
  rows[2].cards[0].prompt = '  ';
  rows[3].cards[0].prompt = '  REVIEW   question 4  ';
  const prepared = await calibration(raw);
  assert.equal(prepared.skipped, 3);
  assert.equal(prepared.duplicates, 1);
  assert.equal(prepared.poolSize, plan.length - 4);
  const result = scoreReview(prepared, votes(prepared.sheet, () => 'unsupported'));
  assert.equal(result.references, 30);
  assert.equal(result.falsePositives, 0);
  assert.equal(result.missRate, null);
});

test('a fresh paired runner report round-trips to the exact primary anchor count without calling a provider', async () => {
  const selected = plan.slice(0, 30);
  const result = await compare({ sources, samples: selected }, {
    arms: ['one-pass', 'one-pass-hard'], signal: new AbortController().signal,
    call(system, prompt, { id }) {
      const { source } = selected.find(sample => sample.target.id === id);
      const options = ['A', 'B', 'C', 'D'].map((text, i) => ({ text, correct: i === 0, explanation: 'Option ' + text }));
      return JSON.stringify({ cards: [{ prompt: 'Generated ' + id, options, explanation: 'Example', section: 'S1',
        objective: 'Find ' + id, quote: source.text, hint: 'Think' }] });
    },
  });
  const report = JSON.parse(JSON.stringify({
    ...manifest, ...result, planned: selected.map(s => s.target.id),
    sources: manifest.sources.filter(s => selected.some(sample => sample.source.id === s.id)),
  }));
  const prepared = await calibration(report);
  const actual = scoreReview(prepared, votes(prepared.sheet, () => 'supported'));
  const expected = report.arms['one-pass'].metrics.truePositiveCount;
  assert.ok(expected > 0);
  assert.equal(actual.references, 30);
  assert.equal(actual.supported - actual.falseNegatives, expected);
  assert.equal(actual.falsePositiveRate, null);
});
