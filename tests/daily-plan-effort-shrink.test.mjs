import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { boardAction, boardTransaction } from '../lib/board.js';
import { effortView, planKey, planner, recordAllocation } from '../lib/daily-plan/budget.js';

async function isolated(cardCount, fn) {
  const home = await mkdtemp(join(tmpdir(), 'daily-plan-effort-shrink-'));
  const old = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const root = join(home, 'library');
  const service = new StudyService(root);
  try {
    await service.store.update(state => {
      state.courses = [{ id: 'c-os', name: 'OS', active: true }];
      state.decks = [
        {
          id: 'd-os',
          title: 'OS MCQ',
          course: 'OS',
          cards: Array.from({ length: cardCount }, (_, i) => ({
            id: `mcq-${i}`,
            kind: 'quiz',
            prompt: `Question ${i}`,
            options: [
              { id: 'A', text: 'Option A', correct: true },
              { id: 'B', text: 'Option B', correct: false },
            ],
            explanation: 'Explanation',
          })),
        },
      ];
    });
    await fn(service, root);
  } finally {
    await service.dispose();
    if (old === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = old;
    await rm(home, { recursive: true, force: true });
  }
}

test('Flow A: same-day undo + slay shrinking progress.total below observedDone never bricks daily.plan.*', () =>
  isolated(3, async (service, root) => {
    const day1 = '2026-11-24';
    const day2 = '2026-11-25';

    const suggested = await service.call('daily.plan.suggest', { date: day1, minutes: 20 });
    const accepted = await service.call('daily.plan.accept', { date: day1, proposalId: suggested.proposal.id });
    const taskId = accepted.tasks[0].id;
    assert.deepEqual(accepted.tasks[0].progress, { done: 0, total: 3 });

    const { run } = await service.call('daily.plan.start', { date: day1, taskId });
    await service.call('review.answer', { runId: run.id, cardId: 'mcq-0', selected: ['A'] });
    await service.call('review.move', { runId: run.id, direction: 1 });
    await service.call('review.answer', { runId: run.id, cardId: 'mcq-1', selected: ['A'] });

    // Re-suggest on Day 1 persists effort observedDone = 2, total = 3.
    await service.call('daily.plan.suggest', { date: day1, minutes: 20 });
    const boardMid = await boardAction('board.get');
    const effortMid = planner(boardMid).plans[planKey(root, day1)].effort[taskId];
    assert.equal(effortMid.observedDone, 2);
    assert.equal(effortMid.total, 3);

    // Undo card 2, then slay remaining 2 cards -> progress becomes 1/1 (< observedDone 2).
    await service.call('review.undo', { runId: run.id });
    await service.call('card.slay', { deckId: 'd-os', cardId: 'mcq-1', runId: run.id });
    await service.call('card.slay', { deckId: 'd-os', cardId: 'mcq-2', runId: run.id });

    // Day 1 get auto-completes without throwing Invalid daily effort progress.
    const day1Get = await service.call('daily.plan.get', { date: day1 });
    const task1 = day1Get.tasks.find(item => item.id === taskId);
    assert.equal(task1.status, 'done');
    assert.deepEqual(task1.progress, { done: 1, total: 1 });

    // Explicit complete on Day 1 also succeeds cleanly.
    const day1Complete = await service.call('daily.plan.complete', { date: day1, taskId });
    assert.equal(day1Complete.tasks.find(item => item.id === taskId).status, 'done');

    const boardAfter = await boardAction('board.get');
    const effortAfter = planner(boardAfter).plans[planKey(root, day1)].effort[taskId];
    assert.equal(effortAfter.observedDone, 2);
    assert.equal(effortAfter.total, 2);
    assert.equal(effortAfter.completed, true);

    // Day 2 suggest & accept succeed cleanly (syncEffort closes Day 1 without throwing).
    const day2Suggest = await service.call('daily.plan.suggest', { date: day2, minutes: 20 });
    const day2Accept = await service.call('daily.plan.accept', { date: day2, proposalId: day2Suggest.proposal.id });
    assert.equal(day2Accept.date, day2);
  }));

test('Flow B: Day-2 carryover baselineDone > progress.total after undo + slay/suspend never bricks Day 2 or Day 3', () =>
  isolated(3, async (service, root) => {
    const day1 = '2026-11-24';
    const day2 = '2026-11-25';
    const day3 = '2026-11-26';

    // Day 1: accept 3-card task and answer 2 cards.
    const s1 = await service.call('daily.plan.suggest', { date: day1, minutes: 20 });
    const a1 = await service.call('daily.plan.accept', { date: day1, proposalId: s1.proposal.id });
    const taskId = a1.tasks[0].id;
    const { run } = await service.call('daily.plan.start', { date: day1, taskId });
    await service.call('review.answer', { runId: run.id, cardId: 'mcq-0', selected: ['A'] });
    await service.call('review.move', { runId: run.id, direction: 1 });
    await service.call('review.answer', { runId: run.id, cardId: 'mcq-1', selected: ['A'] });

    // Day 2: suggest & accept carries over task with baselineDone = 2, total = 3.
    const s2 = await service.call('daily.plan.suggest', { date: day2, minutes: 20 });
    await service.call('daily.plan.accept', { date: day2, proposalId: s2.proposal.id });
    const boardDay2Start = await boardAction('board.get');
    const effortDay2Start = planner(boardDay2Start).plans[planKey(root, day2)].effort[taskId];
    assert.equal(effortDay2Start.baselineDone, 2);
    assert.equal(effortDay2Start.observedDone, 2);
    assert.equal(effortDay2Start.total, 3);

    // Undo card 2, then suspend card 2 and slay card 3 -> progress becomes 1/1 (< baselineDone 2).
    await service.call('review.undo', { runId: run.id });
    await service.call('card.suspend', { deckId: 'd-os', cardId: 'mcq-1', suspended: true });
    await service.call('card.slay', { deckId: 'd-os', cardId: 'mcq-2' });

    // Day 2 get auto-completes without Invalid daily effort progress.
    const day2Get = await service.call('daily.plan.get', { date: day2 });
    const task2 = day2Get.tasks.find(item => item.id === taskId);
    assert.equal(task2.status, 'done');
    assert.deepEqual(task2.progress, { done: 1, total: 1 });

    // Day 2 complete also succeeds.
    const day2Complete = await service.call('daily.plan.complete', { date: day2, taskId });
    assert.equal(day2Complete.tasks.find(item => item.id === taskId).status, 'done');

    const boardDay2End = await boardAction('board.get');
    const effortDay2End = planner(boardDay2End).plans[planKey(root, day2)].effort[taskId];
    assert.equal(effortDay2End.baselineDone, 2);
    assert.equal(effortDay2End.observedDone, 2);
    assert.equal(effortDay2End.total, 2);
    assert.equal(effortDay2End.completed, true);

    // Day 3 suggest & accept succeed cleanly.
    const s3 = await service.call('daily.plan.suggest', { date: day3, minutes: 20 });
    const a3 = await service.call('daily.plan.accept', { date: day3, proposalId: s3.proposal.id });
    assert.equal(a3.date, day3);
  }));

test('Flow C: zero-progress / empty-scope / initialDone > progress.total invariants satisfy validateBoard across all daily.plan.* calls', () =>
  isolated(3, async (service, root) => {
    const day1 = '2026-11-24';
    const day2 = '2026-11-25';

    // Part 1: Accept 3-card task, answer 0 cards, slay ALL 3 cards.
    const s1 = await service.call('daily.plan.suggest', { date: day1, minutes: 20 });
    const a1 = await service.call('daily.plan.accept', { date: day1, proposalId: s1.proposal.id });
    const taskId = a1.tasks[0].id;
    await service.call('card.slay', { deckId: 'd-os', cardId: 'mcq-0' });
    await service.call('card.slay', { deckId: 'd-os', cardId: 'mcq-1' });
    await service.call('card.slay', { deckId: 'd-os', cardId: 'mcq-2' });

    const g1 = await service.call('daily.plan.get', { date: day1 });
    assert.equal(g1.tasks[0].available, false);
    assert.ok(g1.warnings.length > 0);
    await assert.rejects(service.call('daily.plan.complete', { date: day1, taskId }), /重新安排/);

    // Part 2: Inject an unclosed prior effort entry whose snapshot has empty scope (progress.total === 0)
    // and verify recordAllocation + effortView invariants when progress.total === 0 or initialDone > progress.total.
    const { state: stateBefore } = await service.store.load();
    await boardTransaction(async board => {
      const plan = planner(board, true).plans[planKey(root, day1)];
      plan.effort['orphan-empty-scope'] = {
        task: {
          id: 'orphan-empty-scope',
          title: 'Orphan empty scope task',
          studyRef: { root, kind: 'deck', id: 'd-os' },
          learningTask: {
            version: 1,
            kind: 'practice',
            minutes: 5,
            reason: 'test',
            scope: [],
            createdDate: day1,
            initialDone: 0,
          },
        },
        baselineDone: 0,
        observedDone: 0,
        total: 1,
        unitMinutes: 5,
        completed: false,
      };
      // Also verify recordAllocation clamps total >= 1 when taskProgress yields total === 0.
      const syntheticCard = {
        id: 'synthetic-zero',
        title: 'Synthetic zero progress',
        studyRef: { root, kind: 'deck', id: 'd-os' },
        learningTask: {
          version: 1,
          kind: 'practice',
          minutes: 5,
          reason: 'test',
          scope: [],
          createdDate: day1,
          initialDone: 0,
        },
      };
      recordAllocation(plan, stateBefore, syntheticCard);
      assert.ok(plan.effort['synthetic-zero'].total >= 1);
      delete plan.effort['synthetic-zero'];
    });

    // Direct effortView check with initialDone > progress.total and zero progress.total.
    const { state } = await service.store.load();
    const boardSnap = await boardAction('board.get');
    const planSnap = planner(boardSnap).plans[planKey(root, day1)];
    const view = effortView(boardSnap, state, {
      ...planSnap,
      effort: {
        ...planSnap.effort,
        'initial-gt-total': {
          task: {
            id: 'initial-gt-total',
            title: 'Initial exceeds total',
            studyRef: { root, kind: 'deck', id: 'd-os' },
            learningTask: {
              version: 1,
              kind: 'practice',
              minutes: 10,
              reason: 'test',
              scope: [],
              createdDate: day1,
              initialDone: 2,
            },
          },
          unitMinutes: 5,
          completed: false,
        },
      },
    });
    const rec = view['initial-gt-total'];
    assert.ok(Number.isInteger(rec.total) && rec.total >= 1);
    assert.ok(rec.baselineDone >= 0 && rec.baselineDone <= rec.total);
    assert.ok(rec.observedDone >= rec.baselineDone && rec.observedDone <= rec.total);

    // Suggest & accept on Day 1 and Day 2 run syncEffort over orphan-empty-scope without throwing.
    const s1b = await service.call('daily.plan.suggest', { date: day1, minutes: 20 });
    await service.call('daily.plan.accept', { date: day1, proposalId: s1b.proposal.id });
    const s2 = await service.call('daily.plan.suggest', { date: day2, minutes: 20 });
    await service.call('daily.plan.accept', { date: day2, proposalId: s2.proposal.id });
  }));

test('Flow D: non-shrinking / #1436 Item 7b flow preserves total === progress.total and monotonic effort credit', () =>
  isolated(4, async (service, root) => {
    const day1 = '2026-11-24';
    const day2 = '2026-11-25';
    const day3 = '2026-11-26';

    // Part 1: Multi-day carryover with no shrink preserves exact total and monotonic credit.
    const s1 = await service.call('daily.plan.suggest', { date: day1, minutes: 20 });
    const a1 = await service.call('daily.plan.accept', { date: day1, proposalId: s1.proposal.id });
    const taskId = a1.tasks[0].id;
    const { run } = await service.call('daily.plan.start', { date: day1, taskId });

    await service.call('review.answer', { runId: run.id, cardId: 'mcq-0', selected: ['A'] });

    const s2 = await service.call('daily.plan.suggest', { date: day2, minutes: 20 });
    const a2 = await service.call('daily.plan.accept', { date: day2, proposalId: s2.proposal.id });
    assert.deepEqual(a2.tasks[0].progress, { done: 1, total: 4 });

    const boardDay2Start = await boardAction('board.get');
    const effort1 = planner(boardDay2Start).plans[planKey(root, day1)].effort[taskId];
    const effort2Start = planner(boardDay2Start).plans[planKey(root, day2)].effort[taskId];
    assert.equal(effort1.observedDone - effort1.baselineDone, 1);
    assert.equal(effort1.total, 4);
    assert.equal(effort2Start.baselineDone, 1);
    assert.equal(effort2Start.total, 4);

    // Part 2: Mid-task slay after Day 2 accept (#1436 Item 7b): slay 1 unanswered card -> completes at 3/3 with monotonic credit = 2 on Day 2.
    let cur = (await service.call('daily.plan.start', { date: day2, taskId })).run;
    cur = await service.call('review.move', { runId: cur.id, direction: 1 });
    await service.call('card.slay', { deckId: 'd-os', cardId: cur.card.id, runId: cur.id });
    cur = (await service.call('daily.plan.start', { date: day2, taskId })).run;
    while (cur && !cur.complete && cur.card) {
      cur = await service.call('review.answer', { runId: cur.id, cardId: cur.card.id, selected: ['A'] });
      if (!cur.complete) cur = await service.call('review.move', { runId: cur.id, direction: 1 });
    }
    const day2End = await service.call('daily.plan.get', { date: day2 });
    const taskEnd = day2End.tasks.find(item => item.id === taskId);
    assert.equal(taskEnd.status, 'done');
    assert.deepEqual(taskEnd.progress, { done: 3, total: 3 });

    const boardDay2End = await boardAction('board.get');
    const effort2End = planner(boardDay2End).plans[planKey(root, day2)].effort[taskId];
    assert.equal(effort2End.baselineDone, 1);
    assert.equal(effort2End.observedDone, 3);
    assert.equal(effort2End.total, 3);
    assert.equal(effort2End.observedDone - effort2End.baselineDone, 2);

    const s3 = await service.call('daily.plan.suggest', { date: day3, minutes: 20 });
    await service.call('daily.plan.accept', { date: day3, proposalId: s3.proposal.id });
  }));
