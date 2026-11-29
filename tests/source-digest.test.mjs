import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { sourceTreeDigests, UI_MODULE_EXTRA_FILES } from '../scripts/build.mjs';

/* One walk of ui/ and lib/ gives both cache keys (#1929): `source` names the preview and host bundles, `ui` the modules loadUi()
   compiles. An edit that can change what is bundled must change the key of every bundle it can reach. */

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'study-digest-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const files = ['ui/App.jsx', 'ui/panes/Pane.jsx', 'lib/service.js', 'lib/contexts/audio/index.js', 'lib/client.js', 'lib/client.chunk-A1.js',
    'lib/worker.mjs', 'package.json', 'scripts/build.mjs', ...UI_MODULE_EXTRA_FILES];
  for (const file of files) await write(base, file, `// ${file}\n`);
  return base;
}
async function write(base, file, text) {
  await mkdir(dirname(join(base, file)), { recursive: true });
  await writeFile(join(base, file), text);
}
/** The edit keeps the length, so only the changed time can tell. */
async function touch(base, file) {
  const later = new Date(Date.now() + 60_000);
  await utimes(join(base, file), later, later);
}

test('a UI, a backend or a test-helper edit changes every cache key it can reach, and no other', async t => {
  const base = await fixture(t);
  const keys = async () => { const { source, ui } = await sourceTreeDigests({ base }); return { source, ui }; };
  let before = await keys();
  assert.match(before.source, /^[0-9a-f]{32}$/);
  assert.notEqual(before.source, before.ui);
  assert.deepEqual(await keys(), before, 'nothing changed');

  const changes = async (edit, expected, what) => {
    await edit();
    const after = await keys();
    assert.deepEqual({ source: after.source !== before.source, ui: after.ui !== before.ui }, expected, what);
    before = after;
  };
  await changes(() => touch(base, 'ui/panes/Pane.jsx'), { source: true, ui: true }, 'a UI edit');
  await changes(() => touch(base, 'lib/contexts/audio/index.js'), { source: true, ui: true }, 'a backend edit');
  await changes(() => write(base, 'lib/added.js', 'export default 1;\n'), { source: true, ui: true }, 'a new backend file');
  await changes(() => rm(join(base, 'lib/added.js')), { source: true, ui: true }, 'a removed backend file');
  for (const helper of UI_MODULE_EXTRA_FILES) await changes(() => touch(base, helper), { source: false, ui: true }, `a test-helper edit: ${helper}`);
  await changes(async () => { await touch(base, 'lib/client.js'); await touch(base, 'lib/client.chunk-A1.js'); }, { source: false, ui: false }, 'the output of the build itself');
});

test('the same walk lists the backend files, for the source archive of the Windows test workers', async t => {
  const base = await fixture(t);
  const { libFiles } = await sourceTreeDigests({ base });
  assert.deepEqual([...libFiles].sort(), ['contexts/audio/index.js', 'service.js', 'worker.mjs']);
});
