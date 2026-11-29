import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { StudyService } from '../lib/service.js';
import { courseForSources, importCourses, resolveCourse } from '../lib/source-courses.js';
import { currentCourse, setFocus } from '../lib/focus.js';

// "*" is the all-courses focus: a reader value, never a course name a write may store.

test('the all-courses focus never becomes a stored course name in the shared resolvers', () => {
  const state = { courses: [{ name: 'Databases' }], sources: [{ id: 'free', title: 'Inbox', text: 'x', courses: [] }], decks: [], attempts: [] };
  setFocus(state, { course: '*' });
  assert.equal(currentCourse(state), '*');
  assert.equal(resolveCourse(state, {}, { sourceIds: ['free'], preferred: currentCourse(state) }), '');
  assert.equal(resolveCourse(state, {}, { sourceIds: [], preferred: currentCourse(state) }), '');
  assert.equal(courseForSources(state, ['free'], '*'), '');
  assert.deepEqual(importCourses({}, currentCourse(state)), []);
  assert.deepEqual(importCourses({}, '*'), []);
  assert.deepEqual(importCourses({}, 'Databases'), ['Databases']);
});

test('sources that share one course keep it even while the focus is all courses', () => {
  const state = { courses: [{ name: 'Databases' }], sources: [{ id: 'a', title: 'A', text: 'x', courses: ['Databases'] }], decks: [], attempts: [] };
  setFocus(state, { course: '*' });
  assert.equal(resolveCourse(state, {}, { sourceIds: ['a'], preferred: currentCourse(state) }), 'Databases');
});

test('companion.attach with the all-courses focus files the lesson under a real course, not "*"', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'sh-focus-all-'));
  const svc = new StudyService(join(tmp, 'lib'), {});
  try {
    const packDir = join(tmp, 'pack');
    await mkdir(join(packDir, 'lessons'), { recursive: true });
    await writeFile(join(packDir, 'lessons', 'l.json'), JSON.stringify({
      id: 'l', title: 'Lesson', language: 'en',
      slides: [{ beat: 'take', title: 'Takeaways', blocks: [{ t: 'cards', items: [{ q: 'Q?', a: 'A.' }] }] }],
    }), 'utf8');
    await svc.call('focus.set', { course: '*' });
    await svc.call('companion.attach', { path: packDir, mode: 'managed', mountMode: 'full-pack', allowRememberTrusted: true });
    const st = await svc.store.read();
    assert.ok(!(st.courses || []).some(c => c.name === '*'), 'no course record named *');
    assert.ok(!(st.decks || []).some(d => d.course === '*'), 'no deck stored under *');
  } finally {
    svc.dispose();
    await rm(tmp, { recursive: true, force: true });
  }
});
