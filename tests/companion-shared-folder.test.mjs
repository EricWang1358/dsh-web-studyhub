import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { StudyService } from '../lib/service.js';

// One lesson folder attached to two courses gives both course records the same companion id.
const lesson = {
  id: 'spinlock-race',
  title: 'Why Naive SpinLock Fails Without CAS',
  language: 'en',
  slides: [
    { beat: 'open', title: 'Check-Then-Act', blocks: [{ t: 'text', md: 'Reading and writing the lock flag are two separate steps.', say: 'Look at the lock.' }] },
    { beat: 'take', title: 'Takeaways', blocks: [{ t: 'cards', items: [
      { q: 'Why does check-then-act race?', a: 'Read and write are separate memory operations.' },
      { q: 'What primitive fixes it?', a: 'Atomic Compare-And-Swap (CAS).' },
    ] }] },
  ],
};

async function withTwoCourses(run) {
  const tmp = await mkdtemp(join(tmpdir(), 'sh-comp-shared-'));
  const svc = new StudyService(join(tmp, 'lib'), {});
  try {
    const packDir = join(tmp, 'pack');
    await mkdir(join(packDir, 'lessons'), { recursive: true });
    await writeFile(join(packDir, 'lessons', 'spinlock-race.json'), JSON.stringify(lesson), 'utf8');
    for (const course of ['Course A', 'Course B']) {
      await svc.call('companion.attach', { path: packDir, course, mode: 'managed', mountMode: 'full-pack', allowRememberTrusted: true });
    }
    const st = await svc.store.read();
    const [a, b] = ['Course A', 'Course B'].map(name => st.courses.find(c => c.name === name));
    assert.equal(a.companions.length, 1);
    assert.equal(b.companions.length, 1);
    assert.equal(a.companions[0].id, b.companions[0].id, 'premise: both courses carry the same companion id');
    await run({ svc, root: join(tmp, 'lib'), packDir, id: a.companions[0].id });
  } finally {
    svc.dispose();
    await rm(tmp, { recursive: true, force: true });
  }
}

const exists = path => stat(path).then(() => true, () => false);
const refsIn = (st, courseName, id) => st.decks
  .filter(d => d.course === courseName)
  .flatMap(d => d.cards || [])
  .filter(card => card.companionRef?.companionId === id).length;

test('full-pack sync gives each course its own lesson deck, and syncing again does not add cards', async () => {
  await withTwoCourses(async ({ svc, packDir, id }) => {
    const st = await svc.store.read();
    const decks = st.decks.filter(d => d.companionId === id);
    assert.deepEqual(decks.map(d => d.course).sort(), ['Course A', 'Course B'], 'course B must not reuse course A\'s lesson deck');
    const deckB = decks.find(d => d.course === 'Course B');
    const before = deckB.cards.length;
    assert.ok(before > 0);
    await svc.call('companion.attach', { path: packDir, course: 'Course B', mode: 'managed', mountMode: 'full-pack', allowRememberTrusted: true });
    const again = (await svc.store.read()).decks.find(d => d.id === deckB.id);
    assert.equal(again.cards.length, before, 'syncing course B again must update its cards, not add copies');
  });
});

test('removing a shared companion from one course keeps the other course\'s links, progress file and managed page', async () => {
  await withTwoCourses(async ({ svc, root, id }) => {
    await svc.store.update(st => {
      // A card in course B linked to the shared companion, whatever deck layout sync produced.
      st.decks.push({ id: 'deck-b-own', title: 'B own', course: 'Course B', cards: [
        { id: 'b-own-1', kind: 'flashcard', prompt: 'Q', answer: 'A', companionRef: { companionId: id, slide: 2 } },
      ] });
      st.drafts.push({ id: 'draft-b', title: 'Draft B', course: 'Course B', companionId: id,
        cards: [{ id: 'db-1', kind: 'flashcard', prompt: 'Q', answer: 'A', companionRef: { companionId: id, slide: 1 } }] });
    });
    await svc.call('companion.progress', { id, course: 'Course A', slide: 1, slideTotal: 2, checkResults: { 'check:0': true } });
    const stateFile = join(root, 'companions', 'state', `${id}.json`);
    const managedFile = join(root, 'companions', 'files', `${id}.html`);
    assert.ok(await exists(stateFile));
    assert.ok(await exists(managedFile));

    await svc.call('companion.remove', { id, course: 'Course A' });
    let st = await svc.store.read();
    assert.equal(st.courses.find(c => c.name === 'Course A').companions.length, 0);
    assert.equal(st.courses.find(c => c.name === 'Course B').companions.length, 1);
    assert.equal(refsIn(st, 'Course A', id), 0, 'course A cards lose the link');
    assert.ok(refsIn(st, 'Course B', id) >= 1, 'course B cards keep the link');
    const draftB = st.drafts.find(d => d.id === 'draft-b');
    assert.equal(draftB.companionId, id);
    assert.equal(draftB.cards[0].companionRef?.companionId, id);
    assert.ok(await exists(stateFile), 'shared progress file stays while course B uses it');
    assert.ok(await exists(managedFile), 'shared managed page stays while course B uses it');
    const shared = st.sources.find(s => s.id === `src-companion-${id}`);
    assert.notEqual(shared?.archived, true);
    assert.deepEqual(shared.courses, ['Course B'], 'the projected source leaves course A only');
    const opened = await svc.call('companion.get', { id, course: 'Course B' });
    assert.ok(opened.html.length > 0, 'course B can still open the page');

    await svc.call('companion.remove', { id, course: 'Course B' });
    st = await svc.store.read();
    assert.equal(refsIn(st, 'Course B', id), 0);
    assert.equal(st.drafts.find(d => d.id === 'draft-b').companionId, undefined);
    assert.equal(await exists(stateFile), false, 'last reference gone: progress file removed');
    assert.equal(await exists(managedFile), false, 'last reference gone: managed page removed');
    assert.equal(st.sources.find(s => s.id === `src-companion-${id}`)?.archived, true);
  });
});
