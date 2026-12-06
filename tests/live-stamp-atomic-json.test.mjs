import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename as fsRename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { packageIntact, readJson, recordPackage, writeJson } from '../lib/live-local-files.js';
import { createLiveLocalInstaller, effectiveLiveLocal, liveLocalLayout } from '../lib/live-local-install.js';
import { createLiveLoopbackInstaller, liveLoopbackLayout, loopbackIntact } from '../lib/live-loopback-install.js';
import { fakeFetch, fakePins, liveLocalHome } from './helpers/live-local-fakes.mjs';

const drives = async () => [{ root: 'C:\\', freeMb: 50_000, totalMb: 100_000, system: true }];
const sha256Hex = data => createHash('sha256').update(data).digest('hex');

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return dir;
}

async function listTmpFiles(dir) {
  return (await readdir(dir)).filter(name => name.endsWith('.tmp'));
}

async function localHarness(t, extraSeams = {}) {
  const where = await liveLocalHome(t), fake = fakePins(), net = fakeFetch(fake.files);
  const seams = {
    arch: 'x64',
    pins: { ...fake.pins, platforms: { [`${process.platform}-x64`]: fake.pins.platforms['win32-x64'] } },
    fetch: net.fetch,
    drives,
    freeMegabytes: async () => 50_000,
    checkEngine: async () => ({ version: 'fake' }),
    legacyModelFolders: [],
    marginMb: 1,
    ...extraSeams,
  };
  const installer = createLiveLocalInstaller(seams);
  const layout = liveLocalLayout(where.location, { arch: 'x64', seams });
  const run = async (args = {}) => {
    await installer.start({ confirm: true, location: where.location, ...args });
    await installer.idle();
    return installer.status();
  };
  return { ...where, fake, net, seams, installer, layout, run };
}

test('readJson strips UTF-8 BOM and rejects JSON arrays, primitives, and corrupt text', async t => {
  const dir = await tempDir(t, 'live-stamp-read-');
  const file = join(dir, '.verified.json');

  await writeFile(file, '\uFEFF{"model.int8.onnx":"abc123","nested":{"ok":true}}\n', 'utf8');
  assert.deepEqual(await readJson(file), { 'model.int8.onnx': 'abc123', nested: { ok: true } });

  for (const raw of ['[]', '[1, 2]', '\uFEFF[1, 2]', 'null', 'true', '42', '"hello"', '{ broken']) {
    await writeFile(file, raw, 'utf8');
    const parsed = await readJson(file);
    assert.equal(Array.isArray(parsed), false, `must never return Array for ${raw}`);
    assert.deepEqual(parsed, {}, `must fall back to {} for ${raw}`);
  }
});

test('writeJson writes atomically via temp file + rename, preserves prior file on error, and cleans up .tmp', async t => {
  const dir = await tempDir(t, 'live-stamp-write-');
  const file = join(dir, 'nested', '.verified.json');
  const initial = `${JSON.stringify({ keep: 'original' }, null, 2)}\n`;
  await writeJson(file, { keep: 'original' });
  assert.equal(await readFile(file, 'utf8'), initial);

  const seenRenames = [];
  await assert.rejects(
    writeJson(file, { keep: 'corrupted' }, {
      rename: async (from, to) => {
        seenRenames.push({ from, to });
        assert.match(from, /\.tmp$/);
        assert.equal(to, file);
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      },
    }),
    { code: 'ENOSPC' },
  );
  assert.equal(seenRenames.length, 1);
  assert.equal(await readFile(file, 'utf8'), initial, 'failed atomic write must preserve prior stamp bytes');
  assert.deepEqual(await listTmpFiles(dirname(file)), [], 'failed atomic write must remove temp file');

  let attempts = 0;
  await writeJson(file, { keep: 'retried' }, {
    wait: () => Promise.resolve(),
    rename: async (from, to) => {
      attempts += 1;
      if (attempts <= 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      return fsRename(from, to);
    },
  });
  assert.equal(attempts, 3);
  assert.deepEqual(await readJson(file), { keep: 'retried' });
  assert.deepEqual(await listTmpFiles(dirname(file)), []);
});

test('recordPackage handles BOM and corrupt array stamps without spread pollution, and preserves prior stamp on failure', async t => {
  const dir = await tempDir(t, 'live-stamp-pkg-');
  const stampFile = join(dir, 'engine', '.verified.json');
  const modules = join(dir, 'engine', 'node_modules');
  await mkdir(join(modules, 'pkg-a'), { recursive: true });
  await mkdir(join(modules, 'pkg-b'), { recursive: true });
  await writeFile(join(modules, 'pkg-a', 'index.js'), 'export const a = 1;\n');
  await writeFile(join(modules, 'pkg-b', 'index.js'), 'export const b = 2;\n');

  // 1. Existing UTF-8 BOM stamp is preserved when recording a second package.
  const first = await recordPackage(stampFile, modules, 'pkg-a', '1.0.0');
  const bomBytes = `\uFEFF${JSON.stringify(first, null, 2)}\n`;
  await writeFile(stampFile, bomBytes, 'utf8');
  const both = await recordPackage(stampFile, modules, 'pkg-b', '1.0.0');
  assert.deepEqual(Object.keys(both.packages).sort(), ['pkg-a', 'pkg-b']);
  assert.equal(await packageIntact(both, modules, 'pkg-a', '1.0.0'), true);
  assert.equal(await packageIntact(both, modules, 'pkg-b', '1.0.0'), true);

  // 2. Top-level array or array `packages` never pollutes recorded keys with numeric indices.
  for (const malformed of ['[1, 2]', JSON.stringify({ version: '1.0.0', packages: [1, 2] })]) {
    await writeFile(stampFile, malformed, 'utf8');
    assert.equal(await packageIntact(JSON.parse(malformed), modules, '0', '1.0.0'), false);
    const cleaned = await recordPackage(stampFile, modules, 'pkg-a', '1.0.0');
    assert.deepEqual(Object.keys(cleaned.packages), ['pkg-a']);
    assert.equal(Object.hasOwn(cleaned.packages, '0'), false);
  }

  // 2b. Half-corrupt file entries (null / non-object / bad size / empty or short sha256) return false safely without throwing.
  const nativeBytes = Buffer.from('native-addon-bytes');
  await writeFile(join(modules, 'pkg-a', 'addon.node'), nativeBytes);
  const corruptEntries = [
    { 'index.js': null },
    { 'index.js': 'bad' },
    { 'index.js': { size: -1, sha256: 'a'.repeat(64) } },
    { 'index.js': { size: 1.5, sha256: 'a'.repeat(64) } },
    { 'addon.node': { size: nativeBytes.length, sha256: '' } },
    { 'addon.node': { size: nativeBytes.length, sha256: 'short' } },
  ];
  for (const entries of corruptEntries) {
    assert.equal(
      await packageIntact({ version: '1.0.0', packages: { 'pkg-a': entries } }, modules, 'pkg-a', '1.0.0'),
      false,
      `corrupt entry must return false: ${JSON.stringify(entries)}`,
    );
  }
  // Even if the native path is replaced with a directory so stat() succeeds on its size while hashOf() fails (EISDIR -> ''),
  // an empty sha256 must never match '' === '' as intact.
  const lockedDir = join(modules, 'pkg-a', 'locked.node');
  await mkdir(lockedDir, { recursive: true });
  const dirSize = (await stat(lockedDir)).size;
  assert.equal(
    await packageIntact({ version: '1.0.0', packages: { 'pkg-a': { 'locked.node': { size: dirSize, sha256: '' } } } }, modules, 'pkg-a', '1.0.0'),
    false,
    'empty sha256 must never match a failed hashOf() fallback',
  );
  await rm(lockedDir, { recursive: true, force: true });

  // 3. Atomic replace failure preserves prior valid stamp and leaves zero .tmp files.
  const before = await readFile(stampFile, 'utf8');
  let renameCalled = false;
  await assert.rejects(
    recordPackage(stampFile, modules, 'pkg-b', '1.0.0', {
      rename: async (from, to) => {
        renameCalled = true;
        assert.equal(to, stampFile);
        throw Object.assign(new Error('i/o error'), { code: 'EIO' });
      },
    }),
    { code: 'EIO' },
  );
  assert.equal(renameCalled, true, 'recordPackage must replace stamp via atomic rename');
  assert.equal(await readFile(stampFile, 'utf8'), before);
  assert.deepEqual(await listTmpFiles(dirname(stampFile)), []);
});

test('live-local installer reads BOM stamps without redownloading and heals array model stamps', async t => {
  const h = await localHarness(t);
  const installed = await h.run();
  assert.equal(installed.status, 'complete', JSON.stringify(installed.error));

  // Rewrite engine package.json with a leading UTF-8 BOM (and refresh its recorded size/hash), then prefix both stamps with UTF-8 BOM.
  const pkgPath = join(h.layout.enginePath, 'package.json');
  const pkgRaw = await readFile(pkgPath, 'utf8');
  await writeFile(pkgPath, `\uFEFF${pkgRaw}`, 'utf8');
  await recordPackage(h.layout.engineStamp, h.layout.modules, h.fake.pins.engine.name, h.fake.pins.engineVersion);
  const engineRaw = await readFile(h.layout.engineStamp, 'utf8');
  const modelRaw = await readFile(h.layout.stamp, 'utf8');
  await writeFile(h.layout.engineStamp, `\uFEFF${engineRaw}`, 'utf8');
  await writeFile(h.layout.stamp, `\uFEFF${modelRaw}`, 'utf8');

  const statusWithBom = await h.installer.status();
  assert.equal(statusWithBom.installed, true);
  assert.equal(statusWithBom.ready, true);
  assert.ok(await effectiveLiveLocal({ seams: h.seams }));
  const requestsBefore = h.net.requests.length;
  assert.equal((await h.run()).status, 'complete');
  assert.equal(h.net.requests.length, requestsBefore, 'BOM stamps must not force re-downloads');

  // Corrupt model stamp with a JSON array [1, 2]; installer must detect and heal to a plain object.
  await writeFile(h.layout.stamp, '[1, 2]\n', 'utf8');
  assert.equal((await h.installer.status()).installed, false);
  const healed = await h.run();
  assert.equal(healed.status, 'complete', JSON.stringify(healed.error));
  assert.equal(healed.installed, true);
  const parsedModelStamp = JSON.parse(await readFile(h.layout.stamp, 'utf8'));
  assert.equal(Array.isArray(parsedModelStamp), false);
  for (const pin of h.fake.pins.model) {
    assert.equal(parsedModelStamp[pin.name], pin.sha256);
  }
});

test('live-local installer writes engine and model stamps atomically (both per-pin and post-loop) and preserves prior stamp on ENOSPC', async t => {
  const initialDshHome = process.env.DSH_HOME;

  // A. Engine stage stamp replace failure preserves prior engine/.verified.json and leaves no .tmp.
  await t.test('engine stage preserves prior stamp on ENOSPC', async sub => {
    let failEngineStamp = false;
    let targetStamp = '';
    const stampRenames = [];
    const rename = async (from, to) => {
      if (failEngineStamp && to === targetStamp) {
        stampRenames.push({ from, to });
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      }
      return fsRename(from, to);
    };
    const h = await localHarness(sub, { rename });
    targetStamp = h.layout.engineStamp;
    assert.equal((await h.run()).status, 'complete');
    await rm(join(h.layout.nativePath, 'sherpa-onnx.node'));
    const sentinel = `${JSON.stringify({ version: 'old', packages: { kept: { 'a.js': { size: 1, sha256: 'x' } } } }, null, 2)}\n`;
    await writeFile(h.layout.engineStamp, sentinel, 'utf8');
    failEngineStamp = true;
    const failed = await h.run();
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error.code, 'no-space');
    assert.equal(stampRenames.length, 1, 'engine stamp write must go through atomic rename');
    assert.equal(await readFile(h.layout.engineStamp, 'utf8'), sentinel, 'prior engine stamp must stay intact');
    assert.deepEqual(await listTmpFiles(dirname(h.layout.engineStamp)), []);
  });

  // B. Model stage: fresh install writes stamp once per downloaded pin (no redundant trailing write), and per-pin ENOSPC preserves prior stamp.
  await t.test('model stage per-pin write avoids redundant trailing fsync and preserves prior stamp on ENOSPC', async sub => {
    let failModelStamp = false;
    let targetStamp = '';
    const stampRenames = [];
    const rename = async (from, to) => {
      if (to === targetStamp) {
        stampRenames.push({ from, to });
        if (failModelStamp) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      }
      return fsRename(from, to);
    };
    const h = await localHarness(sub, { rename });
    targetStamp = h.layout.stamp;
    assert.equal((await h.run()).status, 'complete');
    assert.equal(stampRenames.length, h.fake.pins.model.length, 'fresh install should write model stamp once per downloaded pin without a redundant trailing write');

    stampRenames.length = 0;
    await rm(join(h.layout.modelDir, h.fake.pins.model[0].name));
    const sentinel = `${JSON.stringify({ prior: 'preserved-per-pin' }, null, 2)}\n`;
    await writeFile(h.layout.stamp, sentinel, 'utf8');
    failModelStamp = true;
    const failed = await h.run();
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error.code, 'no-space');
    assert.equal(stampRenames.length, 1, 'per-pin model stamp write must go through atomic rename');
    assert.equal(await readFile(h.layout.stamp, 'utf8'), sentinel, 'prior model stamp must stay intact on per-pin write failure');
    assert.deepEqual(await listTmpFiles(h.layout.modelDir), []);
  });

  // C. Model stage post-loop stamp write (when every model file is already verified on disk) also uses atomic writeJson.
  await t.test('model stage post-loop heal writes atomically and preserves prior stamp on ENOSPC', async sub => {
    let failPostLoopStamp = false;
    let targetStamp = '';
    const stampRenames = [];
    const rename = async (from, to) => {
      if (failPostLoopStamp && to === targetStamp) {
        stampRenames.push({ from, to });
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      }
      return fsRename(from, to);
    };
    const h = await localHarness(sub, { rename });
    targetStamp = h.layout.stamp;
    assert.equal((await h.run()).status, 'complete');
    // Replace stamp with a valid sentinel missing the model keys while model files remain intact on disk:
    // the loop takes the `verified(target, pin)` continue path for every pin and only hits the post-loop write.
    const sentinel = `${JSON.stringify({ prior: 'preserved-post-loop' }, null, 2)}\n`;
    await writeFile(h.layout.stamp, sentinel, 'utf8');
    failPostLoopStamp = true;
    const failed = await h.run();
    assert.equal(failed.status, 'failed');
    assert.equal(failed.error.code, 'no-space');
    assert.equal(stampRenames.length, 1, 'post-loop model stamp write must go through atomic rename');
    assert.equal(await readFile(h.layout.stamp, 'utf8'), sentinel, 'prior model stamp must stay intact on post-loop write failure');
    assert.deepEqual(await listTmpFiles(h.layout.modelDir), []);
  });

  assert.equal(process.env.DSH_HOME, initialDshHome, 'subtests must restore DSH_HOME without FIFO leakage');
});

test('live-loopback installer reads BOM stamps, rejects array stamps, and writes bin/.verified.json atomically', async t => {
  const where = await liveLocalHome(t);
  const location = join(where.dir, 'Loopback');
  const fakeExe = Buffer.from('MZ-loopback-atomic-test-binary');
  const layout = liveLoopbackLayout(location);

  let failStamp = false;
  const stampRenames = [];
  const installer = createLiveLoopbackInstaller({
    osPlatform: 'win32',
    arch: 'x64',
    cscPath: 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe',
    drives,
    freeMegabytes: async () => 50_000,
    compile: async ({ outExe }) => {
      await writeFile(outExe, fakeExe);
      return { code: 0, stdout: '', stderr: '' };
    },
    probeHelper: async () => ({ ok: true, device: 'Speakers' }),
    rename: async (from, to) => {
      if (to === layout.stamp) stampRenames.push({ from, to });
      if (failStamp && to === layout.stamp) {
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
      }
      return fsRename(from, to);
    },
  });

  // 1. Clean install succeeds and writes bin/.verified.json via atomic rename.
  await installer.start({ confirm: true, location });
  await installer.idle();
  const ok = await installer.status();
  assert.equal(ok.status, 'complete', JSON.stringify(ok.error));
  assert.equal(ok.ready, true);
  assert.equal(stampRenames.length, 1, 'initial loopback stamp write must go through atomic rename');
  assert.equal((await readJson(layout.stamp)).exeSha256, sha256Hex(fakeExe));

  // 2. UTF-8 BOM stamp still reads intact; array stamp reads not intact.
  const rawStamp = await readFile(layout.stamp, 'utf8');
  await writeFile(layout.stamp, `\uFEFF${rawStamp}`, 'utf8');
  assert.equal(await loopbackIntact(layout), true, 'BOM-prefixed loopback stamp must remain intact');

  await writeFile(layout.stamp, '[1, 2]\n', 'utf8');
  assert.equal(await loopbackIntact(layout), false, 'array loopback stamp must not be treated as intact');

  // 3. Atomic failure during compile repair preserves prior bin/.verified.json and leaves no .tmp.
  const priorStamp = `${JSON.stringify({ helperVersion: 'old-version', keep: true }, null, 2)}\n`;
  await writeFile(layout.stamp, priorStamp, 'utf8');
  failStamp = true;
  await installer.start({ confirm: true, location });
  await installer.idle();
  const failed = await installer.status();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error.code, 'no-space');
  assert.equal(stampRenames.length, 2, 'repair loopback stamp write must go through atomic rename');
  assert.equal(await readFile(layout.stamp, 'utf8'), priorStamp, 'prior loopback stamp must stay intact');
  assert.deepEqual(await listTmpFiles(layout.binDir), []);
});
