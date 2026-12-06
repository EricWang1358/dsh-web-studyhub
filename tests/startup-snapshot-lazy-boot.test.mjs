import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { withAttemptHistory } from '../lib/contexts/study/active-attempts.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

async function probeSubprocess(script, extraEnv = {}) {
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: REPO_ROOT,
    env: { ...process.env, NODE_NO_WARNINGS: '1', ...extraEnv },
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

async function makeTempLib(t, prefix = 'startup-lazy-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  return dir;
}

const FORBIDDEN_SNAPSHOT_MODULES = [
  'lib/contexts/audio/index.js',
  'lib/contexts/generation/operations.js',
  'lib/contexts/generation/jobs/generation.js',
  'lib/contexts/study/index.js',
  'lib/contexts/coach/index.js',
  'lib/live.js',
  'lib/mineru-install.js',
  'lib/marker-install.js',
  'lib/pdf-chunker.js',
];

test('cold import of service.js and first snapshot on empty runtime & desktop sidecar stay lean', async () => {
  const serviceProbe = await probeSubprocess(`
    import { registerHooks } from 'node:module';
    const loaded = new Set();
    registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file://')) loaded.add(url.replaceAll('\\\\', '/'));
        return nextLoad(url, context);
      },
    });
    await import('./lib/service.js');
    console.log(JSON.stringify({ loadedCount: loaded.size, loaded: [...loaded] }));
  `);

  assert.ok(
    serviceProbe.loadedCount <= 220,
    `expected <= 220 modules on cold lib/service.js import after schema split, got ${serviceProbe.loadedCount}`,
  );
  for (const leaked of [
    'lib/contexts/materials/mark-current.js',
    'lib/contexts/materials/folder-suggest.js',
    'lib/contexts/materials/course-suggest.js',
  ]) {
    assert.equal(serviceProbe.loaded.some(u => u.includes(leaked)), false, `cold service.js must not load ${leaked}`);
  }

  const runtimeProbe = await probeSubprocess(`
    import { registerHooks } from 'node:module';
    import { mkdtempSync, rmSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    const loaded = new Set();
    registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file://')) loaded.add(url.replaceAll('\\\\', '/'));
        return nextLoad(url, context);
      },
    });
    const root = mkdtempSync(join(tmpdir(), 'startup-rt-snap-'));
    try {
      const { createStudyRuntime } = await import('./lib/runtime/builtins.js');
      const rt = createStudyRuntime(root);
      const snap = await rt.call('snapshot', {});
      const lazyLoad = rt.diagnostics().lazyLoad;
      const uploadsLoaded = rt.uploads !== null;
      await rt.dispose();
      console.log(JSON.stringify({
        hasFingerprint: typeof snap.fingerprint === 'string' && snap.fingerprint.length > 0,
        loadedCount: loaded.size,
        loaded: [...loaded],
        lazyLoad,
        uploadsLoaded,
      }));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  `);

  assert.equal(runtimeProbe.hasFingerprint, true);
  assert.deepEqual(runtimeProbe.lazyLoad.contextsLoaded, ['library']);
  assert.equal(runtimeProbe.uploadsLoaded, false, 'snapshot must not eagerly initialize uploads registry');
  assert.ok(runtimeProbe.loadedCount <= 600, `expected <= 600 modules after first snapshot, got ${runtimeProbe.loadedCount}`);
  for (const needle of FORBIDDEN_SNAPSHOT_MODULES) {
    assert.equal(
      runtimeProbe.loaded.some(u => u.includes(needle)),
      false,
      `empty-library first snapshot must not load ${needle}`,
    );
  }

  const sidecarProbe = await probeSubprocess(`
    import { registerHooks } from 'node:module';
    import { randomBytes } from 'node:crypto';
    import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    import { PassThrough } from 'node:stream';
    const loaded = new Set();
    registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file://')) loaded.add(url.replaceAll('\\\\', '/'));
        return nextLoad(url, context);
      },
    });
    const work = mkdtempSync(join(tmpdir(), 'startup-sidecar-snap-'));
    const libDir = join(work, 'library');
    mkdirSync(libDir, { recursive: true });
    const token = randomBytes(32).toString('hex');
    try {
      const { composeDesktopSidecar } = await import('./packages/studyhub-desktop/entry/sidecar.mjs');
      const sidecar = await composeDesktopSidecar({
        token,
        stderr: new PassThrough(),
        env: { ...process.env, DSH_HOME: join(work, 'dsh-home'), STUDYHUB_LIBRARY: libDir },
      });
      const res = await fetch(sidecar.baseUrl + '/api/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Study-Token': token },
        body: JSON.stringify({ action: 'snapshot', args: {} }),
      });
      const json = await res.json();
      await sidecar.shutdown();
      console.log(JSON.stringify({ ok: json.ok, loadedCount: loaded.size, loaded: [...loaded] }));
    } finally {
      rmSync(work, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  `);

  assert.equal(sidecarProbe.ok, true);
  for (const needle of FORBIDDEN_SNAPSHOT_MODULES) {
    assert.equal(
      sidecarProbe.loaded.some(u => u.includes(needle)),
      false,
      `desktop sidecar first snapshot must not load ${needle}`,
    );
  }
});

test('audio recovery preflight loads audio when batches, archive, history, convertHome, or audio-failed inbox exist', async t => {
  // 1. audio-batches manifest
  {
    const root = await makeTempLib(t, 'startup-audio-batch-');
    const batchId = 'batch_12345678';
    const batchDir = join(root, 'audio-batches', batchId);
    await mkdir(batchDir, { recursive: true });
    await writeFile(join(batchDir, 'manifest.json'), JSON.stringify({
      id: batchId,
      kind: 'single',
      args: { path: join(root, 'lecture.mp3'), filename: 'lecture.mp3' },
      job: { id: 'job_audio_1', type: 'audio-import', filename: 'lecture.mp3', status: 'running', phase: 'transcribe', done: 0, total: 1 },
    }));
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    const snap = await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'));
    assert.ok(snap.jobs.some(j => j.id === 'job_audio_1'), 'manifest batch must be recovered into snapshot.jobs');
  }

  // 2. inbox audio-failed letter
  {
    const root = await makeTempLib(t, 'startup-audio-inbox-');
    const rtSeed = createStudyRuntime(root);
    await rtSeed.storage.update(state => {
      state.inbox = [{ id: 'letter-1', kind: 'audio-failed', jobId: 'legacy-job-1', filename: 'class.mp3', at: '2026-01-01T00:00:00.000Z' }];
    });
    await rtSeed.dispose();

    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    const snap = await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'));
    assert.ok(snap.jobs.some(j => j.id === 'legacy-job-1'), 'legacy audio-failed inbox letter must recover');
  }

  // 3. job-archive.json
  {
    const root = await makeTempLib(t, 'startup-audio-archive-');
    await writeFile(join(root, 'job-archive.json'), JSON.stringify({ version: 1, records: [] }));
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'));
  }

  // 4. conversion-history/
  {
    const root = await makeTempLib(t, 'startup-audio-history-');
    const histDir = join(root, 'conversion-history');
    await mkdir(histDir, { recursive: true });
    await writeFile(join(histDir, 'conv_12345678.json'), JSON.stringify({ version: 1, id: 'conv_12345678', status: 'running' }));
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'));
  }

  // 5. convertHome(root) with isolated DSH_HOME
  {
    const work = await makeTempLib(t, 'startup-audio-convert-');
    const root = join(work, 'lib');
    const dshHomeDir = join(work, 'dsh-home');
    await mkdir(root, { recursive: true });
    const prevDshHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dshHomeDir;
    t.after(() => {
      if (prevDshHome === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = prevDshHome;
    });
    const { convertHome } = await import('../lib/mineru-paths.js');
    const jobDir = join(convertHome(root), 'jobs', 'conv_job_1234');
    await mkdir(jobDir, { recursive: true });
    await writeFile(join(jobDir, 'manifest.json'), JSON.stringify({
      id: 'conv_job_1234',
      kind: 'pdf-convert',
      filename: 'book.pdf',
      sourceHash: 'abc12345',
      totalPages: 4,
      chunks: [{ index: 0, startPage: 1, endPage: 4, pages: 4, state: 'pending' }],
      createdAt: '2026-01-01T00:00:00.000Z',
    }));
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    const snap = await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'));
    assert.ok(snap.jobs.some(j => j.id === 'conv_job_1234'), 'interrupted PDF conversion must recover');
  }
});

test('job.control resume bypasses negative audio preflight cache and non-ENOENT fs errors fail open', async t => {
  // 1. job.control { action: 'resume' } forces again: true
  {
    const root = await makeTempLib(t, 'startup-audio-again-');
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.deepEqual(rt.diagnostics().lazyLoad.contextsLoaded, ['library']);
    await assert.rejects(() => rt.call('job.control', { id: 'missing-job', action: 'resume' }));
    assert.ok(
      rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'),
      'job.control resume must bypass negative preflight cache and invoke audio recovery',
    );
  }

  // 2. Regular file at <root>/audio-batches causes ENOTDIR -> fail open [C43]
  {
    const root = await makeTempLib(t, 'startup-audio-enotdir-');
    await writeFile(join(root, 'audio-batches'), 'not-a-directory');
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.ok(
      rt.diagnostics().lazyLoad.contextsLoaded.includes('audio'),
      'ENOTDIR on audio-batches must fail open to real audio.v1:recover',
    );
  }

  // 3. Regular file at <root>/generation-runs causes ENOTDIR -> fail open [C43]
  {
    const root = await makeTempLib(t, 'startup-gen-enotdir-');
    await writeFile(join(root, 'generation-runs'), 'not-a-directory');
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.ok(
      rt.diagnostics().lazyLoad.contextsLoaded.includes('generation'),
      'ENOTDIR on generation-runs must fail open to real generation.v1:coverage.recover',
    );
  }
});

test('generation recovery preflight detects interrupted drafts, generation-runs files, and invalidates on stamp change', async t => {
  const interruptedDraft = {
    id: 'draft-cov-1',
    title: 'Coverage Draft',
    course: 'CS101',
    cards: [],
    editorial: {
      generation: { kind: 'quiz', sourceIds: ['src-1'] },
      coverageRun: { jobId: 'cov-job-1', state: 'running', startedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
      coverageSpec: { level: 'standard', goal: 10, mustCover: 2, rounds: [{ round: 1, status: 'pending', questions: 5, sections: ['s1'] }] },
    },
  };

  // 1. Seeded interrupted coverage draft recovers on first snapshot
  {
    const root = await makeTempLib(t, 'startup-gen-draft-');
    const rtSeed = createStudyRuntime(root);
    await rtSeed.storage.update(state => { state.drafts = [interruptedDraft]; });
    await rtSeed.dispose();

    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    const snap = await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('generation'));
    assert.ok(snap.jobs.some(j => j.id === 'cov-job-1'), 'interrupted coverage run draft must recover into snapshot.jobs');
  }

  // 2. Seeded generation-runs/ file triggers generation load
  {
    const root = await makeTempLib(t, 'startup-gen-runs-');
    const runsDir = join(root, 'generation-runs');
    await mkdir(runsDir, { recursive: true });
    await writeFile(join(runsDir, 'run-1.json'), JSON.stringify({ kind: 'generation-run', id: 'run-1', definition: 'generation', args: {} }));
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('generation'));
  }

  // 3. Clean initial snapshot -> library mutation adds interrupted draft -> next snapshot invalidates cache and recovers
  {
    const root = await makeTempLib(t, 'startup-gen-invalidate-');
    const rt = createStudyRuntime(root);
    t.after(() => rt.dispose());
    await rt.call('snapshot', {});
    assert.equal(rt.diagnostics().lazyLoad.contextsLoaded.includes('generation'), false);
    await rt.storage.update(state => { state.drafts = [interruptedDraft]; });
    const snap2 = await rt.call('snapshot', {});
    assert.ok(rt.diagnostics().lazyLoad.contextsLoaded.includes('generation'));
    assert.ok(snap2.jobs.some(j => j.id === 'cov-job-1'));
  }
});

test('study.v1:state.read preserves withAttemptHistory parity without loading study context', async t => {
  const root = await makeTempLib(t, 'startup-study-parity-');
  const seededRuns = [
    {
      id: 'run-written',
      mode: 'exam',
      examKinds: 'written',
      submittedAt: '2026-01-01T00:10:00.000Z',
      deckId: 'd1',
      entries: [
        { card: { id: 'c1' }, deckId: 'd1' },
        { card: { id: 'c2' }, deckId: 'd1' },
      ],
    },
    {
      id: 'run-case',
      mode: 'exam',
      examKinds: 'case',
      submittedAt: '2026-01-01T00:20:00.000Z',
      deckId: 'd2',
      entries: [
        { card: { id: 'c3' }, deckId: 'd2', spentMs: 42000 },
      ],
    },
  ];
  const seededAttempts = [
    { id: 'a1', runId: 'run-written', deckId: 'd1', quiz_id: 'c1', assessment: 'graded', elapsed_ms: 50000 },
    { id: 'a2', runId: 'run-written', deckId: 'd1', quiz_id: 'c2', assessment: 'graded', elapsed_ms: 90000 },
    { id: 'a3', runId: 'run-written', deckId: 'd1', quiz_id: 'c1', assessment: 'graded', elapsed_ms: 1000, voidedAt: '2026-01-01T00:11:00.000Z' },
    { id: 'a4', runId: 'run-case', deckId: 'd2', quiz_id: 'c3', assessment: 'rubric', elapsed_ms: 999999 },
  ];

  const rtSeed = createStudyRuntime(root);
  await rtSeed.storage.update(state => {
    state.runs = seededRuns;
    state.attempts = seededAttempts;
  });
  await rtSeed.dispose();

  const rt = createStudyRuntime(root);
  t.after(() => rt.dispose());
  const readAttemptsOnly = await rt.invoke('study.v1', 'state.read', { fields: ['attempts'] });
  const expected = withAttemptHistory({ attempts: seededAttempts, runs: seededRuns });

  assert.equal(rt.diagnostics().lazyLoad.contextsLoaded.includes('study'), false, 'state.read must not load study context');
  assert.deepEqual(readAttemptsOnly.attempts, expected.attempts);
  assert.equal('runs' in readAttemptsOnly, false, 'unrequested runs field must be omitted');
});

test('coach.status and coach.activity match coach/worker parity without loading coach context', async t => {
  const root = await makeTempLib(t, 'startup-coach-parity-');
  const rt = createStudyRuntime(root, { coach: true, complete: async () => '{}' });
  t.after(() => rt.dispose());

  await rt.storage.update(state => {
    state.learner = {
      consent: { prep: true },
      goal: 'exam',
      preferences: [],
      summary: '',
      bullets: [],
      atomicFacts: [],
      signals: { got: 1, confused: 0, easy: 0, hard: 0, up: 0, down: 0 },
      levels: {},
      solutionExposures: [],
      examCoach: {},
      updatedAt: null,
      memoryRevision: 0,
      prepRevision: 0,
    };
    state.prepared = [
      { id: 'p1', status: 'ready', originDeckId: 'd1', originCardId: 'c1', reason: 'wrong', createdAt: '2026-01-01T00:00:00.000Z', card: { prompt: 'Variant Q1' } },
      { id: 'p2', status: 'used', originDeckId: 'd1', originCardId: 'c2', reason: 'wrong', createdAt: '2026-01-01T00:00:00.000Z', card: { prompt: 'Used Q2' } },
    ];
  });

  rt.work.coachTasks.set(root, [
    { id: 't1', kind: 'prep', label: '备题', status: 'failed', message: '模型超时', cardIds: ['c3'], startedAt: '2026-01-02T00:00:00.000Z', finishedAt: '2026-01-02T00:01:00.000Z' },
    { id: 't2', kind: 'prep', label: '备题中', status: 'running', cardIds: ['c4'], startedAt: '2026-01-02T00:02:00.000Z' },
  ]);

  const statusFast = await rt.invoke('coach.v1', 'coach.status');
  const activityFast = await rt.invoke('coach.v1', 'coach.activity');
  assert.equal(rt.diagnostics().lazyLoad.contextsLoaded.includes('coach'), false, 'coach.status/activity must not load coach context');

  // Compare against coach/worker.js directly
  const { createCoachWorker } = await import('../lib/contexts/coach/worker.js');
  const worker = { store: { root }, coach: true, light: async () => '{}', workOwner: Symbol('cmp') };
  createCoachWorker(worker, rt.work);
  const stored = await rt.storage.read();
  assert.deepEqual(statusFast, worker.coachStatus(stored));
  assert.deepEqual(activityFast, worker.coachActivity());
});

test('recovery preflight memoizes unchanged snapshot polls with zero extra fs syscalls and backup.upload still works', async t => {
  const root = await makeTempLib(t, 'startup-preflight-memo-');
  const { createRecoveryPreflight } = await import('../lib/runtime/snapshot-preflight.js');
  const counts = { readdir: 0, access: 0, inbox: 0, drafts: 0, stamp: 0 };
  let currentStamp = 'stamp-1';
  const fsOps = {
    readdir: async () => { counts.readdir += 1; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
    access: async () => { counts.access += 1; throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); },
  };
  const preflight = createRecoveryPreflight({
    root,
    readStamp: async () => { counts.stamp += 1; return currentStamp; },
    isLoaded: () => false,
    fsOps,
  });

  const readInbox = async () => { counts.inbox += 1; return []; };
  const readDrafts = async () => { counts.drafts += 1; return []; };

  assert.equal(await preflight.shouldRecoverAudio({ readInbox }), false);
  assert.equal(await preflight.shouldRecoverGeneration({ readDrafts }), false);
  const afterFirst = { ...counts };
  assert.ok(afterFirst.readdir >= 4 && afterFirst.access === 1 && afterFirst.inbox === 1 && afterFirst.drafts === 1);

  // Unchanged polls: zero extra readdir, access, inbox, or drafts calls
  for (let i = 0; i < 5; i += 1) {
    assert.equal(await preflight.shouldRecoverAudio({ readInbox }), false);
    assert.equal(await preflight.shouldRecoverGeneration({ readDrafts }), false);
  }
  assert.equal(counts.readdir, afterFirst.readdir, 'unchanged polls must not repeat readdir');
  assert.equal(counts.access, afterFirst.access, 'unchanged polls must not repeat access');
  assert.equal(counts.inbox, afterFirst.inbox, 'unchanged polls must not re-read inbox');
  assert.equal(counts.drafts, afterFirst.drafts, 'unchanged polls must not re-read drafts');

  // Stamp change invalidates generation preflight only
  currentStamp = 'stamp-2';
  assert.equal(await preflight.shouldRecoverGeneration({ readDrafts }), false);
  assert.equal(counts.readdir, afterFirst.readdir + 1);
  assert.equal(counts.drafts, afterFirst.drafts + 1);

  // Scoped uploads: backup.upload.start still initializes uploads on demand
  const rt = createStudyRuntime(root);
  t.after(() => rt.dispose());
  await rt.call('snapshot', {});
  assert.equal(rt.uploads, null);
  const started = await rt.call('backup.upload.start', { name: 'backup.json', size: 128 });
  assert.ok(started.uploadId);
  assert.ok(rt.uploads !== null);
  await rt.call('backup.upload.cancel', { uploadId: started.uploadId });
});
