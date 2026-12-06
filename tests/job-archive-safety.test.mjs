import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ARCHIVE, archiveRecordOf, createJobArchive, jobArchive } from '../lib/job-archive.js';
import { StudyService } from '../lib/service.js';

const DAY = 86400000;
const NOW = Date.parse('2026-10-06T00:00:00Z');
const open = (root, extra = {}) => createJobArchive(root, { now: () => NOW, ...extra });
const tempDir = async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-job-archive-safety-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  return root;
};
const gen = (n, extra = {}) => ({
  id: `gen-${n}`,
  root: '/somewhere',
  status: 'failed',
  deckTitle: `Deck ${n}`,
  stage: 'rate limit exceeded',
  startedAt: new Date(Date.UTC(2026, 9, 2, 8, n)).toISOString(),
  finishedAt: new Date(Date.UTC(2026, 9, 2, 9, n)).toISOString(),
  requestedTotal: 10,
  savedCount: 3,
  ...extra,
});
const makeRecord = (n, at = '2026-10-05T10:00:00.000Z') => archiveRecordOf(gen(n), { at });

const withFastRetry = async (work) => {
  const prev = process.env.STUDY_FS_RETRY_MS;
  process.env.STUDY_FS_RETRY_MS = '1';
  try {
    return await work();
  } finally {
    if (prev === undefined) delete process.env.STUDY_FS_RETRY_MS;
    else process.env.STUDY_FS_RETRY_MS = prev;
  }
};

test('corrupt JSON fails closed on add, remove, and trim while preserving exact bytes', async (t) => {
  const samples = ['{not json', '', '{"version":1,"records":['];
  for (const raw of samples) {
    const root = await tempDir(t);
    const file = join(root, ARCHIVE.file);
    await writeFile(file, raw, 'utf8');
    const before = await readFile(file);
    const archive = open(root);

    assert.deepEqual(await archive.list(), []);
    await assert.rejects(archive.add([makeRecord(1)]), { code: 'json-corrupt' });
    await assert.rejects(archive.remove(['gen-1']), { code: 'json-corrupt' });
    await assert.rejects(archive.trim(), { code: 'json-corrupt' });

    assert.deepEqual(await readFile(file), before, `bytes preserved for ${JSON.stringify(raw)}`);
    assert.deepEqual(await readdir(root), [ARCHIVE.file], 'no leftover temp files');
  }
});

test('non-object JSON and invalid archive schema fail closed on write without overwriting disk bytes', async (t) => {
  const invalidPayloads = [
    'null',
    '[]',
    '123',
    '"archive"',
    'true',
    '{}',
    '{"version":1}',
    '{"version":1,"records":null}',
    '{"version":1,"records":{}}',
    '{"version":1,"records":"bad"}',
    '{"version":1,"records":42}',
    '{"version":1,"jobs":"not-an-array"}',
  ];
  for (const raw of invalidPayloads) {
    const root = await tempDir(t);
    const file = join(root, ARCHIVE.file);
    await writeFile(file, raw, 'utf8');
    const before = await readFile(file);
    const archive = open(root);

    assert.deepEqual(await archive.list(), [], `read degrades cleanly for ${raw}`);
    await assert.rejects(archive.add([makeRecord(1)]), { code: 'json-corrupt' }, `add rejects ${raw}`);
    await assert.rejects(archive.remove(['gen-1']), { code: 'json-corrupt' }, `remove rejects ${raw}`);
    await assert.rejects(archive.trim(), { code: 'json-corrupt' }, `trim rejects ${raw}`);

    assert.deepEqual(await readFile(file), before, `bytes preserved for ${raw}`);
  }
});

test('unsupported future version fails closed on add, remove, and trim and never poisons cache', async (t) => {
  const root = await tempDir(t);
  const file = join(root, ARCHIVE.file);
  const v2 = JSON.stringify({ version: 2, entries: [{ id: 'future-1' }], extra: true });
  await writeFile(file, v2, 'utf8');
  const archive = open(root);

  assert.deepEqual(await archive.list(), []);
  assert.equal(await archive.has('future-1'), false);
  assert.equal(await archive.find('future-1'), null);
  await assert.rejects(archive.add([makeRecord(1)]), { code: 'unsupported-store-version' });
  await assert.rejects(archive.remove(['future-1']), { code: 'unsupported-store-version' });
  await assert.rejects(archive.trim(), { code: 'unsupported-store-version' });
  assert.equal(await readFile(file, 'utf8'), v2, 'v2 bytes stay untouched');

  // If the file on disk is later replaced with a valid v1 archive, the same instance reads it without reload().
  const v1Record = makeRecord(7);
  await writeFile(file, JSON.stringify({ version: 1, records: [v1Record] }), 'utf8');
  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-7']);
  assert.equal(await archive.has('gen-7'), true);
  assert.equal((await archive.find('gen-7'))?.id, 'gen-7');
});

test('corrupt file read does not poison memory cache: recovery on disk is visible immediately', async (t) => {
  const root = await tempDir(t);
  const file = join(root, ARCHIVE.file);
  await writeFile(file, '{corrupt', 'utf8');
  const archive = open(root);

  assert.deepEqual(await archive.list(), []);
  assert.deepEqual(await archive.jobs(), []);
  assert.equal(await archive.has('gen-1'), false);
  assert.equal(await archive.find('gen-1'), null);

  const recovered = makeRecord(1);
  await writeFile(file, JSON.stringify({ version: 1, records: [recovered] }), 'utf8');

  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-1']);
  assert.deepEqual((await archive.jobs()).map((j) => j.id), ['gen-1']);
  assert.equal(await archive.has('gen-1'), true);
  assert.equal((await archive.find('gen-1'))?.id, 'gen-1');
});

test('EISDIR at job-archive.json fails closed on writes and does not poison memory cache', async (t) => {
  const root = await tempDir(t);
  const file = join(root, ARCHIVE.file);
  await mkdir(file);
  const archive = open(root);

  assert.deepEqual(await archive.list(), []);
  await assert.rejects(archive.add([makeRecord(1)]), { code: 'json-unreadable' });
  await assert.rejects(archive.remove(['gen-1']), { code: 'json-unreadable' });
  await assert.rejects(archive.trim(), { code: 'json-unreadable' });

  await rm(file, { recursive: true, force: true });
  const recovered = makeRecord(2);
  await writeFile(file, JSON.stringify({ version: 1, records: [recovered] }), 'utf8');
  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-2']);
});

test('non-directory library root fails closed with json-unreadable on add, remove, and trim across OSes', async (t) => {
  const parent = await tempDir(t);
  const blocker = join(parent, 'not-a-dir');
  const sentinel = 'do-not-overwrite-regular-file';
  await writeFile(blocker, sentinel, 'utf8');

  for (const badRoot of [blocker, join(blocker, 'nested')]) {
    const archive = open(badRoot);
    assert.deepEqual(await archive.list(), []);
    await assert.rejects(archive.add([makeRecord(1)]), { code: 'json-unreadable' });
    await assert.rejects(archive.remove(['gen-1']), { code: 'json-unreadable' });
    await assert.rejects(archive.trim(), { code: 'json-unreadable' });
    assert.equal(await readFile(blocker, 'utf8'), sentinel, 'blocker file untouched');
  }
});

test('transient unreadable EACCES fails closed on writes and never poisons cache after permissions recover', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    t.skip('chmod 0o000 permission denial is not enforced on Windows or root');
    return;
  }
  await withFastRetry(async () => {
    const root = await tempDir(t);
    const file = join(root, ARCHIVE.file);
    const seed = open(root);
    await seed.add([makeRecord(1)]);
    const before = await readFile(file);

    const reader = open(root);
    await chmod(file, 0o000);
    try {
      assert.deepEqual(await reader.list(), []);
      assert.equal(await reader.has('gen-1'), false);
      assert.equal(await reader.find('gen-1'), null);
      await assert.rejects(reader.add([makeRecord(2)]), { code: 'json-unreadable' });
      await assert.rejects(reader.remove(['gen-1']), { code: 'json-unreadable' });
      await assert.rejects(reader.trim(), { code: 'json-unreadable' });
    } finally {
      await chmod(file, 0o600);
    }

    assert.deepEqual(await readFile(file), before, 'file bytes untouched during EACCES');
    // Without calling reload(), reader must see the real persisted archive once permissions return.
    assert.deepEqual((await reader.list()).map((r) => r.id), ['gen-1']);
    assert.deepEqual((await reader.jobs()).map((j) => j.id), ['gen-1']);
    assert.equal(await reader.has('gen-1'), true);
    assert.equal((await reader.find('gen-1'))?.id, 'gen-1');
  });
});

test('write failure invalidates stale in-memory cache so subsequent reads reflect disk state', async (t) => {
  const root = await tempDir(t);
  const file = join(root, ARCHIVE.file);
  const archive = open(root);
  const rec1 = makeRecord(1);
  await archive.add([rec1]);
  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-1']);

  const revBeforeFail = archive.revision();
  await writeFile(file, '{broken', 'utf8');
  await assert.rejects(archive.add([makeRecord(2)]), { code: 'json-corrupt' });
  assert.notEqual(archive.revision(), revBeforeFail, 'revision advances when warm cache is invalidated');
  assert.equal(await readFile(file, 'utf8'), '{broken');
  assert.deepEqual(await archive.list(), []);

  await writeFile(file, JSON.stringify({ version: 1, records: [rec1] }), 'utf8');
  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-1']);
});

test('UTF-8 BOM-prefixed archive supports read, add, remove, and trim without data loss', async (t) => {
  const root = await tempDir(t);
  const file = join(root, ARCHIVE.file);
  const freshRec = makeRecord(1, new Date(NOW - 5 * DAY).toISOString());
  const expiredRec = makeRecord(2, new Date(NOW - 95 * DAY).toISOString());
  await writeFile(file, `\uFEFF${JSON.stringify({ version: 1, records: [expiredRec, freshRec] })}`, 'utf8');

  const archive = open(root);
  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-1']);

  const { evicted } = await archive.trim();
  assert.deepEqual(evicted.map((r) => r.id), ['gen-2']);

  // Re-prefix with BOM before add and remove to verify both write paths accept BOM directly.
  const rawAfterTrim = await readFile(file, 'utf8');
  await writeFile(file, `\uFEFF${rawAfterTrim}`, 'utf8');
  await archive.add([makeRecord(3, new Date(NOW - 1 * DAY).toISOString())]);
  assert.deepEqual((await open(root).list()).map((r) => r.id), ['gen-3', 'gen-1']);

  const rawAfterAdd = await readFile(file, 'utf8');
  await writeFile(file, `\uFEFF${rawAfterAdd}`, 'utf8');
  const { removed } = await archive.remove(['gen-1']);
  assert.deepEqual(removed.map((r) => r.id), ['gen-1']);
  assert.deepEqual((await open(root).list()).map((r) => r.id), ['gen-3']);
});

test('concurrent writes across separate archive instances serialize without lost updates or stale-cache clobber', async (t) => {
  const root = await tempDir(t);
  const instances = Array.from({ length: 4 }, () => open(root));
  await Promise.all(instances.map((inst, index) => inst.add([makeRecord(index + 1, new Date(NOW - (10 - index) * 1000).toISOString())])));

  const ids = (await open(root).list()).map((r) => r.id).sort();
  assert.deepEqual(ids, ['gen-1', 'gen-2', 'gen-3', 'gen-4']);
  assert.deepEqual(await readdir(root), [ARCHIVE.file], 'no temp files left behind');

  // Stale cache on a1 must not clobber a2's write when a1 writes next.
  const a1 = open(root);
  const a2 = open(root);
  await a1.list(); // caches gen-1..4
  await a2.add([makeRecord(5, new Date(NOW - 2000).toISOString())]);
  await a1.add([makeRecord(6, new Date(NOW - 1000).toISOString())]);
  const finalIds = (await open(root).list()).map((r) => r.id).sort();
  assert.deepEqual(finalIds, ['gen-1', 'gen-2', 'gen-3', 'gen-4', 'gen-5', 'gen-6']);
});

test('symlinked library directory works for reading and writing the archive', async (t) => {
  const parent = await tempDir(t);
  const realRoot = join(parent, 'real-lib');
  const linkRoot = join(parent, 'link-lib');
  await mkdir(realRoot);
  try {
    await symlink(realRoot, linkRoot, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error?.code)) {
      t.skip('symlink/junction creation not permitted in this Windows environment');
      return;
    }
    throw error;
  }

  const archive = open(linkRoot);
  assert.deepEqual(await archive.list(), []);
  await archive.add([makeRecord(1)]);
  assert.deepEqual((await open(realRoot).list()).map((r) => r.id), ['gen-1']);
});

test('no-op writes create no file when missing and fail closed when corrupt or future version', async (t) => {
  const missingRoot = await tempDir(t);
  const missingArchive = open(missingRoot);
  assert.deepEqual(await missingArchive.add([]), { added: [], evicted: [] });
  assert.deepEqual(await missingArchive.remove(['nope']), { removed: [], evicted: [] });
  assert.deepEqual(await missingArchive.trim(), { evicted: [] });
  assert.deepEqual(await readdir(missingRoot), [], 'no-op writes must not create job-archive.json');

  for (const [label, raw, expectedCode] of [
    ['corrupt', '{not json', 'json-corrupt'],
    ['v2', JSON.stringify({ version: 2, records: [] }), 'unsupported-store-version'],
  ]) {
    const root = await tempDir(t);
    const file = join(root, ARCHIVE.file);
    await writeFile(file, raw, 'utf8');
    const archive = open(root);
    await assert.rejects(archive.add([]), { code: expectedCode }, `${label}: add([])`);
    await assert.rejects(archive.remove(['nope']), { code: expectedCode }, `${label}: remove(missing)`);
    await assert.rejects(archive.trim(), { code: expectedCode }, `${label}: trim()`);
    assert.equal(await readFile(file, 'utf8'), raw, `${label}: bytes untouched`);
  }
});

test('legacy v1 archive without version field supports add, remove, and trim and upgrades cleanly to version 1', async (t) => {
  const root = await tempDir(t);
  const file = join(root, ARCHIVE.file);
  const rec1 = makeRecord(1, new Date(NOW - 5 * DAY).toISOString());
  const expired = makeRecord(2, new Date(NOW - 95 * DAY).toISOString());
  await writeFile(file, JSON.stringify({ records: [expired, rec1] }), 'utf8');

  const archive = open(root);
  assert.deepEqual((await archive.list()).map((r) => r.id), ['gen-1']);
  const { evicted } = await archive.trim();
  assert.deepEqual(evicted.map((r) => r.id), ['gen-2']);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).version, 1);

  await writeFile(file, JSON.stringify({ records: [rec1] }), 'utf8');
  await archive.add([makeRecord(3, new Date(NOW - 1 * DAY).toISOString())]);
  const afterAdd = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(afterAdd.version, 1);
  assert.deepEqual(afterAdd.records.map((r) => r.id).sort(), ['gen-1', 'gen-3']);

  await writeFile(file, JSON.stringify({ records: [rec1] }), 'utf8');
  const { removed } = await archive.remove(['gen-1']);
  assert.deepEqual(removed.map((r) => r.id), ['gen-1']);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).version, 1);
});

test('warm-cache no-op trim advances revision when disk changed externally, and concurrent reload keeps cache invalidated', async (t) => {
  const root = await tempDir(t);
  const a1 = open(root);
  const a2 = open(root);
  await a1.add([makeRecord(1, new Date(NOW - 4000).toISOString())]);
  const revBefore = a1.revision();

  // External writer adds gen-2 while a1 holds a warm cache of [gen-1].
  await a2.add([makeRecord(2, new Date(NOW - 2000).toISOString())]);
  assert.deepEqual(await a1.trim(), { evicted: [] });
  assert.notEqual(a1.revision(), revBefore, 'revision must advance when warm cache picks up external disk changes');
  assert.deepEqual((await a1.list()).map((r) => r.id), ['gen-2', 'gen-1']);

  // Calling reload() while add()'s disk I/O is in flight must leave cache invalidated so subsequent external writes are visible.
  const pendingAdd = a1.add([makeRecord(3, new Date(NOW - 1000).toISOString())]);
  await Promise.resolve(); // lets turn's microtask enter mutateArchive and start async file I/O
  a1.reload();
  await pendingAdd;
  await a2.add([makeRecord(4, new Date(NOW - 500).toISOString())]);
  assert.deepEqual((await a1.list()).map((r) => r.id), ['gen-4', 'gen-3', 'gen-2', 'gen-1']);
});

test('StudyService snapshot and unrelated job.dismiss stay healthy on corrupt, v2, or unreadable archive while job.archive fails closed', async (t) => {
  const text = '容器镜像把应用和它的运行环境打包在一起，交付到服务器上时已经是成型的产物，使用方不必再自行编译安装。'.repeat(4);
  const cases = [
    { label: 'corrupt', code: 'json-corrupt', setup: async (file) => { await writeFile(file, '{not json', 'utf8'); return '{not json'; } },
    { label: 'v2', code: 'unsupported-store-version', setup: async (file) => { const body = JSON.stringify({ version: 2, entries: [{ id: 'future-1' }] }); await writeFile(file, body, 'utf8'); return body; } },
    { label: 'unreadable-dir', code: 'json-unreadable', setup: async (file) => { await mkdir(file); return null; } },
  ];

  for (const scenario of cases) {
    const root = await tempDir(t);
    const file = join(root, ARCHIVE.file);
    const sentinel = await scenario.setup(file);
    jobArchive(root).reload();

    const service = new StudyService(root, { complete: async () => { throw new Error('model down'); } });
    await service.call('source.add', { id: 's', title: '容器笔记', text });
    const jobA = await service.call('generate', { sourceIds: ['s'], count: 1, kind: 'flashcard' });
    const jobB = await service.call('generate', { sourceIds: ['s'], count: 1, kind: 'flashcard' });
    await service.call('job.wait', { jobId: jobA.jobId });
    await service.call('job.wait', { jobId: jobB.jobId });

    const snap = await service.call('snapshot');
    assert.deepEqual(snap.archivedJobs, [], `${scenario.label}: snapshot succeeds with empty archivedJobs`);
    assert.deepEqual(snap.jobs.map((j) => j.id).sort(), [jobA.jobId, jobB.jobId].sort());

    assert.deepEqual(await service.call('job.dismiss', { jobId: jobA.jobId }), { dismissed: [jobA.jobId] }, `${scenario.label}: unrelated job.dismiss still works`);

    await assert.rejects(service.call('job.archive', { jobId: jobB.jobId }), { code: scenario.code }, `${scenario.label}: job.archive fails closed`);
    assert.deepEqual((await service.call('snapshot')).jobs.map((j) => j.id), [jobB.jobId], `${scenario.label}: live job stays in memory after failed archive`);

    if (sentinel !== null) {
      assert.equal(await readFile(file, 'utf8'), sentinel, `${scenario.label}: archive bytes untouched`);
    } else {
      await rm(file, { recursive: true, force: true });
    }

    // Recover the archive file on disk with a recent valid v1 record: snapshot must read it back without reload().
    const recovered = archiveRecordOf(gen(9), { at: new Date().toISOString() });
    await writeFile(file, JSON.stringify({ version: 1, records: [recovered] }), 'utf8');
    const afterRecovery = await service.call('snapshot');
    assert.deepEqual(afterRecovery.archivedJobs.map((j) => j.id), ['gen-9'], `${scenario.label}: snapshot recovers archived jobs once file is valid`);
  }
});
