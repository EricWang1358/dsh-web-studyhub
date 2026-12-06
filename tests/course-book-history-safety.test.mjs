/* Fail-closed error handling, atomic write cleanup, and boundary safety tests for lib/course-book-history.js.
   Real filesystem only (mkdtemp), cross-platform safe (POSIX permission checks gated on non-Windows non-root with finally restore). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  dropHistory,
  dropRebuild,
  exportHistoryFiles,
  hasRebuild,
  pushHistory,
  readHistory,
  readRebuild,
  restoreHistoryFiles,
  verifyHistoryBackup,
  HISTORY_BACKUP,
} from '../lib/course-book-history.js';
import { REBUILD_FILE } from '../lib/course-book-moves.js';
import { StudyService } from '../lib/service.js';
import { courseOutlineMaterial, materialsFingerprint } from '../lib/course-outline-book.js';
import { buildOutlineIndex } from '../lib/course-outline-index.js';
import { groupSourcesByDocument } from '../lib/source-groups.js';
import { COURSE, outlineLibrary } from './helpers/course-outline-library.mjs';

const CAN_CHMOD = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;

const historyNameOf = course => `${createHash('sha256').update(JSON.stringify(['course-book-history', course])).digest('hex').slice(0, 32)}.json`;
const historyPathOf = (root, course) => join(root, 'book-history', historyNameOf(course));
const rebuildPathOf = (root, course) => historyPathOf(root, course).replace(/\.json$/, '.rebuild.json');

const tmpFilesIn = async dir => {
  try {
    return (await readdir(dir)).filter(name => name.endsWith('.tmp'));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
};

async function makeTempRoot(t, prefix = 'study-book-history-safety-') {
  const prevRetry = process.env.STUDY_FS_RETRY_MS;
  process.env.STUDY_FS_RETRY_MS = '1';
  const root = await mkdtemp(join(tmpdir(), prefix));
  t.after(async () => {
    if (prevRetry === undefined) delete process.env.STUDY_FS_RETRY_MS;
    else process.env.STUDY_FS_RETRY_MS = prevRetry;
    await chmod(join(root, 'book-history'), 0o700).catch(() => {});
    await rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  });
  return root;
}

test('readHistory: ENOENT returns [], UTF-8 BOM parses, corrupt JSON and malformed shapes fail closed', async t => {
  const root = await makeTempRoot(t);
  const course = 'Systems';
  assert.deepEqual(await readHistory(root, course), []);
  assert.deepEqual(await readHistory('', course), []);

  const file = historyPathOf(root, course);
  await mkdir(join(root, 'book-history'), { recursive: true });

  // UTF-8 BOM prefixed valid JSON should succeed.
  await writeFile(file, `\uFEFF${JSON.stringify({ course, entries: [{ file: 'p1.mine.md', version: 1, text: 'hello', at: '2026-10-09T00:00:00.000Z' }] })}\n`, 'utf8');
  const bomEntries = await readHistory(root, course);
  assert.equal(bomEntries.length, 1);
  assert.equal(bomEntries[0].text, 'hello');

  const malformedCases = [
    ['syntax error', '{ not valid json'],
    ['empty file', ''],
    ['null root', 'null'],
    ['array root', '[]'],
    ['primitive root', '"hello"'],
    ['missing entries', JSON.stringify({ course })],
    ['non-array entries', JSON.stringify({ course, entries: { a: 1 } })],
    ['invalid course type', JSON.stringify({ course: 123, entries: [] })],
    ['null entry', JSON.stringify({ course, entries: [null] })],
    ['entry missing text', JSON.stringify({ course, entries: [{ file: 'a.md' }] })],
    ['entry non-string file', JSON.stringify({ course, entries: [{ file: 42, text: 'x' }] })],
    ['entry non-string text', JSON.stringify({ course, entries: [{ file: 'a.md', text: 42 }] })],
  ];
  for (const [label, payload] of malformedCases) {
    await writeFile(file, payload, 'utf8');
    await assert.rejects(
      readHistory(root, course),
      error => {
        assert.equal(error.code, 'json-corrupt', `${label}: expected json-corrupt, got ${error.code}`);
        assert.ok(error.message.includes(historyNameOf(course)), `${label}: message should include filename`);
        return true;
      },
      `readHistory must fail closed on ${label}`,
    );
  }
});

test('readHistory: non-ENOENT I/O errors (EISDIR, ENOTDIR, EACCES) fail closed with path and error code', async t => {
  // EISDIR: target history path is a directory.
  const rootDir = await makeTempRoot(t);
  const course = 'Algorithms';
  const dirAtHistory = historyPathOf(rootDir, course);
  await mkdir(dirAtHistory, { recursive: true });
  await assert.rejects(
    readHistory(rootDir, course),
    error => {
      assert.equal(error.code, 'json-unreadable');
      assert.match(error.message, /EISDIR/);
      assert.ok(error.message.includes(historyNameOf(course)));
      return true;
    },
  );

  // ENOTDIR: book-history itself is a regular file (must fail closed on both POSIX and Windows).
  const rootNotDir = await makeTempRoot(t);
  await writeFile(join(rootNotDir, 'book-history'), 'i am a file', 'utf8');
  await assert.rejects(
    readHistory(rootNotDir, course),
    error => {
      assert.equal(error.code, 'json-unreadable');
      assert.match(error.message, /ENOTDIR/);
      return true;
    },
  );
  await assert.rejects(
    pushHistory(rootNotDir, course, [{ file: 'p1.mine.md', version: 1, text: 'x' }]),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );
  await assert.rejects(
    dropHistory(rootNotDir, course, { file: 'p1.mine.md', version: 1, at: '2026-10-09T00:00:00.000Z' }),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );

  // Dangling symlink at book-history: OS returns ENOENT on readFile/stat, exercising assertHistoryParentDir on POSIX too.
  if (process.platform !== 'win32') {
    const rootSym = await makeTempRoot(t);
    await symlink(join(rootSym, 'missing-target'), join(rootSym, 'book-history'));
    await assert.rejects(
      readHistory(rootSym, course),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      readRebuild(rootSym, course),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      hasRebuild(rootSym, course),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      pushHistory(rootSym, course, [{ file: 'p1.mine.md', version: 1, text: 'x' }]),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
    await assert.rejects(
      dropHistory(rootSym, course, { file: 'p1.mine.md', version: 1, at: '2026-10-09T00:00:00.000Z' }),
      error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
    );
  }

  // EACCES: unreadable file on non-root POSIX.
  if (CAN_CHMOD) {
    const rootPerm = await makeTempRoot(t);
    await pushHistory(rootPerm, course, [{ file: 'p1.mine.md', version: 1, text: 'secret' }]);
    const file = historyPathOf(rootPerm, course);
    await chmod(file, 0o000);
    try {
      await assert.rejects(
        readHistory(rootPerm, course),
        error => {
          assert.equal(error.code, 'json-unreadable');
          assert.match(error.message, /EACCES/);
          assert.ok(error.message.includes(historyNameOf(course)));
          return true;
        },
      );
    } finally {
      await chmod(file, 0o600);
    }
  }
});

test('pushHistory and dropHistory refuse to overwrite corrupt or unreadable history files and leave zero .tmp residue', async t => {
  const root = await makeTempRoot(t);
  const course = 'Compilers';
  const file = historyPathOf(root, course);
  await mkdir(join(root, 'book-history'), { recursive: true });
  const corruptBytes = '{"course":"Compilers","entries":[{"file":"a.md","text":"v1"';
  await writeFile(file, corruptBytes, 'utf8');

  await assert.rejects(
    pushHistory(root, course, [{ file: 'a.md', version: 2, text: 'v2' }, { file: REBUILD_FILE, text: JSON.stringify({ doc: { course }, fromOutlineId: 'o1' }) }]),
    error => error.code === 'json-corrupt',
  );
  assert.equal(await readFile(file, 'utf8'), corruptBytes, 'corrupt history file bytes must stay untouched after pushHistory');
  assert.equal(await hasRebuild(root, course), true, 'rebuild undo snapshot must still be saved even when history file is corrupt');
  assert.deepEqual(await readRebuild(root, course), { doc: { course }, fromOutlineId: 'o1' });
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), []);

  await assert.rejects(
    dropHistory(root, course, { file: 'a.md', version: 1, at: '2026-10-09T00:00:00.000Z' }),
    error => error.code === 'json-corrupt',
  );
  assert.equal(await readFile(file, 'utf8'), corruptBytes, 'corrupt history file bytes must stay untouched after dropHistory');
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), []);

  // Directory at history path (EISDIR) -> pushHistory and dropHistory fail without leaving .tmp files.
  const rootDir = await makeTempRoot(t);
  await mkdir(historyPathOf(rootDir, course), { recursive: true });
  await assert.rejects(
    pushHistory(rootDir, course, [{ file: 'a.md', version: 1, text: 'v1' }]),
    error => error.code === 'json-unreadable',
  );
  assert.deepEqual(await tmpFilesIn(join(rootDir, 'book-history')), [], 'no .tmp left after EISDIR write failure');

  // Unreadable file (EACCES) on non-root POSIX -> pushHistory refuses to clobber and leaves no .tmp.
  if (CAN_CHMOD) {
    const rootPerm = await makeTempRoot(t);
    await pushHistory(rootPerm, course, [{ file: 'a.md', version: 1, text: 'original' }]);
    const permFile = historyPathOf(rootPerm, course);
    const originalBytes = await readFile(permFile, 'utf8');
    await chmod(permFile, 0o000);
    try {
      await assert.rejects(
        pushHistory(rootPerm, course, [{ file: 'a.md', version: 2, text: 'new' }]),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message),
      );
      await assert.rejects(
        dropHistory(rootPerm, course, { file: 'a.md', version: 1, at: '2026-10-09T00:00:00.000Z' }),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message),
      );
    } finally {
      await chmod(permFile, 0o600);
    }
    assert.equal(await readFile(permFile, 'utf8'), originalBytes, 'unreadable file must not be overwritten');
    assert.deepEqual(await tmpFilesIn(join(rootPerm, 'book-history')), []);

    // Read-only book-history dir -> write fails cleanly with zero .tmp residue.
    const dir = join(rootPerm, 'book-history');
    await chmod(dir, 0o500);
    try {
      await assert.rejects(pushHistory(rootPerm, course, [{ file: 'a.md', version: 2, text: 'blocked' }]));
    } finally {
      await chmod(dir, 0o700);
    }
    assert.deepEqual(await tmpFilesIn(dir), [], 'no .tmp left when directory is read-only');
  }
});

test('pushHistory serializes concurrent writes and ignores items missing valid file/text; dropHistory guards empty/null inputs', async t => {
  const root = await makeTempRoot(t);
  const course = 'Concurrency';
  await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      pushHistory(root, course, [{ file: 'p1.mine.md', version: i + 1, text: `v${i + 1}` }]),
    ),
  );
  const entries = await readHistory(root, course);
  assert.equal(entries.length, 8, 'concurrent pushHistory calls must not clobber each other');
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), []);

  // Malformed item without string file must not poison the history file.
  await pushHistory(root, course, [{ text: 'missing-file' }, { file: 123, text: 'bad-file' }, null]);
  assert.equal((await readHistory(root, course)).length, 8);

  // dropHistory with null entry or empty root must not crash.
  assert.deepEqual(await dropHistory('', course, null), []);
  assert.equal((await dropHistory(root, course, null, [undefined])).length, 8);
});

test('readRebuild, hasRebuild, keepRebuild, and dropRebuild handle missing, corrupt, and I/O errors fail-closed', async t => {
  const root = await makeTempRoot(t);
  const course = 'RebuildSafety';
  assert.equal(await readRebuild(root, course), null);
  assert.equal(await hasRebuild(root, course), false);
  await dropRebuild(root, course); // ENOENT is a no-op

  const rebuildFile = rebuildPathOf(root, course);
  await mkdir(join(root, 'book-history'), { recursive: true });

  // Valid rebuild snapshot
  await pushHistory(root, course, [{ file: REBUILD_FILE, text: JSON.stringify({ doc: { course }, fromOutlineId: 'o1' }) }]);
  assert.equal(await hasRebuild(root, course), true);
  assert.deepEqual(await readRebuild(root, course), { doc: { course }, fromOutlineId: 'o1' });
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), []);

  // Corrupt JSON and malformed rebuild structures fail closed.
  for (const [label, payload] of [
    ['syntax error', '{ broken'],
    ['null', 'null'],
    ['array', '[]'],
    ['primitive', '"str"'],
    ['non-object doc', JSON.stringify({ doc: 'bad' })],
  ]) {
    await writeFile(rebuildFile, payload, 'utf8');
    await assert.rejects(
      readRebuild(root, course),
      error => error.code === 'json-corrupt',
      `readRebuild must fail closed on ${label}`,
    );
  }

  // dropRebuild removes the file.
  await dropRebuild(root, course);
  assert.equal(await hasRebuild(root, course), false);
  assert.equal(await readRebuild(root, course), null);

  // Directory at rebuild path: hasRebuild -> false, readRebuild -> EISDIR, keepRebuild -> fails gracefully with zero .tmp.
  await mkdir(join(rebuildFile, 'nested'), { recursive: true });
  assert.equal(await hasRebuild(root, course), false);
  await assert.rejects(
    readRebuild(root, course),
    error => error.code === 'json-unreadable' && /EISDIR/.test(error.message),
  );
  await pushHistory(root, course, [{ file: 'p1.mine.md', version: 1, text: 'saved' }, { file: REBUILD_FILE, text: '{"doc":{}}' }]);
  assert.equal((await readHistory(root, course)).length, 1);
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), [], 'failed keepRebuild must not leave .tmp files');

  // ENOTDIR on book-history -> both readRebuild and hasRebuild fail closed.
  const rootNotDir = await makeTempRoot(t);
  await writeFile(join(rootNotDir, 'book-history'), 'not a directory', 'utf8');
  await assert.rejects(
    readRebuild(rootNotDir, course),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );
  await assert.rejects(
    hasRebuild(rootNotDir, course),
    error => error.code === 'json-unreadable' && /ENOTDIR/.test(error.message),
  );

  // EACCES on non-root POSIX.
  if (CAN_CHMOD) {
    const rootPerm = await makeTempRoot(t);
    await pushHistory(rootPerm, course, [{ file: REBUILD_FILE, text: '{"ok":true}' }]);
    const permRebuild = rebuildPathOf(rootPerm, course);
    await chmod(permRebuild, 0o000);
    try {
      assert.equal(await hasRebuild(rootPerm, course), true, 'stat still sees regular file');
      await assert.rejects(
        readRebuild(rootPerm, course),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message),
      );
    } finally {
      await chmod(permRebuild, 0o600);
    }

    const dir = join(rootPerm, 'book-history');
    await chmod(dir, 0o000);
    try {
      await assert.rejects(
        hasRebuild(rootPerm, course),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message),
      );
    } finally {
      await chmod(dir, 0o700);
    }
  }
});

test('exportHistoryFiles: ignores non-hash sidecars, fails closed on corrupt or unreadable history files, and supports opt-in skipUnreadable', async t => {
  const root = await makeTempRoot(t);
  assert.deepEqual(await exportHistoryFiles(root), []);

  await pushHistory(root, 'Course A', [{ file: 'p1.mine.md', version: 1, text: 'hello' }]);
  await writeFile(join(root, 'book-history', 'reading.json'), '{not-even-json-ignored', 'utf8');
  await writeFile(join(root, 'book-history', 'keep.txt'), 'unrelated', 'utf8');
  await writeFile(rebuildPathOf(root, 'Course A'), '{not-exported', 'utf8');

  const okExport = await exportHistoryFiles(root);
  assert.equal(okExport.length, 1);
  assert.equal(okExport[0].name, historyNameOf('Course A'));

  // Corrupt history file -> fail closed by default!
  const corruptName = `${'b'.repeat(32)}.json`;
  const corruptFile = join(root, 'book-history', corruptName);
  await writeFile(corruptFile, '{ truncated', 'utf8');
  await assert.rejects(
    exportHistoryFiles(root),
    error => error.code === 'json-corrupt' && error.message.includes(corruptName),
  );
  // Opt-in skipUnreadable (for restore pre-backup) returns the readable file and skips the corrupt one.
  const skipped = await exportHistoryFiles(root, { skipUnreadable: true });
  assert.deepEqual(skipped.map(item => item.name), [historyNameOf('Course A')]);

  // Malformed structure (non-array entries / malformed entry) -> fail closed!
  await writeFile(corruptFile, JSON.stringify({ course: 'Bad', entries: [{ file: 'x.md', text: 123 }] }), 'utf8');
  await assert.rejects(
    exportHistoryFiles(root),
    error => error.code === 'json-corrupt' && error.message.includes(corruptName),
  );
  await rm(corruptFile);

  // Directory with a history hash filename -> fail closed (EISDIR)!
  const dirName = `${'c'.repeat(32)}.json`;
  await mkdir(join(root, 'book-history', dirName), { recursive: true });
  await assert.rejects(
    exportHistoryFiles(root),
    error => error.code === 'json-unreadable' && /EISDIR/.test(error.message) && error.message.includes(dirName),
  );
  await rm(join(root, 'book-history', dirName), { recursive: true, force: true });

  // Unreadable history file (EACCES) on non-root POSIX -> fail closed!
  if (CAN_CHMOD) {
    const fileA = historyPathOf(root, 'Course A');
    await chmod(fileA, 0o000);
    try {
      await assert.rejects(
        exportHistoryFiles(root),
        error => error.code === 'json-unreadable' && /EACCES/.test(error.message),
      );
    } finally {
      await chmod(fileA, 0o600);
    }
  }
});

test('verifyHistoryBackup and restoreHistoryFiles validate malformed inputs before touching disk and clean up .tmp on write failure', async t => {
  const validName = `${'1'.repeat(32)}.json`;
  const invalidFiles = [
    ['non-array files', null],
    ['bad filename', [{ name: 'reading.json', course: 'A', entries: [] }]],
    ['rebuild filename rejected', [{ name: `${'1'.repeat(32)}.rebuild.json`, course: 'A', entries: [] }]],
    ['path traversal', [{ name: '../evil.json', course: 'A', entries: [] }]],
    ['duplicate filename', [{ name: validName, course: 'A', entries: [] }, { name: validName, course: 'A', entries: [] }]],
    ['bad course type', [{ name: validName, course: { bad: true }, entries: [] }]],
    ['non-array entries', [{ name: validName, course: 'A', entries: 'bad' }]],
    ['null entry', [{ name: validName, course: 'A', entries: [null] }]],
    ['missing text entry', [{ name: validName, course: 'A', entries: [{ file: 'a.md' }] }]],
  ];

  for (const [label, files] of invalidFiles) {
    assert.throws(
      () => verifyHistoryBackup({ format: HISTORY_BACKUP, files }),
      /unreadable review book history/,
      `verifyHistoryBackup must reject ${label}`,
    );
  }

  const root = await makeTempRoot(t);
  await pushHistory(root, 'KeepMe', [{ file: 'p1.mine.md', version: 1, text: 'safe' }]);
  const before = await readHistory(root, 'KeepMe');

  for (const [label, files] of invalidFiles) {
    await assert.rejects(
      restoreHistoryFiles(root, files),
      /unreadable review book history/,
      `restoreHistoryFiles must reject ${label} before modifying disk`,
    );
  }
  assert.deepEqual(await readHistory(root, 'KeepMe'), before, 'existing history untouched after rejected restore');
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), []);

  // Write failure during restore (destination file is a directory) leaves zero .tmp files.
  const dirName = `${'2'.repeat(32)}.json`;
  await mkdir(join(root, 'book-history', dirName), { recursive: true });
  await assert.rejects(
    restoreHistoryFiles(root, [{ name: dirName, course: 'X', entries: [{ file: 'a.md', version: 1, text: 't' }] }]),
  );
  assert.deepEqual(await tmpFilesIn(join(root, 'book-history')), []);
});

test('StudyService callers (export, course.book.save, course.book.revision, course.book.rebuild undo) fail closed on corrupt history/rebuild files', async t => {
  const root = await makeTempRoot(t, 'study-book-history-svc-');
  const service = new StudyService(root);
  t.after(() => service.dispose());

  const { sources, decks } = outlineLibrary();
  await service.store.update(state => {
    state.sources.push(...structuredClone(sources));
    state.decks.push(...structuredClone(decks));
    state.focus = { mode: 'class', course: COURSE };
  });
  const lecture = groupSourcesByDocument(sources).find(item => item.sourceIds.includes('document-l1-p1')).key;
  await service.store.update(state => {
    state.sources.push({
      ...courseOutlineMaterial({
        title: '总纲 · SA',
        course: COURSE,
        orderBasis: { codes: ['numbering'] },
        fingerprint: materialsFingerprint(buildOutlineIndex(state, { course: COURSE }).allDocuments),
        nodes: [{ id: 'c1', title: 'Intro', children: [{ id: 'what', title: 'What architects do', anchors: [`${lecture}#0`] }] }],
        other: { anchors: [] },
        counts: { units: 1, leftover: 0, invalid: 0, repeated: 0 },
      }),
      createdAt: '2026-10-09T00:00:00.000Z',
    });
  });

  const opened = await service.call('course.book.open', { course: COURSE });
  const leaf = opened.nodes[0].children[0];
  const saved = await service.call('course.book.save', {
    course: COURSE,
    file: leaf.files.mine,
    text: 'Initial note.',
    version: opened.files[leaf.files.mine].version,
  });

  // Corrupt the course's history file on disk.
  const histFile = historyPathOf(root, COURSE);
  const corruptBytes = '{"course":"Software Architecture","entries":[BROKEN';
  await writeFile(histFile, corruptBytes, 'utf8');

  await assert.rejects(service.call('export'), error => error.code === 'json-corrupt');
  await assert.rejects(
    service.call('course.book.revision', { course: COURSE, history: true }),
    error => error.code === 'json-corrupt',
  );
  await assert.rejects(
    service.call('course.book.save', {
      course: COURSE,
      file: leaf.files.mine,
      text: 'Should not clobber corrupt history.',
      version: saved.files[leaf.files.mine].version,
    }),
    error => error.code === 'json-corrupt',
  );
  assert.equal(await readFile(histFile, 'utf8'), corruptBytes, 'corrupt history bytes must remain intact');

  // Restore valid history and corrupt the rebuild snapshot file -> rebuild undo must fail closed (json-corrupt), not pretend missing.
  await writeFile(histFile, `${JSON.stringify({ course: COURSE, entries: [] })}\n`, 'utf8');
  await writeFile(rebuildPathOf(root, COURSE), '{ corrupt rebuild', 'utf8');
  await assert.rejects(
    service.call('course.book.rebuild', { course: COURSE, action: 'undo', outlineId: 'any' }),
    error => error.code === 'json-corrupt',
  );
});
