import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { Store, LATEST_VERSION, normalizeState } from '../lib/store.js';
import { StudyService } from '../lib/service.js';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { fields, writesFor } from '../lib/runtime/domain-contracts.js';
import {
  exportAttachments,
  exportFigureAttachments,
  importAttachments,
  importFigureAttachments,
  retainFigureAttachment,
} from '../lib/contexts/materials/files.js';
import { createMaterialsOperations } from '../lib/contexts/materials/operations.js';
import { protectedRestorePointShards } from '../lib/contexts/library/restore-points.js';
import {
  GENERATION_SETTINGS_DEFAULTS,
  normalizeGenerationSettings,
} from '../lib/generation-settings.js';
import {
  PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES,
  VISUAL_IR_SCHEMA_VERSION,
  assertSupportedVisualIrSchema,
  isUnsupportedVisualIrVersion,
  normalizeCardFigureRef,
  normalizeVisualIrPage,
  sha256Hex,
  validateNormalizedBbox,
  validateVisualIrPage,
  visualIrPageId,
} from '../lib/vision/schema.js';
import {
  LUXURY_VISION_DISABLE_ENV,
  isLuxuryVisionDisabled,
  resolveEffectiveVisionMode,
} from '../lib/vision/vision-flag.js';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const storeSafeName = (id) => String(id ?? 'item').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'item';

function makeVisualIrPage(documentId, baseRevision, page, overrides = {}) {
  const assetSha256 = sha(Buffer.from(`figure-${documentId}-${page}`));
  const id = visualIrPageId(documentId, baseRevision, page);
  return {
    id,
    schemaVersion: VISUAL_IR_SCHEMA_VERSION,
    documentId,
    baseRevision,
    page,
    status: 'ok',
    figures: [
      {
        figureId: `fig-${page}-1`,
        assetSha256,
        mimeType: 'image/png',
        page,
        extractionPath: 'zip-media',
        viewMode: 'crop',
        status: 'ok',
        bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.4 },
        bboxConfidence: 0.92,
        vlmBaseline: {
          confidence: 0.91,
          summary1L: `Page ${page} flowchart transition summary`,
          assertions: [
            {
              id: `a-${page}-1`,
              statement: `Step ${page} transitions cleanly`,
              regionBbox: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 },
              bboxConfidence: 0.9,
              highlightPath: 'Start --[ok]--> End',
            },
          ],
          payload: {
            archetype: 'flowchart',
            mermaid: 'flowchart LR\n  Start -->|ok| End',
            graph: {
              nodes: [
                { id: 'Start', label: 'Start', kind: 'start' },
                { id: 'End', label: 'End', kind: 'end' },
              ],
              edges: [
                { from: 'Start', to: 'End', guard: 'ok', directed: true },
              ],
            },
          },
          digest: sha(Buffer.from(`digest-${documentId}-${page}`)).slice(0, 16),
        },
      },
    ],
    updatedAt: '2026-12-06T00:00:00.000Z',
    ...overrides,
  };
}

test('1. visualIrPageId produces 26-28 char safeName-invariant IDs with 0 collisions over 200 pages and rejects invalid inputs', () => {
  const docId = 'doc_very_long_identifier_for_raft_consensus_paper_2026';
  const baseRevision = sha(Buffer.from('raft-paper-v1'));

  const seenIds = new Set();
  const seenStems = new Set();
  for (let page = 1; page <= 200; page += 1) {
    const id = visualIrPageId(docId, baseRevision, page);
    assert.ok(id.length >= 26 && id.length <= 28, `expected length 26..28, got ${id.length} (${id})`);
    assert.match(id, /^vir_p\d{4,6}_[a-f0-9]{16}$/);
    assert.equal(storeSafeName(id), id, 'safeName(id) must be an exact identity with zero truncation');
    seenIds.add(id);
    seenStems.add(storeSafeName(id));
  }
  assert.equal(seenIds.size, 200, 'all 200 page IDs must be unique');
  assert.equal(seenStems.size, 200, 'all 200 store stems must be collision-free');

  // Verify sha256Hex matches Node crypto SHA-256 exactly and rejects non-string/non-Uint8Array inputs.
  assert.equal(sha256Hex(`${docId}\0${baseRevision}`), sha(Buffer.from(`${docId}\0${baseRevision}`, 'utf8')));
  for (const badInput of [null, undefined, 123, {}]) {
    assert.throws(() => sha256Hex(badInput), TypeError);
  }

  // Verify page cap <= 999999 keeps ID length strictly in 26..28 chars, and invalid inputs throw explicitly.
  const maxPageId = visualIrPageId(docId, baseRevision, 999999);
  assert.equal(maxPageId.length, 28);
  assert.equal(storeSafeName(maxPageId), maxPageId);
  for (const badDoc of ['', '   ', null, undefined, 42, 'bad\0doc']) {
    assert.throws(() => visualIrPageId(badDoc, baseRevision, 1), TypeError);
  }
  for (const badRev of ['', '   ', null, undefined, {}, 'bad\0rev']) {
    assert.throws(() => visualIrPageId(docId, badRev, 1), TypeError);
  }
  for (const badPage of [0, -1, 1.5, NaN, Infinity, 1000000, '1', null, undefined]) {
    assert.throws(() => visualIrPageId(docId, baseRevision, badPage), TypeError);
  }

  // Validate all 5 ArchetypePayload discriminated union arms and VisionErrorCode enforcement.
  const validPayloads = [
    {
      archetype: 'flowchart',
      mermaid: 'flowchart LR\n  A --> B',
      graph: { nodes: [{ id: 'A', label: 'Start', kind: 'start' }], edges: [{ from: 'A', to: 'B', directed: true }] },
    },
    {
      archetype: 'chart_plot',
      axes: { xLabel: 'Epoch', yLabel: 'Loss', scale: 'linear' },
      series: [{ name: 'train', points: [{ x: 1, y: 0.9 }, { x: 2, y: 0.4 }] }],
      extrema: [{ series: 'train', kind: 'min', x: 2, y: 0.4 }],
      trends: ['monotonically decreasing'],
      readouts: [{ label: 'final', value: '0.4' }],
    },
    {
      archetype: 'table_bit_layout',
      markdownTable: '| Bits | Field |\n|---|---|\n| 0..3 | Version |',
      bitWidth: 32,
      invariants: ['Header length >= 20 bytes'],
    },
    {
      archetype: 'formula',
      latex: 'E = mc^2',
      variables: [{ symbol: 'm', meaning: 'mass', unit: 'kg' }],
      derivationSteps: ['Relativistic energy-momentum relation at p=0'],
    },
    {
      archetype: 'spatial_schematic',
      components: [{ id: 'c1', label: 'Valve', bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } }],
      spatialRelations: [{ subject: 'c1', relation: 'left_of', object: 'c2' }],
      callouts: [{ marker: '1', targetId: 'c1', description: 'Inlet valve' }],
    },
  ];
  for (let i = 0; i < validPayloads.length; i += 1) {
    const pageRecord = makeVisualIrPage(docId, baseRevision, i + 1);
    pageRecord.figures[0].vlmBaseline.payload = validPayloads[i];
    assert.equal(validateVisualIrPage(pageRecord), true);
  }
  const pageWithValidErr = makeVisualIrPage(docId, baseRevision, 10, { status: 'partial', errorCode: 'VISION_TIMEOUT' });
  pageWithValidErr.figures[0].errorCode = 'IMAGE_PAYLOAD_REJECTED';
  assert.equal(validateVisualIrPage(pageWithValidErr), true);

  // Reject malformed ArchetypePayload (legacy/mock top-level nodes without mermaid/graph) and unknown VisionErrorCode.
  const badGraphPage = makeVisualIrPage(docId, baseRevision, 11);
  badGraphPage.figures[0].vlmBaseline.payload = { archetype: 'flowchart', nodes: [], edges: [] };
  assert.throws(() => validateVisualIrPage(badGraphPage), TypeError);
  const badFormulaPage = makeVisualIrPage(docId, baseRevision, 12);
  badFormulaPage.figures[0].vlmBaseline.payload = { archetype: 'formula', variables: [] };
  assert.throws(() => validateVisualIrPage(badFormulaPage), TypeError);
  const badPageErr = makeVisualIrPage(docId, baseRevision, 13, { status: 'failed', errorCode: 'UNKNOWN_ERROR_CODE' });
  assert.throws(() => validateVisualIrPage(badPageErr), TypeError);
  const badFigErr = makeVisualIrPage(docId, baseRevision, 14);
  badFigErr.figures[0].errorCode = 'NOT_A_VISION_CODE';
  assert.throws(() => validateVisualIrPage(badFigErr), TypeError);

  // NormalizedBbox and CardFigureRefV1 sanity bounds.
  assert.equal(validateNormalizedBbox({ x: 0.1, y: 0.1, w: 0.4, h: 0.4 }), true);
  assert.equal(validateNormalizedBbox({ x: 0.8, y: 0.1, w: 0.3, h: 0.3 }), false); // x + w > 1.001
  assert.equal(validateNormalizedBbox({ x: 0.1, y: 0.1, w: 0.05, h: 0.05 }), false); // area 0.0025 < 0.01
  assert.equal(validateNormalizedBbox({ x: 0.0, y: 0.0, w: 0.95, h: 0.95 }), false); // area 0.9025 > 0.80

  const validRef = normalizeCardFigureRef({
    figureId: 'fig-1',
    documentId: docId,
    revision: baseRevision,
    page: 3,
    assetSha256: sha(Buffer.from('img-bytes')),
    archetype: 'flowchart',
    irDigest: 'abcdef1234567890',
    regionBbox: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 },
    bboxConfidence: 0.85,
  });
  assert.equal(validRef.archetype, 'flowchart');
  assert.throws(() => normalizeCardFigureRef({ ...validRef, assetSha256: 'not-a-hash' }), TypeError);
  assert.throws(() => normalizeCardFigureRef({ ...validRef, archetype: 'unknown_kind' }), TypeError);
});

test('2. visualIr registers as mode:item shard (LATEST_VERSION=5), rewrites only changed shard, and is protected by daily restore points', async (t) => {
  assert.equal(LATEST_VERSION, 5, 'LATEST_VERSION must remain 5');
  assert.ok(fields.materials.includes('visualIr'), 'fields.materials must include visualIr');
  assert.ok(writesFor('library', 'source.remove').includes('visualIr'), 'source.remove write set must include visualIr');

  const root = await mkdtemp(join(tmpdir(), 'study-visual-ir-shard-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  // Drive real createStudyRuntime + Store (with controllable clock) to prove the auto-registration chain
  // registers `visualIr` as `{ mode: 'item' }` (never `whole`), rewrites only changed shards,
  // and protects superseded shards under daily restore points (`protectedRestorePointShards` / `skipCollect`).
  const day1 = Date.parse('2026-12-05T10:00:00Z');
  const day2 = Date.parse('2026-12-06T10:00:00Z');
  let clock = day1;
  const store = new Store(root, { now: () => clock });
  const runtime = createStudyRuntime(root, { storage: store });
  t.after(() => runtime.dispose());

  assert.deepEqual(
    store.collections.get('visualIr'),
    { mode: 'item' },
    'createStudyRuntime must auto-register visualIr as mode:item shard (never whole)',
  );

  const docId = 'doc-sharded-1';
  const rev = sha(Buffer.from('doc-rev-1'));
  const page1 = makeVisualIrPage(docId, rev, 1);
  const page2 = makeVisualIrPage(docId, rev, 2);

  await store.update((state) => {
    state.visualIr = [page1, page2];
  }, { visualIr: new Set([page1.id, page2.id]) });

  const manifestDay1 = JSON.parse(await readFile(join(root, 'study-workspace.json'), 'utf8'));
  assert.equal(manifestDay1.version, 5);
  assert.deepEqual(manifestDay1.collections.definitions.visualIr, { mode: 'item' });
  assert.ok(Array.isArray(manifestDay1.shards.visualIr), 'shards.visualIr must be an array of per-item shard names');
  assert.equal(manifestDay1.shards.visualIr.length, 2);
  for (const shardName of manifestDay1.shards.visualIr) {
    assert.match(shardName, /^visualIr\/vir_p000[12]_[a-f0-9]{16}\.[a-f0-9]{20}\.json$/);
    const onDisk = await stat(join(root, 'shards', shardName));
    assert.ok(onDisk.isFile(), `shard file must exist on disk: ${shardName}`);
  }
  const day1Shard1 = manifestDay1.shards.visualIr[0];
  const day1Shard2 = manifestDay1.shards.visualIr[1];

  // Advance to Day 2 and mutate only page 2 with a targeted `changed` hint.
  clock = day2;
  await store.update((state) => {
    const target = state.visualIr.find((item) => item.id === page2.id);
    target.updatedAt = '2026-12-06T10:00:00.000Z';
  }, { visualIr: new Set([page2.id]) });

  const manifestDay2 = JSON.parse(await readFile(join(root, 'study-workspace.json'), 'utf8'));
  assert.equal(manifestDay2.shards.visualIr[0], day1Shard1, 'unchanged page 1 shard must be reused without rewrite');
  assert.notEqual(manifestDay2.shards.visualIr[1], day1Shard2, 'updated page 2 shard must get a new content hash');

  // Force a full sweep GC and confirm Day 1's superseded visualIr shard is still protected by the daily restore point.
  const protection = await protectedRestorePointShards(root);
  assert.equal(protection.skipCollect, false);
  assert.ok(protection.protectedShards.has(day1Shard2), 'daily restore point must protect superseded visualIr shard');
  await store.collect(
    new Map(Object.values(manifestDay2.shards).flat().map((name) => [name, null])),
    { manifest: manifestDay1, files: new Map([[day1Shard2, null]]) },
    { sweep: true },
  );
  assert.ok((await stat(join(root, 'shards', day1Shard2))).isFile(), 'protected visualIr shard must survive sweep GC');

  // Verify corrupt restore point triggers skipCollect so visualIr shards are never accidentally GC'd.
  const orphanShard = 'visualIr/vir_p9999_0000000000000000.aaaaaaaaaaaaaaaaaaaa.json';
  await writeFile(join(root, 'shards', orphanShard), '{"id":"orphan"}', 'utf8');
  await writeFile(join(root, 'restore-points', '2026-12-01.json'), '{not-valid-json', 'utf8');
  const corruptProtection = await protectedRestorePointShards(root);
  assert.equal(corruptProtection.skipCollect, true, 'corrupt restore point must set skipCollect=true');
  await store.collect(
    new Map(Object.values(manifestDay2.shards).flat().map((name) => [name, null])),
    { manifest: manifestDay2, files: new Map([[orphanShard, null]]) },
    { sweep: true },
  );
  assert.ok((await stat(join(root, 'shards', orphanShard))).isFile(), 'skipCollect must keep visualIr shards intact');
});

test('3. forward version guard rejects schemaVersion > 1 with unsupportedVersionError semantics and refuses byte overwrite', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-visual-ir-v2-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const docId = 'doc-future';
  const rev = sha(Buffer.from('future-rev'));
  const futureRecord = makeVisualIrPage(docId, rev, 1, { schemaVersion: 2 });

  assert.equal(isUnsupportedVisualIrVersion(futureRecord), true);
  assert.equal(isUnsupportedVisualIrVersion(makeVisualIrPage(docId, rev, 1)), false);

  assert.throws(
    () => assertSupportedVisualIrSchema(futureRecord, 'shards/visualIr/page.json'),
    (error) => {
      assert.equal(error.code, 'UNSUPPORTED_IR_VERSION');
      assert.equal(error.jsonCode, 'json-unsupported-version');
      assert.equal(error.version, 2);
      assert.equal(error.supported, 1);
      assert.match(error.message, /refusing to overwrite/i);
      assert.match(error.message, /为免丢失没有覆盖它/);
      return true;
    },
  );

  assert.throws(
    () => validateVisualIrPage(futureRecord),
    (error) => error.code === 'UNSUPPORTED_IR_VERSION' && error.version === 2,
  );
  assert.throws(
    () => normalizeVisualIrPage(futureRecord),
    (error) => error.code === 'UNSUPPORTED_IR_VERSION' && error.version === 2,
  );

  // Confirm guarded update refuses to overwrite bytes on disk when an existing record has schemaVersion: 2.
  const shardPath = join(root, `${futureRecord.id}.json`);
  const originalText = JSON.stringify(futureRecord, null, 2) + '\n';
  await writeFile(shardPath, originalText, 'utf8');
  const existing = JSON.parse(await readFile(shardPath, 'utf8'));
  await assert.rejects(async () => {
    assertSupportedVisualIrSchema(existing, shardPath);
    await writeFile(shardPath, JSON.stringify({ ...existing, schemaVersion: 1 }), 'utf8');
  }, (error) => error.code === 'UNSUPPORTED_IR_VERSION');
  assert.equal(await readFile(shardPath, 'utf8'), originalText, 'future-version bytes must remain untouched on disk');
});

test('4. first-screen snapshot and buildRevisionBase exclude state.visualIr even when populated', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-visual-ir-snapshot-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = new StudyService(root);
  t.after(() => service.dispose());

  const docId = 'doc-snap-1';
  const rev = sha(Buffer.from('snap-rev-1'));
  const sentinelSummary = 'SENTINEL_VISUAL_IR_PAYLOAD_MUST_NOT_LEAK_INTO_SNAPSHOT';
  const page1 = makeVisualIrPage(docId, rev, 1);
  page1.figures[0].vlmBaseline.summary1L = sentinelSummary;
  const page2 = makeVisualIrPage(docId, rev, 2);

  await service.store.update((state) => {
    state.visualIr = [page1, page2];
  }, { visualIr: new Set([page1.id, page2.id]) });

  const persisted = await service.store.read();
  assert.equal(persisted.visualIr.length, 2, 'visualIr must be stored in library state');

  const fullSnapshot = await service.call('snapshot', {});
  assert.equal(Object.hasOwn(fullSnapshot, 'visualIr'), false, 'full snapshot must not contain visualIr key');
  const fullJson = JSON.stringify(fullSnapshot);
  assert.equal(fullJson.includes(sentinelSummary), false, 'full snapshot must not leak visualIr payload');
  assert.equal(fullJson.includes(page1.id), false, 'full snapshot must not leak visualIr shard IDs');

  const compactSnapshot = await service.call('snapshot', { compact: true });
  assert.equal(Object.hasOwn(compactSnapshot, 'visualIr'), false, 'compact snapshot must not contain visualIr key');
  const compactJson = JSON.stringify(compactSnapshot);
  assert.equal(compactJson.includes(sentinelSummary), false, 'compact snapshot must not leak visualIr payload');
});

test('5. portableMaterials.figureAttachments round-trips (with originals and figures-only), leaks 0 bytes on v5.6.5 rollback, and fails closed on attacks', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'study-portable-figures-'));
  t.after(() => rm(base, { recursive: true, force: true }));

  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6]);
  const webpBytes = Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 \x04\x00\x00\x00abcd', 'latin1');

  // 5a. Round-trip WITH document original + figure attachments.
  const srcWithDocs = join(base, 'src-with-docs');
  const dstWithDocs = join(base, 'dst-with-docs');
  const serviceA = new StudyService(srcWithDocs);
  const serviceB = new StudyService(dstWithDocs);
  t.after(async () => { await serviceA.dispose(); await serviceB.dispose(); });

  const { handlers: materialsA } = createMaterialsOperations({
    root: srcWithDocs,
    ...serviceA.store.scoped(['sources', 'documents']),
  });
  const docBytes = Buffer.from('# Consensus Notes\n\nRaft leader election requires a majority quorum.\n');
  const importedDoc = await materialsA['materials.document.import']({
    filename: 'consensus.md',
    dataBase64: docBytes.toString('base64'),
  });
  const fig1 = await retainFigureAttachment(srcWithDocs, pngBytes, 'png');
  const fig2 = await retainFigureAttachment(srcWithDocs, webpBytes, 'webp');

  const backupWithDocs = await serviceA.call('export');
  assert.equal(Object.hasOwn(backupWithDocs, 'figureAttachments'), false, 'figureAttachments must NEVER live at top-level backup');
  assert.equal(backupWithDocs.portableMaterials.format, 'study-materials-backup/v1');
  assert.equal(backupWithDocs.portableMaterials.attachments.length, 1);
  assert.equal(backupWithDocs.portableMaterials.figureAttachments.length, 2);

  await serviceB.call('restore', { state: JSON.parse(JSON.stringify(backupWithDocs)) });
  assert.deepEqual(await readFile(join(dstWithDocs, fig1.path)), pngBytes);
  assert.deepEqual(await readFile(join(dstWithDocs, fig2.path)), webpBytes);
  const { handlers: materialsB } = createMaterialsOperations({
    root: dstWithDocs,
    ...serviceB.store.scoped(['sources', 'documents']),
  });
  const restoredDoc = await materialsB['materials.document.get']({ documentId: importedDoc.documentId });
  assert.equal(restoredDoc.originalAvailable, true);
  assert.deepEqual(await readFile(restoredDoc.preview.path), docBytes);
  const dstStateA = await serviceB.store.read();
  assert.equal(dstStateA.portableMaterials, undefined);
  assert.equal(dstStateA.figureAttachments, undefined);

  // 5b. Round-trip FIGURES-ONLY (zero document originals).
  const srcFiguresOnly = join(base, 'src-figures-only');
  const dstFiguresOnly = join(base, 'dst-figures-only');
  const serviceC = new StudyService(srcFiguresOnly);
  const serviceD = new StudyService(dstFiguresOnly);
  t.after(async () => { await serviceC.dispose(); await serviceD.dispose(); });

  const irPage = makeVisualIrPage('doc-fig-only', sha(Buffer.from('rev-fig-only')), 1);
  await serviceC.store.update((state) => {
    state.visualIr = [irPage];
  }, { visualIr: new Set([irPage.id]) });
  const onlyFig = await retainFigureAttachment(srcFiguresOnly, pngBytes, 'png');

  const figuresOnlyBackup = await serviceC.call('export');
  assert.equal(Object.hasOwn(figuresOnlyBackup, 'figureAttachments'), false, 'figureAttachments must NEVER live at top-level backup');
  assert.equal(figuresOnlyBackup.portableMaterials.format, 'study-materials-backup/v1');
  assert.deepEqual(figuresOnlyBackup.portableMaterials.attachments, []);
  assert.deepEqual(figuresOnlyBackup.portableMaterials.referencedOriginals, []);
  assert.equal(figuresOnlyBackup.portableMaterials.figureAttachments.length, 1);
  assert.equal(figuresOnlyBackup.portableMaterials.figureAttachments[0].path, onlyFig.path);

  await serviceD.call('restore', { state: JSON.parse(JSON.stringify(figuresOnlyBackup)) });
  assert.deepEqual(await readFile(join(dstFiguresOnly, onlyFig.path)), pngBytes);
  const restoredOnlyState = await serviceD.store.read();
  assert.equal(restoredOnlyState.visualIr.length, 1);
  assert.equal(restoredOnlyState.visualIr[0].id, irPage.id);

  // 5c. Simulated v5.6.5 restore destructuring: 0-byte leak into study-workspace.json.
  const v565Root = join(base, 'v565-rollback');
  const serializedBackup = JSON.parse(JSON.stringify(figuresOnlyBackup));
  const withMaterials = serializedBackup?.portableMaterials?.format === 'study-materials-backup/v1';
  assert.equal(withMaterials, true);
  const {
    portableMaterials,
    portableDiagrams: _portableDiagrams,
    portableCompanions: _portableCompanions,
    portableBookHistory: _portableBookHistory,
    ...rest
  } = serializedBackup;
  assert.equal(Object.hasOwn(rest, 'figureAttachments'), false, 'v5.6.5 rest must not contain figureAttachments');
  assert.equal(Object.hasOwn(rest, 'portableMaterials'), false, 'v5.6.5 rest must not contain portableMaterials');

  // v5.6.5 Store (visualIr not registered) restores `rest` and only calls importAttachments on `portableMaterials.attachments`.
  const v565Store = new Store(v565Root);
  await v565Store.restore(rest, {
    importOriginals: () => importAttachments(v565Root, portableMaterials.attachments),
  });
  const manifestText = await readFile(join(v565Root, 'study-workspace.json'), 'utf8');
  assert.equal(manifestText.includes('figureAttachments'), false, '0-byte leak: study-workspace.json must not mention figureAttachments');
  assert.equal(manifestText.includes('portableMaterials'), false, '0-byte leak: study-workspace.json must not mention portableMaterials');
  assert.equal(manifestText.includes(pngBytes.toString('base64')), false, '0-byte leak: figure base64 must never enter study-workspace.json');

  // 5d. Fail-closed rejection of path traversal, >256 KiB payload, and SHA-256 mismatch.
  const dstFailClosed = join(base, 'dst-fail-closed');
  const serviceFail = new StudyService(dstFailClosed);
  t.after(() => serviceFail.dispose());
  await serviceFail.call('source.add', { title: 'Keep Me', text: 'Original safe state.' });
  const beforeFailedRestore = await serviceFail.call('export');

  const validFigRecord = figuresOnlyBackup.portableMaterials.figureAttachments[0];
  const oversized = Buffer.alloc(PORTABLE_FIGURE_ATTACHMENT_MAX_BYTES + 1, 0x41);
  const oversizedHash = sha(oversized);
  const badCases = [
    {
      label: 'relative ../ traversal',
      record: { ...validFigRecord, path: `../${validFigRecord.hash}.png` },
    },
    {
      label: 'embedded ../ traversal',
      record: { ...validFigRecord, path: `attachments/figures/../materials/${validFigRecord.hash}.png` },
    },
    {
      label: 'payload > 256 KiB',
      record: {
        path: `attachments/figures/${oversizedHash}.png`,
        hash: oversizedHash,
        bytes: oversized.length,
        format: 'png',
        dataBase64: oversized.toString('base64'),
      },
    },
    {
      label: 'SHA-256 mismatch',
      record: {
        ...validFigRecord,
        dataBase64: Buffer.from('tampered-bytes').toString('base64'),
        bytes: Buffer.from('tampered-bytes').length,
      },
    },
    {
      label: 'unsupported .svg extension',
      record: {
        ...validFigRecord,
        path: `attachments/figures/${validFigRecord.hash}.svg`,
        format: 'svg',
      },
    },
  ];

  for (const { label, record } of badCases) {
    const poisoned = {
      ...JSON.parse(JSON.stringify(figuresOnlyBackup)),
      portableMaterials: {
        format: 'study-materials-backup/v1',
        attachments: [],
        referencedOriginals: [],
        figureAttachments: [record],
      },
    };
    await assert.rejects(
      () => serviceFail.call('restore', { state: poisoned }),
      (error) => error?.code === 'ASSET_ACCESS_DENIED',
      `restore must fail closed on ${label}`,
    );
  }

  // Pre-lock fail-closed check: backup carrying BOTH a valid document attachment AND a poisoned figureAttachment
  // must fail BEFORE writing anything to `attachments/materials/`.
  const poisonedWithValidDoc = {
    ...JSON.parse(JSON.stringify(backupWithDocs)),
    portableMaterials: {
      ...JSON.parse(JSON.stringify(backupWithDocs.portableMaterials)),
      figureAttachments: [{ ...validFigRecord, path: `../${validFigRecord.hash}.png` }],
    },
  };
  await assert.rejects(
    () => serviceFail.call('restore', { state: poisonedWithValidDoc }),
    (error) => error?.code === 'ASSET_ACCESS_DENIED',
    'restore with valid doc + poisoned figureAttachments must fail closed before writing doc originals',
  );
  await assert.rejects(
    () => stat(join(dstFailClosed, 'attachments', 'materials')),
    (error) => error?.code === 'ENOENT',
    'attachments/materials must stay unwritten when figureAttachments validation fails pre-lock',
  );

  // Invalid visualIr entries in backup must fail closed before commit.
  await assert.rejects(
    () => serviceFail.call('restore', { state: { ...JSON.parse(JSON.stringify(beforeFailedRestore)), visualIr: [{ bad: true }] } }),
    /Invalid visualIr in backup/,
  );

  // Non-array figureAttachments must also fail closed.
  await assert.rejects(
    () => importFigureAttachments(dstFailClosed, 'not-an-array'),
    (error) => error?.code === 'ASSET_ACCESS_DENIED',
  );
  // Existing library state and figures directory must remain completely untouched after failed restores.
  assert.deepEqual(await serviceFail.call('export'), beforeFailedRestore);
  assert.deepEqual(await exportFigureAttachments(dstFailClosed), []);
  // Existing direct exportAttachments(root, documents) still returns an array cleanly.
  assert.deepEqual(await exportAttachments(dstFailClosed, []), []);
  const rootEntries = await readdir(dstFailClosed);
  assert.equal(rootEntries.includes(`${validFigRecord.hash}.png`), false, 'no file escaped to library root');
});

test('6. lib/generation-settings.js normalizes visionMode, visionScope, and visionModel with safe fallback and unknown-key preservation', () => {
  assert.equal(GENERATION_SETTINGS_DEFAULTS.visionMode, 'default');
  assert.equal(GENERATION_SETTINGS_DEFAULTS.visionScope, 'core');
  assert.equal(GENERATION_SETTINGS_DEFAULTS.visionModel, '');

  const defaults = normalizeGenerationSettings();
  assert.equal(defaults.visionMode, 'default');
  assert.equal(defaults.visionScope, 'core');
  assert.equal(defaults.visionModel, '');

  const validVisionModel = JSON.stringify(['openai', 'gpt-4o']);
  const validLuxury = normalizeGenerationSettings({
    visionMode: 'luxury',
    visionScope: 'all',
    visionModel: validVisionModel,
  });
  assert.equal(validLuxury.visionMode, 'luxury');
  assert.equal(validLuxury.visionScope, 'all');
  assert.equal(validLuxury.visionModel, validVisionModel);

  const validOff = normalizeGenerationSettings({
    visionMode: 'off',
    visionScope: 'core',
    visionModel: '',
  });
  assert.equal(validOff.visionMode, 'off');
  assert.equal(validOff.visionScope, 'core');
  assert.equal(validOff.visionModel, '');

  const invalidFallback = normalizeGenerationSettings({
    visionMode: 'ultra-hd',
    visionScope: 'everything',
    visionModel: 'not-a-model-key',
  });
  assert.equal(invalidFallback.visionMode, 'default');
  assert.equal(invalidFallback.visionScope, 'core');
  assert.equal(invalidFallback.visionModel, '');

  const nonStringFallback = normalizeGenerationSettings({
    visionMode: 123,
    visionScope: null,
    visionModel: { id: 'x' },
  });
  assert.equal(nonStringFallback.visionMode, 'default');
  assert.equal(nonStringFallback.visionScope, 'core');
  assert.equal(nonStringFallback.visionModel, '');

  // Unknown future keys in settings survive normalizeState via preserveUnknownKeys.
  const normalized = normalizeState({
    version: LATEST_VERSION,
    settings: {
      futureSettingFlag: 'keep-on-rollback',
      generation: { visionMode: 'luxury', visionScope: 'all', visionModel: validVisionModel },
    },
  });
  assert.equal(normalized.settings.futureSettingFlag, 'keep-on-rollback');
  assert.equal(normalized.settings.generation.visionMode, 'luxury');
  assert.equal(normalized.settings.generation.visionScope, 'all');
  assert.equal(normalized.settings.generation.visionModel, validVisionModel);
});

test('7. lib/vision/vision-flag.js STUDYHUB_DISABLE_LUXURY_VISION=1 downgrades luxury to default without affecting other values', () => {
  assert.equal(LUXURY_VISION_DISABLE_ENV, 'STUDYHUB_DISABLE_LUXURY_VISION');

  const disabledEnv = { STUDYHUB_DISABLE_LUXURY_VISION: '1' };
  assert.equal(isLuxuryVisionDisabled(disabledEnv), true);
  assert.equal(resolveEffectiveVisionMode('luxury', disabledEnv), 'default');
  assert.equal(resolveEffectiveVisionMode('default', disabledEnv), 'default');
  assert.equal(resolveEffectiveVisionMode('off', disabledEnv), 'off');
  assert.equal(resolveEffectiveVisionMode('bogus', disabledEnv), 'default');

  for (const enabledEnv of [{}, { STUDYHUB_DISABLE_LUXURY_VISION: '0' }, { STUDYHUB_DISABLE_LUXURY_VISION: '' }, { STUDYHUB_DISABLE_LUXURY_VISION: 'true' }, null]) {
    assert.equal(isLuxuryVisionDisabled(enabledEnv), false);
    assert.equal(resolveEffectiveVisionMode('luxury', enabledEnv), 'luxury');
    assert.equal(resolveEffectiveVisionMode('default', enabledEnv), 'default');
    assert.equal(resolveEffectiveVisionMode('off', enabledEnv), 'off');
    assert.equal(resolveEffectiveVisionMode('invalid', enabledEnv), 'default');
  }

  // Verify default process.env reading deterministically regardless of outer shell env ([C36]).
  const previousEnv = process.env[LUXURY_VISION_DISABLE_ENV];
  try {
    process.env[LUXURY_VISION_DISABLE_ENV] = '1';
    assert.equal(isLuxuryVisionDisabled(), true);
    assert.equal(resolveEffectiveVisionMode('luxury'), 'default');
    delete process.env[LUXURY_VISION_DISABLE_ENV];
    assert.equal(isLuxuryVisionDisabled(), false);
    assert.equal(resolveEffectiveVisionMode('luxury'), 'luxury');
  } finally {
    if (previousEnv === undefined) delete process.env[LUXURY_VISION_DISABLE_ENV];
    else process.env[LUXURY_VISION_DISABLE_ENV] = previousEnv;
  }
});
