import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { ARMS, compare, loadInputs } from './compare.mjs';
import { createGoClient, MODEL, REASONING_EFFORT } from './go-client.mjs';
import { claimResume, loadResume } from './resume.mjs';

const args = parseArgs({
  options: {
    live: { type: 'boolean' },
    config: { type: 'string', default: 'all' },
    subset: { type: 'string', default: 'smoke' },
    limit: { type: 'string' },
    'budget-usd': { type: 'string' },
    'input-usd-per-million': { type: 'string' },
    'output-usd-per-million': { type: 'string' },
    'max-input-tokens': { type: 'string' },
    'max-output-tokens': { type: 'string' },
    'request-cap': { type: 'string' },
    resume: { type: 'string' },
  },
}).values;

if (!['all', ...ARMS].includes(args.config) || !['smoke', 'full'].includes(args.subset))
  throw new Error('Expected --config all|batch|one-pass|one-pass-hard and --subset smoke|full.');
const arms = args.config === 'all' ? ARMS : [args.config];
const inputs = await loadInputs(args.subset);
if (args.limit !== undefined) {
  const limit = Number(args.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > inputs.samples.length)
    throw new Error('--limit must be a positive integer within the selected subset.');
  inputs.samples = inputs.samples.slice(0, limit);
}

const manifest = {
  date: new Date().toISOString(),
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: new URL('../../', import.meta.url), encoding: 'utf8' }).trim(),
  subset: args.subset,
  arms,
  planned: inputs.samples.map(sample => sample.target.id),
  sources: [...new Set(inputs.samples.map(sample => sample.source.id))].map(id => {
    const entry = inputs.sources.find(source => source.id === id);
    return { id, sha256: entry.sha256 };
  }),
  model: MODEL,
  reasoningEffort: REASONING_EFFORT,
  temperature: null,
  seed: null,
};
const limits = {
  budgetUsd: Number(args['budget-usd']),
  inputRate: Number(args['input-usd-per-million']),
  outputRate: Number(args['output-usd-per-million']),
  maxInputTokens: Number(args['max-input-tokens']),
  maxOutputTokens: Number(args['max-output-tokens']),
  requestCap: Number(args['request-cap']),
};
const checkpoint = args.resume === undefined ? undefined : await loadResume(args.resume, manifest, inputs.samples, limits);
if (checkpoint) manifest.resumedFrom = { ...checkpoint.provenance, nextSample: checkpoint.nextSample,
  batchAuthorChecksExcluded: checkpoint.batchAuthorChecksExcluded,
  onePassOriginalChecksExcluded: checkpoint.onePassOriginalChecksExcluded };
const printable = value => console.log(JSON.stringify(value, null, 2));
if (!args.live) {
  printable({ ...manifest, status: 'dry-run', reason: 'Live requests require --live and explicit budget limits.' });
} else if (!process.env.OPENCODE_GO_API_KEY_2?.trim()) {
  printable({ ...manifest, status: 'skipped', reason: 'OPENCODE_GO_API_KEY_2 is not set.' });
  process.exitCode = 2;
} else {
  const client = createGoClient({ apiKey: process.env.OPENCODE_GO_API_KEY_2.trim(),
    smoke: args.subset === 'smoke', resume: checkpoint?.resume, ...limits });
  const release = checkpoint && await claimResume(checkpoint);
  process.once('SIGINT', client.cancel);
  const result = await compare(inputs, { ...client, arms, initialRuns: checkpoint?.runs, onSample: id => console.error(`Completed ${id}`) })
    .finally(async () => {
      process.off('SIGINT', client.cancel);
      if (release && client.receipts().attempts === checkpoint.provenance.carriedAttempts) await release();
    });
  const usage = client.receipts();
  for (const [arm, summary] of Object.entries(result.arms)) {
    const matchedIds = new Set(summary.rows.slice(0, result.matchedSamples).map(row => row.id));
    const modelArm = arm === 'one-pass-hard' ? 'one-pass' : arm;
    const receipts = usage.records.filter(receipt => receipt.arm === modelArm && matchedIds.has(receipt.id));
    const sum = field => receipts.reduce((total, receipt) => total + receipt[field], 0);
    summary.modelCalls = receipts.length;
    summary.inputTokensPerUsableCard = summary.usableCards ? sum('inputTokens') / summary.usableCards : null;
    summary.outputTokensPerUsableCard = summary.usableCards ? sum('outputTokens') / summary.usableCards : null;
    summary.listUsdPerUsableCard = summary.usableCards ? sum('listCostUsd') / summary.usableCards : null;
    summary.reportedUsdPerUsableCard = summary.usableCards && receipts.every(receipt => receipt.reportedCostUsd !== null)
      ? sum('reportedCostUsd') / summary.usableCards : null;
  }
  printable({ ...manifest, limits, status: result.stopped ? 'stopped' : 'measured', ...result,
    usage });
  if (result.stopped) process.exitCode = 2;
}
