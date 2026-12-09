import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assessNight, nightPlan } from '../evals/quality/nightly.mjs';

const fakeSecret = 'only-a-local-test-value';
const metrics = {
  precision: 0.8, recall: 0.8, originalValidRate: 0.8, repairedValidRate: 0.8, negativeRefusalRate: 0.8,
};
const enabled = {
  QUALITY_NIGHTLY_ENABLED: 'true',
  OPENCODE_GO_API_KEY_2: fakeSecret,
  QUALITY_NIGHTLY_BUDGET_USD: '0.50',
  QUALITY_NIGHTLY_REQUEST_CAP: '120',
  QUALITY_NIGHTLY_MIN_RATES: JSON.stringify(metrics),
};
const plan = nightPlan(enabled);

function measured() {
  const arm = () => ({
    attempts: 20, metrics: {
      ...metrics, denominators: {
        predictedSpans: 16, eligibleTargets: 16, originalSchemaChecks: 20,
        repairedSchemaChecks: 20, attemptedNegativeTargets: 4,
      },
    },
  });
  return { status: 'measured', subset: 'smoke', matchedSamples: 20,
    planned: Array.from({ length: 20 }, (_, i) => `fixed-${i}`),
    usage: { attempts: 2, unknownLiabilityUsd: 0,
      records: [{ arm: 'batch', billingSource: 'go' }, { arm: 'one-pass', billingSource: 'go' }] },
    arms: { batch: arm(), 'one-pass': arm(), 'one-pass-hard': arm() } };
}

test('nightly passes a full measured smoke at the floor and fails a measured regression', () => {
  const report = measured();
  const ok = assessNight(plan, report, 0);
  assert.equal(ok.status, 'passed');
  assert.equal(ok.results.length, 15);
  report.arms['one-pass'].metrics.precision = 0;
  const failed = assessNight(plan, report, 0);
  assert.equal(failed.status, 'below-floor');
  assert.deepEqual(failed.results.filter(item => item.result !== 'pass'), [{
    arm: 'one-pass', metric: 'precision', value: 0, count: 16, minimum: 0.8, result: 'below-floor',
  }]);
});

test('missing rates or denominators, stopped calls and incomplete runs cannot pass the nightly gate', () => {
  const report = measured();
  report.arms.batch.metrics.precision = null;
  report.arms.batch.metrics.denominators.attemptedNegativeTargets = 0;
  const unknown = assessNight(plan, report, 0);
  assert.equal(unknown.status, 'unavailable');
  assert.deepEqual(unknown.results.filter(item => item.result === 'unavailable').map(item => item.metric),
    ['precision', 'negativeRefusalRate']);
  assert.equal(assessNight(plan, { ...report, matchedSamples: 19 }, 0).status, 'incomplete');
  assert.equal(assessNight(plan, { ...report, usage: { ...report.usage, attempts: 3 } }, 0).status, 'usage-unavailable');
  assert.equal(assessNight(plan, { ...report, status: 'stopped', stopped: { code: 'budget-stop' } }, 2).status, 'stopped');
  assert.equal(assessNight(plan, { ...report, status: 'stopped' }, 124).status, 'timed-out');
  assert.equal(assessNight(plan, { ...report, status: 'stopped' }, 137).status, 'killed');
  assert.equal(assessNight(plan, undefined, 1).status, 'runner-failed');
  assert.equal(assessNight(plan, { ...report, status: 'dry-run' }, 0).status, 'runner-failed');
});

test('nightly workflow commands archive status without secrets and restart only with a fresh plan', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'citation-nightly-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../evals/quality/nightly.mjs', import.meta.url));
  const status = async () => JSON.parse(await readFile(join(directory, 'nightly.json'), 'utf8'));
  const output = join(directory, 'outputs');
  const base = { ...process.env, QUALITY_NIGHTLY_ENABLED: 'false', OPENCODE_GO_API_KEY_2: '', GITHUB_OUTPUT: output };
  const cli = (phase, env, ...args) => spawnSync(process.execPath, [script, phase, directory, ...args], { env, encoding: 'utf8' });

  assert.equal(cli('plan', base).status, 0);
  assert.equal((await status()).status, 'disabled');
  await assert.rejects(readFile(output, 'utf8'), { code: 'ENOENT' });
  const missing = cli('plan', { ...base, ...enabled, OPENCODE_GO_API_KEY_2: '', QUALITY_NIGHTLY_MIN_RATES: 'null' });
  assert.equal(missing.status, 1);
  assert.match((await status()).reason, /QUALITY_NIGHTLY_GO_API_KEY secret.*QUALITY_NIGHTLY_MIN_RATES/);
  const invalid = cli('plan', { ...base, ...enabled, QUALITY_NIGHTLY_BUDGET_USD: '0.001', QUALITY_NIGHTLY_REQUEST_CAP: '2.5' });
  assert.equal(invalid.status, 1);
  assert.match((await status()).reason, /QUALITY_NIGHTLY_BUDGET_USD.*QUALITY_NIGHTLY_REQUEST_CAP/);

  const active = { ...base, ...enabled };
  assert.equal(cli('plan', active).status, 0);
  assert.equal((await status()).status, 'not-run');
  assert.match(await readFile(output, 'utf8'), /ready=true\nbudget_usd=0.5\nrequest_cap=120/);
  const raw = join(directory, 'runner.json');
  await writeFile(raw, '{"partial":');
  assert.equal(cli('report', base, '124').status, 1);
  assert.equal((await status()).status, 'timed-out');
  assert.equal(cli('report', base, '0').status, 1);
  const rawReport = JSON.stringify(measured());
  assert.equal(cli('plan', active).status, 0);
  await assert.rejects(readFile(raw, 'utf8'), { code: 'ENOENT' });
  await writeFile(raw, rawReport);
  assert.equal(cli('report', base, '0').status, 0);
  assert.equal((await status()).status, 'passed');
  assert.equal(await readFile(raw, 'utf8'), rawReport);
  assert.doesNotMatch(await readFile(join(directory, 'nightly.json'), 'utf8'), /only-a-local-test-value/);
  assert.match(await readFile(join(directory, 'nightly.md'), 'utf8'), /one-pass-hard.*negativeRefusalRate.*80.0%.*4.*pass/);
});
