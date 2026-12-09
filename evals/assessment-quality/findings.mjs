import { reviewFindings } from '../../lib/assessment-quality.js';

export function replayFindings(review, deck, sources) {
  const { blockers, suggestions } = reviewFindings(review, deck, { sources });
  const actual = blockers.length ? 'blocker'
    : suggestions.some(finding => finding.kind === 'format') ? 'format'
      : suggestions.length ? 'suggestion' : 'pass';
  return { actual, blockers, suggestions };
}
