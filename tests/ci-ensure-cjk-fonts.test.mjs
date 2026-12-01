import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import {
  DEFAULT_CACHE_DIR,
  ensureCjkFonts,
  hasChineseWeights,
  inspectChineseWeights,
  parseFontFiles,
  resolveDefaultCacheDir,
} from '../scripts/ci/ensure-cjk-fonts.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SCRIPT_PATH = join(REPO_ROOT, 'scripts', 'ci', 'ensure-cjk-fonts.mjs');
const ACTION_PATH = join(REPO_ROOT, '.github', 'actions', 'setup-chromium', 'action.yml');

function makeTempDir(t, prefix = 'studyhub-cjk-fonts-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

function createFontFixtureFiles(baseDir) {
  const sysDir = join(baseDir, 'sys-fonts');
  mkdirSync(sysDir, { recursive: true });
  const regularTarget = join(sysDir, 'NotoSansCJK-Regular.ttc');
  const boldTarget = join(sysDir, 'NotoSansCJK-Bold.ttc');
  writeFileSync(regularTarget, 'regular-cjk-glyph-data');
  writeFileSync(boldTarget, 'bold-cjk-glyph-data');
  return { sysDir, regularTarget, boldTarget };
}

function createCommandRecorder(handler) {
  const calls = [];
  const run = (command, args) => {
    calls.push({ command, args });
    return handler(command, args, calls);
  };
  return { calls, run };
}

test('parseFontFiles trims, drops empty lines, and deduplicates fontconfig file output', () => {
  const output = [
    '',
    '  /usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc  ',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
    '   ',
  ].join('\n');
  assert.deepEqual(parseFontFiles(output), [
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc',
  ]);
  assert.deepEqual(parseFontFiles(''), []);
});

test('hasChineseWeights strictly requires both regular and bold Simplified Chinese glyph files', () => {
  const bothRecorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'Noto Sans CJK SC\n', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=regular')) {
      return { status: 0, stdout: '/usr/share/fonts/NotoSansCJK-Regular.ttc\n', stderr: '' };
    }
    if (command === 'fc-list' && args.at(-1)?.includes('weight=bold')) {
      return { status: 0, stdout: '/usr/share/fonts/NotoSansCJK-Bold.ttc\n', stderr: '' };
    }
    return { status: 1, stdout: '', stderr: 'unexpected' };
  });
  assert.equal(hasChineseWeights(bothRecorder.run), true);
  assert.deepEqual(bothRecorder.calls[0], {
    command: 'fc-match',
    args: ['-f', '%{family[0]}', 'sans-serif:lang=zh-cn:charset=5b66'],
  });
  assert.deepEqual(bothRecorder.calls[1], {
    command: 'fc-list',
    args: ['--format=%{file}\\n', 'Noto Sans CJK SC:lang=zh-cn:weight=regular'],
  });
  assert.deepEqual(bothRecorder.calls[2], {
    command: 'fc-list',
    args: ['--format=%{file}\\n', 'Noto Sans CJK SC:lang=zh-cn:weight=bold'],
  });

  // Regular-only (missing bold) MUST return false.
  const regularOnly = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'WenQuanYi Micro Hei\n', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=regular')) {
      return { status: 0, stdout: '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc\n', stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  });
  assert.equal(hasChineseWeights(regularOnly.run), false);
  const inspected = inspectChineseWeights(regularOnly.run);
  assert.equal(inspected.ok, false);
  assert.equal(inspected.family, 'WenQuanYi Micro Hei');
  assert.equal(inspected.regularFiles.length, 1);
  assert.equal(inspected.boldFiles.length, 0);

  // Bold-only (missing regular) MUST return false.
  const boldOnly = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'Noto Sans CJK SC', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=bold')) {
      return { status: 0, stdout: '/usr/share/fonts/NotoSansCJK-Bold.ttc\n', stderr: '' };
    }
    return { status: 0, stdout: '', stderr: '' };
  });
  assert.equal(hasChineseWeights(boldOnly.run), false);

  // fc-match failure or empty family MUST return false.
  const noMatch = createCommandRecorder(() => ({ status: 1, stdout: '', stderr: 'fc-match missing' }));
  assert.equal(hasChineseWeights(noMatch.run), false);
});

test('system already has regular and bold Chinese fonts: makes zero apt-get calls and caches dereferenced regular files', async (t) => {
  const dir = makeTempDir(t);
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);
  const linkDir = join(dir, 'links');
  mkdirSync(linkDir, { recursive: true });
  const regularLink = join(linkDir, 'NotoSansCJK-Regular.ttc');
  let regularInput = regularTarget;
  let symlinkCreated = false;
  try {
    symlinkSync(regularTarget, regularLink);
    regularInput = regularLink;
    symlinkCreated = true;
  } catch (err) {
    if (process.platform !== 'win32' || (err?.code !== 'EPERM' && err?.code !== 'EACCES')) throw err;
  }
  if (process.platform !== 'win32') assert.equal(symlinkCreated, true);

  const cacheDir = join(dir, 'cache');
  const warnings = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'Noto Sans CJK SC', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=regular')) {
      return { status: 0, stdout: `${regularInput}\n${regularInput}\n`, stderr: '' };
    }
    if (command === 'fc-list' && args.at(-1)?.includes('weight=bold')) {
      return { status: 0, stdout: `${boldTarget}\n`, stderr: '' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  const result = await ensureCjkFonts({
    run: recorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'system');
  assert.equal(result.aptUpdateAttempted, false);
  assert.equal(result.installAttempts, 0);
  assert.equal(result.cachePopulated, true);
  assert.deepEqual(warnings, []);
  assert.equal(recorder.calls.some((call) => call.command === 'sudo' || call.args.includes('apt-get')), false);

  const cachedFiles = readdirSync(cacheDir).sort();
  assert.deepEqual(cachedFiles, ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);
  const cachedRegularPath = join(cacheDir, 'NotoSansCJK-Regular.ttc');
  const cachedBoldPath = join(cacheDir, 'NotoSansCJK-Bold.ttc');
  const cachedStat = lstatSync(cachedRegularPath);
  assert.equal(cachedStat.isFile(), true);
  assert.equal(cachedStat.isSymbolicLink(), false);
  assert.equal(readFileSync(cachedRegularPath, 'utf8'), 'regular-cjk-glyph-data');

  // Re-running when fontconfig lists both the cached file and the system file must not create duplicate -2 copies.
  const secondRecorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'Noto Sans CJK SC', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=regular')) {
      return { status: 0, stdout: `${cachedRegularPath}\n${regularTarget}\n`, stderr: '' };
    }
    if (command === 'fc-list' && args.at(-1)?.includes('weight=bold')) {
      return { status: 0, stdout: `${cachedBoldPath}\n${boldTarget}\n`, stderr: '' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });
  const secondResult = await ensureCjkFonts({
    run: secondRecorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });
  assert.equal(secondResult.ok, true);
  assert.equal(secondResult.source, 'system');
  assert.equal(secondResult.cachePopulated, false);
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);

  // When Step A auto-discovers fonts exclusively inside cacheDir, report source as 'cache'.
  const cacheOnlyRecorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'Noto Sans CJK SC', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=regular')) {
      return { status: 0, stdout: `${cachedRegularPath}\n`, stderr: '' };
    }
    if (command === 'fc-list' && args.at(-1)?.includes('weight=bold')) {
      return { status: 0, stdout: `${cachedBoldPath}\n`, stderr: '' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });
  const cacheOnlyResult = await ensureCjkFonts({
    run: cacheOnlyRecorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });
  assert.equal(cacheOnlyResult.ok, true);
  assert.equal(cacheOnlyResult.source, 'cache');
  assert.equal(cacheOnlyResult.cachePopulated, false);
});

test('warm cache directory hit: runs fc-cache -f and passes with zero apt-get calls', async (t) => {
  const dir = makeTempDir(t);
  const cacheDir = join(dir, 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const cachedRegular = join(cacheDir, 'NotoSansCJK-Regular.ttc');
  const cachedBold = join(cacheDir, 'NotoSansCJK-Bold.ttc');
  writeFileSync(cachedRegular, 'regular');
  writeFileSync(cachedBold, 'bold');

  let cacheRefreshed = false;
  const warnings = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-cache') {
      assert.deepEqual(args, ['-f', cacheDir]);
      cacheRefreshed = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'fc-match') {
      return cacheRefreshed
        ? { status: 0, stdout: 'Noto Sans CJK SC', stderr: '' }
        : { status: 0, stdout: 'DejaVu Sans', stderr: '' };
    }
    if (command === 'fc-list') {
      if (!cacheRefreshed) return { status: 0, stdout: '', stderr: '' };
      if (args.at(-1)?.includes('weight=regular')) return { status: 0, stdout: `${cachedRegular}\n`, stderr: '' };
      if (args.at(-1)?.includes('weight=bold')) return { status: 0, stdout: `${cachedBold}\n`, stderr: '' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  const result = await ensureCjkFonts({
    run: recorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'cache');
  assert.equal(result.aptUpdateAttempted, false);
  assert.equal(result.installAttempts, 0);
  assert.deepEqual(warnings, []);
  assert.equal(recorder.calls.filter((call) => call.command === 'fc-cache').length, 1);
  assert.equal(recorder.calls.some((call) => call.command === 'sudo'), false);
});

test('corrupt or incomplete cache (missing bold): warns, cleans bad files, falls back to apt-get, and repopulates cache', async (t) => {
  const dir = makeTempDir(t);
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);
  const cacheDir = join(dir, 'cache');
  mkdirSync(cacheDir, { recursive: true });
  const corruptFile = join(cacheDir, 'broken-regular-only.ttc');
  writeFileSync(corruptFile, 'truncated-font');

  let installed = false;
  const warnings = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-cache') return { status: 0, stdout: '', stderr: '' };
    if (command === 'fc-match') {
      return { status: 0, stdout: installed ? 'Noto Sans CJK SC' : 'WenQuanYi Micro Hei', stderr: '' };
    }
    if (command === 'fc-list') {
      if (args.at(-1)?.includes('weight=regular')) {
        return { status: 0, stdout: `${installed ? regularTarget : corruptFile}\n`, stderr: '' };
      }
      if (args.at(-1)?.includes('weight=bold')) {
        return { status: 0, stdout: installed ? `${boldTarget}\n` : '', stderr: '' };
      }
    }
    if (command === 'sudo' && args.includes('update')) return { status: 0, stdout: '', stderr: '' };
    if (command === 'sudo' && args.includes('install')) {
      assert.ok(args.includes('Acquire::ForceIPv4=true'), 'install uses ForceIPv4 option');
      assert.ok(args.includes('fonts-noto-cjk'));
      installed = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  const result = await ensureCjkFonts({
    run: recorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'apt');
  assert.equal(result.aptUpdateAttempted, true);
  assert.equal(result.installAttempts, 1);
  assert.equal(result.cachePopulated, true);
  assert.equal(existsSync(corruptFile), false, 'corrupt cached file must be deleted before repopulating');
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);
  assert.ok(warnings.some((msg) => msg.includes('incomplete or invalid') && msg.includes('bold=0')));
  assert.equal(recorder.calls.filter((call) => call.command === 'fc-cache').length, 2);
});

test('apt-get install timeout (exit 124) on attempt 1: runs dpkg --configure -a, sleeps, retries, succeeds on attempt 2, and populates cache', async (t) => {
  const dir = makeTempDir(t);
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);
  const cacheDir = join(dir, 'cache');

  let installCount = 0;
  let installed = false;
  const warnings = [];
  const sleepCalls = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') {
      return { status: 0, stdout: installed ? 'Noto Sans CJK SC' : 'DejaVu Sans', stderr: '' };
    }
    if (command === 'fc-list') {
      if (!installed) return { status: 0, stdout: '', stderr: '' };
      if (args.at(-1)?.includes('weight=regular')) return { status: 0, stdout: `${regularTarget}\n`, stderr: '' };
      if (args.at(-1)?.includes('weight=bold')) return { status: 0, stdout: `${boldTarget}\n`, stderr: '' };
    }
    if (command === 'sudo' && args.includes('update')) return { status: 0, stdout: '', stderr: '' };
    if (command === 'sudo' && args.includes('install')) {
      installCount += 1;
      if (installCount === 1) return { status: 124, stdout: '', stderr: 'Connection timed out fetching fonts-noto-cjk' };
      installed = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'sudo' && args.includes('dpkg')) {
      assert.ok(args.includes('--configure') && args.includes('-a'));
      // Even a non-zero dpkg recovery must warn and still allow retry.
      return { status: 1, stdout: '', stderr: 'dpkg lock notice' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  const result = await ensureCjkFonts({
    run: recorder.run,
    cacheDir,
    retryDelayMs: 250,
    sleep: async (ms) => { sleepCalls.push(ms); },
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'apt');
  assert.equal(result.installAttempts, 2);
  assert.equal(result.cachePopulated, true);
  assert.deepEqual(sleepCalls, [250]);
  assert.equal(recorder.calls.filter((call) => call.command === 'sudo' && call.args.includes('update')).length, 1);
  assert.equal(recorder.calls.filter((call) => call.command === 'sudo' && call.args.includes('dpkg')).length, 1);
  assert.ok(warnings.some((msg) => msg.includes('timed out') && msg.includes('attempt 1/3') && msg.includes('exit 124')));
  assert.ok(warnings.some((msg) => msg.includes('dpkg --configure -a exited 1')));
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);
});

test('apt-get update timeout (exit 124) followed by install failure refreshes apt-get update before attempt 2 and succeeds', async (t) => {
  const dir = makeTempDir(t);
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);
  const cacheDir = join(dir, 'cache');

  let updateCount = 0;
  let installCount = 0;
  let installed = false;
  const warnings = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') {
      return { status: 0, stdout: installed ? 'Noto Sans CJK SC' : 'DejaVu Sans', stderr: '' };
    }
    if (command === 'fc-list') {
      if (!installed) return { status: 0, stdout: '', stderr: '' };
      if (args.at(-1)?.includes('weight=regular')) return { status: 0, stdout: `${regularTarget}\n`, stderr: '' };
      if (args.at(-1)?.includes('weight=bold')) return { status: 0, stdout: `${boldTarget}\n`, stderr: '' };
    }
    if (command === 'sudo' && args.includes('update')) {
      updateCount += 1;
      if (updateCount === 1) return { status: 124, stdout: '', stderr: 'mirror timed out during update' };
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'sudo' && args.includes('install')) {
      installCount += 1;
      if (installCount === 1) return { status: 100, stdout: '', stderr: 'E: Unable to locate package fonts-noto-cjk' };
      installed = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'sudo' && args.includes('dpkg')) return { status: 0, stdout: '', stderr: '' };
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  const result = await ensureCjkFonts({
    run: recorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'apt');
  assert.equal(result.installAttempts, 2);
  assert.equal(updateCount, 2, 'apt-get update should refresh before attempt 2 when attempt 1 update failed');
  assert.ok(warnings.some((msg) => msg.includes('apt-get update exited 124')));
  assert.ok(warnings.some((msg) => msg.includes('Unable to locate package fonts-noto-cjk')));
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);
});

test('apt-get update failure (403 third-party repo, #1600): warns and still proceeds to apt-get install and succeeds', async (t) => {
  const dir = makeTempDir(t);
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);
  const cacheDir = join(dir, 'cache');

  let installed = false;
  const warnings = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') {
      return { status: 0, stdout: installed ? 'Noto Sans CJK SC' : 'DejaVu Sans', stderr: '' };
    }
    if (command === 'fc-list') {
      if (!installed) return { status: 0, stdout: '', stderr: '' };
      if (args.at(-1)?.includes('weight=regular')) return { status: 0, stdout: `${regularTarget}\n`, stderr: '' };
      if (args.at(-1)?.includes('weight=bold')) return { status: 0, stdout: `${boldTarget}\n`, stderr: '' };
    }
    if (command === 'sudo' && args.includes('update')) {
      return {
        status: 100,
        stdout: '',
        stderr: 'E: Failed to fetch https://packages.microsoft.com/ubuntu/24.04/prod/dists/noble/InRelease  403  Forbidden',
      };
    }
    if (command === 'sudo' && args.includes('install')) {
      installed = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  const result = await ensureCjkFonts({
    run: recorder.run,
    cacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => warnings.push(msg),
    error: () => {},
  });

  assert.equal(result.ok, true);
  assert.equal(result.source, 'apt');
  assert.equal(result.aptUpdateAttempted, true);
  assert.equal(result.installAttempts, 1);
  assert.ok(warnings.some((msg) => msg.includes('apt-get update exited 100') && msg.includes('403')));
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);
});

test('cache copy failure (mkdirSync ENOTDIR, missing source ENOENT, or unwritable cacheDir EACCES) warns without failing the step', async (t) => {
  const dir = makeTempDir(t);
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);

  const makeInstallRecorder = (regPath, boldPath) => {
    let installed = false;
    return createCommandRecorder((command, args) => {
      if (command === 'fc-match') return { status: 0, stdout: installed ? 'Noto Sans CJK SC' : 'DejaVu Sans', stderr: '' };
      if (command === 'fc-list') {
        if (!installed) return { status: 0, stdout: '', stderr: '' };
        if (args.at(-1)?.includes('weight=regular')) return { status: 0, stdout: `${regPath}\n`, stderr: '' };
        if (args.at(-1)?.includes('weight=bold')) return { status: 0, stdout: `${boldPath}\n`, stderr: '' };
      }
      if (command === 'sudo' && args.includes('update')) return { status: 0, stdout: '', stderr: '' };
      if (command === 'sudo' && args.includes('install')) {
        installed = true;
        return { status: 0, stdout: '', stderr: '' };
      }
      throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
    });
  };

  // Case 1: mkdirSync fails (parent path is a regular file).
  const blockedCachePath = join(dir, 'not-a-directory');
  writeFileSync(blockedCachePath, 'blocker');
  const mkdirWarnings = [];
  const mkdirResult = await ensureCjkFonts({
    run: makeInstallRecorder(regularTarget, boldTarget).run,
    cacheDir: join(blockedCachePath, 'nested'),
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => mkdirWarnings.push(msg),
    error: () => {},
  });
  assert.equal(mkdirResult.ok, true);
  assert.equal(mkdirResult.source, 'apt');
  assert.equal(mkdirResult.cachePopulated, false);
  assert.ok(mkdirWarnings.some((msg) => msg.includes('Failed to create CJK font cache directory')));

  // Case 2: per-file copyFileSync fails (missing source file on disk -> ENOENT).
  const missingCacheDir = join(dir, 'writable-cache');
  const copyWarnings = [];
  const copyResult = await ensureCjkFonts({
    run: makeInstallRecorder(join(dir, 'vanished-regular.ttc'), boldTarget).run,
    cacheDir: missingCacheDir,
    retryDelayMs: 0,
    log: () => {},
    warn: (msg) => copyWarnings.push(msg),
    error: () => {},
  });
  assert.equal(copyResult.ok, true);
  assert.equal(copyResult.cachePopulated, true);
  assert.ok(copyWarnings.some((msg) => msg.includes('Failed to cache CJK font') && msg.includes('vanished-regular.ttc')));
  assert.deepEqual(readdirSync(missingCacheDir), ['NotoSansCJK-Bold.ttc']);

  // Case 3 (POSIX non-root): existing cacheDir with mode 0o000 causes both copyFileSync and rmSync(tempPath) to hit EACCES.
  if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
    const lockedDir = join(dir, 'locked-cache');
    mkdirSync(lockedDir, { recursive: true });
    chmodSync(lockedDir, 0o000);
    try {
      const eaccesWarnings = [];
      const eaccesResult = await ensureCjkFonts({
        run: makeInstallRecorder(regularTarget, boldTarget).run,
        cacheDir: lockedDir,
        retryDelayMs: 0,
        log: () => {},
        warn: (msg) => eaccesWarnings.push(msg),
        error: () => {},
      });
      assert.equal(eaccesResult.ok, true);
      assert.equal(eaccesResult.cachePopulated, false);
      assert.equal(eaccesWarnings.filter((msg) => msg.includes('Failed to cache CJK font')).length, 2);
    } finally {
      chmodSync(lockedDir, 0o700);
    }
  }
});

test('exhausting all 3 apt-get install attempts fails cleanly with diagnostic error and no trailing sleep', async (t) => {
  const dir = makeTempDir(t);
  const cacheDir = join(dir, 'cache');
  const warnings = [];
  const errors = [];
  const sleepCalls = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'DejaVu Sans', stderr: '' };
    if (command === 'fc-list') return { status: 0, stdout: '', stderr: '' };
    if (command === 'sudo' && args.includes('update')) return { status: 0, stdout: '', stderr: '' };
    if (command === 'sudo' && args.includes('install')) {
      return { status: 124, stdout: '', stderr: 'mirror stalled on fonts-noto-cjk' };
    }
    if (command === 'sudo' && args.includes('dpkg')) return { status: 0, stdout: '', stderr: '' };
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  await assert.rejects(
    ensureCjkFonts({
      run: recorder.run,
      cacheDir,
      retryDelayMs: 100,
      sleep: async (ms) => { sleepCalls.push(ms); },
      log: () => {},
      warn: (msg) => warnings.push(msg),
      error: (msg) => errors.push(msg),
    }),
    /Failed to install fonts-noto-cjk after 3 attempts \(last exit 124: mirror stalled on fonts-noto-cjk\)/,
  );

  assert.equal(recorder.calls.filter((call) => call.command === 'sudo' && call.args.includes('install')).length, 3);
  assert.equal(recorder.calls.filter((call) => call.command === 'sudo' && call.args.includes('dpkg')).length, 2);
  assert.deepEqual(sleepCalls, [100, 100]);
  assert.equal(warnings.length, 3);
  assert.equal(errors.length, 1);
});

test('apt-get install exits 0 but bold Simplified Chinese weight is still missing: throws loudly with diagnostic output', async (t) => {
  const dir = makeTempDir(t);
  const cacheDir = join(dir, 'cache');
  const errors = [];
  const recorder = createCommandRecorder((command, args) => {
    if (command === 'fc-match') return { status: 0, stdout: 'WenQuanYi Micro Hei', stderr: '' };
    if (command === 'fc-list' && args.at(-1)?.includes('weight=regular')) {
      return { status: 0, stdout: '/usr/share/fonts/truetype/wqy/wqy-microhei.ttc\n', stderr: '' };
    }
    if (command === 'fc-list' && args.at(-1)?.includes('weight=bold')) {
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'sudo' && args.includes('update')) return { status: 0, stdout: '', stderr: '' };
    if (command === 'sudo' && args.includes('install')) return { status: 0, stdout: '', stderr: '' };
    throw new Error(`Unexpected command: ${command} ${args.join(' ')}`);
  });

  await assert.rejects(
    ensureCjkFonts({
      run: recorder.run,
      cacheDir,
      retryDelayMs: 0,
      log: () => {},
      warn: () => {},
      error: (msg) => errors.push(msg),
    }),
    /Simplified Chinese regular\+bold verification still failed.*WenQuanYi Micro Hei.*regular=1, bold=0/,
  );
  assert.equal(errors.length, 1);
});

test('real CLI subprocess executes with fake PATH binaries and verifies exit codes, SIGKILL retry, annotations, stderr, and cache output', (t) => {
  const dir = makeTempDir(t, 'studyhub-cjk-cli-');
  const home = join(dir, 'home');
  const cacheDir = resolveDefaultCacheDir(home);
  mkdirSync(home, { recursive: true });

  if (process.platform === 'win32') {
    const emptyBin = join(dir, 'empty-bin');
    mkdirSync(emptyBin, { recursive: true });
    const res = spawnSync(process.execPath, [SCRIPT_PATH], {
      encoding: 'utf8',
      env: { ...process.env, HOME: home, USERPROFILE: home, PATH: emptyBin, STUDYHUB_CJK_FONT_RETRY_DELAY_MS: '0' },
      windowsHide: true,
    });
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /Failed to install fonts-noto-cjk/);
    return;
  }

  const binDir = join(dir, 'bin');
  const stateDir = join(dir, 'state');
  mkdirSync(binDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const { regularTarget, boldTarget } = createFontFixtureFiles(dir);

  const writeBin = (name, body) => {
    const file = join(binDir, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };

  writeBin('fc-cache', 'echo "fc-cache:$*" >> "$TEST_LOG"; touch "$TEST_STATE/fc_cached"; exit 0');
  writeBin('fc-match', [
    'if [ -f "$TEST_STATE/installed" ] || [ -f "$TEST_STATE/fc_cached" ]; then',
    '  printf "%s" "Noto Sans CJK SC"',
    'else',
    '  printf "%s" "DejaVu Sans"',
    'fi',
  ].join('\n'));
  writeBin('fc-list', [
    'pattern="$2"',
    'if [ -f "$TEST_STATE/missing_bold" ]; then',
    '  case "$pattern" in',
    '    *weight=regular*) printf "%s\\n" "$TEST_REG_FONT" ;;',
    '    *weight=bold*) ;;',
    '  esac',
    '  exit 0',
    'fi',
    'if [ -f "$TEST_STATE/installed" ] || [ -f "$TEST_STATE/fc_cached" ]; then',
    '  case "$pattern" in',
    '    *weight=regular*) printf "%s\\n" "$TEST_REG_FONT" ;;',
    '    *weight=bold*) printf "%s\\n" "$TEST_BOLD_FONT" ;;',
    '  esac',
    'fi',
  ].join('\n'));
  writeBin('sudo', 'exec "$@"');
  writeBin('timeout', 'shift; shift; exec "$@"');
  writeBin('apt-get', [
    'echo "apt-get:$*" >> "$TEST_LOG"',
    'case " $* " in',
    '  *" update "*)',
    '    if [ -f "$TEST_STATE/update_ok" ]; then exit 0; fi',
    '    echo "E: 403 Forbidden packages.microsoft.com" >&2',
    '    exit 100',
    '    ;;',
    '  *" install "*)',
    '    if [ -f "$TEST_STATE/sigkill_once" ]; then',
    '      rm -f "$TEST_STATE/sigkill_once"',
    '      kill -9 $$',
    '    fi',
    '    touch "$TEST_STATE/installed"',
    '    exit 0',
    '    ;;',
    'esac',
    'exit 1',
  ].join('\n'));
  writeBin('dpkg', 'echo "dpkg:$*" >> "$TEST_LOG"; exit 0');

  const runCli = (extraEnv = {}) => spawnSync(process.execPath, [SCRIPT_PATH], {
    encoding: 'utf8',
    env: {
      PATH: `${binDir}${delimiter}${process.env.PATH}`,
      HOME: home,
      STUDYHUB_CJK_FONT_RETRY_DELAY_MS: '0',
      TEST_STATE: stateDir,
      TEST_LOG: join(stateDir, 'calls.log'),
      TEST_REG_FONT: regularTarget,
      TEST_BOLD_FONT: boldTarget,
      ...extraEnv,
    },
  });

  // Scenario 1: Cold cache + apt-get update 403 (#1600) + apt-get install success -> exit 0 + cache populated.
  const cold = runCli();
  assert.equal(cold.status, 0, cold.stderr);
  assert.match(cold.stdout, /::warning::apt-get update exited 100.*403/);
  assert.match(cold.stdout, /CJK fonts installed and verified/);
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);

  // Scenario 2: Warm cache hit -> exit 0, zero apt-get calls.
  rmSync(join(stateDir, 'installed'), { force: true });
  rmSync(join(stateDir, 'fc_cached'), { force: true });
  writeFileSync(join(stateDir, 'calls.log'), '');
  const warm = runCli();
  assert.equal(warm.status, 0, warm.stderr);
  assert.match(warm.stdout, /CJK fonts verified from cache/);
  const warmCalls = readFileSync(join(stateDir, 'calls.log'), 'utf8');
  assert.match(warmCalls, /fc-cache:-f/);
  assert.doesNotMatch(warmCalls, /apt-get:/);

  // Scenario 3: Signal-killed child (SIGKILL) on attempt 1 MUST NOT be treated as exit 0; must warn, run dpkg, retry, and succeed.
  rmSync(cacheDir, { recursive: true, force: true });
  rmSync(join(stateDir, 'installed'), { force: true });
  rmSync(join(stateDir, 'fc_cached'), { force: true });
  writeFileSync(join(stateDir, 'update_ok'), '1');
  writeFileSync(join(stateDir, 'sigkill_once'), '1');
  writeFileSync(join(stateDir, 'calls.log'), '');
  const sigkillRetry = runCli();
  assert.equal(sigkillRetry.status, 0, sigkillRetry.stderr);
  assert.match(sigkillRetry.stdout, /::warning::apt-get install fonts-noto-cjk timed out on attempt 1\/3 \(exit 137: terminated by signal SIGKILL\)/);
  assert.match(readFileSync(join(stateDir, 'calls.log'), 'utf8'), /dpkg:--configure -a/);
  assert.deepEqual(readdirSync(cacheDir).sort(), ['NotoSansCJK-Bold.ttc', 'NotoSansCJK-Regular.ttc']);

  // Scenario 4: Install exits 0 but bold weight still missing -> exit 1 + ::error:: + stderr diagnostic.
  rmSync(cacheDir, { recursive: true, force: true });
  rmSync(join(stateDir, 'installed'), { force: true });
  rmSync(join(stateDir, 'fc_cached'), { force: true });
  writeFileSync(join(stateDir, 'missing_bold'), '1');
  const failed = runCli();
  assert.equal(failed.status, 1);
  assert.match(failed.stdout, /::error::.*regular=1, bold=0/);
  assert.match(failed.stderr, /Simplified Chinese regular\+bold verification still failed/);
});

test('setup-chromium action.yml caches DEFAULT_CACHE_DIR on Linux before invoking scripts/ci/ensure-cjk-fonts.mjs', () => {
  const action = parseYaml(readFileSync(ACTION_PATH, 'utf8'));
  const steps = action.runs.steps;

  const cacheIndex = steps.findIndex(
    (step) => step.uses === 'actions/cache@v4' && step.if === "runner.os == 'Linux'",
  );
  assert.ok(cacheIndex >= 0, 'setup-chromium action.yml must define a Linux actions/cache@v4 step for CJK fonts');
  const cacheStep = steps[cacheIndex];
  const expandedCachePath = String(cacheStep.with?.path ?? '').replace(/^~(?=\/|$)/, homedir());
  assert.equal(resolve(expandedCachePath), resolve(DEFAULT_CACHE_DIR));
  assert.match(String(cacheStep.with?.key ?? ''), /cjk-fonts-\$\{\{\s*runner\.os\s*\}\}-v1-/);
  assert.match(String(cacheStep.with?.key ?? ''), /hashFiles\([^)]*setup-chromium\/action\.yml[^)]*ensure-cjk-fonts\.mjs/);
  assert.match(String(cacheStep.with?.['restore-keys'] ?? ''), /cjk-fonts-\$\{\{\s*runner\.os\s*\}\}-v1-/);

  const fontStepIndex = steps.findIndex(
    (step) => step.if === "runner.os == 'Linux'" && typeof step.run === 'string' && step.run.includes('scripts/ci/ensure-cjk-fonts.mjs'),
  );
  assert.ok(fontStepIndex > cacheIndex, 'CJK font verification step must run after the Linux cache restore step');
  assert.equal(steps[fontStepIndex].run.trim(), 'node scripts/ci/ensure-cjk-fonts.mjs');
});
