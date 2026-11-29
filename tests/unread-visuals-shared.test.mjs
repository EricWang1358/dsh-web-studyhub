import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { VISUAL_ORDER, normalizePages, normalizeVisuals, activeVersion, isFigurePlaceholder } from '../lib/contexts/materials/unread-visuals.js';
import { loadUi } from './helpers/ui-module.mjs';

/* The unread-visuals rules (#1457) have one owner each: lib/contexts/materials/unread-visuals.js for the kinds, page lists, the current version and the
   figure marker; ui/unread-visuals.js for the names the screens and prompts give them. */

test('normalizePages keeps page numbers only, sorted, once', () => {
  assert.deepEqual(normalizePages([3, 1, 3, 0, -2, 2.5, '4', null, 2]), [1, 2, 3]);
  assert.deepEqual(normalizePages(undefined), []);
});

test('normalizeVisuals names the known kinds in VISUAL_ORDER, then any newer kind alphabetically', () => {
  assert.deepEqual(VISUAL_ORDER, ['image', 'chart', 'smartart', 'object']);
  assert.deepEqual(normalizeVisuals(['smartart', 'video', 'object', 'image', 'image', '', 3, 'audio', 'chart']), ['image', 'chart', 'smartart', 'object', 'audio', 'video']);
  assert.deepEqual(normalizeVisuals(null), []);
});

test('every kind the readers can report has a name, so no notice drops one silently', async () => {
  const { VISUAL_NAMES, namedVisuals } = await loadUi("export * from './ui/unread-visuals.js';");
  assert.deepEqual(Object.keys(VISUAL_NAMES), [...VISUAL_ORDER]);
  assert.deepEqual(namedVisuals(['object', 'image']), ['image', 'object']);
});

test('activeVersion is the current revision, else the newest; null without versions', () => {
  const versions = [{ revision: 'a' }, { revision: 'b' }, { revision: 'c' }];
  assert.equal(activeVersion({ currentRevision: 'b', versions }), versions[1]);
  assert.equal(activeVersion({ currentRevision: 'gone', versions }), versions[2]);
  assert.equal(activeVersion({ versions: [] }), null);
  assert.equal(activeVersion(null), null);
});

test('isFigurePlaceholder: a lone [Figure]/[图]/[图片] or doc: image block, nothing more', () => {
  for (const value of ['[Figure]', ' [图] ', '[图片]', '![](doc:img-1)', '![chart](doc:a/b.png)']) assert.equal(isFigurePlaceholder(value), true, value);
  for (const value of ['See [Figure] 2', '![x](https://e.com/a.png)', '', null, 3]) assert.equal(isFigurePlaceholder(value), false, String(value));
});

// Every source under lib/ and ui/; the built client bundles (lib/client.*.js) and vendored minified files are output, not sources.
const tracked = ['lib', 'ui'].flatMap(dir => readdirSync(dir, { recursive: true }).map(path => `${dir}/${String(path).replace(/\\/g, '/')}`))
  .filter(path => /\.(?:m?js|jsx)$/.test(path) && !/(?:^|\/)(?:node_modules|vendor)\/|^lib\/client\.|\.min\.js$/.test(path));

const copiesOf = (pattern, owner) => tracked.filter(path => path !== owner && pattern.test(readFileSync(path, 'utf8')));

test('the visual kind order is written once (lib/contexts/materials/unread-visuals.js)', () => {
  assert.deepEqual(copiesOf(/\[\s*'image',\s*'chart',\s*'smartart'\s*\]/, 'lib/contexts/materials/unread-visuals.js'), []);
});

test('the figure marker words are written once (lib/contexts/materials/unread-visuals.js)', () => {
  assert.deepEqual(copiesOf(/\(\?:Figure\|图\|图片\)/, 'lib/contexts/materials/unread-visuals.js'), []);
});

test('the current-version lookup is written once among the unread-visuals readers', () => {
  for (const path of ['lib/source-groups.js', 'lib/source-query.js'])
    assert.doesNotMatch(readFileSync(path, 'utf8'), /versions\.find\([^)]*currentRevision\)\s*\|\|\s*\w+\.versions\.at\(-1\)/, path);
});

test('the visual name table and the page-list format are written once (ui/unread-visuals.js)', () => {
  assert.deepEqual(copiesOf(/smartart:\s*'SmartArt 图形'/, 'ui/unread-visuals.js'), []);
  assert.deepEqual(copiesOf(/list\.slice\(0, 5\)\.join\(ui\('、'\)\)/, 'ui/unread-visuals.js'), []);
});
