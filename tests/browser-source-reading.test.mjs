import assert from 'node:assert/strict';
import test from 'node:test';
import { noteAutoTitle, parseCiteHref } from '../lib/contracts/markdown-contract.js';
import { citeHref, recapTitle } from '../lib/contexts/notes/note-links.js';
import {
  isLabelTitle, isSectionLabel, isTranscriptFurniture, nonEvidenceRanges, sectionAtOffset, sectionsOf,
} from '../lib/contracts/coverage-resume.js';

test('the note reader follows host citation links and leaves malformed or unrelated links alone', () => {
  const origin = { deckId: '算法 / notes', cardId: 'a?#%/1', index: 2 };
  assert.deepEqual(parseCiteHref(citeHref(origin.deckId, origin.cardId, origin.index)), origin);
  for (const link of [null, '#section', '#studyhub-cite/%/card/0', '#studyhub-cite/d/c/-1']) {
    assert.equal(parseCiteHref(link), null, String(link));
  }
});

test('automatic note headings keep course identity and respect edited titles', () => {
  const daily = { day: '2026-12-16', course: '记忆' };
  for (const language of ['zh', 'en']) {
    const title = recapTitle(daily, language);
    assert.deepEqual(noteAutoTitle({ daily, title }), daily);
    assert.equal(noteAutoTitle({ daily, title: title + ' (revised)' }), null);
  }
  assert.deepEqual(noteAutoTitle({ title: 'Study notes · 12/16/2026' }), { day: daily.day, course: '' });
  const title = '2026-12-16 · 记忆 · 学习笔记';
  assert.equal(noteAutoTitle({ title, courses: ['数学'] }), null);
  assert.deepEqual(noteAutoTitle({ title, courses: ['记忆'] }), daily);
});

test('the outline and offset lookup agree, excluding transcript labels and translations from evidence', () => {
  const text = '# Memory\nQuestion.\n[Chinese translation]\n译文。\n## Recall\nAnswer.';
  const sources = [{ id: 's', text }];
  const outline = sectionsOf(sources, { windows: false });
  assert.deepEqual(outline.map(section => section.title), ['Memory', 'Recall']);
  const at = sectionAtOffset(sources, 's', text.indexOf('Answer.'));
  assert.equal(at.title, 'Recall');
  assert.equal(at.sectionId, outline[1].id);
  assert.equal(sectionAtOffset(sources, 'missing', 0), null);
  assert.equal(isSectionLabel('【英文原句】'), true);
  assert.equal(isLabelTitle('Chinese translation'), true);
  const line = '='.repeat(80);
  assert.equal(isTranscriptFurniture([line, '《Title》', 'Course', line].join('\n')), true);
  assert.deepEqual(nonEvidenceRanges(text).map(([start, end]) => text.slice(start, end)), ['[Chinese translation]\n译文。\n']);
});
