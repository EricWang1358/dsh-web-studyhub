import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import * as dshHomeMod from '../lib/runtime/dsh-home.js';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { StudyService } from '../lib/service.js';
import { resolveLibraryRoot as cliResolveLibraryRoot } from '../scripts/study-cli.mjs';

const samePath = async (actual, expected) => {
  assert.equal(await realpath(actual), await realpath(expected));
};

test('expandHomePath handles bare ~, slashes, backslashes, extra slashes, ~otheruser, relative, absolute, and blank inputs', () => {
  assert.equal(typeof dshHomeMod.expandHomePath, 'function', 'lib/runtime/dsh-home.js must export expandHomePath');
  const { expandHomePath } = dshHomeMod;
  const fakeHome = resolve(tmpdir(), 'expand-home-unit-user');
  const absPath = resolve(tmpdir(), 'expand-home-abs-dir');

  assert.equal(expandHomePath('~', fakeHome), resolve(fakeHome));
  assert.equal(expandHomePath('~/', fakeHome), resolve(fakeHome));
  assert.equal(expandHomePath('~\\', fakeHome), resolve(fakeHome));
  assert.equal(expandHomePath('~/sub', fakeHome), resolve(fakeHome, 'sub'));
  assert.equal(expandHomePath('~\\sub', fakeHome), resolve(fakeHome, 'sub'));
  assert.equal(expandHomePath('~///sub', fakeHome), resolve(fakeHome, 'sub'));
  assert.equal(expandHomePath('~\\\\sub\\nested', fakeHome), resolve(fakeHome, 'sub', 'nested'));
  assert.equal(expandHomePath('  ~/trimmed/lib  ', fakeHome), resolve(fakeHome, 'trimmed', 'lib'));
  assert.equal(expandHomePath('~otheruser/sub', fakeHome), '~otheruser/sub');
  assert.equal(expandHomePath('relative/path', fakeHome), 'relative/path');
  assert.equal(expandHomePath(absPath, fakeHome), absPath);
  assert.equal(expandHomePath('', fakeHome), '');
  assert.equal(expandHomePath('   ', fakeHome), '');
  assert.equal(expandHomePath(null, fakeHome), '');
  assert.equal(expandHomePath(undefined, fakeHome), '');
  assert.equal(expandHomePath('~/fallback-home', '   '), resolve(homedir(), 'fallback-home'));
});

test('STUDYHUB_LIBRARY=~/..., ~\\..., ~///... match study-cli 1:1 when cwd !== home and never create cwd/~', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'lib-tilde-env-'));
  const prevCwd = process.cwd();
  const prevDshHome = process.env.DSH_HOME;
  t.after(async () => {
    process.chdir(prevCwd);
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const home = join(sandbox, 'home');
  const cwd = join(sandbox, 'unrelated-cwd');
  const dshHome = join(sandbox, 'dsh-home');
  const targetLib = join(home, 'my-study');
  await Promise.all([
    mkdir(targetLib, { recursive: true }),
    mkdir(cwd, { recursive: true }),
    mkdir(join(dshHome, 'study'), { recursive: true }),
  ]);
  const seed = new StudyService(targetLib);
  try {
    await seed.call('course.save', { name: 'Tilde Env Course' });
  } finally {
    await seed.dispose();
  }

  process.chdir(cwd);

  for (const raw of ['~/my-study', '~\\my-study', '~///my-study']) {
    const cliRoot = await cliResolveLibraryRoot({ env: { STUDYHUB_LIBRARY: raw }, cwd, getHome: () => home });
    const store = createConfigStore({
      env: { DSH_HOME: dshHome, STUDYHUB_LIBRARY: raw },
      home,
      documentsDir: join(home, 'Documents'),
    });
    const loaded = await store.load();
    assert.equal(loaded.library.rootSource, 'config', `rootSource for ${raw}`);
    assert.equal(loaded.library.problem, null, `problem for ${raw}`);
    await samePath(loaded.library.root, cliRoot);
    await samePath(loaded.library.root, targetLib);
    assert.equal(existsSync(join(cwd, '~')), false, `must not create literal cwd/~ for ${raw}`);
  }
});

test('STUDYHUB_LIBRARY=~/dsh-ws unwraps .dsh-study workspace identically to study-cli without creating cwd/~', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'lib-tilde-ws-'));
  const prevCwd = process.cwd();
  const prevDshHome = process.env.DSH_HOME;
  t.after(async () => {
    process.chdir(prevCwd);
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const home = join(sandbox, 'home');
  const cwd = join(sandbox, 'unrelated-cwd');
  const dshHome = join(sandbox, 'dsh-home');
  const wsDir = join(home, 'dsh-ws');
  const nestedLib = join(wsDir, '.dsh-study');
  await Promise.all([
    mkdir(nestedLib, { recursive: true }),
    mkdir(cwd, { recursive: true }),
    mkdir(join(dshHome, 'study'), { recursive: true }),
  ]);
  const seed = new StudyService(nestedLib);
  try {
    await seed.call('course.save', { name: 'DSH Workspace Course' });
  } finally {
    await seed.dispose();
  }

  process.chdir(cwd);

  const cliRoot = await cliResolveLibraryRoot({ env: { STUDYHUB_LIBRARY: '~/dsh-ws' }, cwd, getHome: () => home });
  const store = createConfigStore({
    env: { DSH_HOME: dshHome, STUDYHUB_LIBRARY: '~/dsh-ws' },
    home,
    documentsDir: join(home, 'Documents'),
  });
  const loaded = await store.load();
  await samePath(cliRoot, nestedLib);
  await samePath(loaded.library.root, cliRoot);
  await samePath(loaded.library.pickedRoot, wsDir);
  assert.equal(loaded.library.problem, null);
  assert.equal(existsSync(join(cwd, '~')), false);
});

test('desktop.json libraryRoot with ~/... and ~\\... resolves against home when cwd !== home', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'lib-tilde-cfg-'));
  const prevCwd = process.cwd();
  const prevDshHome = process.env.DSH_HOME;
  t.after(async () => {
    process.chdir(prevCwd);
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const home = join(sandbox, 'home');
  const cwd = join(sandbox, 'unrelated-cwd');
  const dshHome = join(sandbox, 'dsh-home');
  const targetLib = join(home, 'my-study');
  await Promise.all([
    mkdir(targetLib, { recursive: true }),
    mkdir(cwd, { recursive: true }),
    mkdir(join(dshHome, 'study'), { recursive: true }),
  ]);

  process.chdir(cwd);

  for (const raw of ['~/my-study', '~\\my-study']) {
    await writeFile(join(dshHome, 'study', 'desktop.json'), JSON.stringify({ libraryRoot: raw }), 'utf8');
    const store = createConfigStore({
      env: { DSH_HOME: dshHome },
      home,
      documentsDir: join(home, 'Documents'),
    });
    const loaded = await store.load();
    assert.equal(loaded.library.rootSource, 'custom', `rootSource for ${raw}`);
    assert.equal(loaded.library.problem, null, `problem for ${raw}`);
    await samePath(loaded.library.root, targetLib);
    assert.equal(existsSync(join(cwd, '~')), false, `must not create literal cwd/~ for ${raw}`);
  }
});

test('saveLibraryRoot and Desktop binding.set accept ~/..., ~\\..., ~///... and still reject relative and ~otheruser paths', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'lib-tilde-save-'));
  const prevCwd = process.cwd();
  const prevDshHome = process.env.DSH_HOME;
  let host = null;
  t.after(async () => {
    process.chdir(prevCwd);
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await host?.dispose().catch(() => {});
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const home = join(sandbox, 'home');
  const cwd = join(sandbox, 'unrelated-cwd');
  const dshHome = join(sandbox, 'dsh-home');
  const expectedLib = resolve(home, 'my-study');
  const dshWsDir = join(home, 'dsh-ws');
  const dshWsNested = join(dshWsDir, '.dsh-study');
  await Promise.all([
    mkdir(home, { recursive: true }),
    mkdir(cwd, { recursive: true }),
    mkdir(join(dshHome, 'study'), { recursive: true }),
    mkdir(dshWsNested, { recursive: true }),
  ]);
  await writeFile(join(dshWsNested, 'study-workspace.json'), '{}\n', 'utf8');

  process.chdir(cwd);

  const store = createConfigStore({
    env: { DSH_HOME: dshHome },
    home,
    documentsDir: join(home, 'Documents'),
  });

  for (const raw of ['~/my-study', '~\\my-study', '~///my-study']) {
    const saved = await store.saveLibraryRoot(raw);
    await samePath(saved, expectedLib);
    const persisted = JSON.parse(await readFile(store.configPath, 'utf8'));
    await samePath(persisted.libraryRoot, expectedLib);
    assert.equal(existsSync(join(cwd, '~')), false, `saveLibraryRoot(${raw}) must not create cwd/~`);
  }

  for (const invalid of ['my-study', '~otheruser/study']) {
    await assert.rejects(
      store.saveLibraryRoot(invalid),
      (err) => err?.code === 'invalid-library-root',
      `saveLibraryRoot(${invalid}) must still reject with invalid-library-root`,
    );
  }

  // Verify createDesktopHost binding.set with ~/...
  await store.saveLibraryRoot('');
  host = await createDesktopHost({
    configStore: store,
    providerDiscovery: { scan: async () => [], getCached: () => [], findReadyAgyPath: () => '', findReadyCodexPath: () => '' },
    openaiComplete: () => async () => '',
    agyComplete: () => async () => '',
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => ({ ok: true }),
    ensureDir: (dirPath) => mkdir(dirPath, { recursive: true }),
  });

  const res = await host.call('binding.set', { root: '~/my-study' });
  assert.equal(res.ok, true, `binding.set failed: ${JSON.stringify(res.error)}`);
  assert.equal(res.value.rootSource, 'custom');
  await samePath(res.value.root, expectedLib);
  assert.equal(existsSync(join(cwd, '~')), false);

  const wsRes = await host.call('binding.set', { root: '~/dsh-ws' });
  assert.equal(wsRes.ok, true, `binding.set ~/dsh-ws failed: ${JSON.stringify(wsRes.error)}`);
  assert.equal(wsRes.value.rootSource, 'custom');
  await samePath(wsRes.value.root, dshWsNested);
  await samePath(wsRes.value.pickedRoot, dshWsDir);
  assert.equal(existsSync(join(cwd, '~')), false);
});

test('STUDYHUB_LIBRARY=~, desktop.json libraryRoot=~, and saveLibraryRoot(~) respect configPath containment under default ~/.dsh and work under external DSH_HOME', async (t) => {
  const sandbox = await mkdtemp(join(tmpdir(), 'lib-tilde-bare-'));
  const prevCwd = process.cwd();
  const prevDshHome = process.env.DSH_HOME;
  t.after(async () => {
    process.chdir(prevCwd);
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
    await rm(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  const home = join(sandbox, 'home');
  const cwd = join(sandbox, 'unrelated-cwd');
  const externalDshHome = join(sandbox, 'external-dsh-home');
  const defaultDocuments = join(home, 'Documents');
  await Promise.all([
    mkdir(home, { recursive: true }),
    mkdir(cwd, { recursive: true }),
    mkdir(join(home, '.dsh', 'study'), { recursive: true }),
    mkdir(join(externalDshHome, 'study'), { recursive: true }),
  ]);

  process.chdir(cwd);

  // Default ~/.dsh sits inside home -> ~ must be rejected by isInsidePath(configPath, candidate)
  const defaultLoadStore = createConfigStore({
    env: { STUDYHUB_LIBRARY: '~' },
    home,
    documentsDir: defaultDocuments,
  });
  const blocked = await defaultLoadStore.load();
  assert.ok(blocked.library.problem, 'STUDYHUB_LIBRARY=~ under default ~/.dsh must report containment problem');
  assert.match(blocked.library.problem.reason, /配置文件/);
  assert.equal(blocked.library.rootSource, 'default');
  await samePath(blocked.library.root, join(defaultDocuments, 'StudyHub'));
  assert.equal(existsSync(join(cwd, '~')), false, 'must never create literal cwd/~');

  await writeFile(join(home, '.dsh', 'study', 'desktop.json'), JSON.stringify({ libraryRoot: '~' }), 'utf8');
  const defaultCfgStore = createConfigStore({
    env: {},
    home,
    documentsDir: defaultDocuments,
  });
  const blockedCfg = await defaultCfgStore.load();
  assert.ok(blockedCfg.library.problem, 'desktop.json libraryRoot=~ under default ~/.dsh must report containment problem');
  assert.match(blockedCfg.library.problem.reason, /配置文件/);
  assert.equal(blockedCfg.library.rootSource, 'default');
  await samePath(blockedCfg.library.root, join(defaultDocuments, 'StudyHub'));
  assert.equal(existsSync(join(cwd, '~')), false, 'must never create literal cwd/~');

  const defaultSaveStore = createConfigStore({
    env: {},
    home,
    documentsDir: defaultDocuments,
  });
  await assert.rejects(
    defaultSaveStore.saveLibraryRoot('~'),
    (err) => err?.code === 'invalid-library-root' && /配置文件/.test(err.message),
  );
  assert.equal(existsSync(join(cwd, '~')), false);

  // External DSH_HOME sits outside home -> ~ resolves cleanly to home
  const externalLoadStore = createConfigStore({
    env: { DSH_HOME: externalDshHome, STUDYHUB_LIBRARY: '~' },
    home,
    documentsDir: defaultDocuments,
  });
  const allowed = await externalLoadStore.load();
  assert.equal(allowed.library.problem, null);
  assert.equal(allowed.library.rootSource, 'config');
  await samePath(allowed.library.root, home);

  const externalSaveStore = createConfigStore({
    env: { DSH_HOME: externalDshHome },
    home,
    documentsDir: defaultDocuments,
  });
  const savedHome = await externalSaveStore.saveLibraryRoot('~');
  await samePath(savedHome, home);
  assert.equal(existsSync(join(cwd, '~')), false);
});
