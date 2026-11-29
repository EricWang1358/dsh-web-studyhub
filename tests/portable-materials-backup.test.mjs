import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Store } from '../lib/store.js';
import { StudyService } from '../lib/service.js';
import { createMaterialsOperations } from '../lib/contexts/materials/operations.js';
import { readCompanionState, writeCompanionState } from '../lib/companion/companions.js';
import { pushHistory, readHistory, readRebuild } from '../lib/course-book-history.js';
import { REBUILD_FILE } from '../lib/course-book-moves.js';
import { revisionSnapshot } from '../lib/snapshot-time.js';

test('the full backup restores original documents, versions and card backlinks into a fresh library', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-portable-original-'));
  const target = await mkdtemp(join(tmpdir(), 'study-portable-restored-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(target, { recursive: true, force: true }); });
  const store = new Store(root);
  store.registerCollection('documents');
  const { handlers: materials } = createMaterialsOperations({ root, ...store.scoped(['sources', 'documents']) });
  const bytes = Buffer.from('# Original\n\nArchitecture principles guide design and evolution.\n');
  const imported = await materials['materials.document.import']({ filename: 'original.md', dataBase64: bytes.toString('base64') });
  const selected = await materials['materials.selection.resolve']({ documentId: imported.documentId, revision: imported.revision, quote: 'Architecture principles guide design and evolution.' });
  await store.update(state => { state.decks.push({ id: 'd', title: 'Existing', cards: [{ id: 'c', selections: [selected.selection], explanation: 'Preserved', review: { repetitions: 5 }, future: 9 }] }); });
  const backup = await new StudyService(root).call('export');
  assert.equal(backup.portableMaterials.attachments.length, 1);
  await new StudyService(target).call('restore', { state: JSON.parse(JSON.stringify(backup)) });
  const restored = new Store(target);
  restored.registerCollection('documents');
  const { handlers: api } = createMaterialsOperations({ root: target, ...restored.scoped(['sources', 'documents']), bankCards: async () => (await restored.read()).decks.flatMap(deck => deck.cards.map(card => ({ ...card, deckId: deck.id }))) });
  const document = await api['materials.document.get']({ documentId: imported.documentId });
  assert.equal(document.originalAvailable, true);
  assert.deepEqual(await readFile(document.preview.path), bytes);
  assert.equal(document.revision, imported.revision);
  assert.deepEqual((await restored.read()).decks[0].cards[0].review, { repetitions: 5 });
  assert.equal((await restored.read()).portableMaterials, undefined, 'encoded backup bytes are not persisted as domain state');
  const links = await api['materials.links.list']({ documentId: imported.documentId });
  assert.equal(links.length ?? links.links?.length, 1);
});

test('an incomplete portable backup cannot replace the destination library', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-portable-invalid-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new StudyService(root);
  await service.call('source.add', { title: 'Existing', text: 'Retain this content.' });
  const before = await service.call('export');
  const malformed = { ...before, documents: [{ id: 'd', versions: [{ attachment: { path: 'attachments/materials/missing.md' } }] }],
    portableMaterials: { format: 'study-materials-backup/v1', attachments: [] } };
  await assert.rejects(service.call('restore', { state: malformed }), /missing a material original/);
  assert.deepEqual(await service.call('export'), before);
});

test('full restore replaces the book sidecars and both companion progress kinds, including from older backups', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'study-restore-sidecars-'));
  const source = new StudyService(join(temp, 'source')), destination = new StudyService(join(temp, 'target'));
  t.after(async () => { await source.dispose(); await destination.dispose(); await rm(temp, { recursive: true, force: true }); });
  const course = 'Language', root = destination.store.root;
  await source.store.update(state => {
    state.courses.push({ id: 'languages', name: course, companions: [{ id: 'attached', mode: 'managed' }, { id: 'external', mode: 'linked' }] });
  });
  const attached = await writeCompanionState(source.store.root, 'attached', { memory: { answer: 2 }, checkResults: { reading: true }, doubts: ['first question'] });
  const external = await writeCompanionState(source.store.root, 'external', { memory: { answer: 3 }, checkResults: { writing: false }, doubts: ['second question'] });
  await pushHistory(source.store.root, course, [{ file: 'lesson.md', version: 1, text: 'History from backup' }]);

  const backup = await source.call('export');
  assert.deepEqual(backup.portableCompanions.files, []);
  assert.deepEqual(backup.portableCompanions.states.map(item => [item.id, item.state]), [['attached', attached], ['external', external]]);
  const { portableCompanions, portableBookHistory: _history, ...oldBackup } = backup;
  await destination.call('restore', { state: oldBackup });
  const future = await writeCompanionState(root, 'external', { memory: { answer: 999 } });
  await writeCompanionState(root, 'removed', { memory: { answer: 999 } });
  await pushHistory(root, course, [{ file: 'lesson.md', version: 9, text: 'Future history' }, { file: REBUILD_FILE, text: '{"future":true}' }]);
  await pushHistory(root, 'Unrelated course', [{ file: 'other.md', version: 9, text: 'Future history in a different course' }]);
  await writeFile(join(root, 'book-history', 'keep.txt'), 'Keep this file');
  await writeFile(join(root, 'reading.json'), '{"keep":true}');

  const beforeInvalid = await destination.call('export');
  const malformed = { ...backup, portableCompanions: { ...portableCompanions, states: [{ courseId: 'languages', id: '../outside', state: {} }] } };
  await assert.rejects(destination.call('restore', { state: malformed }), /unreadable companion progress file/);
  assert.deepEqual(await destination.call('export'), beforeInvalid);
  assert.deepEqual(await readRebuild(root, course), { future: true });

  const result = await destination.call('restore', { state: JSON.parse(JSON.stringify(backup)) });
  assert.deepEqual(await readHistory(root, course), await readHistory(source.store.root, course));
  assert.deepEqual(await readHistory(root, 'Unrelated course'), []);
  assert.equal(await readRebuild(root, course), null);
  assert.deepEqual(await readCompanionState(root, 'attached'), attached);
  assert.deepEqual(await readCompanionState(root, 'external'), external);
  assert.deepEqual(await readCompanionState(root, 'removed'), { memory: {}, checkResults: {}, doubts: [] });
  const recovery = JSON.parse(await readFile(result.backupPath, 'utf8'));
  assert.deepEqual(recovery.portableCompanions.states[0].state, future);
  assert.equal(recovery.portableBookHistory.files.length, 2);

  const key = 'cached-before-legacy-restore';
  revisionSnapshot(root, key, () => 'stale');
  await destination.call('restore', { state: oldBackup });
  assert.equal(revisionSnapshot(root, key, () => 'refreshed'), 'refreshed');
  assert.deepEqual(await readHistory(root, course), []);
  assert.deepEqual(await readCompanionState(root, 'attached'), { memory: {}, checkResults: {}, doubts: [] });
  assert.equal(await readFile(join(root, 'book-history', 'keep.txt'), 'utf8'), 'Keep this file');
  assert.equal(await readFile(join(root, 'reading.json'), 'utf8'), '{"keep":true}');
});
