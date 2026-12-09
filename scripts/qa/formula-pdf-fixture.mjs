/* Generate deterministic formula-heavy PDFs for #2512-A1.
   The files are not committed; the script writes them on demand and records page count, formula count, and SHA-256. */
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export const FORMULAS = [
  '$a^2 + b^2 = c^2$',
  '$\\int_0^1 x^2\\,dx = \\frac{1}{3}$',
  '$\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}$',
  '$e^{i\\pi} + 1 = 0$',
  '$\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}$',
  '$F = ma$',
  '$PV = nRT$',
  '$\\log_b xy = \\log_b x + \\log_b y$',
  '$\\sin^2\\theta + \\cos^2\\theta = 1$',
  '$\\binom{n}{k} = \\frac{n!}{k!(n-k)!}$',
];

export async function makeFormulaPdf(pages, formulasPerPage = 10) {
  if (!Number.isInteger(pages) || pages < 1) throw new Error('pages must be a positive integer');
  if (!Number.isInteger(formulasPerPage) || formulasPerPage < 10 || formulasPerPage > 20) {
    throw new Error('formulasPerPage must be between 10 and 20');
  }
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const rowSpacing = Math.min(60, 620 / (formulasPerPage - 1));
  for (let page = 1; page <= pages; page += 1) {
    const sheet = doc.addPage([612, 792]);
    sheet.drawText(`Formula fixture page ${page} of ${pages}`, { x: 50, y: 730, size: 18, font });
    sheet.drawText(`Density target: ${formulasPerPage} formulas per page`, { x: 50, y: 710, size: 10, font });
    for (let index = 0; index < formulasPerPage; index += 1) {
      const formula = FORMULAS[index % FORMULAS.length];
      const y = 670 - index * rowSpacing;
      sheet.drawText(formula, { x: 50, y, size: 12, font });
    }
  }
  return Buffer.from(await doc.save());
}

export async function buildFixtures(outDir = join(ROOT, 'output/formula-fixture')) {
  await mkdir(outDir, { recursive: true });
  const targets = [20, 100, 200];
  const results = [];
  for (const pages of targets) {
    const bytes = await makeFormulaPdf(pages, 10);
    const path = join(outDir, `formulas-${pages}.pdf`);
    await writeFile(path, bytes);
    results.push({
      path,
      pages,
      formulasPerPage: 10,
      formulas: pages * 10,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
    });
  }
  const manifestPath = join(outDir, 'manifest.json');
  await writeFile(manifestPath, `${JSON.stringify(results, null, 2)}\n`);
  return { manifestPath, results };
}

export function fixtureSummary(results) {
  return results.map((row) => `${row.path}: ${row.pages} pages, ${row.formulas} formulas, SHA-256 ${row.sha256}`).join('\n');
}

const invoked = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const root = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'output/formula-fixture');
  const { results } = await buildFixtures(root);
  console.log(fixtureSummary(results));
}
