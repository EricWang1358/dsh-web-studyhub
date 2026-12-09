import { appendFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const arms = ['batch', 'one-pass', 'one-pass-hard'];
const denominators = {
  precision: 'predictedSpans',
  recall: 'eligibleTargets',
  originalValidRate: 'originalSchemaChecks',
  repairedValidRate: 'repairedSchemaChecks',
  negativeRefusalRate: 'attemptedNegativeTargets',
};
const metricNames = Object.keys(denominators);
const sampleSize = 20;
const unitRate = value => Number.isFinite(value) && value >= 0 && value <= 1;

export function nightPlan(env) {
  if (env.QUALITY_NIGHTLY_ENABLED !== 'true') return {
    status: 'disabled', reason: 'Live nightly quality smoke is disabled.',
  };
  const budgetUsd = Number(env.QUALITY_NIGHTLY_BUDGET_USD);
  const requestCap = Number(env.QUALITY_NIGHTLY_REQUEST_CAP);
  let minimumRates;
  try { minimumRates = JSON.parse(env.QUALITY_NIGHTLY_MIN_RATES); } catch { /* Invalid configuration is reported below. */ }
  const missing = [];
  if (!env.OPENCODE_GO_API_KEY_2?.trim()) missing.push('QUALITY_NIGHTLY_GO_API_KEY secret');
  if (!Number.isSafeInteger(Math.floor(budgetUsd * 1e6)) || budgetUsd < 0.04096) {
    missing.push('QUALITY_NIGHTLY_BUDGET_USD (at least the $0.04096 per-request reserve)');
  }
  if (!Number.isSafeInteger(requestCap) || requestCap < 1) missing.push('QUALITY_NIGHTLY_REQUEST_CAP (positive integer)');
  if (!minimumRates || Object.keys(minimumRates).length !== metricNames.length
    || !metricNames.every(metric => unitRate(minimumRates[metric]))) {
    missing.push('QUALITY_NIGHTLY_MIN_RATES (five named rates between 0 and 1)');
  }
  if (missing.length) return { status: 'configuration-missing', reason: `Missing or invalid configuration: ${missing.join(', ')}.` };
  return { status: 'not-run', reason: 'Configuration passed. The runner has yet to publish a report.', budgetUsd, requestCap, minimumRates };
}

export function assessNight(plan, report, exitCode) {
  const measured = report?.matchedSamples;
  const base = { ...plan, runnerExitCode: exitCode, matchedSamples: Number.isSafeInteger(measured) ? measured : null };
  if (exitCode === 124) return {
    ...base, status: 'timed-out', reason: 'The live process reached its time limit. Any retained results are partial.',
  };
  if (exitCode === 137) return {
    ...base, status: 'killed', reason: 'The live process was forcefully terminated. Any retained results are partial.',
  };
  if (report?.status === 'stopped') {
    const code = /^[a-z][a-z0-9-]{0,70}$/.test(report.stopped?.code ?? '') ? report.stopped.code : 'unspecified';
    return { ...base, status: 'stopped', reason: `The runner stopped (${code}). Any retained results are partial.` };
  }
  if (exitCode !== 0 || report?.status !== 'measured') return {
    ...base, status: 'runner-failed', reason: 'The runner did not produce a complete live measurement.',
  };
  if (report.subset !== 'smoke' || measured !== sampleSize || report.planned?.length !== sampleSize
    || arms.some(arm => report.arms?.[arm]?.attempts !== sampleSize)) return {
    ...base, status: 'incomplete', reason: 'The report does not cover all 20 smoke targets in every arm.',
  };
  const receipts = report.usage?.records;
  if (!Array.isArray(receipts) || receipts.length !== report.usage.attempts || report.usage.unknownLiabilityUsd !== 0
    || receipts.some(receipt => receipt?.billingSource !== 'go')
    || !arms.slice(0, 2).every(arm => receipts.some(receipt => receipt.arm === arm))) return {
    ...base, status: 'usage-unavailable', reason: 'The report lacks complete Go usage receipts for the two live model arms.',
  };
  const results = arms.flatMap(arm => metricNames.map(metric => {
    const metrics = report.arms[arm].metrics;
    const value = metrics?.[metric];
    const count = metrics?.denominators?.[denominators[metric]];
    const minimum = plan.minimumRates[metric];
    const available = unitRate(value) && Number.isSafeInteger(count) && count > 0;
    return { arm, metric, value: available ? value : null, count: available ? count : null, minimum,
      result: !available ? 'unavailable' : value < minimum ? 'below-floor' : 'pass' };
  }));
  const fell = results.some(row => row.result === 'below-floor');
  const unavailable = results.some(row => row.result === 'unavailable');
  return {
    ...base, results, status: fell ? 'below-floor' : unavailable ? 'unavailable' : 'passed',
    reason: fell ? 'At least one arm fell below a configured floor.'
      : unavailable ? 'At least one rate could not be evaluated with its denominator.'
        : 'Each arm met every configured floor on the complete live smoke sample.',
  };
}

function markdown(record) {
  const percent = value => value === null ? 'unavailable' : `${(value * 100).toFixed(1)}%`;
  const lines = ['# Nightly citation quality smoke', '', `**Status: ${record.status}**`, '', record.reason];
  if (record.matchedSamples != null) lines.push('', `Matched smoke targets: ${record.matchedSamples}/${sampleSize}.`);
  if (record.results) {
    lines.push('', '| Arm | Metric | Result | Floor | Denominator | Gate |', '| --- | --- | ---: | ---: | ---: | --- |');
    for (const item of record.results) lines.push(
      `| ${item.arm} | ${item.metric} | ${percent(item.value)} | ${percent(item.minimum)} | ${item.count ?? 'unavailable'} | ${item.result} |`);
  }
  return lines.join('\n') + '\n';
}

async function save(directory, record) {
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'nightly.json'), JSON.stringify(record, null, 2) + '\n');
  await writeFile(join(directory, 'nightly.md'), markdown(record));
}

async function main([phase, directory, code]) {
  if (!directory || !['plan', 'report'].includes(phase)) throw new Error('Usage: nightly.mjs plan|report <directory> [runner exit code]');
  if (phase === 'plan') {
    const plan = nightPlan(process.env);
    await rm(join(directory, 'runner.json'), { force: true });
    await save(directory, plan);
    if (plan.status === 'not-run' && process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, `ready=true\nbudget_usd=${plan.budgetUsd}\nrequest_cap=${plan.requestCap}\n`);
    }
    return plan.status === 'configuration-missing' ? 1 : 0;
  }
  const plan = JSON.parse(await readFile(join(directory, 'nightly.json'), 'utf8'));
  if (plan.status !== 'not-run') throw new Error('A fresh, valid nightly plan is required.');
  let report;
  try { report = JSON.parse(await readFile(join(directory, 'runner.json'), 'utf8')); }
  catch (error) { if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error; }
  const assessed = assessNight(plan, report, Number(code));
  await save(directory, assessed);
  return assessed.status === 'passed' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
