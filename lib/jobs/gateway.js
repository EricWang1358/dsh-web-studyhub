import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { backgroundCapability, assertHostModelRoute, hostOffersModel } from '../host-capabilities.js';
import { routeOnModel } from '../reasoning-effort.js';
import { addUsage, totalTokens } from '../token-usage.js';
import { withUsageSink } from '../usage-scope.js';
import { compactRuntimeHistory, foldRecordUsage } from './durability.js';
import { LIMITS } from './limits.js';
import {
  MODEL_LANES, SILENT_CUT, callOutcomeOf, failure, jobCacheSessionId, labelValid, levelFor, lightRequest, modelLabel, policyOf, runSubagentStep, runWebStep, stepEntry,
} from './gateway-policy.js';
import { iso } from './lifecycle/shared.js';

// A step its owner cut for silence or its own per-call timeout failed; it was not cancelled by the learner.
const stepCut = entry => entry.signal.aborted && (entry.signal.reason?.code === SILENT_CUT || Boolean(entry.stepTimeout?.aborted));
const sumTokens = (a, b) => { const { calls, ...tokens } = addUsage(a, b); return tokens; };
const routeWord = text => typeof text === 'string' && text.trim().length > 0 && text.length <= 200;
/** Calls/Steps are appended to the existing canonical record. No model retry,
 * Job registry, provider queue, or parallel usage ledger lives in this adapter. */
export function createModelGateway({ context, record, host, ledger, durability, budgetGuard }) {
  if (record.jobId !== context.jobId || record.runtime.activeAttemptId !== context.attemptId) throw failure('attempt-mismatch');
  if (budgetGuard !== undefined && typeof budgetGuard !== 'function') throw failure('invalid-budget-guard');
  const scope = new AsyncLocalStorage(), pending = new Set();
  const refreshUsage = () => foldRecordUsage(record);
  const compactHistory = () => compactRuntimeHistory(record, durability?.metadata || null);
  const observeInner = async (meta, operation) => {
    const entry = scope.getStore();
    if (!entry || entry.closed || entry.step.status !== 'running') throw failure('step-required');
    if (!meta.cleanup) { context.assertCurrent(); entry.signal.throwIfAborted(); }
    if (!['external-request', 'host-attempt', 'local-process', 'local-wait'].includes(meta.boundary)) throw failure('invalid-observation-boundary');
    if (context.disallowModel && (meta.modelRequest || meta.boundary === 'host-attempt')) throw failure('host-executor-model-forbidden');
    if (meta.sideEffect !== undefined && typeof meta.sideEffect !== 'boolean') throw failure('invalid-observation-boundary');
    const call = { callId: randomUUID(), jobId: context.jobId, attemptId: context.attemptId,
      stepKey: entry.step.stepKey, stepRunId: entry.step.stepRunId, kind: meta.kind || entry.policy.purpose,
      ...entry.policy, ...entry.labels, runner: meta.runner || 'direct', status: 'running', startedAt: iso(), tokens: null, tokenUsage: null,
      appliedEffort: null, modelRequest: meta.modelRequest ?? meta.boundary === 'host-attempt',
      observation: { boundary: meta.boundary, requestCount: meta.boundary === 'external-request' ? 1 : meta.boundary === 'local-wait' ? 0 : null } };
    // A local wait (a back-off the provider's rate limit asked for) is a Call of kind 'wait' that says why; it never has a side effect.
    if (meta.boundary === 'local-wait') {
      if (meta.kind !== 'wait' || meta.sideEffect === true) throw failure('invalid-observation-boundary');
      if (typeof meta.reason === 'string') call.reason = meta.reason.slice(0, LIMITS.callLabelLength);
    }
    for (const key of ['tier', 'model', 'selectedEffort', 'fallbackReason', 'visionRoute']) if (typeof meta[key] === 'string') call[key] = meta[key].slice(0, LIMITS.callLabelLength);
    if (call.visionRoute === undefined && typeof entry.visionRoute === 'string') call.visionRoute = entry.visionRoute.slice(0, LIMITS.callLabelLength);
    const run = (async () => {
      await durability?.intent(call, { sideEffect: meta.boundary !== 'local-wait' && meta.sideEffect !== false });
      try { if (!meta.cleanup) { context.assertCurrent(); entry.signal.throwIfAborted(); } }
      catch (error) { await durability?.undispatched(call); throw error; }
      call.startedAt = iso(); record.calls.push(call);
      // An observed end is a known outcome; only a declared side-effecting operation that
      // failed (or reports an unknown remote result) keeps its intent pending for reconciliation.
      let outcomeKnown = meta.sideEffect !== true;
      try {
        const result = await operation(entry.signal, call);
        outcomeKnown = meta.sideEffect !== true || !result?.remoteResultUnknown;
        call.status = result?.status >= 400 ? 'failed' : 'ok';
        if (result?.tokenUsage) { call.tokenUsage = structuredClone(result.tokenUsage); call.tokens = totalTokens(call.tokenUsage); }
        if (Number.isSafeInteger(result?.usageCalls) && result.usageCalls > 0) call.usageCalls = result.usageCalls;
        if (result?.timing) call.timing = structuredClone(result.timing);
        for (const key of ['childId', 'parentId', 'appliedEffort']) if (typeof result?.[key] === 'string') call[key] = result[key];
        if (result?.ledgerEvent) {
          call.ledgerEvent = { ...structuredClone(result.ledgerEvent), callId: call.callId };
          call.accounting = 'pending';
        }
        if (!meta.cleanup) { context.assertCurrent(); entry.signal.throwIfAborted(); }
        return result?.value;
      } catch (error) {
        const outcome = callOutcomeOf(error, entry, meta.boundary);
        call.status = outcome.cancelled && !meta.cleanup ? 'cancelled' : 'failed';
        // Keep only stable, locally meaningful diagnostics; provider bodies may contain input.
        call.reason = outcome.reason;
        if (call.status === 'failed' && outcome.error) call.error = outcome.error.slice(0, LIMITS.callLabelLength);
        if (call.status === 'failed' && outcome.timeoutSeconds) call.timeoutSeconds = outcome.timeoutSeconds;
        if (outcome.reason === 'call-timeout') {
          throw Object.assign(new Error(outcome.error), {
            name: 'TimeoutError', code: 'call-timeout', timeoutSeconds: outcome.timeoutSeconds,
            ...(call.modelRequest ? { modelFailure: true } : {}), cause: error,
          });
        }
        throw error;
      } finally {
        call.endedAt = iso(); refreshUsage();
        let persistedAtEnd = false, accountingChanged = false;
        if (durability) persistedAtEnd = outcomeKnown ? await durability.completed(call) === true : (await durability.persist(), true);
        if (call.ledgerEvent) {
          try { await meta.recordUsage?.(call.ledgerEvent); call.accounting = meta.recordUsage ? 'recorded' : 'pending'; }
          catch { call.accounting = 'unrecorded'; }
          accountingChanged = true;
        }
        if (call.observation.boundary === 'host-attempt' && call.tokenUsage && ledger) {
          try { await ledger(call); call.accounting = 'recorded'; } catch { call.accounting = 'unrecorded'; }
          accountingChanged = true;
        }
        compactHistory(); refreshUsage();
        if (durability && (!persistedAtEnd || accountingChanged)) await durability.persist();
      }
    })();
    pending.add(run); entry.pending.add(run);
    void run.then(() => {}, error => { entry.errors.push(error); }).finally(() => { pending.delete(run); entry.pending.delete(run); });
    return run;
  };
  const observe = (meta, operation) => { const result = observeInner(meta, operation); void result.catch(() => {}); return result; };
  const step = (stepKey, policy, options = {}) => {
    const labels = options.labels || {};
    const known = ['labels', 'output', 'model', 'signal', 'counted', 'route', 'lightRoute', 'hedge', 'visionRoute'];
    if (Object.keys(options).some(key => !known.includes(key)) || !Object.entries(labels).every(labelValid)) throw failure('invalid-step-labels');
    if (options.hedge !== undefined && typeof options.hedge !== 'boolean') throw failure('invalid-step-labels');
    if (options.model !== undefined && !MODEL_LANES.includes(options.model)) throw failure('invalid-model-lane');
    // `route` ({ provider, model }): the model the job chose for itself (lib/job-model.js), in place of the host's; the default lane only.
    if (options.route !== undefined && (!routeWord(options.route?.provider) || !routeWord(options.route?.model) || options.model === 'light')) throw failure('invalid-model-route');
    if (options.lightRoute !== undefined && (!routeWord(options.lightRoute?.provider) || !routeWord(options.lightRoute?.model))) throw failure('invalid-model-route');
    if (options.visionRoute !== undefined && !routeWord(options.visionRoute)) throw failure('invalid-model-route');
    if (options.output && ['open', 'append', 'reasoning', 'close'].some(key => typeof options.output[key] !== 'function')) throw failure('invalid-output-adapter');
    context.assertCurrent();
    if (typeof stepKey !== 'string' || !stepKey || stepKey.length > LIMITS.stepKeyLength) throw failure('invalid-step-key');
    policy = policyOf(policy);
    const light = options.model === 'light';
    if (light && policy.executionMode && policy.executionMode !== 'direct') throw failure('invalid-model-lane');
    const state = { jobId: context.jobId, attemptId: context.attemptId, stepKey, stepRunId: randomUUID(), status: 'queued' };
    record.runtime.steps.push(state);
    const entry = stepEntry({ state, policy, labels, context, host, light, record, options });
    if (options.visionRoute !== undefined) entry.visionRoute = options.visionRoute;
    const executeStep = async operation => {
      context.assertCurrent(); entry.signal.throwIfAborted();
      if (state.status !== 'queued') throw failure('step-already-started');
      state.status = 'running';
      try {
        const value = await scope.run(entry, operation);
        while (entry.pending.size) await Promise.allSettled([...entry.pending]);
        context.assertCurrent(); entry.signal.throwIfAborted(); state.status = 'complete'; return value;
      } catch (error) { state.status = entry.signal.aborted && !stepCut(entry) ? 'cancelled' : 'failed'; throw error; }
      finally { while (entry.pending.size) await Promise.allSettled([...entry.pending]); entry.closed = true; compactHistory(); }
    };
    const run = operation => {
      const running = executeStep(operation); pending.add(running);
      void running.then(() => {}, () => {}).finally(() => pending.delete(running));
      return running;
    };
    const complete = (system, prompt, callOptions = {}) => run(async () => {
      if (context.disallowModel) throw failure('host-executor-model-forbidden');
      if (!policy.executionMode) throw failure('model-policy-required');
      if (context.requiresExternalObservation) throw failure('capability-unverified');
      const images = Array.isArray(callOptions?.images) && callOptions.images.length ? callOptions.images : undefined;
      const contentParts = Array.isArray(callOptions?.contentParts) && callOptions.contentParts.length ? callOptions.contentParts : undefined;
      const imageDetail = callOptions?.imageDetail;
      const hasVisual = Boolean(images || contentParts);
      const visionLane = options.model === 'vision';
      if (policy.executionMode === 'agent-required' && (hasVisual || visionLane)) throw failure('execution-mode-unsupported');
      if (budgetGuard) {
        const verdict = await budgetGuard({ stepKey, policy, labels, options, callOptions, hasVisual });
        if (verdict === false || verdict?.allowed === false || verdict?.ok === false) throw failure('VISION_BUDGET_EXCEEDED');
      }
      const webCall = !light && !visionLane && !hasVisual && host?.webGemini?.prepare ? await host.webGemini.prepare({ record, policy, options }) : null;
      if (webCall) return runWebStep({ observe, options, record, webCall, iso, system, prompt });
      if (!host?.route) throw failure('model-unavailable');
      const hostRoute = typeof host.route === 'function' ? host.route() : host.route;
      const lightRoute = options.lightRoute && hostOffersModel(host.ctx || {}, options.lightRoute) !== false ? options.lightRoute : null;
      const baseRoute = options.route ? await routeOnModel(host.ctx, hostRoute, options.route, entry.signal) : hostRoute;
      // A chosen model the host no longer offers fails here, in the words of a missing provider, before anything is sent; an unavailable `lightRoute` falls back to `baseRoute`.
      if (options.route && !lightRoute) assertHostModelRoute(host.ctx || {}, baseRoute);
      const route = lightRoute ? { provider: lightRoute.provider, model: lightRoute.model } : baseRoute;
      const capability = backgroundCapability(host.ctx, host.sessionId, route);
      // S1 verifies live native parents only; do not silently manufacture a panel coordinator.
      const native = capability.native && !!capability.parent;
      if (policy.executionMode === 'agent-required' && !native) throw failure('agent-unavailable');
      const child = !visionLane && !hasVisual && policy.executionMode !== 'direct' && native;
      if (!record.capabilities.executionModes.includes(child ? 'subagent' : 'direct')) throw failure('execution-mode-unsupported');
      if (!child && !(light ? host.light : host.complete)) throw failure('model-unavailable');
      const { selected, choice } = await levelFor(host.ctx, route, policy.requestedEffort, entry.signal);
      const model = modelLabel(selected);
      const meta = { boundary: 'host-attempt', sideEffect: false, runner: child ? 'subagent' : 'direct', selectedEffort: choice.id ?? 'default',
        ...(model ? { model } : {}),
        ...(policy.executionMode === 'agent-preferred' && !child ? { fallbackReason: 'agent-unavailable' } : choice.reason ? { fallbackReason: choice.reason } : {}) };
      return observe(meta, async (signal, call) => {
        const { output } = options;
        const counted = result => { const counts = result?.value !== undefined && options.counted?.(result.value); if (counts) call.counts = counts; return result; };
        const sink = { text: text => { call.firstOutputAt ??= iso(); output?.append(call.callId, text); },
          reasoning: count => { if (count > 0) call.firstOutputAt ??= iso(); output?.reasoning(call.callId, count); } };
        // A host model that writes nothing until its answer is whole (`streamsOutput: false`, the desktop's Codex) is opened as such, with the
        // call's own time limit, so a watch for silence (inventory/model-failure.js) does not take its quiet for a hung request.
        const quiet = !child && (light ? host.light : host.complete)?.streamsOutput === false;
        output?.open(call.callId, ...(quiet ? [{ streams: false, limitMs: entry.budgetMs }] : []));
        try {
        if (!child) {
          const cacheSessionId = jobCacheSessionId(context.jobId), budget = policy.budget; let usage = null, usageCalls = 0;
          const timeoutOption = entry.budgetMs > 0 || !light ? { timeoutMs: entry.budgetMs } : {};
          const request = { task: 'gateway', feature: policy.feature, ...timeoutOption, signal, route: selected, maxTokens: budget?.maxOutputTokens,
            onOutput: sink.text, onReasoning: sink.reasoning, ...(images && { images }), ...(contentParts && { contentParts }),
            ...(imageDetail !== undefined && { imageDetail }), ...(cacheSessionId && { cacheSessionId }), ...(!light && { retryTransient: true }) };
          const onUsage = (reported, info) => { usage = sumTokens(usage || {}, reported); const n = Number(info?.calls); usageCalls += Number.isSafeInteger(n) && n > 0 ? n : 1; };
          try {
            const value = await withUsageSink({ key: `gateway:${state.stepRunId}`, sink: onUsage },
              () => (light ? host.light(system, prompt, lightRequest(request, policy, options)) : host.complete(system, prompt, request)), { feature: policy.feature });
            return counted({ value, tokenUsage: usage, ...(usageCalls > 0 ? { usageCalls } : {}) });
          } finally { if (usage) { call.tokenUsage = usage; call.tokens = totalTokens(usage); if (usageCalls > 0) call.usageCalls = usageCalls; } }
        }
        return await runSubagentStep({ capability, context, host, labels, policy, selected, choice, system, prompt, signal, call, sink, counted });
        } finally { output?.close(call.callId); }
      });
    });
    const reuse = reason => run(async () => {
      if (typeof reason !== 'string' || !reason || reason.length > LIMITS.reuseReasonLength) throw failure('invalid-reuse-reason');
      record.calls.push({ callId: randomUUID(), jobId: context.jobId, attemptId: context.attemptId,
        stepKey, stepRunId: state.stepRunId, kind: policy.purpose, ...policy, ...entry.labels,
        runner: 'saved', status: 'skipped', reason, reused: true, startedAt: null, endedAt: null,
        appliedEffort: null, tokens: null, tokenUsage: null, modelRequest: false, observation: { boundary: 'legacy', requestCount: null } });
      compactHistory();
      await durability?.persist();
    });
    return Object.freeze({ run, complete, reuse, observe: (meta, operation) => scope.run(entry, () => observe(meta, operation)) });
  };
  return Object.freeze({ step, observe, async drain() { while (pending.size) await Promise.allSettled([...pending]); } });
}
