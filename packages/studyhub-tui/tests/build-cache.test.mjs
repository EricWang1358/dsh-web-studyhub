import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

test('changing shared mastery terms invalidates both the local bundle and the Actions cache digest', async t => {
  const fixture = await mkdtemp(join(tmpdir(), 'studyhub-tui-build-cache-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));

  const tui = join(fixture, 'packages', 'studyhub-tui');
  const builder = join(tui, 'scripts', 'build.mjs');
  const terms = join(fixture, 'ui', 'mastery-terms.js');
  await mkdir(dirname(builder), { recursive: true });
  await copyFile(new URL('../scripts/build.mjs', import.meta.url), builder);
  await mkdir(join(tui, 'node_modules'));
  const esbuildDir = fileURLToPath(new URL('../', import.meta.resolve('esbuild')));
  await symlink(esbuildDir, join(tui, 'node_modules', 'esbuild'), 'junction');

  const files = [
    [join(fixture, 'package.json'), '{"type":"module"}'],
    [join(tui, 'package.json'), '{}'],
    [join(tui, 'package-lock.json'), '{}'],
    [join(tui, 'tsconfig.json'), '{}'],
    [join(tui, 'src', 'App.tsx'), "export { LEVEL_WORDS } from '../../../ui/mastery-terms.js';"],
    [join(tui, 'src', 'cli.tsx'), 'export {};'],
    [join(tui, 'src', 'shell', 'ShellBootFrame.tsx'), 'export {};'],
    [join(tui, 'src', 'host', 'index.ts'), 'export {};'],
    [terms, 'export const LEVEL_WORDS = { mastered: "old label" };'],
  ];
  for (const [path, content] of files) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }

  const { ensureBuilt } = await import(pathToFileURL(builder).href);
  const cacheDigest = async () => {
    const { stdout } = await execFileAsync(process.execPath, [builder, '--print-source-hash']);
    return stdout.trim();
  };
  const appUrl = pathToFileURL(join(tui, 'dist', 'App.mjs')).href;
  const first = await ensureBuilt({ silent: true });
  assert.equal(await cacheDigest(), first.digest);
  assert.equal((await ensureBuilt({ silent: true })).cached, true);
  assert.equal((await import(appUrl)).LEVEL_WORDS.mastered, 'old label');

  await writeFile(terms, 'export const LEVEL_WORDS = { mastered: "new label" };');
  const updated = await ensureBuilt({ silent: true });
  assert.equal(updated.cached, false);
  assert.notEqual(updated.digest, first.digest);
  assert.equal(await cacheDigest(), updated.digest);
  assert.equal((await import(`${appUrl}?updated`)).LEVEL_WORDS.mastered, 'new label');
});
