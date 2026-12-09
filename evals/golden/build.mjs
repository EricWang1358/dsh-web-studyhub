import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageFor } from './coordinates.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)));
const sourcesPath = join(root, 'sources.json');
const targetsPath = join(root, 'targets.json');

const formulaTargets = new Map([
  ['math-limit', new Set([6])],
  ['math-pythagorean-theorem', new Set([3])],
  ['computer-binary-search', new Set([6])],
  ['physics-ohms-law', new Set([2, 3, 9])],
]);

const tableTargets = new Map([
  ['computer-big-o-notation', new Set([10])],
]);

const manifest = JSON.parse(await readFile(sourcesPath, 'utf8'));
const targets = [];

for (const source of manifest.sources) {
  const sourcePath = join(root, source.file);
  const bytes = await readFile(sourcePath);
  const text = bytes.toString('utf8');
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length !== 11 || lines.some((line) => line.length === 0)) {
    throw new Error(`${source.id}: expected 11 nonempty lines`);
  }

  source.sha256 = createHash('sha256').update(bytes).digest('hex');
  source.charCount = text.length;
  source.pageBreaks = [lines.slice(0, source.pageBreakAfterLine).join('\n').length + 1];

  const lineStarts = [];
  let cursor = 0;
  for (const line of lines) {
    lineStarts.push(cursor);
    cursor += line.length + 1;
  }

  const makeTarget = (ordinal, startLine, endLine, eligible, evidence = []) => {
    const charStart = lineStarts[startLine - 1];
    const charEnd = endLine === lines.length
      ? text.length
      : lineStarts[endLine] - 1;
    const targetText = text.slice(charStart, charEnd);
    const pageBreaks = source.pageBreaks;
    const page = pageFor(pageBreaks, charStart);
    const pageEnd = pageFor(pageBreaks, charEnd - 1);

    targets.push({
      id: `${source.id}-${String(ordinal).padStart(3, '0')}`,
      sourceId: source.id,
      page,
      pageEnd,
      charStart,
      charEnd,
      text: targetText,
      eligible,
      evidence,
    });
  };

  for (const line of [1, 2, 3, 4]) {
    const evidence = [];
    if (formulaTargets.get(source.id)?.has(line)) evidence.push('formula');
    if (tableTargets.get(source.id)?.has(line)) evidence.push('table');
    makeTarget(line, line, line, true, evidence);
  }

  const crossEvidence = ['crossPage'];
  if (formulaTargets.get(source.id)?.has(6)) crossEvidence.push('formula');
  makeTarget(5, 5, 6, true, crossEvidence);

  for (const line of [7, 8, 9, 10]) {
    const evidence = [];
    if (formulaTargets.get(source.id)?.has(line)) evidence.push('formula');
    if (tableTargets.get(source.id)?.has(line)) evidence.push('table');
    makeTarget(line - 1, line, line, true, evidence);
  }

  makeTarget(10, 11, 11, false, ['negative']);
}

await writeFile(sourcesPath, `${JSON.stringify(manifest, null, 2)}\n`);
await writeFile(targetsPath, `${JSON.stringify({ version: 1, offsetUnit: 'UTF-16 code unit', targets }, null, 2)}\n`);
