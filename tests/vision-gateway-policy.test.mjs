import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { createModelGateway } from '../lib/jobs/gateway.js';
import { createProviderResources, providerResourcesFor } from '../lib/jobs/resources.js';
import { createJobLifecycle } from '../lib/jobs/lifecycle.js';
import { validateRuntimeContract } from '../lib/jobs/contract.js';
import { createRuntimeWork } from '../lib/runtime/work.js';
import { createVisionControl, gatewayModels } from '../lib/contexts/generation/jobs/gateway-model.js';
import { COURSE_BOOK_KIND, courseBookDefinition } from '../lib/contexts/generation/book/jobs/course-book-build.js';
import { COURSE_OUTLINE_KIND, courseOutlineDefinition } from '../lib/contexts/generation/outline/jobs/course-outline-build.js';
import { EXAM_BLUEPRINT_KIND, examBlueprintDefinition } from '../lib/contexts/generation/blueprint/jobs/exam-blueprint-build.js';
import { COMPANION_LESSON_KIND, companionLessonDefinition } from '../lib/contexts/generation/companion/jobs/companion-lesson-build.js';
import { goldenRuntimeContracts } from './fixtures/unified-runtime-contract.mjs';
import { validateRuntimeContract as acceptedByReleaseContract } from './fixtures/release-2.7.1/contract.js';
import { until } from './helpers/wait.mjs';

const basePolicy = { purpose: 'author', feature: 'generate', requestedEffort: 'default', executionMode: 'direct', budget: null };

function gatewaySetup({ host, budgetGuard, executionModes } = {}) {
  const record = structuredClone(goldenRuntimeContracts.running);
  record.calls = [];
  record.runtime.steps = [];
  if (executionModes) record.capabilities.executionModes = executionModes;
  const controller = new AbortController();
  const context = {
    jobId: record.jobId,
    attemptId: record.attemptId,
    signal: controller.signal,
    assertCurrent() { controller.signal.throwIfAborted(); },
  };
  const gateway = createModelGateway({ context, record, host, budgetGuard });
  return { record, controller, gateway };
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test('scenario 1: gateway.step accepts vision lane, visionRoute, and vision labels and produces v2.7.1-valid Call records', async () => {
  const requests = [];
  const host = {
    ctx: {},
    route: { provider: 'openai', model: 'gpt-4o' },
    complete: async (_system, _prompt, request) => {
      requests.push(request);
      return '{"summary":"diagram"}';
    },
  };
  const { gateway, record } = gatewaySetup({ host });
  const labels = {
    stage: 'vision',
    assetId: 'asset-fig-01',
    visionTier: 'core',
    page: 3,
    imageCount: 2,
    imageBytes: 123456,
  };
  const contentParts = [
    { type: 'text', text: 'Inspect figure' },
    { type: 'image', mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' },
  ];

  const out = await gateway.step('vision:fig-01', basePolicy, {
    model: 'vision',
    visionRoute: 'vision-triage',
    labels,
  }).complete('sys', 'prompt', { contentParts, imageDetail: 'high' });

  assert.equal(out, '{"summary":"diagram"}');
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].contentParts, contentParts);
  assert.equal(requests[0].imageDetail, 'high');
  assert.equal(record.calls.length, 1);

  const [call] = record.calls;
  assert.equal(call.status, 'ok');
  assert.equal(call.visionRoute, 'vision-triage');
  assert.equal(call.assetId, 'asset-fig-01');
  assert.equal(call.visionTier, 'core');
  assert.equal(call.page, 3);
  assert.equal(call.imageCount, 2);
  assert.equal(call.imageBytes, 123456);
  assert.doesNotThrow(() => validateRuntimeContract(record));
  assert.doesNotThrow(() => acceptedByReleaseContract(structuredClone(record)));

  // Validation guards on visionRoute and vision labels.
  assert.throws(() => gateway.step('bad-route-empty', basePolicy, { visionRoute: '   ' }), { code: 'invalid-model-route' });
  assert.throws(() => gateway.step('bad-route-long', basePolicy, { visionRoute: 'v'.repeat(201) }), { code: 'invalid-model-route' });
  assert.throws(() => gateway.step('bad-label-bytes', basePolicy, { labels: { imageBytes: -1 } }), { code: 'invalid-step-labels' });
  assert.throws(() => gateway.step('bad-label-page', basePolicy, { labels: { page: 1.5 } }), { code: 'invalid-step-labels' });
  assert.throws(() => gateway.step('bad-label-asset', basePolicy, { labels: { assetId: 42 } }), { code: 'invalid-step-labels' });

  // Baseline default call without vision options leaves vision fields absent.
  await gateway.step('plain:1', basePolicy, { labels: { stage: 'write' } }).complete('sys', 'prompt');
  assert.equal(Object.hasOwn(requests[1], 'contentParts'), false);
  assert.equal(Object.hasOwn(requests[1], 'imageDetail'), false);
  assert.equal(Object.hasOwn(record.calls[1], 'visionRoute'), false);
});

test('scenario 2: agent-required with visual contentParts explicitly rejects with execution-mode-unsupported without silent downgrade or webGemini', async () => {
  let completeCalls = 0;
  let webGeminiCalls = 0;
  let subagentCalls = 0;
  const host = {
    ctx: {
      get: key => key === 'agents' ? { get: () => ({ id: 'parent-1' }) } : key === 'subagents' ? { start: () => { subagentCalls++; } } : undefined,
    },
    sessionId: 'sess-1',
    route: { provider: 'openai', model: 'gpt-4o' },
    webGemini: {
      prepare: async () => {
        webGeminiCalls++;
        return { runner: 'direct', toolName: 'web-gemini', ask: async () => 'unexpected' };
      },
    },
    complete: async (_system, _prompt, request) => {
      completeCalls++;
      return JSON.stringify({ hasParts: Array.isArray(request.contentParts), detail: request.imageDetail ?? null });
    },
  };
  const { gateway, record } = gatewaySetup({ host, executionModes: ['direct', 'subagent'] });
  const contentParts = [{ type: 'image', mimeType: 'image/png', dataBase64: 'AAAA' }];

  // Direct gateway.step with agent-required + contentParts rejects before agent-unavailable / webGemini.
  await assert.rejects(
    () => gateway.step('vision:req-1', { ...basePolicy, executionMode: 'agent-required' }).complete('sys', 'prompt', { contentParts }),
    { code: 'execution-mode-unsupported' },
  );

  const makeModels = executionMode => gatewayModels({
    gateway,
    control: { values: {} },
    feature: 'generate',
    outputs: { open() {}, append() {}, reasoning() {}, close() {} },
    jobId: () => record.jobId,
    refresh: () => {},
    executionMode,
  });

  // gatewayModels with call-level executionMode: 'agent-required' + contentParts rejects (no silent 'direct').
  const modelsDefault = makeModels('direct');
  await assert.rejects(
    () => modelsDefault.call('sys', 'prompt', { stage: 'vision', executionMode: 'agent-required', contentParts }),
    { code: 'execution-mode-unsupported' },
  );

  // gatewayModels with runner-level executionMode: 'agent-required' + contentParts rejects too.
  const modelsRequired = makeModels('agent-required');
  await assert.rejects(
    () => modelsRequired.call('sys', 'prompt', { stage: 'vision', contentParts }),
    { code: 'execution-mode-unsupported' },
  );

  assert.equal(completeCalls, 0, 'must never silently downgrade to direct host.complete');
  assert.equal(webGeminiCalls, 0, 'must never enter webGemini for visual requests');
  assert.equal(subagentCalls, 0, 'must never spawn subagent for visual requests');
  assert.equal(record.calls.length, 0);

  // Direct multimodal call through gatewayModels forwards contentParts and imageDetail and still bypasses webGemini.
  const directOut = await modelsDefault.call('sys', 'prompt', { stage: 'vision', contentParts, imageDetail: 'low' });
  assert.deepEqual(JSON.parse(directOut), { hasParts: true, detail: 'low' });
  assert.equal(completeCalls, 1);
  assert.equal(webGeminiCalls, 0);

  // Vision lane steps preserve policy.budget.timeoutMs and bypass webGemini/subagent even on companion-lesson-build without images/contentParts.
  let stepTimeoutCalls = 0;
  let seenTimeoutMs = null;
  const companionHost = {
    ctx: host.ctx,
    sessionId: 'sess-1',
    route: { provider: 'openai', model: 'gpt-4o' },
    webGemini: {
      stepTimeoutMs: () => { stepTimeoutCalls++; return 900_000; },
      prepare: async () => { webGeminiCalls++; return { runner: 'direct', toolName: 'web-gemini', ask: async () => 'unexpected' }; },
    },
    complete: async (_system, _prompt, request) => {
      seenTimeoutMs = request.timeoutMs;
      return 'vision-direct-ok';
    },
  };
  const { gateway: companionGw, record: companionRec } = gatewaySetup({ host: companionHost, executionModes: ['direct', 'subagent'] });
  companionRec.kind = COMPANION_LESSON_KIND;
  const timedPolicy = { ...basePolicy, executionMode: 'agent-preferred', budget: { timeoutMs: 12_345 } };
  const laneOut = await companionGw.step('vision:lane-only', timedPolicy, { model: 'vision', visionRoute: 'vision-triage' }).complete('sys', 'prompt');
  assert.equal(laneOut, 'vision-direct-ok');
  assert.equal(stepTimeoutCalls, 0, 'model: vision must not let webGemini.stepTimeoutMs override policy.budget.timeoutMs');
  assert.equal(seenTimeoutMs, 12_345, 'policy.budget.timeoutMs must be preserved for vision lane');
  assert.equal(webGeminiCalls, 0, 'model: vision must never enter webGemini.prepare');
  assert.equal(subagentCalls, 0, 'model: vision must never spawn a text-only subagent');
  assert.equal(companionRec.calls[0].runner, 'direct');

  await assert.rejects(
    () => companionGw.step('vision:lane-req', { ...basePolicy, executionMode: 'agent-required' }, { model: 'vision' }).complete('sys', 'prompt'),
    { code: 'execution-mode-unsupported' },
  );
});

test('scenario 3: injected budgetGuard enforces VISION_BUDGET_EXCEEDED before dispatching model calls', async () => {
  let completeCalls = 0;
  const host = {
    ctx: {},
    route: { provider: 'openai', model: 'gpt-4o' },
    complete: async () => { completeCalls++; return 'ok'; },
  };
  const observedArgs = [];

  // Verdict false / { allowed: false } / { ok: false } all throw VISION_BUDGET_EXCEEDED.
  for (const verdict of [false, { allowed: false }, { ok: false }]) {
    const { gateway, record } = gatewaySetup({
      host,
      budgetGuard: async info => { observedArgs.push(info); return verdict; },
    });
    await assert.rejects(
      () => gateway.step('vision:budget', basePolicy, {
        model: 'vision',
        visionRoute: 'vision-deep',
        labels: { assetId: 'a1', imageBytes: 50000 },
      }).complete('sys', 'prompt', { contentParts: [{ type: 'image', mimeType: 'image/png', dataBase64: 'AA==' }] }),
      { code: 'VISION_BUDGET_EXCEEDED' },
    );
    assert.equal(record.calls.length, 0);
    assert.equal(record.runtime.steps.at(-1).status, 'failed');
  }
  assert.equal(observedArgs.length, 3);
  assert.equal(observedArgs[0].stepKey, 'vision:budget');
  assert.equal(observedArgs[0].hasVisual, true);
  assert.equal(observedArgs[0].options.visionRoute, 'vision-deep');
  assert.equal(observedArgs[0].labels.assetId, 'a1');

  // Guard throwing a coded VISION_BUDGET_EXCEEDED error propagates directly.
  const { gateway: throwingGw } = gatewaySetup({
    host,
    budgetGuard: async () => { throw Object.assign(new Error('daily vision cap reached'), { code: 'VISION_BUDGET_EXCEEDED', limit: 50 }); },
  });
  await assert.rejects(
    () => throwingGw.step('vision:throw', basePolicy).complete('sys', 'prompt'),
    error => error.code === 'VISION_BUDGET_EXCEEDED' && error.limit === 50,
  );
  assert.equal(completeCalls, 0);

  // Guard allowing the call dispatches normally.
  const { gateway: allowGw } = gatewaySetup({ host, budgetGuard: async () => ({ allowed: true }) });
  assert.equal(await allowGw.step('vision:allow', basePolicy).complete('sys', 'prompt'), 'ok');
  assert.equal(completeCalls, 1);
});

test('scenario 4: HOST_ATTEMPT_ROUTES allows vision-triage and vision-deep to share a permit pool and 429 cooldown', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const owner = Symbol('vision-host');
  const visionBinding = {
    resourceRef: 'vision-shared',
    quotaDomainRef: 'vision-account-1',
    routes: ['vision-triage', 'vision-deep'],
    limit: 1,
    providerObservation: 'host-attempt',
  };

  // Baseline off keeps resources disabled.
  const offHub = createProviderResources({ owner, scopeId: 'generation.v1', bindings: [visionBinding] });
  const offLease = offHub.scoped(owner, 'generation.v1').open();
  assert.equal(offLease.enabled, false);
  assert.equal(providerResourcesFor(offLease.resources), null);
  await offLease.finish();

  // Unknown host-attempt route is still rejected.
  assert.throws(
    () => createProviderResources({
      owner,
      scopeId: 'generation.v1',
      sharedProviderQuota: true,
      bindings: [{ ...visionBinding, routes: ['vision-unknown'] }],
    }),
    { code: 'capability-unverified' },
  );

  const hub = createProviderResources({ owner, scopeId: 'generation.v1', sharedProviderQuota: true, queueTimeoutMs: 5000, bindings: [visionBinding] });
  const leaseA = hub.scoped(owner, 'generation.v1').open();
  const leaseB = hub.scoped(owner, 'generation.v1').open();
  const adapterA = providerResourcesFor(leaseA.resources);
  const adapterB = providerResourcesFor(leaseB.resources);
  t.after(async () => {
    await Promise.all([leaseA.finish(), leaseB.finish()]);
    await hub.dispose();
  });

  // Shared permit occupancy across vision-triage and vision-deep.
  const held = Promise.withResolvers();
  let deepStarted = false;
  const triageCall = adapterA.run('vision-triage', () => held.promise);
  const deepCall = adapterB.run('vision-deep', () => { deepStarted = true; return 'deep-ok'; });
  await flush();
  assert.equal(deepStarted, false, 'vision-deep must wait while vision-triage holds the shared permit');
  held.resolve('triage-ok');
  assert.deepEqual(await Promise.all([triageCall, deepCall]), ['triage-ok', 'deep-ok']);
  assert.equal(deepStarted, true);

  // Shared 429 cooldown: cooling vision-triage blocks vision-deep for the full cooldown window.
  adapterA.cooldown('vision-triage', 100);
  let afterCooldown = false;
  const cooled = adapterB.run('vision-deep', () => { afterCooldown = true; return 'resumed'; });
  t.mock.timers.tick(99);
  await flush();
  assert.equal(afterCooldown, false, 'vision-deep must respect shared 429 cooldown');
  t.mock.timers.tick(1);
  assert.equal(await cooled, 'resumed');
  assert.equal(afterCooldown, true);
});

test('createVisionControl throttles detail updates unless forced and flips degradeToText cleanly', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let changes = 0;
  const vision = createVisionControl({ onChange: () => { changes++; }, throttleMs: 1000 });
  const baseReader = () => ({ detail: { existing: 1 } });
  const wrapped = vision.wrapReader(baseReader);

  assert.equal(vision.degradeToText, false);
  assert.deepEqual(vision.adapter.settings(), [], 'untouched control exposes no stray TaskConsole settings');
  assert.deepEqual(wrapped({}), { detail: { existing: 1 } }, 'untouched reader produces zero diff');

  vision.update({ done: 1, total: 5 });
  assert.equal(changes, 1);
  assert.deepEqual(vision.adapter.settings(), [{ key: 'degradeToText', type: 'bool', value: false }]);
  assert.deepEqual(wrapped({}), { detail: { existing: 1, vision: { done: 1, total: 5, degradeToText: false } } });

  // Within throttle window: stored, not emitted until forced or window elapses.
  t.mock.timers.tick(400);
  vision.update({ done: 2, total: 5 });
  assert.equal(changes, 1);
  vision.update({ done: 3, total: 5 }, { force: true });
  assert.equal(changes, 2);

  vision.adapter.patch({ degradeToText: true });
  assert.equal(vision.degradeToText, true);
  assert.equal(changes, 3);
  assert.deepEqual(vision.adapter.settings(), [{ key: 'degradeToText', type: 'bool', value: true }]);
  assert.equal(wrapped({}).detail.vision.degradeToText, true);

  vision.adapter.patch({ degradeToText: false });
  assert.equal(vision.degradeToText, false);
  assert.deepEqual(vision.adapter.settings(), [{ key: 'degradeToText', type: 'bool', value: false }]);
  assert.equal(wrapped({}).detail.vision.degradeToText, false);
});

test('scenario 5: all 4 build jobs support job.control(id, set, { degradeToText: true }) and publish job.detail.vision through the real runtime', async t => {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-vision-control-'));
  const scope = new Context();
  const work = createRuntimeWork();
  const lifecycle = createJobLifecycle(root, work);
  for (const definition of [courseBookDefinition, courseOutlineDefinition, examBlueprintDefinition, companionLessonDefinition]) {
    lifecycle.register(scope, 'generation.v1', definition);
  }

  let seq = 0;
  const executor = {
    assertAvailable() {},
    start({ run, cancel }) {
      const id = `exec-${++seq}`;
      void run();
      return { id, ownerAgentId: 'test-owner', stop: cancel, append() {} };
    },
  };

  let activeGate = null;
  let activeEntered = null;
  const modelHost = {
    ctx: {},
    route: { provider: 'openai', model: 'gpt-4o' },
    complete: (_system, _prompt, request) => new Promise((resolve, reject) => {
      activeEntered?.resolve();
      const onAbort = () => reject(request.signal.reason || new Error('aborted'));
      if (request.signal.aborted) return onAbort();
      request.signal.addEventListener('abort', onAbort, { once: true });
      activeGate?.promise.then(resolve, reject);
    }),
  };

  const port = lifecycle.scoped({ owner: Symbol('owner'), domain: 'generation.v1', executor, modelHost });
  t.after(async () => {
    await lifecycle.dispose();
    await scope.fiber.dispose();
    await rm(root, { recursive: true, force: true });
  });

  const makeGateBinding = () => {
    const entered = Promise.withResolvers();
    const gate = Promise.withResolvers();
    activeEntered = entered;
    activeGate = gate;
    return { entered, gate };
  };

  const cases = [
    {
      kind: COURSE_BOOK_KIND,
      input: { runId: 'book-1', scopeHash: 's1', title: 'Book Build', language: 'en' },
      buildBindings: ({ entered, gate }) => ({
        courseBook: {
          plan: { planKey: 'k-book', course: 'CS101', mode: 'full', inventory: { calls: [] } },
          kept: { planKey: 'k-book', results: new Map() },
          outlineMoved: () => { entered.resolve(); return gate.promise; },
        },
      }),
    },
    {
      kind: COURSE_OUTLINE_KIND,
      input: { runId: 'outline-1', scopeHash: 's2', title: 'Outline Build', language: 'en' },
      buildBindings: ({ entered, gate }) => ({
        courseOutline: {
          plan: { planKey: 'k-outline', course: 'CS101', batches: [], paperChunks: [], described: { documents: [] } },
          kept: { planKey: 'k-outline', results: new Map() },
          outlineMoved: () => { entered.resolve(); return gate.promise; },
        },
      }),
    },
    {
      kind: EXAM_BLUEPRINT_KIND,
      input: { runId: 'bp-1', scopeHash: 's3', title: 'Blueprint Build', language: 'en' },
      buildBindings: () => ({
        blueprint: {
          plan: {
            planKey: 'k-bp',
            course: 'CS101',
            language: 'en',
            title: 'Exam',
            paperChunks: [{ number: 1, key: 'p1', askKey: 'bp:paper:1', sources: [{ id: 'src-1', text: 'Q1: Define limit.' }] }],
            windows: [],
            inputs: [],
          },
          kept: { planKey: 'k-bp', results: new Map() },
        },
      }),
    },
    {
      kind: COMPANION_LESSON_KIND,
      input: { runId: 'comp-1', scopeHash: 's4', title: 'Companion Build', language: 'en' },
      buildBindings: () => ({
        companion: {
          plan: {
            planKey: 'k-comp',
            course: 'CS101',
            mode: 'rescue',
            language: 'en',
            archetype: 'sandbox',
            displayTopic: 'Limits',
            topic: 'Limits',
            grounded: false,
            excerpts: [],
          },
          kept: { planKey: 'k-comp', results: new Map() },
        },
      }),
    },
  ];

  for (const item of cases) {
    const { entered, gate } = makeGateBinding();
    const submitted = await port.submit(item.kind, item.input, {}, item.buildBindings({ entered, gate }));
    await entered.promise;
    await until(() => port.status(submitted.jobId).actions.set.available, `${item.kind}: set action ready`);

    // Untouched job must expose set capability without leaking stray settings or detail.vision (0-diff default).
    const before = port.status(submitted.jobId);
    assert.equal(before.capabilities.set, true, `${item.kind}: capabilities.set`);
    assert.equal(before.actions.set.available, true, `${item.kind}: actions.set.available`);
    assert.deepEqual(before.actions.set.settings, [], `${item.kind}: untouched job omits stray settings`);
    assert.equal(Object.hasOwn(before.detail, 'vision'), false, `${item.kind}: untouched job omits detail.vision`);

    // Invalid control patches fail loudly with coded errors.
    await assert.rejects(() => port.control(submitted.jobId, 'set', { unknownKey: true }), { code: 'unknown-setting' });
    await assert.rejects(() => port.control(submitted.jobId, 'set', { degradeToText: 'yes' }), { code: 'invalid-setting' });

    // Valid set flips degradeToText and publishes job.detail.vision via context.present.
    const updated = await port.control(submitted.jobId, 'set', { degradeToText: true });
    assert.deepEqual(updated.actions.set.settings, [{ key: 'degradeToText', type: 'bool', value: true }], `${item.kind}: flipped settings`);
    assert.deepEqual(updated.detail.vision, { degradeToText: true }, `${item.kind}: detail.vision published`);
    assert.deepEqual(port.status(submitted.jobId).detail.vision, { degradeToText: true }, `${item.kind}: status reflects detail.vision`);
    assert.doesNotThrow(() => validateRuntimeContract(updated), `${item.kind}: contract remains valid`);

    // Cleanly stop and settle this job before moving on.
    await port.control(submitted.jobId, 'cancel');
    gate.resolve(false);
    const settled = await port.wait(submitted.jobId);
    assert.equal(settled.status, 'cancelled', `${item.kind}: clean cancel`);
  }
});
