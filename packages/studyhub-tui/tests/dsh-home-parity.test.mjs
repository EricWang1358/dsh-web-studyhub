import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { sanitizedTestEnv } from './helpers/virtual-tty.mjs';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const repoRoot = resolve(pkgRoot, '..', '..');
const binPath = resolve(pkgRoot, 'bin', 'studyhub-tui.mjs');

const coreDshHomeMod = await import(pathToFileURL(resolve(repoRoot, 'lib', 'runtime', 'dsh-home.js')).href);
const tuiHostMod = await import(pathToFileURL(resolve(pkgRoot, 'dist', 'host.mjs')).href);

describe('TUI DSH_HOME path parity with Core SSOT', () => {
  test('dist/host.mjs resolveDshHome and resolveStudyHome match lib/runtime/dsh-home.js across all forms', () => {
    const fakeHome = resolve(tmpdir(), 'tui-dsh-home-parity-user');
    const absTarget = resolve(tmpdir(), 'tui-dsh-home-parity-abs');
    const cases = [
      {},
      { DSH_HOME: '' },
      { DSH_HOME: '   ' },
      { DSH_HOME: absTarget },
      { DSH_HOME: '.dsh-dev' },
      { DSH_HOME: './nested/dsh' },
      { DSH_HOME: '~' },
      { DSH_HOME: '~/' },
      { DSH_HOME: '~\\' },
      { DSH_HOME: '~/.dsh-dev' },
      { DSH_HOME: '~\\.dsh-dev\\sub' },
      { DSH_HOME: '~///nested' },
      { DSH_HOME: '~otheruser/dsh' },
    ];

    for (const env of cases) {
      const expectedDshHome = coreDshHomeMod.resolveDshHome({ env, home: fakeHome });
      assert.equal(tuiHostMod.resolveDshHome({ env, home: fakeHome }), expectedDshHome);
      assert.equal(tuiHostMod.resolveStudyHome({ env, home: fakeHome }), join(expectedDshHome, 'study'));
      assert.equal(tuiHostMod.tuiPreferencesPath({ env, home: fakeHome }), join(expectedDshHome, 'study', 'tui.json'));
    }
  });

  test('--doctor --json resolves relative and tilde DSH_HOME against homedir rather than cwd', async (t) => {
    const sandbox = await mkdtemp(join(tmpdir(), 'tui-doctor-dsh-home-'));
    t.after(() => rm(sandbox, { recursive: true, force: true }));

    const fakeHome = join(sandbox, 'user-home');
    const fakeCwd = join(sandbox, 'unrelated-cwd');
    await Promise.all([mkdir(fakeHome, { recursive: true }), mkdir(fakeCwd, { recursive: true })]);

    for (const { dshEnv, expected } of [
      { dshEnv: '.dsh-rel-doctor', expected: resolve(fakeHome, '.dsh-rel-doctor') },
      { dshEnv: '~/.dsh-tilde-doctor', expected: resolve(fakeHome, '.dsh-tilde-doctor') },
    ]) {
      const studyDir = join(expected, 'study');
      await mkdir(studyDir, { recursive: true });
      await writeFile(join(studyDir, 'tui.json'), JSON.stringify({ theme: 'dsh-dark' }), 'utf8');

      const { stdout } = await execFileAsync(process.execPath, [binPath, '--doctor', '--json'], {
        cwd: fakeCwd,
        timeout: 15_000,
        env: sanitizedTestEnv({
          HOME: fakeHome,
          USERPROFILE: fakeHome,
          DSH_HOME: dshEnv,
        }),
      });
      const report = JSON.parse(stdout);
      assert.equal(report.paths.dshHome, expected);
      assert.equal(report.paths.tuiPrefsPath, join(expected, 'study', 'tui.json'));
      assert.equal(report.paths.tuiPrefsExists, true);
    }
  });
});
