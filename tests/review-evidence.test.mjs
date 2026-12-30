import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewFindings, reviewIssues, reviewSuggestions } from '../lib/assessment-quality.js';
import { fixtures } from '../evals/assessment-quality/cases.mjs';
import { replayFindings } from '../evals/assessment-quality/findings.mjs';
import { qualityReview } from './helpers/assessment.mjs';

const card = { id: 'q1', kind: 'open', prompt: 'When can a transaction commit?', answer: 'After both replicas acknowledge the write.' };
const deck = { cards: [card] };
const findings = line => reviewFindings(qualityReview(deck, [line]), deck);

test('the frozen bilingual review cases keep their intended dispositions, including invalid replies', () => {
  const differences = [];
  for (const row of fixtures) {
    const expected = row.label === 'invalid' ? 'blocker' : row.label;
    const { actual } = replayFindings(row.review, row.deck, row.sources);
    if (actual !== expected) differences.push([row.id, expected, actual]);
  }
  assert.deepEqual(differences, []);
});

test('a polite issue is still a blocker unless it only asks for editorial polish', () => {
  for (const line of [
    'q1: Please consider checking the sign of the final result.',
    'q1: I suggest revisiting the conclusion because it contradicts the evidence.',
    'q1：不妨核对关键条件，原文说的是全部副本。',
    'q1：建议把解析写得更短，但答案不正确。',
    'q1: Consider shortening the explanation. The solution assumes an extra premise.',
    'q1: The quotation has trailing punctuation and the source does not support this answer.',
  ]) assert.deepEqual(findings(line).blockers, [line], line);

  for (const line of ['q1: Consider rewording the explanation for clarity.', 'q1：建议精简解析。']) {
    assert.deepEqual(findings(line), { blockers: [], suggestions: [{ cardId: 'q1', text: line, kind: 'suggestion' }] });
  }
});

test('verified answer leakage survives a concession in either review channel, only on its own card', () => {
  const text = 'The hint does not reveal the answer. Consider making the cue shorter.';
  for (const [kind, extra] of [
    ['open', {}],
    ['quiz', { answer: 'a', options: [{ correct: true, text: card.answer }] }],
    ['cloze', { answer: '', cloze: { answers: [{ value: card.answer }] } }],
  ]) {
    const candidate = { cards: [card, { ...card, ...extra, kind, id: 'q10', hint: 'Check this — ' + card.answer.toUpperCase() }] };
    for (const issues of [[], ['q1: ' + text, 'q10: ' + text]]) {
      const review = qualityReview(candidate, issues);
      for (const check of review.checks) Object.assign(check, { answerLeak: 'fail', explanation: text });
      const { blockers, suggestions } = reviewFindings(review, candidate);
      assert.ok(blockers.includes('q10: answerLeak failed or was not checked'), kind);
      assert.ok(!blockers.some(line => line.startsWith('q1:')), kind);
      assert.ok(suggestions.length && suggestions.every(item => item.cardId === 'q1'), kind);
    }
  }
});

test('soft prose cannot clear a separate failed check, including a substantive source finding', () => {
  const source = { id: 's', text: card.answer };
  const cited = { cards: [{ ...card, citations: [{ sourceId: 's', quote: card.answer }] }] };
  const issue = 'q1: The citation differs only in punctuation.';
  const review = qualityReview(cited, [issue]);
  Object.assign(review.checks[0], { sourceSupport: 'fail', explanation: 'The answer contradicts the source.' });
  assert.ok(reviewIssues(review, cited, { sources: [source] }).includes('q1: sourceSupport failed or was not checked'));
  const mixed = qualityReview(deck, ['q1: The hint does not reveal the answer. Consider making it shorter.']);
  Object.assign(mixed.checks[0], { answerLeak: 'fail', explanationQuality: 'fail', explanation: 'The reasoning skips a required step.' });
  assert.ok(reviewIssues(mixed, deck).includes('q1: explanationQuality failed or was not checked'));
  assert.deepEqual(reviewSuggestions(mixed, deck), []);
});
