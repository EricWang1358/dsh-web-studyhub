import test from 'node:test';
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { default_w, forgetting_curve } from 'ts-fsrs';
import { buildHostClient } from '../scripts/build.mjs';
import * as fsrsRead from '../lib/contexts/study/fsrs-read.js';
import * as studyContract from '../lib/contracts/study-contract.js';
import * as sm2 from '../lib/sm2.js';
import { cardScheduleSettings } from '../lib/card-schedule.js';
import { planPath } from '../lib/mastery.js';
import { evaluatePointEvidence } from '../lib/evidence/point-evidence.js';
import { syncScheduleSettings } from '../ui/schedule-settings.js';

function chunkClosureInputs(outputs, entryChunkName) {
  const statics = (name) => outputs.get(name).imports
    .filter((edge) => !edge.external && edge.kind === 'import-statement')
    .map((edge) => basename(edge.path));
  const seen = new Set();
  const pending = [entryChunkName];
  while (pending.length) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    pending.push(...statics(name));
  }
  return new Set([...seen].flatMap((name) => Object.keys(outputs.get(name).inputs)));
}

test('workspace first-load static closure excludes ts-fsrs and lib/sm2.js while keeping fsrs-read.js and lazy scheduler chunks', async () => {
  const { metafile } = await buildHostClient({ write: false });
  const outputs = new Map(Object.entries(metafile.outputs).map(([path, output]) => [basename(path), output]));
  const entryChunk = (input) => [...outputs].find(([, output]) => output.entryPoint === input)?.[0];

  const workspaceChunk = entryChunk('ui/host/workspace.jsx');
  assert.ok(workspaceChunk, 'workspace entry chunk must exist');
  const workspaceInputs = chunkClosureInputs(outputs, workspaceChunk);

  assert.equal(
    [...workspaceInputs].some((path) => /(?:^|[/\\])ts-fsrs(?:[/\\]|$)/.test(path)),
    false,
    'ts-fsrs must stay out of ui/host/workspace.jsx first-load static closure',
  );
  assert.equal(workspaceInputs.has('lib/sm2.js'), false, 'lib/sm2.js must stay out of workspace first-load static closure');
  assert.equal(workspaceInputs.has('lib/contexts/study/fsrs-read.js'), true, 'fsrs-read.js owns the pure first-load FSRS reads');

  for (const lazyEntry of ['ui/settings/SchedulePane.jsx']) {
    const lazyChunk = entryChunk(lazyEntry);
    assert.ok(lazyChunk, `${lazyEntry} lazy chunk must exist`);
    const lazyInputs = chunkClosureInputs(outputs, lazyChunk);
    assert.equal(lazyInputs.has('ui/settings/schedule-preview.js'), true, `${lazyEntry} uses the checked chart calculation`);
    for (const hostOnly of ['lib/service.js', 'lib/store.js']) {
      assert.equal(lazyInputs.has(hostOnly), false, `${hostOnly} stays outside the scheduling settings closure`);
    }
    assert.equal(lazyInputs.has('lib/sm2.js'), true, `${lazyEntry} still loads lib/sm2.js on demand`);
    assert.equal([...lazyInputs].some((path) => /(?:^|[/\\])ts-fsrs(?:[/\\]|$)/.test(path)), true, `${lazyEntry} still loads ts-fsrs on demand`);
  }
});

test('lib/sm2.js re-exports match fsrs-read.js identically and match ts-fsrs decay/weights', () => {
  assert.strictEqual(studyContract.LIMITS, fsrsRead.LIMITS);
  assert.strictEqual(studyContract.previewSchedule, sm2.previewSchedule);
  const sharedExports = [
    'FSRS6_WEIGHTS',
    'defaults',
    'LIMITS',
    'FOCUS_RETENTION_BOOST',
    'LEGACY_KEYS',
    'localDayDiff',
    'ratingOfGrade',
    'weightsOf',
    'spacedRepsOf',
    'isPassedToday',
    'memoryState',
    'initialReview',
    'examDayStart',
    'retrievabilityAt',
    'retrievability',
  ];
  for (const name of sharedExports) {
    assert.strictEqual(sm2[name], fsrsRead[name], `lib/sm2.js re-export ${name} must === fsrs-read.js`);
  }
  assert.deepEqual(fsrsRead.FSRS6_WEIGHTS, default_w);

  const now = '2026-06-15T12:00:00.000Z';
  const last = '2026-06-05T12:00:00.000Z';
  const review = { stability: 12.5, difficulty: 4.8, last_review: last, repetitions: 2, spaced_reps: 2 };
  assert.equal(fsrsRead.retrievability(sm2.initialReview(), now), 0);
  assert.equal(
    fsrsRead.retrievability(review, now),
    forgetting_curve(default_w, 10, 12.5),
    'default weights retrievability matches ts-fsrs forgetting_curve',
  );

  for (const [rawW20, clampedW20] of [[0.02, 0.1], [0.25, 0.25], [0.95, 0.8]]) {
    const customW = [...default_w.slice(0, 20), rawW20];
    const expectedW = [...default_w.slice(0, 20), clampedW20];
    const calc = fsrsRead.retrievabilityAt({ w: customW });
    assert.equal(calc(review, now), forgetting_curve(expectedW, 10, 12.5), `custom w[20]=${rawW20} matches ts-fsrs`);
  }
});

test('focusTargetRetention, cardScheduleSettings, schedule, mastery, and point-evidence preserve exact behavior', () => {
  assert.equal(fsrsRead.focusTargetRetention(fsrsRead.defaults, { isFocus: false }), 0.9);
  assert.equal(fsrsRead.focusTargetRetention(fsrsRead.defaults, { isFocus: true }), 0.94);
  assert.equal(fsrsRead.focusTargetRetention({ request_retention: 0.95 }, { isFocus: true }), 0.97);
  assert.equal(fsrsRead.focusTargetRetention({ request_retention: 0.9, focus_boost: false }, { isFocus: true }), 0.9);
  assert.equal(
    fsrsRead.focusTargetRetention({ request_retention: 0.88 }, { isFocus: true }),
    sm2.focusScheduleSettings({ request_retention: 0.88 }, { isFocus: true }).request_retention,
  );
  assert.throws(() => fsrsRead.focusTargetRetention({ request_retention: 0.5 }, { isFocus: true }), /request_retention/);

  const state = {
    settings: { request_retention: 0.9, maximum_interval: 36500, minimum_ease_factor: 1.3, customNote: 'keep-me' },
    courses: [{ id: 'c1', name: 'OS', focusTopics: ['Deadlock'] }],
  };
  const deck = { id: 'd1', course: 'OS', cards: [] };
  const focusCard = { id: 'q1', kind: 'flashcard', topic: 'Deadlock', prompt: 'p', answer: 'a' };
  const derived = cardScheduleSettings(state, deck, focusCard);
  assert.equal(derived.isFocus, true);
  assert.equal(derived.settings.request_retention, 0.94);
  assert.equal(derived.settings.customNote, 'keep-me');
  assert.equal('minimum_ease_factor' in derived.settings, false);

  const scheduled = sm2.schedule(sm2.initialReview(), 4, new Date(2026, 5, 1, 8), derived.settings);
  assert.equal(scheduled.algorithm, 'fsrs-6');
  assert.equal(fsrsRead.spacedRepsOf(scheduled), 1);
  assert.equal(fsrsRead.isPassedToday(scheduled, new Date(2026, 5, 1, 20)), true);
  assert.equal(fsrsRead.isPassedToday(scheduled, new Date(2026, 5, 2, 8)), false);

  const synced = syncScheduleSettings({}, undefined, { ...fsrsRead.defaults, maximum_interval: 180 });
  assert.deepEqual(synced, { request_retention: 0.9, maximum_interval: 180 });

  const dueSoon = new Date('2026-06-01T08:00:00.000Z').toISOString();
  const plan = planPath(
    [{
      id: 'd1',
      title: 'OS',
      cards: [{
        id: 'q1',
        kind: 'flashcard',
        topic: 'Deadlock',
        prompt: 'p',
        answer: 'a',
        review: { ...scheduled, due_at: dueSoon },
      }],
    }],
    () => 4,
    { mode: 'due', now: Date.parse('2026-06-05T08:00:00.000Z') },
  );
  assert.equal(plan.size, 1);
  assert.equal(plan.entries.length, 1);

  const stablePoint = evaluatePointEvidence({
    hid: 'topic:d1:Deadlock',
    key: 'topic:d1:Deadlock',
    title: 'Deadlock',
    cards: [{
      deckId: 'd1',
      cardId: 'q1',
      level: 'mastered',
      solid: true,
      weak: false,
      answeredForExam: true,
      focus: false,
      review: { stability: 120, difficulty: 3, last_review: '2026-06-01T08:00:00.000Z', repetitions: 3, spaced_reps: 3 },
    }],
    exam: { examDate: '2026-06-08', today: '2026-06-02', settings: fsrsRead.defaults },
  });
  assert.equal(stablePoint.facets.retention, 'solid');

  const focusSlipPoint = evaluatePointEvidence({
    hid: 'topic:d1:Deadlock',
    key: 'topic:d1:Deadlock',
    title: 'Deadlock',
    cards: [{
      deckId: 'd1',
      cardId: 'q1',
      level: 'mastered',
      solid: true,
      weak: false,
      answeredForExam: true,
      focus: true,
      review: { stability: 8, difficulty: 3, last_review: '2026-06-01T08:00:00.000Z', repetitions: 3, spaced_reps: 3 },
    }],
    exam: { examDate: '2026-06-08', today: '2026-06-02', settings: fsrsRead.defaults },
  });
  assert.equal(focusSlipPoint.facets.retention, 'slip');
});
