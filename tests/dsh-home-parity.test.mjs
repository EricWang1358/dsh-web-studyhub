import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { build } from 'esbuild';

import {
  dshHomeOverride,
  resolveDshHome as resolveCoreDshHome,
} from '../lib/runtime/dsh-home.js';
import {
  listDshRetrievalDirs,
  resolveDshHome as resolveDesktopDiscoveryDshHome,
} from '../packages/studyhub-desktop/adapters/retrieval/discovery.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { resolveDshHome as resolveRetrievalDshHome } from '../packages/studyhub-retrieval/index.js';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const CORE_MODULE_URL = pathToFileURL(join(REPO_ROOT, 'lib', 'runtime', 'dsh-home.js')).href;
const RETRIEVAL_MODULE_URL = pathToFileURL(join(REPO_ROOT, 'packages', 'studyhub-retrieval', 'index.js')).href;

async function loadTuiResolveDshHome() {
  const compiled = await build({
    entryPoints: [join(REPO_ROOT, 'packages', 'studyhub-tui', 'src', 'host', 'dsh-home.ts')],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(require, mod, mod.exports);
  return mod.exports.resolveDshHome;
}

test('Core, Desktop, Retrieval, and TUI resolveDshHome agree 1:1 across unset, absolute, relative, and tilde inputs', async () => {
  const resolveTuiDshHome = await loadTuiResolveDshHome();
  const fakeHome = resolve(tmpdir(), 'dsh-home-parity-user');
  const absTarget = resolve(tmpdir(), 'dsh-home-parity-abs');
  const absWithDots = join(absTarget, 'nested', '..', 'final');

  const cases = [
    { label: 'unset env var', env: {}, expected: join(fakeHome, '.dsh') },
    { label: 'empty string', env: { DSH_HOME: '' }, expected: join(fakeHome, '.dsh') },
    { label: 'whitespace only', env: { DSH_HOME: '  \t\n  ' }, expected: join(fakeHome, '.dsh') },
    { label: 'null env object', env: null, expected: join(fakeHome, '.dsh') },
    { label: 'absolute path', env: { DSH_HOME: absTarget }, expected: resolve(absTarget) },
    { label: 'trimmed normalized absolute path', env: { DSH_HOME: `  ${absWithDots}  ` }, expected: resolve(absTarget, 'final') },
    { label: 'relative dotdir', env: { DSH_HOME: '.dsh-dev' }, expected: resolve(fakeHome, '.dsh-dev') },
    { label: 'relative nested path', env: { DSH_HOME: './nested/dsh-profile' }, expected: resolve(fakeHome, 'nested/dsh-profile') },
    { label: 'bare tilde', env: { DSH_HOME: '~' }, expected: resolve(fakeHome) },
    { label: 'tilde with trailing slash', env: { DSH_HOME: '~/' }, expected: resolve(fakeHome) },
    { label: 'tilde with trailing backslash', env: { DSH_HOME: '~\\' }, expected: resolve(fakeHome) },
    { label: 'tilde posix subpath', env: { DSH_HOME: '~/.dsh-dev' }, expected: resolve(fakeHome, '.dsh-dev') },
    { label: 'tilde windows subpath', env: { DSH_HOME: '~\\.dsh-dev\\sub' }, expected: resolve(fakeHome, '.dsh-dev/sub') },
    { label: 'tilde multiple slashes stay under home', env: { DSH_HOME: '~///nested/dsh' }, expected: resolve(fakeHome, 'nested/dsh') },
    { label: 'trimmed tilde path', env: { DSH_HOME: '  ~/trimmed-dsh  ' }, expected: resolve(fakeHome, 'trimmed-dsh') },
    { label: 'tilde-prefixed other username is never mangled', env: { DSH_HOME: '~otheruser' }, expected: resolve(fakeHome, '~otheruser') },
    { label: 'tilde-prefixed other username subpath is never mangled', env: { DSH_HOME: '~otheruser/dsh' }, expected: resolve(fakeHome, '~otheruser/dsh') },
  ];

  assert.equal(resolveDesktopDiscoveryDshHome, resolveCoreDshHome, 'Desktop discovery should re-export Core SSOT resolveDshHome');

  for (const { label, env, expected } of cases) {
    assert.equal(resolveCoreDshHome({ env, home: fakeHome }), expected, `Core mismatch for ${label}`);
    assert.equal(resolveDesktopDiscoveryDshHome({ env, home: fakeHome }), expected, `Desktop discovery mismatch for ${label}`);
    assert.equal(resolveRetrievalDshHome({ env, home: fakeHome }), expected, `Retrieval mismatch for ${label}`);
    assert.equal(resolveTuiDshHome({ env, home: fakeHome }), expected, `TUI mismatch for ${label}`);
  }

  // Blank home falls back safely to os.homedir() instead of resolving against process.cwd().
  assert.equal(resolveCoreDshHome({ env: {}, home: '   ' }), join(homedir(), '.dsh'));
  assert.equal(resolveRetrievalDshHome({ env: {}, home: '' }), join(homedir(), '.dsh'));
  assert.equal(resolveTuiDshHome({ env: {}, home: '' }), join(homedir(), '.dsh'));

  // dshHomeOverride preserves trimmed override check semantics.
  assert.equal(dshHomeOverride({}), '');
  assert.equal(dshHomeOverride({ DSH_HOME: '   ' }), '');
  assert.equal(dshHomeOverride({ DSH_HOME: ' .dsh-dev ' }), '.dsh-dev');
});

test('Desktop config-store and discovery resolve relative and tilde DSH_HOME identically under home', async (t) => {
  const prevDshHome = process.env.DSH_HOME;
  t.after(() => {
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
  });

  const fakeHome = resolve(tmpdir(), 'dsh-home-desktop-parity');
  for (const [raw, expected] of [
    ['.dsh-rel-desktop', resolve(fakeHome, '.dsh-rel-desktop')],
    ['~/.dsh-tilde-desktop', resolve(fakeHome, '.dsh-tilde-desktop')],
    ['~otheruser/dsh', resolve(fakeHome, '~otheruser/dsh')],
  ]) {
    const env = { DSH_HOME: raw };
    const store = createConfigStore({ env, home: fakeHome });
    assert.equal(store.dshHome, expected, `createConfigStore.dshHome mismatch for ${raw}`);
    assert.equal(store.configPath, join(expected, 'study', 'desktop.json'));
    const dirs = listDshRetrievalDirs({ env, home: fakeHome });
    assert.equal(
      dirs[0].dir,
      join(expected, 'profiles', 'desktop', 'node_modules', '@ericwang1358', 'studyhub-retrieval'),
      `listDshRetrievalDirs mismatch for ${raw}`,
    );
  }
});

test('Core dshHome/studyHomePath and Retrieval readEndpoint/mount resolve relative and tilde DSH_HOME against homedir, never cwd', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'dsh-home-cwd-isolation-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));

  const fakeHome = join(sandbox, 'user-home');
  const fakeCwd = join(sandbox, 'unrelated-cwd');
  await Promise.all([mkdir(fakeHome, { recursive: true }), mkdir(fakeCwd, { recursive: true })]);

  const scenarios = [
    {
      name: 'relative DSH_HOME',
      dshEnv: '.dsh-rel-test',
      expectedDshHome: resolve(fakeHome, '.dsh-rel-test'),
      cwdDecoyDir: join(fakeCwd, '.dsh-rel-test', 'study'),
      endpoint: 'https://home-rel.example',
    },
    {
      name: 'tilde DSH_HOME',
      dshEnv: '~/.dsh-tilde-test',
      expectedDshHome: resolve(fakeHome, '.dsh-tilde-test'),
      cwdDecoyDir: join(fakeCwd, '~', '.dsh-tilde-test', 'study'),
      endpoint: 'https://home-tilde.example',
    },
  ];

  const probeScript = `
    import { dshHome, studyHomePath } from ${JSON.stringify(CORE_MODULE_URL)};
    import { mount, readEndpoint } from ${JSON.stringify(RETRIEVAL_MODULE_URL)};
    let captured = null;
    const ctx = { plugin: (_client, cfg) => { captured = cfg; } };
    const mounted = await mount(ctx, {
      node: '22.19.0',
      resolveEntry: () => '/fake/mcp-local-rag/index.js',
      loadClient: async () => ({ name: 'fake-client' }),
      heal: async () => ({}),
      warn: () => {},
    });
    const endpoint = await readEndpoint();
    process.stdout.write(JSON.stringify({
      coreDshHome: dshHome(),
      audioPath: studyHomePath('audio.json'),
      endpoint,
      mounted,
      dbPath: captured?.env?.DB_PATH ?? null,
      hfEndpoint: captured?.env?.HF_ENDPOINT ?? null,
    }));
  `;

  for (const scenario of scenarios) {
    const expectedStudyDir = join(scenario.expectedDshHome, 'study');
    await Promise.all([
      mkdir(expectedStudyDir, { recursive: true }),
      mkdir(scenario.cwdDecoyDir, { recursive: true }),
    ]);
    await Promise.all([
      writeFile(join(expectedStudyDir, 'retrieval.json'), JSON.stringify({ hfEndpoint: scenario.endpoint }), 'utf8'),
      writeFile(join(scenario.cwdDecoyDir, 'retrieval.json'), JSON.stringify({ hfEndpoint: 'https://wrong-cwd.example' }), 'utf8'),
    ]);

    const { stdout } = await execFileAsync(
      process.execPath,
      ['--input-type=module', '-e', probeScript],
      {
        cwd: fakeCwd,
        timeout: 15_000,
        env: {
          ...process.env,
          HOME: fakeHome,
          USERPROFILE: fakeHome,
          DSH_HOME: scenario.dshEnv,
        },
      },
    );

    const actual = JSON.parse(stdout);
    assert.equal(actual.coreDshHome, scenario.expectedDshHome, `${scenario.name}: Core dshHome()`);
    assert.equal(actual.audioPath, join(scenario.expectedDshHome, 'study', 'audio.json'), `${scenario.name}: Core studyHomePath()`);
    assert.equal(actual.endpoint, scenario.endpoint, `${scenario.name}: Retrieval readEndpoint() must read from homedir, not cwd`);
    assert.equal(actual.mounted?.mounted, true, `${scenario.name}: Retrieval mount()`);
    assert.equal(actual.dbPath, join(scenario.expectedDshHome, 'study', 'retrieval', 'lancedb'), `${scenario.name}: Retrieval mount DB_PATH`);
    assert.equal(actual.hfEndpoint, scenario.endpoint, `${scenario.name}: Retrieval mount HF_ENDPOINT`);
  }
});
