import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewFindings, reviewIssues, REVIEW_SHAPE } from '../lib/assessment-quality.js';
import { generateDeck, reviewDeck, reviewPrompts } from '../lib/generation.js';
import { REVIEW_PROTOCOL } from '../lib/generation-failure.js';
import { qualityReview } from './helpers/assessment.mjs';
import { injectedModel, source, keepChecks, quizCard } from './helpers/review-injector.mjs';

const cards = [quizCard(1, 0, 'a'), quizCard(2, 1, 'b', 'q10')];
const deck = { cards };
const request = { deck, kind: 'quiz', count: 2, sources: [source] };
const fact = { cardId: 'q1', dimension: 'sourceSupport', severity: 'blocker', code: 'FACT_ERROR',
  text: 'Consider shortening the explanation. See q10 for a counterexample.' };
const format = { ...fact, code: 'QUOTE_FORMAT', text: 'The final punctuation differs.' };
const polish = { cardId: 'q10', dimension: 'explanationQuality', severity: 'suggestion', code: 'WORDING', text: '改一下，参照 q1。' };

function reply(candidate, ...findings) {
  const { checks } = qualityReview(candidate);
  for (const f of findings) checks.find(c => c.cardId === f.cardId)[f.dimension] = f.severity === 'blocker' ? 'fail' : 'suggest';
  return { schemaVersion: 2, checks, findings: structuredClone(findings), summary: 'Reviewed' };
}

test('the editor requests versioned findings with exact IDs and one verdict per dimension', () => {
  const { system } = reviewPrompts(request);
  assert.equal(REVIEW_SHAPE.schemaVersion, 2);
  const sample = JSON.parse(system.split('\n').find(line => line.startsWith('{"schemaVersion":')));
  assert.equal(sample.schemaVersion, REVIEW_SHAPE.schemaVersion);
  assert.deepEqual(Object.keys(sample.checks[0]).sort(), Object.keys(REVIEW_SHAPE.checks[0]).sort());
  assert.deepEqual(sample.findings, []);
  assert.match(system, /independently|[Ss]olve each question/);
  for (const code of ['FACT_ERROR', 'ANSWER_LEAK', 'QUOTE_FORMAT', 'WORDING']) assert.ok(system.includes(code));
});

test('a typed blocker beats the wording and cannot move to another card mentioned in its text', async () => {
  const body = reply(deck, fact, polish);
  body.checks.reverse();
  const expected = { blockers: ['q1: sourceSupport failed or was not checked'], suggestions: [
    { cardId: 'q10', dimension: 'explanationQuality', kind: 'suggestion', text: polish.text },
  ] };
  assert.deepEqual(reviewFindings(body, deck), expected);
  for (const singleRound of [true, false]) {
    let calls = 0;
    const review = await reviewDeck(async () => { calls++; return JSON.stringify(body); }, { ...request, singleRound });
    assert.deepEqual(reviewFindings(review, deck), expected);
    assert.equal(calls, 1);
  }
  const leak = reply(deck, { ...fact, dimension: 'answerLeak', code: 'ANSWER_LEAK' });
  leak.checks[0].explanation = 'The hint does not reveal the answer. Consider making it shorter.';
  assert.deepEqual(reviewIssues(leak, deck), ['q1: answerLeak failed or was not checked']);
});

test('only a locally verifiable format-only failure can be softened', () => {
  const local = structuredClone(deck);
  local.cards[0].citations[0].quote = source.text.slice(0, -1);
  const review = reply(local, format);
  const result = reviewFindings(review, local, { sources: [source] });
  assert.deepEqual(result.blockers, []);
  assert.equal(result.suggestions[0].kind, 'format');
  assert.equal(result.suggestions[0].cardId, 'q1');
  for (const sources of [[], undefined, [{ ...source, text: 'Not the cited evidence' }]]) {
    assert.ok(reviewIssues(review, local, { sources }).length);
  }
  assert.ok(reviewIssues(reply(local, format, fact), local, { sources: [source] }).length);
  local.cards[0].citations.push({ sourceId: 'unavailable', quote: source.text });
  assert.ok(reviewIssues(review, local, { sources: [source] }).length);
});

test('invalid envelopes cannot masquerade as a pass or fall back to string classification', async () => {
  for (const mutate of [
    r => { r.schemaVersion = 3; }, r => { delete r.schemaVersion; }, r => { delete r.findings; },
    r => { r.checks[1] = r.checks[0]; }, r => { r.checks.pop(); }, r => { r.checks[0].answerLeak = 'na'; },
    r => { r.checks[1].optionQuality = 'na'; }, r => { r.checks[0].sourceSupport = 'pass'; },
    r => { r.checks[1].learningValue = 'fail'; }, r => { r.checks[0].explanation = ' '; },
    r => { r.findings[0].cardId = 'q99'; }, r => { r.findings[0].dimension = 'invented'; },
    r => { r.findings[0].severity = 'maybe'; }, r => { r.findings[0].code = 'UNSUPPORTED'; },
    r => { r.findings[0].text = ''; }, r => { r.findings[0].code = 'ANSWER_LEAK'; },
    r => { r.findings[0].severity = 'suggestion'; r.checks[0].sourceSupport = 'suggest'; },
    r => { r.issues = []; }, r => { r.suggestions = []; },
  ]) {
    const invalid = reply(deck, fact);
    mutate(invalid);
    assert.ok(reviewIssues(invalid, deck).length, String(mutate));
    let calls = 0;
    await assert.rejects(reviewDeck(async () => { calls++; return JSON.stringify(invalid); }, { ...request, singleRound: true }),
      error => error.code === REVIEW_PROTOCOL && error.attempts === 2, String(mutate));
    assert.equal(calls, 2);
  }
});

test('v2 retry does not retain partial verdicts and publication fails closed on a second invalid reply', async () => {
  for (const singleRound of [true, false]) {
    const broken = reply(deck, fact);
    broken.checks.pop();
    let calls = 0;
    const good = await reviewDeck(async () => JSON.stringify(++calls === 1 ? broken : reply(deck)), { ...request, singleRound });
    assert.equal(calls, 2);
    assert.deepEqual(reviewIssues(good, deck), []);
  }
  const broken = { ...reply(deck), findings: null, issues: [] };
  const unusable = await reviewDeck(async () => JSON.stringify(broken), request);
  assert.deepEqual(unusable.checks, []);
  assert.ok(reviewIssues(unusable, deck).length);
});

test('generation drops only the typed target, retains optional advice and preserves the audit schema', async () => {
  const model = injectedModel({ review: ({ candidate }) => reply(candidate,
    { ...fact, text: 'q2 has the right answer. Consider correcting q1.' }, { ...polish, cardId: 'q2' }) });
  const result = await generateDeck(model.complete, { count: 3, kind: 'quiz', sources: [source] });
  assert.equal(model.count('review'), 1);
  assert.equal(result.cards.length, 2);
  assert.deepEqual(result.editorial.omitted[0].reasons, ['q2 has the right answer. Consider correcting q1.']);
  assert.equal(result.editorial.suggestions[0].cardId, result.cards[0].id);
  assert.equal(result.editorial.audit.version, 3);
  assert.equal(result.editorial.audit.checks.length, 2);
  assert.ok(result.editorial.audit.checks.every(row => !('findings' in row)));
});

test('old partial checks and the requested v2 remainder can finish the same review', async () => {
  const model = injectedModel({ review: ({ candidate, nth, reply: legacy }) => nth === 1
    ? keepChecks(legacy, 1) : reply({ cards: candidate.cards.slice(1) }, { ...polish, cardId: 'q3' }) });
  const out = await generateDeck(model.complete, { count: 3, kind: 'quiz', sources: [source] });
  assert.equal(out.cards.length, 3);
  assert.equal(model.count('review'), 2);
  assert.deepEqual(JSON.parse(model.log.reviews[1].prompt).reask.onlyCardIds, ['q2', 'q3']);
  assert.equal(out.editorial.suggestions[0].cardId, out.cards[2].id);
});
