import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import {
  coalescedNotesState,
  questionNotesNeedReconciliation,
  reconcileQuestionNotes,
} from '../lib/blog-notes.js';

function makeCards(count, start = 1, prefix = 'c') {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}${start + i}`,
    prompt: `Question ${prefix}${start + i}?`,
    answer: `Answer ${prefix}${start + i}`,
  }));
}

function makeRefs(deckId, count, start = 1, prefix = 'c') {
  return Array.from({ length: count }, (_, i) => ({
    deckId,
    cardId: `${prefix}${start + i}`,
  }));
}

test('unmergeable bucket exceeding MAX_QUESTION_NOTE_CARDS is idempotent and never writes on read or bumps revision', async (t) => {
  const canonicalTitle = '2026-04-01 · Math · 学习笔记';
  const state = {
    decks: [
      { id: 'deck-math', title: 'Math', course: 'Math', cards: makeCards(220) },
    ],
    notes: [
      {
        id: 'n1',
        title: canonicalTitle,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 120, 1),
        markdown: `# ${canonicalTitle}\n\nFirst note body\n`,
        revision: 2,
        createdAt: '2026-04-01T08:00:00.000Z',
        updatedAt: '2026-04-01T08:00:00.000Z',
      },
      {
        id: 'n2',
        title: canonicalTitle,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 100, 121),
        markdown: `# ${canonicalTitle}\n\nSecond note body\n`,
        revision: 5,
        createdAt: '2026-04-01T09:00:00.000Z',
        updatedAt: '2026-04-01T09:00:00.000Z',
      },
    ],
  };

  assert.equal(questionNotesNeedReconciliation(state), false);
  assert.equal(coalescedNotesState(state), state);
  assert.equal(reconcileQuestionNotes(state), false);
  assert.equal(state.notes.length, 2);
  assert.equal(state.notes[0].revision, 2);
  assert.equal(state.notes[1].revision, 5);
  assert.equal(state.notes[0].markdown, `# ${canonicalTitle}\n\nFirst note body\n`);
  assert.equal(state.notes[1].markdown, `# ${canonicalTitle}\n\nSecond note body\n`);

  // End-to-end through StudyService: note.list + note.get do not rewrite store or break note.save expectedRevision
  const root = await mkdtemp(join(tmpdir(), 'study-reconcile-idempotent-'));
  const service = new StudyService(root);
  t.after(async () => {
    service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  await service.store.update((s) => {
    s.decks.push({ id: 'deck-math', title: 'Math', course: 'Math', cards: makeCards(220) });
    s.notes.push(
      {
        id: 'n1',
        title: canonicalTitle,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 120, 1),
        markdown: `# ${canonicalTitle}\n\nFirst note body\n`,
        revision: 0,
        createdAt: '2026-04-01T08:00:00.000Z',
        updatedAt: '2026-04-01T08:00:00.000Z',
      },
      {
        id: 'n2',
        title: canonicalTitle,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 100, 121),
        markdown: `# ${canonicalTitle}\n\nSecond note body\n`,
        revision: 0,
        createdAt: '2026-04-01T09:00:00.000Z',
        updatedAt: '2026-04-01T09:00:00.000Z',
      },
    );
  });

  const beforeList = await service.call('note.get', { id: 'n1' });
  const origUpdate = service.store.update.bind(service.store);
  let updateCallsDuringReads = 0;
  service.store.update = async (...args) => {
    updateCallsDuringReads++;
    return origUpdate(...args);
  };

  const listed1 = await service.call('note.list');
  const listed2 = await service.call('note.list');
  const got1 = await service.call('note.get', { id: 'n1' });
  const got2 = await service.call('note.get', { id: 'n2' });
  assert.equal(updateCallsDuringReads, 0, 'reads must not trigger store writes when nothing can reconcile');
  assert.equal(listed1.notes.find((n) => n.id === 'n1').revision, beforeList.revision);
  assert.equal(listed2.notes.find((n) => n.id === 'n1').revision, beforeList.revision);
  assert.equal(got1.revision, beforeList.revision);
  assert.equal(got2.revision, 0);

  service.store.update = origUpdate;
  const saved = await service.call('note.save', {
    id: 'n1',
    expectedRevision: beforeList.revision,
    markdown: `# ${canonicalTitle}\n\nUser edit after note.list/note.get\n`,
  });
  assert.equal(saved.revision, beforeList.revision + 1);
});

test('unmergeable bucket failing validImageMarkdown reaches fixed point in one pass and keeps revision stable on reads', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-reconcile-maxlen-'));
  const service = new StudyService(root);
  t.after(async () => {
    service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  const longBody1 = 'A'.repeat(120_000);
  const longBody2 = 'B'.repeat(120_000);

  await service.store.update((s) => {
    s.decks.push({ id: 'deck-os', title: 'OS', course: 'OS', cards: makeCards(2) });
    s.notes.push(
      {
        id: 'n1',
        title: '学习笔记 · 2026/04/01',
        status: 'draft',
        origin: 'question',
        cards: [{ deckId: 'deck-os', cardId: 'c1' }],
        markdown: `# 学习笔记 · 2026/04/01\n\n${longBody1}\n`,
        revision: 0,
        createdAt: '2026-04-01T08:00:00.000Z',
        updatedAt: '2026-04-01T08:00:00.000Z',
      },
      {
        id: 'n2',
        title: '学习笔记 · 2026/04/01',
        status: 'draft',
        origin: 'question',
        cards: [{ deckId: 'deck-os', cardId: 'c2' }],
        markdown: `# 学习笔记 · 2026/04/01\n\n${longBody2}\n`,
        revision: 0,
        createdAt: '2026-04-01T09:00:00.000Z',
        updatedAt: '2026-04-01T09:00:00.000Z',
      },
    );
  });

  // First read normalizes legacy titles once
  const firstList = await service.call('note.list');
  const rev1AfterPass1 = firstList.notes.find((n) => n.id === 'n1').revision;
  const rev2AfterPass1 = firstList.notes.find((n) => n.id === 'n2').revision;
  assert.equal(rev1AfterPass1, 1);
  assert.equal(rev2AfterPass1, 1);

  const stateAfterPass1 = await service.store.read();
  assert.equal(questionNotesNeedReconciliation(stateAfterPass1), false);
  assert.equal(reconcileQuestionNotes(stateAfterPass1), false);

  // Subsequent reads must never bump revision or write
  const secondList = await service.call('note.list');
  const got1 = await service.call('note.get', { id: 'n1' });
  const got2 = await service.call('note.get', { id: 'n2' });
  assert.equal(secondList.notes.find((n) => n.id === 'n1').revision, rev1AfterPass1);
  assert.equal(got1.revision, rev1AfterPass1);
  assert.equal(got2.revision, rev2AfterPass1);
});

test('3-note bucket merges note #3 while skipping unmergeable note #2, then reaches fixed point', () => {
  const title = '2026-04-01 · Math · 学习笔记';
  const state = {
    decks: [{ id: 'deck-math', title: 'Math', course: 'Math', cards: makeCards(240) }],
    notes: [
      {
        id: 'n1',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 150, 1),
        markdown: `# ${title}\n\nNote 1\n`,
        revision: 0,
        createdAt: '2026-04-01T08:00:00.000Z',
        updatedAt: '2026-04-01T08:00:00.000Z',
      },
      {
        id: 'n2',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 60, 151),
        markdown: `# ${title}\n\nNote 2 (too big)\n`,
        revision: 0,
        createdAt: '2026-04-01T09:00:00.000Z',
        updatedAt: '2026-04-01T09:00:00.000Z',
      },
      {
        id: 'n3',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 30, 211),
        markdown: `# ${title}\n\nNote 3 (fits)\n`,
        revision: 0,
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z',
      },
    ],
  };

  assert.equal(questionNotesNeedReconciliation(state), true);
  assert.equal(reconcileQuestionNotes(state), true);
  assert.deepEqual(state.notes.map((n) => n.id), ['n1', 'n2']);
  assert.equal(state.notes[0].cards.length, 180);
  assert.match(state.notes[0].markdown, /Note 1/);
  assert.match(state.notes[0].markdown, /Note 3 \(fits\)/);
  assert.doesNotMatch(state.notes[0].markdown, /Note 2/);
  assert.equal(state.notes[0].revision, 1);
  assert.equal(state.notes[1].revision, 0);
  assert.equal(state.notes[1].cards.length, 60);

  // Second pass must be a strict no-op
  assert.equal(questionNotesNeedReconciliation(state), false);
  assert.equal(coalescedNotesState(state), state);
  assert.equal(reconcileQuestionNotes(state), false);
  assert.equal(state.notes[0].revision, 1);
  assert.equal(state.notes[1].revision, 0);
});

test('cross-deck same cardId is preserved and cap counting counts only net-new unique (deckId, cardId) refs', () => {
  const title = '2026-04-01 · Databases · 学习笔记';
  // Part A: cross-deck same cardId preservation
  const crossDeck = {
    decks: [
      { id: 'deck-a', title: 'Ch1', course: 'Databases', cards: [{ id: 'c1', prompt: 'Q A' }] },
      { id: 'deck-b', title: 'Ch2', course: 'Databases', cards: [{ id: 'c1', prompt: 'Q B' }] },
    ],
    notes: [
      {
        id: 'n1',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: [{ deckId: 'deck-a', cardId: 'c1' }],
        markdown: `# ${title}\n\nDeck A body\n`,
        revision: 0,
      },
      {
        id: 'n2',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: [{ deckId: 'deck-b', cardId: 'c1' }],
        markdown: `# ${title}\n\nDeck B body\n`,
        revision: 0,
      },
    ],
  };

  assert.equal(reconcileQuestionNotes(crossDeck), true);
  assert.equal(crossDeck.notes.length, 1);
  assert.deepEqual(
    crossDeck.notes[0].cards.map((c) => `${c.deckId}/${c.cardId}`),
    ['deck-a/c1', 'deck-b/c1'],
  );

  // Part B: overlapping cards whose union <= 200 merge cleanly (150 + 80 with 50 overlap = 180 <= 200)
  const overlap = {
    decks: [{ id: 'deck-db', title: 'DB', course: 'Databases', cards: makeCards(180) }],
    notes: [
      {
        id: 'n1',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-db', 150, 1),
        markdown: `# ${title}\n\nFirst 150\n`,
        revision: 0,
      },
      {
        id: 'n2',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-db', 80, 101), // 101..150 overlap (50), 151..180 new (30) -> union 180
        markdown: `# ${title}\n\nOverlap + 30 new\n`,
        revision: 0,
      },
    ],
  };

  assert.equal(questionNotesNeedReconciliation(overlap), true);
  assert.equal(reconcileQuestionNotes(overlap), true);
  assert.equal(overlap.notes.length, 1);
  assert.equal(overlap.notes[0].cards.length, 180);
  assert.equal(questionNotesNeedReconciliation(overlap), false);
});

test('unmergeable notes with legacy title normalize title/day/origin once and reach fixed point', () => {
  const legacyTitle = '学习笔记 · 2026-04-01';
  const canonicalTitle = '2026-04-01 · Math · 学习笔记';
  const state = {
    decks: [{ id: 'deck-math', title: 'Math', course: 'Math', cards: makeCards(220) }],
    notes: [
      {
        id: 'n1',
        title: legacyTitle,
        status: 'draft',
        cards: makeRefs('deck-math', 120, 1),
        markdown: `# ${legacyTitle}\n\nLegacy primary\n`,
        revision: 0,
      },
      {
        id: 'n2',
        title: legacyTitle,
        status: 'draft',
        cards: makeRefs('deck-math', 100, 121),
        markdown: `# ${legacyTitle}\n\nLegacy secondary\n`,
        revision: 0,
      },
    ],
  };

  assert.equal(questionNotesNeedReconciliation(state), true);
  assert.equal(reconcileQuestionNotes(state), true);
  assert.equal(state.notes.length, 2);
  for (const note of state.notes) {
    assert.equal(note.title, canonicalTitle);
    assert.equal(note.day, '2026-04-01');
    assert.equal(note.origin, 'question');
    assert.equal(note.revision, 1);
    assert.ok(note.markdown.startsWith(`# ${canonicalTitle}\n`));
  }

  // Pass 2 must do nothing
  assert.equal(questionNotesNeedReconciliation(state), false);
  assert.equal(coalescedNotesState(state), state);
  assert.equal(reconcileQuestionNotes(state), false);
  assert.equal(state.notes[0].revision, 1);
  assert.equal(state.notes[1].revision, 1);
});

test('truncated 200-char course title stays a fixed point (questionNotesNeedReconciliation === reconcileQuestionNotes === false)', () => {
  const longCourse = `${'A'.repeat(180)} · 学习笔记X`;
  const truncatedTitle = `2026-04-01 · ${'A'.repeat(180)} · 学习笔记`;
  assert.equal(truncatedTitle.length, 200);
  const state = {
    decks: [{ id: 'deck-long', title: 'Long', course: longCourse, cards: makeCards(1) }],
    notes: [
      {
        id: 'n1',
        title: truncatedTitle,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: [{ deckId: 'deck-long', cardId: 'c1' }],
        markdown: `# ${truncatedTitle}\n\nBody\n`,
        revision: 3,
      },
    ],
  };

  assert.equal(questionNotesNeedReconciliation(state), false);
  assert.equal(coalescedNotesState(state), state);
  assert.equal(reconcileQuestionNotes(state), false);
  assert.equal(state.notes[0].revision, 3);
});

test('3-note bucket where neither #2 nor #3 fits into #1 is strictly idempotent', () => {
  const title = '2026-04-01 · Math · 学习笔记';
  const state = {
    decks: [{ id: 'deck-math', title: 'Math', course: 'Math', cards: makeCards(270) }],
    notes: [
      {
        id: 'n1',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 150, 1),
        markdown: `# ${title}\n\nNote 1\n`,
        revision: 0,
      },
      {
        id: 'n2',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 60, 151),
        markdown: `# ${title}\n\nNote 2\n`,
        revision: 0,
      },
      {
        id: 'n3',
        title,
        day: '2026-04-01',
        origin: 'question',
        status: 'draft',
        cards: makeRefs('deck-math', 60, 211),
        markdown: `# ${title}\n\nNote 3\n`,
        revision: 0,
      },
    ],
  };

  assert.equal(questionNotesNeedReconciliation(state), false);
  assert.equal(coalescedNotesState(state), state);
  assert.equal(reconcileQuestionNotes(state), false);
  assert.deepEqual(state.notes.map((n) => n.id), ['n1', 'n2', 'n3']);
  assert.deepEqual(state.notes.map((n) => n.revision), [0, 0, 0]);
});
