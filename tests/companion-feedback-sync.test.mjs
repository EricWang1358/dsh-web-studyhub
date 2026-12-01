import assert from 'node:assert/strict';
import { constants as fsConstants } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MAX_COMPANION_BYTES, syncFeedbackLedger } from '../lib/companion/companions.js';

// libuv's UV_FS_O_EXLOCK: open with no sharing on Windows so reads fail EBUSY without relying on POSIX chmod.
const UV_FS_O_EXLOCK = 0x10000000;

async function holdUnreadable(file) {
  if (process.platform === 'win32') {
    const handle = await open(file, fsConstants.O_RDONLY | UV_FS_O_EXLOCK);
    return () => handle.close();
  }
  await chmod(file, 0o000);
  return () => chmod(file, 0o644);
}

async function trySymlink(t, target, linkPath, type) {
  try {
    await symlink(target, linkPath, type);
    return true;
  } catch (error) {
    if (error?.code === 'EPERM' || error?.code === 'EACCES') {
      t.skip(`host does not permit creating symlinks (${error.code})`);
      return false;
    }
    throw error;
  }
}

async function makeWorkspace(t, prefix = 'sh-fb-sync-') {
  const tmp = await mkdtemp(join(tmpdir(), prefix));
  const workspace = join(tmp, 'workspace');
  const linkedRoot = join(workspace, 'pack');
  const outside = join(tmp, 'outside');
  await mkdir(linkedRoot, { recursive: true });
  await mkdir(outside, { recursive: true });
  t.after(async () => {
    await chmod(join(linkedRoot, 'feedback'), 0o755).catch(() => {});
    await chmod(join(linkedRoot, 'feedback', 'questions.json'), 0o644).catch(() => {});
    await rm(tmp, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  });
  return { tmp, workspace, linkedRoot, outside };
}

test('syncFeedbackLedger rejects symlinked feedback directory without reading or writing outside target', async (t) => {
  const { workspace, linkedRoot, outside } = await makeWorkspace(t, 'sh-fb-symdir-');
  const victimPath = join(outside, 'questions.json');
  const victimBody = JSON.stringify({ version: 1, items: [{ id: 'secret-1', note: 'Outside secret' }] });
  await writeFile(victimPath, victimBody, 'utf8');
  if (!await trySymlink(t, outside, join(linkedRoot, 'feedback'), process.platform === 'win32' ? 'junction' : 'dir')) return;

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [] }),
    /feedback|符号链接|symlink|目录|directory/i,
  );
  await assert.rejects(
    () => syncFeedbackLedger({
      linkedRoot,
      workspace,
      incoming: [{ id: 'inject-1', note: 'Should not write outside' }],
    }),
    /feedback|符号链接|symlink|目录|directory/i,
  );

  assert.equal(await readFile(victimPath, 'utf8'), victimBody, 'external target must remain untouched');
  await assert.rejects(() => lstat(join(outside, 'questions.md')), { code: 'ENOENT' });
});

test('syncFeedbackLedger rejects symlinked questions.json (existing and dangling) before reading or writing', async (t) => {
  const { workspace, linkedRoot, outside } = await makeWorkspace(t, 'sh-fb-symjson-');
  const feedbackDir = join(linkedRoot, 'feedback');
  await mkdir(feedbackDir, { recursive: true });

  const victimPath = join(outside, 'victim.json');
  const victimBody = JSON.stringify({ version: 1, items: [{ id: 'ext-secret', note: 'Do not read or overwrite' }] });
  await writeFile(victimPath, victimBody, 'utf8');
  if (!await trySymlink(t, victimPath, join(feedbackDir, 'questions.json'))) return;

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-1', note: 'Attempt' }] }),
    /questions\.json|符号链接|symlink|普通文件/i,
  );
  assert.equal(await readFile(victimPath, 'utf8'), victimBody, 'symlink target must remain intact');

  // Dangling symlink must also be rejected rather than treated as ENOENT
  await rm(join(feedbackDir, 'questions.json'));
  const danglingTarget = join(outside, 'dangling.json');
  if (!await trySymlink(t, danglingTarget, join(feedbackDir, 'questions.json'))) return;

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-2', note: 'Dangling attempt' }] }),
    /questions\.json|符号链接|symlink|普通文件/i,
  );
  await assert.rejects(() => lstat(danglingTarget), { code: 'ENOENT' });
});

test('syncFeedbackLedger rejects symlinked questions.md and questions.corrupt.json before reading or writing', async (t) => {
  const { workspace, linkedRoot, outside } = await makeWorkspace(t, 'sh-fb-symaux-');
  const feedbackDir = join(linkedRoot, 'feedback');
  await mkdir(feedbackDir, { recursive: true });

  const mdVictim = join(outside, 'victim.md');
  await writeFile(mdVictim, 'ORIGINAL_MD_DO_NOT_OVERWRITE', 'utf8');
  if (!await trySymlink(t, mdVictim, join(feedbackDir, 'questions.md'))) return;

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-md', note: 'Write attempt' }] }),
    /questions\.md|符号链接|symlink|普通文件/i,
  );
  assert.equal(await readFile(mdVictim, 'utf8'), 'ORIGINAL_MD_DO_NOT_OVERWRITE');
  await assert.rejects(() => lstat(join(feedbackDir, 'questions.json')), { code: 'ENOENT' });

  // Swap to symlinked questions.corrupt.json with corrupt questions.json
  await rm(join(feedbackDir, 'questions.md'));
  const corruptVictim = join(outside, 'victim.corrupt.json');
  await writeFile(corruptVictim, 'ORIGINAL_BACKUP_VICTIM', 'utf8');
  const originalCorrupt = '{CORRUPT_ORIGINAL_BYTES';
  await writeFile(join(feedbackDir, 'questions.json'), originalCorrupt, 'utf8');
  if (!await trySymlink(t, corruptVictim, join(feedbackDir, 'questions.corrupt.json'))) return;

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-c', note: 'Attempt' }] }),
    /questions\.corrupt\.json|符号链接|symlink|普通文件/i,
  );
  assert.equal(await readFile(corruptVictim, 'utf8'), 'ORIGINAL_BACKUP_VICTIM');
  assert.equal(await readFile(join(feedbackDir, 'questions.json'), 'utf8'), originalCorrupt);
});

test('syncFeedbackLedger does not eagerly create feedback directory when no write is needed', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-noeager-');
  const res = await syncFeedbackLedger({ linkedRoot, workspace, incoming: [] });
  assert.equal(res.version, 1);
  assert.deepEqual(res.items, []);
  await assert.rejects(() => lstat(join(linkedRoot, 'feedback')), { code: 'ENOENT' });

  const resInvalid = await syncFeedbackLedger({ linkedRoot, workspace, incoming: [null, undefined, 'invalid'] });
  assert.deepEqual(resInvalid.items, []);
  await assert.rejects(() => lstat(join(linkedRoot, 'feedback')), { code: 'ENOENT' });
});

test('syncFeedbackLedger rejects non-ENOENT read error (EACCES/EBUSY) and preserves original ledger bytes', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-eacces-');
  const feedbackDir = join(linkedRoot, 'feedback');
  const jsonPath = join(feedbackDir, 'questions.json');
  await mkdir(feedbackDir, { recursive: true });
  const original = JSON.stringify({
    version: 1,
    updatedAt: '2026-01-01T00:00:00.000Z',
    items: [{ id: 'keep-1', note: 'Must not be wiped on read denial', status: 'open' }],
  }, null, 2);
  await writeFile(jsonPath, original, 'utf8');

  const release = await holdUnreadable(jsonPath);
  try {
    let readBlocked = false;
    try {
      await readFile(jsonPath, 'utf8');
    } catch {
      readBlocked = true;
    }
    if (!readBlocked) {
      t.skip('host does not enforce read denial (e.g. running as root)');
      return;
    }

    await assert.rejects(
      () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [] }),
      err => err.code === 'feedback-unreadable' && /EACCES|EBUSY|读取|read/i.test(err.message),
    );
    await assert.rejects(
      () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'new-1', note: 'New note' }] }),
      err => err.code === 'feedback-unreadable' && /EACCES|EBUSY|读取|read/i.test(err.message),
    );
  } finally {
    await release();
  }

  assert.equal(await readFile(jsonPath, 'utf8'), original, 'original questions.json must remain intact after read error');
});

test('syncFeedbackLedger refuses oversized questions.json (> MAX_COMPANION_BYTES) and preserves original file', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-oversize-');
  const feedbackDir = join(linkedRoot, 'feedback');
  const jsonPath = join(feedbackDir, 'questions.json');
  await mkdir(feedbackDir, { recursive: true });

  const prefix = '{"version":1,"items":[{"id":"oversized-keep","note":"Do not wipe"}]}\n';
  await writeFile(jsonPath, prefix, 'utf8');
  await truncate(jsonPath, MAX_COMPANION_BYTES + 1);

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-small', note: 'Should not wipe' }] }),
    /MB|上限|exceeds|size|oversized/i,
  );

  const info = await stat(jsonPath);
  assert.equal(info.size, MAX_COMPANION_BYTES + 1, 'oversized questions.json must keep its exact size');
  const fh = await open(jsonPath, 'r');
  try {
    const head = Buffer.alloc(Buffer.byteLength(prefix, 'utf8'));
    await fh.read(head, 0, head.length, 0);
    assert.equal(head.toString('utf8'), prefix, 'oversized questions.json prefix bytes must remain intact');
  } finally {
    await fh.close();
  }
});

test('syncFeedbackLedger refuses future schema version (> 1) without downgrading, overwriting, or backing up as corrupt', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-future-');
  const feedbackDir = join(linkedRoot, 'feedback');
  const jsonPath = join(feedbackDir, 'questions.json');
  await mkdir(feedbackDir, { recursive: true });

  const futurePayload = JSON.stringify({
    version: 99,
    updatedAt: '2030-01-01T00:00:00.000Z',
    entries: [{ id: 'future-1', text: 'New schema field name' }],
  }, null, 2);
  await writeFile(jsonPath, futurePayload, 'utf8');

  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-v1', note: 'Attempt v1 write' }] }),
    err => /版本|version/i.test(err.message) && err.code === 'json-unsupported-version',
  );

  assert.equal(await readFile(jsonPath, 'utf8'), futurePayload, 'future-version questions.json must remain byte-for-byte intact');
  await assert.rejects(() => lstat(join(feedbackDir, 'questions.corrupt.json')), { code: 'ENOENT' });
});

test('syncFeedbackLedger backs up malformed JSON and invalid root structure before recovering', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-corrupt-ok-');
  const feedbackDir = join(linkedRoot, 'feedback');
  const jsonPath = join(feedbackDir, 'questions.json');
  const backupPath = join(feedbackDir, 'questions.corrupt.json');
  await mkdir(feedbackDir, { recursive: true });

  const rawMalformed = '{MALFORMED_LEDGER_BYTES!!!';
  await writeFile(jsonPath, rawMalformed, 'utf8');

  const recovered = await syncFeedbackLedger({
    linkedRoot,
    workspace,
    incoming: [{ id: 'q-after', note: 'Recovered cleanly' }],
  });
  assert.equal(recovered.recoveredFromCorrupt, true);
  assert.equal(recovered.items.length, 1);
  assert.equal(recovered.items[0].id, 'q-after');
  assert.equal(await readFile(backupPath, 'utf8'), rawMalformed);

  // Invalid root structure (items is not an array) also backs up and recovers
  const rawBadRoot = JSON.stringify({ version: 1, items: 'not-an-array' });
  await writeFile(jsonPath, rawBadRoot, 'utf8');

  const recoveredRoot = await syncFeedbackLedger({
    linkedRoot,
    workspace,
    incoming: [{ id: 'q-after-root', note: 'Recovered from bad root' }],
  });
  assert.equal(recoveredRoot.recoveredFromCorrupt, true);
  assert.equal(recoveredRoot.items.length, 1);
  assert.equal(recoveredRoot.items[0].id, 'q-after-root');
  assert.equal(await readFile(backupPath, 'utf8'), rawBadRoot);
});

test('syncFeedbackLedger aborts and preserves original questions.json when corrupt backup write fails', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-backup-fail-');
  const feedbackDir = join(linkedRoot, 'feedback');
  const jsonPath = join(feedbackDir, 'questions.json');
  await mkdir(feedbackDir, { recursive: true });

  const rawCorrupt = '{CORRUPT_MUST_SURVIVE_BACKUP_FAILURE';
  await writeFile(jsonPath, rawCorrupt, 'utf8');

  if (process.platform !== 'win32' && process.getuid?.() !== 0) {
    await chmod(feedbackDir, 0o555);
    try {
      await assert.rejects(
        () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-new', note: 'Should not overwrite' }] }),
        err => err.code === 'corrupt-backup-failed' && /备份|backup/i.test(err.message),
      );
    } finally {
      await chmod(feedbackDir, 0o755);
    }
    assert.equal(await readFile(jsonPath, 'utf8'), rawCorrupt, 'original corrupt questions.json must remain intact when backup fails');
    await assert.rejects(() => lstat(join(feedbackDir, 'questions.corrupt.json')), { code: 'ENOENT' });
  }

  // Cross-platform: reject when questions.corrupt.json is a non-regular file (directory), leaving questions.json intact
  await mkdir(join(feedbackDir, 'questions.corrupt.json'));
  await assert.rejects(
    () => syncFeedbackLedger({ linkedRoot, workspace, incoming: [{ id: 'q-dir-conflict', note: 'Must not wipe' }] }),
    /questions\.corrupt\.json|普通文件|备份|backup/i,
  );
  assert.equal(await readFile(jsonPath, 'utf8'), rawCorrupt, 'questions.json must remain intact when questions.corrupt.json is a directory');
});

test('syncFeedbackLedger persists single-object incoming on a fresh directory to both questions.json and questions.md', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-single-');
  const res = await syncFeedbackLedger({
    linkedRoot,
    workspace,
    language: 'en',
    incoming: {
      id: 'q-single-1',
      lessonId: 'lesson-01',
      slide: 3,
      slideTotal: 10,
      slideTitle: 'Boundary Conditions',
      note: 'Single object incoming must persist to disk',
      tag: 'deepen',
    },
  });

  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].id, 'q-single-1');
  assert.equal(res.items[0].status, 'open');

  const onDisk = JSON.parse(await readFile(join(linkedRoot, 'feedback', 'questions.json'), 'utf8'));
  assert.equal(onDisk.version, 1);
  assert.equal(onDisk.items.length, 1);
  assert.equal(onDisk.items[0].id, 'q-single-1');
  assert.equal(onDisk.items[0].note, 'Single object incoming must persist to disk');

  const md = await readFile(join(linkedRoot, 'feedback', 'questions.md'), 'utf8');
  assert.match(md, /Single object incoming must persist to disk/);
  assert.match(md, /Open: \*\*1\*\* \| Total: \*\*1\*\*/);
});

test('syncFeedbackLedger preserves resolved status on partial updates and allows explicit open/resolved transitions', async (t) => {
  const { workspace, linkedRoot } = await makeWorkspace(t, 'sh-fb-status-');
  await syncFeedbackLedger({
    linkedRoot,
    workspace,
    language: 'en',
    incoming: [
      {
        id: 'q-res-1',
        lessonId: 'lesson-02',
        slide: 4,
        slideTotal: 8,
        slideTitle: 'Eigenvalues',
        note: 'Why is the determinant zero?',
        status: 'resolved',
        resolution: 'Because (A - lambda I) is singular.',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'q-new-default',
        lessonId: 'lesson-02',
        note: 'Brand new item without status',
      },
    ],
  });

  // Partial update omitting `status` must preserve `resolved`
  const afterPartial = await syncFeedbackLedger({
    linkedRoot,
    workspace,
    language: 'en',
    incoming: [{
      id: 'q-res-1',
      resolution: 'Because (A - lambda I) maps a non-zero eigenvector to 0.',
      updatedAt: '2026-02-01T00:00:00.000Z',
    }],
  });
  const keptResolved = afterPartial.items.find(it => it.id === 'q-res-1');
  assert.equal(keptResolved.status, 'resolved', 'partial update without status must keep resolved status');
  assert.equal(keptResolved.resolution, 'Because (A - lambda I) maps a non-zero eigenvector to 0.');
  assert.equal(afterPartial.items.find(it => it.id === 'q-new-default').status, 'open');

  const mdAfterPartial = await readFile(join(linkedRoot, 'feedback', 'questions.md'), 'utf8');
  assert.match(mdAfterPartial, /Open: \*\*1\*\* \| Total: \*\*2\*\*/);
  assert.doesNotMatch(mdAfterPartial, /Why is the determinant zero\?/);

  // Explicit `status: 'open'` reopens the resolved item
  const afterReopen = await syncFeedbackLedger({
    linkedRoot,
    workspace,
    language: 'en',
    incoming: [{
      id: 'q-res-1',
      status: 'open',
      note: 'Still confused about algebraic multiplicity',
      updatedAt: '2026-03-01T00:00:00.000Z',
    }],
  });
  assert.equal(afterReopen.items.find(it => it.id === 'q-res-1').status, 'open');
  const mdAfterReopen = await readFile(join(linkedRoot, 'feedback', 'questions.md'), 'utf8');
  assert.match(mdAfterReopen, /Open: \*\*2\*\* \| Total: \*\*2\*\*/);

  // Explicit `status: 'resolved'` resolves it again
  const afterReResolve = await syncFeedbackLedger({
    linkedRoot,
    workspace,
    language: 'en',
    incoming: [{
      id: 'q-res-1',
      status: 'resolved',
      updatedAt: '2026-04-01T00:00:00.000Z',
    }],
  });
  assert.equal(afterReResolve.items.find(it => it.id === 'q-res-1').status, 'resolved');
});
