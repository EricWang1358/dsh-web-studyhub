import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { appendStepSummary, countLines, escapeCell, formatStepSummaryMarkdown, parseCliArgs, runGuardrail } from '../scripts/qa/file-size-guardrail.mjs';
import { inventory, parseAllowList } from '../scripts/qa/file-size.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT_PATH = join(ROOT, 'scripts/qa/file-size-guardrail.mjs');
const INVENTORY_SCRIPT = join(ROOT, 'scripts/qa/file-size.mjs');

function makeLines(count, lineEnding = '\n', trailingNewline = true) {
  if (count === 0) return '';
  const body = Array.from({ length: count }, (_, idx) => `export const line_${idx + 1} = ${idx + 1};`).join(lineEnding);
  return trailingNewline ? body + lineEnding : body;
}

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function writeRepoFile(repoDir, relPath, content) {
  const abs = join(repoDir, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
}

function commitAt(repo, message, date) {
  execFileSync('git', ['commit', '-m', message], {
    cwd: repo,
    env: { ...process.env, ...(date && { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }) },
    stdio: 'pipe',
  });
}

function createTempRepo(t, initialFiles = {}, date) {
  const dir = mkdtempSync(join(tmpdir(), 'file-size-guardrail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.name', 'Guardrail Test');
  git(dir, 'config', 'user.email', 'guardrail@example.com');
  for (const [relPath, content] of Object.entries(initialFiles)) {
    writeRepoFile(dir, relPath, content);
  }
  if (Object.keys(initialFiles).length === 0) {
    writeRepoFile(dir, 'README.md', '# init\n');
  }
  git(dir, 'add', '.');
  commitAt(dir, 'base', date);
  return dir;
}

function runCli(cwd, args, extraEnv = {}) {
  return spawnSync(process.execPath, [SCRIPT_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...extraEnv },
  });
}

test('countLines handles empty files, LF, CRLF, and trailing newlines consistently', () => {
  assert.equal(countLines(''), 0);
  assert.equal(countLines('a'), 1);
  assert.equal(countLines('a\n'), 1);
  assert.equal(countLines('a\r\n'), 1);
  assert.equal(countLines('\n'), 1);
  assert.equal(countLines(makeLines(800, '\n', true)), 800);
  assert.equal(countLines(makeLines(800, '\r\n', true)), 800);
  assert.equal(countLines(makeLines(800, '\n', false)), 800);
  assert.equal(countLines(makeLines(801, '\r\n', true)), 801);
});

test('inventory sorts committed source blobs and counts changes within a fixed 30-day window', t => {
  const first = 'lib/例子 #1.js';
  const second = 'ui/new.jsx';
  const asOf = '2026-03-01T12:00:00Z';
  const repo = createTempRepo(t, { [first]: makeLines(801), 'lib/seed.js': 'export const ok = 1;\n' }, '2026-01-15T12:00:00Z');

  writeRepoFile(repo, first, makeLines(801, '\r\n', false));
  writeRepoFile(repo, second, makeLines(805));
  writeRepoFile(repo, 'lib/exact.js', makeLines(800));
  writeRepoFile(repo, 'tests/fixtures/ignored.js', makeLines(900));
  writeRepoFile(repo, 'lib/build/ignored.js', makeLines(900));
  writeRepoFile(repo, 'lib/client.workspace.js', makeLines(900));
  git(repo, 'add', '.');
  commitAt(repo, 'add large tracked sources', '2026-02-05T12:00:00Z');
  writeRepoFile(repo, 'lib/seed.js', 'export const ok = 2;\n');
  git(repo, 'add', 'lib/seed.js');
  commitAt(repo, 'backdated commit between in-window commits', '2026-01-25T12:00:00Z');
  writeRepoFile(repo, first, makeLines(801) + 'export const updated = true;\n');
  git(repo, 'add', first);
  commitAt(repo, 'update first source', '2026-02-20T12:00:00Z');
  writeRepoFile(repo, first, makeLines(803));
  git(repo, 'add', first);
  commitAt(repo, 'change after window', '2026-03-02T12:00:00Z');

  writeRepoFile(repo, first, makeLines(999));
  writeRepoFile(repo, 'lib/untracked.js', makeLines(1000));
  const result = inventory({ cwd: repo, asOf });
  assert.equal(result.files, 4);
  assert.equal(result.since.toISOString(), '2026-01-30T12:00:00.000Z');
  assert.deepEqual(result.rows, [
    { path: second, lines: 805, commits: 1 },
    { path: first, lines: 803, commits: 2 },
  ]);
  const cli = spawnSync(process.execPath, [INVENTORY_SCRIPT, '--as-of', asOf], { cwd: repo, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /805\t1\tui\/new\.jsx/);
});

test('inventory reports unknown churn in a shallow Git clone and still lists oversized files', t => {
  const repo = createTempRepo(t, { 'lib/oversize.js': makeLines(801) });
  const shallow = join(repo, 'shallow');
  git(repo, 'clone', '--quiet', '--depth=1', '--no-local', repo, shallow);
  const cli = spawnSync(process.execPath, [INVENTORY_SCRIPT], { cwd: shallow, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /Shallow clone: churn is unknown/);
  assert.match(cli.stdout, /801\tunknown\tlib\/oversize\.js/);
});

test('exception notes need a review date, a reason and a unique path', () => {
  assert.deepEqual(parseAllowList('# notes\r\nlib/example.js | review planned | 2026-12-31\r\n').get('lib/example.js'), {
    reason: 'review planned',
    review: '2026-12-31',
  });
  assert.throws(() => parseAllowList('lib/example.js | | 2026-12-31'), /Invalid file-size exception/);
  assert.throws(() => parseAllowList('lib/example.js | review planned | 2026-02-30'), /Invalid file-size exception/);
  assert.throws(() => parseAllowList('lib/example.js | a | 2026-12-31\nlib/example.js | b | 2027-01-01'), /Invalid file-size exception/);
});

test('new >800-line source file triggers alert while <=800-line new file passes', t => {
  const repo = createTempRepo(t, { 'lib/seed.js': 'export const ok = 1;\n' });
  git(repo, 'checkout', '-b', 'feat/new-files');

  writeRepoFile(repo, 'lib/at-limit.js', makeLines(800));
  git(repo, 'add', 'lib/at-limit.js');
  git(repo, 'commit', '-m', 'add 800 line file');
  const passRun = runCli(repo, ['--base', 'main']);
  assert.equal(passRun.status, 0, passRun.stdout + passRun.stderr);
  assert.match(passRun.stdout, /PASS:/);

  writeRepoFile(repo, 'ui/oversize.tsx', makeLines(801));
  git(repo, 'add', 'ui/oversize.tsx');
  git(repo, 'commit', '-m', 'add 801 line file');
  const failRun = runCli(repo, ['--base', 'main']);
  assert.equal(failRun.status, 1);
  assert.match(failRun.stdout, /ui\/oversize\.tsx/);
  assert.match(failRun.stdout, /0 -> 801 \(\+801\)/);
});

test('existing <=800-line file grown past 800 lines triggers alert', t => {
  const repo = createTempRepo(t, { 'lib/module.mjs': makeLines(795) });
  git(repo, 'checkout', '-b', 'feat/cross-limit');
  writeRepoFile(repo, 'lib/module.mjs', makeLines(802));
  git(repo, 'add', 'lib/module.mjs');
  git(repo, 'commit', '-m', 'grow past 800');

  const res = runCli(repo, ['--base', 'main']);
  assert.equal(res.status, 1);
  assert.match(res.stdout, /lib\/module\.mjs: 795 -> 802 \(\+7\)/);
});

test('legacy >800-line file alerts when grown +1 and passes when shrunk -10 or unchanged', t => {
  const repo = createTempRepo(t, {
    'ui/legacy-grow.jsx': makeLines(850),
    'ui/legacy-shrink.jsx': makeLines(850),
    'ui/legacy-same.css': Array.from({ length: 850 }, (_, i) => `.c${i} { color: red; }`).join('\n') + '\n',
  });

  git(repo, 'checkout', '-b', 'feat/shrink-and-same');
  writeRepoFile(repo, 'ui/legacy-shrink.jsx', makeLines(840));
  writeRepoFile(repo, 'ui/legacy-same.css', Array.from({ length: 850 }, (_, i) => `.x${i} { color: blue; }`).join('\n') + '\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'shrink and keep same');

  const okRes = runCli(repo, ['--base', 'main']);
  assert.equal(okRes.status, 0, okRes.stdout + okRes.stderr);
  assert.match(okRes.stdout, /还债/);
  assert.match(okRes.stdout, /ui\/legacy-shrink\.jsx: 850 -> 840 \(-10\)/);

  git(repo, 'checkout', '-b', 'feat/grow-legacy');
  writeRepoFile(repo, 'ui/legacy-grow.jsx', makeLines(851));
  git(repo, 'add', 'ui/legacy-grow.jsx');
  git(repo, 'commit', '-m', 'grow legacy by +1');

  const badRes = runCli(repo, ['--base', 'main']);
  assert.equal(badRes.status, 1);
  assert.match(badRes.stdout, /已超 800 行的大文件只许减不许增，请先拆子模块落位/);
  assert.match(badRes.stdout, /ui\/legacy-grow\.jsx: 850 -> 851 \(\+1\)/);
});

test('detects build artifacts (desktop.js, client.workspace, >4000-char line) and excludes docs/fixtures/minified/deleted', t => {
  const repo = createTempRepo(t, {
    'lib/deleted-big.js': makeLines(900),
  });
  git(repo, 'checkout', '-b', 'feat/artifacts-and-exclusions');

  // Excluded files should never trigger alerts.
  writeRepoFile(repo, 'docs/guide.js', makeLines(900));
  writeRepoFile(repo, 'tests/fixtures/huge-fixture.ts', makeLines(950));
  writeRepoFile(repo, 'tests/fixtures/desktop.js', 'const ok = true;\n');
  writeRepoFile(repo, 'vendor/bundle.min.js', `${'a'.repeat(5000)}\n`);
  writeRepoFile(repo, 'dist/out.js', `${'b'.repeat(5000)}\n`);
  unlinkSync(join(repo, 'lib/deleted-big.js'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-m', 'only excluded and deleted');

  const cleanRes = runCli(repo, ['--base', 'main']);
  assert.equal(cleanRes.status, 0, cleanRes.stdout + cleanRes.stderr);

  // Real build artifacts and minified source line should alert.
  writeRepoFile(repo, 'desktop.js', 'console.log("bundle");\n');
  writeRepoFile(repo, 'client.workspace', 'workspace-blob');
  writeRepoFile(repo, 'lib/minified-accident.js', `export const x = "${'z'.repeat(4001)}";\n`);
  git(repo, 'add', '.');
  git(repo, 'commit', '-m', 'commit artifacts');

  const alertRes = runCli(repo, ['--base', 'main']);
  assert.equal(alertRes.status, 1);
  assert.match(alertRes.stdout, /desktop\.js/);
  assert.match(alertRes.stdout, /client\.workspace/);
  assert.match(alertRes.stdout, /lib\/minified-accident\.js/);
  assert.match(alertRes.stdout, />4000/);
});

test('supports --warn-only, --limit / FILE_SIZE_LIMIT precedence, --files, rename tracking, shallow-clone fallback, and GITHUB_STEP_SUMMARY', t => {
  // 1. CLI --limit overrides FILE_SIZE_LIMIT.
  const parsed = parseCliArgs(['--limit', '12', '--files', 'a.js,b.js', '--files', 'c.ts', '--warn-only'], {
    FILE_SIZE_LIMIT: '99',
  });
  assert.equal(parsed.limit, 12);
  assert.deepEqual(parsed.files, ['a.js', 'b.js', 'c.ts']);
  assert.equal(parsed.warnOnly, true);

  const envParsed = parseCliArgs([], { FILE_SIZE_LIMIT: '42', GITHUB_BASE_REF: 'release' });
  assert.equal(envParsed.limit, 42);
  assert.equal(envParsed.base, 'origin/release');

  // 2. Rename of >800-line file + --warn-only + GITHUB_STEP_SUMMARY + --files.
  const repo = createTempRepo(t, { 'lib/old-large.js': makeLines(820) });
  git(repo, 'checkout', '-b', 'feat/rename');
  git(repo, 'mv', 'lib/old-large.js', 'lib/new-large.js');
  writeRepoFile(repo, 'lib/new-large.js', makeLines(815));
  git(repo, 'add', 'lib/new-large.js');
  git(repo, 'commit', '-m', 'rename and shrink');

  const renamePass = runCli(repo, ['--base', 'main']);
  assert.equal(renamePass.status, 0, renamePass.stdout + renamePass.stderr);
  assert.match(renamePass.stdout, /lib\/new-large\.js: 820 -> 815 \(-5\)/);

  writeRepoFile(repo, 'lib/new-large.js', makeLines(825));
  git(repo, 'add', 'lib/new-large.js');
  git(repo, 'commit', '-m', 'rename and grow');

  const summaryPath = join(repo, 'step-summary.md');
  const warnRes = runCli(repo, ['--base', 'main', '--warn-only'], { GITHUB_STEP_SUMMARY: summaryPath });
  assert.equal(warnRes.status, 0, warnRes.stdout + warnRes.stderr);
  assert.match(warnRes.stdout, /\[ALERT\] lib\/new-large\.js: 820 -> 825 \(\+5\)/);
  const summaryMd = readFileSync(summaryPath, 'utf8');
  assert.match(summaryMd, /\| File \| Outcome \| Before \| After \| Delta \| Reason \/ Note \|/);
  assert.match(summaryMd, /\| `lib\/new-large\.js` \| ALERT \| 820 \| 825 \| \+5 \|/);

  // 3. --files + --limit + FILE_SIZE_LIMIT check.
  writeRepoFile(repo, 'lib/small.js', makeLines(15));
  const filesRes = runGuardrail({
    cwd: repo,
    files: ['lib/small.js'],
    limit: 10,
  });
  assert.equal(filesRes.exitCode, 1);
  assert.equal(filesRes.violations.length, 1);

  // 4. Shallow-clone fallback when git merge-base fails (orphan base commit).
  git(repo, 'checkout', '--orphan', 'shallow-base');
  git(repo, 'rm', '-rf', '.');
  writeRepoFile(repo, 'lib/orphan.js', makeLines(10));
  git(repo, 'add', 'lib/orphan.js');
  git(repo, 'commit', '-m', 'orphan base');
  const orphanSha = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'checkout', 'feat/rename');
  const fallbackRes = runGuardrail({ cwd: repo, base: orphanSha, baseProvided: true, limit: 800 });
  assert.match(fallbackRes.mode, /^git direct/);
  assert.equal(fallbackRes.exitCode, 1);
  assert.ok(fallbackRes.violations.some(v => v.path === 'lib/new-large.js'));
});

function assertVerifyLintGuardrailStep(raw) {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const workflow = parse(normalized);
  const lintSteps = workflow?.jobs?.lint?.steps;
  assert.ok(Array.isArray(lintSteps), 'verify.yml lint job must define steps');
  const step = lintSteps.find(
    candidate => typeof candidate?.run === 'string' && candidate.run.includes('node scripts/qa/file-size-guardrail.mjs'),
  );
  assert.ok(step, 'lint job must define the file-size guardrail step');
  assert.equal(step.if, "github.event_name == 'pull_request'");
  assert.equal(step['continue-on-error'], true);
  assert.match(step.run, /node scripts\/qa\/file-size-guardrail\.mjs/);

  assert.match(normalized, /# Non-blocking observation period \(1 week until 2026-12-13\); flip to blocking after baseline stabilizes/);
  const lintStart = normalized.indexOf('\n  lint:\n');
  assert.notEqual(lintStart, -1, 'verify.yml must define a lint job');
  const nextJobMatch = normalized.slice(lintStart + 1).search(/\n  [a-zA-Z0-9_-]+:\n/);
  const lintBlock = nextJobMatch === -1 ? normalized.slice(lintStart) : normalized.slice(lintStart, lintStart + 1 + nextJobMatch);
  const stepMatch = lintBlock.match(/# Non-blocking observation period[^\n]*\n\s*- name:[^\n]*\n([\s\S]*?)(?=\n\s*- (?:name|run|uses):|\n\s*$)/);
  assert.ok(stepMatch, 'lint job must place the 1-week observation comment directly above the file-size guardrail step');
  const stepBlock = stepMatch[0];
  assert.match(stepBlock, /if:\s*github\.event_name == 'pull_request'/);
  assert.match(stepBlock, /continue-on-error:\s*true/);
  assert.match(stepBlock, /node scripts\/qa\/file-size-guardrail\.mjs/);
}

test('verify.yml wires file-size-guardrail.mjs as non-blocking PR check with 1-week observation comment (LF and CRLF)', () => {
  const raw = readFileSync(join(ROOT, '.github/workflows/verify.yml'), 'utf8');
  assertVerifyLintGuardrailStep(raw);
  assertVerifyLintGuardrailStep(raw.replace(/\r?\n/g, '\r\n'));

  assert.throws(
    () => assertVerifyLintGuardrailStep(
      raw.replace(/(# Non-blocking observation period[\s\S]*?continue-on-error:\s*)true/, '$1false'),
    ),
    { code: 'ERR_ASSERTION' },
  );
  assert.throws(
    () => assertVerifyLintGuardrailStep(raw.replace(/^[ \t]*# Non-blocking observation period[^\r\n]*\r?\n/m, '')),
    { code: 'ERR_ASSERTION' },
  );
});

test('escapeCell, formatStepSummaryMarkdown, and appendStepSummary handle CRLF and bare CR cleanly', t => {
  assert.equal(escapeCell('a\r\nb|c\rd\ne'), 'a b\\|c d e');

  const markdown = formatStepSummaryMarkdown({
    limit: 800,
    changedFilesCount: 1,
    checkedSourceCount: 1,
    netLineDelta: 1,
    violations: [{
      path: 'lib/crlf\r\nname|test.js',
      beforeLines: 1,
      afterLines: 2,
      delta: 1,
      reason: 'first\r\nsecond\rthird\nfourth|pipe',
    }],
    debtReductions: [],
  });
  assert.equal(markdown.includes('\r'), false, 'Markdown table must not contain CR characters');
  const dataRow = markdown.split('\n').find(line => line.includes('| ALERT |'));
  assert.equal(
    dataRow,
    '| `lib/crlf name\\|test.js` | ALERT | 1 | 2 | +1 | first second third fourth\\|pipe |',
  );

  const dir = mkdtempSync(join(tmpdir(), 'file-size-summary-crlf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const crlfBlank = join(dir, 'crlf-blank.md');
  writeFileSync(crlfBlank, '## Existing\r\n\r\n', 'utf8');
  appendStepSummary(crlfBlank, '### Next\n');
  assert.equal(readFileSync(crlfBlank, 'utf8'), '## Existing\r\n\r\n### Next\n');

  const crlfSingle = join(dir, 'crlf-single.md');
  writeFileSync(crlfSingle, '## Existing\r\n', 'utf8');
  appendStepSummary(crlfSingle, '### Next\n');
  assert.equal(readFileSync(crlfSingle, 'utf8'), '## Existing\r\n\n### Next\n');

  const lfBlank = join(dir, 'lf-blank.md');
  writeFileSync(lfBlank, '## Existing\n\n', 'utf8');
  appendStepSummary(lfBlank, '### Next\n');
  assert.equal(readFileSync(lfBlank, 'utf8'), '## Existing\n\n### Next\n');

  const lfSingle = join(dir, 'lf-single.md');
  writeFileSync(lfSingle, '## Existing\n', 'utf8');
  appendStepSummary(lfSingle, '### Next\n');
  assert.equal(readFileSync(lfSingle, 'utf8'), '## Existing\n\n### Next\n');

  const noTrailing = join(dir, 'no-trailing.md');
  writeFileSync(noTrailing, '## Existing', 'utf8');
  appendStepSummary(noTrailing, '### Next');
  assert.equal(readFileSync(noTrailing, 'utf8'), '## Existing\n\n### Next\n');

  const fresh = join(dir, 'fresh.md');
  appendStepSummary(fresh, '### First\n');
  assert.equal(readFileSync(fresh, 'utf8'), '### First\n');
});
