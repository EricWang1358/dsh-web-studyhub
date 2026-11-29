import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { StudyService } from '../lib/service.js';
import { inputFingerprint } from '../lib/exam-point-list.js';
import { pointList } from './helpers/exam-prep-fixtures.mjs';
import { privateRoot } from './helpers/model-family-baseline.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const ui = await loadUi(`
  export { buildRequest, formFromList, listRow } from './ui/exam-prep/model.js';
  export { rebuildForm } from './ui/exam-prep/form.js';`);

async function pdf(pages) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) doc.addPage().drawText(text, { font });
  return Buffer.from(await doc.save()).toString('base64');
}

test('#1455 item 8: current material versions mark the list stale and regenerate with all saved choices', async t => {
  let service;
  const root = await privateRoot(t, 'exam-prep-material-versions-', () => service?.dispose());
  service = new StudyService(root);
  const call = service.call.bind(service);
  const course = '网络';
  const pdfImport = async (filename, pages, options = {}) => call('materials.document.import',
    { filename, dataBase64: await pdf(pages), courses: [course], ...options });
  const textImport = (filename, text, options = {}) => call('materials.document.import',
    { filename, dataBase64: Buffer.from(text).toString('base64'), ...options });
  const lecture = await pdfImport('lecture.pdf', ['Old lecture page one.', 'Old lecture page two.']);
  const syllabus = await pdfImport('syllabus.pdf', ['Old syllabus page one.', 'Old syllabus page two.']);
  const paper = await textImport('paper.txt', 'Old sample paper.', { courses: ['数据库'] });
  const input = async (role, sourceIds, documentId) => {
    const records = await Promise.all(sourceIds.map(id => call('source.get', { id })));
    return { role, sourceIds, ...(documentId ? { documentId } : {}), fingerprint: inputFingerprint(records.map(record => record.text)) };
  };
  const oldInputs = [
    await input('lecture', lecture.sourceIds, lecture.documentId),
    await input('past-paper', paper.sourceIds, paper.documentId),
    await input('syllabus', [syllabus.sourceIds[1]]),
  ];
  const original = pointList({ id: 'current-list' });
  original.blueprint.inputs = oldInputs;
  const legacy = { ...pointList({ id: 'legacy-list' }), archived: true };
  await service.store.update(state => { state.sources.push(original, legacy); });
  await call('source.archive', { sourceIds: paper.sourceIds, archived: true });
  const before = await call('snapshot');
  assert.equal(before.examPointLists.find(list => list.id === original.id).stale, false);
  const saved = await call('generation.blueprint.build', { title: original.title, inputs: oldInputs, estimate: true });
  assert.equal(saved.status, 'estimate', 'an intentionally selected archive is still current evidence');
  await call('source.archive', { sourceIds: paper.sourceIds, archived: false });
  const newLecture = await pdfImport('lecture.pdf', ['New lecture page one.', 'New lecture page two.', 'New lecture page three.'], { documentId: lecture.documentId });
  const newSyllabus = await pdfImport('syllabus.pdf', ['New syllabus page one.', 'New syllabus page two.'], { documentId: syllabus.documentId });
  const newPaper = await textImport('paper.txt', 'New sample paper.', { documentId: paper.documentId });
  const after = await call('snapshot');
  const row = ui.listRow(after.examPointLists.find(list => list.id === original.id));
  assert.equal(row.stale, true);
  assert.equal(after.examPointLists.find(list => list.id === legacy.id).stale, false, 'legacy lists have no comparison fingerprint');
  assert.ok(after.sources.find(source => source.id === lecture.sourceIds[0]).historical);
  assert.match((await call('source.get', { id: lecture.sourceIds[0] })).text, /Old lecture page one/);
  const old = await call('source.get', { id: original.id });
  assert.deepEqual(old.blueprint, original.blueprint, 'refreshing materials preserves blueprint evidence and preferences');

  const form = ui.rebuildForm(ui.formFromList(row, old.blueprint), after);
  assert.equal(form.supersedes, original.id);
  assert.equal(form.reading.note, original.blueprint.recommendedReading.note);
  assert.deepEqual(form.picks, { lecture: newLecture.sourceIds, 'past-paper': newPaper.sourceIds, syllabus: [newSyllabus.sourceIds[1]] });
  const request = ui.buildRequest(form, after.sources);
  assert.equal(request.inputs.find(input => input.role === 'past-paper').documentId, paper.documentId, 'the cross-course paper remains picked');
  assert.equal(request.inputs.find(input => input.role === 'syllabus').documentId, undefined, 'a chosen page stays a subset');

  const estimate = inputs => call('generation.blueprint.build', { ...request, inputs, estimate: true });
  const active = await estimate(request.inputs);
  const byOldIds = request.inputs.map(input => oldInputs.find(oldInput => oldInput.documentId && oldInput.role === input.role) || input);
  assert.equal((await estimate(byOldIds)).scopeHash, active.scopeHash, 'legacy callers with document IDs see the same current materials');
  const subset = [{ role: 'lecture', documentId: lecture.documentId, sourceIds: [newLecture.sourceIds[1]] }];
  assert.equal((await estimate(subset)).scopeHash, (await estimate([{ role: 'lecture', sourceIds: subset[0].sourceIds }])).scopeHash,
    'an active explicit subset is honored even with a document ID');
  assert.notEqual((await estimate(subset)).scopeHash, (await estimate([{ role: 'lecture', documentId: lecture.documentId }])).scopeHash);
  for (const input of [
    { role: 'lecture', sourceIds: lecture.sourceIds },
    { role: 'lecture', sourceIds: lecture.sourceIds, documentId: syllabus.documentId },
  ]) await assert.rejects(estimate([input]), { code: 'blueprint-input-missing' });
  const legacyDocument = 'legacy-standalone-material';
  const legacyPage = { id: 'legacy-page', document: { id: legacyDocument, page: 1, format: 'pptx' }, title: 'Older slide deck', text: 'Legacy text with no document registration.' };
  await service.store.update(state => { state.sources.push(legacyPage); });
  assert.equal((await estimate([{ role: 'lecture', documentId: legacyDocument }])).scopeHash,
    (await estimate([{ role: 'lecture', sourceIds: [legacyPage.id] }])).scopeHash, 'document ID alone still resolves a legacy unregistered material');
  assert.deepEqual((await call('snapshot')).jobs, before.jobs, 'an estimate or refusal starts no job');
});
