import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, LATEST_VERSION } from '../lib/store.js';
import { StudyService } from '../lib/service.js';

const localNoonMs = (year, month, day) => new Date(year, month - 1, day, 12, 0, 0, 0).getTime();

async function makeTempRoot(t, prefix = 'study-corrupt-restore-') {
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }));
  return root;
}

const deckOf = (id, title) => ({
  id,
  title,
  cards: [{ id: `${id}-c1`, prompt: `Prompt for ${title}`, answer: 'A' }],
});

async function seedTwoDayLibrary(root) {
  let clockMs = localNoonMs(2026, 11, 16);
  const store = new Store(root, { now: () => clockMs });
  await store.update((state) => {
    state.sources.push({ id: 'src-1', title: 'Lecture 1', text: 'Healthy day-1 content' });
    state.decks.push(deckOf('deck-1', 'Deck 1 (Day 1)'));
    state.attempts.push({ id: 'att-1', grade: 4 });
  });
  const day1Backup = structuredClone(await store.read());

  clockMs = localNoonMs(2026, 11, 17);
  await store.update((state) => {
    state.decks[0].title = 'Deck 1 (Day 2)';
    state.sources.push({ id: 'src-2', title: 'Lecture 2', text: 'Day-2 additions' });
  });
  const day2Revision = (await store.read()).revision;

  return {
    store,
    day1Backup,
    day2Revision,
    setClock: (ms) => { clockMs = ms; },
  };
}

async function listQuarantineDirs(root) {
  const entries = await readdir(join(root, 'backups')).catch(() => []);
  return entries.filter((name) => name.startsWith('corrupt-before-restore-')).sort();
}

test('#2032 (a): corrupt live shard keeps update/export blocked while restoreFromPoint recovers day-1 data, quarantines damaged evidence, and skips corrupt restore-point recording', async (t) => {
  const root = await makeTempRoot(t, 'study-corrupt-shard-');
  const { store, day2Revision, setClock } = await seedTwoDayLibrary(root);

  const manifestPath = join(root, 'study-workspace.json');
  const rawDay2Manifest = await readFile(manifestPath, 'utf8');
  const day2Manifest = JSON.parse(rawDay2Manifest);
  const deckShardRel = day2Manifest.shards.decks[0];
  const deckShardPath = join(root, 'shards', deckShardRel);
  const corruptPayload = '{"id":"deck-1",';
  await writeFile(deckShardPath, corruptPayload, 'utf8');

  // Advance clock to Day 3 so commit() would record Day 2 into restore-points/ if unguarded.
  setClock(localNoonMs(2026, 11, 18));
  store.releaseMemory({ force: true });

  const service = new StudyService(root, { storage: store });
  t.after(() => service.dispose());

  // assertWritable remains strictly enforced for normal writes and partial exports.
  const damagedRead = await store.read();
  assert.equal(damagedRead.storageIssues.length, 1);
  assert.equal(damagedRead.storageIssues[0].file, `shards/${deckShardRel}`);
  await assert.rejects(
    () => store.update((state) => { state.notes.push({ id: 'n-blocked', title: 'Blocked' }); }),
    /损坏文件/,
  );
  await assert.rejects(() => service.call('export'), /损坏文件/);

  // Recovery from intact Day 1 restore point succeeds.
  const restored = await store.restoreFromPoint('2026-11-16');
  assert.equal(restored.id, '2026-11-16');
  assert.equal(restored.decks, 1);
  assert.equal(restored.sources, 1);
  assert.ok(restored.revision > day2Revision, 'restored revision advances monotonically');
  assert.ok(restored.backupPath.includes('study-workspace-before-restore-'));

  // Both hot and cold Store instances see healthy day-1 data with zero storageIssues.
  const hot = await store.read();
  assert.equal(hot.storageIssues, undefined);
  assert.equal(hot.decks[0].title, 'Deck 1 (Day 1)');
  assert.deepEqual(hot.sources.map((s) => s.id), ['src-1']);

  store.releaseMemory({ force: true });
  const cold = await new Store(root).read();
  assert.equal(cold.storageIssues, undefined);
  assert.equal(cold.decks[0].title, 'Deck 1 (Day 1)');
  assert.deepEqual(cold.sources.map((s) => s.id), ['src-1']);

  // Damaged live manifest + damaged raw shard are quarantined under backups/corrupt-before-restore-*.
  const quarantineDirs = await listQuarantineDirs(root);
  assert.equal(quarantineDirs.length, 1);
  const quarantineDir = join(root, 'backups', quarantineDirs[0]);
  assert.equal(await readFile(join(quarantineDir, 'study-workspace.json'), 'utf8'), rawDay2Manifest);
  assert.equal(await readFile(join(quarantineDir, 'shards', deckShardRel), 'utf8'), corruptPayload);

  // Damaged Day 2 manifest was NOT recorded into restore-points/.
  const pointFiles = (await readdir(join(root, 'restore-points'))).sort();
  assert.deepEqual(pointFiles, ['2026-11-16.json']);

  // Normal writes work again after recovery.
  await store.update((state) => { state.decks[0].title = 'Deck 1 (Recovered)'; });
  assert.equal((await new Store(root).read()).decks[0].title, 'Deck 1 (Recovered)');
});

test('#2032 (a2): hot Store restores a backup whose shard hash matches an in-place corrupted live shard', async (t) => {
  const root = await makeTempRoot(t, 'study-corrupt-same-hash-');
  const store = new Store(root);
  await store.update((state) => {
    state.sources.push({ id: 'src-1', title: 'Same Hash Source', text: 'Original body' });
    state.decks.push(deckOf('deck-1', 'Same Hash Deck'));
  });
  const backup = structuredClone(await store.read());

  // Corrupt the live deck shard in place WITHOUT modifying study-workspace.json (hot cache still warm!).
  const manifest = JSON.parse(await readFile(join(root, 'study-workspace.json'), 'utf8'));
  const deckShardRel = manifest.shards.decks[0];
  const deckShardPath = join(root, 'shards', deckShardRel);
  await writeFile(deckShardPath, '{"id":"deck-1",', 'utf8');

  // Calling restore on the hot Store instance must detect disk corruption, quarantine it, and overwrite the corrupt shard.
  await store.restore(backup);

  const hot = await store.read();
  assert.equal(hot.storageIssues, undefined);
  assert.equal(hot.decks[0].title, 'Same Hash Deck');

  store.releaseMemory({ force: true });
  const cold = await new Store(root).read();
  assert.equal(cold.storageIssues, undefined);
  assert.equal(cold.decks[0].title, 'Same Hash Deck');
  assert.equal(JSON.parse(await readFile(deckShardPath, 'utf8')).title, 'Same Hash Deck');

  const quarantineDirs = await listQuarantineDirs(root);
  assert.equal(quarantineDirs.length, 1);
  assert.equal(
    await readFile(join(root, 'backups', quarantineDirs[0], 'shards', deckShardRel), 'utf8'),
    '{"id":"deck-1",',
  );
});

test('#2032 (b): missing live shard (ENOENT) still blocks writes while store.restore(backup) recovers cleanly and preserves damaged manifest', async (t) => {
  const root = await makeTempRoot(t, 'study-missing-shard-restore-');
  const { store, day1Backup, day2Revision } = await seedTwoDayLibrary(root);

  const manifestPath = join(root, 'study-workspace.json');
  const rawDay2Manifest = await readFile(manifestPath, 'utf8');
  const day2Manifest = JSON.parse(rawDay2Manifest);
  const missingShardRel = day2Manifest.shards.sources[0];
  await rm(join(root, 'shards', missingShardRel), { force: true });
  store.releaseMemory({ force: true });

  const damaged = await store.read();
  assert.equal(damaged.storageIssues.length, 1);
  assert.equal(damaged.storageIssues[0].file, `shards/${missingShardRel}`);
  await assert.rejects(() => store.update((state) => { state.revision += 1; }), /损坏文件/);

  // Note: day1Backup references the exact same source shard `src-1` that was deleted from disk!
  const result = await store.restore(day1Backup);
  assert.equal(result.sources, 1);
  assert.equal(result.decks, 1);

  const hot = await store.read();
  assert.equal(hot.storageIssues, undefined);
  assert.equal(hot.revision, day2Revision + 1);
  assert.deepEqual(hot.sources.map((s) => s.id), ['src-1']);
  assert.equal(hot.decks[0].title, 'Deck 1 (Day 1)');

  store.releaseMemory({ force: true });
  const cold = await new Store(root).read();
  assert.equal(cold.storageIssues, undefined);
  assert.deepEqual(cold.sources.map((s) => s.id), ['src-1']);
  assert.equal(cold.decks[0].title, 'Deck 1 (Day 1)');

  const quarantineDirs = await listQuarantineDirs(root);
  assert.equal(quarantineDirs.length, 1);
  assert.equal(
    await readFile(join(root, 'backups', quarantineDirs[0], 'study-workspace.json'), 'utf8'),
    rawDay2Manifest,
  );
});

test('#2032 (c): truncated/corrupt study-workspace.json still allows listRestorePoints, restoreFromPoint, and restore(backup) while quarantining raw manifest', async (t) => {
  const root = await makeTempRoot(t, 'study-corrupt-manifest-');
  const { store, day1Backup } = await seedTwoDayLibrary(root);

  const manifestPath = join(root, 'study-workspace.json');
  const truncatedA = '{"format":"study-sharded",';
  await writeFile(manifestPath, truncatedA, 'utf8');
  store.releaseMemory({ force: true });

  // 1) listRestorePoints works on a cold Store despite corrupt study-workspace.json.
  const coldStore = new Store(root);
  const listed = await coldStore.listRestorePoints();
  assert.deepEqual(listed.points.map((p) => p.id), ['2026-11-16']);

  // 2) restoreFromPoint recovers cleanly and points backupPath to quarantined manifest.
  const fromPoint = await coldStore.restoreFromPoint('2026-11-16');
  assert.equal(fromPoint.id, '2026-11-16');
  assert.ok(fromPoint.backupPath.includes('corrupt-before-restore-'));
  assert.equal(await readFile(fromPoint.backupPath, 'utf8'), truncatedA);
  assert.ok(fromPoint.revision > day1Backup.revision, 'revision does not regress below restored point revision');

  const afterPointHot = await coldStore.read();
  assert.equal(afterPointHot.storageIssues, undefined);
  assert.equal(afterPointHot.decks[0].title, 'Deck 1 (Day 1)');
  coldStore.releaseMemory({ force: true });
  const afterPointCold = await new Store(root).read();
  assert.equal(afterPointCold.storageIssues, undefined);
  assert.equal(afterPointCold.decks[0].title, 'Deck 1 (Day 1)');

  // 3) Truncate study-workspace.json again and recover via restore(exportedBackup).
  const truncatedB = '{"version":5,"shards":[';
  await writeFile(manifestPath, truncatedB, 'utf8');
  coldStore.releaseMemory({ force: true });

  const backupStore = new Store(root);
  const fromBackup = await backupStore.restore(day1Backup);
  assert.equal(fromBackup.sources, 1);
  assert.equal(fromBackup.decks, 1);
  assert.ok(fromBackup.backupPath.includes('corrupt-before-restore-'));
  assert.equal(await readFile(fromBackup.backupPath, 'utf8'), truncatedB);

  const afterBackupHot = await backupStore.read();
  assert.equal(afterBackupHot.storageIssues, undefined);
  assert.equal(afterBackupHot.decks[0].title, 'Deck 1 (Day 1)');
  backupStore.releaseMemory({ force: true });
  const afterBackupCold = await new Store(root).read();
  assert.equal(afterBackupCold.storageIssues, undefined);
  assert.equal(afterBackupCold.decks[0].title, 'Deck 1 (Day 1)');
  assert.ok(afterBackupCold.revision > day1Backup.revision);

  const quarantineDirs = await listQuarantineDirs(root);
  assert.equal(quarantineDirs.length, 2);
});

test('#2032 (d): fail-fast safety leaves backups/ and live files untouched on invalid backup, corrupt restore point, or quarantine copy failure', async (t) => {
  const root = await makeTempRoot(t, 'study-corrupt-failfast-');
  const { store, day1Backup } = await seedTwoDayLibrary(root);

  const manifestPath = join(root, 'study-workspace.json');
  const rawDay2Manifest = await readFile(manifestPath, 'utf8');
  const day2Manifest = JSON.parse(rawDay2Manifest);
  const deckShardPath = join(root, 'shards', day2Manifest.shards.decks[0]);
  await writeFile(deckShardPath, '{"broken":', 'utf8');

  const pointPath = join(root, 'restore-points', '2026-11-16.json');
  const originalPoint = await readFile(pointPath, 'utf8');
  const pointRaw = JSON.parse(originalPoint);
  await writeFile(pointPath, JSON.stringify({ ...pointRaw, manifest: { ...pointRaw.manifest, shards: [] } }), 'utf8');
  await assert.rejects(() => store.restoreFromPoint('2026-11-16'), {
    code: 'restore-point-corrupt',
    message: /恢复点格式无效/,
  });
  assert.deepEqual(await listQuarantineDirs(root), []);
  assert.equal(await readFile(manifestPath, 'utf8'), rawDay2Manifest);
  assert.equal(await readFile(deckShardPath, 'utf8'), '{"broken":');
  await writeFile(pointPath, originalPoint, 'utf8');

  // Corrupt the Day 1 restore point's own deck shard too.
  const day1DeckShardPath = join(root, 'shards', pointRaw.manifest.shards.decks[0]);
  await writeFile(day1DeckShardPath, '{"point-broken":', 'utf8');
  store.releaseMemory({ force: true });

  // 1) Invalid backup payload rejects before touching backups/ or live files.
  await assert.rejects(() => store.restore({ format: 'study-sharded', shards: {} }), /完整 JSON 备份/);
  assert.deepEqual(await listQuarantineDirs(root), []);
  assert.equal(await readFile(manifestPath, 'utf8'), rawDay2Manifest);
  assert.equal(await readFile(deckShardPath, 'utf8'), '{"broken":');

  // 2) Corrupt restore point rejects before touching backups/ or live files.
  await assert.rejects(
    () => store.restoreFromPoint('2026-11-16'),
    (err) => err.code === 'restore-point-corrupt',
  );
  assert.deepEqual(await listQuarantineDirs(root), []);
  assert.equal(await readFile(manifestPath, 'utf8'), rawDay2Manifest);
  assert.equal(await readFile(deckShardPath, 'utf8'), '{"broken":');

  // 3) Same fail-fast guarantees when study-workspace.json itself is truncated.
  const truncated = '{"format":"study-sharded",';
  await writeFile(manifestPath, truncated, 'utf8');
  store.releaseMemory({ force: true });

  await assert.rejects(() => store.restore({ not: 'a backup' }), /完整 JSON 备份/);
  await assert.rejects(
    () => store.restoreFromPoint('2026-11-16'),
    (err) => err.code === 'restore-point-corrupt',
  );
  assert.deepEqual(await listQuarantineDirs(root), []);
  assert.equal(await readFile(manifestPath, 'utf8'), truncated);

  // 4) Quarantine copy failure (backups path occupied by a regular file) aborts before modifying live files.
  await writeFile(join(root, 'backups'), 'blocker', 'utf8');
  await assert.rejects(() => store.restore(day1Backup));
  assert.equal(await readFile(manifestPath, 'utf8'), truncated, 'live manifest untouched when quarantine copy fails');
});

test('#2032 (d2): tampered manifest with path-traversal shard name never escapes shards/ during quarantine', async (t) => {
  const root = await makeTempRoot(t, 'study-corrupt-traversal-');
  const { store, day1Backup } = await seedTwoDayLibrary(root);

  const outsideSecretPath = join(root, 'outside-secret.json');
  await writeFile(outsideSecretPath, '{"secret":"must-not-be-copied"}', 'utf8');

  const manifestPath = join(root, 'study-workspace.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.shards.decks = ['../outside-secret.json'];
  const tamperedRaw = JSON.stringify(manifest, null, 2);
  await writeFile(manifestPath, tamperedRaw, 'utf8');
  store.releaseMemory({ force: true });

  await store.restore(day1Backup);

  const quarantineDirs = await listQuarantineDirs(root);
  assert.equal(quarantineDirs.length, 1);
  const quarantineDir = join(root, 'backups', quarantineDirs[0]);
  assert.equal(await readFile(join(quarantineDir, 'study-workspace.json'), 'utf8'), tamperedRaw);
  const quarantinedEntries = await readdir(quarantineDir);
  assert.deepEqual(quarantinedEntries, ['study-workspace.json'], 'path-traversal shard was not copied outside shards/');
});

test('#2032 (e): newer-version manifests and real I/O errors are never misclassified as corrupt JSON', async (t) => {
  const root = await makeTempRoot(t, 'study-noncorrupt-errors-');
  const { store, day1Backup } = await seedTwoDayLibrary(root);

  const manifestPath = join(root, 'study-workspace.json');
  const futureManifest = JSON.stringify({
    format: 'study-sharded',
    version: LATEST_VERSION + 1,
    revision: 99,
    shards: {},
  });
  await writeFile(manifestPath, futureManifest, 'utf8');
  store.releaseMemory({ force: true });

  // 1) Newer-version manifest must reject with version error and leave bytes + backups untouched.
  await assert.rejects(() => store.listRestorePoints(), /newer/);
  await assert.rejects(() => store.restore(day1Backup), /newer/);
  await assert.rejects(() => store.restoreFromPoint('2026-11-16'), /newer/);
  assert.equal(await readFile(manifestPath, 'utf8'), futureManifest);
  assert.deepEqual(await listQuarantineDirs(root), []);

  // 2) Real I/O error (study-workspace.json replaced by a directory -> EISDIR) must propagate, not be caught as SyntaxError.
  await rm(manifestPath, { force: true });
  await mkdir(manifestPath);
  store.releaseMemory({ force: true });

  const isEisdir = (err) => err?.code === 'EISDIR';
  await assert.rejects(() => store.listRestorePoints(), isEisdir);
  await assert.rejects(() => store.restore(day1Backup), isEisdir);
  await assert.rejects(() => store.restoreFromPoint('2026-11-16'), isEisdir);
  assert.deepEqual(await listQuarantineDirs(root), []);
});
