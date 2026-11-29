/* Regression suite for #1455 sub-item 9:
   Syncing or updating a PDF to new bytes (document.id H1 -> H2 while document.materialId stays document-<H1>-pdf)
   must keep its stable sourceItemKey (`pdf:<H1>`), preserving folder membership, pins, custom chapter selection,
   course outline parts/anchors, and outline sample-paper selection without deadlocking `更改样卷`, while also
   normalizing legacy damaged stored keys (`pdf:document-<H1>-pdf:<H2>` + suffixes) on read/match without any
   store schema bump. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudyService } from '../lib/service.js';
import { LATEST_VERSION } from '../lib/store.js';
import * as sourceGroups from '../lib/source-groups.js';
import { buildSourceReadingIndex } from '../lib/reading-order/card-reading-order.js';
import {
  folderOfItem,
  groupMaterialsByFolder,
  readMaterialFolders,
} from '../lib/contexts/materials/material-folders.js';
import { pinnedKeys, splitPinned } from '../lib/material-pins.js';
import { customDefaults } from '../lib/custom-plan.js';
import { chosenChapters, courseSkeleton, scopeTitles } from '../lib/custom-skeleton.js';
import { scopeUnits } from '../lib/custom-sources.js';
import { materialChapters } from '../lib/contexts/generation/book/pick-pages.js';
import { COURSE_OUTLINE_VERSION, partPrint, partsNow, settledParts } from '../lib/course-outline-book.js';
import { bookLayout } from '../lib/course-outline-book-view.js';
import { buildOutlineIndex, layoutOf } from '../lib/course-outline-index.js';
import { anchorSources, documentIndex, leafSegments } from '../lib/course-book-inputs.js';
import { partPlan, pendingChapters } from '../lib/contexts/generation/book/part-plan.js';
import { syncPartNodes } from '../lib/contexts/generation/book/part-outline.js';
import { choosePapers, paperKeys } from '../lib/contexts/generation/outline/papers.js';
import { planOutline, planPapersOnly } from '../lib/contexts/generation/outline/plan.js';
import { planBook } from '../lib/contexts/generation/book/plan.js';
import { loadUi } from './helpers/ui-module.mjs';

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const HC = 'c'.repeat(64);
const DAMAGED_PDF = `pdf:document-${H1}-pdf:${H2}`;
const CANONICAL_PDF = `pdf:${H1}`;

function pdfBytes(text) {
  const stream = `BT /F1 12 Tf 40 700 Td (${text.replace(/[()\\]/g, '\\$&')}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  const offsets = [];
  let body = '%PDF-1.7\n';
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(body));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body);
}

const syncedPdfPage = (page, { hash = H2, materialId = `document-${H1}-pdf`, course = 'OS', chapter = null, extra = {} } = {}) => ({
  id: `pdf-${hash}-text2-p${page}`,
  title: `Lecture.pdf · p.${page}`,
  text: `Page ${page} operating systems memory paging and virtual memory details.`,
  createdAt: '2026-10-02T08:00:00.000Z',
  courses: [course],
  document: {
    id: hash,
    materialId,
    materialRevision: `${hash}-pdf-text2`,
    filename: 'Lecture.pdf',
    page,
    totalPages: 2,
    extractionVersion: 2,
    format: 'pdf',
    ...(chapter ? { origin: 'converted', converter: 'mineru', chapter } : {}),
  },
  ...extra,
});

test('canonicalSourceItemKey normalizes damaged synced PDF/legacy/converted keys while preserving suffixes and unrelated keys', () => {
  const { canonicalSourceItemKey } = sourceGroups;
  assert.equal(typeof canonicalSourceItemKey, 'function', 'canonicalSourceItemKey must be exported from lib/source-groups.js');

  // Damaged synced PDF keys (with and without suffixes #i, #rest, @s, @c, ~n)
  assert.equal(canonicalSourceItemKey(DAMAGED_PDF), CANONICAL_PDF);
  assert.equal(canonicalSourceItemKey(`${DAMAGED_PDF}#0`), `${CANONICAL_PDF}#0`);
  assert.equal(canonicalSourceItemKey(`${DAMAGED_PDF}#3`), `${CANONICAL_PDF}#3`);
  assert.equal(canonicalSourceItemKey(`${DAMAGED_PDF}#rest`), `${CANONICAL_PDF}#rest`);
  assert.equal(canonicalSourceItemKey(`${DAMAGED_PDF}@s0-5`), `${CANONICAL_PDF}@s0-5`);
  assert.equal(canonicalSourceItemKey(`${DAMAGED_PDF}@c10-200`), `${CANONICAL_PDF}@c10-200`);
  assert.equal(canonicalSourceItemKey(`${DAMAGED_PDF}~1`), `${CANONICAL_PDF}~1`);
  assert.equal(canonicalSourceItemKey(`pdf:document-${H1}-pdf`), CANONICAL_PDF);
  assert.equal(canonicalSourceItemKey(`pdf:document-${H1}-pdf#2`), `${CANONICAL_PDF}#2`);

  // Legacy materialId keys
  assert.equal(canonicalSourceItemKey(`pdf:legacy-${H1}`), CANONICAL_PDF);
  assert.equal(canonicalSourceItemKey(`pdf:legacy-${H1}:${H2}#2`), `${CANONICAL_PDF}#2`);

  // Converted book keys keep pdf:document-<H_c>-(json|md|txt):<H_c>
  for (const ext of ['json', 'md', 'txt']) {
    const canonicalConv = `pdf:document-${HC}-${ext}:${HC}`;
    assert.equal(canonicalSourceItemKey(canonicalConv), canonicalConv);
    assert.equal(canonicalSourceItemKey(`pdf:document-${HC}-${ext}:${H2}`), canonicalConv);
    assert.equal(canonicalSourceItemKey(`pdf:document-${HC}-${ext}:${H2}#4`), `${canonicalConv}#4`);
    assert.equal(canonicalSourceItemKey(`pdf:document-${HC}-${ext}:${H2}@s1-3`), `${canonicalConv}@s1-3`);
  }

  // Idempotency and non-PDF / already-canonical / non-string preservation
  assert.equal(canonicalSourceItemKey(CANONICAL_PDF), CANONICAL_PDF);
  assert.equal(canonicalSourceItemKey(`${CANONICAL_PDF}#0`), `${CANONICAL_PDF}#0`);
  assert.equal(canonicalSourceItemKey(`doc:document-${H1}-md`), `doc:document-${H1}-md`);
  assert.equal(canonicalSourceItemKey('audio:batch-1'), 'audio:batch-1');
  assert.equal(canonicalSourceItemKey('source:s1'), 'source:s1');
  assert.equal(canonicalSourceItemKey('bk:n12345'), 'bk:n12345');
  assert.equal(canonicalSourceItemKey('pdf:document-l2'), 'pdf:document-l2');
  assert.equal(canonicalSourceItemKey(null), null);
  assert.equal(canonicalSourceItemKey(undefined), undefined);
  assert.equal(canonicalSourceItemKey(42), 42);
});

test('keyOf stays stable across PDF sync (H1 -> H2) while keeping converted books, legacy PDFs, and same-bytes distinct owners backward-compatible', () => {
  // 1. Standard PDF synced to new bytes H2 keeps pdf:<H1>
  const synced = syncedPdfPage(1, { hash: H2, materialId: `document-${H1}-pdf` });
  assert.equal(sourceGroups.sourceItemKey(synced), CANONICAL_PDF);
  assert.equal(buildSourceReadingIndex([synced]).byId.get(synced.id).documentKey, CANONICAL_PDF);

  // 2. Legacy materialId legacy-<H1> synced to H2 keeps pdf:<H1>
  const legacySynced = syncedPdfPage(1, { hash: H2, materialId: `legacy-${H1}` });
  assert.equal(sourceGroups.sourceItemKey(legacySynced), CANONICAL_PDF);

  // 3. Converted books document-<HC>-(json|md|txt) preserve existing pdf:document-<HC>-<ext>:<HC>
  for (const ext of ['json', 'md', 'txt']) {
    const convInitial = syncedPdfPage(1, { hash: HC, materialId: `document-${HC}-${ext}` });
    const convSynced = syncedPdfPage(1, { hash: H2, materialId: `document-${HC}-${ext}` });
    assert.equal(sourceGroups.sourceItemKey(convInitial), `pdf:document-${HC}-${ext}:${HC}`);
    assert.equal(sourceGroups.sourceItemKey(convSynced), `pdf:document-${HC}-${ext}:${HC}`);
  }

  // 4. Two distinct PDF documents sharing identical bytes (H2) stay strictly isolated
  const docA = syncedPdfPage(1, { hash: H2, materialId: `document-${H1}-pdf`, extra: { id: 'docA-p1' } });
  const docB = syncedPdfPage(1, { hash: H2, materialId: `document-${H2}-pdf`, extra: { id: 'docB-p1' } });
  const groups = sourceGroups.groupSourcesByDocument([docA, docB]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(g => g.key).sort(), [`pdf:${H1}`, `pdf:${H2}`].sort());
});

test('end-to-end PDF sync keeps folder assignment and pin intact without schema bump, and heals legacy damaged keys on read/write', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pdf-sync-stable-key-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const service = new StudyService(root, {});
  t.after(() => service.dispose());

  const externalPdf = join(root, 'lecture-notes.pdf');
  await writeFile(externalPdf, pdfBytes('Version one operating systems virtual memory paging lecture.'));

  const imported = await service.call('materials.document.import', {
    path: externalPdf,
    filename: 'lecture-notes.pdf',
    courses: ['OS'],
  });
  const snap1 = await service.call('snapshot');
  const item1 = sourceGroups.groupSourcesByDocument(snap1.sources, { documents: snap1.documents }).find(i => i.documentId === imported.documentId);
  assert.ok(item1, 'imported PDF appears in grouped sources');
  assert.match(item1.key, /^pdf:[a-f0-9]{64}$/);
  const stableKey = item1.key;

  // Put PDF into a folder and pin it
  await service.call('source.folder.set', { key: stableKey, folder: 'Slides' });
  await service.call('source.pin', { key: stableKey, pinned: true });

  // Sync/update the PDF to new bytes (changing document.id H1 -> H2 while keeping documentId = document-<H1>-pdf)
  await service.call('materials.document.import', {
    documentId: imported.documentId,
    filename: 'lecture-notes.pdf',
    dataBase64: pdfBytes('Version two operating systems virtual memory paging updated edition.').toString('base64'),
  });

  // Key stays stable; triggering folder/pin writes must NOT prune it!
  const snap2 = await service.call('snapshot');
  const item2 = sourceGroups.groupSourcesByDocument(snap2.sources, { documents: snap2.documents }).find(i => i.documentId === imported.documentId);
  assert.equal(item2.key, stableKey, 'PDF key must remain stable after sync to new bytes');

  await service.call('source.folder.create', { name: 'Labs' });
  const snap3 = await service.call('snapshot');
  assert.equal(snap3.materialFolders.items[stableKey], 'Slides', 'folder assignment survives PDF sync and pruneItems');
  assert.deepEqual(splitPinned(sourceGroups.groupSourcesByDocument(snap3.sources, { documents: snap3.documents }), pinnedKeys(snap3.settings)).pinned.map(i => i.key), [stableKey]);

  await service.call('source.add', { id: 'extra-note', title: 'Extra note', text: 'extra', courses: ['OS'] });
  await service.call('source.pin', { key: 'source:extra-note', pinned: true });
  const snap4 = await service.call('snapshot');
  assert.deepEqual(snap4.settings.materialPins, [stableKey, 'source:extra-note'], 'pin survives PDF sync and subsequent pin write');

  // Legacy damaged stored keys in settings.materialFolders and settings.materialPins heal on read and settle on write
  const syncedHash = snap4.sources.find(s => s.document?.materialId === imported.documentId && !s.historical)?.document?.id;
  assert.ok(syncedHash && `pdf:${syncedHash}` !== stableKey, 'new version has a distinct content hash H2');
  const damagedKey = `pdf:${imported.documentId}:${syncedHash}`;

  await service.store.update(s => {
    s.settings.materialFolders = { folders: ['Slides'], items: { [damagedKey]: 'Slides' } };
    s.settings.materialPins = [damagedKey, 'source:extra-note'];
  });
  const damagedSnap = await service.call('snapshot');
  const liveItems = sourceGroups.groupSourcesByDocument(damagedSnap.sources, { documents: damagedSnap.documents });
  assert.equal(readMaterialFolders(damagedSnap.settings).items[stableKey], 'Slides');
  assert.equal(folderOfItem(damagedSnap.settings.materialFolders, stableKey), 'Slides');
  assert.equal(groupMaterialsByFolder(liveItems, damagedSnap.settings.materialFolders).find(g => g.key === 'Slides')?.rows.some(r => r.key === stableKey), true);
  assert.deepEqual(pinnedKeys(damagedSnap.settings), [stableKey, 'source:extra-note']);
  assert.deepEqual(splitPinned(liveItems, damagedSnap.settings.materialPins).pinned.map(i => i.key), [stableKey, 'source:extra-note']);

  // Natural write settles damaged keys to canonical keys without schema version bump
  await service.call('source.folder.rename', { from: 'Slides', to: 'Week 1' });
  await service.call('source.pin.move', { key: damagedKey, front: true });
  const healedDisk = JSON.parse(await readFile(join(root, 'study-workspace.json'), 'utf8'));
  assert.equal(healedDisk.version, LATEST_VERSION, 'no schema version bump');
  assert.deepEqual(healedDisk.settings.materialFolders.items, { [stableKey]: 'Week 1' });
  assert.deepEqual(healedDisk.settings.materialPins, [stableKey, 'source:extra-note']);
});

test('a legacy PDF keeps its material identity after first linking the original and syncing it', async t => {
  const root = await mkdtemp(join(tmpdir(), 'pdf-linked-legacy-key-'));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const path = join(root, 'Operating Systems.pdf');
  const beforeText = 'The original PDF explains paging and memory protection.';
  const afterText = 'The revised PDF explains paging and protections for virtual memory.';
  await writeFile(path, pdfBytes(beforeText));
  const legacy = await service.call('source.import', { path, course: 'OS' });
  const oldSource = legacy.sourceIds[0], key = `pdf:${legacy.documentId}`;
  const custom = { ...customDefaults('review'), scope: { kind: 'chapters', chapters: [key] } };
  assert.equal((await service.call('course.custom.preview', { course: 'OS', custom })).skeleton.documents[0].chapters[0].id, key);
  await service.call('course.save', { name: 'OS', custom });
  await service.call('source.folder.set', { key, folder: 'Read next' });
  await service.call('source.pin', { key, pinned: true });

  const linked = await service.call('materials.original.attach', { sourceId: oldSource, mode: 'reference', path });
  assert.equal(linked.status, 'attached');
  assert.equal(linked.documentId, `legacy-${legacy.documentId}`);
  assert.deepEqual((await service.call('materials.document.get', { documentId: linked.documentId })).sourceIds, [oldSource]);
  await writeFile(path, pdfBytes(afterText));
  const synced = await service.call('materials.document.get', { documentId: linked.documentId, refresh: true });
  assert.equal(synced.documentId, linked.documentId);
  assert.notEqual(synced.revision, linked.revision);
  assert.equal(synced.original.mode, 'reference');
  assert.equal(synced.sources[0].text, afterText);
  assert.notEqual(synced.sourceIds[0], oldSource);

  const snapshot = await service.call('snapshot');
  const items = sourceGroups.groupSourcesByDocument(snapshot.sources, { documents: snapshot.documents });
  assert.deepEqual(items.map(item => [item.key, item.sourceIds]), [[key, synced.sourceIds]]);
  assert.equal(snapshot.materialFolders.items[key], 'Read next');
  assert.deepEqual(pinnedKeys(snapshot.settings), [key]);
  assert.deepEqual((await service.call('course.custom.preview', { course: 'OS' })).unknownChapters, []);
  const outline = await service.call('generation.courseOutline.build', { course: 'OS', estimate: true, papers: [key] });
  assert.equal(outline.status, 'estimate');
  assert.equal(outline.estimate.papers, 1);
  assert.equal((await service.call('materials.document.get', { documentId: linked.documentId, revision: linked.revision })).sources[0].text, beforeText);
});

test('custom skeleton, scopeUnits, materialChapters, and scopeTitles resolve synced PDFs and legacy damaged keys without unknownChapters deadlock', () => {
  const pages = [
    syncedPdfPage(1, { hash: H2, materialId: `document-${H1}-pdf`, chapter: { index: 0, title: 'Chapter 1 Memory', level: 1 } }),
    syncedPdfPage(2, { hash: H2, materialId: `document-${H1}-pdf`, chapter: { index: 1, title: 'Chapter 2 Paging', level: 1 } }),
  ];
  const state = { sources: pages, documents: [], decks: [], drafts: [], attempts: [], courses: [] };
  const skeleton = courseSkeleton(state, 'OS');
  assert.equal(skeleton.basis, 'documents');
  assert.equal(skeleton.documents[0].key, CANONICAL_PDF);

  // Both canonical and legacy damaged chapter IDs resolve cleanly
  const damagedScope = {
    kind: 'chapters',
    chapters: [`${DAMAGED_PDF}#0`, `${CANONICAL_PDF}#1`],
    titles: ['Chapter 1 Memory', 'Chapter 2 Paging'],
  };
  const picked = chosenChapters(skeleton, damagedScope, { stored: true });
  assert.deepEqual(picked.unknown, [], 'legacy damaged chapter key must not become unknown');
  assert.deepEqual(picked.chosen.map(c => c.id), [`${CANONICAL_PDF}#0`, `${CANONICAL_PDF}#1`]);

  const scoped = scopeUnits(state, 'OS', skeleton, damagedScope);
  assert.deepEqual(scoped.unknown, []);
  assert.equal(scoped.units.length, 2);

  const docs = sourceGroups.groupSourcesByDocument(pages);
  const mat = materialChapters(docs, [`${DAMAGED_PDF}#0`]);
  assert.deepEqual(mat.unknown, []);
  assert.equal(mat.rows.length, 1);
  assert.equal(mat.rows[0].doc, CANONICAL_PDF);

  const titles = scopeTitles(skeleton, { kind: 'chapters', chapters: [`${CANONICAL_PDF}#0`] }, damagedScope);
  assert.deepEqual(titles, ['Chapter 1 Memory']);
});

test('course outline parts, bookLayout anchors, leafSegments, and partPlan survive PDF sync and legacy damaged keys without turning lost', () => {
  const pages = [
    syncedPdfPage(1, { hash: H2, materialId: `document-${H1}-pdf`, chapter: { index: 0, title: 'Chapter 1 Memory', level: 1 } }),
    syncedPdfPage(2, { hash: H2, materialId: `document-${H1}-pdf`, chapter: { index: 1, title: 'Chapter 2 Paging', level: 1 } }),
  ];
  const state = { sources: pages, documents: [], decks: [], drafts: [], attempts: [], courses: [] };
  const docs = sourceGroups.groupSourcesByDocument(pages);
  const ch0 = docs[0].chapters[0];
  const print0 = partPrint({ sourceIds: ch0.sourceIds, chars: ch0.chars, textPrint: ch0.textPrint });

  // Outline parts stored with legacy damaged doc/key still match and do not turn lost
  const damagedParts = [
    { key: `${DAMAGED_PDF}#0`, doc: DAMAGED_PDF, node: 'n1', title: 'Chapter 1 Memory', pages: [1, 1], textPrint: ch0.textPrint, print: print0 },
  ];
  const now = partsNow(damagedParts, docs);
  assert.equal(now[0].lost, false, 'part must not turn lost');
  assert.equal(now[0].key, `${CANONICAL_PDF}#0`);

  const settled = settledParts(damagedParts, docs);
  assert.equal(settled[0].key, `${CANONICAL_PDF}#0`);
  assert.equal(settled[0].doc, CANONICAL_PDF);
  assert.equal(settled[0].lost, undefined);

  // pendingChapters & partPlan accept damaged part keys and damaged requested chapter keys
  const outlineRecord = {
    id: 'co-1',
    title: 'OS Outline',
    text: '# OS',
    provenance: 'course-outline',
    courses: ['OS'],
    courseOutline: {
      version: COURSE_OUTLINE_VERSION,
      course: 'OS',
      orderBasis: { codes: [] },
      nodes: [{ id: 'n1', title: 'Chapter 1 Memory', anchors: [`${DAMAGED_PDF}#0`] }],
      other: { anchors: [] },
      counts: {},
      fingerprint: '01234567',
      parts: damagedParts,
    },
  };
  const pending = pendingChapters(state, 'OS', docs, outlineRecord.courseOutline);
  assert.equal(pending.lost.size, 0);
  assert.deepEqual(pending.pending.map(row => row.id), [`${CANONICAL_PDF}#1`]);

  const planned = partPlan({
    state,
    course: 'OS',
    documents: docs,
    outline: outlineRecord,
    chapters: [`${DAMAGED_PDF}#0`, `${DAMAGED_PDF}#1`],
    inventory: null,
  });
  assert.equal(planned.refuse, undefined, 'partPlan must not refuse damaged legacy chapter keys');
  assert.deepEqual(planned.keep, ['n1']);
  assert.deepEqual(planned.adds.map(r => r.id), [`${CANONICAL_PDF}#1`]);

  // bookLayout + leafSegments + anchorSources handle damaged chapter and span anchors without throwing
  const index = buildOutlineIndex(state, { course: 'OS' });
  const layout = layoutOf(index);
  const view = bookLayout(layout, {
    nodes: [
      { id: 'n1', title: 'Ch1', anchors: [`${DAMAGED_PDF}#0`] },
      { id: 'n2', title: 'Span', anchors: [`${DAMAGED_PDF}@s1-1`] },
    ],
    other: { anchors: [] },
  });
  assert.deepEqual(view.rows.get('bk:n1').anchors, [`${CANONICAL_PDF}#0`]);
  assert.deepEqual(view.rows.get('bk:n2').anchors, [`${CANONICAL_PDF}@s1-1`]);

  const byId = new Map(pages.map(s => [s.id, s]));
  const docIdx = documentIndex(docs);
  assert.equal(leafSegments(byId, docIdx, [`${DAMAGED_PDF}#0`]).length, 1);
  assert.equal(anchorSources(docIdx, `${DAMAGED_PDF}@s0-0`).length, 1);

  // syncPartNodes heals damaged chapter and span anchors on kept parts
  const syncedNodes = syncPartNodes(
    [{ id: 'n1', title: 'Chapter 1 Memory', children: [{ id: 'l1', title: 'Leaf 1', anchors: [`${DAMAGED_PDF}#0`, `${DAMAGED_PDF}@s0-0`] }] }],
    damagedParts,
    settled,
    docs,
  );
  assert.deepEqual(syncedNodes[0].children[0].anchors, [`${CANONICAL_PDF}#0`, `${CANONICAL_PDF}@s0-0`]);
});

test('outline sample papers and CourseOutline picker survive PDF sync and legacy damaged keys without course-outline-paper-invalid deadlock', async () => {
  const paperPage = syncedPdfPage(1, {
    hash: H2,
    materialId: `document-${H1}-pdf`,
    extra: {
      title: 'OS 2025 Midterm Exam.pdf · p.1',
      text: 'Question 1: Explain virtual memory page table translation and TLB hits.',
      document: {
        id: H2,
        materialId: `document-${H1}-pdf`,
        materialRevision: `${H2}-pdf-text2`,
        filename: 'OS 2025 Midterm Exam.pdf',
        page: 1,
        totalPages: 1,
        extractionVersion: 2,
        format: 'pdf',
      },
    },
  });
  const lecture = {
    id: 'lec-1',
    title: 'Lecture 1 Notes',
    text: 'Virtual memory maps virtual addresses to physical frames using page tables.',
    createdAt: '2026-10-01T08:00:00.000Z',
    courses: ['OS'],
    document: { materialId: 'document-lec1', format: 'md', filename: 'Lecture 1.md' },
  };
  const baseState = { sources: [lecture, paperPage], documents: [], decks: [], drafts: [], attempts: [], courses: [] };
  const docs = buildOutlineIndex(baseState, { course: 'OS' }).allDocuments;
  const paperDoc = docs.find(d => d.format === 'pdf');
  assert.equal(paperDoc.key, CANONICAL_PDF);

  // Legacy outline saved with damaged paper key
  const outline = {
    version: COURSE_OUTLINE_VERSION,
    course: 'OS',
    orderBasis: { codes: [] },
    nodes: [{ id: 'n1', title: 'Memory', anchors: [lecture.document.materialId ? `doc:${lecture.document.materialId}` : `source:${lecture.id}`] }],
    other: { anchors: [] },
    counts: {},
    fingerprint: '01234567',
    papersBy: 'learner',
    papers: [{ key: DAMAGED_PDF, title: 'OS 2025 Midterm Exam', sourceIds: [paperPage.id] }],
  };
  const stateWithOutline = {
    ...baseState,
    sources: [
      ...baseState.sources,
      { id: 'outline-1', title: 'OS Outline', text: '# OS', provenance: 'course-outline', courses: ['OS'], courseOutline: outline },
    ],
  };

  assert.deepEqual(paperKeys(docs, [DAMAGED_PDF]), [CANONICAL_PDF]);
  assert.deepEqual(choosePapers(docs, { outline }).keys, [CANONICAL_PDF]);

  // Neither planOutline (explicit or inherited papers) nor planPapersOnly throws course-outline-paper-invalid!
  const planned = planOutline(stateWithOutline, { course: 'OS', papers: [DAMAGED_PDF] });
  assert.deepEqual(planned.papers.map(p => p.key), [CANONICAL_PDF]);

  const plannedInherited = planOutline(stateWithOutline, { course: 'OS' });
  assert.deepEqual(plannedInherited.papers.map(p => p.key), [CANONICAL_PDF]);

  const papersOnly = planPapersOnly(stateWithOutline, { course: 'OS' });
  assert.deepEqual(papersOnly.papers.map(p => p.key), [CANONICAL_PDF]);

  // planBook recognizes damaged own paper matches canonical chosen paper (no spurious papers rebuild)
  const bookPlan = planBook(stateWithOutline, { course: 'OS' });
  assert.notEqual(bookPlan.mode, 'papers', 'matching canonical paper must not trigger spurious papers-only rebuild');

  // UI: CourseOutlineView renders sample paper checkbox as checked even when book.paperList has legacy damaged key
  const ui = await loadUi(`
    export { CourseOutlineView } from './ui/outline/CourseOutline.jsx';
    export { emptyPick } from './ui/outline/model.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
  `);
  const noop = () => {};
  const services = { call: async () => ({}), act: async () => undefined, busy: false, notify: noop, askInChat: noop, host: {}, openSettings: noop, navigate: noop, openModal: noop };
  const summary = { total: 0, counts: { new: 0, weak: 0, learning: 0, familiar: 0, mastered: 0 }, due: 0, weak: 0, fresh: 0, inactive: 0, percent: null, state: 'none' };
  const html = renderToStaticMarkup(React.createElement(
    ui.StudyServicesContext.Provider,
    { value: services },
    React.createElement(ui.CourseOutlineView, {
      course: 'OS',
      outline: {
        status: 'ok',
        course: 'OS',
        total: 0,
        placed: 0,
        summary,
        draftCards: 0,
        limit: 200,
        decks: [],
        deckId: null,
        documents: [
          { key: CANONICAL_PDF, title: 'OS 2025 Midterm Exam.pdf', format: 'pdf', chapters: 0, total: 0, summary, deckCount: 0 },
        ],
        unplaced: { key: 'unplaced', total: 0, summary, reasons: { none: 0, uncategorised: 0, elsewhere: 0, missing: 0 }, materials: [] },
        book: {
          id: 'outline-1',
          title: 'OS Outline',
          orderBasis: { codes: [] },
          papers: 1,
          paperList: [{ key: DAMAGED_PDF, title: 'OS 2025 Midterm Exam' }],
          papersBy: 'learner',
          from: 'inventory',
          counts: {},
          stale: false,
          nodes: [],
          other: null,
          notes: null,
          parts: [],
        },
        open: {},
      },
      details: {},
      open: new Set(),
      pick: ui.emptyPick(),
      actions: { onBack: noop, onCreate: noop, onOpenSources: noop, retry: noop, toggle: noop, onPick: noop, onPickCard: noop, onPracticeRow: noop, clearPick: noop, practisePicked: noop, chooseDeck: noop, organise: noop, writeBook: noop },
    }),
  ));
  assert.match(html, /OS 2025 Midterm Exam/, 'sample paper appears in picker');
  assert.match(html, /checked=""/, 'sample paper checkbox must be checked even when outline paperList has damaged legacy key');
});
