import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { REVIEW_SHAPE } from '../../lib/assessment-quality.js';
import { CARD_KIND_IDS } from '../../lib/card-kinds.js';
import { redactDiagnosticSecrets } from '../../lib/runtime/diagnostic-log.js';
import { reviewDeck } from '../../lib/generation.js';
import { replayFindings } from './findings.mjs';

const evidenceKinds = ['synthetic', 'human-labeled'];
const labels = ['blocker', 'pass', 'suggestion', 'format'];
const dimensions = Object.keys(REVIEW_SHAPE.checks[0]).filter(field => field !== 'cardId' && field !== 'explanation');
const modelId = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)?(?:[@:][a-z0-9][a-z0-9._-]*)?$/i;
const opaqueId = /^[a-z0-9][a-z0-9_-]{0,127}$/i;
const noRecordedRetry = Symbol('no recorded retry');
class ManifestError extends Error {}

const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
const namedModel = value => typeof value === 'string' && value.length <= 128 && modelId.test(value)
  && value === redactDiagnosticSecrets(value);
const named = value => typeof value === 'string' && opaqueId.test(value);
const count = (rows, predicate) => rows.filter(predicate).length;

function validCase(row) {
  if (!isObject(row) || !named(row.id) || !['en', 'zh'].includes(row.language)
    || (row.label !== null && !labels.includes(row.label))
    || !Array.isArray(row.deck?.cards) || row.deck.cards.length !== 1 || !Array.isArray(row.sources)) return false;
  const [card] = row.deck.cards;
  return named(card?.id) && CARD_KIND_IDS.includes(card.kind)
    && Array.isArray(card.citations) && card.citations.every(ref => named(ref?.sourceId) && typeof ref.quote === 'string')
    && row.sources.every(source => named(source?.id) && typeof source.text === 'string')
    && new Set(row.sources.map(source => source.id)).size === row.sources.length;
}

function receiptsOf(input) {
  if (!isObject(input) || input.schemaVersion !== 1 || !evidenceKinds.includes(input.evidence)
    || !Array.isArray(input.models) || !input.models.length || !input.models.every(namedModel)
    || new Set(input.models).size !== input.models.length
    || !Array.isArray(input.cases) || !input.cases.length || !Array.isArray(input.receipts)) {
    throw new ManifestError('Expected schemaVersion 1, an evidence kind, distinct model versions, cases and receipts.');
  }
  const cases = new Set();
  input.cases.forEach((row, index) => {
    if (!validCase(row) || cases.has(row.id)) throw new ManifestError(`Invalid or duplicate case at row ${index + 1}.`);
    cases.add(row.id);
  });
  const modelReceipts = new Map(input.models.map(model => [model, new Map()]));
  input.receipts.forEach((receipt, index) => {
    const seen = modelReceipts.get(receipt?.model);
    if (!seen || !cases.has(receipt.caseId) || seen.has(receipt.caseId)
      || (receipt.response !== null && typeof receipt.response !== 'string')) {
      throw new ManifestError(`Invalid, unmatched or duplicate receipt at row ${index + 1}.`);
    }
    seen.set(receipt.caseId, receipt.response);
  });
  return modelReceipts;
}

function findingReasons(review, card, findings) {
  const check = review.checks[0];
  const dimensionFailures = dimensions.filter(key => findings.blockers.includes(`${card.id}: ${key} failed or was not checked`));
  return [...new Set([
    ...dimensionFailures.map(key => `blocking-dimension:${key}`),
    ...(findings.blockers.length > dimensionFailures.length ? ['blocking-prose-or-check'] : []),
    ...findings.suggestions.map(finding => {
      if (finding.kind === 'format') return 'verified-citation-format';
      if (finding.dimension) return check[finding.dimension] === 'fail'
        ? `downgraded-dimension:${finding.dimension}` : `suggested-dimension:${finding.dimension}`;
      return review.issues.includes(finding.text) ? 'issue-read-as-suggestion' : 'explicit-suggestion';
    }),
    ...(findings.actual === 'pass' ? ['no-finding'] : []),
  ])];
}

async function replayReceipt(row, response) {
  const { deck, sources, label, language } = row;
  if (response == null) return { label, language, actual: 'unavailable', reasons: ['no-receipt'] };
  const [card] = deck.cards;
  let used = false, review;
  try {
    review = await reviewDeck(() => {
      // Feed the production parser one recorded reply. A re-ask has no evidence in this manifest.
      if (used) throw noRecordedRetry;
      used = true;
      return response;
    }, { deck, sources, kind: card.kind, count: 1, language, singleRound: true });
  } catch (error) {
    if (error !== noRecordedRetry) throw error;
    return { label, language, actual: 'invalid', reasons: ['unusable-review-reply'] };
  }
  const findings = replayFindings(review, deck, sources);
  return { label, language, actual: findings.actual, reasons: findingReasons(review, card, findings) };
}

function reasonCounts(rows) {
  const grouped = Map.groupBy(rows.flatMap(row => row.reasons), reason => reason);
  return Object.fromEntries([...grouped.keys()].sort().map(reason => [reason, grouped.get(reason).length]));
}

function summarize(rows) {
  const truth = rows.filter(row => row.label === 'blocker');
  const nonBlockers = rows.filter(row => row.label !== null && row.label !== 'blocker');
  const downgraded = truth.filter(row => row.actual === 'suggestion' || row.actual === 'format');
  const falseBlockers = nonBlockers.filter(row => row.actual === 'blocker');
  const summary = Object.fromEntries([...labels, 'invalid', 'unavailable'].map(actual => [actual, count(rows, row => row.actual === actual)]));
  const resolved = row => labels.includes(row.actual);
  const assessedTruthBlockers = count(truth, resolved), assessedTruthNonBlockers = count(nonBlockers, resolved);
  return {
    planned: rows.length,
    unlabelled: count(rows, row => row.label === null),
    outcomes: summary,
    truthBlockers: truth.length,
    assessedTruthBlockers,
    downgraded: downgraded.length,
    downgradeRate: assessedTruthBlockers ? downgraded.length / truth.length : null,
    missedWithoutFinding: count(truth, row => row.actual === 'pass'),
    invalidTruthBlockers: count(truth, row => row.actual === 'invalid'),
    unavailableTruthBlockers: count(truth, row => row.actual === 'unavailable'),
    truthNonBlockers: nonBlockers.length,
    assessedTruthNonBlockers,
    falseBlockers: falseBlockers.length,
    falseBlockerRate: assessedTruthNonBlockers ? falseBlockers.length / nonBlockers.length : null,
    downgradeReasons: reasonCounts(downgraded),
    falseBlockerReasons: reasonCounts(falseBlockers),
    reasons: reasonCounts(rows),
  };
}

export async function measureReceipts(input) {
  const groups = [];
  for (const [model, receipts] of receiptsOf(input)) {
    const rows = [];
    for (const item of input.cases) rows.push(await replayReceipt(item, receipts.get(item.id)));
    groups.push({
      model,
      ...summarize(rows),
      languages: Object.fromEntries([...Map.groupBy(rows, row => row.language)].map(([language, cases]) => [language, summarize(cases)])),
    });
  }
  return { schemaVersion: 1, evidence: input.evidence, groups };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new ManifestError('Expected a single JSON receipt manifest.');
    const manifest = await readFile(process.argv[2], 'utf8');
    let input;
    try { input = JSON.parse(manifest.replace(/^\uFEFF/, '')); } catch { throw new ManifestError('Invalid manifest JSON.'); }
    console.log(JSON.stringify(await measureReceipts(input), null, 2));
  } catch (error) {
    console.error(error instanceof ManifestError ? error.message : 'Could not read or replay the supplied receipt manifest.');
    process.exitCode = 1;
  }
}
