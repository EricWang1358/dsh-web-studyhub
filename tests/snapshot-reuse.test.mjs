import test from 'node:test';
import assert from 'node:assert/strict';
import { groupSourcesByDocument } from '../lib/source-groups.js';
import { inputFingerprint } from '../lib/exam-point-list.js';

/* 后台写入后页面刷新仍要卡. Every write makes the panel ask for the page data again, and building it groups the library's pages into documents
   several times, each time reading every character of every page for the documents' fingerprints. A document whose pages did not change
   must not be read again. Counted, never timed: the fingerprint reads its text one code unit at a time. */

const page = (doc, number, text) => ({ id: `${doc}-p${number}`, title: `${doc} p${number}`, text,
  document: Object.freeze({ id: doc, materialId: doc, format: 'pdf', page: number, totalPages: 2, extractionVersion: 2 }) });
const library = () => ['alpha', 'beta'].flatMap(doc => [1, 2].map(number => page(doc, number, `${doc.toUpperCase()}-MARK page ${number} 内容`.repeat(40))));

/** How many reads of a text holding `marker` happen while `work` runs: one per code unit, or one per walk over the whole string. Both ways of
 * reading it are counted, so the test does not depend on which one the fingerprint uses. */
function readsOf(marker, work) {
  const { charCodeAt } = String.prototype, iterate = String.prototype[Symbol.iterator];
  let count = 0;
  const note = (text) => { if (text.length > 100 && text.includes(marker)) count++; };
  String.prototype.charCodeAt = function (index) { note(this); return charCodeAt.call(this, index); };
  String.prototype[Symbol.iterator] = function () { note(this); return iterate.call(this); };
  try { return { result: work(), count }; } finally { String.prototype.charCodeAt = charCodeAt; String.prototype[Symbol.iterator] = iterate; }
}
const printOf = (items, key) => items.find(item => item.key === `pdf:${key}`).textPrint;

test('grouping the same pages again reads no text, also through fresh copies of the records', () => {
  const sources = library();
  const first = groupSourcesByDocument(sources);
  // The page data hands the grouping new objects every time (courses and dates are added), around the same records and texts.
  const again = readsOf('-MARK', () => groupSourcesByDocument(sources.map(source => ({ ...source, courses: ['Networks'] }))));
  assert.equal(again.count, 0);
  assert.deepEqual(again.result.map(item => item.textPrint), first.map(item => item.textPrint));
});

test('after one page changes, only its document is read again and gets a new fingerprint', () => {
  const sources = library();
  const first = groupSourcesByDocument(sources);
  const changed = sources.map(source => (source.id === 'beta-p2' ? { ...source, text: `${source.text} 改过` } : source));
  const alpha = readsOf('ALPHA-MARK', () => groupSourcesByDocument(changed));
  assert.equal(alpha.count, 0);
  assert.equal(printOf(alpha.result, 'alpha'), printOf(first, 'alpha'));
  assert.notEqual(printOf(alpha.result, 'beta'), printOf(first, 'beta'));
  assert.equal(printOf(alpha.result, 'beta'), inputFingerprint(changed.filter(source => source.document.id === 'beta').map(source => source.text)));
});

test('the fingerprint is the one saved lists were built with', () => {
  // Written down from the implementation that shipped through 5.5.0: saved 考点清单 and review books compare against these.
  assert.equal(inputFingerprint([]), '811c9dc5');
  assert.equal(inputFingerprint(['abc']), '1a47e90b');
  assert.equal(inputFingerprint(['第一页 内容', 'second page 😀', '']), 'ee0a0393');
  assert.equal(inputFingerprint(['lone \ud800 and \udc00', null, undefined]), '1e1162c4');
});
