import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { cssFiles } from '../scripts/qa/css-tools.mjs';
import { checkStructure, optionsOf } from '../scripts/qa/css-layers.mjs';
import { noBash, runStep } from './helpers/workflow-step.mjs';

/* The CI gates decide whether a main-product change may merge. StudyHub Spring is a beta experiment, so its workflow may block only
   changes to Spring itself, and a release of the main product must never build Spring installers. These tests run the workflow's own
   shell steps (as GitHub's `bash -e` does) and evaluate its own release condition. */

const root = fileURLToPath(new URL('../', import.meta.url));
const workflow = name => parse(readFileSync(join(root, '.github', 'workflows', name), 'utf8'));
const verify = workflow('verify.yml');
const browserSmoke = workflow('browser-smoke.yml');
const spring = workflow('spring-platform.yml');

const gateStep = verify.jobs.verify.steps.find(step => step.name === 'Lint and every test shard passed');
const passingPullRequest = {
  EVENT: 'pull_request', SCOPE: 'success', ROUTE: 'full', LINT: 'success', TEST: 'success', TEST_WIN: 'skipped', WIN_SMOKE: 'success', TUI_TEST: 'success',
  DESKTOP_NATIVE: 'false', DESKTOP_SMOKE: 'skipped',
  TUI_WIN_SMOKE: 'success', BROWSER: 'success', SPRING: 'success', SPRING_REQUIRED: 'false',
};

test('the verify gate reads whether Spring blocks this change from the Spring workflow itself', () => {
  assert.equal(gateStep.env.SPRING_REQUIRED, '${{ needs.spring.outputs.required }}');
  assert.equal(spring.on.workflow_call.outputs.required.value, '${{ jobs.inputs.outputs.required }}');
  assert.equal(spring.jobs.inputs.outputs.required, '${{ steps.changes.outputs.required }}');
});

test('a failing Spring run is reported but does not fail verify for a change outside Spring', { skip: noBash }, () => {
  const result = runStep(gateStep.run, { ...passingPullRequest, SPRING: 'failure', SPRING_REQUIRED: 'false' });
  assert.equal(result.code, 0, result.out);
  assert.match(result.out, /::warning title=StudyHub Spring/);
  assert.equal(runStep(gateStep.run, { ...passingPullRequest, SPRING: 'cancelled', SPRING_REQUIRED: 'false' }).code, 0);
});

test('Spring blocks verify when the change touches Spring, or when the Spring workflow could not say', { skip: noBash }, () => {
  assert.notEqual(runStep(gateStep.run, { ...passingPullRequest, SPRING: 'failure', SPRING_REQUIRED: 'true' }).code, 0);
  assert.notEqual(runStep(gateStep.run, { ...passingPullRequest, SPRING: 'failure', SPRING_REQUIRED: '' }).code, 0);
  assert.equal(runStep(gateStep.run, { ...passingPullRequest, SPRING: 'success', SPRING_REQUIRED: 'true' }).code, 0);
});

test('the main-product jobs, the Linux browser job included, still block verify', { skip: noBash }, () => {
  assert.equal(runStep(gateStep.run, passingPullRequest).code, 0);
  for (const failed of ['LINT', 'TEST', 'TUI_TEST', 'BROWSER', 'WIN_SMOKE', 'TUI_WIN_SMOKE']) {
    assert.notEqual(runStep(gateStep.run, { ...passingPullRequest, [failed]: 'failure' }).code, 0, failed);
  }
  const mainPush = { ...passingPullRequest, EVENT: 'push', TEST_WIN: 'success', WIN_SMOKE: 'skipped', TUI_WIN_SMOKE: 'skipped' };
  assert.equal(runStep(gateStep.run, mainPush).code, 0);
  assert.notEqual(runStep(gateStep.run, { ...mainPush, TEST_WIN: 'failure' }).code, 0);
});

test('scoped verification requires the selected host checks and accepts only the intended skips', { skip: noBash }, () => {
  const scoped = {
    ...passingPullRequest, ROUTE: 'tui', TEST: 'skipped', WIN_SMOKE: 'skipped', BROWSER: 'skipped', SPRING: 'skipped', SPRING_REQUIRED: '',
  };
  const green = runStep(gateStep.run, scoped);
  assert.equal(green.code, 0, green.out);
  for (const job of ['SCOPE', 'LINT', 'TUI_TEST', 'TUI_WIN_SMOKE']) {
    for (const status of ['failure', 'cancelled', 'skipped']) {
      assert.notEqual(runStep(gateStep.run, { ...scoped, [job]: status }).code, 0, `${job}: ${status}`);
    }
  }
  for (const job of ['TEST', 'TEST_WIN', 'WIN_SMOKE', 'BROWSER', 'SPRING']) {
    assert.notEqual(runStep(gateStep.run, { ...scoped, [job]: 'failure' }).code, 0, job);
  }
  assert.notEqual(runStep(gateStep.run, { ...scoped, EVENT: 'push' }).code, 0, 'pushes cannot use the TUI-only route');
  assert.notEqual(runStep(gateStep.run, { ...passingPullRequest, ROUTE: '' }).code, 0, 'a missing decision cannot pass');
  assert.notEqual(runStep(gateStep.run, { ...scoped, ROUTE: 'full' }).code, 0, 'skips cannot pass full verification');

  const dsh = { ...scoped, ROUTE: 'dsh', TUI_TEST: 'skipped', TUI_WIN_SMOKE: 'skipped', BROWSER: 'success' };
  const uiCss = { ...dsh, ROUTE: 'ui-css' };
  const springOnly = { ...scoped, ROUTE: 'spring', TUI_TEST: 'skipped', TUI_WIN_SMOKE: 'skipped', SPRING: 'success', SPRING_REQUIRED: 'true' };
  const changelogOnly = { ...scoped, ROUTE: 'changelog', TUI_TEST: 'skipped', TUI_WIN_SMOKE: 'skipped' };
  const docsOnly = { ...changelogOnly, ROUTE: 'docs' };
  const desktop = { ...dsh, ROUTE: 'desktop', LINT: 'skipped', BROWSER: 'skipped', DESKTOP_NATIVE: 'true', DESKTOP_SMOKE: 'success' };
  const mixed = { ...passingPullRequest, DESKTOP_NATIVE: 'true', DESKTOP_SMOKE: 'success' };
  for (const [selected, jobs] of [
    [dsh, ['LINT', 'BROWSER']],
    [uiCss, ['LINT', 'BROWSER']],
    [springOnly, ['LINT', 'SPRING']],
    [changelogOnly, ['LINT']],
    [docsOnly, ['LINT']],
    [desktop, ['DESKTOP_SMOKE']],
    [mixed, ['DESKTOP_SMOKE']],
  ]) {
    assert.equal(runStep(gateStep.run, selected).code, 0, selected.ROUTE);
    for (const job of jobs) {
      for (const status of ['failure', 'cancelled', 'skipped']) {
        assert.notEqual(runStep(gateStep.run, { ...selected, [job]: status }).code, 0, `${selected.ROUTE}: ${job} ${status}`);
      }
    }
  }
  assert.notEqual(runStep(gateStep.run, { ...springOnly, SPRING: 'failure', SPRING_REQUIRED: 'false' }).code, 0, 'Spring failure blocks route=spring regardless of SPRING_REQUIRED');
  assert.notEqual(runStep(gateStep.run, { ...springOnly, EVENT: 'push' }).code, 0, 'pushes cannot use the spring-only route');
  assert.notEqual(runStep(gateStep.run, { ...changelogOnly, EVENT: 'push' }).code, 0, 'pushes cannot use the changelog-only route');
  for (const skippedJob of ['TEST', 'TEST_WIN', 'WIN_SMOKE', 'TUI_TEST', 'TUI_WIN_SMOKE', 'BROWSER', 'DESKTOP_SMOKE']) {
    assert.notEqual(runStep(gateStep.run, { ...springOnly, [skippedJob]: 'failure' }).code, 0, `spring: ${skippedJob}`);
    assert.notEqual(runStep(gateStep.run, { ...changelogOnly, [skippedJob]: 'failure' }).code, 0, `changelog: ${skippedJob}`);
  }
  assert.notEqual(runStep(gateStep.run, { ...changelogOnly, SPRING: 'failure' }).code, 0, 'changelog: SPRING');
  assert.notEqual(runStep(gateStep.run, { ...docsOnly, EVENT: 'push' }).code, 0, 'pushes cannot use the docs route');
  for (const job of ['TEST', 'TEST_WIN', 'WIN_SMOKE', 'TUI_TEST', 'TUI_WIN_SMOKE', 'BROWSER', 'SPRING', 'DESKTOP_SMOKE']) {
    assert.notEqual(runStep(gateStep.run, { ...docsOnly, [job]: 'failure' }).code, 0, `docs: ${job}`);
  }
  assert.notEqual(runStep(gateStep.run, { ...uiCss, EVENT: 'push' }).code, 0, 'main still requires full verification');
  assert.notEqual(runStep(gateStep.run, { ...uiCss, TUI_TEST: 'failure' }).code, 0, 'a failed job cannot count as a skip');
  assert.notEqual(runStep(gateStep.run, { ...desktop, LINT: 'success' }).code, 0, 'the Linux lint job must be skipped on native-only PRs');
  assert.notEqual(runStep(gateStep.run, { ...desktop, DESKTOP_NATIVE: 'false', DESKTOP_SMOKE: 'skipped' }).code, 0);
});

test('GitHub schedules only the expected jobs for scoped PRs and keeps the full main run', () => {
  const activeJobs = (route, native, event = 'pull_request') => {
    const needs = { scope: { outputs: { route, desktop_native: String(native) } } };
    const github = { event_name: event };
    return Object.entries(verify.jobs).filter(([name, job]) => {
      if (name === 'scope' || name === 'verify') return false;
      return !job.if || new Function('needs', 'github', `return Boolean(${job.if});`)(needs, github);
    }).map(([name]) => name).sort();
  };
  assert.deepEqual(activeJobs('ui-css', false), ['browser', 'lint']);
  assert.deepEqual(activeJobs('desktop', true), ['desktop-smoke']);
  assert.equal(verify.jobs['desktop-smoke']['runs-on'], 'windows-latest');
  assert.deepEqual(activeJobs('dsh', false), ['browser', 'lint']);
  assert.deepEqual(activeJobs('tui', false), ['lint', 'tui-test', 'tui-windows-smoke']);
  assert.deepEqual(activeJobs('spring', false), ['lint', 'spring']);
  assert.deepEqual(activeJobs('changelog', false), ['lint']);
  assert.deepEqual(activeJobs('docs', false), ['lint']);
  assert.deepEqual(activeJobs('full', true), [
    'browser', 'desktop-smoke', 'lint', 'spring', 'test', 'tui-test', 'tui-windows-smoke', 'windows-smoke',
  ]);
  assert.deepEqual(activeJobs('full', false, 'push'), ['browser', 'lint', 'spring', 'test', 'test-windows', 'tui-test']);
});

test('the main push wait holds the matrices and exposes only a verified ancestor', { skip: noBash }, t => {
  const step = verify.jobs.scope.steps.find(candidate => candidate.id === 'main-base');
  assert.equal(evalWorkflowIf(step.if, { route: 'full', event: 'push' }), true);
  assert.equal(evalWorkflowIf(step.if, { route: 'full' }), false);
  assert.equal(verify.concurrency['cancel-in-progress'], true);
  for (const [name, job] of Object.entries(verify.jobs)) {
    if (name !== 'scope') assert.ok([job.needs].flat().includes('scope'), `${name} waits for scope`);
  }
  assert.equal(verify.jobs.spring.with.main_base, '${{ needs.scope.outputs.main_base }}');
  assert.equal(verify.jobs.scope.outputs.main_base, '${{ steps.main-base.outputs.base }}');
  const controlsStep = verify.jobs.lint.steps.find(item => item.name?.startsWith('Prove changed regression tests'));
  assert.equal(controlsStep.env.BASE_SHA, '${{ github.event.pull_request.base.sha || needs.scope.outputs.main_base }}');

  const { runChanges } = changeRepo(t);
  const previous = 'a'.repeat(40);
  const current = 'b'.repeat(40);
  const mock = `
sleep() { test "$1" = 90 && echo window-ended; }
timeout() { test "$1" = 15s; shift; "$@"; }
gh() {
  case "$2" in
    'repos/owner/repo/actions/workflows/verify.yml/runs?branch=main&event=push&status=success&per_page=1')
      printf '%s\\n' "$PREVIOUS" ;;
    'repos/owner/repo/compare/${previous}...${current}?per_page=1')
      test "$COMPARISON" != unavailable || return 1
      printf '%s\\n' "$COMPARISON" ;;
    *) return 2 ;;
  esac
}
`;
  const stepWithMocks = { run: mock + step.run };
  const env = { GITHUB_REPOSITORY: 'owner/repo', GITHUB_SHA: current, PREVIOUS: previous };
  assert.deepEqual(runChanges(stepWithMocks, { ...env, COMPARISON: 'ahead' }), { base: previous });
  assert.deepEqual(runChanges(stepWithMocks, { ...env, COMPARISON: 'identical' }), { base: previous });
  for (const comparison of ['behind', 'diverged', 'unavailable']) {
    assert.deepEqual(runChanges(stepWithMocks, { ...env, COMPARISON: comparison }), { base: '' });
  }
  assert.deepEqual(runChanges(stepWithMocks, { ...env, PREVIOUS: '', COMPARISON: 'ahead' }), { base: '' });
  const stopped = runStep(mock + '\nsleep() { return 130; }\n' + step.run, env);
  assert.equal(stopped.code, 130);
  assert.equal(stopped.out, '', 'a cancelled wait must not reach the API or publish a base');
});

test('the workflow wall time, queueing included, is reported and never fails verify', { skip: noBash }, t => {
  const step = verify.jobs.verify.steps.find(candidate => candidate.name?.startsWith('Measure workflow wall time'));
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-wall-time-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const fakeGh = join(bin, 'gh');
  writeFileSync(fakeGh, '#!/bin/sh\n[ -n "$FAKE_GH_FAIL" ] && exit 1\necho "$FAKE_STARTED"\n');
  chmodSync(fakeGh, 0o755);
  const summary = join(dir, 'summary.md');
  const env = {
    PATH: `${bin}${delimiter}${process.env.PATH}`, GITHUB_STEP_SUMMARY: summary,
    GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', GH_TOKEN: 'unused',
  };

  const slow = runStep(step.run, { ...env, FAKE_STARTED: new Date(Date.now() - 3600_000).toISOString() });
  assert.equal(slow.code, 0, slow.out);
  assert.match(slow.out, /::warning title=Workflow wall time::/);
  assert.match(readFileSync(summary, 'utf8'), /\b36\d\ds\b/);

  const fast = runStep(step.run, { ...env, FAKE_STARTED: new Date(Date.now() - 60_000).toISOString() });
  assert.equal(fast.code, 0, fast.out);
  assert.doesNotMatch(fast.out, /::warning/);

  const unreadable = runStep(step.run, { ...env, FAKE_GH_FAIL: '1' });
  assert.equal(unreadable.code, 0, unreadable.out);
  assert.match(unreadable.out, /::warning title=Workflow wall time::/);
});

function changeRepo(t) {
  const repo = mkdtempSync(join(tmpdir(), 'studyhub-ci-changes-'));
  t.after(() => rmSync(repo, { recursive: true, force: true, maxRetries: 3 }));
  const git = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: repo, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const put = (file, text) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
  };
  git('init', '-q');
  const runChanges = (step, env) => {
    const output = join(repo, '.git', 'workflow-output');
    writeFileSync(output, '');
    const result = runStep(step.run, { ...env, GITHUB_OUTPUT: output }, repo);
    assert.equal(result.code, 0, result.out);
    return Object.fromEntries(readFileSync(output, 'utf8').trim().split(/\r?\n/).map(line => line.split('=')));
  };
  return { git, put, runChanges };
}

test('the tested merge tree must stay within one fast route to skip the full checks', { skip: noBash }, t => {
  const step = verify.jobs.scope.steps.find(candidate => candidate.id === 'changes');
  const { git, put, runChanges } = changeRepo(t);
  const tui = 'packages/studyhub-tui/src/app.tsx';
  const shared = 'packages/studyhub-desktop/adapter.mjs';
  const workflowFile = '.github/workflows/verify.yml';
  const similarPath = 'packages/studyhub-tui-other/readme.md';
  const desktop = 'packages/studyhub-desktop/src-tauri/src/lib.rs';
  const dsh = 'ui/host/workspace.jsx';
  const sharedUi = 'ui/host/StudyBoundary.jsx';
  const newHostPath = 'ui/host/new-adapter.js';
  const styles = ['ui/review-results.css', 'ui/wrongbook.css'];
  const sharedUiInputs = ['ui/base.css', 'ui/mastery-terms.js', 'ui/review/QuestionRun.jsx', 'ui/locales/en.json'];
  const springFile = 'packages/studyhub-spring/pom.xml';
  const springEslint = 'packages/studyhub-spring/eslint.config.js';
  const springSimilar = 'packages/studyhub-spring-other/readme.md';
  const libFile = 'lib/service.js';
  const docs = ['README.md', 'README.zh-CN.md', 'docs/engineering-highlights.md', 'docs/engineering-hardening-evidence.md'];
  const changelogEn = 'changes/unreleased/demo-change.en.md';
  const changelogZh = 'changes/unreleased/demo-change.zh-CN.md';
  for (const file of [
    tui, shared, workflowFile, similarPath, desktop, dsh, 'cordis.patch.yml', sharedUi,
    ...styles, ...sharedUiInputs, springFile, springEslint, springSimilar, libFile, ...docs, changelogEn, changelogZh, 'changes/README.md',
  ]) put(file, 'v1\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  const detect = (event = 'pull_request', baseSha = base) => runChanges(step, { EVENT: event, BASE: baseSha });
  const merge = change => {
    git('checkout', '-q', '-B', 'topic', base);
    change();
    git('add', '-A');
    git('commit', '-qm', 'topic', '--allow-empty');
    git('checkout', '-q', '--detach', base);
    git('merge', '-q', '--no-ff', '--no-edit', 'topic');
  };

  merge(() => put(tui, 'v2\n'));
  const full = { route: 'full', desktop_native: 'false' };
  const fullWithDesktop = { route: 'full', desktop_native: 'true' };
  const tuiOnly = { route: 'tui', desktop_native: 'false' };
  assert.deepEqual(detect(), tuiOnly);
  assert.deepEqual(detect('push'), full);
  assert.deepEqual(detect('pull_request', ''), fullWithDesktop);
  assert.deepEqual(detect('pull_request', git('rev-parse', 'HEAD^2')), fullWithDesktop, 'a different parent cannot define the scope');
  merge(() => git('rm', tui));
  assert.deepEqual(detect(), tuiOnly, 'deleting a TUI file is still TUI-only');
  for (const other of [shared, workflowFile, similarPath]) {
    merge(() => {
      put(tui, 'v2\n');
      put(other, 'v2\n');
    });
    assert.deepEqual(detect(), full, other);
  }
  merge(() => git('mv', shared, 'packages/studyhub-tui/src/adapter.mjs'));
  assert.deepEqual(detect(), full, 'a move into TUI also changes its origin outside TUI');
  merge(() => put(desktop, 'v2\n'));
  assert.deepEqual(detect(), { route: 'desktop', desktop_native: 'true' });
  merge(() => {
    put(desktop, 'v2\n');
    put(tui, 'v2\n');
  });
  assert.deepEqual(detect(), fullWithDesktop, 'mixed PRs still require the changed native shell check');
  merge(() => {
    put(dsh, 'v2\n');
    put('cordis.patch.yml', 'v2\n');
  });
  assert.deepEqual(detect(), { route: 'dsh', desktop_native: 'false' });
  for (const other of [sharedUi, newHostPath]) {
    merge(() => {
      put(dsh, 'v2\n');
      put(other, 'v2\n');
    });
    assert.deepEqual(detect(), full, other);
  }
  merge(() => {
    for (const style of styles) put(style, 'v2\n');
  });
  assert.deepEqual(detect(), { route: 'ui-css', desktop_native: 'false' });
  assert.deepEqual(detect('push'), full, 'main does not take the CSS route');
  for (const other of [...sharedUiInputs, tui, dsh, workflowFile]) {
    merge(() => {
      put(styles[0], 'v2\n');
      put(other, 'v2\n');
    });
    assert.deepEqual(detect(), full, other);
  }
  merge(() => git('mv', styles[0], 'ui/review-results-copy.css'));
  assert.deepEqual(detect(), full, 'a rename keeps both paths in the decision');
  merge(() => {
    put(styles[1], 'v2\n');
    put(desktop, 'v2\n');
  });
  assert.deepEqual(detect(), fullWithDesktop, 'mixed Windows and CSS still include native smoke');

  // Changelog fragments alone take the changelog route; paired with any single fast route they preserve it.
  const changelogOnly = { route: 'changelog', desktop_native: 'false' };
  const springOnly = { route: 'spring', desktop_native: 'false' };
  merge(() => {
    put(changelogEn, 'v2\n');
    put(changelogZh, 'v2\n');
  });
  assert.deepEqual(detect(), changelogOnly);
  assert.deepEqual(detect('push'), full, 'push to main never takes the changelog route');
  merge(() => git('rm', changelogEn));
  assert.deepEqual(detect(), changelogOnly, 'deleting a changelog fragment still routes to changelog');
  for (const [label, file, expected] of [
    ['tui + changelog', tui, tuiOnly],
    ['desktop + changelog', desktop, { route: 'desktop', desktop_native: 'true' }],
    ['dsh + changelog', dsh, { route: 'dsh', desktop_native: 'false' }],
    ['ui-css + changelog', styles[0], { route: 'ui-css', desktop_native: 'false' }],
    ['spring + changelog', springFile, springOnly],
  ]) {
    merge(() => {
      put(changelogEn, 'v2\n');
      put(changelogZh, 'v2\n');
      put(file, 'v2\n');
    });
    assert.deepEqual(detect(), expected, label);
  }

  const docsOnly = { route: 'docs', desktop_native: 'false' };
  merge(() => {
    for (const file of [...docs, changelogEn]) put(file, 'v2\n');
  });
  assert.deepEqual(detect(), docsOnly, 'the documented paths and companion fragment take the docs route');
  assert.deepEqual(detect('push'), full, 'main verifies the complete tree');
  for (const file of [libFile, 'docs/install.md', 'docs/engineering-highlights-copy.md', 'docs/test-audit-baseline.json']) {
    merge(() => {
      put(docs[0], 'v2\n');
      put(file, 'v2\n');
    });
    assert.deepEqual(detect(), full, file);
  }
  merge(() => git('rm', docs[0]));
  assert.deepEqual(detect(), full, 'removing a checked document needs full verification');

  // Spring-only PRs take route=spring; boundary files, subdirectories, non-md fragments, and mixed PRs escalate to full.
  merge(() => put(springFile, 'v2\n'));
  assert.deepEqual(detect(), springOnly);
  assert.deepEqual(detect('push'), full, 'push to main never takes the spring route');
  merge(() => git('rm', springFile));
  assert.deepEqual(detect(), springOnly, 'deleting a Spring file is still Spring-only');
  for (const [label, change] of [
    ['spring eslint boundary', () => put(springEslint, 'v2\n')],
    ['similar spring prefix', () => put(springSimilar, 'v2\n')],
    ['spring + lib', () => { put(springFile, 'v2\n'); put(libFile, 'v2\n'); }],
    ['spring + tui', () => { put(springFile, 'v2\n'); put(tui, 'v2\n'); }],
    ['changelog + lib', () => { put(changelogEn, 'v2\n'); put(libFile, 'v2\n'); }],
    ['changelog + verify.yml', () => { put(changelogEn, 'v2\n'); put(workflowFile, 'v2\n'); }],
    ['changelog nested subdir', () => put('changes/unreleased/nested/bad.en.md', 'v2\n')],
    ['changelog non-md file', () => put('changes/unreleased/notes.txt', 'v2\n')],
    ['changes/README.md', () => put('changes/README.md', 'v2\n')],
    ['move lib into spring', () => git('mv', libFile, 'packages/studyhub-spring/moved.js')],
    ['move fragment out of changes/unreleased', () => git('mv', changelogEn, 'changes/moved.en.md')],
  ]) {
    merge(change);
    assert.deepEqual(detect(), full, label);
  }
  merge(() => {
    put(springFile, 'v2\n');
    put(desktop, 'v2\n');
  });
  assert.deepEqual(detect(), fullWithDesktop, 'mixed Spring and desktop still includes native smoke');

  merge(() => {});
  assert.deepEqual(detect(), full, 'an empty merge tree diff runs full verification');
});

test('the Spring change detector says build for anything Spring ships with, and blocking only for Spring itself', { skip: noBash }, t => {
  const step = spring.jobs.inputs.steps.find(candidate => candidate.id === 'changes');
  const { git, put, runChanges } = changeRepo(t);
  for (const file of ['packages/studyhub-spring/pom.xml', '.github/workflows/spring-platform.yml', 'lib/service.js', 'docs/notes.md']) put(file, 'v1\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  const detect = (file, baseSha = base) => {
    git('checkout', '-q', '--detach', base);
    if (file) {
      put(file, 'v2\n');
      git('commit', '-q', '-am', `change ${file}`);
    }
    return runChanges(step, { BASE: baseSha });
  };

  assert.deepEqual(detect('packages/studyhub-spring/pom.xml'), { build: 'true', required: 'true' });
  assert.deepEqual(detect('.github/workflows/spring-platform.yml'), { build: 'true', required: 'true' });
  assert.deepEqual(detect('lib/service.js'), { build: 'true', required: 'false' }, 'a shared-code change still exercises Spring, without blocking');
  assert.deepEqual(detect('docs/notes.md'), { build: 'false', required: 'false' });
  assert.deepEqual(detect(null, ''), { build: 'true', required: 'false' }, 'a release or manual run has no base and builds');

  git('checkout', '-q', '--detach', base);
  put('packages/studyhub-spring/pom.xml', 'from the cancelled run\n');
  git('commit', '-qam', 'Spring change');
  const superseded = git('rev-parse', 'HEAD');
  put('docs/notes.md', 'from the latest push\n');
  git('commit', '-qam', 'later docs-only change');
  assert.deepEqual(runChanges(step, { BASE: superseded, EVENT: 'push' }), { build: 'false', required: 'false' });
  assert.deepEqual(runChanges(step, { BASE: base, EVENT: 'push' }), { build: 'true', required: 'true' });
  assert.deepEqual(runChanges(step, { BASE: '', EVENT: 'push' }), { build: 'true', required: 'true' });
  assert.deepEqual(runChanges(step, { BASE: 'f'.repeat(40), EVENT: 'push' }), { build: 'true', required: 'true' });
});

/** GitHub's tag filter: `*` is any run of characters but `/`, `[0-9]` a class. */
const tagFilter = pattern => new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
const mainReleaseTags = ['release.yml', 'release-desktop.yml'].flatMap(name => workflow(name).on.push.tags).map(tagFilter);
const springTag = 'spring-v0.1.0-beta.1';

test('only a Spring prerelease builds Spring installers; a main-product release never does', () => {
  const condition = spring.jobs.inputs.if;
  // The condition is GitHub expression syntax that is also valid JavaScript once startsWith is supplied (case-insensitive, like GitHub's).
  const evaluate = new Function('github', 'startsWith', `return Boolean(${condition});`);
  const startsWith = (text, prefix) => String(text).toLowerCase().startsWith(String(prefix).toLowerCase());
  const release = (tag_name, prerelease) => evaluate({ event_name: 'release', event: { release: { tag_name, prerelease } } }, startsWith);
  assert.equal(release('v4.16.0', false), false);
  assert.equal(release('v5.0.0-rc.1', true), false, 'a main-product prerelease is not Spring');
  assert.equal(release(springTag, false), false, 'a Spring tag published as a full release is refused');
  assert.equal(release(springTag, true), true);
  for (const event_name of ['pull_request', 'push', 'workflow_dispatch']) assert.equal(evaluate({ event_name, event: {} }, startsWith), true, event_name);
  for (const [name, job] of Object.entries(spring.jobs)) {
    if (name !== 'inputs') assert.ok([job.needs].flat().includes('inputs'), `${name} runs only after the release guard`);
  }
});

test('the Spring tag scheme never starts a main-product release', () => {
  assert.ok(mainReleaseTags.every(filter => filter.test('v4.16.0')), 'the filters are read as GitHub reads them');
  assert.ok(mainReleaseTags.every(filter => !filter.test(springTag)));
});

test('verify workflow runs baseline test audit as a non-blocking warning step and posts the report to job summary', t => {
  const lintSteps = verify.jobs.lint.steps;
  const auditIndex = lintSteps.findIndex(
    step => typeof step.run === 'string' && step.run.includes('scripts/test-audit.mjs') && step.run.includes('--compare-baseline=docs/test-audit-baseline.json'),
  );
  assert.ok(auditIndex >= 0, 'verify.yml lint job must run scripts/test-audit.mjs --compare-baseline=docs/test-audit-baseline.json');
  const auditStep = lintSteps[auditIndex];
  assert.equal(auditStep['continue-on-error'], true, 'advisory baseline comparison must be non-blocking');
  assert.match(auditStep.run, /--annotations\b/, 'advisory baseline comparison must emit GitHub warning annotations');

  const gateIndex = lintSteps.findIndex(step => typeof step.run === 'string' && step.run.includes('--gate-from='));
  assert.ok(gateIndex > auditIndex, 'advisory baseline report must run before the blocking --gate-from step so job summary is always posted');

  const standaloneAudit = workflow('test-audit.yml');
  assert.equal('pull_request' in standaloneAudit.on, false, 'test-audit.yml must not duplicate pull_request warnings already emitted by verify.yml');
  assert.equal('workflow_dispatch' in standaloneAudit.on, true, 'test-audit.yml keeps manual workflow_dispatch entry point');

  // Execute the exact verify.yml command against an isolated fixture repo with a newly introduced hit.
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-verify-audit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'lib'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  writeFileSync(join(dir, 'lib', 'sample.js'), 'export const LIMIT = 3;\n');
  writeFileSync(join(dir, 'tests', 'existing.test.mjs'), [
    "import { readFileSync } from 'node:fs';",
    "test('existing hit', () => {",
    "  const src = readFileSync('lib/sample.js', 'utf8');",
    "  assert.ok(src.includes('LIMIT'));",
    '});',
  ].join('\n'));
  const cli = join(root, 'scripts', 'test-audit.mjs');
  const writeBase = spawnSync(process.execPath, [cli, '--root=' + dir, '--write-baseline'], {
    cwd: root, encoding: 'utf8', windowsHide: true,
  });
  assert.equal(writeBase.status, 0, writeBase.stderr);

  writeFileSync(join(dir, 'tests', 'new-hit.test.mjs'), [
    "import { readFileSync } from 'node:fs';",
    "test('new regression hit', () => {",
    "  const src = readFileSync('lib/sample.js', 'utf8');",
    "  assert.ok(src.includes('export'));",
    '});',
  ].join('\n'));

  const tokens = auditStep.run.trim().split(/\s+/);
  assert.equal(tokens[0], 'node');
  const summaryFile = join(dir, 'summary.md');
  const res = spawnSync(process.execPath, [...tokens.slice(1), '--root=' + dir], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_STEP_SUMMARY: summaryFile },
    windowsHide: true,
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /::warning file=tests\/new-hit\.test\.mjs,line=4,title=test-audit \(cat 1\)::/);
  assert.doesNotMatch(res.stdout, /::error /);
  assert.doesNotMatch(res.stdout, /tests\/existing\.test\.mjs/);
  const summary = readFileSync(summaryFile, 'utf8');
  assert.match(summary, /## Test audit \(advisory, non-blocking\)/);
  assert.match(summary, /tests\/new-hit\.test\.mjs/);
});

const FAST_ROUTE_COMMON_GUARDRAILS = [
  'tests/changelog-fragments.test.mjs',
  'tests/ci-workflow-gates.test.mjs',
  'tests/doc-drift.test.mjs',
  'tests/docs-paths-and-commands-audit.test.mjs',
  'tests/lint-guard.test.mjs',
];

const README_GUARDRAILS = [
  'tests/docs-links.test.mjs',
  'tests/first-run-words.test.mjs',
  'tests/model-setup-works.test.mjs',
  'tests/readme-showcase.test.mjs',
  'tests/settings-categories.test.mjs',
  'tests/wp29-tour-refresh.test.mjs',
];

const SHARED_CSS_GUARDRAILS = [
  'tests/css-layers.test.mjs',
  'tests/css-ownership.test.mjs',
  'tests/css-state-classes.test.mjs',
  'tests/css-token-guard.test.mjs',
  'tests/dead-css.test.mjs',
  'tests/disclosure-marker.test.mjs',
  'tests/icon-round4.test.mjs',
  'tests/shared-checkbox.test.mjs',
  'tests/type-weight-ratchet.test.mjs',
  'tests/ui-guardrails.test.mjs',
  'tests/wave5a-tones.test.mjs',
  'tests/wp1-tokens.test.mjs',
];

const UI_CSS_STYLE_REGRESSIONS = [
  'tests/display-sizes.test.mjs',
  'tests/practice-result.test.mjs',
  'tests/side-stripes.test.mjs',
  'tests/w1-batch-f-settings-graph-css.test.mjs',
  'tests/wave1-c-states.test.mjs',
  'tests/wave7-positive-feedback-ui.test.mjs',
  'tests/wp26-wrongbook-ui.test.mjs',
  'tests/wrongbook-recs-layout.test.mjs',
];

const DSH_GUARDRAILS = [
  'tests/client-bundle.test.mjs',
  'tests/english-ui.test.mjs',
  'tests/lib-graph.test.mjs',
  'tests/locale-keys-used.test.mjs',
  'tests/perf-client-closure-clean.test.mjs',
  'tests/ui-shared-logic-guards.test.mjs',
  'tests/wave5b-architecture.test.mjs',
  'tests/workspace-closure-codemirror.test.mjs',
  'tests/workspace-closure-katex.test.mjs',
  'tests/workspace-closure-locales.test.mjs',
  'tests/workspace-closure-pages.test.mjs',
];

function evalWorkflowIf(expression, { route, event = 'pull_request', inputs = {} }) {
  if (!expression) return true;
  const expr = String(expression).trim().replace(/^\$\{\{\s*([\s\S]*?)\s*\}\}$/, '$1');
  const needs = { scope: { outputs: { route, desktop_native: String(route === 'desktop') } } };
  const github = { event_name: event };
  return new Function('needs', 'github', 'inputs', `return Boolean(${expr});`)(needs, github, inputs);
}

function testFilesInStep(step) {
  if (typeof step.run !== 'string') return [];
  const tokens = step.run.trim().split(/\s+/);
  if (tokens[0] !== 'node' || tokens[1] !== 'scripts/test.mjs') return [];
  return tokens.slice(2).filter(token => !token.startsWith('--'));
}

function activeLintTestSteps(route, event = 'pull_request') {
  if (!evalWorkflowIf(verify.jobs.lint.if, { route, event })) return [];
  return verify.jobs.lint.steps
    .map((step, index) => ({ step, index, files: testFilesInStep(step) }))
    .filter(({ step, files }) => files.length > 0 && evalWorkflowIf(step.if, { route, event }));
}

function activeBrowserSmokeFiles(dshHostSmoke) {
  return browserSmoke.jobs['browser-smoke'].steps
    .filter(step => evalWorkflowIf(step.if, { route: dshHostSmoke ? 'dsh' : 'ui-css', inputs: { dsh_host_smoke: dshHostSmoke } }))
    .flatMap(testFilesInStep);
}

test('fast routes run every repo-wide CSS, boundary, closure, and locale guardrail after npm run build', () => {
  const lintSteps = verify.jobs.lint.steps;
  const buildIndex = lintSteps.findIndex(step => typeof step.run === 'string' && step.run.trim() === 'npm run build');
  assert.ok(buildIndex >= 0, 'lint job must run npm run build');
  for (const route of ['full', 'dsh', 'ui-css']) {
    assert.equal(evalWorkflowIf(lintSteps[buildIndex].if, { route }), true, `npm run build must run on route=${route}`);
  }

  for (const [route, expected] of [
    ['ui-css', [...FAST_ROUTE_COMMON_GUARDRAILS, ...SHARED_CSS_GUARDRAILS, ...UI_CSS_STYLE_REGRESSIONS]],
    ['dsh', [...FAST_ROUTE_COMMON_GUARDRAILS, ...SHARED_CSS_GUARDRAILS, ...DSH_GUARDRAILS]],
    ['tui', FAST_ROUTE_COMMON_GUARDRAILS],
    ['spring', FAST_ROUTE_COMMON_GUARDRAILS],
    ['changelog', FAST_ROUTE_COMMON_GUARDRAILS],
    ['docs', [...FAST_ROUTE_COMMON_GUARDRAILS, ...README_GUARDRAILS]],
  ]) {
    const active = activeLintTestSteps(route);
    assert.ok(active.length > 0, `route=${route} must run guardrail test steps in lint`);
    for (const { step, index } of active) {
      assert.ok(index > buildIndex, `lint step "${step.name || step.run}" on route=${route} must run after npm run build`);
    }
    const executed = active.flatMap(({ files }) => files);
    const unique = new Set(executed);
    assert.equal(unique.size, executed.length, `route=${route} must not run any lint guardrail test twice`);
    for (const file of executed) {
      assert.equal(existsSync(join(root, file)), true, `route=${route} references missing test file ${file}`);
    }
    const missing = expected.filter(file => !unique.has(file));
    assert.deepEqual(missing, [], `route=${route} is missing required repo-wide guardrails`);
  }

  const docsSteps = lintSteps.filter(step => evalWorkflowIf(step.if, { route: 'docs' }));
  const tuiInstall = docsSteps.findIndex(step => step.run === 'npm --prefix packages/studyhub-tui ci --no-audit --no-fund');
  const tuiDocs = docsSteps.findIndex(step => step.run === 'node packages/studyhub-tui/scripts/run-tests.mjs tests/docs-sync-parity.test.mjs');
  assert.ok(tuiInstall >= 0 && tuiDocs > tuiInstall, 'docs runs the README/TUI checks with TUI dependencies installed');
  assert.ok(docsSteps.some(step => step.run === 'node scripts/doc-drift.mjs --annotations'), 'docs reports documentation drift');
  assert.equal(docsSteps.some(step => step.run === 'npm run build'), false, 'docs avoids the full bundle build');

  // Fast-route lint guardrail steps stay out of full (12 test shards cover them) and desktop (lint job is skipped).
  for (const route of ['full', 'desktop']) {
    assert.deepEqual(activeLintTestSteps(route), [], `route=${route} must not duplicate fast-route lint guardrail steps`);
  }

  // route=desktop skips lint, so desktop-smoke must run tests/changelog-fragments.test.mjs to cover companion fragments.
  const desktopChangelogSteps = verify.jobs['desktop-smoke'].steps.filter(
    step => evalWorkflowIf(step.if, { route: 'desktop' })
      && typeof step.run === 'string'
      && /node\s+--test\b[^\n]*\btests\/changelog-fragments\.test\.mjs\b/.test(step.run),
  );
  assert.equal(desktopChangelogSteps.length, 1, 'desktop-smoke must run tests/changelog-fragments.test.mjs on route=desktop');

  // dsh and ui-css browser-smoke steps must stay disjoint from lint guardrails.
  assert.equal(verify.jobs.browser.with.dsh_host_smoke, "${{ needs.scope.outputs.route == 'dsh' }}");
  const uiCssLintSet = new Set(activeLintTestSteps('ui-css').flatMap(({ files }) => files));
  const dshLintSet = new Set(activeLintTestSteps('dsh').flatMap(({ files }) => files));
  const uiCssBrowserFiles = activeBrowserSmokeFiles(false);
  const dshBrowserFiles = activeBrowserSmokeFiles(true);
  assert.ok(dshBrowserFiles.length > uiCssBrowserFiles.length, 'dsh_host_smoke adds host smoke tests in browser-smoke.yml');
  assert.deepEqual(uiCssBrowserFiles.filter(file => uiCssLintSet.has(file)), [], 'ui-css lint and browser-smoke steps must not duplicate test files');
  assert.deepEqual(dshBrowserFiles.filter(file => dshLintSet.has(file)), [], 'dsh lint and browser-smoke steps must not duplicate test files');

  // Every routed stylesheet belongs to the repo-wide stylesheet set and trips css-layers when an unlayered rule is injected.
  const allSheets = new Set(cssFiles());
  for (const sheet of ['ui/review-results.css', 'ui/wrongbook.css', 'ui/host/studyhub.css']) {
    assert.equal(allSheets.has(sheet), true, `${sheet} must remain in cssFiles()`);
    const sample = `${readFileSync(join(root, sheet), 'utf8').replace(/\r\n/g, '\n')}\n.unlayered-regression { color: #ff0000 !important; }\n`;
    assert.ok(checkStructure(sample, optionsOf(sheet)).length > 0, `checkStructure must catch unlayered rules in ${sheet}`);
  }
});
