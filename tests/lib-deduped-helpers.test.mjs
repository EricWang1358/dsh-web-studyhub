/* Behavior tests for deduplicated shared helpers (#2004): fail, codedError, clamp (lib/util.js),
   clipLine (lib/course-book-ai-text.js), parseJsonObject and cleanText (lib/generation.js),
   and clipJevText (lib/jev-messages.js), plus real caller integration paths. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fail, codedError, clamp } from '../lib/util.js';
import { clipLine } from '../lib/course-book-ai-text.js';
import { parseJsonObject, cleanText } from '../lib/generation.js';
import { clipJevText } from '../lib/jev-messages.js';
import { aiBlockAction } from '../lib/course-book-ai.js';
import { coursePlan } from '../lib/course-plan.js';
import { unreadable, saveInvalid } from '../lib/contexts/generation/blueprint/jobs/failures.js';
import { CONFUSABLE_LIMITS, normalizeConfusables } from '../lib/course-book-confusables.js';
import { readMerge } from '../lib/contexts/generation/blueprint/read.js';
import { readMap } from '../lib/contexts/generation/outline/read.js';
import { buildLevelRequest } from '../lib/jev-levels.js';
import { transcribeTimeoutMs, uploadTimeoutMs } from '../lib/gemini.js';

test('fail throws an Error instance with the exact message and code', () => {
  assert.throws(
    () => fail('这门课还没有复习全书 / No review book', 'course-book-missing'),
    error => error instanceof Error && error.message === '这门课还没有复习全书 / No review book' && error.code === 'course-book-missing',
  );
  assert.throws(
    () => fail('', 'empty-msg'),
    error => error instanceof Error && error.message === '' && error.code === 'empty-msg',
  );
});

test('codedError returns an Error with code and attaches cause only when truthy', () => {
  const root = new Error('disk full');
  const withCause = codedError('save-failed', 'Could not save', root);
  assert.ok(withCause instanceof Error);
  assert.equal(withCause.code, 'save-failed');
  assert.equal(withCause.message, 'Could not save');
  assert.equal(withCause.cause, root);

  const objectCause = codedError('bad-input', 'Invalid', { field: 'title' });
  assert.deepEqual(objectCause.cause, { field: 'title' });

  for (const falsy of [undefined, null, '', 0, false]) {
    const err = codedError('no-cause', 'Plain failure', falsy);
    assert.ok(err instanceof Error);
    assert.equal(err.code, 'no-cause');
    assert.equal(err.message, 'Plain failure');
    assert.equal('cause' in err, false);
    assert.equal(err.cause, undefined);
  }
});

test('clamp bounds numbers inclusively and propagates NaN identically to Math.min/Math.max', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(0, 0, 10), 0);
  assert.equal(clamp(10, 0, 10), 10);
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(clamp(25, 0, 10), 10);
  assert.equal(clamp(-5, -10, -2), -5);
  assert.equal(clamp(-1, -10, -2), -2);
  assert.equal(clamp(-20, -10, -2), -10);
  assert.equal(clamp(3.5, 1.25, 4.75), 3.5);
  assert.equal(clamp(7, 5, 5), 5);
  assert.equal(clamp(-Infinity, 0, 10), 0);
  assert.equal(clamp(Infinity, 0, 10), 10);
  assert.ok(Number.isNaN(clamp(Number.NaN, 0, 10)));
  assert.ok(Number.isNaN(clamp(5, Number.NaN, 10)));
  assert.ok(Number.isNaN(clamp(5, 0, Number.NaN)));
});

test('clipLine accepts strings only, collapses whitespace, and truncates with trimmed ellipsis', () => {
  for (const nonString of [null, undefined, 0, 42, true, false, {}, ['a']]) {
    assert.equal(clipLine(nonString, 20), '');
  }
  assert.equal(clipLine('  hello \n\t  world  ', 20), 'hello world');
  assert.equal(clipLine('exact', 5), 'exact');
  assert.equal(clipLine('abc def', 5), 'abc…');
  assert.equal(clipLine('abcdef', 5), 'abcd…');
  assert.equal(clipLine('   第一行\n\t第二行   ', 5), '第一行…');
  assert.equal(clipLine('abc', 1), '…');
  assert.equal(clipLine('a', 1), 'a');
  assert.equal(clipLine('abc', 0), '');
  assert.equal(clipLine('  full   line  '), 'full line');
});

test('parseJsonObject parses plain JSON objects including fenced/repaired text and returns null otherwise', () => {
  assert.deepEqual(parseJsonObject('{"a":1,"b":"ok"}'), { a: 1, b: 'ok' });
  assert.deepEqual(parseJsonObject('```json\n{"title":"图论","count":3}\n```'), { title: '图论', count: 3 });
  assert.deepEqual(parseJsonObject('Here is the result:\n{"items":["x"]}\nThanks.'), { items: ['x'] });
  assert.deepEqual(parseJsonObject(String.raw`{"formula":"\alpha + \lambda"}`), { formula: String.raw`\alpha + \lambda` });

  for (const nonObject of ['[]', '[1,2]', 'null', 'true', 'false', '123', '"text"', '', '   ', 'not json', '{"unclosed":', null, undefined, 42]) {
    assert.equal(parseJsonObject(nonObject), null);
  }
});

test('cleanText rejects non-strings, collapses whitespace, and slices to max without ellipsis', () => {
  for (const nonString of [null, undefined, 0, 123, true, false, {}, ['x']]) {
    assert.equal(cleanText(nonString, 20), '');
  }
  assert.equal(cleanText('  hello \r\n\t world  ', 20), 'hello world');
  assert.equal(cleanText('  hello   world  ', 5), 'hello');
  assert.equal(cleanText('  第一段\n\t第二段  ', 5), '第一段 第');
  assert.equal(cleanText('abcdef', 1), 'a');
  assert.equal(cleanText('abcdef', 0), '');
  assert.equal(cleanText('  keep   all  '), 'keep all');
});

test('clipJevText coerces numbers and booleans, maps nullish to empty, collapses whitespace, and slices', () => {
  assert.equal(clipJevText(null, 20), '');
  assert.equal(clipJevText(undefined, 20), '');
  assert.equal(clipJevText(0, 10), '0');
  assert.equal(clipJevText(42, 10), '42');
  assert.equal(clipJevText(true, 10), 'true');
  assert.equal(clipJevText(false, 3), 'fal');
  assert.equal(clipJevText('  Jev \n\t  信号  ', 6), 'Jev 信号');
  assert.equal(clipJevText('abcdef', 1), 'a');
  assert.equal(clipJevText('abcdef', 0), '');
  assert.equal(clipJevText('  keep   all  '), 'keep all');
});

test('caller integration paths preserve coded failures, clipping, parsing, and clamping behavior', () => {
  assert.throws(
    () => aiBlockAction({}, { action: 'invalid' }),
    error => error instanceof Error && error.code === 'course-book-action-invalid',
  );
  assert.throws(
    () => coursePlan({}, { date: '2026/01/01' }),
    error => error instanceof Error && error.code === 'course-plan-date',
  );

  const rawCause = new Error('write failed');
  const bpErr = saveInvalid({ language: 'en' }, rawCause);
  assert.equal(bpErr.code, 'blueprint-save-invalid');
  assert.equal(bpErr.cause, rawCause);
  const bpUnreadable = unreadable({ language: 'en' }, 'slides 1-4');
  assert.equal(bpUnreadable.code, 'blueprint-window-unreadable');
  assert.equal('cause' in bpUnreadable, false);

  const longCell = `${'A'.repeat(CONFUSABLE_LIMITS.cellChars)}   extra`;
  const [pair] = normalizeConfusables(
    [{ items: ['i00000000001', 'i00000000002'], print: '0'.repeat(16), rows: [{ aspect: 'what', cells: [longCell, '  short \n cell  '] }] }],
    { isItem: () => true },
  );
  assert.equal(pair.rows[0].cells[0].length, CONFUSABLE_LIMITS.cellChars);
  assert.ok(pair.rows[0].cells[0].endsWith('…'));
  assert.equal(pair.rows[0].cells[1], 'short cell');

  assert.equal(readMerge('[]'), null);
  assert.deepEqual(readMerge('{"groups":[{"id":"g1"}]}'), { groups: [{ id: 'g1' }] });
  assert.deepEqual(
    readMap('{"points":[{"title":"  A \n B  ","intro":123,"ids":["p1"]}]}'),
    { points: [{ title: 'A B', intro: '', ids: ['p1'] }] },
  );

  const levelReq = buildLevelRequest({
    kind: 'quiz',
    prompt: '  What \n is X?  ',
    options: [{ text: '  Opt A  ' }, { text: 42 }],
    answer: '  Opt A  ',
  });
  assert.deepEqual(levelReq.state.options, ['Opt A', '42']);
  assert.equal(levelReq.state.answer, 'Opt A');

  assert.equal(transcribeTimeoutMs(10), 300_000);
  assert.equal(transcribeTimeoutMs(100_000), 1_800_000);
  assert.equal(uploadTimeoutMs(0), 120_000);
});
