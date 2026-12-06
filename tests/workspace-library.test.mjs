import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { libraryHeldBy, workspaceLibrary } from '../lib/runtime/workspace-library.js';

const exists = (p) => access(p).then(() => true, () => false);

test('workspaceLibrary returns cwd when study-workspace.json sits at root, else cwd/.dsh-study', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-workspace-lib-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const plain = join(work, 'plain');
  await mkdir(plain, { recursive: true });
  assert.equal(await workspaceLibrary(plain), join(plain, '.dsh-study'));

  await writeFile(join(plain, 'study-workspace.json'), '{}', 'utf8');
  assert.equal(await workspaceLibrary(plain), plain);
});

test('libraryHeldBy resolves DSH workspaces to .dsh-study while keeping root libraries, bare folders, and missing dirs at folder', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'studyhub-library-held-by-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  // 1. DSH workspace: study-workspace.json only inside .dsh-study
  const dshWorkspace = join(work, 'dsh-ws');
  await mkdir(join(dshWorkspace, '.dsh-study'), { recursive: true });
  await writeFile(join(dshWorkspace, '.dsh-study', 'study-workspace.json'), '{}', 'utf8');
  assert.equal(await libraryHeldBy(dshWorkspace), join(dshWorkspace, '.dsh-study'));

  // 2. Normal library: study-workspace.json at root wins even if .dsh-study also has one
  const rootLibrary = join(work, 'root-lib');
  await mkdir(join(rootLibrary, '.dsh-study'), { recursive: true });
  await writeFile(join(rootLibrary, 'study-workspace.json'), '{}', 'utf8');
  await writeFile(join(rootLibrary, '.dsh-study', 'study-workspace.json'), '{}', 'utf8');
  assert.equal(await libraryHeldBy(rootLibrary), rootLibrary);

  // 3. Bare board folder (only tui-board.json, no study-workspace.json) falls back to folder
  const bareBoard = join(work, 'bare-board');
  await mkdir(bareBoard, { recursive: true });
  await writeFile(join(bareBoard, 'tui-board.json'), '{"version":1,"cards":[]}', 'utf8');
  assert.equal(await libraryHeldBy(bareBoard), bareBoard);

  // 4. Empty .dsh-study directory without study-workspace.json is not a DSH library
  await mkdir(join(bareBoard, '.dsh-study'), { recursive: true });
  assert.equal(await libraryHeldBy(bareBoard), bareBoard);

  // 5. Non-existent folder falls back cleanly without throwing or creating anything
  const missing = join(work, 'does-not-exist');
  assert.equal(await libraryHeldBy(missing), missing);
  assert.equal(await exists(missing), false);
});
