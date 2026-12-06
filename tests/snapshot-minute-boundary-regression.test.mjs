import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StudyService } from '../lib/service.js';
import { compactJobSteps } from '../lib/job-calls.js';
import { minuteOf } from '../lib/snapshot-time.js';
import { steadyMinute } from './helpers/steady-minute.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SELF = 'tests/snapshot-minute-boundary-regression.test.mjs';
// 2026-12-06T08:14:00.000Z — matches the UTC minute boundary (08:14:59 -> 08:15:00) seen in CI run 47626528360.
const MINUTE_BASE = Date.UTC(2026, 11, 6, 8, 14, 0, 0);
const MINUTE_NUMBER = Math.floor(MINUTE_BASE / 60_000);

async function isolatedService(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  const home = join(dir, 'dsh-home');
  const root = join(dir, 'library');
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose();
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return { root, service };
}

/** Remove JS comments while keeping string/template literals intact so commented-out guards cannot pass. */
function stripComments(source) {
  let out = '';
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) { out += next; i += 2; continue; }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') quote = ch;
    out += ch;
    i += 1;
  }
  return out;
}

const REAL_SNAPSHOT_IMPORT_RE = /\bfrom\s+['"][^'"]*lib\/(?:service|host)\.js['"]/;
const INVARIANCE_ASSERT_RE = /assert\.equal\(\s*[^,\n;]*\.unchanged\s*,\s*true\b|\{\s*unchanged\s*:\s*true\s*,\s*fingerprint\b|assert\.equal\(\s*[^,\n;]*\.fingerprint\s*,\s*[^,\n;]*\.fingerprint\b/;
const SNAPSHOT_CALL_RE = /\b(?:call|run|handler|handle)\(\s*(?:['"]snapshot['"]|\{\s*since\b|['"]call['"][^)\n]*['"]snapshot['"])|\bawait\s+run\(\s*\)/;
const CLOCK_PIN_RE = /\bsteadyMinute\s*\(|\bmock\.timers\.enable\s*\(\s*\{[^}]*\bapis\s*:\s*\[[^\]]*['"]Date['"]/;

/** Find top-level `test(...)` blocks that assert snapshot unchanged/fingerprint stability without pinning the minute clock first. */
export function findUnpinnedSnapshotTests(source) {
  if (!REAL_SNAPSHOT_IMPORT_RE.test(source) || !INVARIANCE_ASSERT_RE.test(source)) return [];
  const clean = stripComments(source);
  if (!REAL_SNAPSHOT_IMPORT_RE.test(clean)) return [];

  const starts = [...clean.matchAll(/^test\s*\(/gm)].map((m) => m.index);
  if (starts.length === 0) return [];

  // Identify preamble helper functions (e.g. `fixture(t)`) that enable a Date clock pin for tests that call them.
  const preamble = clean.slice(0, starts[0]);
  const pinnedHelpers = [];
  const fnRe = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
  const fnMatches = [...preamble.matchAll(fnRe)];
  for (let i = 0; i < fnMatches.length; i++) {
    const start = fnMatches[i].index;
    const end = i + 1 < fnMatches.length ? fnMatches[i + 1].index : preamble.length;
    if (CLOCK_PIN_RE.test(preamble.slice(start, end))) pinnedHelpers.push(fnMatches[i][1]);
  }
  const helperCallRe = pinnedHelpers.length > 0 ? new RegExp(`\\b(?:${pinnedHelpers.join('|')})\\s*\\(`) : null;

  const violations = [];
  for (let i = 0; i < starts.length; i++) {
    const block = clean.slice(starts[i], i + 1 < starts.length ? starts[i + 1] : clean.length);
    if (!INVARIANCE_ASSERT_RE.test(block)) continue;
    const snapMatch = SNAPSHOT_CALL_RE.exec(block);
    if (!snapMatch) continue;
    const beforeFirstSnap = block.slice(0, snapMatch.index);
    const hasPin = CLOCK_PIN_RE.test(beforeFirstSnap) || (helperCallRe ? helperCallRe.test(beforeFirstSnap) : false);
    if (!hasPin) {
      const nameMatch = block.match(/^test\s*\(\s*(['"`])([^\n]+?)\1/);
      violations.push(nameMatch ? nameMatch[2] : `test#${i + 1}`);
    }
  }
  return violations;
}

test('snapshot preserves production minute-boundary fingerprint rollover and due-count refresh', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: MINUTE_BASE + 59_800 });
  const { service } = await isolatedService(t, 'study-minute-rollover-');

  await service.store.update((s) => {
    s.decks.push({
      id: 'd1',
      title: 'Due At Next Minute',
      cards: [{
        id: 'c1',
        kind: 'flashcard',
        topic: 'Timing',
        prompt: 'When does this card fall due?',
        answer: '50ms after the next UTC minute boundary.',
        review: { repetitions: 1, interval_days: 1, ease_factor: 2.5, due_at: new Date(MINUTE_BASE + 60_050).toISOString() },
      }],
    });
  });

  const initial = await service.call('snapshot');
  assert.equal(minuteOf(initial.fingerprint), MINUTE_NUMBER);
  assert.equal(initial.decks[0].due, 0);

  // Within the same UTC minute (59.800 -> 59.950): unchanged short-circuits.
  t.mock.timers.tick(150);
  const sameMinute = await service.call('snapshot', { since: initial.fingerprint });
  assert.equal(sameMinute.unchanged, true);
  assert.equal(sameMinute.fingerprint, initial.fingerprint);

  // Crossing the UTC minute boundary (59.950 -> 60.100): fingerprint MUST roll over and surface the newly due card.
  t.mock.timers.tick(150);
  const crossedFull = await service.call('snapshot', { since: initial.fingerprint });
  assert.equal(crossedFull.unchanged, undefined, 'crossing a UTC minute boundary must refresh snapshot fingerprint');
  assert.equal(minuteOf(crossedFull.fingerprint), MINUTE_NUMBER + 1);
  assert.equal(crossedFull.decks[0].due, 1);

  const crossedPartial = await service.call('snapshot', { since: initial.fingerprint, partial: true });
  assert.equal(crossedPartial.partial, true);
  assert.equal(minuteOf(crossedPartial.fingerprint), MINUTE_NUMBER + 1);
  assert.equal(crossedPartial.decks[0].due, 1);
});

test('steadyMinute shields active-job snapshot polls across an advancing ...59_800 -> ...60_100 wall clock', async (t) => {
  const { root, service } = await isolatedService(t, 'study-steady-minute-');
  const job = {
    id: 'gen-active-rollover',
    root,
    type: 'generate',
    status: 'running',
    stage: '正在出题',
    startedAt: new Date(MINUTE_BASE + 59_000).toISOString(),
    requestedTotal: 120,
    savedCount: 45,
    steps: [],
    events: [],
    waits: [],
  };
  const pushSteps = (from, to) => {
    for (let i = from; i <= to; i++) {
      job.steps.push({
        id: `step-${i}`,
        stage: 'authoring',
        kind: i % 3 === 0 ? 'review' : 'author',
        part: i,
        status: i === to ? 'running' : 'complete',
        startedAt: new Date(MINUTE_BASE + 59_500).toISOString(),
        ...(i < to ? { finishedAt: new Date(MINUTE_BASE + 59_600).toISOString() } : {}),
      });
      compactJobSteps(job);
    }
  };
  pushSteps(1, 100);
  service.runtime.work.jobs.set(job.id, job);

  let wallMs = MINUTE_BASE + 59_800;
  t.mock.method(Date, 'now', () => wallMs);

  // Without steadyMinute: advancing the wall clock across :00 breaks poll600 unchanged invariance.
  const unpinned = await service.call('snapshot');
  job.steps.at(-1).status = 'complete';
  pushSteps(101, 200);
  wallMs = MINUTE_BASE + 60_100;
  const raced = await service.call('snapshot', { since: unpinned.fingerprint });
  assert.equal(raced.unchanged, undefined);
  assert.equal(minuteOf(raced.fingerprint), MINUTE_NUMBER + 1);

  // With steadyMinute applied on top of an advancing ...59_800 -> ...60_100 clock, polling stays unchanged while time still moves.
  wallMs = MINUTE_BASE + 59_800;
  await t.test('inside steadyMinute window', async (st) => {
    steadyMinute(st);
    const startNow = Date.now();
    const first = await service.call('snapshot');
    job.steps.at(-1).status = 'complete';
    pushSteps(201, 600);
    wallMs = MINUTE_BASE + 60_100;
    const poll600 = await service.call('snapshot', { since: first.fingerprint });
    assert.equal(poll600.unchanged, true);
    assert.equal(poll600.fingerprint, first.fingerprint);
    assert.equal(Date.now() - startNow, 300, 'elapsed wall time still advances monotonically');
  });
});

test('every snapshot unchanged/fingerprint invariance test in tests/*.test.mjs pins the minute clock before polling', async () => {
  const entries = (await readdir(join(REPO_ROOT, 'tests'))).filter((name) => name.endsWith('.test.mjs')).sort();
  const offenders = [];
  for (const name of entries) {
    const rel = `tests/${name}`;
    if (rel === SELF) continue;
    const source = await readFile(join(REPO_ROOT, rel), 'utf8');
    for (const testName of findUnpinnedSnapshotTests(source)) offenders.push(`${rel}: ${testName}`);
  }
  assert.deepEqual(
    offenders,
    [],
    'snapshot unchanged/fingerprint invariance tests must pin the clock (steadyMinute(t) or mock.timers Date) before the first snapshot call',
  );
});

test('findUnpinnedSnapshotTests flags bare or commented-out clock guards and accepts valid pins', () => {
  const bare = [
    "import { StudyService } from '../lib/service.js';",
    "test('bare unchanged poll', async () => {",
    "  const first = await service.call('snapshot');",
    "  const poll = await service.call('snapshot', { since: first.fingerprint });",
    '  assert.equal(poll.unchanged, true);',
    '});',
  ].join('\n');
  assert.deepEqual(findUnpinnedSnapshotTests(bare), ['bare unchanged poll']);

  const commentedOut = [
    "import { StudyService } from '../lib/service.js';",
    "test('commented guard', async (t) => {",
    '  // steadyMinute(t);',
    "  const first = await service.call('snapshot');",
    "  const poll = await service.call('snapshot', { since: first.fingerprint });",
    '  assert.equal(poll.unchanged, true);',
    '});',
  ].join('\n');
  assert.deepEqual(findUnpinnedSnapshotTests(commentedOut), ['commented guard']);

  const pinTooLate = [
    "import { StudyService } from '../lib/service.js';",
    "test('pin after first snapshot', async (t) => {",
    "  const first = await service.call('snapshot');",
    '  steadyMinute(t);',
    "  const after = await service.call('snapshot');",
    '  assert.equal(after.fingerprint, first.fingerprint);',
    '});',
  ].join('\n');
  assert.deepEqual(findUnpinnedSnapshotTests(pinTooLate), ['pin after first snapshot']);

  const pinnedDirectly = [
    "import { StudyService } from '../lib/service.js';",
    "test('pinned poll', async (t) => {",
    '  steadyMinute(t);',
    "  const first = await service.call('snapshot');",
    "  const poll = await service.call('snapshot', { since: first.fingerprint });",
    '  assert.equal(poll.unchanged, true);',
    '});',
  ].join('\n');
  assert.deepEqual(findUnpinnedSnapshotTests(pinnedDirectly), []);

  const pinnedViaFixture = [
    "import { StudyService } from '../lib/service.js';",
    'async function fixture(t) {',
    "  t.mock.timers.enable({ apis: ['Date'], now: 1000 });",
    '  return { service: new StudyService(root) };',
    '}',
    "test('fixture pinned', async (t) => {",
    '  const { service } = await fixture(t);',
    "  const first = await service.call('snapshot');",
    "  assert.deepEqual(await service.call('snapshot', { since: first.fingerprint }), { unchanged: true, fingerprint: first.fingerprint });",
    '});',
  ].join('\n');
  assert.deepEqual(findUnpinnedSnapshotTests(pinnedViaFixture), []);
});
