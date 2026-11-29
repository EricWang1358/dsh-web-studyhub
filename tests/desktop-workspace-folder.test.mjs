import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { createDesktopHost } from '../packages/studyhub-desktop/application/desktop-host.js';
import { createInProcessJobExecutor } from '../packages/studyhub-desktop/adapters/runtime/job-executor.mjs';
import { createConfigStore } from '../packages/studyhub-desktop/adapters/storage/config-store.mjs';
import { StudyService } from '../lib/service.js';

/* A learner who used StudyHub inside DSH picks that workspace folder on the desktop. The library is its `.dsh-study`, but the folder the
   learner works in stays the one they picked: the terminal opens there, so every relative path StudyHub hands out must be read from there. */

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]).toString('base64')}`;
const READY_AGY = { id: 'agy', name: 'agy', supported: true, status: 'ready', executablePath: 'C:\\tools\\agy.exe', version: '1.0.0', reason: '' };
const exists = path => access(path).then(() => true, () => false);
const same = async (a, b) => assert.equal(await realpath(a), await realpath(b));

async function openDesktop(t) {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-desktop-workspace-'));
  const priorHome = process.env.DSH_HOME;
  let host = null;
  t.after(async () => {
    await host?.dispose();
    if (priorHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = priorHome;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const workspace = join(root, 'my-workspace'), library = join(workspace, '.dsh-study');
  // The library DSH keeps in that workspace, written by the same service the plugin uses.
  const plugin = new StudyService(library);
  await plugin.call('materials.document.import', { dataBase64: Buffer.from('<!-- page: 1 -->\nfirst page', 'utf8').toString('base64'), filename: 'notes.md', courses: ['C1'] });
  await plugin.dispose?.();
  await mkdir(join(workspace, 'recordings'), { recursive: true });
  await writeFile(join(workspace, 'recordings', 'week-1.mp3'), 'not really audio');

  const env = { DSH_HOME: join(root, 'dsh-home') };
  const configStore = createConfigStore({ env, home: root, documentsDir: join(root, 'Documents') });
  await configStore.saveLibraryRoot(workspace);
  const terminals = [];
  host = await createDesktopHost({
    configStore,
    providerDiscovery: { scan: async () => [READY_AGY], getCached: () => [], findReadyAgyPath: () => '', findReadyCodexPath: () => '' },
    openaiComplete: () => async () => '',
    agyComplete: () => async () => '',
    jobExecutor: createInProcessJobExecutor(),
    openExternal: async () => {},
    openCliTerminal: async request => { terminals.push(request); },
    ensureDir: path => mkdir(path, { recursive: true }),
  });
  const call = async (action, args = {}) => {
    const answer = await host.call(action, args);
    assert.equal(answer.ok, true, `${action} failed: ${JSON.stringify(answer.error)}`);
    return answer.value;
  };
  const terminalFolder = async () => { await call('desktop.cli.open', { provider: 'agy' }); return terminals.at(-1).cwd; };
  return { root, workspace, library, call, terminalFolder };
}

test('a page picture handed to agy is found from the folder the terminal opens in', async t => {
  const desktop = await openDesktop(t);
  const staged = await desktop.call('focus.images.stage', { files: [{ name: 'page.png', dataUrl: PNG }] });
  const [{ relativePath }] = staged.files;
  assert.equal(isAbsolute(relativePath), false, 'the prompt carries a relative path');
  const terminal = await desktop.terminalFolder();
  assert.ok(await exists(resolve(terminal, relativePath)), `agy, started in ${terminal}, finds ${relativePath}`);
  await same(terminal, desktop.workspace);
});

test('「从工作区里找」 lists the recordings of the folder the learner picked', async t => {
  const desktop = await openDesktop(t);
  const found = await desktop.call('audio.files', { query: '' });
  assert.deepEqual(found.files.map(file => file.rel.replaceAll('\\', '/')), ['recordings/week-1.mp3']);
});

test('the library stays the one inside the picked workspace; nothing is started beside or under it', async t => {
  const desktop = await openDesktop(t);
  const binding = await desktop.call('binding.get');
  await same(binding.root, desktop.library);
  await desktop.call('materials.document.import', { dataBase64: Buffer.from('<!-- page: 1 -->\nsecond file', 'utf8').toString('base64'), filename: 'more.md', courses: ['C1'] });
  const snapshot = await desktop.call('snapshot');
  assert.equal(snapshot.sources.length, 2, 'the DSH material and the new one are in one library');
  assert.equal(await exists(join(desktop.workspace, 'study-workspace.json')), false);
  assert.equal(await exists(join(desktop.library, '.dsh-study')), false);
  // A published notebook is named after the learner's folder, as in DSH, not after the hidden library folder inside it.
  await desktop.call('notebook.publish');
  const listed = await desktop.call('notebook.list');
  assert.deepEqual(listed.notebooks.map(item => item.title), ['my-workspace']);
});

test('after the folder is changed, relative paths and the terminal follow the new one', async t => {
  const desktop = await openDesktop(t);
  const other = join(desktop.root, 'plain-folder');
  await desktop.call('binding.set', { root: other });
  const staged = await desktop.call('focus.images.stage', { files: [{ name: 'page.png', dataUrl: PNG }] });
  const terminal = await desktop.terminalFolder();
  await same(terminal, other);
  assert.ok(await exists(resolve(terminal, staged.files[0].relativePath)));
  await same((await desktop.call('binding.get')).root, other);
});
