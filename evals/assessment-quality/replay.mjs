import { reviewFindings } from '../../lib/assessment-quality.js';
import { fixtures } from './cases.mjs';

function replay(fixture) {
  const { id, split, language, family, label, rationale, review, deck, sources } = fixture;
  const { blockers, suggestions } = reviewFindings(review, deck, { sources });
  const actual = blockers.length > 0 ? 'blocker'
    : suggestions.some(finding => finding.kind === 'format') ? 'format'
      : suggestions.length ? 'suggestion' : 'pass';

  return { id, split, language, family, label, rationale, actual, blockers, suggestions };
}

function summarize(rows) {
  const truthBlockers = rows.filter(row => row.label === 'blocker');
  const downgraded = truthBlockers.filter(row => row.actual === 'suggestion' || row.actual === 'format');
  const truthNonBlockers = rows.filter(row => ['pass', 'suggestion', 'format'].includes(row.label));
  const invalid = rows.filter(row => row.label === 'invalid');
  return {
    samples: rows.length,
    truthBlockers: truthBlockers.length,
    downgraded: downgraded.length,
    rate: truthBlockers.length ? downgraded.length / truthBlockers.length : null,
    missedWithoutFinding: truthBlockers.filter(row => row.actual === 'pass').length,
    downgradedAs: Object.fromEntries(['suggestion', 'format'].map(kind => [
      kind, downgraded.filter(row => row.actual === kind).length,
    ])),
    falseBlockers: truthNonBlockers.filter(row => row.actual === 'blocker').length,
    invalid: invalid.length,
    invalidAccepted: invalid.filter(row => row.actual !== 'blocker').length,
  };
}

const command = process.argv[2];
if (process.argv.length > 3 || (command !== undefined && !['--fixtures', '--details'].includes(command))) {
  throw new Error('Expected no option, --fixtures or --details.');
}

const rows = fixtures.map(replay);
const groups = ['en', 'zh'].flatMap(language => ['development', 'held-out'].map(split => [
  `${language}/${split}`,
  summarize(rows.filter(row => row.language === language && row.split === split)),
]));
const result = command === '--fixtures' ? fixtures : command === '--details' ? rows : {
  fixture: 'synthetic-v1',
  overall: summarize(rows),
  groups: Object.fromEntries(groups),
};
console.log(JSON.stringify(result, null, 2));
