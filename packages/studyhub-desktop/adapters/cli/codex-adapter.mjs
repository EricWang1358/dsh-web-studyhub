import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GENERATION_TIMEOUT_MS } from '../../../../lib/generation-limits.js';
import { usageFromTokenUsage } from '../../../../lib/token-usage.js';
import { reportUsage } from '../../../../lib/usage-scope.js';
import {
  CODEX_EFFORT_LEVELS,
  buildCodexExecArgs,
  buildCodexWrappedPrompt,
  extractCodexJsonlError,
  parseCodexJsonlOutput,
  parseCodexLoginMethod,
  parseCodexModelsOutput,
  parseCodexStreamLine,
} from '../../domain/codex-protocol.js';
import { hasVisualPayload } from '../../domain/openai-model-policy.js';
import { clipDetail } from '../../domain/redact.js';
import { probeCliVersion } from './agy-adapter.mjs';
import { cliEffort } from './cli-effort.mjs';

const AUTH_PROBE_TIMEOUT_MS = 10_000;
const MODELS_PROBE_TIMEOUT_MS = 15_000;

function reportTokens(usage, execution) {
  if (!usage) return;
  try {
    const buckets = usageFromTokenUsage(usage);
    if (buckets) {
      reportUsage(buckets, { calls: 1, task: execution?.task || 'assist' });
    }
  } catch {
    // Token reporting must never break a completion.
  }
}

function authProbeFallback(result) {
  if (result.aborted) return 'codex login status aborted';
  if (result.timedOut) return 'codex login status timed out';
  return result.errorMessage || `codex login status exited with code ${result.code}`;
}

/**
 * Run `codex login status` checking BOTH `stderr` and `stdout` (`codex` v0.170.0 writes login status to stderr).
 * Exit 0 -> authenticated; non-zero / error -> unauthenticated.
 */
export async function probeCodexAuth(runner, executablePath, { timeoutMs = AUTH_PROBE_TIMEOUT_MS, signal } = {}) {
  const result = await runner.run({
    command: executablePath,
    args: ['login', 'status'],
    timeoutMs,
    signal,
  });
  const combined = `${result.stderr || ''}\n${result.stdout || ''}`.trim();
  if (result.code === 0 && !result.aborted && !result.timedOut && !result.errorCode) {
    return {
      ok: true,
      authenticated: true,
      authMethod: parseCodexLoginMethod(combined),
      detail: clipDetail(combined, 160),
    };
  }
  return {
    ok: false,
    authenticated: false,
    detail: clipDetail(combined || authProbeFallback(result), 160),
  };
}

function isStdoutTruncated(result) {
  return typeof result?.stdoutTruncated === 'boolean'
    ? result.stdoutTruncated
    : Boolean(result?.truncated);
}

function modelsProbeFallback(result, stdoutTruncated) {
  if (result.stderr) return result.stderr;
  if (result.errorMessage) return result.errorMessage;
  if (stdoutTruncated) return 'codex debug models output truncated';
  return `codex debug models exited with code ${result.code}`;
}

/**
 * The models this codex offers, from `codex debug models` (codex-cli 0.170.0; no model is called). It refreshes the catalog for the signed-in
 * account first; when that fails (offline), the catalog shipped with the CLI (`--bundled`) is the next best list. A codex with no such command,
 * or an answer with nothing to list, gives `ok: false` and no models.
 */
export async function probeCodexModels(runner, executablePath, { timeoutMs = MODELS_PROBE_TIMEOUT_MS } = {}) {
  let reason = '';
  for (const args of [['debug', 'models'], ['debug', 'models', '--bundled']]) {
    const result = await runner.run({ command: executablePath, args, timeoutMs });
    const stdoutTruncated = isStdoutTruncated(result);
    const ok = result.code === 0 && !result.timedOut && !result.errorCode && !stdoutTruncated;
    const models = ok ? parseCodexModelsOutput(result.stdout) : [];
    if (models.length) return { ok: true, models, reason: '' };
    reason ||= clipDetail(modelsProbeFallback(result, stdoutTruncated), 160);
  }
  return { ok: false, models: [], reason };
}

/**
 * Probe `--version` and `codex login status` concurrently for a Codex CLI candidate executable.
 */
export async function probeCodex(runner, executablePath, {
  versionTimeoutMs,
  authTimeoutMs = AUTH_PROBE_TIMEOUT_MS,
} = {}) {
  const authController = new AbortController();
  const verPromise = probeCliVersion(runner, executablePath, versionTimeoutMs ? { timeoutMs: versionTimeoutMs } : {});
  const authPromise = probeCodexAuth(runner, executablePath, { timeoutMs: authTimeoutMs, signal: authController.signal });
  void authPromise.catch(() => {});
  let ver;
  try {
    ver = await verPromise;
  } catch (error) {
    authController.abort();
    throw error;
  }
  if (!ver.ok) {
    authController.abort();
    return {
      ok: false,
      status: 'broken-shim',
      version: null,
      reasonCode: ver.reasonCode || 'broken-shim',
      reasonParams: ver.reasonParams || {},
      detail: ver.reason || '',
    };
  }
  const auth = await authPromise;
  if (!auth.authenticated) {
    return {
      ok: false,
      status: 'unauthenticated',
      version: ver.version,
      reasonCode: 'unauthenticated',
      reasonParams: { cli: 'Codex CLI' },
      detail: auth.detail,
    };
  }
  return {
    ok: true,
    status: 'ready',
    version: ver.version,
    reasonCode: 'ready',
    reasonParams: ver.version ? { version: ver.version } : {},
    detail: auth.detail,
  };
}

function formatFailureMessage(zh, en, language) {
  return Object.assign(new Error(language === 'en' ? en : zh), { modelFailure: true });
}

function buildTruncationError(language) {
  return formatFailureMessage(
    'Codex CLI 输出超出上限被截断，未能读取最终结果',
    'Codex CLI output exceeded buffer cap and was truncated',
    language,
  );
}

function buildFailureError(result, timeoutMs, language) {
  if (result.timedOut) {
    const secs = Math.round(timeoutMs / 1000);
    return Object.assign(
      formatFailureMessage(`Codex CLI 在 ${secs} 秒内没有回复`, `Codex CLI did not reply within ${secs}s`, language),
      { name: 'TimeoutError' },
    );
  }
  if (result.errorCode) {
    const detail = result.errorMessage || result.errorCode;
    return formatFailureMessage(`无法启动 Codex CLI：${detail}`, `Failed to start Codex CLI: ${detail}`, language);
  }
  const jsonlErr = extractCodexJsonlError(result.stdout);
  const detail = clipDetail(jsonlErr || result.stderr || result.stdout, 260);
  const codeEn = result.code ?? 'unknown';
  const codeZh = result.code ?? '未知';
  return formatFailureMessage(
    `Codex CLI 执行失败（退出码 ${codeZh}）：${detail || '无错误详情'}`,
    `Codex CLI failed (exit code ${codeEn}): ${detail || 'no details'}`,
    language,
  );
}

function buildLineTextHandler(execution) {
  const emitChunk = execution?.onOutput || execution?.onChunk;
  const emitReasoning = execution?.onReasoning;
  if (!emitChunk && !emitReasoning) return undefined;
  return (line) => {
    const item = parseCodexStreamLine(line);
    if (item?.text && emitChunk) emitChunk(item.text);
    if (item?.reasoningText && emitReasoning) emitReasoning(item.reasoningText.length);
  };
}

function assertCodexRunOk(result, execution, { timeoutMs, language }) {
  if (execution?.signal?.aborted || result.aborted) {
    const fallback = language === 'en' ? 'Model request cancelled' : '模型调用已取消';
    throw execution?.signal?.reason || new Error(fallback);
  }
  if (result.timedOut || result.errorCode || result.code !== 0) {
    throw buildFailureError(result, timeoutMs, language);
  }
}

function resolveTimeoutMs(execution, defaultTimeoutMs) {
  const requested = execution?.timeoutMs;
  if (requested === undefined || requested === null) return defaultTimeoutMs;
  return Number.isFinite(requested) && requested >= 0 ? requested : defaultTimeoutMs;
}

function resolveEffort(codexConfig, execution) {
  return cliEffort(CODEX_EFFORT_LEVELS, execution?.reasoningEffort ?? execution?.route?.reasoningEffort, String(codexConfig.effort ?? '').trim());
}

function finalizeCodexOutput(result, execution, { report, language }) {
  const stdoutTruncated = isStdoutTruncated(result);
  let parsed;
  try {
    parsed = parseCodexJsonlOutput(result.stdout, { language });
  } catch (error) {
    // A turn that completed without an answer was still billed.
    if (error?.usage) report?.(error.usage, execution);
    if (stdoutTruncated) throw buildTruncationError(language);
    throw error;
  }
  if (parsed.usage) report?.(parsed.usage, execution);
  if (stdoutTruncated) throw buildTruncationError(language);
  return parsed.text;
}

/**
 * Create a StudyHub `complete(system, prompt, execution)` backed by `codex exec --json`.
 * Always executes inside a fresh empty temp `cwd` cleaned up in `finally`.
 */
export function createCodexCompleteAdapter(codexConfig, {
  runner,
  report = reportTokens,
  timeoutMs = GENERATION_TIMEOUT_MS,
  language = 'zh',
} = {}) {
  const executablePath = String(codexConfig?.executablePath || '').trim();
  if (!executablePath) return undefined;

  // `streamsOutput: false`: `codex exec --json` writes an answer only when it is whole (`item.completed`; fixtures/codex-real-output.jsonl), so a
  // call says nothing while it works and its silence means nothing. A watch for silence (lib/contexts/generation/inventory/model-failure.js) must not
  // take it for a hung request; one limit for the whole call holds instead.
  return Object.assign(async function codexComplete(system, prompt, execution = {}) {
    if (hasVisualPayload(execution)) {
      const message = language === 'en'
        ? 'Codex CLI does not support image input; switch to an OpenAI-compatible vision model or text mode.'
        : 'Codex CLI 暂不支持图片输入，请改用支持视觉的 OpenAI 兼容模型或切换纯文字模式。';
      throw Object.assign(new Error(message), { code: 'VISION_UNSUPPORTED', modelFailure: true });
    }
    const effectiveTimeoutMs = resolveTimeoutMs(execution, timeoutMs);
    const tempDir = await mkdtemp(join(tmpdir(), 'studyhub-codex-'));
    try {
      const effort = resolveEffort(codexConfig, execution);
      const args = buildCodexExecArgs({ model: codexConfig.model, effort });
      const stdinText = buildCodexWrappedPrompt(system, prompt);
      const result = await runner.run({
        command: executablePath,
        args,
        cwd: tempDir,
        stdinText,
        timeoutMs: effectiveTimeoutMs,
        signal: execution?.signal,
        onStdoutLine: buildLineTextHandler(execution),
      });
      assertCodexRunOk(result, execution, { timeoutMs: effectiveTimeoutMs, language });
      return finalizeCodexOutput(result, execution, { report, language });
    } finally {
      await rm(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    }
  }, { streamsOutput: false, supportsImages: false });
}
