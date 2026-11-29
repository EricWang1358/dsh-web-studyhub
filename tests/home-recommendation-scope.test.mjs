import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';

const deck = (id, course, flags = {}) => ({
  id, title: id, course, ...flags,
  cards: [{ id: 'shared', topic: id, kind: 'flashcard', prompt: 'Question', answer: 'Answer' }],
});
const expected = (id) => ({ deckId: id, deckTitle: id, topic: id, mastery: 0 });

test('map and the homepage snapshot recommend the first unfinished topic in the selected course', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-home-recommend-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new StudyService(root);
  await service.store.update((state) => {
    state.decks.push(
      deck('coach', '', { systemKind: 'coach' }),
      deck('sample', 'Example', { sample: true }),
      deck('other', 'Elsewhere'),
      deck('later-chapter', 'Course / 10'),
      deck('parked-chapter', 'Course / 1'),
      deck('earlier-chapter', 'Course / 2'),
      deck('parent', 'Course'),
      deck('archived', 'Course', { archived: true }),
      deck('mastered', 'Done'),
      deck('unassigned', ''),
    );
    state.courses.push({ id: 'parked', name: 'Course / 1', active: false });
    state.sources.push({ id: 'source', title: 'Source', text: 'Some study material', courses: ['Empty'] });
    state.attempts.push(...['parent', 'mastered'].map(deckId => ({
      deckId, quiz_id: 'shared', grade: 5, timestamp: '2026-11-28T05:00:00.000Z',
    })));
  });

  for (const [course, next] of [
    ['Course', expected('earlier-chapter')],
    ['Course / 10', expected('later-chapter')],
    ['Course / 1', expected('parked-chapter')],
    ['Done', null],
    ['Empty', null],
    ['', expected('unassigned')],
    ['Example', expected('sample')],
    ['*', expected('unassigned')],
  ]) {
    assert.equal((await service.call('focus.set', { course })).course, course);
    const [map, snapshot] = await Promise.all([service.call('map'), service.call('snapshot')]);
    assert.equal(snapshot.focus.course, course);
    assert.equal(map.today.course, course);
    assert.deepEqual(map.next, next, `map: ${course}`);
    assert.deepEqual(snapshot.next, next, `homepage: ${course}`);
  }

  await service.store.update((state) => {
    state.decks = state.decks.filter(({ id }) => !['unassigned', 'later-chapter', 'earlier-chapter', 'other'].includes(id));
  });
  assert.equal((await service.call('snapshot')).next, null, 'all courses excludes the example, system, archived and parked decks');
});
