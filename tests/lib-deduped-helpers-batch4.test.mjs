import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { sha256Json, shortSha1Json } from '../lib/shared/hash.js';
import { digest as audioRuntimeDigest, artifactName } from '../lib/audio-runtime-common.js';
import { objectSchema, say, written, formatRequestPrompt } from '../lib/contexts/generation/shared.js';
import { written as bookWritten, prompt as bookPrompt } from '../lib/contexts/generation/book/prompts.js';

const expectedSha256 = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const expectedShortSha1 = value => createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12);

test('sha256Json produces 64-char hex SHA-256 of JSON-serialized values with key-order sensitivity', () => {
  const samples = [
    { a: 1, b: 'two', nested: { flags: [true, false, null], count: 0 } },
    [1, 'a', { x: 2 }],
    'plain-string',
    42,
    true,
    false,
    null,
    {},
    [],
  ];
  for (const sample of samples) {
    const out = sha256Json(sample);
    assert.match(out, /^[0-9a-f]{64}$/);
    assert.equal(out, expectedSha256(sample));
  }
  assert.notEqual(sha256Json({ a: 1, b: 2 }), sha256Json({ b: 2, a: 1 }));
});

test('audio-runtime-common digest re-export matches sha256Json across value shapes', () => {
  const stepKey = { stage: 'transcribe', part: 2, options: ['zh', 'en'] };
  assert.equal(audioRuntimeDigest, sha256Json);
  assert.equal(audioRuntimeDigest(stepKey), expectedSha256(stepKey));
  assert.equal(artifactName(stepKey), `checkpoints/${expectedSha256(stepKey)}.json`);
});

test('shortSha1Json produces 12-char hex SHA-1 prefix of JSON-serialized values with key-order sensitivity', () => {
  const samples = [
    { version: 1, points: ['k1', 'k2'], nested: { ok: true } },
    ['book', 3, 'zh', ['c1']],
    'unit-key',
    0,
    false,
    null,
  ];
  for (const sample of samples) {
    const out = shortSha1Json(sample);
    assert.match(out, /^[0-9a-f]{12}$/);
    assert.equal(out, expectedShortSha1(sample));
  }
  assert.notEqual(shortSha1Json({ x: 1, y: 2 }), shortSha1Json({ y: 2, x: 1 }));
});

test('objectSchema defaults additionalProperties to true and merges extra overrides', () => {
  const basic = objectSchema({ title: { type: 'string' }, count: { type: 'integer' } });
  assert.deepEqual(basic, {
    type: 'object',
    additionalProperties: true,
    properties: { title: { type: 'string' }, count: { type: 'integer' } },
  });

  const strict = objectSchema(
    { id: { type: 'string' }, items: { type: 'array' } },
    { required: ['id'], additionalProperties: false },
  );
  assert.deepEqual(strict, {
    type: 'object',
    additionalProperties: false,
    properties: { id: { type: 'string' }, items: { type: 'array' } },
    required: ['id'],
  });

  const empty = objectSchema({});
  assert.deepEqual(empty, { type: 'object', additionalProperties: true, properties: {} });
});

test('say returns English only for exact "en" and falls back to Chinese otherwise', () => {
  assert.equal(say('en', '中文', 'English'), 'English');
  assert.equal(say('zh', '中文', 'English'), '中文');
  assert.equal(say('zh-CN', '中文', 'English'), '中文');
  assert.equal(say('EN', '中文', 'English'), '中文');
  assert.equal(say(undefined, '中文', 'English'), '中文');
  assert.equal(say(null, '中文', 'English'), '中文');
  assert.equal(say('', '中文', 'English'), '中文');
});

test('written returns "English" for "en" and "Simplified Chinese" for other inputs, matching book/prompts re-export', () => {
  assert.equal(written('en'), 'English');
  assert.equal(written('zh'), 'Simplified Chinese');
  assert.equal(written('zh-CN'), 'Simplified Chinese');
  assert.equal(written(undefined), 'Simplified Chinese');
  assert.equal(written(null), 'Simplified Chinese');
  assert.equal(bookWritten, written);
  assert.equal(bookWritten('en'), 'English');
  assert.equal(bookWritten('zh'), 'Simplified Chinese');
});

test('formatRequestPrompt formats 0, 1, and multiple rules with nested JSON request data and matches book/prompts re-export', () => {
  const nested = { course: 'CS101', items: [{ id: 'c1', tags: ['core'] }], empty: null };
  assert.equal(
    formatRequestPrompt([], nested),
    `\n\nREQUEST DATA:\n${JSON.stringify(nested)}`,
  );
  assert.equal(
    formatRequestPrompt(['Only use provided pages.'], nested),
    `Only use provided pages.\n\nREQUEST DATA:\n${JSON.stringify(nested)}`,
  );
  assert.equal(
    formatRequestPrompt(['Rule one.', 'Rule two.', 'Rule three.'], nested),
    `Rule one.\n- Rule two.\n- Rule three.\n\nREQUEST DATA:\n${JSON.stringify(nested)}`,
  );
  assert.equal(bookPrompt, formatRequestPrompt);
  assert.equal(
    bookPrompt(['First rule', 'Second rule'], { ok: true }),
    'First rule\n- Second rule\n\nREQUEST DATA:\n{"ok":true}',
  );
});
