import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import lockfile from 'proper-lockfile';
import {
  INDEX_KEY_VERSION,
  INDEX_TOOLS,
  RESET_MARKER,
  buildIndex,
  contentHash,
  indexLockPath,
  manifestPath,
  readManifest,
  readResetMarker,
  retrievalHome,
  withIndexLock,
  writeManifest,
  writeResetMarker,
} from '../lib/retrieval-index.js';
import { repairIndex } from '../lib/contexts/generation/retrieval/repair-index.js';
import { retrievalSettingsPath, saveRetrievalSettings } from '../lib/retrieval-settings.js';
import { StudyService } from '../lib/service.js';
import { createFakeModel } from '../scripts/fake-model.mjs';

const CAN_CHMOD = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;

function legacyManifestFile(root) {
  return join(retrievalHome(), 'manifests', `${createHash('sha256').update(String(root)).digest('hex').slice(0, 16)}.json`);
}

async function withIsolatedHome(t, prefix = 'retrieval-index-safety-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  const home = join(dir, 'home');
  const root = join(dir, 'lib');
  await mkdir(root, { recursive: true });
  const prevHome = process.env.DSH_HOME;
  const prevRetry = process.env.STUDY_FS_RETRY_MS;
  process.env.DSH_HOME = home;
  process.env.STUDY_FS_RETRY_MS = '1';
  t.after(async () => {
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    if (prevRetry === undefined) delete process.env.STUDY_FS_RETRY_MS;
    else process.env.STUDY_FS_RETRY_MS = prevRetry;
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { dir, home, root };
}

function fakePort({ failFirst = null } = {}) {
  const calls = [];
  return {
    calls,
    tools: () => Object.values(INDEX_TOOLS).map(name => ({ name, description: name, parameters: { type: 'object', properties: {} } })),
    call: async (name, args) => {
      calls.push({ name, args });
      if (failFirst && calls.length === 1) throw new Error(failFirst);
      return { content: [{ type: 'text', text: '{"ok":true}' }] };
    },
  };
}

const inactivePort = { tools: () => [], call: async () => ({}) };

test('readManifest, writeManifest, and buildIndex fail closed on corrupt or malformed manifest.json without overwriting disk bytes', async t => {
  const { root } = await withIsolatedHome(t);
  const target = manifestPath(root);
  await mkdir(dirname(target), { recursive: true });

  const malformedPayloads = [
    '{corrupt json',
    'null',
    '[]',
    '"just-a-string"',
    '42',
    JSON.stringify({ sources: [] }),
    JSON.stringify({ sources: 'not-an-object' }),
    JSON.stringify({ sources: { p1: null } }),
    JSON.stringify({ sources: { p1: 'bad-entry' } }),
    JSON.stringify({ sources: {}, reset: 'not-an-array' }),
    JSON.stringify({ sources: {}, keyVersion: 'v2' }),
  ];

  for (const raw of malformedPayloads) {
    await writeFile(target, raw, 'utf8');
    await assert.rejects(
      readManifest(root),
      error => error?.code === 'json-corrupt',
      `readManifest must reject corrupt payload: ${raw}`,
    );
    await assert.rejects(
      writeManifest(root, { sources: { p1: { hash: 'h', at: '2026-12-01T00:00:00.000Z' } } }),
      error => error?.code === 'json-corrupt',
      `writeManifest must refuse to overwrite corrupt payload: ${raw}`,
    );
    assert.equal(await readFile(target, 'utf8'), raw, `corrupt manifest bytes must remain intact for payload: ${raw}`);
  }

  // buildIndex with reload MUST fail closed and never flush {} over a corrupt manifest.
  const corruptRaw = '{truncated-manifest-bytes';
  await writeFile(target, corruptRaw, 'utf8');
  let saveCalls = 0;
  const port = fakePort({ failFirst: 'fetch failed: ENOTFOUND huggingface.co' });
  await assert.rejects(
    buildIndex({
      port,
      sources: [{ id: 'p1', title: 'P1', text: 'content' }],
      library: ['p1'],
      manifest: { sources: {} },
      reload: async () => ({ picked: [{ id: 'p1', title: 'P1', text: 'content' }], library: ['p1'], manifest: await readManifest(root) }),
      save: async value => {
        saveCalls += 1;
        await writeManifest(root, value);
      },
    }),
    error => error?.code === 'json-corrupt',
  );
  assert.equal(saveCalls, 0);
  assert.equal(await readFile(target, 'utf8'), corruptRaw, 'corrupt manifest must not be overwritten when reload fails');
});

test('buildIndex failing on page 1 does not flush or overwrite an existing manifest on disk', async t => {
  const { root } = await withIsolatedHome(t);
  const existing = { p0: { hash: contentHash('old'), at: '2026-12-01T00:00:00.000Z', v: INDEX_KEY_VERSION } };
  await writeManifest(root, { sources: existing });
  const beforeDisk = await readFile(manifestPath(root), 'utf8');

  let saveCalls = 0;
  const port = fakePort({ failFirst: 'fetch failed: ENOTFOUND huggingface.co' });
  await assert.rejects(
    buildIndex({
      port,
      sources: [{ id: 'p1', title: 'P1', text: 'new page' }],
      library: ['p0', 'p1'],
      manifest: { sources: {} },
      save: async value => {
        saveCalls += 1;
        await writeManifest(root, value);
      },
    }),
    error => error?.code === 'retrieval-model-download',
  );
  assert.equal(saveCalls, 0, 'a build with zero progress must not flush manifest');
  assert.equal(await readFile(manifestPath(root), 'utf8'), beforeDisk, 'existing manifest bytes stay untouched');
});

test('readManifest and writeManifest refuse future schema/keyVersion without overwriting bytes', async t => {
  const { root } = await withIsolatedHome(t);
  const target = manifestPath(root);
  await mkdir(dirname(target), { recursive: true });

  for (const future of [
    JSON.stringify({ keyVersion: INDEX_KEY_VERSION + 1, sources: {} }),
    JSON.stringify({ version: 2, keyVersion: INDEX_KEY_VERSION, sources: {} }),
  ]) {
    await writeFile(target, future, 'utf8');
    await assert.rejects(readManifest(root), error => error?.code === 'json-unsupported-version');
    await assert.rejects(writeManifest(root, { sources: {} }), error => error?.code === 'json-unsupported-version');
    assert.equal(await readFile(target, 'utf8'), future);
  }
});

test('non-ENOENT manifest read errors fail closed and never silently resurrect a stale legacy manifest', async t => {
  const { dir } = await withIsolatedHome(t);
  // Raw unnormalized path guarantees legacyManifestPath(root) !== manifestPath(root) across all OSes.
  const sub = join(dir, 'nested');
  await mkdir(sub, { recursive: true });
  const nonCanonicalRoot = `${sub}${sep}..${sep}lib`;
  const primary = manifestPath(nonCanonicalRoot);
  const legacy = legacyManifestFile(nonCanonicalRoot);
  assert.notEqual(primary, legacy, 'test precondition: legacy and primary paths must differ');

  // Seed a stale legacy manifest that MUST NOT be silently resurrected when primary is unreadable.
  await mkdir(dirname(legacy), { recursive: true });
  await writeFile(legacy, JSON.stringify({
    sources: { staleLegacy: { hash: 'legacy-hash', at: '2026-10-01T00:00:00.000Z' } },
  }), 'utf8');

  // 1) Directory at primary manifest path -> EISDIR reliably on every OS (including root/CI).
  await mkdir(primary, { recursive: true });
  await assert.rejects(
    readManifest(nonCanonicalRoot),
    error => error?.code === 'json-unreadable',
    'EISDIR on primary manifest must fail closed instead of falling back to legacy manifest',
  );
  await assert.rejects(
    writeManifest(nonCanonicalRoot, { sources: {} }),
    error => error?.code === 'json-unreadable',
  );
  assert.equal((await stat(primary)).isDirectory(), true);
  await rm(primary, { recursive: true, force: true });

  // 2) Unreadable permissions (EACCES) when running non-root on POSIX.
  if (CAN_CHMOD) {
    await writeFile(primary, JSON.stringify({ sources: { real: { hash: 'h', at: '2026-12-01T00:00:00.000Z', v: 2 } } }), 'utf8');
    await chmod(primary, 0o000);
    t.after(async () => { await chmod(primary, 0o600).catch(() => {}); });
    await assert.rejects(
      readManifest(nonCanonicalRoot),
      error => error?.code === 'json-unreadable' && error?.cause?.code === 'EACCES',
      'EACCES on primary manifest must fail closed instead of falling back to legacy manifest',
    );
    await chmod(primary, 0o600);
  }

  // 3) When primary is missing (ENOENT) and legacy fallback is corrupt or unreadable, readManifest also fails closed.
  await rm(primary, { force: true });
  await writeFile(legacy, '{corrupt-legacy', 'utf8');
  await assert.rejects(readManifest(nonCanonicalRoot), error => error?.code === 'json-corrupt');
  await rm(legacy, { force: true });
  await mkdir(legacy, { recursive: true });
  await assert.rejects(readManifest(nonCanonicalRoot), error => error?.code === 'json-unreadable');
  await rm(legacy, { recursive: true, force: true });
});

test('corrupt or unreadable reset.json fails closed instead of silently reporting pre-reset pages as indexed', async t => {
  const { root } = await withIsolatedHome(t);
  const at = '2026-12-01T00:00:00.000Z';
  await writeManifest(root, { sources: { p1: { hash: contentHash('page 1'), at, v: INDEX_KEY_VERSION } } });

  const resetFile = join(retrievalHome(), RESET_MARKER);
  for (const bad of ['{truncated', 'null', '[]', '{}', JSON.stringify({ at: 'not-a-date', reason: 'repair' })]) {
    await writeFile(resetFile, bad, 'utf8');
    await assert.rejects(readResetMarker(), error => error?.code === 'json-corrupt', `readResetMarker must fail closed on: ${bad}`);
    await assert.rejects(readManifest(root), error => error?.code === 'json-corrupt', `readManifest must fail closed on corrupt reset.json: ${bad}`);
    await assert.rejects(
      writeResetMarker({ at: '2026-12-03T00:00:00.000Z', reason: 'repair', movedTo: null }),
      error => error?.code === 'json-corrupt',
      `writeResetMarker without recoverCorrupt must not clobber corrupt reset.json: ${bad}`,
    );
    assert.equal(await readFile(resetFile, 'utf8'), bad);
  }

  // Future version reset.json refuses both read and write (even with recoverCorrupt).
  const futureReset = JSON.stringify({ version: 2, at: '2026-12-02T00:00:00.000Z', reason: 'repair', movedTo: null });
  await writeFile(resetFile, futureReset, 'utf8');
  await assert.rejects(readResetMarker(), error => error?.code === 'json-unsupported-version');
  await assert.rejects(
    writeResetMarker({ at: '2026-12-03T00:00:00.000Z', reason: 'repair', movedTo: null }, { recoverCorrupt: true }),
    error => error?.code === 'json-unsupported-version',
  );
  assert.equal(await readFile(resetFile, 'utf8'), futureReset);

  // Unreadable reset.json (directory stand-in -> EISDIR).
  await rm(resetFile, { force: true });
  await mkdir(resetFile, { recursive: true });
  await assert.rejects(readResetMarker(), error => error?.code === 'json-unreadable');
  await assert.rejects(readManifest(root), error => error?.code === 'json-unreadable');
  await rm(resetFile, { recursive: true, force: true });

  if (CAN_CHMOD) {
    await writeFile(resetFile, JSON.stringify({ at: '2026-12-02T00:00:00.000Z', reason: 'repair', movedTo: null }), 'utf8');
    await chmod(resetFile, 0o000);
    t.after(async () => { await chmod(resetFile, 0o600).catch(() => {}); });
    await assert.rejects(readResetMarker(), error => error?.code === 'json-unreadable' && error?.cause?.code === 'EACCES');
    await assert.rejects(readManifest(root), error => error?.code === 'json-unreadable' && error?.cause?.code === 'EACCES');
    await chmod(resetFile, 0o600);
  }
});

test('repairIndex serializes through withIndexLock and writes reset.json + manifest.json atomically', async t => {
  const { root } = await withIsolatedHome(t);
  await writeManifest(root, { sources: { p1: { hash: contentHash('page 1'), at: '2026-12-01T00:00:00.000Z', v: INDEX_KEY_VERSION } } });

  // 1) In-process lock held -> repair queues behind holder and runs only after holder exits.
  const events = [];
  const lockAcquired = Promise.withResolvers();
  const releaseLock = Promise.withResolvers();

  const holder = withIndexLock(async () => {
    events.push('holder:enter');
    lockAcquired.resolve();
    await releaseLock.promise;
    events.push('holder:exit');
  });

  await lockAcquired.promise;

  const repairing = repairIndex({
    port: inactivePort,
    root,
    now: () => new Date('2026-12-05T12:00:00.000Z'),
  }).then(result => {
    events.push('repair:done');
    return result;
  });

  let repairResult;
  try {
    // Give the repair call a tick to queue behind holder; reset.json must not exist yet.
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(await readResetMarker(), null, 'repairIndex must wait for withIndexLock before writing reset.json');
  } finally {
    releaseLock.resolve();
    [, repairResult] = await Promise.all([holder, repairing]);
  }
  assert.deepEqual(events, ['holder:enter', 'holder:exit', 'repair:done']);
  assert.equal(repairResult.at, '2026-12-05T12:00:00.000Z');

  // Verify clean atomic writes (no leftover .tmp files) and readable state.
  const homeEntries = await readdir(retrievalHome());
  assert.deepEqual(homeEntries.filter(name => name.endsWith('.tmp')), []);
  const manifestEntries = await readdir(join(retrievalHome(), 'manifests'));
  assert.deepEqual(manifestEntries.filter(name => name.endsWith('.tmp')), []);
  assert.deepEqual(await readResetMarker(), { at: '2026-12-05T12:00:00.000Z', reason: 'repair', movedTo: null });
  const after = await readManifest(root);
  assert.deepEqual(after.sources, {});
  assert.deepEqual(after.reset, ['p1']);

  // 2) Cross-process lock held -> short-retry repair must fail with retrieval-index-locked instead of racing.
  const releaseOther = await lockfile.lock(retrievalHome(), {
    lockfilePath: indexLockPath(),
    realpath: false,
    stale: 30_000,
    update: 10_000,
    retries: 0,
  });
  try {
    await assert.rejects(
      repairIndex({
        port: inactivePort,
        root,
        now: () => new Date('2026-12-05T12:05:00.000Z'),
        lockOptions: { retries: { retries: 1, minTimeout: 10, maxTimeout: 20 } },
      }),
      error => error?.code === 'retrieval-index-locked',
    );
    assert.equal((await readResetMarker()).at, '2026-12-05T12:00:00.000Z', 'blocked repair must not overwrite reset.json while another process holds the lock');
  } finally {
    await releaseOther();
  }
});

test('repairIndex backs up corrupt manifest.json and reset.json before recovering, and aborts before moving table on unreadable/future-version files', async t => {
  const { root } = await withIsolatedHome(t);
  const home = retrievalHome();
  const table = join(home, 'lancedb', 'chunks.lance');
  const target = manifestPath(root);
  const resetFile = join(home, RESET_MARKER);

  // 1) Corrupt manifest.json + corrupt reset.json -> backs up both bytes to *.corrupt-*.bak and recovers cleanly.
  const corruptManifest = '{broken-manifest';
  const corruptReset = '{broken-reset';
  await mkdir(dirname(target), { recursive: true });
  await mkdir(join(table, '_versions'), { recursive: true });
  await writeFile(target, corruptManifest, 'utf8');
  await writeFile(resetFile, corruptReset, 'utf8');

  const repaired = await repairIndex({ port: inactivePort, root, now: () => new Date('2026-12-05T13:00:00.000Z') });
  assert.ok(repaired.movedTo);
  assert.deepEqual(await readResetMarker(), { at: '2026-12-05T13:00:00.000Z', reason: 'repair', movedTo: repaired.movedTo });
  assert.deepEqual((await readManifest(root)).sources, {});

  const resetBackups = (await readdir(home)).filter(f => f.startsWith(`${RESET_MARKER}.corrupt-`) && f.endsWith('.bak'));
  assert.equal(resetBackups.length, 1, 'corrupt reset.json must be backed up before recovery');
  assert.equal(await readFile(join(home, resetBackups[0]), 'utf8'), corruptReset);

  const manifestBackups = (await readdir(dirname(target))).filter(f => f.includes('.corrupt-') && f.endsWith('.bak'));
  assert.equal(manifestBackups.length, 1, 'corrupt manifest.json must be backed up before recovery');
  assert.equal(await readFile(join(dirname(target), manifestBackups[0]), 'utf8'), corruptManifest);

  // 2) Future-version manifest -> repairIndex refuses BEFORE moving chunks.lance aside!
  await mkdir(join(table, '_versions'), { recursive: true });
  const futureManifest = JSON.stringify({ keyVersion: INDEX_KEY_VERSION + 1, sources: {} });
  await writeFile(target, futureManifest, 'utf8');
  await assert.rejects(
    repairIndex({ port: inactivePort, root }),
    error => error?.code === 'json-unsupported-version',
  );
  assert.equal((await stat(table)).isDirectory(), true, 'table must not be moved when manifest is unsupported-version');
  assert.equal(await readFile(target, 'utf8'), futureManifest);

  // 3) Unreadable reset.json (directory stand-in) -> repairIndex refuses BEFORE moving chunks.lance aside!
  await writeFile(target, JSON.stringify({ keyVersion: INDEX_KEY_VERSION, sources: {} }), 'utf8');
  await rm(resetFile, { force: true });
  await mkdir(resetFile, { recursive: true });
  await assert.rejects(
    repairIndex({ port: inactivePort, root }),
    error => error?.code === 'json-unreadable',
  );
  assert.equal((await stat(table)).isDirectory(), true, 'table must not be moved when reset.json is unreadable');
  await rm(resetFile, { recursive: true, force: true });
});

test('fresh library ENOENT, UTF-8 BOM, and valid legacy manifest migration continue to work cleanly', async t => {
  const { dir, root } = await withIsolatedHome(t);

  // 1) Fresh library (ENOENT): returns empty manifest and null reset marker.
  assert.equal(await readResetMarker(), null);
  const empty = await readManifest(root);
  assert.deepEqual(empty.sources, {});
  assert.equal(empty.keyVersion, INDEX_KEY_VERSION);

  // 2) UTF-8 BOM on both manifest.json and reset.json parses cleanly.
  const target = manifestPath(root);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(
    target,
    `\uFEFF${JSON.stringify({ libraryId: empty.libraryId, keyVersion: INDEX_KEY_VERSION, sources: { p1: { hash: 'h1', at: '2026-12-04T00:00:00.000Z', v: 2 } } })}`,
    'utf8',
  );
  await writeFile(
    join(retrievalHome(), RESET_MARKER),
    `\uFEFF${JSON.stringify({ at: '2026-12-03T00:00:00.000Z', reason: 'repair', movedTo: null })}`,
    'utf8',
  );
  assert.equal((await readResetMarker()).reason, 'repair');
  assert.equal((await readManifest(root)).sources.p1.hash, 'h1');
  await rm(join(retrievalHome(), RESET_MARKER), { force: true });

  // 3) Valid legacy manifest fallback when primary does not exist.
  const sub = join(dir, 'alt');
  await mkdir(sub, { recursive: true });
  const nonCanonicalRoot = `${sub}${sep}..${sep}legacy-lib`;
  const legacy = legacyManifestFile(nonCanonicalRoot);
  assert.notEqual(manifestPath(nonCanonicalRoot), legacy);
  await writeFile(legacy, JSON.stringify({
    sources: { old1: { hash: 'old-hash', at: '2026-10-01T00:00:00.000Z' } },
  }), 'utf8');
  const loadedLegacy = await readManifest(nonCanonicalRoot);
  assert.equal(loadedLegacy.sources.old1.hash, 'old-hash');
  assert.equal(loadedLegacy.legacyMigration, true);
  assert.equal(loadedLegacy.legacyCount, 1);
});

test('non-directory parent path (ENOTDIR) fails closed on readManifest and aborts repairIndex before moving chunks.lance', async t => {
  const { root } = await withIsolatedHome(t);
  const home = retrievalHome();
  const table = join(home, 'lancedb', 'chunks.lance');
  await mkdir(join(table, '_versions'), { recursive: true });
  await writeFile(join(home, 'manifests'), 'a regular file where manifests dir should be', 'utf8');

  await assert.rejects(
    readManifest(root),
    error => error?.code === 'json-unreadable',
    'readManifest must fail closed when manifests parent path is a regular file',
  );
  await assert.rejects(
    writeManifest(root, { sources: {} }),
    error => error?.code === 'json-unreadable',
    'writeManifest must fail closed when manifests parent path is a regular file',
  );
  await assert.rejects(
    repairIndex({ port: inactivePort, root }),
    error => error?.code === 'json-unreadable',
    'repairIndex must abort before moving chunks.lance when manifests parent path is a regular file',
  );
  assert.equal((await stat(table)).isDirectory(), true, 'chunks.lance must remain intact when repair aborts on ENOTDIR');
  assert.equal(await readResetMarker(), null, 'reset.json must not be written when repair aborts early');
});

test('writeManifest guards corrupt/future-version legacy fallback and parseManifestDocument validates per-entry v', async t => {
  const { dir, root } = await withIsolatedHome(t);

  // 1) Partial future migration (top-level keyVersion: 1, but one entry has v > INDEX_KEY_VERSION) -> unsupported-version everywhere.
  const target = manifestPath(root);
  await mkdir(dirname(target), { recursive: true });
  const mixedFuture = JSON.stringify({
    keyVersion: 1,
    sources: {
      p1: { hash: 'h1', at: '2026-12-01T00:00:00.000Z', v: 1 },
      p2: { hash: 'h2', at: '2026-12-01T00:00:00.000Z', v: INDEX_KEY_VERSION + 1 },
    },
  });
  await writeFile(target, mixedFuture, 'utf8');
  await assert.rejects(readManifest(root), error => error?.code === 'json-unsupported-version');
  await assert.rejects(writeManifest(root, { sources: {} }), error => error?.code === 'json-unsupported-version');
  await assert.rejects(repairIndex({ port: inactivePort, root }), error => error?.code === 'json-unsupported-version');
  assert.equal(await readFile(target, 'utf8'), mixedFuture);

  // Invalid non-positive/non-integer entry.v -> json-corrupt.
  const badEntryV = JSON.stringify({ keyVersion: 1, sources: { p1: { hash: 'h1', at: '2026-12-01T00:00:00.000Z', v: 'bad' } } });
  await writeFile(target, badEntryV, 'utf8');
  await assert.rejects(readManifest(root), error => error?.code === 'json-corrupt');
  await assert.rejects(writeManifest(root, { sources: {} }), error => error?.code === 'json-corrupt');

  // 2) Primary missing + legacy fallback corrupt or future-version.
  const sub = join(dir, 'fallback-guard');
  await mkdir(sub, { recursive: true });
  const nonCanonicalRoot = `${sub}${sep}..${sep}fb-lib`;
  const primary = manifestPath(nonCanonicalRoot);
  const legacy = legacyManifestFile(nonCanonicalRoot);
  assert.notEqual(primary, legacy);

  // Legacy future version -> writeManifest refuses even with recoverCorrupt: true and never creates primary.
  const futureLegacy = JSON.stringify({ keyVersion: INDEX_KEY_VERSION + 1, sources: {} });
  await writeFile(legacy, futureLegacy, 'utf8');
  await assert.rejects(writeManifest(nonCanonicalRoot, { sources: {} }), error => error?.code === 'json-unsupported-version');
  await assert.rejects(writeManifest(nonCanonicalRoot, { sources: {} }, { recoverCorrupt: true }), error => error?.code === 'json-unsupported-version');
  await assert.rejects(stat(primary), { code: 'ENOENT' });

  // Legacy corrupt -> writeManifest refuses by default; recoverCorrupt: true backs up legacy before writing primary.
  const corruptLegacy = '{corrupt-legacy-bytes';
  await writeFile(legacy, corruptLegacy, 'utf8');
  await assert.rejects(writeManifest(nonCanonicalRoot, { sources: {} }), error => error?.code === 'json-corrupt');
  await assert.rejects(stat(primary), { code: 'ENOENT' });

  await writeManifest(nonCanonicalRoot, { sources: {} }, { recoverCorrupt: true });
  const manifestDir = dirname(legacy);
  const legacyPrefix = `${legacy.slice(manifestDir.length + 1)}.corrupt-`;
  const backups = (await readdir(manifestDir)).filter(name => name.startsWith(legacyPrefix) && name.endsWith('.bak'));
  assert.equal(backups.length, 1, 'recoverCorrupt must back up corrupt legacy manifest before writing primary');
  assert.equal(await readFile(join(manifestDir, backups[0]), 'utf8'), corruptLegacy);
  assert.deepEqual((await readManifest(nonCanonicalRoot)).sources, {});
});

test('StudyService control plane stays reachable (status, set, endpoint, repair) while plan/coverage fail closed on damaged manifest or reset.json', async t => {
  const { root } = await withIsolatedHome(t);
  const port = { tools: () => [], call: async () => ({}) };
  const service = new StudyService(root, { complete: createFakeModel(), coach: false, retrieval: port });
  t.after(() => service.dispose());

  const companion = `mcp:${INDEX_TOOLS.query}`;
  await saveRetrievalSettings({ provider: companion, explicit: false });
  const settingsBefore = await readFile(retrievalSettingsPath(), 'utf8');

  const target = manifestPath(root);
  const resetFile = join(retrievalHome(), RESET_MARKER);
  await mkdir(dirname(target), { recursive: true });

  // Test across corrupt, unreadable (directory), and future-version manifest states.
  const damagedCases = [
    { name: 'corrupt manifest', code: 'json-corrupt', setup: async () => { await writeFile(target, '{broken-manifest', 'utf8'); } },
    { name: 'future manifest', code: 'json-unsupported-version', setup: async () => { await writeFile(target, JSON.stringify({ keyVersion: INDEX_KEY_VERSION + 1, sources: {} }), 'utf8'); } },
    { name: 'unreadable manifest', code: 'json-unreadable', setup: async () => { await rm(target, { recursive: true, force: true }); await mkdir(target, { recursive: true }); } },
    { name: 'corrupt reset.json', code: 'json-corrupt', setup: async () => {
      await rm(target, { recursive: true, force: true });
      await writeFile(target, JSON.stringify({ keyVersion: INDEX_KEY_VERSION, sources: {} }), 'utf8');
      await writeFile(resetFile, '{broken-reset', 'utf8');
    } },
  ];

  for (const item of damagedCases) {
    await item.setup();
    const status = await service.call('retrieval.status', {});
    assert.equal(status.selected, companion, `${item.name}: status must stay reachable and not treat chosen companion as foreign`);
    assert.equal(status.missing, companion, `${item.name}: missing companion stays visible so UI can render Repair`);
    assert.equal(await readFile(retrievalSettingsPath(), 'utf8'), settingsBefore, `${item.name}: retrieval.status must not mutate retrieval.json`);

    await assert.rejects(service.call('retrieval.index.plan', {}), error => error?.code === item.code, `${item.name}: plan must fail closed`);
    await assert.rejects(service.call('retrieval.index.coverage', {}), error => error?.code === item.code, `${item.name}: coverage must fail closed`);
  }

  // With both manifest.json and reset.json corrupt, user can still save endpoint, switch to builtin, and invoke repair!
  await writeFile(target, '{corrupt-before-repair', 'utf8');
  await writeFile(resetFile, '{corrupt-reset-before-repair', 'utf8');

  const endpointStatus = await service.call('retrieval.endpoint.set', { endpoint: 'https://hf-mirror.com' });
  assert.equal(endpointStatus.hfEndpoint, 'https://hf-mirror.com');

  const builtinStatus = await service.call('retrieval.set', { provider: 'builtin' });
  assert.equal(builtinStatus.selected, 'builtin');

  const repaired = await service.call('retrieval.index.repair', {});
  assert.ok(repaired.at);
  const planAfterRepair = await service.call('retrieval.index.plan', {});
  assert.equal(planAfterRepair.pages, 0);
  const coverageAfterRepair = await service.call('retrieval.index.coverage', {});
  assert.equal(coverageAfterRepair.hasIndex, false);
});
