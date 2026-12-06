/* Fail-closed safety, future-version protection, transient retry, recovery backfill, and serialization tests for lib/mineru-history.js.
   Real filesystem (mkdtemp) + cross-platform fault coverage (EISDIR, ENOTDIR, injected fsOps, and POSIX chmod when non-root). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import {
  HISTORY,
  clearRecords,
  closeRecord,
  historyDir,
  inspectRecord,
  listRecordIds,
  listRecords,
  openRecord,
  pruneRecords,
  readRecord,
  removeRecord,
  updateRecord,
} from '../lib/mineru-history.js';
import { prepareJob } from '../lib/mineru-job.js';
import { StudyService } from '../lib/service.js';
import { makePdf } from './helpers/pdf.mjs';

const CAN_CHMOD = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;

async function tempRoot(t, prefix = 'study-mineru-history-safety-') {
  const prevRetry = process.env.STUDY_FS_RETRY_MS;
  process.env.STUDY_FS_RETRY_MS = '1';
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => {
    if (prevRetry === undefined) delete process.env.STUDY_FS_RETRY_MS;
    else process.env.STUDY_FS_RETRY_MS = prevRetry;
    const dir = historyDir(root);
    await chmod(dir, 0o700).catch(() => {});
    for (const name of await readdir(dir).catch(() => [])) {
      await chmod(join(dir, name), 0o600).catch(() => {});
    }
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  });
  return root;
}

const seedRecord = (root, id, extra = {}, now = 1_000_000) => openRecord(
  root,
  { id, filename: 'Book.pdf', bytes: 2048, pages: 100, pieces: 2, route: 'local', sourceHash: 'a'.repeat(64), ...extra },
  { now: () => now },
);

const tmpFilesIn = async (dir) => (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.tmp'));

test('corrupt JSON and invalid v1 shapes fail closed on open, update, close, and remove while preserving exact bytes', async (t) => {
  const samples = [
    ['truncated json', '{ truncated json'],
    ['empty file', ''],
    ['null json', 'null'],
    ['array json', '[]'],
    ['primitive json', '"text"'],
    ['empty object', '{}'],
    ['wrong id', JSON.stringify({ version: 1, id: 'other-0001', status: 'running' })],
    ['wrong non-future version', JSON.stringify({ version: 0, id: 'job-corrupt1', status: 'running' })],
    ['unknown status in v1', JSON.stringify({ version: 1, id: 'job-corrupt1', status: 'bogus' })],
  ];

  for (const [label, raw] of samples) {
    const root = await tempRoot(t);
    await seedRecord(root, 'job-healthy1', {}, 2_000_000);
    const file = join(historyDir(root), 'job-corrupt1.json');
    await writeFile(file, raw, 'utf8');
    const before = await readFile(file);

    await assert.rejects(
      openRecord(root, { id: 'job-corrupt1', filename: 'New.pdf', bytes: 10, pages: 1, pieces: 1, route: 'local' }),
      (error) => error?.code === 'mineru-history-corrupt',
      `${label}: openRecord must fail closed`,
    );
    await assert.rejects(
      updateRecord(root, 'job-corrupt1', { phase: 'parse', pagesDone: 5 }),
      (error) => error?.code === 'mineru-history-corrupt',
      `${label}: updateRecord must fail closed`,
    );
    await assert.rejects(
      closeRecord(root, 'job-corrupt1', { status: 'complete', documentId: 'doc-1' }),
      (error) => error?.code === 'mineru-history-corrupt',
      `${label}: closeRecord must fail closed`,
    );
    await assert.rejects(
      removeRecord(root, 'job-corrupt1'),
      (error) => error?.code === 'mineru-history-corrupt',
      `${label}: removeRecord must fail closed`,
    );

    assert.deepEqual(await readFile(file), before, `${label}: bytes must stay untouched`);
    assert.deepEqual((await listRecords(root)).map((r) => r.id), ['job-healthy1'], `${label}: healthy records still list`);
    assert.deepEqual(await tmpFilesIn(historyDir(root)), [], `${label}: zero .tmp residue`);
  }
});

test('future schema versions (version > 1) fail closed on open, update, close, remove, clear, and prune with bytes untouched', async (t) => {
  const root = await tempRoot(t);
  await seedRecord(root, 'job-healthy1', {}, 1_000_000);
  const v2Payload = JSON.stringify({
    version: 2,
    id: 'job-future02',
    status: 'future-state',
    futureField: 'precious',
    startedAt: '2020-01-01T00:00:00.000Z',
  });
  const v2File = join(historyDir(root), 'job-future02.json');
  await writeFile(v2File, v2Payload, 'utf8');
  const before = await readFile(v2File);

  await assert.rejects(
    openRecord(root, { id: 'job-future02', filename: 'New.pdf', bytes: 10, pages: 1, pieces: 1, route: 'local' }),
    (error) => error?.code === 'mineru-history-unsupported-version' && error?.version === 2,
  );
  await assert.rejects(
    updateRecord(root, 'job-future02', { phase: 'parse' }),
    (error) => error?.code === 'mineru-history-unsupported-version' && error?.version === 2,
  );
  await assert.rejects(
    closeRecord(root, 'job-future02', { status: 'complete', documentId: 'doc-1' }),
    (error) => error?.code === 'mineru-history-unsupported-version' && error?.version === 2,
  );
  await assert.rejects(
    removeRecord(root, 'job-future02'),
    (error) => error?.code === 'mineru-history-unsupported-version' && error?.version === 2,
  );

  assert.equal((await inspectRecord(root, 'job-missing9')).status, 'missing');
  assert.equal(await readRecord(root, 'job-missing9'), null);
  assert.equal((await inspectRecord(root, 'job-future02')).status, 'unsupported-version');
  await assert.rejects(readRecord(root, 'job-future02'), (error) => error?.code === 'mineru-history-unsupported-version');
  assert.deepEqual((await listRecordIds(root)).sort(), ['job-future02', 'job-healthy1']);

  // listRecords skips v2 cleanly; seed > HISTORY.keepLatest expired v1 records so pruneRecords actually enters its deletion loop and leaves v2 untouched.
  assert.deepEqual((await listRecords(root)).map((r) => r.id), ['job-healthy1']);
  const oldCount = HISTORY.keepLatest + 1;
  await Promise.all(Array.from({ length: oldCount }, (_, idx) => {
    const id = `job-old${String(idx).padStart(4, '0')}`;
    const startedAt = new Date(1_000_000 + (idx + 1) * 1000).toISOString();
    return writeFile(
      join(historyDir(root), `${id}.json`),
      JSON.stringify({ version: 1, id, status: 'complete', filename: 'Old.pdf', startedAt, updatedAt: startedAt }),
      'utf8',
    );
  }));
  const pruned = await pruneRecords(root, { now: () => Date.now() + HISTORY.keepMs * 5 });
  assert.equal(pruned.removed, 2, 'pruneRecords must execute its deletion loop over > keepLatest expired v1 records');
  assert.deepEqual(await readFile(v2File), before, 'pruneRecords must not delete v2 record');
  const cleared = await clearRecords(root);
  assert.equal(cleared.removed, HISTORY.keepLatest);
  assert.deepEqual(await readFile(v2File), before, 'clearRecords must not delete v2 record');
  assert.deepEqual(await tmpFilesIn(historyDir(root)), []);
});

test('unreadable paths (EISDIR, ENOTDIR, injected EACCES, and POSIX chmod 0o000) fail closed without losing data', async (t) => {
  // 1. EISDIR: directory occupying <id>.json (cross-platform)
  const rootDir = await tempRoot(t);
  const dirRecord = join(historyDir(rootDir), 'job-eisdir01.json');
  await mkdir(dirRecord, { recursive: true });
  await assert.rejects(
    openRecord(rootDir, { id: 'job-eisdir01', filename: 'A.pdf', bytes: 1, pages: 1, pieces: 1, route: 'local' }),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  await assert.rejects(
    closeRecord(rootDir, 'job-eisdir01', { status: 'complete', documentId: 'doc-1' }),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  await assert.rejects(
    removeRecord(rootDir, 'job-eisdir01'),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  assert.equal((await stat(dirRecord)).isDirectory(), true, 'directory must stay untouched');

  // 2. ENOTDIR: conversion-history itself is a regular file (must fail closed on both POSIX and Windows)
  const rootNotDir = await tempRoot(t);
  const histPath = historyDir(rootNotDir);
  await writeFile(histPath, 'not a directory', 'utf8');
  await assert.rejects(
    openRecord(rootNotDir, { id: 'job-notdir01', filename: 'A.pdf', bytes: 1, pages: 1, pieces: 1, route: 'local' }),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  await assert.rejects(
    closeRecord(rootNotDir, 'job-notdir01', { status: 'complete', documentId: 'doc-1' }),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  await assert.rejects(
    removeRecord(rootNotDir, 'job-notdir01'),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  await assert.rejects(
    listRecords(rootNotDir),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  assert.equal(await readFile(histPath, 'utf8'), 'not a directory');

  // 3. Injected persistent EACCES (cross-platform, works identically on Windows & POSIX)
  const rootInjected = await tempRoot(t);
  await seedRecord(rootInjected, 'job-locked01', {}, 1_000_000);
  const alwaysDenied = {
    readFile: async () => {
      throw Object.assign(new Error('access denied'), { code: 'EACCES' });
    },
  };
  await assert.rejects(
    closeRecord(rootInjected, 'job-locked01', { status: 'complete', documentId: 'doc-1' }, { fsOps: alwaysDenied, tries: 2, wait: async () => {} }),
    (error) => error?.code === 'mineru-history-unreadable',
  );
  const [stillRunning] = await listRecords(rootInjected);
  assert.equal(stillRunning.status, 'running');

  // 4. POSIX real chmod 0o000 check
  if (CAN_CHMOD) {
    const rootPosix = await tempRoot(t);
    await seedRecord(rootPosix, 'job-eacces04', {}, 1_000_000);
    const file = join(historyDir(rootPosix), 'job-eacces04.json');
    await chmod(file, 0o000);
    try {
      await assert.rejects(
        closeRecord(rootPosix, 'job-eacces04', { status: 'complete', documentId: 'doc-1' }, { tries: 2 }),
        (error) => error?.code === 'mineru-history-unreadable',
      );
      await assert.rejects(
        removeRecord(rootPosix, 'job-eacces04', { tries: 2 }),
        (error) => error?.code === 'mineru-history-unreadable',
      );
    } finally {
      await chmod(file, 0o600);
    }
    const closed = await closeRecord(rootPosix, 'job-eacces04', { status: 'complete', documentId: 'doc-1' }, { now: () => 1_005_000 });
    assert.equal(closed.status, 'complete');
    assert.equal(closed.elapsedMs, 5_000);
  }
});

test('transient EBUSY/EACCES recovers via retryDenied and UTF-8 BOM records parse cleanly', async (t) => {
  const root = await tempRoot(t);
  await seedRecord(root, 'job-retry001', {}, 1_000_000);
  const file = join(historyDir(root), 'job-retry001.json');
  const original = await readFile(file, 'utf8');
  await writeFile(file, `\uFEFF${original}`, 'utf8');

  let attempts = 0;
  const flakyRead = {
    readFile: async (target, encoding) => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
      if (attempts === 2) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return readFile(target, encoding);
    },
  };

  const closed = await closeRecord(
    root,
    'job-retry001',
    { status: 'complete', documentId: 'doc-bom' },
    { now: () => 1_012_000, fsOps: flakyRead, tries: 5, wait: async () => {} },
  );
  assert.equal(attempts, 3, 'must retry transient EBUSY/EACCES before succeeding');
  assert.equal(closed.status, 'complete');
  assert.equal(closed.documentId, 'doc-bom');
  assert.equal(closed.elapsedMs, 12_000);
});

test('recoverConvertJobs backfill preserves corrupt, future-version, and unreadable history files while backfilling missing ones', async (t) => {
  const home = await tempRoot(t, 'study-mineru-recover-home-');
  const root = await tempRoot(t, 'study-mineru-recover-lib-');
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const service = new StudyService(root, { mineru: { local: { cli: null } } });
  t.after(() => {
    service.dispose();
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
  });

  const pdfPath = join(root, 'sample.pdf');
  await writeFile(pdfPath, await makePdf({ pages: 2 }));
  const ids = ['job-corrupt1', 'job-future02', 'job-eisdir03', 'job-missing4'];
  for (const jobId of ids) {
    await prepareJob({ root, source: pdfPath, filename: `${jobId}.pdf`, jobId, route: 'local', tier: 'basic' });
  }

  const dir = historyDir(root);
  await mkdir(dir, { recursive: true });
  const corruptBytes = '{ truncated during crash';
  const v2Bytes = JSON.stringify({ version: 2, id: 'job-future02', status: 'complete', futureField: 'precious' });
  await writeFile(join(dir, 'job-corrupt1.json'), corruptBytes, 'utf8');
  await writeFile(join(dir, 'job-future02.json'), v2Bytes, 'utf8');
  await mkdir(join(dir, 'job-eisdir03.json'), { recursive: true });

  const listed = await service.call('mineru.history.list');
  assert.deepEqual(listed.records.map((r) => r.id), ['job-missing4'], 'only genuinely missing record is backfilled and listed');
  assert.equal(listed.records[0].status, 'interrupted');

  // Corrupt, v2, and EISDIR files must be preserved untouched on disk.
  assert.equal(await readFile(join(dir, 'job-corrupt1.json'), 'utf8'), corruptBytes);
  assert.equal(await readFile(join(dir, 'job-future02.json'), 'utf8'), v2Bytes);
  assert.equal((await stat(join(dir, 'job-eisdir03.json'))).isDirectory(), true);

  // Startup recovery must still restore all four jobs in memory without crashing.
  const snap = await service.call('snapshot');
  const recoveredIds = snap.jobs.filter((job) => job.type === 'pdf-convert').map((job) => job.id).sort();
  assert.deepEqual(recoveredIds, [...ids].sort());
});

test('concurrent openRecord, updateRecord, and closeRecord serialize across aliased root paths with zero .tmp residue', async (t) => {
  const root = await tempRoot(t);
  const nested = join(root, 'nested');
  await mkdir(nested, { recursive: true });
  const aliasRoot = `${nested}${sep}..`;

  // Concurrent retries across unnormalized equivalent root paths must serialize without losing attempt increments.
  await Promise.all([
    openRecord(root, { id: 'job-serial01', filename: 'Book.pdf', bytes: 4096, pages: 80, pieces: 4, route: 'local' }, { now: () => 1_000_000 }),
    openRecord(aliasRoot, { id: 'job-serial01', filename: 'Book.pdf', bytes: 4096, pages: 80, pieces: 4, route: 'local' }, { now: () => 1_000_500 }),
    updateRecord(aliasRoot, 'job-serial01', { phase: 'local', piece: 1, pagesDone: 20 }, { now: () => 1_001_000 }),
    updateRecord(root, 'job-serial01', { phase: 'local', piece: 2, pagesDone: 40 }, { now: () => 1_002_000 }),
    updateRecord(aliasRoot, 'job-serial01', { phase: 'local', piece: 3, pagesDone: 60 }, { now: () => 1_003_000 }),
    updateRecord(root, 'job-serial01', { phase: 'import', piece: 4, pagesDone: 80, documentId: 'doc-serial' }, { now: () => 1_004_000 }),
    closeRecord(aliasRoot, 'job-serial01', { status: 'complete', documentId: 'doc-serial', pagesDone: 80, importedPages: 80 }, { now: () => 1_010_000 }),
  ]);

  const [final] = await listRecords(root);
  assert.equal(final.attempts, 2, 'concurrent openRecord calls across aliased roots must not lose an attempt');
  assert.equal(final.status, 'complete');
  assert.equal(final.documentId, 'doc-serial');
  assert.equal(final.pagesDone, 80);
  assert.equal(final.elapsedMs, 9_500);
  assert.deepEqual(await tmpFilesIn(historyDir(root)), [], 'zero .tmp files left behind');
});
