/* Fail-closed error handling, serialization, and boundary safety tests for companion state & trusted-roots persistence (#2193).
   Real filesystem only (mkdtemp), cross-platform safe (POSIX permission checks gated on non-Windows non-root with finally restore). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MAX_COMPANION_BYTES,
  exportCompanionStateFiles,
  readCompanionSource,
  readCompanionState,
  readTrustedCompanionRoots,
  saveTrustedCompanionRoots,
  scanCompanionDirectory,
  writeCompanionState,
} from '../lib/companion/companions.js';
import { StudyService } from '../lib/service.js';

const CAN_CHMOD = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;

const statePathOf = (root, id) => join(root, 'companions', 'state', `${id}.json`);
const rootsPathOf = root => join(root, 'companions', 'trusted-roots.json');

const tmpFilesIn = async dir => {
  try {
    return (await readdir(dir)).filter(name => name.endsWith('.tmp'));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
};

async function makeTempRoot(t, prefix = 'study-companion-state-safety-') {
  const prevRetry = process.env.STUDY_FS_RETRY_MS;
  process.env.STUDY_FS_RETRY_MS = '1';
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => {
    if (prevRetry === undefined) delete process.env.STUDY_FS_RETRY_MS;
    else process.env.STUDY_FS_RETRY_MS = prevRetry;
    await chmod(join(root, 'companions', 'state'), 0o700).catch(() => {});
    await chmod(join(root, 'companions'), 0o700).catch(() => {});
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  });
  return root;
}

async function trySymlink(target, linkPath, type) {
  try {
    await symlink(target, linkPath, type);
    return true;
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error?.code)) {
      return false;
    }
    throw error;
  }
}

test('readCompanionState & writeCompanionState: missing returns default, BOM succeeds, corrupt JSON & malformed shapes fail closed', async t => {
  const root = await makeTempRoot(t);
  const id = 'lesson-1';
  assert.deepEqual(await readCompanionState(root, id), { memory: {}, checkResults: {}, doubts: [] });

  const stateDir = join(root, 'companions', 'state');
  const file = statePathOf(root, id);
  await mkdir(stateDir, { recursive: true });

  // UTF-8 BOM prefixed valid state (without version field) parses and updates cleanly.
  const bomPayload = { memory: { slide: 3 }, checkResults: { q1: true }, doubts: ['why?'], updatedAt: '2026-10-01T00:00:00.000Z' };
  await writeFile(file, `\uFEFF${JSON.stringify(bomPayload)}`, 'utf8');
  assert.deepEqual(await readCompanionState(root, id), bomPayload);

  // Explicit version: 1 also succeeds.
  const v1Payload = { version: 1, memory: { slide: 4 }, checkResults: { q1: true }, doubts: [] };
  await writeFile(file, JSON.stringify(v1Payload), 'utf8');
  assert.deepEqual(await readCompanionState(root, id), v1Payload);

  const malformedCases = [
    ['syntax error', '{"memory":{"slide":5},"checkResults":{"q1":true'],
    ['empty file', ''],
    ['null root', 'null'],
    ['array root', '[]'],
    ['primitive string', '"text"'],
    ['primitive number', '123'],
    ['primitive boolean', 'true'],
    ['memory array', JSON.stringify({ memory: [], checkResults: {}, doubts: [] })],
    ['memory string', JSON.stringify({ memory: 'bad', checkResults: {}, doubts: [] })],
    ['memory null', JSON.stringify({ memory: null, checkResults: {}, doubts: [] })],
    ['checkResults string', JSON.stringify({ memory: {}, checkResults: 'x', doubts: [] })],
    ['checkResults array', JSON.stringify({ memory: {}, checkResults: [], doubts: [] })],
    ['doubts object', JSON.stringify({ memory: {}, checkResults: {}, doubts: {} })],
    ['doubts string', JSON.stringify({ memory: {}, checkResults: {}, doubts: 'bad' })],
  ];

  for (const [label, payload] of malformedCases) {
    await writeFile(file, payload, 'utf8');
    const before = await readFile(file);
    await assert.rejects(
      readCompanionState(root, id),
      error => error.code === 'json-corrupt' && error.message.includes(`${id}.json`),
      `readCompanionState must fail closed on ${label}`,
    );
    await assert.rejects(
      writeCompanionState(root, id, { checkResults: { q2: true } }),
      error => error.code === 'json-corrupt' && error.message.includes(`${id}.json`),
      `writeCompanionState must fail closed on ${label}`,
    );
    assert.deepEqual(await readFile(file), before, `${label}: original bytes must remain untouched`);
    assert.deepEqual(await tmpFilesIn(stateDir), [], `${label}: zero .tmp residue`);
  }
});

test('readCompanionState & writeCompanionState: unreadable (EACCES), EISDIR, and read-only dir fail closed without touching bytes or leaving .tmp', async t => {
  const id = 'lesson-locked';

  // EISDIR at state file path
  const rootDir = await makeTempRoot(t);
  await mkdir(statePathOf(rootDir, id), { recursive: true });
  await assert.rejects(
    readCompanionState(rootDir, id),
    error => error.code === 'json-unreadable' && /EISDIR/.test(error.message),
  );
  await assert.rejects(
    writeCompanionState(rootDir, id, { memory: { slide: 1 } }),
    error => error.code === 'json-unreadable' && /EISDIR/.test(error.message),
  );
  assert.deepEqual(await tmpFilesIn(join(rootDir, 'companions', 'state')), []);

  if (CAN_CHMOD) {
    const rootPerm = await makeTempRoot(t);
    const saved = await writeCompanionState(rootPerm, id, {
      memory: { slide: 7 },
      checkResults: { q1: true, q2: true },
      doubts: ['important doubt'],
    });
    const file = statePathOf(rootPerm, id);
    const before = await readFile(file);
    await chmod(file, 0o000);
    try {
      await assert.rejects(
        readCompanionState(rootPerm, id),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message) && error.message.includes(`${id}.json`),
      );
      await assert.rejects(
        writeCompanionState(rootPerm, id, { checkResults: { q3: true } }),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message) && error.message.includes(`${id}.json`),
      );
    } finally {
      await chmod(file, 0o600);
    }
    assert.deepEqual(await readFile(file), before, 'unreadable state file bytes must stay untouched');
    assert.deepEqual(await readCompanionState(rootPerm, id), saved);
    assert.deepEqual(await tmpFilesIn(join(rootPerm, 'companions', 'state')), []);

    // Read-only state directory on new companion write -> fails cleanly with zero .tmp residue.
    const stateDir = join(rootPerm, 'companions', 'state');
    await chmod(stateDir, 0o500);
    try {
      await assert.rejects(writeCompanionState(rootPerm, 'new-companion', { memory: { slide: 1 } }));
    } finally {
      await chmod(stateDir, 0o700);
    }
    assert.deepEqual(await tmpFilesIn(stateDir), [], 'no .tmp left when state directory is read-only');
  }
});

test('readCompanionState & writeCompanionState: future version: 2 fails closed with json-unsupported-version and leaves bytes untouched', async t => {
  const root = await makeTempRoot(t);
  const id = 'lesson-v2';
  const file = statePathOf(root, id);
  await mkdir(join(root, 'companions', 'state'), { recursive: true });
  const v2Payload = JSON.stringify({
    version: 2,
    memory: { slide: 9 },
    checkResults: { q1: true },
    doubts: ['v2'],
    futureField: { keep: 'strict' },
  });
  await writeFile(file, v2Payload, 'utf8');

  await assert.rejects(
    readCompanionState(root, id),
    error => error.code === 'json-unsupported-version' && error.version === 2,
  );
  await assert.rejects(
    writeCompanionState(root, id, { checkResults: { q2: true } }),
    error => error.code === 'json-unsupported-version' && error.version === 2,
  );
  assert.equal(await readFile(file, 'utf8'), v2Payload, 'v2 state bytes and future fields must stay untouched');
  assert.deepEqual(await tmpFilesIn(join(root, 'companions', 'state')), []);
});

test('readCompanionState & writeCompanionState: symlinks, oversized (> MAX_COMPANION_BYTES), and non-directory ancestors fail closed', async t => {
  // 1. Oversized state file
  const rootOver = await makeTempRoot(t);
  const id = 'lesson-big';
  const bigFile = statePathOf(rootOver, id);
  await mkdir(join(rootOver, 'companions', 'state'), { recursive: true });
  await writeFile(bigFile, '{"memory":{}}', 'utf8');
  await truncate(bigFile, MAX_COMPANION_BYTES + 1);
  await assert.rejects(
    readCompanionState(rootOver, id),
    error => error.code === 'json-unreadable',
  );
  await assert.rejects(
    writeCompanionState(rootOver, id, { memory: { slide: 1 } }),
    error => error.code === 'json-unreadable',
  );
  assert.deepEqual(await tmpFilesIn(join(rootOver, 'companions', 'state')), []);

  // 2. Symlink state file (both live target and dangling) & symlinked state dir
  const rootSym = await makeTempRoot(t);
  const outside = await makeTempRoot(t, 'study-companion-outside-');
  const victim = join(outside, 'victim.json');
  const victimBytes = JSON.stringify({ memory: { secret: true }, checkResults: {}, doubts: [] });
  await writeFile(victim, victimBytes, 'utf8');
  await mkdir(join(rootSym, 'companions', 'state'), { recursive: true });

  if (await trySymlink(victim, statePathOf(rootSym, 'sym-live'))) {
    await assert.rejects(readCompanionState(rootSym, 'sym-live'), error => error.code === 'json-unreadable');
    await assert.rejects(writeCompanionState(rootSym, 'sym-live', { memory: { pwn: 1 } }), error => error.code === 'json-unreadable');
    assert.equal(await readFile(victim, 'utf8'), victimBytes, 'symlink target must remain untouched');
  }

  const danglingTarget = join(outside, 'dangling.json');
  if (await trySymlink(danglingTarget, statePathOf(rootSym, 'sym-dangling'))) {
    await assert.rejects(readCompanionState(rootSym, 'sym-dangling'), error => error.code === 'json-unreadable');
    await assert.rejects(writeCompanionState(rootSym, 'sym-dangling', { memory: { pwn: 1 } }), error => error.code === 'json-unreadable');
    await assert.rejects(readFile(danglingTarget, 'utf8'), { code: 'ENOENT' });
  }

  const rootSymDir = await makeTempRoot(t);
  await mkdir(join(rootSymDir, 'companions'), { recursive: true });
  if (await trySymlink(outside, join(rootSymDir, 'companions', 'state'), process.platform === 'win32' ? 'junction' : 'dir')) {
    await assert.rejects(readCompanionState(rootSymDir, 'any'), error => error.code === 'json-unreadable');
    await assert.rejects(writeCompanionState(rootSymDir, 'any', { memory: { pwn: 1 } }), error => error.code === 'json-unreadable');
  }

  // Symlinked `companions` directory itself
  const rootSymComp = await makeTempRoot(t);
  if (await trySymlink(outside, join(rootSymComp, 'companions'), process.platform === 'win32' ? 'junction' : 'dir')) {
    await assert.rejects(readCompanionState(rootSymComp, 'any'), error => error.code === 'json-unreadable');
    await assert.rejects(writeCompanionState(rootSymComp, 'any', { memory: { pwn: 1 } }), error => error.code === 'json-unreadable');
    await assert.rejects(readTrustedCompanionRoots(rootSymComp), error => error.code === 'json-unreadable');
    await assert.rejects(saveTrustedCompanionRoots(rootSymComp, [outside]), error => error.code === 'json-unreadable');
    await assert.rejects(exportCompanionStateFiles(rootSymComp, [{ id: 'c1', companions: [] }]), error => error.code === 'json-unreadable');
  }

  // 3. Ancestor path is a regular file (ENOTDIR) -> fails closed instead of returning empty default
  const rootFileBlocker = await makeTempRoot(t);
  const blocker = join(rootFileBlocker, 'companions');
  await writeFile(blocker, 'regular-file-blocker', 'utf8');
  await assert.rejects(
    readCompanionState(rootFileBlocker, 'x'),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );
  await assert.rejects(
    writeCompanionState(rootFileBlocker, 'x', { memory: { slide: 1 } }),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );
  assert.equal(await readFile(blocker, 'utf8'), 'regular-file-blocker');

  // Root itself is a regular file, and nested path beneath a regular file
  const fileAsRoot = join(rootFileBlocker, 'not-a-dir');
  await writeFile(fileAsRoot, 'root-file', 'utf8');
  for (const badRoot of [fileAsRoot, join(fileAsRoot, 'sub')]) {
    await assert.rejects(
      readCompanionState(badRoot, 'x'),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      writeCompanionState(badRoot, 'x', { memory: { slide: 1 } }),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      readTrustedCompanionRoots(badRoot),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      saveTrustedCompanionRoots(badRoot, [outside]),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      exportCompanionStateFiles(badRoot, [{ id: 'c1', companions: [] }]),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
  }

  // Dangling symlink at companions/state (exercises ENOENT ancestor check on POSIX as well as Windows)
  if (process.platform !== 'win32') {
    const rootDanglingAncestor = await makeTempRoot(t);
    await mkdir(join(rootDanglingAncestor, 'companions'), { recursive: true });
    if (await trySymlink(join(rootDanglingAncestor, 'missing-dir'), join(rootDanglingAncestor, 'companions', 'state'))) {
      await assert.rejects(
        readCompanionState(rootDanglingAncestor, 'x'),
        error => error.code === 'json-unreadable',
      );
      await assert.rejects(
        writeCompanionState(rootDanglingAncestor, 'x', { memory: { slide: 1 } }),
        error => error.code === 'json-unreadable',
      );
    }
  }

  // 4. Symlinked library root itself still works cleanly
  const symRootParent = await makeTempRoot(t);
  const realRoot = join(symRootParent, 'real-lib');
  const linkRoot = join(symRootParent, 'link-lib');
  await mkdir(realRoot, { recursive: true });
  if (await trySymlink(realRoot, linkRoot, process.platform === 'win32' ? 'junction' : 'dir')) {
    const saved = await writeCompanionState(linkRoot, 'sym-root-lesson', { memory: { slide: 2 } });
    assert.deepEqual(await readCompanionState(realRoot, 'sym-root-lesson'), saved);
  }
});

test('writeCompanionState serializes concurrent memory, checkResults, and doubts patches without lost updates', async t => {
  const root = await makeTempRoot(t);
  const id = 'lesson-race';
  await writeCompanionState(root, id, { memory: { init: true }, checkResults: { q0: true }, doubts: [] });

  await Promise.all([
    writeCompanionState(root, id, { memory: { slide: 9 } }),
    writeCompanionState(root, id, { checkResults: { q1: true } }),
    writeCompanionState(root, id, { checkResults: { q2: false } }),
    writeCompanionState(root, id, { doubts: ['why does CAS prevent lost updates?'] }),
  ]);

  const finalState = await readCompanionState(root, id);
  assert.deepEqual(finalState.memory, { slide: 9 });
  assert.deepEqual(finalState.checkResults, { q0: true, q1: true, q2: false });
  assert.deepEqual(finalState.doubts, ['why does CAS prevent lost updates?']);
  assert.deepEqual(await tmpFilesIn(join(root, 'companions', 'state')), []);

  // Invalid patch shapes (null/primitive patch, array memory/checkResults, non-array doubts) must not corrupt persisted fields.
  for (const badPatch of [null, 'bad', 123, { memory: [], checkResults: 'x', doubts: {} }]) {
    const sanitized = await writeCompanionState(root, id, badPatch);
    assert.deepEqual(sanitized.memory, { slide: 9 });
    assert.deepEqual(sanitized.checkResults, { q0: true, q1: true, q2: false });
    assert.deepEqual(sanitized.doubts, ['why does CAS prevent lost updates?']);
  }
  const afterSanitized = await readCompanionState(root, id);
  assert.deepEqual(afterSanitized.memory, { slide: 9 });
  assert.deepEqual(afterSanitized.checkResults, { q0: true, q1: true, q2: false });
  assert.deepEqual(afterSanitized.doubts, ['why does CAS prevent lost updates?']);
});

test('companion.progress and companion.get via StudyService fail closed on corrupt state without wiping study-workspace.json progress', async t => {
  const root = await makeTempRoot(t, 'study-companion-svc-safety-');
  const service = new StudyService(root);
  t.after(() => service.dispose());

  const packDir = join(root, 'pack');
  await mkdir(packDir, { recursive: true });
  await writeFile(
    join(packDir, 'lesson.html'),
    '<!doctype html><html><head><title>Safety Lesson</title></head><body><h1>Lesson</h1></body></html>',
    'utf8',
  );
  const attached = await service.call('companion.attach', {
    path: join(packDir, 'lesson.html'),
    course: 'Systems',
    workspace: root,
  });
  const compId = attached.companion.id;

  // Record legitimate initial progress
  const firstProgress = await service.call('companion.progress', {
    id: compId,
    course: 'Systems',
    slide: 2,
    slideTotal: 5,
    memory: { slide: 2 },
    checkResults: { q1: true, q2: false },
  });
  assert.equal(firstProgress.progress.checksPassed, 1);
  assert.equal(firstProgress.progress.checksTotal, 2);

  // Invalid array memory/checkResults passed to companion.progress must not overwrite valid persisted state or record.progress.
  const arrayProgress = await service.call('companion.progress', {
    id: compId,
    course: 'Systems',
    slide: 2,
    slideTotal: 5,
    memory: ['bad'],
    checkResults: ['bad'],
  });
  assert.deepEqual(arrayProgress.progress.checkResults, { q1: true, q2: false });
  const afterArrayState = await readCompanionState(root, compId);
  assert.deepEqual(afterArrayState.memory, { slide: 2 });
  assert.deepEqual(afterArrayState.checkResults, { q1: true, q2: false });

  // Corrupt the sidecar state file
  const stateFile = statePathOf(root, compId);
  const corruptBytes = '{"memory":{"slide":2},"checkResults":{"q1":true';
  await writeFile(stateFile, corruptBytes, 'utf8');

  // Both companion.get and companion.progress must fail closed
  await assert.rejects(
    service.call('companion.get', { id: compId, course: 'Systems', workspace: root }),
    error => error.code === 'json-corrupt',
  );
  await assert.rejects(
    service.call('companion.progress', {
      id: compId,
      course: 'Systems',
      slide: 3,
      slideTotal: 5,
      checkResults: { q3: true },
    }),
    error => error.code === 'json-corrupt',
  );

  // Sidecar bytes and study-workspace.json record.progress must remain completely intact
  assert.equal(await readFile(stateFile, 'utf8'), corruptBytes);
  const storeState = await service.store.read();
  const record = storeState.courses.find(c => c.name === 'Systems').companions.find(c => c.id === compId);
  assert.deepEqual(record.progress.checkResults, { q1: true, q2: false });
  assert.equal(record.progress.checksPassed, 1);
  assert.equal(record.progress.checksTotal, 2);
  assert.equal(record.progress.slide, 2);

  // StudyService export fails closed when companion state is corrupt, while restore still succeeds using best-effort pre-backup.
  await assert.rejects(service.call('export'), error => error.code === 'json-corrupt');
  const cleanBackup = await (async () => {
    const cleanRoot = await makeTempRoot(t, 'study-companion-clean-');
    const cleanSvc = new StudyService(cleanRoot);
    try {
      return await cleanSvc.call('export');
    } finally {
      await cleanSvc.dispose();
    }
  })();
  const restored = await service.call('restore', { state: cleanBackup });
  assert.equal(restored.removedFiles.count, 1);
  assert.equal(await readFile(join(restored.removedFiles.path, 'companions', 'state', `${compId}.json`), 'utf8'), corruptBytes);
});

test('trusted-roots.json: corrupt, unreadable, non-object/non-array, future version: 2, symlink, oversized, and non-dir ancestor fail closed and preserve bytes', async t => {
  const extBase = await makeTempRoot(t, 'study-trusted-ext-');
  const extDir1 = join(extBase, 'pack-1');
  const extDir2 = join(extBase, 'pack-2');
  await mkdir(extDir1, { recursive: true });
  await mkdir(extDir2, { recursive: true });
  await writeFile(join(extDir2, 'lesson.html'), '<!doctype html><html><head><title>P2</title></head><body>Hi</body></html>', 'utf8');

  // 1. Corrupt, non-object, and non-array roots
  const root = await makeTempRoot(t);
  const rootsFile = rootsPathOf(root);
  await mkdir(join(root, 'companions'), { recursive: true });

  const invalidPayloads = [
    ['syntax error', '{ not json'],
    ['empty', ''],
    ['null', 'null'],
    ['array', '[]'],
    ['string', '"roots"'],
    ['number', '42'],
    ['missing roots', JSON.stringify({ version: 1 })],
    ['non-array roots string', JSON.stringify({ version: 1, roots: 'not-array' })],
    ['non-array roots null', JSON.stringify({ version: 1, roots: null })],
  ];

  for (const [label, payload] of invalidPayloads) {
    await writeFile(rootsFile, payload, 'utf8');
    const before = await readFile(rootsFile);
    await assert.rejects(
      readTrustedCompanionRoots(root),
      error => error.code === 'json-corrupt' && error.message.includes('trusted-roots.json'),
      `readTrustedCompanionRoots must fail closed on ${label}`,
    );
    await assert.rejects(
      saveTrustedCompanionRoots(root, [extDir1]),
      error => error.code === 'json-corrupt' && error.message.includes('trusted-roots.json'),
      `saveTrustedCompanionRoots must fail closed on ${label}`,
    );
    await assert.rejects(
      scanCompanionDirectory({ path: extDir2, root, allowRememberTrusted: true }),
      error => error.code === 'json-corrupt',
      `scanCompanionDirectory must fail closed on ${label}`,
    );
    await assert.rejects(
      readCompanionSource({ path: join(extDir2, 'lesson.html'), root, allowRememberTrusted: true }),
      error => error.code === 'json-corrupt',
      `readCompanionSource must fail closed on ${label}`,
    );
    assert.deepEqual(await readFile(rootsFile), before, `${label}: trusted-roots.json bytes untouched`);
    assert.deepEqual(await tmpFilesIn(join(root, 'companions')), []);
  }

  // 2. Future version: 2 with futureField
  const v2 = JSON.stringify({ version: 2, roots: [extDir1], futureField: 'keep' });
  await writeFile(rootsFile, v2, 'utf8');
  await assert.rejects(
    readTrustedCompanionRoots(root),
    error => error.code === 'json-unsupported-version' && error.version === 2,
  );
  await assert.rejects(
    saveTrustedCompanionRoots(root, [extDir2]),
    error => error.code === 'json-unsupported-version' && error.version === 2,
  );
  await assert.rejects(
    scanCompanionDirectory({ path: extDir2, root, allowRememberTrusted: true }),
    error => error.code === 'json-unsupported-version' && error.version === 2,
  );
  assert.equal(await readFile(rootsFile, 'utf8'), v2, 'v2 trusted-roots.json and futureField untouched');

  // 3. Unreadable 0o000
  if (CAN_CHMOD) {
    const rootPerm = await makeTempRoot(t);
    await saveTrustedCompanionRoots(rootPerm, [extDir1]);
    const permFile = rootsPathOf(rootPerm);
    const before = await readFile(permFile);
    await chmod(permFile, 0o000);
    try {
      await assert.rejects(readTrustedCompanionRoots(rootPerm), error => error.code === 'json-unreadable');
      await assert.rejects(saveTrustedCompanionRoots(rootPerm, [extDir2]), error => error.code === 'json-unreadable');
      await assert.rejects(scanCompanionDirectory({ path: extDir2, root: rootPerm, allowRememberTrusted: true }), error => error.code === 'json-unreadable');
    } finally {
      await chmod(permFile, 0o600);
    }
    assert.deepEqual(await readFile(permFile), before);
  }

  // 4. Oversized
  const rootOver = await makeTempRoot(t);
  await saveTrustedCompanionRoots(rootOver, [extDir1]);
  await truncate(rootsPathOf(rootOver), MAX_COMPANION_BYTES + 1);
  await assert.rejects(readTrustedCompanionRoots(rootOver), error => error.code === 'json-unreadable');
  await assert.rejects(saveTrustedCompanionRoots(rootOver, [extDir2]), error => error.code === 'json-unreadable');

  // 5. Symlink
  const rootSym = await makeTempRoot(t);
  const victim = join(extBase, 'roots-victim.json');
  const victimBytes = JSON.stringify({ version: 1, roots: [extDir1] });
  await writeFile(victim, victimBytes, 'utf8');
  await mkdir(join(rootSym, 'companions'), { recursive: true });
  if (await trySymlink(victim, rootsPathOf(rootSym))) {
    await assert.rejects(readTrustedCompanionRoots(rootSym), error => error.code === 'json-unreadable');
    await assert.rejects(saveTrustedCompanionRoots(rootSym, [extDir2]), error => error.code === 'json-unreadable');
    assert.equal(await readFile(victim, 'utf8'), victimBytes);
  }

  // 6. Ancestor not a directory (ENOTDIR)
  const rootBlocker = await makeTempRoot(t);
  await writeFile(join(rootBlocker, 'companions'), 'blocker', 'utf8');
  await assert.rejects(
    readTrustedCompanionRoots(rootBlocker),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );
  await assert.rejects(
    saveTrustedCompanionRoots(rootBlocker, [extDir1]),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );
});

test('trusted-roots.json: concurrent allowRememberTrusted scans, source reads, and saves serialize with zero lost roots', async t => {
  const root = await makeTempRoot(t);
  const extBase = await makeTempRoot(t, 'study-trusted-race-');
  const dirs = await Promise.all(
    Array.from({ length: 5 }, async (_, i) => {
      const dir = join(extBase, `pack-${i}`);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'lesson.html'), `<!doctype html><html><head><title>L${i}</title></head><body>${i}</body></html>`, 'utf8');
      return realpath(dir);
    }),
  );

  await saveTrustedCompanionRoots(root, [dirs[0]]);
  await Promise.all([
    scanCompanionDirectory({ path: dirs[1], root, allowRememberTrusted: true }),
    scanCompanionDirectory({ path: dirs[2], root, allowRememberTrusted: true }),
    readCompanionSource({ path: join(dirs[3], 'lesson.html'), root, allowRememberTrusted: true }),
    readCompanionSource({ path: join(dirs[4], 'lesson.html'), root, allowRememberTrusted: true }),
  ]);

  const savedRoots = await readTrustedCompanionRoots(root);
  assert.equal(savedRoots.length, 5, 'all 5 remembered roots must be preserved under concurrency');
  for (const dir of dirs) {
    assert.ok(savedRoots.includes(dir), `missing remembered root ${dir}`);
  }
  assert.deepEqual(await tmpFilesIn(join(root, 'companions')), []);

  // >24 roots: remembering a 25th directory keeps the newly authorized directory instead of slicing it off.
  const manyDirs = await Promise.all(
    Array.from({ length: 25 }, async (_, i) => {
      const dir = join(extBase, `many-${i}`);
      await mkdir(dir, { recursive: true });
      return realpath(dir);
    }),
  );
  await saveTrustedCompanionRoots(root, manyDirs.slice(0, 24));
  await writeFile(join(manyDirs[24], 'lesson.html'), '<!doctype html><html><head><title>L25</title></head><body>25</body></html>', 'utf8');
  await scanCompanionDirectory({ path: manyDirs[24], root, allowRememberTrusted: true });
  const after25 = await readTrustedCompanionRoots(root);
  assert.equal(after25.length, 24);
  assert.ok(after25.includes(manyDirs[24]), 'newly remembered 25th root must be retained');
  assert.equal(after25.includes(manyDirs[0]), false, 'oldest root is evicted when exceeding 24');

  // Also test StudyService companion.roots.get & companion.roots.set fail closed on corrupt file
  const svc = new StudyService(root);
  t.after(() => svc.dispose());
  await writeFile(rootsPathOf(root), '{broken', 'utf8');
  await assert.rejects(svc.call('companion.roots.get'), error => error.code === 'json-corrupt');
  await assert.rejects(svc.call('companion.roots.set', { roots: [dirs[0]] }), error => error.code === 'json-corrupt');
});

test('exportCompanionStateFiles fails closed when skipUnreadable is false and skips damaged files when skipUnreadable is true', async t => {
  const root = await makeTempRoot(t);
  const courses = [{ id: 'c1', name: 'Course 1', companions: [{ id: 'good', mode: 'managed' }, { id: 'bad', mode: 'managed' }] }];
  const goodSaved = await writeCompanionState(root, 'good', { memory: { slide: 2 }, checkResults: { q1: true }, doubts: [] });

  assert.deepEqual(await exportCompanionStateFiles('', courses), []);

  // Missing file for 'bad' is normal and omitted in both modes.
  const onlyGood = await exportCompanionStateFiles(root, courses);
  assert.deepEqual(onlyGood, [{ courseId: 'c1', id: 'good', state: goodSaved }]);

  // Corrupt 'bad' -> fail closed by default, skip when skipUnreadable: true.
  const badFile = statePathOf(root, 'bad');
  await writeFile(badFile, '{ half', 'utf8');
  await assert.rejects(
    exportCompanionStateFiles(root, courses),
    error => error.code === 'json-corrupt' && error.message.includes('bad.json'),
  );
  assert.deepEqual(
    await exportCompanionStateFiles(root, courses, { skipUnreadable: true }),
    [{ courseId: 'c1', id: 'good', state: goodSaved }],
  );

  // Version 2 'bad' -> fail closed by default, skip when skipUnreadable: true.
  await writeFile(badFile, JSON.stringify({ version: 2, memory: {} }), 'utf8');
  await assert.rejects(
    exportCompanionStateFiles(root, courses),
    error => error.code === 'json-unsupported-version' && error.version === 2,
  );
  assert.deepEqual(
    await exportCompanionStateFiles(root, courses, { skipUnreadable: true }),
    [{ courseId: 'c1', id: 'good', state: goodSaved }],
  );

  // Oversized 'bad' -> fail closed by default, skip when skipUnreadable: true.
  await truncate(badFile, MAX_COMPANION_BYTES + 1);
  await assert.rejects(
    exportCompanionStateFiles(root, courses),
    error => error.code === 'json-unreadable',
  );
  assert.deepEqual(
    await exportCompanionStateFiles(root, courses, { skipUnreadable: true }),
    [{ courseId: 'c1', id: 'good', state: goodSaved }],
  );

  // Unreadable 0o000 'bad' -> fail closed by default, skip when skipUnreadable: true.
  if (CAN_CHMOD) {
    await writeFile(badFile, JSON.stringify({ memory: { secret: 1 } }), 'utf8');
    await chmod(badFile, 0o000);
    try {
      await assert.rejects(
        exportCompanionStateFiles(root, courses),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message),
      );
      assert.deepEqual(
        await exportCompanionStateFiles(root, courses, { skipUnreadable: true }),
        [{ courseId: 'c1', id: 'good', state: goodSaved }],
      );
    } finally {
      await chmod(badFile, 0o600);
    }
  }

  // Symlink 'bad' -> fail closed by default, skip when skipUnreadable: true.
  await rm(badFile, { force: true });
  const external = join(root, 'external.json');
  await writeFile(external, JSON.stringify({ memory: { ext: true } }), 'utf8');
  if (await trySymlink(external, badFile)) {
    await assert.rejects(
      exportCompanionStateFiles(root, courses),
      error => error.code === 'json-unreadable',
    );
    assert.deepEqual(
      await exportCompanionStateFiles(root, courses, { skipUnreadable: true }),
      [{ courseId: 'c1', id: 'good', state: goodSaved }],
    );
  }

  // Restoring a backup with v2 or malformed companion state fails closed before modifying destination disk.
  const destRoot = await makeTempRoot(t, 'study-restore-reject-');
  const destSvc = new StudyService(destRoot);
  t.after(() => destSvc.dispose());
  const baseBackup = await destSvc.call('export');
  const makeMalformedBackup = state => ({
    ...baseBackup,
    courses: [{ id: 'c1', name: 'Course 1', companions: [{ id: 'comp-1', mode: 'managed' }] }],
    portableCompanions: { format: 'study-companions/v1', files: [], states: [{ courseId: 'c1', id: 'comp-1', state }] },
  });
  for (const badState of [{ version: 2, memory: {} }, { memory: [], checkResults: {} }, { memory: {}, doubts: 'bad' }]) {
    await assert.rejects(destSvc.call('restore', { state: makeMalformedBackup(badState) }), /unreadable companion progress file/);
  }
});
