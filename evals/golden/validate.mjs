import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageFor } from './coordinates.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)));
const expectedDomains = ['computer', 'humanities', 'math', 'physics'];
const expectedEvidence = new Set(['crossPage', 'formula', 'negative', 'table']);
const errors = [];

function fail(message) {
  errors.push(message);
}

const sampleIndex = process.argv.indexOf('--sample');
const sampleId = sampleIndex === -1 ? undefined : process.argv[sampleIndex + 1];
if (sampleIndex !== -1 && !sampleId) {
  console.error('Usage: node evals/golden/validate.mjs [--sample <targetId>]');
  process.exit(2);
}

let manifest;
let targetManifest;
try {
  manifest = JSON.parse(await readFile(join(root, 'sources.json'), 'utf8'));
  targetManifest = JSON.parse(await readFile(join(root, 'targets.json'), 'utf8'));
} catch (error) {
  console.error(`golden: unable to read fixture: ${error.message}`);
  process.exit(1);
}

if (manifest.version !== 1 || targetManifest.version !== 1) {
  fail('expected version 1 source and target manifests');
}
if (manifest.offsetUnit !== 'UTF-16 code unit') {
  fail('sources.json must declare UTF-16 code unit offsets');
}
if (targetManifest.offsetUnit !== 'UTF-16 code unit') {
  fail('targets.json must declare UTF-16 code unit offsets');
}

const sources = manifest.sources ?? [];
const targets = targetManifest.targets ?? [];
const sourceIds = new Set();
const sourceTexts = new Map();
const sourceByDomain = new Map(expectedDomains.map((domain) => [domain, new Set()]));
const negativeByDomain = new Map(expectedDomains.map((domain) => [domain, 0]));

if (sources.length < 12) {
  fail(`expected at least 12 sources, found ${sources.length}`);
}

for (const source of sources) {
  if (!source.id || !source.domain || !source.title || !source.file || !source.url || !source.license || !source.version) {
    fail(`source ${source.id ?? '<missing id>'}: missing required metadata`);
    continue;
  }
  if (sourceIds.has(source.id)) {
    fail(`duplicate source ID: ${source.id}`);
    continue;
  }
  sourceIds.add(source.id);
  if (!sourceByDomain.has(source.domain)) {
    fail(`source ${source.id}: unknown domain ${source.domain}`);
  } else {
    sourceByDomain.get(source.domain).add(source.id);
  }
  if (!source.file.startsWith('sources/') || source.file.includes('..')) {
    fail(`source ${source.id}: unsafe source path ${source.file}`);
    continue;
  }

  let bytes;
  let text;
  try {
    bytes = await readFile(join(root, source.file));
    text = bytes.toString('utf8');
  } catch (error) {
    fail(`source ${source.id}: unable to read ${source.file}: ${error.message}`);
    continue;
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (source.sha256 !== sha256) {
    fail(`source ${source.id}: SHA-256 mismatch, expected ${sha256}, found ${source.sha256 ?? '<missing>'}`);
  }
  if (source.charCount !== text.length) {
    fail('source ' + source.id + ': charCount must match the UTF-16 text length');
  }
  if (!Array.isArray(source.pageBreaks) || source.pageBreaks.length === 0) {
    fail(`source ${source.id}: missing pageBreaks`);
    continue;
  }
  if (source.pageBreaks.some((pageBreak, index) => !Number.isInteger(pageBreak)
      || pageBreak <= (source.pageBreaks[index - 1] ?? 0) || pageBreak >= text.length)) {
    fail(`source ${source.id}: invalid page break`);
  }

  sourceTexts.set(source.id, { text, source });
}

for (const domain of expectedDomains) {
  if (sourceByDomain.get(domain).size < 3) {
    fail(`domain ${domain}: expected at least 3 sources, found ${sourceByDomain.get(domain).size}`);
  }
}

const targetIds = new Set();
const targetSpans = new Set();
let eligibleCount = 0;
let negativeCount = 0;
let formulaCount = 0;
let tableCount = 0;
let crossPageCount = 0;

for (const target of targets) {
  if (!target.id || !target.sourceId || !Number.isInteger(target.page) || !Number.isInteger(target.pageEnd)
      || !Number.isInteger(target.charStart) || !Number.isInteger(target.charEnd) || typeof target.text !== 'string'
      || typeof target.eligible !== 'boolean' || !Array.isArray(target.evidence)) {
    fail(`target ${target.id ?? '<missing id>'}: invalid target shape`);
    continue;
  }
  if (targetIds.has(target.id)) {
    fail(`duplicate target ID: ${target.id}`);
    continue;
  }
  targetIds.add(target.id);

  const evidenceSet = new Set(target.evidence);
  if (target.evidence.some((evidence) => !expectedEvidence.has(evidence))) {
    fail(`target ${target.id}: unknown evidence label`);
  }
  if (evidenceSet.size !== target.evidence.length) {
    fail(`target ${target.id}: duplicate evidence label`);
  }

  const sourceEntry = sourceTexts.get(target.sourceId);
  if (!sourceEntry) {
    fail(`target ${target.id}: unknown sourceId ${target.sourceId}`);
    continue;
  }
  const { text, source } = sourceEntry;
  if (target.charStart < 0 || target.charEnd <= target.charStart || target.charEnd > text.length) {
    fail(`target ${target.id}: invalid char offsets ${target.charStart}-${target.charEnd}`);
    continue;
  }

  const spanKey = `${target.sourceId}:${target.charStart}:${target.charEnd}`;
  if (targetSpans.has(spanKey)) {
    fail(`duplicate target span: ${target.id}`);
    continue;
  }
  targetSpans.add(spanKey);

  const reconstructed = text.slice(target.charStart, target.charEnd);
  if (reconstructed !== target.text) {
    fail(`target ${target.id}: text does not match source offsets`);
  }

  const expectedPage = pageFor(source.pageBreaks, target.charStart);
  const expectedPageEnd = pageFor(source.pageBreaks, target.charEnd - 1);
  if (target.page !== expectedPage || target.pageEnd !== expectedPageEnd) {
    fail(`target ${target.id}: page metadata must be ${expectedPage}-${expectedPageEnd}, found ${target.page}-${target.pageEnd}`);
  }
  if (evidenceSet.has('crossPage') !== (expectedPage < expectedPageEnd)) {
    fail('target ' + target.id + ': crossPage label must match the reconstructed page range');
  }

  if (target.eligible) {
    eligibleCount += 1;
    if (evidenceSet.has('negative')) fail(`target ${target.id}: eligible target cannot carry negative evidence`);
  } else {
    negativeCount += 1;
    if (!evidenceSet.has('negative')) fail(`target ${target.id}: negative target must carry negative evidence`);
    if (sourceByDomain.has(source.domain)) {
      negativeByDomain.set(source.domain, negativeByDomain.get(source.domain) + 1);
    }
  }
  if (evidenceSet.has('formula')) formulaCount += 1;
  if (evidenceSet.has('table')) tableCount += 1;
  if (evidenceSet.has('crossPage')) crossPageCount += 1;
}

if (eligibleCount < 100) {
  fail(`expected at least 100 eligible targets, found ${eligibleCount}`);
}
if (negativeCount < 12) {
  fail(`expected at least 12 negative targets, found ${negativeCount}`);
}
for (const domain of expectedDomains) {
  if (negativeByDomain.get(domain) < 3) {
    fail(`domain ${domain}: expected at least 3 negative targets, found ${negativeByDomain.get(domain)}`);
  }
}
if (formulaCount < 1) fail('expected at least one formula target');
if (tableCount < 1) fail('expected at least one table target');
if (crossPageCount < 1) fail('expected at least one cross-page target');

if (sampleId) {
  const target = targets.find((item) => item.id === sampleId);
  if (!target) {
    console.error(`golden: unknown sample ID ${sampleId}`);
    process.exit(1);
  }
  const sourceEntry = sourceTexts.get(target.sourceId);
  if (!sourceEntry) {
    console.error(`golden: sample source missing for ${sampleId}`);
    process.exit(1);
  }
  const reconstructed = sourceEntry.text.slice(target.charStart, target.charEnd);
  console.log(JSON.stringify({
    id: target.id,
    sourceId: target.sourceId,
    page: target.page,
    pageEnd: target.pageEnd,
    charStart: target.charStart,
    charEnd: target.charEnd,
    text: reconstructed,
  }, null, 2));
}

if (errors.length > 0) {
  console.error(`golden: ${errors.length} validation error${errors.length === 1 ? '' : 's'}`);
  for (const error of errors) console.error(`- ${error}`);
  process.exit(1);
}

const domainCounts = Object.fromEntries(expectedDomains.map((domain) => [
  domain,
  {
    sources: sourceByDomain.get(domain).size,
    eligibleTargets: targets.filter((target) => target.eligible && sourceTexts.get(target.sourceId)?.source.domain === domain).length,
    negativeTargets: negativeByDomain.get(domain),
  },
]));

if (!sampleId) {
  console.log(JSON.stringify({
    sources: sources.length,
    eligibleTargets: eligibleCount,
    negativeTargets: negativeCount,
    formulaTargets: formulaCount,
    tableTargets: tableCount,
    crossPageTargets: crossPageCount,
    domains: domainCounts,
  }, null, 2));
}
