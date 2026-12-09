import { createHash } from 'node:crypto';
import { readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { ARMS, startComparison } from './compare.mjs';
import { goBudget, MICROS_PER_USD } from './go-client.mjs';

const count = value => Number.isSafeInteger(value) && value >= 0;
const amount = value => Number.isFinite(value) && value >= 0;
const micros = value => Math.round(value * MICROS_PER_USD);
const outcomes = ['generated', 'refused', 'filtered', 'unresolved'];

function validRow(row, id) {
  return row?.id === id && outcomes.includes(row.outcome) && amount(row.wallMs)
    && Array.isArray(row.cards) && Array.isArray(row.calls)
    && row.calls.every(call => typeof call?.schemaOriginalValid === 'boolean' && typeof call.schemaRepairedValid === 'boolean');
}

function validateUsage(usage, planned, index, limits) {
  const { limit, reserve, price } = goBudget(limits);
  const records = usage?.records;
  if (!Array.isArray(records) || usage.attempts !== records.length || usage.unknownLiabilityUsd !== 0
    || usage.reservedPerCallUsd !== reserve / MICROS_PER_USD || records.length > limits.requestCap) {
    throw new Error('Resume report does not account for every prior inference under the original limits.');
  }
  let spentMicros = 0, lastIndex = -1;
  const counts = new Map();
  for (const receipt of records) {
    const sample = planned.indexOf(receipt?.id);
    if (sample < 0 || sample > index || sample < lastIndex || !['batch', 'one-pass'].includes(receipt.arm)
      || receipt.billingSource !== 'go' || receipt.reportedCostUsd !== 0
      || !count(receipt.inputTokens) || receipt.inputTokens > limits.maxInputTokens
      || !count(receipt.outputTokens) || receipt.outputTokens > limits.maxOutputTokens
      || !amount(receipt.listCostUsd) || !amount(receipt.allowanceUsd) || !amount(receipt.wallMs)) {
      throw new Error('Resume report has out-of-scope or unverified Go usage.');
    }
    const cost = price(receipt.inputTokens, receipt.outputTokens, receipt.listCostUsd, receipt.reportedCostUsd);
    if (cost > reserve || receipt.shadowUsd !== cost / MICROS_PER_USD) throw new Error('Resume receipt cost is inconsistent.');
    spentMicros += cost;
    lastIndex = sample;
    const key = `${receipt.arm}:${sample}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (spentMicros > limit || !amount(usage.shadowUsd) || micros(usage.shadowUsd) !== spentMicros) {
    throw new Error('Resume report shadow spending is inconsistent.');
  }
  for (let i = 0; i <= index; i++) {
    if (!counts.get(`batch:${i}`) || counts.get(`one-pass:${i}`) !== 1) {
      throw new Error('Resume report is missing usage or duplicates a one-pass request.');
    }
  }
  return { records, spentMicros };
}

export function resumeFrom(report, manifest, samples, limits) {
  const matches = ['subset', 'model', 'reasoningEffort', 'temperature', 'seed', 'planned', 'sources']
    .every(key => isDeepStrictEqual(report?.[key], manifest[key]));
  if (!matches || manifest.subset !== 'smoke' || !isDeepStrictEqual(manifest.arms, ARMS)
    || !isDeepStrictEqual(report?.limits, limits)
    || !/^[a-f0-9]{40}$/.test(report?.revision ?? '')) {
    throw new Error('Resume requires the same frozen smoke plan, source hashes, model settings and limits.');
  }
  const index = report.matchedSamples;
  if (report.status !== 'stopped' || !count(index) || index >= samples.length
    || report.stopped?.code !== 'go-no-text' || report.stopped.id !== manifest.planned[index]
    || !isDeepStrictEqual(Object.keys(report.arms ?? {}).sort(), [...ARMS].sort())) {
    throw new Error('Resume requires a stopped smoke report with a partially paired no-text target.');
  }
  const runs = Object.fromEntries(ARMS.map(arm => {
    const rows = report.arms[arm]?.rows;
    const expectedLength = arm === 'batch' ? index + 1 : index;
    if (!Array.isArray(rows) || rows.length !== expectedLength || !rows.every((row, i) => validRow(row, manifest.planned[i]))) {
      throw new Error('Saved rows must be a completed prefix and one extra batch row.');
    }
    return [arm, [...rows]];
  }));
  const resume = validateUsage(report.usage, manifest.planned, index, limits);
  const last = resume.records.at(-1);
  if (last?.id !== report.stopped.id || last.arm !== 'one-pass' || last.finish !== 'length'
    || last.outputTokens !== limits.maxOutputTokens || last.reasoningTokens !== last.outputTokens) {
    throw new Error('The terminal one-pass receipt does not establish a reasoning-length stop.');
  }
  const unresolved = { id: last.id, cards: [], outcome: 'unresolved', wallMs: last.wallMs,
    calls: [{ schemaOriginalValid: false, schemaRepairedValid: false }] };
  // Old batch checks used the wrong shape. Old original checks in both arms already applied parser repair.
  const batchAuthorChecksExcluded = runs.batch.reduce((sum, row) => sum + row.calls.length, 0);
  const onePassOriginalChecksExcluded = runs['one-pass'].reduce((sum, row) => sum + row.calls.length, 0);
  runs.batch = runs.batch.map(row => ({ ...row, calls: [] }));
  for (const arm of ['one-pass', 'one-pass-hard']) {
    runs[arm] = runs[arm].map(row => ({ ...row, calls: row.calls.map(({ schemaRepairedValid }) => ({ schemaRepairedValid })) }));
  }
  runs['one-pass'].push(unresolved);
  runs['one-pass-hard'].push({ ...unresolved, dropped: [], authoredCards: 0 });
  startComparison(samples, ARMS, runs);
  return { runs, resume, nextSample: index + 1, batchAuthorChecksExcluded, onePassOriginalChecksExcluded };
}

export async function loadResume(filename, manifest, samples, limits) {
  const path = await realpath(filename);
  const raw = await readFile(path, 'utf8');
  let report;
  try { report = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch { throw new Error('Resume expected a valid stopped JSON report.'); }
  return {
    ...resumeFrom(report, manifest, samples, limits),
    path,
    provenance: { revision: report.revision, sha256: createHash('sha256').update(raw).digest('hex'),
      carriedAttempts: report.usage.attempts, carriedShadowUsd: report.usage.shadowUsd },
  };
}

export async function claimResume(checkpoint) {
  const claim = `${checkpoint.path}.resume-claimed`;
  try { await writeFile(claim, `${checkpoint.provenance.sha256}\n`, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('This report has already been claimed for a live resume.');
    throw error;
  }
  return () => unlink(claim);
}
