import { LIGHT_TIMEOUT_MS, modelDeclarations, sendsOutputCap } from '../../../lib/generation-limits.js';
import { isRateLimitError, modelFailureDiagnostic, withModelRetry } from '../../../lib/model-retry.js';
import { stageRequest } from '../../../lib/prompt-order.js';
import { CLI_CONCURRENCY_CAP, activeReasoningEffortOf, normalizeBaseUrl } from '../domain/config-policy.js';
import { hasVisualPayload, skipsConnectionTokenCap } from '../domain/openai-model-policy.js';

const OPENAI_TEST_TIMEOUT_MS = 30_000;
// A healthy agy answers a one-word test in about 40 s when one of the CLI's own plugins is slow to connect (measured 39.9-43.4 s), so 45 s called a working CLI broken.
const AGY_TEST_TIMEOUT_MS = 90_000;
const CODEX_TEST_TIMEOUT_MS = 60_000;

function pickStr(overrideVal, fallback) {
  return overrideVal !== undefined ? String(overrideVal).trim() : fallback;
}

function resolveDraftOpenAi(savedOpenAi, rawOpenAi) {
  if (!rawOpenAi || typeof rawOpenAi !== 'object') return savedOpenAi;
  const baseUrl = rawOpenAi.baseUrl !== undefined ? normalizeBaseUrl(rawOpenAi.baseUrl) : savedOpenAi.baseUrl;
  const sameEndpoint = baseUrl === normalizeBaseUrl(savedOpenAi.baseUrl);
  const apiKey = rawOpenAi.apiKey !== undefined
    ? String(rawOpenAi.apiKey).trim()
    : (sameEndpoint ? savedOpenAi.apiKey : '');
  return {
    providerId: pickStr(rawOpenAi.providerId, savedOpenAi.providerId),
    baseUrl,
    model: pickStr(rawOpenAi.model, savedOpenAi.model),
    apiKey,
  };
}

function resolveDraftCli(savedCli, rawCli) {
  if (!rawCli || typeof rawCli !== 'object') return savedCli;
  return {
    executablePath: pickStr(rawCli.executablePath, savedCli.executablePath),
    model: pickStr(rawCli.model, savedCli.model),
    effort: pickStr(rawCli.effort, savedCli.effort),
  };
}

function resolveDraftConfig(saved, override) {
  if (!override || typeof override !== 'object') return saved;
  const isKnownMode = override.mode === 'agy' || override.mode === 'codex' || override.mode === 'openai';
  const mode = isKnownMode ? override.mode : saved.mode;
  return {
    ...saved,
    mode,
    reasoningEffort: typeof override.reasoningEffort === 'string' ? override.reasoningEffort.trim() : saved.reasoningEffort,
    openai: resolveDraftOpenAi(saved.openai, override.openai),
    agy: resolveDraftCli(saved.agy, override.agy),
    codex: resolveDraftCli(saved.codex, override.codex),
  };
}

function formatMissingRunnerMessage(mode, language) {
  if (language === 'en') {
    if (mode === 'codex') return 'No usable Codex CLI executable was found';
    if (mode === 'agy') return 'No usable Antigravity CLI (agy) executable was found';
    return 'Please enter the base URL, model name, and API key first';
  }
  if (mode === 'codex') return '未找到可用的 Codex CLI 可执行文件';
  if (mode === 'agy') return '未找到可用的 Antigravity CLI (agy) 可执行文件';
  return '请先填写完整的接口地址、模型名和 API Key';
}

function formatTestSuccessMessage(reply, language) {
  const preview = String(reply ?? '').trim().slice(0, 40);
  if (language === 'en') {
    return preview ? `Connected (replied: ${preview})` : 'Connected';
  }
  return preview ? `连接成功（模型回复：${preview}）` : '连接成功';
}

function testTimeoutForMode(mode) {
  if (mode === 'codex') return CODEX_TEST_TIMEOUT_MS;
  if (mode === 'agy') return AGY_TEST_TIMEOUT_MS;
  return OPENAI_TEST_TIMEOUT_MS;
}

async function probeConnection(runner, draft, timeoutMs) {
  const system = 'Reply with the single word OK.', prompt = 'OK?';
  const execution = { task: 'test' };
  const openAi = draft.mode === 'openai';
  if (openAi && skipsConnectionTokenCap(draft.openai.model)) return runner(system, prompt, execution);
  const started = Date.now();
  try {
    return await runner(system, prompt, { ...execution, maxTokens: 16 });
  } catch (error) {
    const remainingMs = timeoutMs - (Date.now() - started);
    if (!openAi || error?.code !== 'MAX_TOKENS' || remainingMs <= 0) throw error;
    return runner(system, prompt, { ...execution, timeoutMs: remainingMs });
  }
}

function effectiveEffortFor(config, execution, light) {
  const explicit = execution?.reasoningEffort ?? execution?.route?.reasoningEffort;
  if (explicit) return explicit;
  if (config?.mode === 'agy' || config?.mode === 'codex') return undefined;
  const saved = activeReasoningEffortOf(config);
  if (!saved) return undefined;
  return light ? 'low' : saved;
}

function labelForExecution(execution) {
  if (execution?.jobId) {
    const stage = execution.stage || execution.task || 'step';
    return `Study ${String(execution.jobId).slice(0, 8)} · ${stage}`;
  }
  return execution?.stage || execution?.task || 'direct';
}

/**
 * A light call as DSH's light lane sends it (lib/runtime/host-model.js): its time limit, and its output cap only by the shared rule. A correction
 * (`live.correct…`, or a caller that names its own level) keeps the cap; any other light call keeps it only when thinking is turned off, which the
 * desktop never can (it knows no model's levels), so a model that thinks first is not cut before its first word.
 */
function asLightCall(execution, mode) {
  const { maxTokens, ...rest } = execution || {};
  const correction = String(rest.task || '').startsWith('live.correct') || Boolean(rest.reasoningEffort);
  // The light time limit is for the API mode. A CLI mode starts a process for each call (agy takes about 40 s before it answers), so its light
  // calls keep the adapter's own limit: cut at 90 s, they would be asked, and billed, again.
  const timeoutMs = rest.timeoutMs ?? (mode === 'openai' ? LIGHT_TIMEOUT_MS : undefined);
  return {
    ...rest,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(sendsOutputCap({ maxTokens, correction, task: rest.task }) ? { maxTokens } : {}),
  };
}

function prepareDesktopExecution(rawSystem, rawPrompt, rawExecution, { config, light }) {
  const execution = light ? asLightCall(rawExecution, config.mode) : rawExecution;
  const { system, prompt } = execution?.jobId && !hasVisualPayload(execution)
    ? stageRequest(rawSystem, rawPrompt)
    : { system: rawSystem, prompt: rawPrompt };
  const effort = effectiveEffortFor(config, execution, light);
  const enriched = effort && !execution?.reasoningEffort ? { ...execution, reasoningEffort: effort } : execution;
  return { system, prompt, enriched, label: labelForExecution(enriched) };
}

function invokeWithOptionalRetry(runOnce, enriched) {
  if (!enriched?.retryTransient && !enriched?.jobId) return runOnce();
  return withModelRetry(runOnce, {
    ...(enriched?.retryDelays ? { delays: enriched.retryDelays } : {}),
    signal: enriched?.signal,
    skip: (error) => Boolean(enriched?.signal?.aborted) || isRateLimitError(error),
  });
}

function createConcurrencyGate(limit) {
  const cap = Math.max(1, Number(limit) || 1);
  let active = 0;
  const waiting = [];

  function release() {
    active -= 1;
    while (waiting.length > 0) {
      const next = waiting.shift();
      if (next.cancelled) continue;
      next.grant();
      return;
    }
  }

  function acquire(signal) {
    signal?.throwIfAborted?.();
    if (active < cap) {
      active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      let onAbort = null;
      const entry = {
        cancelled: false,
        grant() {
          if (signal && onAbort) signal.removeEventListener('abort', onAbort);
          active += 1;
          resolve();
        },
      };
      if (signal) {
        onAbort = () => {
          if (entry.cancelled) return;
          entry.cancelled = true;
          const idx = waiting.indexOf(entry);
          if (idx >= 0) waiting.splice(idx, 1);
          reject(signal.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        };
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      waiting.push(entry);
    });
  }

  return async function runGated(fn, signal) {
    await acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  };
}

function wrapDesktopComplete(baseRunner, options) {
  // What the runner declares about its output holds for the port too (lib/generation-limits.js modelDeclarations).
  const declared = {
    ...modelDeclarations(baseRunner),
    ...(baseRunner?.supportsImages === false ? { supportsImages: false } : {}),
  };
  return Object.assign(async function desktopComplete(rawSystem, rawPrompt, execution = {}) {
    execution?.signal?.throwIfAborted?.();
    const { system, prompt, enriched, label } = prepareDesktopExecution(rawSystem, rawPrompt, execution, options);
    const emitEvent = typeof enriched?.onEvent === 'function' ? enriched.onEvent : null;
    emitEvent?.({ status: 'running', runtime: 'direct', label });
    const runOnce = options.gate
      ? () => options.gate(() => baseRunner(system, prompt, enriched), enriched?.signal)
      : () => baseRunner(system, prompt, enriched);
    try {
      const text = await invokeWithOptionalRetry(runOnce, enriched);
      emitEvent?.({ status: 'complete', runtime: 'direct', label });
      return text;
    } catch (error) {
      emitEvent?.({ status: 'failed', runtime: 'direct', label });
      throw error;
    }
  }, declared);
}

/**
 * Thin completion dispatcher producing StudyHub's `complete(system, prompt, execution)`.
 * Preserves prompt-cache stage reordering, lifecycle events, reasoning effort, and transient retry parity with DSH.
 */
export function createDesktopCompletePort({
  getConfig,
  getAgyExecutablePath,
  getCodexExecutablePath = () => '',
  openaiComplete,
  openaiModels,
  agyComplete,
  codexComplete = null,
  injectedComplete = null,
  maxCliConcurrency = CLI_CONCURRENCY_CAP.maxConcurrency,
}) {
  const cliGate = createConcurrencyGate(maxCliConcurrency);

  function resolveCliRunner(mode, config, options) {
    if (mode === 'agy') {
      const executablePath = config.agy.executablePath || getAgyExecutablePath() || '';
      return executablePath ? agyComplete({ ...config.agy, executablePath }, options) : undefined;
    }
    const executablePath = config.codex?.executablePath || getCodexExecutablePath() || '';
    return executablePath && codexComplete ? codexComplete({ ...config.codex, executablePath }, options) : undefined;
  }

  function buildForConfig(config, options = {}) {
    if (injectedComplete && !options.ignoreInjected) {
      return injectedComplete;
    }
    if (config.mode === 'agy' || config.mode === 'codex') {
      return resolveCliRunner(config.mode, config, options);
    }
    if (!config.openai.baseUrl || !config.openai.model || !config.openai.apiKey) {
      return undefined;
    }
    return openaiComplete({ ...config.openai, reasoningEffort: activeReasoningEffortOf(config) }, options);
  }

  function makeComplete(_route = null, _sessionId = '', options = {}) {
    const config = getConfig();
    // `language`: the adapter's own error sentences are said in it.
    const runner = buildForConfig(config, options.language ? { language: options.language } : {});
    if (!runner) return undefined;
    if (injectedComplete && runner === injectedComplete) return runner;
    const isCli = config.mode === 'agy' || config.mode === 'codex';
    return wrapDesktopComplete(runner, { config, light: options?.light === true, gate: isCli ? cliGate : null });
  }

  async function testConnection(override = null, language = 'zh') {
    const started = Date.now();
    const draft = resolveDraftConfig(getConfig(), override);
    const timeoutMs = testTimeoutForMode(draft.mode);
    // `fresh`: the test must start the CLI now; a process started ahead of time would not show that it can still start and sign in.
    const runner = buildForConfig(draft, { timeoutMs, language, fresh: true });
    if (!runner) {
      return { ok: false, message: formatMissingRunnerMessage(draft.mode, language), latencyMs: Date.now() - started };
    }
    try {
      const reply = await probeConnection(runner, draft, timeoutMs);
      return { ok: true, message: formatTestSuccessMessage(reply, language), latencyMs: Date.now() - started };
    } catch (error) {
      const failureDiagnostic = modelFailureDiagnostic(error);
      return { ok: false, message: error?.message || String(error), latencyMs: Date.now() - started, ...(failureDiagnostic ? { failureDiagnostic } : {}) };
    }
  }

  async function listModels(override, language, cancelSignal) {
    if (!openaiModels) throw new Error(language === 'en' ? 'Model listing is unavailable' : '当前宿主不支持拉取模型列表');
    const { baseUrl, apiKey } = resolveDraftOpenAi(getConfig().openai, override);
    const signal = cancelSignal instanceof AbortSignal ? cancelSignal : undefined;
    return { models: await openaiModels({ baseUrl, apiKey }, { language, signal }) };
  }

  return Object.freeze({
    makeComplete,
    testConnection,
    listModels,
  });
}
