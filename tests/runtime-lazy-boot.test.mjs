import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJobRegistry } from '../lib/jobs/registry.js';
import { ACTION_MANIFEST, createBuiltinEnvironment, createEffectScope, createStudyRuntime, fullContextIds } from '../lib/runtime/builtins.js';
import { StudyRuntime } from '../lib/runtime.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

/** Run an isolated Node subprocess with module.registerHooks to capture every file:// module loaded. */
async function probeSubprocessImport(script) {
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: REPO_ROOT,
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

test('cold import of builtins.js and service.js stays under module budget and skips heavy contexts/jobs/cordis', async () => {
  const result = await probeSubprocessImport(`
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
    const { StudyService } = await import('./lib/service.js');
    const root = mkdtempSync(join(tmpdir(), 'lazy-boot-probe-'));
    try {
      const svc = new StudyService(root);
      const diag = svc.runtime.diagnostics();
      const desc = svc.runtime.describe();
      const hasSnapshot = svc.runtime.hasAction('snapshot');
      const hasReviewStart = svc.runtime.hasAction('review.start');
      const hasBookExplanation = svc.runtime.hasAction('generation.courseBook.explanation');
      await svc.dispose();
      console.log(JSON.stringify({
        loadedCount: loaded.size,
        loaded: [...loaded],
        lazyLoad: diag.lazyLoad,
        domainCount: desc.length,
        opCount: desc.reduce((n, d) => n + d.operations.length, 0),
        hasSnapshot,
        hasReviewStart,
        hasBookExplanation,
      }));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  `);

  assert.equal(result.domainCount, fullContextIds.length);
  assert.equal(result.opCount, 553);
  assert.equal(result.hasBookExplanation, true);
  assert.equal(result.hasSnapshot, true);
  assert.equal(result.hasReviewStart, true);
  assert.ok(result.loadedCount <= 390, `expected <= 390 loaded modules on unified cold boot, got ${result.loadedCount}`);

  const forbidden = [
    '@deepseek-ai/cordis',
    '@deepseek-ai/dsh-tools',
    '@deepseek-ai/dsh-llm',
    'pdfjs-dist',
    'lib/contexts/generation/jobs/generation.js',
    'lib/contexts/audio/jobs/single-import.js',
    'lib/contexts/generation/operations.js',
    'lib/contexts/audio/index.js',
    'lib/contexts/library/index.js',
    'lib/contexts/study/index.js',
    'lib/contexts/coach/index.js',
    'lib/contexts/notes/index.js',
    'lib/contexts/workflows/index.js',
    'lib/live.js',
    'lib/runtime/jobs.js',
  ];
  for (const needle of forbidden) {
    assert.equal(
      result.loaded.some((u) => u.includes(needle)),
      false,
      `cold boot must not eagerly load ${needle}`,
    );
  }

  assert.ok(result.lazyLoad && typeof result.lazyLoad === 'object', 'diagnostics().lazyLoad must exist');
  assert.deepEqual(result.lazyLoad.contextsLoaded, []);
  assert.deepEqual(result.lazyLoad.jobsLoaded, []);
  assert.equal(typeof result.lazyLoad.installMs, 'number');
  assert.ok(result.lazyLoad.installMs >= 0);
  assert.equal(result.lazyLoad.totalLazyLoadMs, 0);
});

test('unified desktop shell and runtime tool entrypoints stay under cold-import budgets without cordis or dsh-tools', async () => {
  const probeEntry = (entry) => probeSubprocessImport(`
    import { registerHooks } from 'node:module';
    const loaded = new Set();
    registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file://')) loaded.add(url.replaceAll('\\\\', '/'));
        return nextLoad(url, context);
      },
    });
    await import(${JSON.stringify(entry)});
    console.log(JSON.stringify({ loadedCount: loaded.size, loaded: [...loaded] }));
  `);

  const [configStore, localServer, desktopHost, runtimeTools] = await Promise.all([
    probeEntry('./packages/studyhub-desktop/adapters/storage/config-store.mjs'),
    probeEntry('./packages/studyhub-desktop/adapters/http/local-server.mjs'),
    probeEntry('./packages/studyhub-desktop/application/desktop-host.js'),
    probeEntry('./lib/runtime/tools.js'),
  ]);

  assert.ok(configStore.loadedCount <= 15, `config-store.mjs budget <= 15, got ${configStore.loadedCount}`);
  assert.ok(localServer.loadedCount <= 10, `local-server.mjs budget <= 10, got ${localServer.loadedCount}`);
  assert.ok(desktopHost.loadedCount <= 490, `desktop-host.js budget <= 490, got ${desktopHost.loadedCount}`);
  assert.ok(runtimeTools.loadedCount <= 8, `lib/runtime/tools.js budget <= 8, got ${runtimeTools.loadedCount}`);

  for (const [label, probe] of [
    ['config-store.mjs', configStore],
    ['local-server.mjs', localServer],
    ['desktop-host.js', desktopHost],
    ['lib/runtime/tools.js', runtimeTools],
  ]) {
    for (const forbidden of [
      '@deepseek-ai/cordis',
      '@deepseek-ai/dsh-tools',
      '@deepseek-ai/dsh-llm',
      'pdfjs-dist',
      'lib/contexts/generation/jobs/generation.js',
      'lib/contexts/audio/jobs/single-import.js',
    ]) {
      assert.equal(
        probe.loaded.some((u) => u.includes(forbidden)),
        false,
        `${label} must not eagerly load ${forbidden}`,
      );
    }
  }
});

test('synchronous describe/capabilities/hasAction expose full contract before any context is lazily loaded', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-lazy-sync-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  const runtime = createStudyRuntime(root);
  t.after(() => runtime.dispose());

  const diagBefore = runtime.diagnostics();
  assert.ok(diagBefore.lazyLoad, 'diagnostics().lazyLoad must be present');
  assert.deepEqual(diagBefore.lazyLoad.contextsLoaded, []);
  assert.deepEqual(diagBefore.lazyLoad.jobsLoaded, []);

  const desc = runtime.describe();
  const capsNoModel = runtime.capabilities();
  const capsWithModel = runtime.capabilities({ complete: async () => '' });

  assert.equal(desc.length, fullContextIds.length);
  const byId = new Map(desc.map((d) => [d.id, d]));

  // Key aliases & actions exist synchronously
  for (const action of [
    'snapshot', 'settings', 'review.start', 'review.answer', 'review.undo',
    'draft.import', 'draft.publish', 'bank.deck.get', 'bank.cards.list', 'bank.decks.list',
    'card.find', 'source.find', 'materials.document.import', 'materials.document.applyVisualSlides', 'materials.selection.ask',
    'generation.selection.start', 'generation.courseOutline.build', 'generation.companion.build',
    'generation.courseOrganize.start', 'course.organize.start', 'note.qa.save', 'coach.practice',
    'oral.start', 'workflow.teaching.start', 'audio.import', 'job.status',
  ]) {
    assert.equal(runtime.hasAction(action), true, `missing expected action alias: ${action}`);
  }

  // Schemas & requiresModel metadata present synchronously
  const genOps = new Map(byId.get('generation').operations.map((o) => [o.name, o]));
  assert.equal(genOps.get('selection.supplement').requiresModel, true);
  assert.equal(genOps.get('selection.start').requiresModel, true);
  assert.equal(genOps.get('selection.get').requiresModel, false);
  assert.equal(genOps.get('course.organize.start').requiresModel, false);
  assert.ok(genOps.get('selection.supplement').input.required.includes('selection'));

  const matOps = new Map(byId.get('materials').operations.map((o) => [o.name, o]));
  assert.equal(matOps.get('selection.ask').requiresModel, true);
  assert.equal(matOps.get('document.import').requiresModel, false);

  const capGenNoModel = new Map(capsNoModel.find((d) => d.id === 'generation').operations.map((o) => [o.name, o]));
  const capGenWithModel = new Map(capsWithModel.find((d) => d.id === 'generation').operations.map((o) => [o.name, o]));
  assert.equal(capGenNoModel.get('selection.supplement').available, false);
  assert.equal(capGenNoModel.get('selection.supplement').reason, 'model_unavailable');
  assert.equal(capGenWithModel.get('selection.supplement').available, true);

  // Calling describe/capabilities/hasAction must NOT trigger any lazy context load
  assert.deepEqual(runtime.diagnostics().lazyLoad.contextsLoaded, []);
});

test('first action loads only needed context(s), records telemetry, and deduplicates concurrent loads', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-lazy-first-call-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  const runtime = createStudyRuntime(root);
  t.after(() => runtime.dispose());

  // Concurrent calls to system context should deduplicate loading
  const [s1, s2] = await Promise.all([
    runtime.call('settings'),
    runtime.call('settings'),
  ]);
  assert.ok(s1 && typeof s1 === 'object');
  assert.deepEqual(s1, s2);

  const diag = runtime.diagnostics().lazyLoad;
  assert.deepEqual(diag.contextsLoaded, ['system']);
  assert.equal(typeof diag.contextLoadMs.system, 'number');
  assert.ok(diag.contextLoadMs.system >= 0);
  assert.ok(diag.totalLazyLoadMs >= diag.contextLoadMs.system);
  assert.deepEqual(diag.jobsLoaded, []);
});

test('coverage.recover during first snapshot does not pull generation job-family starters', async () => {
  const result = await probeSubprocessImport(`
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
    const { createStudyRuntime } = await import('./lib/runtime/builtins.js');
    const root = mkdtempSync(join(tmpdir(), 'lazy-snapshot-probe-'));
    try {
      const rt = createStudyRuntime(root);
      const snap = await rt.call('snapshot');
      const diag = rt.diagnostics().lazyLoad;
      await rt.dispose();
      console.log(JSON.stringify({
        ok: Array.isArray(snap.decks) && Array.isArray(snap.sources),
        loaded: [...loaded],
        diag,
      }));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  `);

  assert.equal(result.ok, true);
  // Generation starters must NOT be pulled by snapshot -> coverage.recover
  for (const starter of [
    'lib/contexts/generation/selection.js',
    'lib/contexts/generation/translation-jobs.js',
    'lib/contexts/generation/blueprint/start.js',
    'lib/contexts/generation/outline/start.js',
    'lib/contexts/generation/book/start.js',
    'lib/contexts/generation/book-ai/start.js',
    'lib/contexts/generation/answer-card/start.js',
    'lib/contexts/generation/companion/start.js',
    'lib/contexts/generation/course-organize/start.js',
  ]) {
    assert.equal(
      result.loaded.some((u) => u.includes(starter)),
      false,
      `snapshot/coverage.recover must not load ${starter}`,
    );
  }
});

test('cross-context mutate() works when target context has never been called before', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-lazy-mutate-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  const runtime = createStudyRuntime(root);
  t.after(() => runtime.dispose());

  // Seed a minimal deck directly into the store without loading bank or notes contexts
  const now = new Date().toISOString();
  await runtime.storage.update((state) => {
    state.decks.push({
      id: 'deck-lazy-1',
      title: 'Lazy Mutate Deck',
      course: 'Math',
      folder: '',
      contentVersion: 0,
      createdAt: now,
      publishedAt: now,
      cards: [{
        id: 'card-lazy-1',
        kind: 'flashcard',
        front: 'What is 2+2?',
        back: '4',
        createdAt: now,
      }],
    });
  });

  // Confirm neither notes nor bank is loaded yet
  assert.deepEqual(runtime.diagnostics().lazyLoad.contextsLoaded, []);

  // notes.note.qa.save calls ports.ports.mutate('card.followup.add', ...) into bank!
  const saved = await runtime.call('note.qa.save', {
    deckId: 'deck-lazy-1',
    cardId: 'card-lazy-1',
    question: 'Why is 2+2=4?',
    answer: 'By Peano arithmetic.',
  });
  assert.ok(saved, 'note.qa.save should succeed across lazily loaded notes -> bank mutate');

  const diag = runtime.diagnostics().lazyLoad;
  assert.ok(diag.contextsLoaded.includes('notes'), 'notes context must be loaded');
  assert.ok(diag.contextsLoaded.includes('bank'), 'bank context must be preloaded for cross-context mutate');

  // Verify the mutation actually persisted onto the card in bank
  const after = await runtime.storage.read();
  const card = after.decks.find((d) => d.id === 'deck-lazy-1')?.cards.find((c) => c.id === 'card-lazy-1');
  assert.ok(card.followups?.length >= 1, 'card.followup.add mutation should have persisted on card');
});

test('JobRegistry.registerLazy supports sync has/kinds, async resolve dedup, error recovery, and scope removal race safety', async () => {
  const removed = [];
  const registry = createJobRegistry((entry) => { removed.push(entry.kind); });

  const makeScope = () => {
    const cleanups = [];
    return {
      effect(fn) {
        const stop = fn();
        if (typeof stop === 'function') cleanups.push(stop);
      },
      dispose: () => Promise.all(cleanups.splice(0).map((fn) => fn())),
    };
  };

  const scope = makeScope();
  let loads = 0;
  let shouldFail = true;
  let releaseGate;
  const gate = new Promise((resolve) => { releaseGate = resolve; });

  registry.registerLazy(scope, 'demo.v1', 'flaky-job', async () => {
    loads++;
    if (shouldFail) throw new Error('transient import error');
    return { kind: 'flaky-job', version: 1, hostExecutor: true, run: async () => ({ refs: [] }) };
  });

  registry.registerLazy(scope, 'demo.v1', 'slow-job', async () => {
    loads++;
    await gate;
    return { kind: 'slow-job', version: 1, hostExecutor: true, run: async () => ({ refs: [] }) };
  });

  // Sync inspection without invoking loaders
  assert.equal(registry.has('demo.v1', 'flaky-job'), true);
  assert.equal(registry.has('demo.v1', 'slow-job'), true);
  assert.equal(registry.has('demo.v1', 'missing-job'), false);
  assert.deepEqual(registry.kinds('demo.v1').sort(), ['flaky-job', 'slow-job']);
  assert.equal(loads, 0, 'has/kinds must not invoke lazy loaders');

  // Transient failure must NOT poison retries
  await assert.rejects(() => registry.resolve('demo.v1', 'flaky-job'), /transient import error/);
  assert.equal(loads, 1);

  shouldFail = false;
  const def = await registry.resolve('demo.v1', 'flaky-job');
  assert.equal(def.kind, 'flaky-job');
  assert.equal(loads, 2);
  // Cached now: get() works synchronously too and second resolve does not re-run loader
  assert.equal(registry.get('demo.v1', 'flaky-job'), def);
  assert.equal(await registry.resolve('demo.v1', 'flaky-job'), def);
  assert.equal(loads, 2);

  // Concurrent resolve deduplicates into a single loader call
  const p1 = registry.resolve('demo.v1', 'slow-job');
  const p2 = registry.resolve('demo.v1', 'slow-job');
  releaseGate();
  const [d1, d2] = await Promise.all([p1, p2]);
  assert.equal(d1, d2);
  assert.equal(loads, 3);

  // Scope removal race: removing scope while load is in flight prevents resurrection
  const scope2 = makeScope();
  let releaseRace;
  const raceGate = new Promise((resolve) => { releaseRace = resolve; });
  registry.registerLazy(scope2, 'race.v1', 'racy', async () => {
    await raceGate;
    return { kind: 'racy', version: 1, hostExecutor: true, run: async () => ({ refs: [] }) };
  });
  const pending = registry.resolve('race.v1', 'racy');
  await registry.removeScope('race.v1');
  assert.equal(registry.has('race.v1', 'racy'), false);
  const replacementScope = makeScope();
  const replacement = { kind: 'racy', version: 2, hostExecutor: true, run: async () => ({ refs: [] }) };
  registry.register(replacementScope, 'race.v1', replacement);
  releaseRace();
  await assert.rejects(() => pending, /Job definition unavailable: race\.v1:racy/);
  await scope2.dispose();
  assert.equal((await registry.resolve('race.v1', 'racy')).version, 2, 'old scope cleanup cannot remove the replacement');

  await scope.dispose();
  assert.deepEqual(removed.sort(), ['flaky-job', 'slow-job']);
  await replacementScope.dispose();
});

test('lazy job submit and restore load only the requested job kind and record jobsLoaded', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-lazy-job-submit-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));

  // Test via StudyRuntime.registerLazyJob with both submit and restore paths
  const runtime = new StudyRuntime(root);
  t.after(() => runtime.dispose());
  const loadedKinds = [];
  runtime.setLazyTelemetry(() => ({
    installMs: 0,
    contextsLoaded: [],
    jobsLoaded: loadedKinds.slice(),
    contextLoadMs: {},
    totalLazyLoadMs: 0,
  }));

  runtime.register({
    id: 'probe',
    operations: {
      run: async (args, context) => {
        const job = await context.jobs.submit(args.kind, { label: args.kind });
        return context.jobs.wait(job.jobId);
      },
      restore: async (args, context) => context.jobs.restore(args.kind, {}),
    },
  });

  const cleanups = [];
  const scope = { effect(fn) { const s = fn(); if (typeof s === 'function') cleanups.push(s); } };
  let unusedLoaded = false;

  runtime.registerLazyJob(scope, 'probe.v1', 'used-kind', async () => {
    loadedKinds.push('used-kind');
    return {
      kind: 'used-kind',
      version: 1,
      hostExecutor: true,
      run: async () => ({ refs: [{ kind: 'ok', id: '1' }] }),
    };
  });
  runtime.registerLazyJob(scope, 'probe.v1', 'unused-kind', async () => {
    unusedLoaded = true;
    loadedKinds.push('unused-kind');
    return {
      kind: 'unused-kind',
      version: 1,
      hostExecutor: true,
      run: async () => ({ refs: [] }),
    };
  });

  assert.deepEqual(runtime.diagnostics().lazyLoad.jobsLoaded, []);
  const settled = await runtime.call('probe.run', { kind: 'used-kind' });
  assert.equal(settled.status, 'complete');
  assert.deepEqual(runtime.diagnostics().lazyLoad.jobsLoaded, ['used-kind']);
  assert.equal(unusedLoaded, false, 'unused job kind must not be loaded');

  // Restore on a non-persistent lazy kind resolves the loader and then throws recovery-unsupported
  await assert.rejects(() => runtime.call('probe.restore', { kind: 'unused-kind' }), /recovery-unsupported|not support|unsupported/i);
  assert.equal(unusedLoaded, true, 'restore must resolve the requested lazy job kind');
  assert.deepEqual(runtime.diagnostics().lazyLoad.jobsLoaded, ['used-kind', 'unused-kind']);
});

test('lazy built-in job submission loads only the requested job definition and records jobsLoaded', async () => {
  const result = await probeSubprocessImport(`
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
    const { createStudyRuntime } = await import('./lib/runtime/builtins.js');
    const root = mkdtempSync(join(tmpdir(), 'lazy-builtin-job-'));
    try {
      const rt = createStudyRuntime(root);
      const now = new Date().toISOString();
      await rt.storage.update((state) => {
        state.decks.push({
          id: 'deck-org-1', title: 'Org Deck', course: 'Physics', folder: '', contentVersion: 0,
          createdAt: now, publishedAt: now,
          cards: [
            { id: 'c1', kind: 'flashcard', front: 'Define force F = ma', back: 'Mass times acceleration', createdAt: now },
            { id: 'c2', kind: 'flashcard', front: 'Define work W = F d using force', back: 'Force times displacement', createdAt: now },
          ],
        });
      });
      let errCode = null;
      try {
        await rt.call('course.organize.start', { course: 'Physics' });
      } catch (e) {
        errCode = e?.code || e?.message || 'err';
      }
      const diag = rt.diagnostics().lazyLoad;
      await rt.dispose();
      console.log(JSON.stringify({
        errCode,
        diag,
        loadedCourseOrganizeJob: [...loaded].some(u => u.includes('contexts/generation/course-organize/jobs/course-organize.js')),
        loadedAudioSingle: [...loaded].some(u => u.includes('contexts/audio/jobs/single-import.js')),
        loadedGenMain: [...loaded].some(u => u.includes('contexts/generation/jobs/generation.js')),
        loadedCordis: [...loaded].some(u => u.includes('@deepseek-ai/cordis')),
      }));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  `);

  assert.deepEqual(result.diag.jobsLoaded, ['course-organize']);
  assert.equal(result.loadedCourseOrganizeJob, true, 'requested course-organize job definition must be loaded');
  assert.equal(result.loadedAudioSingle, false, 'audio single-import job must stay unloaded');
  assert.equal(result.loadedGenMain, false, 'generation main job must stay unloaded');
  assert.equal(result.loadedCordis, false, '@deepseek-ai/cordis must stay unloaded');
});

test('action manifest stays 100% in sync with every built-in context module', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-lazy-parity-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  const runtime = createStudyRuntime(root);
  t.after(() => runtime.dispose());

  const byId = new Map(runtime.describe().map((d) => [d.id, new Map(d.operations.map((o) => [o.name, o]))]));

  const contextImports = {
    system: () => import('../lib/contexts/system/index.js'),
    bank: () => import('../lib/contexts/bank/index.js'),
    study: () => import('../lib/contexts/study/index.js'),
    authoring: () => import('../lib/contexts/authoring/index.js'),
    generation: () => import('../lib/contexts/generation/operations.js'),
    audio: () => import('../lib/contexts/audio/index.js'),
    materials: () => import('../lib/contexts/materials/index.js'),
    coach: () => import('../lib/contexts/coach/index.js'),
    workflows: () => import('../lib/contexts/workflows/index.js'),
    notes: () => import('../lib/contexts/notes/index.js'),
    recording: () => import('../lib/contexts/recording/index.js'),
    skeleton: () => import('../lib/contexts/skeleton/index.js'),
    notifications: () => import('../lib/contexts/notifications/index.js'),
    jobs: () => import('../lib/contexts/jobs/index.js'),
    library: () => import('../lib/contexts/library/index.js'),
    courses: () => import('../lib/contexts/courses/index.js'),
  };

  // Collect all extra built-in operations added outside each context's createOperations()
  const [
    { createWorkflowSkeleton },
    { createWorkflowTeaching },
    { createWorkflowGuide },
    { createBankOperations },
    { createAudioOperations },
    { materialsSchemas },
    { translationSchemas },
    { annotationSchemas },
    { markSchemas },
    { readingSchemas },
    { selectionSchemas },
    { translationJobSchemas },
    { blueprintJobSchemas },
    { courseOutlineJobSchemas },
    { courseBookJobSchemas },
    { courseBookAiJobSchemas },
    { answerCardJobSchemas },
    { companionJobSchemas },
    { courseOrganizeJobSchemas },
  ] = await Promise.all([
    import('../lib/workflow-skeleton.js'),
    import('../lib/workflow-teaching.js'),
    import('../lib/workflow-guide.js'),
    import('../lib/contexts/bank/index.js'),
    import('../lib/contexts/audio/index.js'),
    import('../lib/contexts/materials/contracts.js'),
    import('../lib/contexts/materials/translation-contracts.js'),
    import('../lib/contexts/materials/annotation-contracts.js'),
    import('../lib/contexts/materials/mark-contracts.js'),
    import('../lib/contexts/materials/reading-contracts.js'),
    import('../lib/contexts/generation/schemas.js'),
    import('../lib/contexts/generation/translation-contracts.js'),
    import('../lib/contexts/generation/blueprint/contracts.js'),
    import('../lib/contexts/generation/outline/contracts.js'),
    import('../lib/contexts/generation/book/contracts.js'),
    import('../lib/contexts/generation/book-ai/contracts.js'),
    import('../lib/contexts/generation/answer-card/contracts.js'),
    import('../lib/contexts/generation/companion/contracts.js'),
    import('../lib/contexts/generation/course-organize/contracts.js'),
  ]);

  const wfWorker = { store: {} };
  const wfOutline = createWorkflowSkeleton(wfWorker, runtime.work);
  const wfTeaching = createWorkflowTeaching(wfWorker, runtime.work, wfOutline);
  const wfGuide = createWorkflowGuide(wfWorker, runtime.work, { ...wfOutline, ...wfTeaching });
  const bankOps = createBankOperations();
  const audioOps = createAudioOperations(root, runtime.work);

  const extraOpsByDomain = {
    materials: [
      ...Object.keys({ ...materialsSchemas, ...translationSchemas, ...annotationSchemas, ...markSchemas, ...readingSchemas }).map((k) => k.replace(/^materials\./, '')),
      'sources.ingest', 'book.aiWrite', 'attachments.export', 'attachments.import', 'attachments.prune',
    ],
    bank: [...Object.keys(bankOps), 'material.links.list'],
    authoring: ['validate'],
    study: [
      ...['active', 'start', 'get', 'report', 'answer', 'next', 'followup', 'submit', 'assess'].map((n) => `oral.${n}`),
      'assist.commit', 'assist.job',
    ],
    notes: ['note.daily.letter'],
    coach: ['coach.activity', 'coach.idle', 'coach.flush', 'coach.queue'],
    workflows: Object.keys({ ...wfOutline.workflowSkeletonHandlers, ...wfTeaching.workflowTeachingHandlers, ...wfGuide.workflowGuideHandlers }),
    audio: [...Object.keys(audioOps), 'recover', 'settings.resolved'],
    generation: [
      ...Object.keys(selectionSchemas),
      ...Object.keys(translationJobSchemas),
      ...Object.keys(blueprintJobSchemas),
      ...Object.keys(courseOutlineJobSchemas),
      ...Object.keys(courseBookJobSchemas),
      ...Object.keys(courseBookAiJobSchemas),
      ...Object.keys(answerCardJobSchemas),
      ...Object.keys(companionJobSchemas),
      ...Object.keys(courseOrganizeJobSchemas),
    ],
  };

  for (const [id, load] of Object.entries(contextImports)) {
    const mod = await load();
    const decl = mod.createOperations?.({
      work: runtime.work,
      jobServices: {},
      audioServices: {},
      state: {},
      worker: { sessions: runtime.liveSessions, uploads: {} },
    }) || { handlers: {}, mutations: {} };
    const manifest = ACTION_MANIFEST[id];
    assert.ok(manifest, `missing ACTION_MANIFEST entry for domain ${id}`);
    assert.deepEqual(
      manifest.handlers,
      Object.keys(decl.handlers || {}),
      `ACTION_MANIFEST.${id}.handlers must match createOperations().handlers in name and order`,
    );
    assert.deepEqual(
      manifest.mutations,
      Object.keys(decl.mutations || {}),
      `ACTION_MANIFEST.${id}.mutations must match createOperations().mutations in name and order`,
    );
    if (id === 'workflows') {
      assert.deepEqual(
        manifest.extraHandlers,
        Object.keys({ ...wfTeaching.workflowTeachingHandlers, ...wfOutline.workflowSkeletonHandlers, ...wfGuide.workflowGuideHandlers }),
        'ACTION_MANIFEST.workflows.extraHandlers must match workflow handler composition',
      );
    }
    const expected = new Set([
      'state.read',
      ...Object.keys(decl.handlers || {}),
      ...Object.keys(decl.mutations || {}),
      ...(extraOpsByDomain[id] || []),
    ]);
    const registered = byId.get(id);
    assert.ok(registered, `missing domain ${id}`);
    assert.deepEqual(
      [...registered.keys()].sort(),
      [...expected].sort(),
      `bidirectional manifest mismatch for domain ${id}`,
    );
  }

  // Verify bank & audio API schemas match their source modules exactly (including output)
  for (const [name, op] of Object.entries(bankOps)) {
    const desc = byId.get('bank').get(name);
    assert.ok(desc, `missing bank API op ${name}`);
    assert.equal(desc.description, op.description || '');
    assert.deepEqual(desc.input, op.input);
    assert.deepEqual(desc.output, op.output || {});
  }

  for (const [name, op] of Object.entries(audioOps)) {
    const desc = byId.get('audio').get(name);
    assert.ok(desc, `missing audio API op ${name}`);
    assert.equal(desc.description, op.description || '');
    assert.deepEqual(desc.input, op.input);
    assert.deepEqual(desc.output, op.output);
  }
});

test('transient module load failure never poisons retries for contexts, generation families, or runtime helpers', async () => {
  const result = await probeSubprocessImport(`
    import { registerHooks } from 'node:module';
    import { mkdtempSync, rmSync } from 'node:fs';
    import { tmpdir } from 'node:os';
    import { join } from 'node:path';
    const failOnce = new Set([
      'lib/contexts/system/index.js',
      'lib/contexts/generation/selection.js',
      'lib/runtime/write-scope.js',
    ]);
    const failedUrls = [];
    registerHooks({
      load(url, context, nextLoad) {
        const normalized = url.replaceAll('\\\\', '/');
        for (const target of failOnce) {
          if (normalized.endsWith('/' + target)) {
            failOnce.delete(target);
            failedUrls.push(target);
            throw new Error('synthetic transient load failure: ' + target);
          }
        }
        return nextLoad(url, context);
      },
    });
    const { createStudyRuntime } = await import('./lib/runtime/builtins.js');
    const root = mkdtempSync(join(tmpdir(), 'lazy-retry-probe-'));
    try {
      const rt = createStudyRuntime(root);
      // 1. Context load failure (lib/contexts/system/index.js) must clear contextPromises on reject
      let ctxFirstErr = null;
      try { await rt.call('settings'); } catch (e) { ctxFirstErr = e?.message || String(e); }
      const settings = await rt.call('settings');
      const afterSystem = rt.diagnostics().lazyLoad.contextsLoaded.slice();

      // 2. Generation family load failure (lib/contexts/generation/selection.js) must clear generationFamilyPromises on reject
      let selFirstErr = null;
      try { await rt.call('generation.selection.jobs'); } catch (e) { selFirstErr = e?.message || String(e); }
      const selRetry = await rt.call('generation.selection.jobs');
      const afterSelection = rt.diagnostics().lazyLoad.contextsLoaded.slice();

      // 3. Runtime helper load failure (lib/runtime/write-scope.js) must clear helperPromises on reject
      let helperFirstErr = null;
      try { await rt.call('settings', { language: 'en' }); } catch (e) { helperFirstErr = e?.message || String(e); }
      const updated = await rt.call('settings', { language: 'en' });

      await rt.dispose();
      console.log(JSON.stringify({
        failedUrls,
        ctxFirstErr,
        settingsOk: Boolean(settings && typeof settings === 'object'),
        afterSystem,
        selFirstErr,
        selRetryOk: Boolean(selRetry && Array.isArray(selRetry.jobs)),
        afterSelection,
        helperFirstErr,
        helperRetryOk: updated?.language === 'en',
      }));
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
    }
  `);

  assert.equal(result.failedUrls.includes('lib/contexts/system/index.js'), true);
  assert.equal(result.failedUrls.includes('lib/contexts/generation/selection.js'), true);
  assert.equal(result.failedUrls.includes('lib/runtime/write-scope.js'), true);
  assert.match(result.ctxFirstErr || '', /synthetic transient load failure: lib\/contexts\/system\/index\.js/);
  assert.equal(result.settingsOk, true, 'retry after transient context load failure must succeed');
  assert.deepEqual(result.afterSystem.filter((c) => c === 'system'), ['system']);
  assert.match(result.selFirstErr || '', /synthetic transient load failure: lib\/contexts\/generation\/selection\.js/);
  assert.equal(result.selRetryOk, true, 'retry after transient generation family load failure must succeed');
  assert.deepEqual(result.afterSelection.filter((c) => c === 'generation'), ['generation']);
  assert.match(result.helperFirstErr || '', /synthetic transient load failure: lib\/runtime\/write-scope\.js/);
  assert.equal(result.helperRetryOk, true, 'retry after transient helper load failure must succeed');
});

test('createEffectScope cleans up on dispose, handles late effects after disposal, propagates rejection, and runs previousDispose in finally', async (t) => {
  // 1. Direct unit checks on createEffectScope
  const scope = createEffectScope();
  const events = [];
  const cancelDetached = scope.effect(() => () => { events.push('detached'); });
  cancelDetached();
  scope.effect(() => () => { events.push('first'); });
  scope.effect(() => async () => { events.push('second-reject'); throw new Error('cleanup-failed'); });
  scope.effect(() => () => { events.push('third'); });

  await assert.rejects(() => scope.dispose(), /cleanup-failed/);
  // All non-cancelled cleanups must run even when one rejects, and second dispose() is idempotent
  assert.deepEqual(events, ['first', 'second-reject', 'third']);
  await assert.rejects(() => scope.dispose(), /cleanup-failed/);
  assert.deepEqual(events, ['first', 'second-reject', 'third']);

  // Late effect registered after disposal must run its cleanup asynchronously
  let lateCleaned = false;
  scope.effect(() => () => { lateCleaned = true; });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(lateCleaned, true, 'late effect registered after dispose() must still be cleaned up');

  // 2. Builtin context disposal unregisters lazy jobs via effect scope (re-installing must not collide)
  const root = await mkdtemp(join(tmpdir(), 'study-lazy-dispose-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  const runtime = new StudyRuntime(root);
  t.after(() => runtime.dispose());
  const env = createBuiltinEnvironment(root, runtime);
  env.install('system');
  env.install('learner');
  env.install('courses');
  env.install('materials');
  env.install('bank');
  env.install('study');
  const disposeCoach = env.install('coach');
  await disposeCoach();
  const disposeCoachAgain = env.install('coach');
  await disposeCoachAgain();

  // 3. When scope.dispose() rejects, descriptor previousDispose still executes inside finally
  const root2 = await mkdtemp(join(tmpdir(), 'study-lazy-dispose-finally-'));
  t.after(() => rm(root2, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  const rt2 = new StudyRuntime(root2);
  t.after(() => rt2.dispose());
  const origRegisterLazyJob = rt2.registerLazyJob.bind(rt2);
  let injected = false;
  rt2.registerLazyJob = (effectScope, domain, kind, loader) => {
    if (!injected && domain === 'notes.v1') {
      injected = true;
      effectScope.effect(() => () => Promise.reject(new Error('scope-dispose-boom')));
    }
    return origRegisterLazyJob(effectScope, domain, kind, loader);
  };
  const env2 = createBuiltinEnvironment(root2, rt2);
  env2.install('system');
  env2.install('learner');
  env2.install('courses');
  env2.install('materials');
  env2.install('bank');
  env2.install('study');
  env2.install('notifications');
  const disposeNotes = env2.install('notes');
  const controller = new AbortController();
  rt2.work.noteJobs.set('pending-note-job', { controller });
  await assert.rejects(() => disposeNotes(), /scope-dispose-boom/);
  assert.equal(controller.signal.aborted, true, 'previousDispose must still run in finally when scope.dispose() rejects');
  // Sibling lazy-job cleanups in the same scope must also have run, so re-installing notes succeeds
  const disposeNotesAgain = env2.install('notes');
  await disposeNotesAgain();
});
