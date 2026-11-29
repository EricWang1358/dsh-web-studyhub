import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { StudyService } from '../lib/service.js';
import { readCompanionState, writeCompanionState, writeManagedCompanionFile } from '../lib/companion/companions.js';
import { pushHistory } from '../lib/course-book-history.js';
import { REBUILD_FILE } from '../lib/course-book-moves.js';

/* What a full restore must keep safe beside the library: its own backups stay restorable, and nothing it takes away is lost (#1890). */

async function libraries(t, names = ['source', 'target']) {
  const temp = await mkdtemp(join(tmpdir(), 'study-restore-safety-'));
  const services = names.map(name => new StudyService(join(temp, name)));
  t.after(async () => { for (const service of services) await service.dispose(); await rm(temp, { recursive: true, force: true }); });
  return { temp, services };
}

test('a folder of companions attached to two courses exports a backup that can be restored', async t => {
  const { temp, services: [source, destination] } = await libraries(t);
  const pack = join(temp, 'pack');
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, 'lesson.html'), '<!doctype html><html><head><title>Lesson</title></head><body>One lesson</body></html>', 'utf8');
  for (const course of ['Course A', 'Course B'])
    await source.call('companion.attach', { path: pack, course, workspace: temp, allowRememberTrusted: true });
  const records = (await source.store.read()).courses.flatMap(course => course.companions || []);
  assert.equal(records.length, 2);
  assert.equal(records[0].id, records[1].id, 'one file attached twice shares its id and its progress file');
  const saved = await writeCompanionState(source.store.root, records[0].id, { memory: { answer: 1 } });

  const backup = JSON.parse(JSON.stringify(await source.call('export')));
  const restored = await destination.call('restore', { state: backup });
  assert.deepEqual(await readCompanionState(destination.store.root, records[0].id), saved);

  // The copy saved before a restore is a backup too: it must restore.
  const again = await destination.call('restore', { state: backup });
  assert.ok(restored.backupPath);
  await destination.call('restore', { state: JSON.parse(await readFile(again.backupPath, 'utf8')) });
  assert.deepEqual(await readCompanionState(destination.store.root, records[0].id), saved);
});

test('a backup the earlier release made (one progress entry for each course of a shared companion) restores; two different states for one id do not', async t => {
  const { temp, services: [source, destination] } = await libraries(t);
  const pack = join(temp, 'pack');
  await mkdir(pack, { recursive: true });
  await writeFile(join(pack, 'lesson.html'), '<!doctype html><html><head><title>Lesson</title></head><body>One lesson</body></html>', 'utf8');
  for (const course of ['Course A', 'Course B'])
    await source.call('companion.attach', { path: pack, course, workspace: temp, allowRememberTrusted: true });
  const state = await source.store.read();
  const [first, second] = state.courses.filter(course => course.companions?.length);
  const saved = await writeCompanionState(source.store.root, first.companions[0].id, { memory: { answer: 2 } });
  const backup = JSON.parse(JSON.stringify(await source.call('export')));
  const [entry] = backup.portableCompanions.states;
  const old = JSON.parse(JSON.stringify(backup));
  old.portableCompanions.states = [entry, { ...entry, courseId: entry.courseId === first.id ? second.id : first.id }];
  await destination.call('restore', { state: old });
  assert.deepEqual(await readCompanionState(destination.store.root, first.companions[0].id), saved);

  const conflicting = JSON.parse(JSON.stringify(old));
  conflicting.portableCompanions.states[1].state = { ...entry.state, memory: { answer: 3 } };
  await assert.rejects(destination.call('restore', { state: conflicting }), /unreadable companion progress file/);
});

test('every sidecar file a restore takes away is kept in the backups folder, readable or not, and the result says so', async t => {
  const { services: [destination] } = await libraries(t, ['target']);
  const root = destination.store.root;
  await destination.store.update(state => {
    state.courses.push({ id: 'languages', name: 'Language', companions: [{ id: 'broken', mode: 'linked' }, { id: 'external', mode: 'linked' }] });
  });
  // An old backup: made before book history and companion progress travelled.
  const { portableCompanions: _progress, portableBookHistory: _history, ...oldBackup } = await destination.call('export');
  await writeCompanionState(root, 'external', { memory: { answer: 4 } });
  await writeCompanionState(root, 'orphan', { memory: { answer: 5 } });
  await writeFile(join(root, 'companions', 'state', 'broken.json'), '{ half a file', 'utf8');
  await pushHistory(root, 'Language', [{ file: 'lesson.md', version: 1, text: 'Earlier text' }, { file: REBUILD_FILE, text: '{"book":"before rebuild"}' }]);
  await writeFile(join(root, 'book-history', `${'a'.repeat(32)}.json`), 'not json', 'utf8');

  const originals = new Map();
  for (const folder of [['book-history'], ['companions', 'state']])
    for (const name of await readdir(join(root, ...folder)))
      originals.set([...folder, name].join('/'), await readFile(join(root, ...folder, name), 'utf8'));
  assert.equal(originals.size, 6);

  const result = await destination.call('restore', { state: oldBackup });
  assert.deepEqual(await readdir(join(root, 'book-history')), []);
  assert.deepEqual(await readdir(join(root, 'companions', 'state')), []);
  assert.equal(result.removedFiles.count, 6);
  assert.ok(result.removedFiles.path.startsWith(join(root, 'backups')));
  for (const [relative, text] of originals)
    assert.equal(await readFile(join(result.removedFiles.path, ...relative.split('/')), 'utf8'), text, relative);

  // Nothing left to take away: nothing is reported and no folder is made.
  const quiet = await destination.call('restore', { state: oldBackup });
  assert.equal(quiet.removedFiles, undefined);
});

test('the copy saved before a restore brings back a managed companion page the restore overwrote', async t => {
  const { services: [destination] } = await libraries(t, ['target']);
  const root = destination.store.root;
  const page = text => `<!doctype html><html><head><title>Page</title></head><body>${text}</body></html>`;
  const record = text => ({ id: 'page', mode: 'managed', bytes: Buffer.byteLength(page(text)), sha256: createHash('sha256').update(page(text)).digest('hex') });
  await destination.store.update(state => { state.courses.push({ id: 'languages', name: 'Language', companions: [record('older')] }); });
  await writeManagedCompanionFile(root, 'page', page('older'));
  const older = await destination.call('export');
  await destination.store.update(state => { state.courses.find(course => course.id === 'languages').companions = [record('newer')]; });
  await writeManagedCompanionFile(root, 'page', page('newer'));

  const result = await destination.call('restore', { state: older });
  const file = join(root, 'companions', 'files', 'page.html');
  assert.equal(await readFile(file, 'utf8'), page('older'));
  await destination.call('restore', { state: JSON.parse(await readFile(result.backupPath, 'utf8')) });
  assert.equal(await readFile(file, 'utf8'), page('newer'));
});
