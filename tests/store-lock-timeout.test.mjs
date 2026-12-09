import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, rmdir, stat, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Store } from '../lib/store.js';
import { STORE_LOCK, withStoreLock } from '../lib/store-lock.js';
import lockfile from 'proper-lockfile';

const exec = promisify(execFile);

test('a zero-retry writer reports the held lock instead of waiting silently, then writes after release', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-lock-timeout-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  const baseline = new Store(root);
  await baseline.update(state => {
    state.notes.push({ id: 'baseline-note', title: 'Baseline', body: 'Before lock contention.' });
  });

  const release = await lockfile.lock(root, { realpath: true, retries: 0 });
  try {
    await assert.rejects(
      () => withStoreLock(root, async () => 'must not run', { retry: { retries: 0 } }),
      { code: 'ELOCKED' },
    );
  } finally {
    await release();
  }

  const after = new Store(root);
  await after.update(state => {
    state.notes.push({ id: 'after-lock', title: 'After lock', body: 'Writable again.' });
  });
  const state = await after.read();
  assert.deepEqual(state.notes.map(note => note.id), ['baseline-note', 'after-lock']);
});

async function libraryWithCanonicalLock(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'study-lock-lifecycle-')));
  const path = `${root}.lock`;
  t.after(async () => {
    await rmdir(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  return { root, path };
}

test('a lazy directory lock creates a missing directory and releases the lock after work', async t => {
  const { root } = await libraryWithCanonicalLock(t);
  for (const [name, preferNativeRealpath] of [['telemetry', false], ['native-telemetry', true]]) {
    const directory = join(root, name);
    await assert.rejects(stat(directory), { code: 'ENOENT' });
    const result = await withStoreLock(directory, async () => (await stat(directory)).isDirectory(), {
      retry: 0, createDirectoryOnMissing: true, preferNativeRealpath,
    });
    assert.equal(result, true);
    await assert.rejects(stat(`${directory}.lock`), { code: 'ENOENT' });
  }
});

test('the Windows trace lock shares the original lease when locking a canonical path or its aliases', {
  skip: process.platform !== 'win32',
}, async t => {
  const { root } = await libraryWithCanonicalLock(t);
  const directory = join(root, 'Trace Data', 'Telemetry');
  const alias = join(root, 'Trace Alias');
  const directAlias = join(root, 'Direct Alias');
  await mkdir(directory, { recursive: true });
  await symlink(join(root, 'Trace Data'), alias, 'junction');
  await symlink(directory, directAlias, 'junction');
  const paths = [directory, join(alias, 'telemetry'), directAlias];
  const options = { retry: 0, createDirectoryOnMissing: true, preferNativeRealpath: true };

  const release = await lockfile.lock(directAlias, { realpath: true, retries: 0 });
  try {
    for (const path of paths) {
      await assert.rejects(withStoreLock(path, () => assert.fail('legacy writer held the lease'), options), { code: 'ELOCKED' });
    }
  } finally {
    await release();
  }
  for (const path of paths) {
    await withStoreLock(path, async () => {
      assert.equal(await lockfile.check(directory, { realpath: true }), true);
    }, options);
  }
  assert.equal(await lockfile.check(directory, { realpath: true }), false);
});

test('the process exit hook removes a held lock even when the writer never reaches its finally block', async t => {
  const { root, path } = await libraryWithCanonicalLock(t);
  const storeLock = new URL('../lib/store-lock.js', import.meta.url).href;
  const marker = join(root, 'lock-was-held');
  const script = `
    import { stat, writeFile } from 'node:fs/promises';
    import { withStoreLock } from ${JSON.stringify(storeLock)};
    const [root, path, marker] = process.argv.slice(1);
    process.exitCode = 1;
    await withStoreLock(root, async () => {
      if (!(await stat(path)).isDirectory()) throw new Error('Store did not acquire the file lock');
      await writeFile(marker, 'held');
      process.exit(0);
    }, { retry: 0 });
  `;
  await exec(process.execPath, ['--input-type=module', '-e', script, root, path, marker], { timeout: 20_000, windowsHide: true });
  assert.equal(await readFile(marker, 'utf8'), 'held');
  await assert.rejects(stat(path), { code: 'ENOENT' });

  const next = new Store(root, { lockRetry: 0 });
  await next.update(state => { state.notes.push({ id: 'reopened' }); });
  assert.deepEqual((await next.read()).notes, [{ id: 'reopened' }]);
});

test('a pre-existing stale lock directory can be replaced by the normal Store writer', async t => {
  const { root, path } = await libraryWithCanonicalLock(t);
  await mkdir(path);
  const old = new Date(Date.now() - STORE_LOCK.stale - 60_000);
  await utimes(path, old, old);

  const store = new Store(root, { lockRetry: { retries: 0 } });
  await store.update(state => { state.notes.push({ id: 'after-stale' }); });
  assert.deepEqual((await store.read()).notes, [{ id: 'after-stale' }]);
  await assert.rejects(stat(path), { code: 'ENOENT' });
});
