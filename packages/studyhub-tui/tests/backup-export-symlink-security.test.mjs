// Behavioral security tests for symlink containment in resolveSafeBackupExportPath & resolveUniqueFilePath:
// `node --test tests/backup-export-symlink-security.test.mjs`
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { tsImport } from 'tsx/esm/api';

const atomicWriteMod = await tsImport('../src/host/atomic-write.ts', import.meta.url);
const {
  atomicWriteExportJson,
  atomicWriteExportText,
  resolveSafeBackupExportPath,
  resolveUniqueFilePath,
} = atomicWriteMod;

const tempDirs = [];
function makeTempDir(label) {
  const dir = mkdtempSync(join(tmpdir(), `studyhub-backup-symlink-${label}-`));
  tempDirs.push(dir);
  return dir;
}

function makeDirSymlink(targetDir, linkPath) {
  symlinkSync(targetDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

function tryMakeFileSymlink(targetFile, linkPath) {
  try {
    symlinkSync(targetFile, linkPath, 'file');
    return true;
  } catch (err) {
    if (process.platform === 'win32' && err?.code === 'EPERM') {
      return false;
    }
    throw err;
  }
}

after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('Security: resolveSafeBackupExportPath & resolveUniqueFilePath symlink containment', () => {
  test('1) rejects intermediate directory symlink inside backups/ pointing outside', () => {
    const root = makeTempDir('interm-root');
    const outsideDir = makeTempDir('interm-outside');
    const backupsDir = join(root, 'backups');
    mkdirSync(backupsDir, { recursive: true });
    makeDirSymlink(outsideDir, join(backupsDir, 'out'));

    assert.throws(
      () => resolveSafeBackupExportPath(root, 'out/escape.json', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.throws(
      () => resolveSafeBackupExportPath(root, 'out/nested/escape', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.deepEqual(readdirSync(outsideDir), []);
  });

  test('2) rejects prefix-sibling directory symlink escape (backups/sib -> backups-evil)', () => {
    const root = makeTempDir('prefix-root');
    const backupsDir = join(root, 'backups');
    const evilSibling = join(root, 'backups-evil');
    mkdirSync(backupsDir, { recursive: true });
    mkdirSync(evilSibling, { recursive: true });
    makeDirSymlink(evilSibling, join(backupsDir, 'sib'));

    assert.throws(
      () => resolveSafeBackupExportPath(root, 'sib/escape.json', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.deepEqual(readdirSync(evilSibling), []);
  });

  test('3) rejects symlinked backups/ root for both named and empty default input', () => {
    const root = makeTempDir('symroot');
    const outsideDir = makeTempDir('symroot-outside');
    makeDirSymlink(outsideDir, join(root, 'backups'));

    assert.throws(
      () => resolveSafeBackupExportPath(root, 'snap', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.throws(
      () => resolveSafeBackupExportPath(root, 'backups/snap.json', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.throws(
      () => resolveSafeBackupExportPath(root, '', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.throws(
      () => resolveSafeBackupExportPath(root, '   ', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.deepEqual(readdirSync(outsideDir), []);
  });

  test('4) rejects dangling leaf symlink inside backups/ and resolveUniqueFilePath does not overwrite it', (t) => {
    const root = makeTempDir('dangling-root');
    const outsideDir = makeTempDir('dangling-outside');
    const backupsDir = join(root, 'backups');
    mkdirSync(backupsDir, { recursive: true });

    const danglingLink = join(backupsDir, 'dangling.json');
    const outsideTarget = join(outsideDir, 'pwn.json');
    if (!tryMakeFileSymlink(outsideTarget, danglingLink)) {
      t.skip('Windows file symlink requires Developer Mode or elevated privilege');
      return;
    }

    assert.ok(lstatSync(danglingLink).isSymbolicLink());
    assert.throws(
      () => resolveSafeBackupExportPath(root, 'dangling.json', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.throws(
      () => resolveSafeBackupExportPath(root, 'dangling', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );

    const unique = resolveUniqueFilePath(danglingLink);
    assert.equal(unique, join(backupsDir, 'dangling-2.json'));
    assert.deepEqual(readdirSync(outsideDir), []);
  });

  test('5) rejects existing leaf symlink inside backups/ pointing outside without touching target', (t) => {
    const root = makeTempDir('leaf-root');
    const outsideDir = makeTempDir('leaf-outside');
    const backupsDir = join(root, 'backups');
    mkdirSync(backupsDir, { recursive: true });

    const victimFile = join(outsideDir, 'victim.json');
    writeFileSync(victimFile, '{"sentinel":"ORIGINAL"}\n', 'utf8');
    const existingLink = join(backupsDir, 'existing.json');
    if (!tryMakeFileSymlink(victimFile, existingLink)) {
      t.skip('Windows file symlink requires Developer Mode or elevated privilege');
      return;
    }

    assert.throws(
      () => resolveSafeBackupExportPath(root, 'existing.json', 'studyhub-backup', '.json'),
      /Unsafe export path/,
    );
    assert.equal(readFileSync(victimFile, 'utf8'), '{"sentinel":"ORIGINAL"}\n');
  });

  test('6) allows legitimate nested paths and empty default inside real backups/ and writes cleanly', async () => {
    const root = makeTempDir('legit-root');
    const nestedTarget = resolveSafeBackupExportPath(root, 'nested/ok', 'studyhub-backup', '.json');
    assert.equal(nestedTarget, join(root, 'backups', 'nested', 'ok.json'));

    const writtenJson = await atomicWriteExportJson(nestedTarget, { safe: true });
    assert.equal(writtenJson.path, nestedTarget);
    assert.deepEqual(JSON.parse(readFileSync(writtenJson.path, 'utf8')), { safe: true });

    const textTarget = resolveSafeBackupExportPath(root, 'nested/notes', 'studyhub-voicepack', '.md');
    assert.equal(textTarget, join(root, 'backups', 'nested', 'notes.md'));
    const writtenText = await atomicWriteExportText(textTarget, '# Safe\n');
    assert.equal(writtenText.path, textTarget);
    assert.equal(readFileSync(writtenText.path, 'utf8'), '# Safe\n');

    const defaultTarget = resolveSafeBackupExportPath(root, '', 'studyhub-backup', '.json', new Date(2026, 0, 9, 14, 5, 3));
    assert.equal(defaultTarget, join(root, 'backups', 'studyhub-backup-2026-01-09-140503.json'));
  });
});
