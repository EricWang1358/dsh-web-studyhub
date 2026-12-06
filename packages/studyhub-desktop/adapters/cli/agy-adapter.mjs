import { GENERATION_TIMEOUT_MS } from '../../../../lib/generation-limits.js';
import { AGY_INVALID_MODEL_SELECTION } from '../../../../lib/model-retry.js';
import { usageFromTokenUsage } from '../../../../lib/token-usage.js';
import { reportUsage } from '../../../../lib/usage-scope.js';
import {
  AGY_EFFORT_LEVELS,
  buildAgyStreamArgs,
  buildAgyUserMessageLine,
  buildAgyWrappedPrompt,
  isAgyInvalidModelSelection,
  parseAgyModelsOutput,
  parseAgyStreamLine,
  parseAgyStreamOutput,
} from '../../domain/agy-protocol.js';
import { agyWarmSpec } from '../../domain/agy-warm-policy.js';
import { hasVisualPayload } from '../../domain/openai-model-policy.js';
import { clipDetail } from '../../domain/redact.js';
import { parseCliVersion } from '../../domain/shim-parser.js';
import { createAgyWorkDir } from './agy-spare.mjs';
import { cliEffort } from './cli-effort.mjs';

const VERSION_PROBE_TIMEOUT_MS = 5_000;
const MODELS_PROBE_TIMEOUT_MS = 15_000;
const REJECTED_MODEL_PROBE_TIMEOUT_MS = 7_000;
const AUTH_FAILURE_RE = /\b(unauth|unauthorized|not logged in|login required|sign in|authenticate|credentials?|token expired)\b/i;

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

/**
 * Probe `--version` for any CLI executable via the safe `processRunner`.
 */
export async function probeCliVersion(runner, executablePath, { timeoutMs = VERSION_PROBE_TIMEOUT_MS } = {}) {
  const result = await runner.run({
    command: executablePath,
    args: ['--version'],
    timeoutMs,
  });
  if (result.errorCode === 'BROKEN_SHIM') {
    return { ok: false, version: null, reasonCode: 'broken-shim', reason: result.errorMessage || '启动脚本损坏' };
  }
  if (result.timedOut) {
    return { ok: false, version: null, reasonCode: 'probe-timeout', reason: '版本检测超时' };
  }
  if (result.errorCode) {
    return { ok: false, version: null, reasonCode: 'spawn-error', reasonParams: { code: result.errorCode }, reason: `无法启动程序 (${result.errorCode})` };
  }
  if (result.code !== 0) {
    const detail = clipDetail(result.stderr || result.stdout, 120);
    return {
      ok: false,
      version: null,
      reasonCode: 'exit-error',
      reasonParams: { code: String(result.code) },
      reason: detail ? `退出码 ${result.code}：${detail}` : `退出码 ${result.code}`,
    };
  }
  const version = parseCliVersion(result.stdout || result.stderr);
  if (!version) {
    return { ok: false, version: null, reasonCode: 'version-unparsed', reason: '未能解析 CLI 版本号' };
  }
  return { ok: true, version, reasonCode: 'ok', reason: '' };
}

/**
 * Run `agy models` to verify authentication and list available models.
 */
export async function probeAgyModels(runner, executablePath, { timeoutMs = MODELS_PROBE_TIMEOUT_MS, cwd, signal, requireComplete = false } = {}) {
  const result = await runner.run({
    command: executablePath,
    args: ['models'],
    timeoutMs,
    cwd,
    signal,
  });
  const combined = `${result.stderr}\n${result.stdout}`;
  if (result.code !== 0 || [result.aborted, result.timedOut, result.truncated, result.errorCode].some(Boolean)) {
    const unauthenticated = AUTH_FAILURE_RE.test(combined);
    return {
      ok: false,
      unauthenticated,
      models: [],
      reason: clipDetail(result.stderr || result.errorMessage || (result.truncated ? 'agy models 输出被截断' : result.stdout || `agy models 退出码 ${result.code}`), 160),
    };
  }
  return {
    ok: true,
    unauthenticated: false,
    models: parseAgyModelsOutput(result.stdout, { requireComplete }),
    reason: '',
  };
}

function buildFailureError(result, timeoutMs) {
  if (result.timedOut) {
    return Object.assign(new Error(`Antigravity CLI 在 ${Math.round(timeoutMs / 1000)} 秒内没有回复`), { name: 'TimeoutError', modelFailure: true });
  }
  if (result.errorCode) {
    return Object.assign(new Error(`无法启动 Antigravity CLI：${result.errorMessage || result.errorCode}`), { modelFailure: true });
  }
  const code = isAgyInvalidModelSelection(result.stderr) ? AGY_INVALID_MODEL_SELECTION : undefined;
  const detail = clipDetail(result.stderr || result.stdout, 260);
  return Object.assign(
    new Error(`Antigravity CLI 执行失败（退出码 ${result.code ?? '未知'}）：${detail || '无错误详情'}`),
    { modelFailure: true, ...(code ? { code } : {}) },
  );
}

function buildLineDeltaHandler(execution) {
  const emitChunk = execution?.onOutput || execution?.onChunk;
  const emitReasoning = execution?.onReasoning;
  if (!emitChunk && !emitReasoning) return undefined;
  return (line) => {
    const item = parseAgyStreamLine(line);
    if (item?.textDelta && emitChunk) emitChunk(item.textDelta);
    if (item?.reasoningDelta && emitReasoning) emitReasoning(item.reasoningDelta.length);
  };
}

function tryStructuredAgyError(stdout) {
  if (!String(stdout || '').trim()) return null;
  try {
    parseAgyStreamOutput(stdout);
    return null;
  } catch (error) {
    return typeof error?.agyDetail === 'string' ? error : null;
  }
}

function assertAgyRunOk(result, execution, timeoutMs) {
  if (execution?.signal?.aborted || result.aborted) {
    throw execution?.signal?.reason || new Error('模型调用已取消');
  }
  if (result.timedOut || result.errorCode) {
    throw buildFailureError(result, timeoutMs);
  }
  if (result.code !== 0) {
    const structured = tryStructuredAgyError(result.stdout);
    if (structured) throw structured;
    throw buildFailureError(result, timeoutMs);
  }
}

function resolveTimeoutMs(execution, defaultTimeoutMs) {
  const requested = execution?.timeoutMs;
  if (requested === undefined || requested === null) return defaultTimeoutMs;
  return Number.isFinite(requested) && requested >= 0 ? requested : defaultTimeoutMs;
}

function resolveEffort(agyConfig, execution) {
  return cliEffort(AGY_EFFORT_LEVELS, execution?.reasoningEffort ?? execution?.route?.reasoningEffort, String(agyConfig.effort ?? '').trim());
}

/** What one call to agy needs: its flags, the line on stdin, and the limits the runner keeps. */
function planAgyCall(agyConfig, { system, prompt, execution, timeoutMs }) {
  const spec = agyWarmSpec({ ...agyConfig, effort: resolveEffort(agyConfig, execution) }, resolveTimeoutMs(execution, timeoutMs));
  return {
    spec,
    turn: {
      stdinText: buildAgyUserMessageLine(buildAgyWrappedPrompt(system, prompt)),
      timeoutMs: spec.timeoutMs,
      signal: execution?.signal,
      onStdoutLine: buildLineDeltaHandler(execution),
    },
  };
}

async function runFresh(runner, { spec, turn }, settle) {
  const work = await createAgyWorkDir();
  try {
    const args = buildAgyStreamArgs({ timeoutMs: spec.timeoutMs, model: spec.model, effort: spec.effort });
    const result = await runner.run({ command: spec.executablePath, args, cwd: work.dir, ...turn });
    return await settle(result, work.dir);
  } finally {
    await work.remove();
  }
}

/**
 * Ask the spare that was already waiting. null means it never got the question: there is no such process, or it had ended and not
 * one byte came after the question. The call then starts fresh. After any output at all, an error included, agy may already have
 * asked the model, and sending again could be paid twice; neither is a call sent again once it was stopped or ran out of time.
 */
async function runOnSpare(spare, { turn }) {
  const result = await spare.run(turn);
  if (!result) return null;
  const unheard = result.silentTurn && !result.aborted && !result.timedOut && !turn.signal?.aborted;
  if (unheard && !isAgyInvalidModelSelection(result.stderr) && !isAgyInvalidModelSelection(tryStructuredAgyError(result.stdout)?.agyDetail)) return null;
  return result;
}

/** The result of the call from a waiting spare when there is one that fits, else from a process started now. `warm.claim` also starts the next spare. */
async function runAgyCall(call, { runner, warm, settle }) {
  const spare = warm?.claim(call.spec) ?? null;
  if (spare) {
    try {
      const result = await runOnSpare(spare, call);
      if (result) return await settle(result, await spare.workDir?.());
    } finally {
      await spare.close?.();
    }
  }
  return runFresh(runner, call, settle);
}

function parseAgyRun(result, recordUsage) {
  try {
    return parseAgyStreamOutput(result.stdout);
  } catch (error) {
    // A result that failed or came back empty may still say what it was billed (agy-protocol.js puts it on the failure).
    if (error?.usage) recordUsage(error.usage);
    if (isAgyInvalidModelSelection(error?.agyDetail)) throw error;
    if (isAgyInvalidModelSelection(result.stderr)) throw buildFailureError(result);
    if (result.truncated) {
      throw Object.assign(new Error('Antigravity CLI 输出超出上限被截断，未能读取最终结果'), { modelFailure: true });
    }
    throw error;
  }
}

function rejectionMessage(modelCatalog, language) {
  if (modelCatalog === 'missing') return language === 'en'
    ? 'Antigravity rejected the selected model and its current list omits it. Rescan and choose an available model, or use the CLI default.'
    : 'Antigravity 拒绝了所选模型，当前列表也没有它。请重新扫描，选择列表中的模型，或使用 CLI 默认模型。';
  if (modelCatalog === 'listed') return language === 'en'
    ? 'Antigravity rejected the selection although the model is listed. Check the reasoning effort and model settings, then test the connection.'
    : '所选模型仍在 Antigravity 的列表中，但 CLI 拒绝了这次选择。请检查模型和推理级别，再测试连接。';
  return language === 'en'
    ? 'Antigravity rejected the selection and its model list is unavailable. Check your connection or CLI sign-in, then rescan.'
    : 'Antigravity 拒绝了所选模型，暂时无法核对模型列表。请检查网络或 CLI 登录状态，再重新扫描。';
}

async function lookupRejectedModel({ runner, spec, cwd, signal, deadline }) {
  const timeoutMs = Math.floor(Math.min(REJECTED_MODEL_PROBE_TIMEOUT_MS, deadline - performance.now()));
  if (!cwd || timeoutMs <= 0) return 'unavailable';
  const probe = await probeAgyModels(runner, spec.executablePath, { cwd, signal, timeoutMs, requireComplete: true }).catch(() => null);
  signal?.throwIfAborted();
  if (!probe?.ok || !probe.models.length) return 'unavailable';
  return probe.models.some(({ id }) => id === spec.model) ? 'listed' : 'missing';
}

async function diagnoseModelRejection(error, { runner, spec, cwd, signal, deadline, language }) {
  if (error?.code !== AGY_INVALID_MODEL_SELECTION && !isAgyInvalidModelSelection(error?.agyDetail)) return error;
  signal?.throwIfAborted();
  if (!spec.model) return Object.assign(error, { code: AGY_INVALID_MODEL_SELECTION });
  const modelCatalog = await lookupRejectedModel({ runner, spec, cwd, signal, deadline });
  return Object.assign(new Error(rejectionMessage(modelCatalog, language), { cause: error }), {
    code: AGY_INVALID_MODEL_SELECTION, modelFailure: true, modelCatalog,
  });
}

/**
 * Create a StudyHub `complete(system, prompt, execution)` backed by `agy` CLI `stream-json`.
 * Every call gets its own agy process in its own empty temp `cwd`, removed afterwards. With `warm` (see `agy-spare.mjs`) that
 * process may already be waiting, started by an earlier call or by the settings; without it every call starts one.
 */
export function createAgyCompleteAdapter(agyConfig, {
  runner,
  report = reportTokens,
  timeoutMs = GENERATION_TIMEOUT_MS,
  warm = null,
  language = 'zh',
} = {}) {
  const executablePath = String(agyConfig?.executablePath || '').trim();
  if (!executablePath) return undefined;

  return Object.assign(async function agyComplete(system, prompt, execution = {}) {
    if (hasVisualPayload(execution)) {
      const message = language === 'en'
        ? 'Antigravity CLI does not support image input; switch to an OpenAI-compatible vision model or text mode.'
        : 'Antigravity CLI 暂不支持图片输入，请改用支持视觉的 OpenAI 兼容模型或切换纯文字模式。';
      throw Object.assign(new Error(message), { code: 'VISION_UNSUPPORTED', modelFailure: true });
    }
    const call = planAgyCall({ ...agyConfig, executablePath }, { system, prompt, execution, timeoutMs });
    const deadline = call.spec.timeoutMs > 0 ? performance.now() + call.spec.timeoutMs : Infinity;
    let result = null;
    const settle = async (run, cwd) => {
      result = run;
      try {
        assertAgyRunOk(run, execution, call.spec.timeoutMs);
        const parsed = parseAgyRun(run, (usage) => report?.(usage, execution));
        report?.(parsed.usage, execution);
        return parsed.text;
      } catch (error) {
        throw await diagnoseModelRejection(error, { runner, spec: call.spec, cwd, signal: execution?.signal, deadline, language });
      }
    };
    try {
      return await runAgyCall(call, { runner, warm, settle });
    } catch (error) {
      // A stopped call says nothing about the CLI; any other failure may also hit the spare that is waiting.
      if (!execution?.signal?.aborted && !result?.aborted) warm?.fault();
      throw error;
    }
  }, { supportsImages: false });
}
