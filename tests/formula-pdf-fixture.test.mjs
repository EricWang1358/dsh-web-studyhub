import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { openPdfDocument } from '../lib/documents.js';
import { buildFixtures, FORMULAS, makeFormulaPdf } from '../scripts/qa/formula-pdf-fixture.mjs';

async function assertPrintedFormulas(bytes, pages, density) {
  const loading = await openPdfDocument(bytes);
  try {
    const doc = await loading.promise;
    assert.equal(doc.numPages, pages);
    for (const number of [1, pages / 2, pages]) {
      const page = await doc.getPage(number);
      const text = await page.getTextContent();
      const printed = text.items.map(item => item.str).filter(line => line && line.startsWith('$'));
      const expected = Array.from({ length: density }, (_, index) => FORMULAS[index % FORMULAS.length]);
      assert.deepEqual(printed, expected, 'formula text on page ' + number);
      page.cleanup();
    }
  } finally {
    await loading.destroy();
  }
}

test('formula PDF generation is deterministic and supports the high-density setting', async () => {
  const pdf = await makeFormulaPdf(20, 20);
  const opened = await PDFDocument.load(pdf, { updateMetadata: false });
  assert.equal(opened.getCreationDate(), undefined);
  assert.equal(opened.getModificationDate(), undefined);
  assert.deepEqual(await makeFormulaPdf(20, 20), pdf);
  await assertPrintedFormulas(pdf, 20, 20);
});

test('20/100/200-page fixture files match their checksums and printed formula counts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'formula-fixture-build-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { manifestPath, results } = await buildFixtures(root);
  assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')), results);
  assert.deepEqual(results.map(row => row.pages), [20, 100, 200]);
  for (const row of results) {
    const bytes = await readFile(row.path);
    assert.equal(row.formulasPerPage, 10);
    assert.equal(row.formulas, row.pages * 10);
    assert.equal(row.bytes, bytes.length);
    assert.equal(row.sha256, createHash('sha256').update(bytes).digest('hex'));
    await assertPrintedFormulas(bytes, row.pages, 10);
  }
});
