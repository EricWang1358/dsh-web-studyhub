import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Context } from '@deepseek-ai/cordis';
import { Store } from '../lib/store.js';
import { withStoreLock } from '../lib/store-lock.js';
import { createJobLifecycle } from '../lib/jobs/lifecycle.js';
import { createRuntimeWork } from '../lib/runtime/work.js';
import { hostOnlyJobExecutor } from '../lib/jobs/executor.js';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { StudyService } from '../lib/service.js';
import { createHostHandler, installTransport } from '../lib/host.js';
import {
  SAMPLE_IDS,
  SAMPLE_LECTURE_DOCUMENT_IDS,
  SAMPLE_PRACTICE_KEYS,
  flagSampleSources,
  loadSampleContent,
  sampleAction,
  sampleStatusOf,
} from '../lib/sample-library.js';
import { durableFixture } from './fixtures/unified-runtime-durable.mjs';
import { managedRuntimeOptions } from './helpers/runtime-switch.mjs';
import { authoring, card, evidence, ONE_BY_ONE } from './helpers/supplement-fixtures.mjs';
import { settleJob } from './helpers/wait.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));

const DEFERRED_COLD_BOOT_MODULES = Object.freeze([
  'proper-lockfile',
  'graceful-fs',
  'schemastery',
  'lib/jobs/lifecycle/attempt.js',
  'lib/jobs/durability.js',
  'lib/sample/en.js',
  'lib/sample/zh.js',
  'lib/documents.js',
  'lib/runtime/lifecycle.js',
  'lib/contexts/library/restore-points.js',
]);

async function makeTempDir(t, prefix = 'cold-boot-perf-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }));
  return dir;
}

async function runSubprocess(script, extraEnv = {}) {
  const { stdout } = await execFileAsync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: REPO_ROOT,
    env: { ...process.env, NODE_NO_WARNINGS: '1', ...extraEnv },
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout.trim());
}

async function countShards(root) {
  let count = 0;
  const shardRoot = join(root, 'shards');
  for (const entry of await readdir(shardRoot, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const files = await readdir(join(shardRoot, entry.name));
    count += files.filter(name => name.endsWith('.json')).length;
  }
  return count;
}

async function seedMultiShardLibrary(root) {
  const store = new Store(root);
  await store.update(state => {
    for (let i = 0; i < 12; i++) {
      state.sources.push({ id: `src-${i}`, title: `Source ${i}`, text: `Lecture content ${i}`, courses: ['CS101'] });
    }
    for (let i = 0; i < 4; i++) {
      state.decks.push({
        id: `deck-${i}`,
        title: `Deck ${i}`,
        course: 'CS101',
        cards: [{ id: `card-${i}-0`, kind: 'flashcard', topic: 'Basics', prompt: `Q${i}`, answer: `A${i}` }],
      });
    }
    state.attempts.push({
      id: 'att-0', runId: 'run-0', quiz_id: 'card-0-0', deckId: 'deck-0',
      topic: 'Basics', timestamp: '2026-06-01T10:00:00.000Z', grade: 4, elapsed_ms: 1000,
    });
  });
  return countShards(root);
}

test('isolated cold boot: composeDesktopSidecar and StudyService load zero deferred modules', async t => {
  const work = await makeTempDir(t, 'cold-boot-modules-');
  const libDir = join(work, 'library');
  await mkdir(libDir, { recursive: true });
  const dshHome = join(work, 'dsh-home');

  const sidecarProbe = await runSubprocess(`
    import { registerHooks } from 'node:module';
    import { randomBytes } from 'node:crypto';
    import { PassThrough } from 'node:stream';
    const loaded = new Set();
    registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file://')) loaded.add(url.replaceAll('\\\\', '/'));
        return nextLoad(url, context);
      },
    });
    const { composeDesktopSidecar } = await import('./packages/studyhub-desktop/entry/sidecar.mjs');
    const sidecar = await composeDesktopSidecar({
      token: randomBytes(32).toString('hex'),
      stderr: new PassThrough(),
      env: { ...process.env, DSH_HOME: ${JSON.stringify(dshHome)}, STUDYHUB_LIBRARY: ${JSON.stringify(libDir)} },
    });
    const preBoot = [...loaded];
    const boot = await sidecar.host.call('desktop.boot', {});
    const binding = await sidecar.host.call('binding.get', {});
    const postBoot = [...loaded];
    await sidecar.shutdown();
    console.log(JSON.stringify({ bootOk: boot.ok, bindingOk: binding.ok, preBoot, postBoot }));
  `);

  assert.equal(sidecarProbe.bootOk, true);
  assert.equal(sidecarProbe.bindingOk, true);
  for (const forbidden of DEFERRED_COLD_BOOT_MODULES) {
    assert.equal(
      sidecarProbe.postBoot.some(url => url.includes(forbidden)),
      false,
      `composeDesktopSidecar + desktop.boot + binding.get must not load ${forbidden}`,
    );
  }

  const serviceProbe = await runSubprocess(`
    import { registerHooks } from 'node:module';
    const loaded = new Set();
    registerHooks({
      load(url, context, nextLoad) {
        if (url.startsWith('file://')) loaded.add(url.replaceAll('\\\\', '/'));
        return nextLoad(url, context);
      },
    });
    const { StudyService } = await import('./lib/service.js');
    const service = new StudyService(${JSON.stringify(libDir)});
    const beforeDispose = [...loaded];
    await service.runtime.dispose();
    const afterDispose = [...loaded];
    console.log(JSON.stringify({ beforeDispose, afterDispose }));
  `);

  for (const forbidden of DEFERRED_COLD_BOOT_MODULES) {
    assert.equal(
      serviceProbe.afterDispose.some(url => url.includes(forbidden)),
      false,
      `cold StudyService boot + dispose must not load ${forbidden}`,
    );
  }
});

test('single-flight Store.load: concurrent read() and cold snapshot read each shard exactly once', async t => {
  const work = await makeTempDir(t, 'cold-boot-shards-');
  const libDir = join(work, 'library');
  await mkdir(libDir, { recursive: true });
  const shardCount = await seedMultiShardLibrary(libDir);
  assert.ok(shardCount >= 16, `expected multi-shard library, got ${shardCount} shards`);

  const probe = await runSubprocess(`
    import { syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';
    import { randomBytes } from 'node:crypto';
    import { PassThrough } from 'node:stream';

    let shardReads = 0;
    let workspaceAccesses = 0;
    const origReadFile = fs.promises.readFile;
    fs.promises.readFile = function patchedReadFile(p, ...rest) {
      if (typeof p === 'string' && p.replaceAll('\\\\', '/').includes('/shards/')) shardReads++;
      return origReadFile.call(this, p, ...rest);
    };
    const origAccess = fs.promises.access;
    fs.promises.access = function patchedAccess(p, ...rest) {
      if (typeof p === 'string' && p.replaceAll('\\\\', '/').endsWith('/study-workspace.json')) workspaceAccesses++;
      return origAccess.call(this, p, ...rest);
    };
    syncBuiltinESMExports();

    const { Store } = await import('./lib/store.js');
    const storeA = new Store(${JSON.stringify(libDir)});
    const storeB = new Store(${JSON.stringify(libDir)});
    const [r1, r2, r3] = await Promise.all([storeA.read(), storeA.read(), storeB.read()]);
    const concurrentReadShards = shardReads;

    // Cold StudyService snapshot on freshly cleared cache
    storeA.releaseMemory({ force: true });
    shardReads = 0;
    const { StudyService } = await import('./lib/service.js');
    const svc = new StudyService(${JSON.stringify(libDir)});
    const svcSnap = await svc.call('snapshot', {});
    const serviceSnapshotShards = shardReads;
    await svc.runtime.dispose();

    // Cold Desktop sidecar snapshot on freshly cleared cache
    storeA.releaseMemory({ force: true });
    shardReads = 0;
    workspaceAccesses = 0;
    const { composeDesktopSidecar } = await import('./packages/studyhub-desktop/entry/sidecar.mjs');
    const sidecar = await composeDesktopSidecar({
      token: randomBytes(32).toString('hex'),
      stderr: new PassThrough(),
      env: { ...process.env, DSH_HOME: ${JSON.stringify(join(work, 'dsh'))}, STUDYHUB_LIBRARY: ${JSON.stringify(libDir)} },
    });
    workspaceAccesses = 0;
    const sidecarSnap = await sidecar.host.call('snapshot', {});
    const sidecarSnapshotShards = shardReads;
    const sidecarWorkspaceAccesses = workspaceAccesses;
    await sidecar.shutdown();

    console.log(JSON.stringify({
      sameIdentity: r1 === r2 && r2 === r3,
      sourceCount: r1.sources.length,
      concurrentReadShards,
      serviceSnapshotShards,
      sidecarSnapshotShards,
      sidecarWorkspaceAccesses,
      svcSnapOk: typeof svcSnap?.fingerprint === 'string' && svcSnap.sources.length === 12,
      sidecarSnapOk: sidecarSnap.ok && sidecarSnap.value.sources.length === 12,
      sidecarContextCount: sidecarSnap.value?.contexts?.length || 0,
    }));
  `);

  assert.equal(probe.concurrentReadShards, shardCount, `concurrent Store.read() must read each shard once (${shardCount}), got ${probe.concurrentReadShards}`);
  assert.equal(probe.serviceSnapshotShards, shardCount, `cold StudyService snapshot must read each shard once (${shardCount}), got ${probe.serviceSnapshotShards}`);
  assert.equal(probe.sidecarSnapshotShards, shardCount, `cold sidecar snapshot must read each shard once (${shardCount}), got ${probe.sidecarSnapshotShards}`);
  assert.equal(probe.sidecarWorkspaceAccesses, 0, 'snapshot with configured libraryRoot must skip redundant workspaceLibrary access probes');
  assert.equal(probe.sameIdentity, true);
  assert.equal(probe.sourceCount, 12);
  assert.equal(probe.svcSnapOk, true);
  assert.equal(probe.sidecarSnapOk, true);
  assert.ok(probe.sidecarContextCount >= 5);
});

test('Store.load invalidation safety: mid-flight eviction/update never caches stale state and rejected load cleans up', async t => {
  const work = await makeTempDir(t, 'cold-boot-invalid-');
  const libDir = join(work, 'library');
  await mkdir(libDir, { recursive: true });
  await seedMultiShardLibrary(libDir);

  const probe = await runSubprocess(`
    import { syncBuiltinESMExports } from 'node:module';
    import fs from 'node:fs';

    let holdFirstShard = false;
    let releaseHold = null;
    let holdEntered = null;
    const holdEnteredPromise = new Promise(r => { holdEntered = r; });
    let failNextManifest = false;

    const origReadFile = fs.promises.readFile;
    fs.promises.readFile = async function patchedReadFile(p, ...rest) {
      if (typeof p === 'string') {
        const norm = p.replaceAll('\\\\', '/');
        if (failNextManifest && norm.endsWith('/study-workspace.json')) {
          failNextManifest = false;
          throw Object.assign(new Error('transient-manifest-io'), { code: 'EIO' });
        }
        if (holdFirstShard && norm.includes('/shards/sources/')) {
          holdFirstShard = false;
          holdEntered();
          await new Promise(r => { releaseHold = r; });
        }
      }
      return origReadFile.call(this, p, ...rest);
    };
    syncBuiltinESMExports();

    const { Store } = await import('./lib/store.js');
    const store = new Store(${JSON.stringify(libDir)});

    // 1. Rejected load cleans up inflightLoads so subsequent read succeeds.
    failNextManifest = true;
    let rejectedCode = null;
    try {
      await store.read();
    } catch (err) {
      rejectedCode = err.code;
    }
    const recovered = await store.read();
    const recoveredCount = recovered.sources.length;

    // 2. Interleaved read() + evict/update() never caches or serves pre-mutation state.
    store.releaseMemory({ force: true });
    holdFirstShard = true;
    const inflightRead = store.read();
    await holdEnteredPromise;

    // Evict while inflightRead is paused on old shard read, then mutate via update().
    store.releaseMemory({ force: true });
    await store.update(state => {
      state.sources.push({ id: 'src-fresh', title: 'Fresh after race', text: 'Updated text', courses: ['CS101'] });
    });

    // Release the old paused read; it must neither poison cache nor return stale count.
    releaseHold();
    const raceResult = await inflightRead;
    const afterRace = await store.read();

    console.log(JSON.stringify({
      rejectedCode,
      recoveredCount,
      raceHasFresh: raceResult.sources.some(s => s.id === 'src-fresh'),
      afterRaceHasFresh: afterRace.sources.some(s => s.id === 'src-fresh'),
      afterRaceCount: afterRace.sources.length,
    }));
  `);

  assert.equal(probe.rejectedCode, 'EIO');
  assert.equal(probe.recoveredCount, 12);
  assert.equal(probe.raceHasFresh, true, 'invalidated in-flight read must not serve stale pre-mutation state');
  assert.equal(probe.afterRaceHasFresh, true, 'subsequent read must not see stale cached state');
  assert.equal(probe.afterRaceCount, 13);
});

test('functional equivalence after lazy loading: store-lock, restore/quarantine, lifecycle, sample, contextIds, host transport', async t => {
  const work = await makeTempDir(t, 'cold-boot-equiv-');

  // 1. withStoreLock serialization & reentrancy
  const lockRoot = join(work, 'lock-lib');
  const order = [];
  await Promise.all([
    withStoreLock(lockRoot, async () => {
      order.push('a-start');
      await assert.rejects(
        () => withStoreLock(lockRoot, async () => {}),
        err => err?.code === 'STORE_REENTRANT',
      );
      await new Promise(r => setTimeout(r, 20));
      order.push('a-end');
    }),
    withStoreLock(lockRoot, async () => {
      order.push('b-start');
      order.push('b-end');
    }),
  ]);
  assert.deepEqual(order, ['a-start', 'a-end', 'b-start', 'b-end']);

  // 2. Store.restore, restoreFromPoint & corrupt quarantine via store-restore.js
  const storeRoot = join(work, 'restore-lib');
  let clock = Date.parse('2026-06-01T12:00:00.000Z');
  const store = new Store(storeRoot, { now: () => clock });
  await store.update(s => {
    s.sources.push({ id: 'src-day1', title: 'Day 1', text: 'Original lecture', courses: ['Math'] });
  });
  const day1Export = structuredClone(await store.read());
  clock = Date.parse('2026-06-02T12:00:00.000Z');
  await store.update(s => {
    s.sources.push({ id: 'src-day2', title: 'Day 2', text: 'Second day', courses: ['Math'] });
  });
  const points = await store.listRestorePoints();
  assert.equal(points.points.length, 1);
  assert.equal(points.points[0].id, '2026-06-01');

  const restoredPoint = await store.restoreFromPoint('2026-06-01');
  assert.equal(restoredPoint.sources, 1);
  assert.equal((await store.read()).sources.length, 1);

  // Corrupt manifest on disk and verify restore() quarantines and recovers cleanly.
  await writeFile(join(storeRoot, 'study-workspace.json'), '{broken-json', 'utf8');
  const restored = await store.restore(day1Export);
  assert.equal(restored.sources, 1);
  assert.ok(restored.backupPath.includes('corrupt-before-restore-'));
  assert.equal(await readFile(restored.backupPath, 'utf8'), '{broken-json');
  assert.equal((await store.read()).sources[0].id, 'src-day1');

  // 3. createJobLifecycle lazy submit / restore / cancel / wait / diagnostics
  const lcRoot = join(work, 'lifecycle-lib');
  const workTable = createRuntimeWork();
  const lifecycle = createJobLifecycle(lcRoot, workTable);
  const ctx = new Context();
  const owner = Symbol('owner');
  const executor = hostOnlyJobExecutor();
  const scope = lifecycle.scoped({ owner, domain: 'test.v1', executor });

  // Pre-load synchronous contracts before any submit/restore
  assert.deepEqual(scope.list(), []);
  assert.equal(lifecycle.visible('missing', owner), true);
  assert.equal(lifecycle.compatible('missing', owner), null);
  assert.equal(lifecycle.diagnostics(owner).totalJobs, 0);
  assert.throws(() => scope.status('missing'), err => err?.code === 'job-not-found');
  assert.throws(() => scope.output('missing'), err => err?.code === 'job-not-found');
  await assert.rejects(() => scope.wait('missing'), err => err?.code === 'job-not-found');
  await assert.rejects(() => scope.control('missing', 'cancel'), err => err?.code === 'job-not-found');

  let releaseRun;
  lifecycle.register(ctx, 'test.v1', {
    kind: 'lazy-ping',
    version: 1,
    hostExecutor: true,
    capabilities: { cancel: true },
    run: async (_input, jobCtx) => {
      await new Promise(resolve => {
        releaseRun = resolve;
        jobCtx.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      return { ok: true };
    },
  });
  const submitted = await scope.submit('lazy-ping', { n: 1 });
  assert.equal(scope.list().length, 1);
  assert.equal(lifecycle.diagnostics(owner).totalJobs, 1);
  await scope.control(submitted.jobId, 'cancel');
  const waited = await scope.wait(submitted.jobId);
  assert.equal(waited.status, 'cancelled');
  releaseRun?.();
  await lifecycle.dispose();
  await ctx.fiber.dispose();

  // Durable restore on a brand-new cold lifecycle (never called submit!)
  const durable = await durableFixture(t, async () => ({ refs: [] }));
  const submittedDurable = await durable.port.submit('persist', { item: 'one' });
  await durable.port.wait(submittedDurable.jobId);
  await durable.lifecycle.dispose();
  const coldLc = createJobLifecycle(durable.root, createRuntimeWork());
  const coldCtx = new Context();
  coldLc.register(coldCtx, 'persist.v1', durable.definition);
  const coldScope = coldLc.scoped({ owner: Symbol('restorer'), domain: 'persist.v1', executor: durable.executor });
  const restoredJob = await coldScope.restore('persist', { item: 'one' });
  assert.equal(restoredJob.kind, 'persist');
  assert.equal(restoredJob.status, 'complete');
  await coldLc.dispose();
  await coldCtx.fiber.dispose();

  // 4. runtime.contextIds() matches runtime.describe().map(c => c.id)
  const rtRoot = join(work, 'rt-lib');
  const runtime = createStudyRuntime(rtRoot);
  t.after(() => runtime.dispose());
  assert.deepEqual(runtime.contextIds(), runtime.describe().map(c => c.id));

  // 5. Sample library drift guard + load/status/flag/remove parity
  const [enBundle, zhBundle] = await Promise.all([loadSampleContent('en'), loadSampleContent('zh')]);
  for (const bundle of [enBundle, zhBundle]) {
    const expectedId = `document-${createHash('sha256').update(Buffer.from(bundle.document.markdown, 'utf8')).digest('hex')}-md`;
    assert.equal(SAMPLE_LECTURE_DOCUMENT_IDS[bundle.language], expectedId);
    assert.deepEqual([...SAMPLE_PRACTICE_KEYS], bundle.practice);
  }
  const sampleRoot = join(work, 'sample-lib');
  const sampleService = new StudyService(sampleRoot);
  t.after(() => sampleService.runtime.dispose());
  assert.equal(sampleStatusOf(await sampleService.store.read()).loaded, false);
  const loadedSample = await sampleAction(
    { call: (n, a) => sampleService.call(n, a), store: sampleService.store, has: n => sampleService.runtime.hasAction(n) },
    'sample.load',
    { language: 'en' },
  );
  assert.equal(loadedSample.loaded, true);
  assert.equal(loadedSample.deckId, SAMPLE_IDS.deck);
  assert.ok(loadedSample.practice.length >= 3);
  const sampleState = await sampleService.store.read();
  assert.deepEqual(sampleStatusOf(sampleState).practice, loadedSample.practice);
  const flagged = flagSampleSources([{ id: SAMPLE_IDS.caseSource, title: 'Case' }], sampleState);
  assert.equal(flagged[0].sample, true);
  const removedSample = await sampleAction(
    { call: (n, a) => sampleService.call(n, a), store: sampleService.store, has: n => sampleService.runtime.hasAction(n) },
    'sample.remove',
  );
  assert.equal(removedSample.status.loaded, false);

  // 6. createHostHandler snapshot & installTransport MAX_REQUEST_BYTES lazy check
  const hostRoot = join(work, 'host-lib');
  await mkdir(hostRoot, { recursive: true });
  const sessions = new Map([['s1', { header: { cwd: hostRoot } }]]);
  const disposers = [];
  const hostCtx = {
    sessions,
    get: () => undefined,
    effect(fn) { const d = fn(); if (typeof d === 'function') disposers.push(d); },
  };
  t.after(async () => { for (const d of disposers.reverse()) await d?.(); });
  const handler = createHostHandler(hostCtx, { libraryRoot: hostRoot, ignoreBindingFile: true });
  const snapRes = await handler('call', { sessionId: 's1', action: 'snapshot', args: {} });
  assert.equal(snapRes.ok, true);
  assert.ok(Array.isArray(snapRes.value.contexts) && snapRes.value.contexts.length >= 5);
  assert.equal(snapRes.value.sample.loaded, false);

  let registeredRoute = null;
  const transportCtx = {
    inject(_deps, fn) {
      fn({
        sessions,
        get(name) {
          if (name === 'connection') return { fetch: { register: route => { registeredRoute = route; return () => {}; } } };
          return undefined;
        },
        effect(setup) { const d = setup(); if (typeof d === 'function') disposers.push(d); },
      });
    },
    effect(setup) { const d = setup(); if (typeof d === 'function') disposers.push(d); },
  };
  installTransport(transportCtx, { libraryRoot: hostRoot, ignoreBindingFile: true });
  assert.ok(registeredRoute, 'installTransport should register HTTP route');
  const { MAX_REQUEST_BYTES } = await import('../lib/documents.js');
  const oversized = JSON.stringify({ type: 'client-request', rpcId: '1', method: 'study-workspace/call', payload: { sessionId: 's1', action: 'snapshot', args: { pad: 'x'.repeat(MAX_REQUEST_BYTES + 128) } } });
  const tooLarge = await registeredRoute.fetch(new Request('http://localhost/api/study-workspace/call', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: oversized,
  }));
  assert.equal(tooLarge.status, 413);
});

test('single-flight Store.load and lazy job kernel: concurrent resumeDraftId allows only one active run and releases claims on failure', async t => {
  const work = await makeTempDir(t, 'cold-boot-resume-race-');
  const seedPartialDraft = async (root) => {
    await mkdir(root, { recursive: true });
    const store = new Store(root);
    await store.update(state => {
      state.sources.push({ id: 'p1', title: 'Page 1', text: evidence, courses: ['CS101'] });
      state.drafts.push({
        id: 'draft-resume-1',
        title: 'Partial Draft',
        course: 'CS101',
        draftVersion: 1,
        cards: [card('seed-1', 'p1')],
        editorial: {
          requested: 2,
          generated: 1,
          parts: 1,
          completedParts: 1,
          failures: [],
          generation: {
            sourceIds: ['p1'],
            kind: 'flashcard',
            language: 'English',
            difficulty: 'standard',
            notation: 'text',
            course: 'CS101',
            performance: ONE_BY_ONE,
          },
        },
      });
    });
  };

  // 1. Legacy mode with cold Store.load() single-flight deduplication
  const legacyRoot = join(work, 'legacy');
  await seedPartialDraft(legacyRoot);
  const legacyModel = authoring({ entered: true }, Infinity, 'legacy');
  const legacyService = new StudyService(legacyRoot, { complete: legacyModel });
  t.after(() => legacyService.runtime.dispose());
  legacyService.store.releaseMemory({ force: true });

  const resumeArgs = { resumeDraftId: 'draft-resume-1', draftVersion: 1 };
  const legacyResults = await Promise.allSettled([
    legacyService.call('generate', resumeArgs),
    legacyService.call('generate', resumeArgs),
  ]);
  assert.deepEqual(legacyResults.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.match(String(legacyResults.find(r => r.status === 'rejected').reason.message), /正在生成|already|生成/);
  const legacyWinner = legacyResults.find(r => r.status === 'fulfilled').value;
  assert.equal((await settleJob(legacyService, legacyWinner.jobId)).status, 'complete');
  assert.equal(legacyService.runtime.work.jobs.size, 1);

  // 2. Managed mode with cold job kernel (ensureKernel) + failed-start claim cleanup
  const managedRoot = join(work, 'managed');
  await seedPartialDraft(managedRoot);
  const managedModel = authoring({ entered: true }, Infinity, 'managed');
  const runtimeOpts = managedRuntimeOptions({ complete: managedModel, paths: ['generation'] });
  let failAssertOnce = true;
  const origAssertAvailable = runtimeOpts.jobExecutor.assertAvailable;
  runtimeOpts.jobExecutor.assertAvailable = (...args) => {
    if (failAssertOnce) {
      failAssertOnce = false;
      throw Object.assign(new Error('executor-temporarily-busy'), { code: 'executor-unavailable' });
    }
    return origAssertAvailable(...args);
  };
  const managedService = new StudyService(managedRoot, { complete: managedModel, ...runtimeOpts });
  t.after(() => managedService.runtime.dispose());
  managedService.store.releaseMemory({ force: true });

  await assert.rejects(
    () => managedService.call('generate', resumeArgs),
    err => err?.code === 'executor-unavailable' || /executor/i.test(err?.message),
    'failed start must reject cleanly',
  );
  managedService.store.releaseMemory({ force: true });
  const managedResults = await Promise.allSettled([
    managedService.call('generate', resumeArgs),
    managedService.call('generate', resumeArgs),
  ]);
  assert.deepEqual(managedResults.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.match(String(managedResults.find(r => r.status === 'rejected').reason.message), /正在生成|already|生成/);
  const managedWinner = managedResults.find(r => r.status === 'fulfilled').value;
  assert.equal((await settleJob(managedService, managedWinner.jobId)).status, 'complete');
  assert.equal(runtimeOpts.starts(), 1);
  assert.equal(managedService.runtime.work.jobs.size, 1);
});
