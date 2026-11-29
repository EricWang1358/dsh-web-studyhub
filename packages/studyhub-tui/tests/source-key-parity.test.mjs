// The TUI copies lib/source-groups.js's item-key rule (it may not import lib/ statically). This pins the two together:
// node --test tests/source-key-parity.test.mjs   (#1455: a synced PDF keeps pdf:<first hash>, damaged stored keys heal)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tsImport } from 'tsx/esm/api';
import { canonicalSourceItemKey as libCanonical, sourceItemKey as libKey } from '../../../lib/source-groups.js';

const helpers = await tsImport('../src/views/sources/source-helpers.ts', import.meta.url);
const { sourceGroupKey, canonicalSourceItemKey, groupSourcesFromSnapshot, materialFoldersFromSnapshot, pinnedKeysFromSnapshot } = helpers;

const H1 = 'a'.repeat(64);
const H2 = 'b'.repeat(64);
const HC = 'c'.repeat(64);

const page = (n, { hash = H1, materialId, id } = {}) => ({
  id: id || `pdf-${hash}-text2-p${n}`,
  title: `Lecture.pdf · p.${n}`,
  text: `Page ${n} memory paging.`,
  createdAt: '2026-10-02T08:00:00.000Z',
  courses: ['OS'],
  document: { id: hash, ...(materialId ? { materialId } : {}), filename: 'Lecture.pdf', page: n, totalPages: 2, extractionVersion: 2, format: 'pdf' },
});

const FIXTURES = {
  fresh: page(1, { hash: H1, materialId: `document-${H1}-pdf` }),
  synced: page(1, { hash: H2, materialId: `document-${H1}-pdf` }),
  legacySynced: page(1, { hash: H2, materialId: `legacy-${H1}` }),
  convertedJson: page(1, { hash: HC, materialId: `document-${HC}-json` }),
  convertedMdSynced: page(1, { hash: H2, materialId: `document-${HC}-md` }),
  convertedTxtSynced: page(1, { hash: H2, materialId: `document-${HC}-txt` }),
  sameBytesOwnerA: page(1, { hash: H2, materialId: `document-${H1}-pdf`, id: 'ownerA-p1' }),
  sameBytesOwnerB: page(1, { hash: H2, materialId: `document-${H2}-pdf`, id: 'ownerB-p1' }),
  unknownMaterialId: page(1, { hash: H2, materialId: 'custom-material' }),
  noMaterialId: page(1, { hash: H2 }),
};

test('TUI sourceGroupKey equals lib sourceItemKey on fresh, synced, legacy, converted and same-bytes fixtures', () => {
  for (const [name, source] of Object.entries(FIXTURES)) {
    assert.equal(sourceGroupKey(source), libKey(source), name);
  }
  assert.equal(sourceGroupKey(FIXTURES.synced), `pdf:${H1}`, 'a synced PDF keeps the key of its first import');
  assert.equal(sourceGroupKey(FIXTURES.legacySynced), `pdf:${H1}`);
  assert.equal(sourceGroupKey(FIXTURES.convertedMdSynced), `pdf:document-${HC}-md:${HC}`);
  assert.notEqual(sourceGroupKey(FIXTURES.sameBytesOwnerA), sourceGroupKey(FIXTURES.sameBytesOwnerB), 'same bytes, different owners stay apart');
});

test('TUI canonicalSourceItemKey equals lib canonicalSourceItemKey', () => {
  const keys = [
    `pdf:document-${H1}-pdf:${H2}`, `pdf:document-${H1}-pdf:${H2}#0`, `pdf:document-${H1}-pdf:${H2}#rest`,
    `pdf:document-${H1}-pdf:${H2}@s0-5`, `pdf:document-${H1}-pdf:${H2}@c10-200`, `pdf:document-${H1}-pdf:${H2}~1`,
    `pdf:document-${H1}-pdf`, `pdf:legacy-${H1}`, `pdf:legacy-${H1}:${H2}#2`,
    `pdf:document-${HC}-json:${H2}`, `pdf:document-${HC}-md:${H2}#4`, `pdf:document-${HC}-txt:${HC}`,
    `pdf:${H1}`, `pdf:${H1}#0`, 'source:s1', 'audio:b1', `doc:document-${H1}-md`, 'pdf:document-l2', '',
  ];
  for (const key of keys) assert.equal(canonicalSourceItemKey(key), libCanonical(key), key);
  assert.equal(canonicalSourceItemKey(`pdf:document-${H1}-pdf:${H2}`), `pdf:${H1}`);
});

test('a synced PDF with damaged stored pin and folder keys is pinned and in its folder in the TUI', () => {
  const damaged = `pdf:document-${H1}-pdf:${H2}`;
  const snapshot = {
    sources: [page(1, { hash: H2, materialId: `document-${H1}-pdf` }), page(2, { hash: H2, materialId: `document-${H1}-pdf` })],
    settings: { materialPins: [damaged, `${damaged}`], materialFolders: { folders: ['OS notes'], items: { [damaged]: 'OS notes' } } },
  };
  assert.deepEqual(pinnedKeysFromSnapshot(snapshot), [`pdf:${H1}`], 'damaged pin heals and de-duplicates');
  assert.deepEqual(materialFoldersFromSnapshot(snapshot).items, { [`pdf:${H1}`]: 'OS notes' });
  const groups = groupSourcesFromSnapshot(snapshot);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, `pdf:${H1}`);
  assert.equal(groups[0].pinned, true);
  assert.equal(groups[0].folder, 'OS notes');
  assert.equal(groups[0].pageCount, 2);
});

test('a canonical stored key still wins over a damaged duplicate for the same item', () => {
  const damaged = `pdf:document-${H1}-pdf:${H2}`;
  const snapshot = {
    sources: [page(1, { hash: H2, materialId: `document-${H1}-pdf` })],
    settings: { materialFolders: { folders: ['A', 'B'], items: { [damaged]: 'A', [`pdf:${H1}`]: 'B' } } },
  };
  assert.equal(materialFoldersFromSnapshot(snapshot).items[`pdf:${H1}`], 'B');
  assert.equal(groupSourcesFromSnapshot(snapshot)[0].folder, 'B');
  // The other order too: the canonical key is stored first and the damaged copy after it, so assigning in order alone would give 'A'.
  const reversed = { ...snapshot, settings: { materialFolders: { folders: ['A', 'B'], items: { [`pdf:${H1}`]: 'B', [damaged]: 'A' } } } };
  assert.equal(materialFoldersFromSnapshot(reversed).items[`pdf:${H1}`], 'B');
  assert.equal(groupSourcesFromSnapshot(reversed)[0].folder, 'B');
});
