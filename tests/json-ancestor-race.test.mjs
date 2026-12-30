import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCompanionState } from '../lib/companion/state-store.js';
import { createJobArchive } from '../lib/job-archive.js';
import { assertParentDir } from '../lib/retrieval-index.js';

// A second writer creates the entry after the actual stat misses, before the
// caller can check for a dangling link. Neither call relies on timer order.
async function duringMissingStat(t, create, check) {
  const home = await fs.mkdtemp(join(tmpdir(), 'study-ancestor-'));
  t.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 5 }));
  const root = join(home, 'library');
  const original = fs.stat;
  let created = false;
  fs.stat = async (path, ...args) => {
    try { return await original(path, ...args); }
    catch (error) {
      if (path === root && error.code === 'ENOENT' && !created) {
        await create(root);
        created = true;
      }
      throw error;
    }
  };
  syncBuiltinESMExports();
  try {
    await check(root);
    assert.ok(created, 'exercised the missing ancestor');
  } finally {
    fs.stat = original;
    syncBuiltinESMExports();
  }
}

test('an index can start while another library creates the shared retrieval folder', async t => {
  await duringMissingStat(t, fs.mkdir, root => assertParentDir(join(root, 'manifests', 'index.json')));
});

test('archive trim accepts a concurrently created directory without writing an empty archive', async t => {
  await duringMissingStat(t, fs.mkdir, async root => {
    assert.deepEqual(await createJobArchive(root).trim(), { evicted: [] });
    assert.deepEqual(await fs.readdir(root), []);
  });
});

test('companion state still reads as empty if the root directory just appeared', async t => {
  await duringMissingStat(t, fs.mkdir, async root => {
    assert.deepEqual(await readCompanionState(root, 'lesson'), { memory: {}, checkResults: {}, doubts: [] });
  });
});

test('a file created in the same window is rejected and left intact', async t => {
  await duringMissingStat(t, root => fs.writeFile(root, 'keep'), async root => {
    await assert.rejects(assertParentDir(join(root, 'index.json')), { code: 'ENOTDIR' });
    assert.equal(await fs.readFile(root, 'utf8'), 'keep');
  });
});

test('a link appearing after a missing stat is never accepted as a directory', async t => {
  await duringMissingStat(t, async root => {
    const target = root + '-target';
    await fs.mkdir(target);
    await fs.symlink(target, root, process.platform === 'win32' ? 'junction' : 'dir');
  }, async root => {
    await assert.rejects(assertParentDir(join(root, 'index.json')), { code: 'ENOTDIR' });
    assert.ok((await fs.lstat(root)).isSymbolicLink());
  });
});
