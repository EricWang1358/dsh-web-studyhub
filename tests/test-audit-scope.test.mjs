import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { auditTree } from '../scripts/test-audit.mjs';

test('the audit finds package tests alongside non-JavaScript suites and ignores generated copies', async t => {
  const root = await mkdtemp(join(tmpdir(), 'test-audit-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const testPath = 'packages/spring/src/test/resources/history.test.mjs';
  const fixture = [
    'const fakeBackend = () => ({ knownField: 1, inventedField: 2 });',
    "test('reads a row', () => { assert.equal(fakeBackend().knownField, 1); });",
  ].join('\n');
  await Promise.all(Object.entries({
    'packages/spring/src/main/resources/history.mjs': 'export const realBackend = () => ({ knownField: 1 });',
    [testPath]: fixture,
    'packages/spring/target/test-classes/history.test.mjs': fixture,
    'packages/spring/dist/history.test.mjs': fixture,
    'tests/fixtures/history.test.mjs': fixture,
  }).map(async ([path, source]) => {
    const absolutePath = join(root, path);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, source);
  }));

  const report = auditTree(root);
  assert.equal(report.scanned.testFiles, 1);
  assert.deepEqual(report.files.flatMap(({ hits }) => hits.map(({ category, file, line }) => ({ category, file, line }))), [
    { category: 2, file: testPath, line: 1 },
  ]);
  assert.match(report.files[0].hits[0].message, /inventedField/);
  assert.doesNotMatch(report.files[0].hits[0].message, /knownField/);
});
