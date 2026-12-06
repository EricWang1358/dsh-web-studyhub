import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_RETRY_AFTER_MS,
  computeRetryDelayMs,
  hedgeFirstChunk,
  streamFailure,
  withModelRetry,
} from '../lib/model-retry.js';
import { modelReasoning } from '../lib/reasoning-effort.js';
import { hasModelSdk, modelCompletion } from '../lib/runtime/host-model.js';
import { modelServices } from '../lib/runtime/models.js';
import { checkpoints, finishTranscript } from '../lib/audio-import.js';
import { decideUncertain } from '../lib/audio-review.js';
import { askJson, gradeCase } from '../lib/rubric-grading.js';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const textChunks = (text) => [
  { type: 'block-start', index: 0, blockType: 'text' },
  { type: 'text-delta', index: 0, text },
  { type: 'block-end', index: 0, block: { type: 'text', text } },
  { type: 'finish', reason: { kind: 'stop' } },
];

function createTrackedSignal() {
  const controller = new AbortController();
  const base = controller.signal;
  let added = 0;
  let removed = 0;
  const signal = {
    get aborted() { return base.aborted; },
    get reason() { return base.reason; },
    addEventListener(type, listener, options) {
      if (type === 'abort') added += 1;
      return base.addEventListener(type, listener, options);
    },
    removeEventListener(type, listener, options) {
      if (type === 'abort') removed += 1;
      return base.removeEventListener(type, listener, options);
    },
    throwIfAborted() { return base.throwIfAborted(); },
  };
  return {
    controller,
    signal,
    counts: () => ({ added, removed }),
  };
}

test('modelReasoning races caller abort without aborting shared lookup or leaking abort listeners', async () => {
  const deferred = Promise.withResolvers();
  let lookupCalls = 0;
  let sharedGuardSignal = null;
  const ctx = {
    llm: {
      resolveModelInfo(_provider, _model, guardSignal) {
        lookupCalls += 1;
        sharedGuardSignal = guardSignal;
        return deferred.promise;
      },
    },
  };

  const callerA = createTrackedSignal();
  const callerB = createTrackedSignal();
  const pendingA = modelReasoning(ctx, 'p', 'shared-m', callerA.signal, { timeoutMs: 2000 });
  const pendingB = modelReasoning(ctx, 'p', 'shared-m', callerB.signal, { timeoutMs: 2000 });
  await Promise.resolve();

  assert.equal(lookupCalls, 1, 'concurrent lookups share one resolveModelInfo call');
  assert.equal(sharedGuardSignal.aborted, false);

  const started = Date.now();
  callerA.controller.abort(new Error('caller-a-cancelled'));
  const resultA = await pendingA;
  assert.deepEqual(resultA, { efforts: [], defaultEffort: '' });
  assert.ok(Date.now() - started < 400, 'aborted caller exits promptly without waiting for lookup timeout');
  assert.equal(sharedGuardSignal.aborted, false, 'caller A abort must never abort the shared lookup guard');
  assert.deepEqual(callerA.counts(), { added: 1, removed: 1 }, 'caller A abort listener cleaned up');

  deferred.resolve({
    reasoning: {
      efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }],
      defaultEffort: 'low',
    },
  });
  const resultB = await pendingB;
  assert.deepEqual(resultB, {
    efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }],
    defaultEffort: 'low',
  });
  assert.deepEqual(callerB.counts(), { added: 1, removed: 1 }, 'caller B abort listener cleaned up on settle');
});

test('host-model lightEffort isolates concurrent caller aborts and fails fast when aborted during lookup', async (t) => {
  if (!hasModelSdk()) return t.skip('Host SDK absent');

  const deferred = Promise.withResolvers();
  let lookupCalls = 0;
  const resolvedConfigs = [];
  let streamCalls = 0;
  const ctx = {
    llm: {
      resolveModelInfo(_provider, model) {
        lookupCalls += 1;
        if (model === 'stalled-m') return new Promise(() => {});
        return deferred.promise;
      },
      resolveCallConfig: async (config) => {
        resolvedConfigs.push(config);
        return config;
      },
      stream: async function* () {
        streamCalls += 1;
        yield* textChunks('{"ok":true}');
      },
    },
  };

  const light = modelCompletion(ctx, () => ({ provider: 'p', model: 'iso-m', reasoningEffort: 'high' }), 'sess', {
    light: true,
    lightTimeoutMs: 5000,
    hedgeMs: 5000,
  });

  const controllerA = new AbortController();
  const controllerB = new AbortController();
  const reasonA = new Error('caller-a-stop');
  const callA = light('sys', 'prompt-a', { signal: controllerA.signal, hedge: false });
  const callB = light('sys', 'prompt-b', { signal: controllerB.signal, hedge: false });

  controllerA.abort(reasonA);
  await assert.rejects(callA, (err) => err === reasonA);
  assert.equal(resolvedConfigs.length, 0, 'aborted caller A must fail fast before resolveCallConfig');
  assert.equal(streamCalls, 0, 'aborted caller A must not start a stream');

  deferred.resolve({
    reasoning: {
      efforts: [{ id: 'high', name: 'High' }, { id: 'off', name: 'Off' }],
    },
  });
  assert.equal(await callB, '{"ok":true}');
  assert.equal(lookupCalls, 1, 'concurrent callers share one model info lookup');
  assert.equal(resolvedConfigs.length, 1);
  assert.equal(String(resolvedConfigs[0].reasoningEffort), 'off', 'caller B preserves light off effort after caller A aborts');

  // Stalled resolveModelInfo: caller abort exits immediately without waiting for LOOKUP_MS.
  const stalledLight = modelCompletion(ctx, () => ({ provider: 'p', model: 'stalled-m' }), 'sess', {
    light: true,
    lightTimeoutMs: 5000,
    hedgeMs: 5000,
  });
  const controllerC = new AbortController();
  const reasonC = new Error('caller-c-stop');
  const started = Date.now();
  const callC = stalledLight('sys', 'prompt-c', { signal: controllerC.signal, hedge: false });
  setTimeout(() => controllerC.abort(reasonC), 15);
  await assert.rejects(callC, (err) => err === reasonC);
  assert.ok(Date.now() - started < 400, 'stalled lookup aborts promptly on caller signal');
  assert.equal(resolvedConfigs.length, 1, 'stalled aborted caller never reaches resolveCallConfig');
});

test('host-model bounds refusedEfforts cache growth and skips recording on abort', async (t) => {
  if (!hasModelSdk()) return t.skip('Host SDK absent');

  const refusalMessage = '400: {"message":"Invalid option: expected one of \\"off\\"|\\"low\\"|\\"medium\\"","param":"reasoning_effort"}';
  const efforts = [{ id: 'minimal', name: 'Minimal' }, { id: 'low', name: 'Low' }];
  const sentByModel = new Map();
  let currentModel = '';
  const ctx = {
    llm: {
      resolveModelInfo: async () => ({ reasoning: { efforts } }),
      resolveCallConfig: async (config) => config,
      stream: async function* (call) {
        const list = sentByModel.get(call.model) || [];
        list.push(String(call.reasoningEffort ?? ''));
        sentByModel.set(call.model, list);
        if (String(call.reasoningEffort) === 'minimal') {
          yield { type: 'finish', reason: { kind: 'error', failure: { message: refusalMessage, code: 'INVALID_REQUEST', status: 400 } } };
          return;
        }
        yield* textChunks('{"ok":true}');
      },
    },
  };

  const light = modelCompletion(ctx, () => ({ provider: 'bounded-p', model: currentModel }), 'sess', {
    light: true,
    lightTimeoutMs: 5000,
    hedgeMs: 5000,
  });

  // Insert 257 distinct refused effort entries (> 256 cap) so bounded-0 is evicted.
  for (let i = 0; i < 257; i += 1) {
    currentModel = `bounded-${i}`;
    assert.equal(await light('sys', 'p', { hedge: false }), '{"ok":true}');
  }
  assert.deepEqual(sentByModel.get('bounded-0'), ['minimal', 'low']);
  assert.deepEqual(sentByModel.get('bounded-256'), ['minimal', 'low']);

  // Most recent entry remains cached (skips minimal).
  currentModel = 'bounded-256';
  assert.equal(await light('sys', 'p', { hedge: false }), '{"ok":true}');
  assert.deepEqual(sentByModel.get('bounded-256'), ['minimal', 'low', 'low']);

  // Oldest entry was evicted when cache reached 256 entries, so minimal is tried again.
  currentModel = 'bounded-0';
  assert.equal(await light('sys', 'p', { hedge: false }), '{"ok":true}');
  assert.deepEqual(sentByModel.get('bounded-0'), ['minimal', 'low', 'minimal', 'low']);

  // Aborting during refusal recovery lookup does not poison refusedEfforts with an empty replacement.
  const lookupDeferred = Promise.withResolvers();
  let poisonStreamAttempts = 0;
  let blockLookup = true;
  const poisonCtx = {
    llm: {
      resolveModelInfo: () => (blockLookup ? lookupDeferred.promise : Promise.resolve({ reasoning: { efforts } })),
      resolveCallConfig: async (config) => config,
      stream: async function* (call) {
        poisonStreamAttempts += 1;
        if (String(call.reasoningEffort) === 'minimal') {
          yield { type: 'finish', reason: { kind: 'error', failure: { message: refusalMessage, code: 'INVALID_REQUEST', status: 400 } } };
          return;
        }
        yield* textChunks(`{"effort":"${call.reasoningEffort ?? ''}"}`);
      },
    },
  };
  const direct = modelCompletion(poisonCtx, () => ({ provider: 'poison-p', model: 'poison-m', reasoningEffort: 'minimal' }), 'sess');
  const abortCtrl = new AbortController();
  const abortedCall = direct('sys', 'p', { signal: abortCtrl.signal });
  await delay(10);
  abortCtrl.abort(new Error('cancel-during-refusal-lookup'));
  await assert.rejects(abortedCall, /Invalid option|cancel-during-refusal-lookup/);
  blockLookup = false;
  lookupDeferred.resolve({ reasoning: { efforts } });
  const recovered = await direct('sys', 'p');
  assert.equal(recovered, '{"effort":"low"}', 'aborted refusal lookup must not poison refusedEfforts with empty string');
  assert.equal(poisonStreamAttempts, 3, 'first call failed on minimal; second call retried minimal -> low');
});

test('hedgeFirstChunk honors pre-aborted signal, cancels mid-stall without spawning a hedge, cleans listeners, and handles sync throws', async (t) => {
  // 1. Pre-aborted signal: run is never called.
  const preController = new AbortController();
  const preReason = new Error('already-cancelled');
  preController.abort(preReason);
  let preCalls = 0;
  await assert.rejects(
    hedgeFirstChunk(() => { preCalls += 1; return Promise.resolve('nope'); }, { hedgeMs: 10, signal: preController.signal }),
    (err) => err === preReason,
  );
  assert.equal(preCalls, 0);

  // 2. Stalled attempt #0 (ignores its own abort signal): caller abort rejects immediately, aborts attempt #0, and never spawns attempt #2.
  const midController = new AbortController();
  const midReason = new Error('caller-stopped-stall');
  let launches = 0;
  const attemptSignals = [];
  const started = Date.now();
  const pending = hedgeFirstChunk((attemptSignal) => {
    launches += 1;
    attemptSignals.push(attemptSignal);
    return new Promise(() => {});
  }, { hedgeMs: 30, signal: midController.signal });
  setTimeout(() => midController.abort(midReason), 10);
  await assert.rejects(pending, (err) => err === midReason);
  assert.ok(Date.now() - started < 200, 'mid-stall abort rejects promptly');
  assert.equal(attemptSignals[0].aborted, true, 'attempt #0 controller is aborted on caller cancel');
  await delay(50);
  assert.equal(launches, 1, 'hedge timer cleared; no second request spawned after caller cancel');

  // 3. Normal completion removes caller abort listener.
  const tracked = createTrackedSignal();
  const ok = await hedgeFirstChunk(async (_sig, onChunk) => {
    onChunk();
    return 'done';
  }, { hedgeMs: 50, signal: tracked.signal });
  assert.equal(ok, 'done');
  assert.deepEqual(tracked.counts(), { added: 1, removed: 1 });

  // 4. Synchronous throw on attempt #0 settles cleanly, removes listener, and spawns no late hedge.
  const syncTracked = createTrackedSignal();
  let syncLaunches = 0;
  const syncErr = new Error('sync-boom');
  await assert.rejects(
    hedgeFirstChunk(() => {
      syncLaunches += 1;
      throw syncErr;
    }, { hedgeMs: 20, signal: syncTracked.signal }),
    (err) => err === syncErr,
  );
  assert.deepEqual(syncTracked.counts(), { added: 1, removed: 1 });
  await delay(40);
  assert.equal(syncLaunches, 1, 'sync throw clears hedge timer and spawns no second attempt');

  // 5. Synchronous throw on hedged attempt #2 does not crash and lets attempt #1 win.
  let hedgeSyncLaunches = 0;
  const attempt1Deferred = Promise.withResolvers();
  const hedgedResult = hedgeFirstChunk((_sig, onChunk) => {
    hedgeSyncLaunches += 1;
    if (hedgeSyncLaunches === 2) {
      setTimeout(() => { onChunk(); attempt1Deferred.resolve('from-first'); }, 5);
      throw new Error('sync-boom-on-hedge');
    }
    return attempt1Deferred.promise;
  }, { hedgeMs: 15 });
  assert.equal(await hedgedResult, 'from-first');
  assert.equal(hedgeSyncLaunches, 2);

  // 6. End-to-end host-model light lane passes options.signal to hedgeFirstChunk.
  if (!hasModelSdk()) return t.skip('Host SDK absent');
  let hostLaunches = 0;
  const hostCtx = {
    llm: {
      resolveModelInfo: async () => ({ reasoning: { efforts: [{ id: 'off', name: 'Off' }] } }),
      resolveCallConfig: async (config) => config,
      stream: async function* () {
        hostLaunches += 1;
        await new Promise(() => {});
      },
    },
  };
  const light = modelCompletion(hostCtx, () => ({ provider: 'p', model: 'm' }), 'sess', {
    light: true,
    lightTimeoutMs: 5000,
    hedgeMs: 30,
  });
  const hostController = new AbortController();
  const hostReason = new Error('host-light-cancel');
  const hostPending = light('sys', 'prompt', { signal: hostController.signal });
  setTimeout(() => hostController.abort(hostReason), 10);
  await assert.rejects(hostPending, (err) => err === hostReason);
  await delay(50);
  assert.equal(hostLaunches, 1, 'host-model light lane stops hedge timer on options.signal abort');
});

test('computeRetryDelayMs and withModelRetry honor pre-abort, capped retryAfterMs, and bounded jitter', async () => {
  // Deterministic jitter bounds on plain transient errors: [0.75x, 1.0x].
  assert.equal(computeRetryDelayMs(800, new Error('503'), { random: () => 0 }), 600);
  assert.equal(computeRetryDelayMs(800, new Error('503'), { random: () => 0.5 }), 700);
  assert.equal(computeRetryDelayMs(800, new Error('503'), { random: () => 1 }), 800);

  // Honors error.retryAfterMs with small positive jitter and caps at maxRetryAfterMs.
  const overloaded = streamFailure({
    kind: 'error',
    failure: { message: 'overloaded', code: 'OVERLOADED', status: 529, providerRetryAfterMs: 40 },
  });
  assert.equal(overloaded.retryAfterMs, 40);
  assert.equal(computeRetryDelayMs(1, overloaded, { random: () => 0 }), 40);
  assert.equal(computeRetryDelayMs(1, overloaded, { random: () => 1 }), 50);

  const hugeRetryAfter = Object.assign(new Error('rate limited'), { status: 429, retryAfterMs: 180_000 });
  assert.equal(computeRetryDelayMs(800, hugeRetryAfter, { random: () => 1 }), MAX_RETRY_AFTER_MS);
  assert.equal(computeRetryDelayMs(1, hugeRetryAfter, { maxRetryAfterMs: 25, random: () => 1 }), 25);

  // Invalid or non-positive retryAfterMs falls back to jittered base delay.
  assert.equal(computeRetryDelayMs(800, { retryAfterMs: 0 }, { random: () => 0 }), 600);
  assert.equal(computeRetryDelayMs(800, { retryAfterMs: -50 }, { random: () => 0 }), 600);
  assert.equal(computeRetryDelayMs(800, { retryAfterMs: Number.NaN }, { random: () => 0 }), 600);

  // Pre-aborted signal fails fast before invoking fn(0).
  const preController = new AbortController();
  const preReason = new Error('retry-pre-aborted');
  preController.abort(preReason);
  let preCalls = 0;
  await assert.rejects(
    withModelRetry(async () => { preCalls += 1; return 'ok'; }, { delays: [1], signal: preController.signal }),
    (err) => err === preReason,
  );
  assert.equal(preCalls, 0);

  // Behavioral timing check: retryAfterMs=45 is honored even when base delay is 1ms.
  let attempts = 0;
  const started = Date.now();
  const result = await withModelRetry(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw streamFailure({
        kind: 'error',
        failure: { message: 'overloaded', code: 'OVERLOADED', status: 529, providerRetryAfterMs: 45 },
      });
    }
    return 'recovered';
  }, { delays: [1], random: () => 0 });
  const elapsed = Date.now() - started;
  assert.equal(result, 'recovered');
  assert.equal(attempts, 2);
  assert.ok(elapsed >= 35, `expected retry to honor 45ms retryAfterMs, got ${elapsed}ms`);

  // Behavioral cap check: huge retryAfterMs capped by maxRetryAfterMs.
  let cappedAttempts = 0;
  const capStarted = Date.now();
  const capped = await withModelRetry(async () => {
    cappedAttempts += 1;
    if (cappedAttempts === 1) {
      throw Object.assign(new Error('too many'), { status: 429, retryAfterMs: 60_000 });
    }
    return 'capped-ok';
  }, { delays: [1], maxRetryAfterMs: 20, random: () => 0 });
  assert.equal(capped, 'capped-ok');
  assert.equal(cappedAttempts, 2);
  assert.ok(Date.now() - capStarted < 300, 'maxRetryAfterMs caps excessive provider Retry-After');
});

test('models.js, audio-import.js, audio-review.js, and rubric-grading.js propagate signal into withModelRetry backoff', async () => {
  const transient503 = () => Object.assign(new Error('503 service unavailable'), { code: 'SERVER', status: 503 });

  // 1. lib/runtime/models.js light()
  {
    const controller = new AbortController();
    const reason = new Error('abort-models-light');
    let calls = 0;
    const { light } = modelServices({
      light: async () => {
        calls += 1;
        setTimeout(() => controller.abort(reason), 10);
        throw transient503();
      },
    });
    const started = Date.now();
    await assert.rejects(light('sys', 'prompt', { signal: controller.signal }), (err) => err === reason);
    assert.equal(calls, 1, 'models.light aborts during retry backoff without firing attempt #2');
    assert.ok(Date.now() - started < 300);
  }

  // 2. lib/audio-import.js proofreadWindow & translateWindow
  {
    const controller = new AbortController();
    const reason = new Error('abort-audio-proofread');
    let proofCalls = 0;
    const started = Date.now();
    await assert.rejects(
      finishTranscript({
        paragraphs: ['Hello lecture transcript paragraph.'],
        filename: 'lec.mp3',
        settings: {},
        saved: checkpoints(),
        keys: { raw: 'r1', text: 't1' },
        signal: controller.signal,
        complete: async () => {
          proofCalls += 1;
          setTimeout(() => controller.abort(reason), 10);
          throw transient503();
        },
      }),
      /abort-audio-proofread/,
    );
    assert.equal(proofCalls, 1, 'audio-import proofread aborts during retry backoff without retrying');
    assert.ok(Date.now() - started < 300);
  }

  {
    const controller = new AbortController();
    const reason = new Error('abort-audio-translate');
    let translateCalls = 0;
    const started = Date.now();
    await assert.rejects(
      finishTranscript({
        paragraphs: ['Hello lecture transcript paragraph.'],
        filename: 'lec.mp3',
        settings: {},
        saved: checkpoints(),
        keys: { raw: 'r2', text: 't2' },
        signal: controller.signal,
        complete: async (_sys, _prompt, opts) => {
          if (opts.kind === 'proofread') return '{"corrections":[]}';
          translateCalls += 1;
          setTimeout(() => controller.abort(reason), 10);
          throw transient503();
        },
      }),
      /abort-audio-translate/,
    );
    assert.equal(translateCalls, 1, 'audio-import translate aborts during retry backoff without retrying');
    assert.ok(Date.now() - started < 300);
  }

  // 3. lib/audio-review.js decideUncertain
  {
    const controller = new AbortController();
    const reason = new Error('abort-audio-review');
    let reviewCalls = 0;
    const started = Date.now();
    await assert.rejects(
      decideUncertain({
        corrections: {
          skipped: [{ wrong: 'teh', right: 'the', context: 'teh graph', reason: 'typo', skipped: 'low-confidence' }],
        },
        texts: ['【英文原句】\nteh graph\n\n【中文对照】\n图'],
        signal: controller.signal,
        complete: async () => {
          reviewCalls += 1;
          setTimeout(() => controller.abort(reason), 10);
          throw transient503();
        },
      }),
      (err) => err === reason,
    );
    assert.equal(reviewCalls, 1, 'audio-review aborts during retry backoff without retrying');
    assert.ok(Date.now() - started < 300);
  }

  // 4. lib/rubric-grading.js askJson & gradeCase
  {
    const preController = new AbortController();
    const preReason = new Error('abort-rubric-pre');
    preController.abort(preReason);
    let preCalls = 0;
    await assert.rejects(
      askJson(async () => { preCalls += 1; return '{}'; }, 'sys', 'prompt', { signal: preController.signal }),
      (err) => err === preReason,
    );
    assert.equal(preCalls, 0, 'askJson respects pre-aborted signal');

    const controller = new AbortController();
    const reason = new Error('abort-rubric-backoff');
    let calls = 0;
    const started = Date.now();
    await assert.rejects(
      gradeCase(
        async () => {
          calls += 1;
          setTimeout(() => controller.abort(reason), 10);
          throw transient503();
        },
        {
          paper: {
            title: 'Exam',
            paragraphs: ['P1'],
            cues: [],
            questions: [{ cardId: 'c1', prompt: 'Explain X', marks: 2, answer: 'X is Y', criteria: [{ id: 'r1', label: 'Core', marks: 2 }] }],
          },
          answers: { c1: 'My answer' },
        },
        { retryDelays: [10_000], signal: controller.signal },
      ),
      (err) => err === reason,
    );
    assert.equal(calls, 1, 'gradeCase/askJson aborts during retry backoff without retrying');
    assert.ok(Date.now() - started < 300);
  }
});
