import { pageFor } from '../golden/coordinates.mjs';

export function spanOverlap(gold, prediction) {
  if (gold.sourceId !== prediction.sourceId) return 0;
  const overlap = Math.min(gold.charEnd, prediction.charEnd) - Math.max(gold.charStart, prediction.charStart);
  const union = Math.max(gold.charEnd, prediction.charEnd) - Math.min(gold.charStart, prediction.charStart);
  return overlap > 0 ? overlap / union : 0;
}

function hasValidCoordinates(prediction, source) {
  if (!source) return false;
  const { charStart, charEnd, page, pageEnd } = prediction;
  return Number.isInteger(charStart) && Number.isInteger(charEnd)
    && charStart >= 0 && charEnd > charStart && charEnd <= source.charCount
    && page === pageFor(source.pageBreaks, charStart)
    && pageEnd === pageFor(source.pageBreaks, charEnd - 1);
}

function flagRate(predictions, field) {
  const recorded = predictions.filter(prediction => typeof prediction[field] === 'boolean');
  return {
    checked: recorded.length,
    rate: recorded.length ? recorded.filter(prediction => prediction[field]).length / recorded.length : null,
  };
}

export const DEFAULT_OVERLAP = 0.5;

export function citationMetrics({ sources, targets, predictions, overlapThreshold = DEFAULT_OVERLAP }) {
  if (!Number.isFinite(overlapThreshold) || overlapThreshold <= 0 || overlapThreshold > 1) {
    throw new Error('overlapThreshold must be in (0, 1]');
  }
  const sourceById = new Map(sources.map(source => [source.id, source]));
  const eligible = targets.filter(target => target.eligible === true);
  const negative = targets.filter(target => target.eligible === false);
  const negativeIds = new Set(negative.map(target => target.id));
  const predictedSpans = predictions.filter(prediction => prediction.eligible === true);

  let truePositives = 0;
  const matchedGold = new Set();
  for (const prediction of predictedSpans) {
    if (negativeIds.has(prediction.targetId)) continue;
    if (!hasValidCoordinates(prediction, sourceById.get(prediction.sourceId))) continue;
    const hits = eligible.filter(target => spanOverlap(target, prediction) >= overlapThreshold);
    if (hits.length) {
      truePositives += 1;
      for (const hit of hits) matchedGold.add(hit.id);
    }
  }

  const attemptedNegatives = negative.map(target => predictions.filter(prediction => prediction.targetId === target.id))
    .filter(attempts => attempts.length > 0);
  const refusedNegatives = attemptedNegatives.filter(attempts => attempts.every(attempt =>
    attempt.refused === true && attempt.eligible !== true));
  const originalValid = flagRate(predictions, 'schemaOriginalValid');
  const repairedValid = flagRate(predictions, 'schemaRepairedValid');

  return {
    denominators: {
      predictedSpans: predictedSpans.length,
      eligibleTargets: eligible.length,
      negativeTargets: negative.length,
      attemptedNegativeTargets: attemptedNegatives.length,
      originalSchemaChecks: originalValid.checked,
      repairedSchemaChecks: repairedValid.checked,
    },
    precision: predictedSpans.length ? truePositives / predictedSpans.length : null,
    recall: eligible.length ? matchedGold.size / eligible.length : null,
    negativeRefusalRate: attemptedNegatives.length ? refusedNegatives.length / attemptedNegatives.length : null,
    originalValidRate: originalValid.rate,
    repairedValidRate: repairedValid.rate,
    matchedGoldCount: matchedGold.size,
    truePositiveCount: truePositives,
  };
}
