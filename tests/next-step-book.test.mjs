/* 3.7 guidance step 3 (fix pass): the 下一步 card offers 复习全书 only for a course that has one. The snapshot says which courses do (bookCourses), read from the
   library as it is: a current 总纲 and the 复习全书 notes written from it, both not archived. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { BOOK_COURSE, seedBookFixture } from './helpers/book-fixtures.mjs';

test('the snapshot names the courses that have a review book; a library without one names none', async () => {
  const base = await mkdtemp(join(tmpdir(), 'study-book-courses-'));
  const root = join(base, 'library');
  try {
    await seedBookFixture(root, 'archss');
    const service = new StudyService(root, {});
    const fresh = await service.call('snapshot');
    assert.deepEqual(fresh.bookCourses, [BOOK_COURSE]);
    assert.equal(fresh.needsBookBackup, false, 'a new book has the 3.5+ counters even when they are zero');
    await service.store.update(state => { for (const source of state.sources) if (source.courseNotes) source.archived = true; });
    assert.deepEqual((await service.call('snapshot')).bookCourses, [], 'archived notes: no book to open');
    await service.store.update(state => { for (const source of state.sources) if (source.courseNotes) source.archived = false; else if (source.courseOutline) source.archived = true; });
    assert.deepEqual((await service.call('snapshot')).bookCourses, [], 'notes without a current outline: the book page is not a book');
    await service.store.update(state => { for (const source of state.sources) if (source.courseOutline) source.archived = false; });
    assert.deepEqual((await service.call('snapshot')).bookCourses, [BOOK_COURSE], 'both back: a book again');
    await service.store.update(state => {
      const current = state.sources.find(source => source.courseNotes);
      const old = structuredClone(current);
      old.id = `${current.id}-legacy`;
      old.archived = true;
      // v3.4.1 wrote every one of these fields and had no quality counters, even for an incomplete edition.
      old.courseNotes.counts = { written: 1, reused: 0, examWritten: 0, examReused: 0, dropped: 0, missed: 0, empty: 0 };
      state.sources.push(old);
    });
    assert.equal((await service.call('snapshot')).needsBookBackup, true, 'an archived pre-3.5 edition is evidence of a migration');
    assert.equal((await service.call('snapshot', { compact: true })).needsBookBackup, true);
    await service.store.update(state => { for (const source of state.sources) if (source.courseNotes) source.archived = true; });
    assert.equal((await service.call('snapshot')).needsBookBackup, false, 'the hint waits for an openable book');
    await service.dispose();
    const empty = new StudyService(join(base, 'empty'), {});
    assert.deepEqual((await empty.call('snapshot')).bookCourses, []);
    assert.equal((await empty.call('snapshot')).needsBookBackup, false);
    await empty.dispose();
  } finally { await rm(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 }); }
});
