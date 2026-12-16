import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { auditSource, auditTree } from '../scripts/test-audit.mjs';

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

test('the audit distinguishes Node test declarations from calls on an item named it', () => {
  const source = [
    "const commands = items.filter(it => it.id.startsWith('cmd:') && it.label.startsWith('/'));",
    "it('empty', () => { commands.map(it => it.label.trim()); });",
    "it.only('focused', () => { assert.equal(commands.length, 2); });",
    "it.skip('skipped', () => { assert.ok(commands.length); });",
    "test.todo('planned', () => { assert.ok(commands.length); });",
    "test('parent', async t => { await t.test('child', () => {}); });",
    "test.it('alias', () => {});",
    "test.expectFailure('expected', () => {});",
  ].join('\n');
  const report = auditSource('tests/commands.test.mjs', source);
  assert.deepEqual(report.titles.map(row => row.title), ['empty', 'focused', 'skipped', 'planned', 'parent', 'child', 'alias', 'expected']);
  assert.deepEqual(report.hits.filter(hit => hit.category === 5).map(hit => hit.line), [2, 6, 7, 8]);
  assert.deepEqual(report.hits.filter(hit => hit.category === 7).map(hit => hit.line), [4, 5]);
});
