import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { noBash, runStep } from './helpers/workflow-step.mjs';

/* The desktop release took 23 minutes for 5.5.0: its checks, installers and retrieval bundle ran one after the other, and
   5.4.1, 5.4.2 and 5.5.0 each compiled every Rust dependency again. A cache saved by a tag run can be read by that tag alone,
   so the three releases saved about 1 GB each under one and the same name, and none could read another's. Nothing said so:
   a missed cache only makes the run slower. */

const root = fileURLToPath(new URL('../', import.meta.url));
const workflow = name => parse(readFileSync(join(root, '.github', 'workflows', name), 'utf8'));
const release = workflow('release-desktop.yml');
const warm = workflow('desktop-rust-cache.yml');
const verify = workflow('verify.yml');
const stepsUsing = (flow, action) => Object.entries(flow.jobs)
  .flatMap(([jobName, job]) => (job.steps ?? []).map(step => ({ jobName, job, step })))
  .filter(({ step }) => String(step.uses || '').startsWith(`${action}@`));
const runsOf = job => job.steps.map(step => String(step.run || '')).join('\n');
const cacheKeys = flow => stepsUsing(flow, 'Swatinem/rust-cache').map(({ step }) => step.with['shared-key']).sort();
const jobWithCache = (flow, key) => stepsUsing(flow, 'Swatinem/rust-cache').find(({ step }) => step.with['shared-key'] === key).job;

test('PR smoke, release and cache warm-up build with one exact Rust version', () => {
  const versions = [release, warm, verify].flatMap(flow => stepsUsing(flow, 'dtolnay/rust-toolchain').map(({ step }) => step.with?.toolchain));
  assert.equal(versions.length, 5);
  for (const version of versions) assert.match(String(version), /^\d+\.\d+\.\d+$/, 'a moving "stable" renames the cache without notice');
  assert.equal(new Set(versions).size, 1, `one version across desktop workflows, found ${versions.join(', ')}`);
});

test('every cache the release reads is one the warm-up writes, under the same name', () => {
  assert.deepEqual(cacheKeys(release), ['desktop-release', 'desktop-verify']);
  assert.deepEqual(cacheKeys(warm), cacheKeys(release));
  for (const key of cacheKeys(release)) {
    const reader = jobWithCache(release, key), writer = jobWithCache(warm, key);
    assert.equal(writer['runs-on'], reader['runs-on'], `${key}: the runner system is part of the cache name`);
    // Every other input (prefix-key, env-vars, workspaces, …) goes into the name or into what is saved.
    const inputs = job => {
      const { 'save-if': saveIf, ...rest } = job.steps.find(step => String(step.uses || '').startsWith('Swatinem/rust-cache@')).with;
      return rest;
    };
    assert.deepEqual(inputs(writer), inputs(reader), key);
  }
  // The cache action also names the cache after these variables, so one set on only one side would split the two.
  const named = /^(CARGO|CC|CFLAGS|CXX|CMAKE|RUST)/;
  for (const flow of [release, warm]) {
    for (const env of [flow.env, ...Object.values(flow.jobs).map(job => job.env)]) {
      assert.deepEqual(Object.keys(env || {}).filter(name => named.test(name)), []);
    }
  }
});

const PIN_STEP = 'Keep only the pinned Rust toolchain';

test('before the cache is named, every toolchain but the pinned one is removed', { skip: noBash }, t => {
  // The cache action puts the version of every installed toolchain into the cache name, the runner image's own stable too
  // (that image carried 1.100.0 beside the pinned 1.100.1). A newer image would rename the cache and every release would miss it.
  const scripts = new Set();
  for (const { jobName, job, step } of [release, warm].flatMap(flow => stepsUsing(flow, 'Swatinem/rust-cache'))) {
    const toolchainAt = job.steps.findIndex(other => String(other.uses || '').startsWith('dtolnay/rust-toolchain@'));
    const pinAt = job.steps.findIndex(other => other.name === PIN_STEP);
    assert.ok(toolchainAt >= 0 && pinAt > toolchainAt && pinAt < job.steps.indexOf(step), `${jobName}: after the install, before the cache`);
    assert.equal(job.steps[pinAt].if, undefined, jobName);
    assert.equal(job.steps[pinAt].shell, 'bash', jobName);
    assert.equal(job.steps[pinAt].env.KEEP, `\${{ steps.${job.steps[toolchainAt].id}.outputs.name }}`, jobName);
    scripts.add(job.steps[pinAt].run);
  }
  assert.equal(scripts.size, 1, 'the same script in all four jobs');

  // Run it against a stand-in rustup that lists what it is told to and records every other call.
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-rustup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const calls = join(dir, 'calls.txt');
  writeFileSync(join(dir, 'rustup'), '#!/bin/sh\nif [ "$1 $2" = "toolchain list" ]; then printf \'%s\\r\\n\' $INSTALLED; else echo "$@" >> "$CALLS"; fi\n');
  chmodSync(join(dir, 'rustup'), 0o755);
  const run = (installed, keep = '1.100.1') => {
    rmSync(calls, { force: true });
    const result = runStep([...scripts][0], { PATH: `${dir}${delimiter}${process.env.PATH}`, CALLS: calls, INSTALLED: installed, KEEP: keep });
    return { ...result, calls: existsSync(calls) ? readFileSync(calls, 'utf8').trim().split(/\r?\n/) : [] };
  };
  const pinned = '1.100.1-x86_64-pc-windows-msvc';
  const image = run(`stable-x86_64-pc-windows-msvc 1.100.10-x86_64-pc-windows-msvc ${pinned}`);
  assert.equal(image.code, 0, image.out);
  assert.deepEqual(image.calls, ['toolchain uninstall stable-x86_64-pc-windows-msvc', 'toolchain uninstall 1.100.10-x86_64-pc-windows-msvc']);
  const alone = run(pinned);
  assert.equal(alone.code, 0, `nothing else installed is not a failure: ${alone.out}`);
  assert.deepEqual(alone.calls, []);
  const unnamed = run(`stable-x86_64-pc-windows-msvc ${pinned}`, '');
  assert.notEqual(unnamed.code, 0, 'without a name to keep it removes nothing and says so');
  assert.deepEqual(unnamed.calls, []);
});

test('a release run only reads the cache; the warm-up saves it from main alone', () => {
  for (const { jobName, step } of stepsUsing(release, 'Swatinem/rust-cache')) {
    assert.equal(step.with['save-if'], false, `release-desktop.yml › ${jobName} saves nothing`);
  }
  for (const { jobName, step } of stepsUsing(warm, 'Swatinem/rust-cache')) {
    assert.equal(step.with['save-if'], "${{ github.ref == 'refs/heads/main' }}", `desktop-rust-cache.yml › ${jobName}`);
  }
});

test('the warm-up runs when the Rust inputs change, and often enough that the cache is not dropped', () => {
  assert.deepEqual(warm.on.push.branches, ['main']);
  for (const path of [
    'packages/studyhub-desktop/src-tauri/Cargo.lock',
    'packages/studyhub-desktop/src-tauri/Cargo.toml',
    '.github/workflows/desktop-rust-cache.yml',
  ]) assert.ok(warm.on.push.paths.includes(path), path);
  // GitHub drops a cache that nothing has read for 7 days. The weekday field lists the days; the longest wait between two must be shorter.
  const [, , dayOfMonth, month, weekdays] = warm.on.schedule[0].cron.split(' ');
  assert.deepEqual([dayOfMonth, month], ['*', '*']);
  const days = weekdays.split(',').map(Number).sort((a, b) => a - b);
  const gaps = days.map((day, at) => (at + 1 < days.length ? days[at + 1] - day : days[0] + 7 - day));
  assert.ok(Math.max(...gaps) <= 5, `longest gap is ${Math.max(...gaps)} days`);
});

test('the warm-up compiles the profiles the release compiles', () => {
  const verify = runsOf(jobWithCache(warm, 'desktop-verify'));
  assert.match(verify, /cargo clippy --all-targets/);
  assert.match(verify, /cargo test --no-run/);
  assert.match(runsOf(jobWithCache(release, 'desktop-verify')), /cargo clippy --all-targets[\s\S]*cargo test/);
  // `tauri build`, not `cargo build --release`: it turns on features a plain cargo build leaves off.
  assert.match(runsOf(jobWithCache(warm, 'desktop-release')), /npx tauri build --no-bundle/);
  assert.match(runsOf(jobWithCache(release, 'desktop-release')), /npx tauri build(?! --no-bundle)/);
});

test('a release build that misses the cache says so on the run page', () => {
  for (const { jobName, job, step } of stepsUsing(release, 'Swatinem/rust-cache')) {
    assert.ok(step.id, `${jobName}: the cache step has an id`);
    const report = job.steps.find(other => String(other.if || '').includes(`steps.${step.id}.outputs.cache-hit != 'true'`));
    assert.match(String(report?.run), /::warning::/, jobName);
  }
});

test('a failing command fails its step, also when a later command in it passes', () => {
  // GitHub runs a PowerShell step as one script and reports only the last command's exit code, so a failed `cargo clippy`
  // or `npm run lint` followed by a passing command left the release check green. bash stops at the first failure.
  const tool = /^\s*(cargo|npm|npx|node)\b/;
  let multiCommandSteps = 0;
  for (const [name, flow] of [['release-desktop.yml', release], ['desktop-rust-cache.yml', warm]]) {
    for (const job of Object.values(flow.jobs)) {
      for (const step of job.steps) {
        if (String(step.run || '').split(/\n|;/).filter(line => tool.test(line)).length < 2) continue;
        multiCommandSteps += 1;
        assert.equal(step.shell, 'bash', `${name} › ${step.name}`);
      }
    }
  }
  assert.ok(multiCommandSteps >= 4, `the rule is exercised (${multiCommandSteps} steps)`);
});
