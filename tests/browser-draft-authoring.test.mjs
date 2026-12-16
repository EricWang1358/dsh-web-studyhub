import assert from 'node:assert/strict';
import test from 'node:test';
import { embeddedImagesAsAlt, importExample, repairSourcesForCard } from '../lib/contracts/draft-authoring.js';
import { importExample as hostExample } from '../lib/deck-format.js';
import { CARD_KIND_IDS } from '../lib/card-kinds.js';

test('the editor offers the cited sources first and only falls back to unambiguous evidence', () => {
  const a = { id: 'a', text: 'original' }, b = { id: 'b', text: 'cited' };
  const draft = { editorial: { generation: { sourceIds: ['a'] } } };
  const picked = repairSourcesForCard({ citations: [{ sourceId: 'b' }, { sourceId: 'gone' }] }, draft, [a, b]);
  assert.deepEqual(picked, [b]);
  assert.equal(picked[0], b);
  assert.deepEqual(repairSourcesForCard({ citations: [{ sourceId: 'gone' }] }, draft, [a, b]), [a]);
  assert.deepEqual(repairSourcesForCard({}, {}, [a, b]), []);
  assert.deepEqual(repairSourcesForCard({}, {}, [a]), [a]);
});

test('the similar-question preview keeps the caption and drops image bytes', () => {
  const src = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(embeddedImagesAsAlt('读图 ![概率](' + src + ') / ' + src), '读图 [概率] / ');
  assert.equal(embeddedImagesAsAlt('![reference](diagram.png)'), '![reference](diagram.png)');
  assert.equal(embeddedImagesAsAlt(null), '');
});

test('copying a mixed example preserves host order, open question and bilingual grading fields', () => {
  assert.equal(importExample, hostExample);
  for (const lang of ['zh', 'en']) {
    const { cards } = JSON.parse(importExample('mixed', lang));
    assert.deepEqual(cards.map(c => c.kind), [...CARD_KIND_IDS]);
    const open = cards.find(c => c.kind === 'open');
    assert.match(open.prompt, lang === 'en' ? /unordered sequence/i : /无序/);
    assert.equal(new Set(cards.map(c => c.objective)).size, cards.length);
    const task = cards.find(c => c.kind === 'task');
    assert.equal(task.rubricCriteria.reduce((n, item) => n + item.marks, 0), task.marks);
    assert.equal(cards.find(c => c.kind === 'truefalse').options.filter(option => option.correct).length, 1);
    assert.equal(cards.find(c => c.kind === 'cloze').cloze.answers[0].id, 'order');
  }
});
