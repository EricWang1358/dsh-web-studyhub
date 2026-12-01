import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { leavesOf } from '../lib/course-book-card-numbers.js';
import * as courseTree from '../lib/course-tree.js';
import * as reviewIntegrity from '../lib/review-integrity.js';
import { answerCardBasis } from '../lib/answer-card.js';
import { computeCoachSpecVersion } from '../lib/exam-coach.js';
import { computeRequirementsDigest } from '../lib/generation-modules.js';
import { localDate } from '../lib/board-model.js';
import { dayOf as coachDayOf } from '../lib/coach-daily.js';
import { iso as jobIso } from '../lib/jobs/lifecycle/shared.js';
import * as materialsContracts from '../lib/contexts/materials/contracts.js';
import { annotationSchemas } from '../lib/contexts/materials/annotation-contracts.js';
import { markSchemas } from '../lib/contexts/materials/mark-contracts.js';
import { readingSchemas } from '../lib/contexts/materials/reading-contracts.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const readLib = (relPath) => readFileSync(join(ROOT, relPath), 'utf8');

test('Group 1 (leavesOf): extracts leaf nodes in reading order across edge cases', () => {
  assert.deepEqual(leavesOf(null), []);
  assert.deepEqual(leavesOf(undefined), []);
  assert.deepEqual(leavesOf([]), []);
  const tree = [
    { hid: 'h1', leaf: false, children: [
      { hid: 'h2', leaf: true },
      { hid: 'h3', leaf: false, children: [{ hid: 'h4', leaf: true }] },
    ] },
    { hid: 'h5', leaf: false, children: [] },
    { hid: 'h6', leaf: true },
  ];
  assert.deepEqual(leavesOf(tree).map((n) => n.hid), ['h2', 'h4', 'h6']);
});

test('Group 2 (squash): exported from course-tree and normalizes whitespace/unicode/empty inputs', () => {
  assert.equal(typeof courseTree.squash, 'function', 'lib/course-tree.js must export squash');
  const { squash } = courseTree;
  assert.equal(squash(null), '');
  assert.equal(squash(undefined), '');
  assert.equal(squash(''), '');
  assert.equal(squash('   \t\n\u00a0  '), '');
  assert.equal(squash('  hello\t\n  world \u3000 中文  '), 'hello world 中文');
  assert.equal(squash(42), '42');
  assert.equal(squash(false), 'false');
});

test('Group 3 (canonical): exported from review-integrity and handles key ordering, undefined, null, arrays, non-plain objects', () => {
  assert.equal(typeof reviewIntegrity.canonical, 'function', 'lib/review-integrity.js must export canonical');
  const { canonical } = reviewIntegrity;

  assert.equal(canonical(null), null);
  assert.equal(canonical(undefined), undefined);
  assert.equal(canonical('abc'), 'abc');
  assert.equal(canonical(0), 0);

  const sorted = canonical({ z: 1, a: { d: 4, c: 3 }, m: [{ y: 2, x: 1 }] });
  assert.deepEqual(Object.keys(sorted), ['a', 'm', 'z']);
  assert.deepEqual(Object.keys(sorted.a), ['c', 'd']);
  assert.deepEqual(Object.keys(sorted.m[0]), ['x', 'y']);

  // undefined object properties are omitted; array elements remain positional
  const withUndef = canonical({ b: 2, a: undefined, c: { inner: undefined, ok: true } });
  assert.deepEqual(withUndef, { b: 2, c: { ok: true } });
  assert.equal('a' in withUndef, false);
  assert.equal(JSON.stringify(canonical([1, undefined, { b: 1, a: undefined }])), '[1,null,{"b":1}]');

  // null-prototype object and Date (non-plain object with no own enumerable keys)
  const nullProto = Object.assign(Object.create(null), { b: 1, a: 2 });
  assert.deepEqual(Object.keys(canonical(nullProto)), ['a', 'b']);
  assert.deepEqual(canonical(new Date(0)), {});

  // Cross-module digest parity with different key insertion orders
  const cardA = { kind: 'open', prompt: 'Q?', answer: 'A', marks: 10, rubric: 'R', rubricCriteria: ['c1'] };
  const cardB = { rubricCriteria: ['c1'], rubric: 'R', marks: 10, answer: 'A', prompt: 'Q?', kind: 'open' };
  assert.equal(reviewIntegrity.reviewedCardFingerprint(cardA), reviewIntegrity.reviewedCardFingerprint(cardB));
  assert.equal(answerCardBasis(cardA), answerCardBasis(cardB));
  assert.equal(
    computeCoachSpecVersion({ taskFamilies: [{ id: 'f1', primaryFormat: 'open' }], extra: undefined }),
    computeCoachSpecVersion({ taskFamilies: [{ primaryFormat: 'open', id: 'f1' }] }),
  );
  assert.equal(
    computeRequirementsDigest({ kind: 'quiz', constraints: { b: 2, a: 1, unused: undefined } }).digest,
    computeRequirementsDigest({ constraints: { a: 1, b: 2 }, kind: 'quiz' }).digest,
  );
});

test('Group 4 (localDate): accepts Date, timestamp ms, ISO string, or default today', () => {
  const pad2 = (n) => String(n).padStart(2, '0');
  const expectedLocal = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

  const sample = new Date(2026, 0, 5, 23, 59, 59); // Jan 5 local time
  assert.equal(localDate(sample), '2026-01-05');
  assert.equal(localDate(sample.getTime()), '2026-01-05');
  assert.equal(localDate(sample.toISOString()), expectedLocal(sample));
  const before = expectedLocal(new Date());
  const today = localDate();
  const after = expectedLocal(new Date());
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(today === before || today === after, `expected ${today} to match ${before} or ${after}`);

  // coach-daily dayOf stays exported and accepts timestamps/ISO strings/Dates
  assert.equal(coachDayOf(sample.getTime()), '2026-01-05');
  assert.equal(coachDayOf(sample), '2026-01-05');
});

test('Group 5 (materials contracts & iso): shared schema helpers and iso() timestamps', () => {
  assert.equal(typeof materialsContracts.object, 'function', 'materials/contracts.js must export object');
  assert.ok(materialsContracts.identity && typeof materialsContracts.identity === 'object', 'materials/contracts.js must export identity');
  assert.deepEqual(materialsContracts.text, { type: 'string' });
  assert.deepEqual(materialsContracts.object({ a: materialsContracts.text }), {
    type: 'object',
    additionalProperties: true,
    properties: { a: { type: 'string' } },
  });
  assert.deepEqual(Object.keys(materialsContracts.identity), ['id', 'documentId', 'sourceId', 'revision']);

  // Sibling schema shapes stay intact
  assert.deepEqual(annotationSchemas['materials.annotation.list'].input.properties.selection.properties.start, { type: 'integer' });
  assert.deepEqual(markSchemas['materials.marks.list'].input.properties.revision, { type: 'string' });
  assert.deepEqual(readingSchemas['materials.reading.get'].input.properties.chapters.items.properties.startPage, { type: 'integer' });

  const isoRe = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  assert.match(jobIso(), isoRe);
  assert.equal(typeof materialsContracts.iso, 'function', 'materials/contracts.js must export iso');
  assert.match(materialsContracts.iso(), isoRe);
});

test('No duplicate local definitions remain in converged files', () => {
  const noLocalLeavesOf = [
    'lib/book-flip.js',
    'lib/course-book-card-index.js',
    'lib/course-book-files.js',
    'lib/course-book-lookup.js',
  ];
  for (const file of noLocalLeavesOf) {
    assert.doesNotMatch(readLib(file), /^(?:const|function)\s+leavesOf\b/m, `${file} must reuse leavesOf`);
  }

  const noLocalSquash = [
    'lib/book-flip.js',
    'lib/book-footnotes.js',
    'lib/course-book-ai-anchor.js',
    'lib/course-book-cards.js',
    'lib/course-book-export.js',
    'lib/course-book-lookup.js',
  ];
  for (const file of noLocalSquash) {
    assert.doesNotMatch(readLib(file), /^(?:const|function)\s+squash\b/m, `${file} must reuse squash`);
  }
  assert.doesNotMatch(
    readLib('lib/companion/book-active-compile.js'),
    /^const\s+clean\s*=\s*value\s*=>\s*String\(value\s*\?\?\s*''\)\.replace\(/m,
    'lib/companion/book-active-compile.js must reuse squash',
  );

  const noLocalCanonical = ['lib/answer-card.js', 'lib/exam-coach.js', 'lib/generation-modules.js'];
  for (const file of noLocalCanonical) {
    assert.doesNotMatch(readLib(file), /^(?:const|function)\s+canonical\b/m, `${file} must reuse canonical`);
  }

  const noLocalDate = ['lib/jev-usage.js', 'lib/model-usage.js', 'lib/course-method-schedule.js', 'lib/exam-alignment.js'];
  for (const file of noLocalDate) {
    assert.doesNotMatch(readLib(file), /^(?:const|function)\s+localDate\b/m, `${file} must reuse board-model localDate`);
  }
  assert.doesNotMatch(readLib('lib/coach-daily.js'), /getFullYear\(\)/, 'lib/coach-daily.js must delegate dayOf to board-model localDate');

  for (const file of [
    'lib/contexts/materials/annotation-contracts.js',
    'lib/contexts/materials/mark-contracts.js',
    'lib/contexts/materials/reading-contracts.js',
  ]) {
    const src = readLib(file);
    assert.doesNotMatch(src, /^const\s+object\s*=/m, `${file} must reuse object from contracts.js`);
    assert.doesNotMatch(src, /^const\s+identity\s*=/m, `${file} must reuse identity from contracts.js`);
    assert.doesNotMatch(src, /^const\s+text\s*=/m, `${file} must reuse text from contracts.js`);
  }

  for (const file of [
    'lib/job-parallel.js',
    'lib/jobs/gateway.js',
    'lib/contexts/materials/annotation-operations.js',
    'lib/contexts/materials/classify-jobs.js',
    'lib/contexts/materials/translation-operations.js',
    'lib/contexts/materials/mark-operations.js',
    'lib/contexts/materials/reading-operations.js',
  ]) {
    assert.doesNotMatch(readLib(file), /^const\s+iso\s*=/m, `${file} must reuse shared iso`);
  }
});
