import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { createJobServices } from '../lib/runtime/jobs.js';
import { answerFollowup } from '../lib/followup.js';
import { MINUTE_AT } from '../lib/snapshot-time.js';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const normalize = (p) => p.replaceAll('\\', '/');

const ENTRY_POINTS = [
  'lib/runtime/jobs.js',
  'lib/source-query.js',
  'lib/followup.js',
  'lib/contexts/notes/contracts.js',
  'lib/contexts/library/snapshot-operations.js',
];

const FORBIDDEN_MODULES = [
  'lib/audio-batch.js',
  'lib/study-contracts.js',
  'lib/generation.js',
  'lib/office/docx.js',
  'lib/office/pptx.js',
  'lib/office/ppt.js',
  'lib/office/cfb.js',
  'lib/office/slide-text.js',
  'lib/legacy.js',
  'lib/jev-operations.js',
  'lib/course-book-rebuild.js',
  'lib/course-book-export.js',
  'lib/custom-apply.js',
  'companion-template/render-html.js',
  'lib/contexts/library/operations.js',
  'lib/contexts/library/content-search.js',
  'lib/contexts/notes/jobs/submit-daily-recap.js',
  'lib/contexts/materials/mark-current.js',
  'lib/contexts/materials/folder-suggest.js',
];

function staticClosureOf(metafile, entry) {
  const visited = new Set();
  const queue = [normalize(entry)];
  while (queue.length) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);
    for (const imp of metafile.inputs[current]?.imports || []) {
      if (imp.external || imp.kind === 'dynamic-import') continue;
      const target = normalize(imp.path);
      if (!visited.has(target)) queue.push(target);
    }
  }
  return [...visited];
}

test('static import closures of lean snapshot and decoupled modules exclude heavy action-only trees', async () => {
  const { metafile } = await build({
    entryPoints: ENTRY_POINTS,
    absWorkingDir: REPO_ROOT,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    metafile: true,
    logLevel: 'silent',
    outdir: join(tmpdir(), 'study-snapshot-closure-meta-only'),
  });

  const violations = [];
  for (const entry of ENTRY_POINTS) {
    const closure = staticClosureOf(metafile, entry);
    assert.ok(closure.length > 0, `expected non-empty static closure for ${entry}`);
    for (const needle of FORBIDDEN_MODULES) {
      const hits = closure.filter((file) => file.includes(needle));
      if (hits.length) violations.push({ entry, needle, hits });
    }
  }
  assert.deepEqual(violations, [], `Forbidden modules leaked into static closures: ${JSON.stringify(violations, null, 2)}`);
});

test('lean snapshot actions, lazy library.context, lazy followup parseJson, and lazy pruneJobs audio eviction work end-to-end', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'study-lean-snap-'));
  let rt;
  try {
    rt = createStudyRuntime(tmpDir);

    const snap = await rt.call('snapshot', {});
    assert.equal(snap.root, tmpDir);
    assert.equal(typeof snap.fingerprint, 'string');
    assert.ok(Array.isArray(snap.decks) && Array.isArray(snap.sources) && Array.isArray(snap.notes));
    assert.deepEqual(snap.materialFolders, { folders: [], items: {} });
    assert.deepEqual(rt.diagnostics().lazyLoad.contextsLoaded, ['library']);

    const unchanged = await rt.call('snapshot', { since: snap.fingerprint });
    assert.deepEqual(unchanged, { unchanged: true, fingerprint: snap.fingerprint });

    const fpParts = JSON.parse(snap.fingerprint);
    const earlierMinute = fpParts[MINUTE_AT] - 1;
    if (new Date(earlierMinute * 60000).toDateString() === new Date(fpParts[MINUTE_AT] * 60000).toDateString()) {
      const partial = await rt.call('snapshot', { since: JSON.stringify(fpParts.with(MINUTE_AT, earlierMinute)), partial: true });
      assert.equal(partial.partial, true);
      assert.equal(partial.fingerprint, snap.fingerprint);
    }

    const rev = await rt.call('library.revision', {});
    assert.equal(rev.root, tmpDir);
    assert.equal(typeof rev.revision, 'number');

    const notified = await rt.call('library.notifyChanged', { source: 'test', reason: 'lean-check' });
    assert.equal(notified.ok, true);
    assert.equal(notified.notified, true);
    assert.equal(notified.root, tmpDir);

    const refreshed = await rt.call('ui.refresh', { source: 'test-ui', reason: 'refresh-check' });
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.notified, true);
    assert.equal(refreshed.root, tmpDir);

    // Seamless transition from lean snapshot to full library/operations.js + lazy study-contracts.js
    const ctx = await rt.call('library.context', { area: 'sources' });
    assert.equal(ctx.library, tmpDir);
    assert.equal(ctx.area, 'sources');
    assert.equal(typeof ctx.contract, 'string');
    assert.ok(ctx.contract.length > 0 && Array.isArray(ctx.areas) && ctx.areas.includes('sources'));

    // Lazy generation.js parseJson inside answerFollowup
    const card = { kind: 'quiz', topic: 'Entropy', prompt: 'What is ΔS?', answer: '>= 0' };
    const followup = await answerFollowup(
      async () => '```json\n{"question":"Why is ΔS >= 0?","answer":"By the second law."}\n```',
      card,
      'Why is ΔS >= 0?',
      { language: 'en' },
    );
    assert.equal(followup.question, 'Why is ΔS >= 0?');
    assert.equal(followup.answer, 'By the second law.');

    // Lazy audio-batch.js inside pruneJobs() when evicting finished audio batch past 100 jobs
    const batchId = 'batch_evict_01';
    const batchDir = join(tmpDir, 'audio-batches', batchId);
    await mkdir(batchDir, { recursive: true });
    await writeFile(join(batchDir, 'manifest.json'), JSON.stringify({ id: batchId }));

    const jobs = new Map();
    jobs.set('audio-oldest', {
      id: 'audio-oldest', root: tmpDir, batchId, status: 'complete',
      startedAt: '2025-01-01T00:00:00.000Z', finishedAt: '2025-01-01T00:01:00.000Z',
    });
    for (let i = 0; i < 100; i += 1) {
      jobs.set(`fill-${i}`, {
        id: `fill-${i}`, root: tmpDir, status: 'complete',
        startedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
        finishedAt: new Date(Date.UTC(2026, 0, 1, 1, i)).toISOString(),
      });
    }
    const jobServices = createJobServices({
      jobs, retryable: new Map(), generationControllers: new Map(), jobOutputs: { read: () => null },
    });
    await jobServices.pruneJobs();
    assert.equal(jobs.has('audio-oldest'), false, 'oldest audio batch job must be evicted');
    await assert.rejects(() => stat(batchDir), { code: 'ENOENT' });
  } finally {
    await rt?.dispose?.();
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('snapshot executes independent async reads concurrently (maxConcurrent >= 2)', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'study-snap-conc-'));
  try {
    const { createSnapshotOperations } = await import('../lib/contexts/library/snapshot-operations.js');
    let inFlight = 0, maxConcurrent = 0, arrived = 0, releaseBarrier;
    const barrier = new Promise((resolve) => { releaseBarrier = resolve; });

    const enterBarrier = async () => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      arrived += 1;
      if (arrived >= 2) releaseBarrier();
      else {
        let timer;
        await Promise.race([barrier, new Promise((resolve) => { timer = setTimeout(resolve, 150); })]);
        clearTimeout(timer);
      }
      inFlight -= 1;
    };

    const minimalState = {
      revision: 1, settings: {}, sources: [], documents: [], decks: [], drafts: [],
      attempts: [], runs: [], oralRuns: [], notes: [], courses: [], skeletons: [],
      topicGroups: [], inbox: [], workflowSessions: [], csdnHome: '',
    };

    const ops = createSnapshotOperations({
      state: {
        root: tmpDir,
        load: async () => { await enterBarrier(); return { stamp: 'stamp-conc-1', state: minimalState, storageIssues: [] }; },
        stamp: async () => 'stamp-conc-1',
        read: async () => minimalState,
      },
      complete: false, coach: false, light: false, language: 'zh',
      coachActivity: async () => { await enterBarrier(); return [[], 0]; },
      coachStatus: async () => ({ enabled: false, ready: 0, tasks: [] }),
      materialFoldersView: () => ({ folders: [], items: {} }),
      work: { jobs: new Map() },
      jobServices: {},
    });

    const snap = await ops.snapshot({});
    assert.equal(snap.root, tmpDir);
    assert.ok(maxConcurrent >= 2, `expected independent snapshot reads to overlap (maxConcurrent >= 2), got ${maxConcurrent}`);
  } finally {
    await rm(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('daily-view isRunning stays pure before daily.js loads and tracks live generations once daily.js loads', async () => {
  const { dailyNoteView, isRunning } = await import('../lib/contexts/notes/contracts.js');
  const stale = { id: 'stale-gen', status: 'running', pid: process.pid, session: 'prior-session' };
  assert.equal(isRunning(stale), false);
  assert.equal(dailyNoteView({ decks: [], sources: [] }, { id: 'n-stale', title: 'Stale', cards: [], generation: stale }).generation.status, 'interrupted');

  const { stampGeneration, trackGeneration } = await import('../lib/contexts/notes/daily.js');
  const controller = new AbortController();
  const stamped = stampGeneration({ id: 'live-gen-1' });
  const untrack = trackGeneration('live-gen-1', controller.signal);
  try {
    assert.equal(isRunning(stamped), true);
    assert.equal(dailyNoteView({ decks: [], sources: [] }, { id: 'n-live', title: 'Live', cards: [], generation: stamped }).generation.status, 'running');
    controller.abort();
    assert.equal(isRunning(stamped), false);
    assert.equal(dailyNoteView({ decks: [], sources: [] }, { id: 'n-live', title: 'Live', cards: [], generation: stamped }).generation.status, 'interrupted');
  } finally {
    untrack();
  }
});
