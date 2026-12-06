import { acceptedEfforts, replacementEffort } from '../../../../lib/effort-rejection.js';
import { GENERATION_TIMEOUT_MS } from '../../../../lib/generation-limits.js';
import { abortReason } from '../../../../lib/http.js';
import { usageFromTokenUsage } from '../../../../lib/token-usage.js';
import { reportUsage } from '../../../../lib/usage-scope.js';
import { normalizeBaseUrl } from '../../domain/config-policy.js';
import { clipDetail, redactSecret } from '../../domain/redact.js';
import { buildOpenAiChatPayload, classifyVisionHttpError, hasVisualPayload, optionalChatFields, parseRetryAfterMs, rejectedOptionalFields, withEffort } from '../../domain/openai-model-policy.js';
import { createChatRequest } from './openai-request.mjs';
import { extractJsonCompletion, longStreamFetch, namesAProblem, normalizeReasoningEffort, readOpenAiSseStream, replyErrorStatus, resolveChatCompletionsUrl } from './openai-stream.mjs';

export { listOpenAiModels } from './openai-models.mjs';

/** One sentence in the interface's language. */
const say = (language, zh, en) => (language === 'en' ? en : zh);

/* The English words are chosen so that the failure tables, which read the text (lib/generation-failure.js), take them for what the Chinese ones are. */
function statusHint(status, language) {
  if (status === 401 || status === 403) return say(language, '密钥不对或没有权限', 'wrong API key or no permission');
  if (status === 404) return say(language, '接口地址或模型名不对', 'wrong base URL or model name');
  if (status === 429) return say(language, '请求太频繁或额度用完', 'too many requests or the quota is used up');
  return status >= 500
    ? say(language, '服务暂时出错', 'the service has a temporary error')
    : say(language, '请求被拒绝', 'the request was refused');
}

function statusErrorCode(status) {
  if (status === 401 || status === 403) return 'AUTHENTICATION';
  if (status === 429) return 'RATE_LIMIT';
  if (status >= 500) return 'SERVER_ERROR';
  return undefined;
}

/**
 * Resolve `/chat/completions` URL from a base URL (preserving query parameters such as `?api-version=...`).
 */
export function chatCompletionsUrl(baseUrl) {
  return resolveChatCompletionsUrl(baseUrl);
}

const isSafeNonNeg = (value) => Number.isSafeInteger(value) && value >= 0;

/**
 * Map OpenAI-compatible usage payload into StudyHub's `token-usage.js` input shape.
 */
export function mapOpenAiUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const prompt = Number(usage.prompt_tokens), output = Number(usage.completion_tokens);
  if (!isSafeNonNeg(prompt) || !isSafeNonNeg(output)) return null;
  const cached = Number(usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0);
  const cacheRead = isSafeNonNeg(cached) && cached <= prompt ? cached : 0;
  return { inputTokens: prompt - cacheRead, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: 0 };
}

function defaultReport(usage, execution) {
  if (!usage) return;
  try {
    const buckets = usageFromTokenUsage(usage);
    if (buckets) reportUsage(buckets, { calls: 1, task: execution?.task || 'assist' });
  } catch {
    // Token reporting must never break model completion.
  }
}

function resolveEffort(config, execution) {
  const raw = execution?.reasoningEffort ?? execution?.route?.reasoningEffort ?? config?.reasoningEffort;
  return normalizeReasoningEffort(raw);
}

const encodeBase64 = (bytes) => Buffer.from(bytes).toString('base64');

/**
 * Build OpenAI `/chat/completions` JSON request body (supports plain-text parity and multimodal `images`/`contentParts`).
 */
export function buildChatBody(options) {
  return buildOpenAiChatPayload({ ...options, encodeBytes: encodeBase64 }).body;
}

function normalizeTransportError(error, { callerSignal, deadline, timeoutMs, apiKey, language }) {
  if (callerSignal?.aborted) return abortReason(callerSignal);
  if (deadline?.aborted || error?.name === 'TimeoutError') {
    const seconds = Math.round(timeoutMs / 1000);
    return Object.assign(new Error(say(language, `模型服务 ${seconds} 秒内没有回复`, `The model service did not respond within ${seconds} seconds`)), {
      name: 'TimeoutError',
      modelFailure: true,
    });
  }
  const rawDetail = error?.cause?.code || error?.message || error;
  const safeMsg = clipDetail(redactSecret(rawDetail, apiKey));
  return Object.assign(new Error(say(language, `连不上模型服务：${safeMsg}。请检查接口地址和网络`,
    `Cannot reach the model service: ${safeMsg}. Check the base URL and your network`)), {
    code: 'TRANSPORT',
    modelFailure: true,
  });
}

const retryAfterFor = (status, headers) =>
  (status === 429 || status === 503) ? parseRetryAfterMs(headers?.get?.('retry-after')) : undefined;

function httpErrorMeta(status, rawText, { headers, hasVisual, sentDetail }) {
  const code = (hasVisual ? classifyVisionHttpError(status, rawText, { sentDetail }) : undefined) ?? statusErrorCode(status);
  const rejected = status === 400 ? rejectedOptionalFields(rawText) : [];
  // A 400 that lists the reasoning levels the provider takes (lib/effort-rejection.js): read from the whole reply, not the clipped detail.
  const accepted = status === 400 ? acceptedEfforts(rawText) : null;
  const retryAfterMs = retryAfterFor(status, headers);
  return {
    modelFailure: true, status, ...(code ? { code } : {}), ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(rejected.length ? { rejectedOptionalFields: rejected } : {}), ...(accepted ? { acceptedEfforts: accepted } : {}),
  };
}

function buildHttpStatusError(status, rawText, { apiKey, language, headers, hasVisual, sentDetail }) {
  const detail = clipDetail(redactSecret(rawText, apiKey));
  const hint = statusHint(status, language), reason = detail || say(language, '没有返回原因', 'no reason given');
  const message = say(language, `模型服务回复 HTTP ${status}（${hint}）：${reason}`, `The model service replied HTTP ${status} (${hint}): ${reason}`);
  return Object.assign(new Error(message), httpErrorMeta(status, rawText, { headers, hasVisual, sentDetail }));
}

function isSseResponse(response) {
  const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase();
  return contentType.includes('text/event-stream');
}

/** Why a reply with no text failed, in the interface's language, or null when it has text. */
function emptyTextFailure(text, finishReason, language) {
  if (typeof text === 'string' && text.trim()) return null;
  if (finishReason === 'length') {
    return Object.assign(
      new Error(say(language, '模型在回答前达到了输出上限，没有返回内容', 'Model returned no text: it reached its output limit before answering')),
      { code: 'MAX_TOKENS', modelFailure: true },
    );
  }
  return Object.assign(new Error(say(language, '模型没有返回文字', 'Model returned no text')), { code: 'EMPTY_RESPONSE', modelFailure: true });
}

/** How a 200 reply that carries the provider's own `error` fails, streamed or in one piece: with that reason. Null when it names none. */
function replyErrorFailure(raw, { apiKey, language }) {
  if (!namesAProblem(raw)) return null;
  const words = typeof raw === 'string' ? raw : [raw.message, typeof raw.code === 'string' ? raw.code : ''].filter(Boolean).join(' ');
  const detail = clipDetail(redactSecret(words || JSON.stringify(raw), apiKey)) || say(language, '没有返回原因', 'no reason given');
  const status = replyErrorStatus(raw), code = status ? statusErrorCode(status) : undefined;
  return Object.assign(
    new Error(say(language, `模型服务回复里带着错误：${detail}`, `The model service answered with an error: ${detail}`)),
    { modelFailure: true, ...(status ? { status } : {}), ...(code ? { code } : {}) },
  );
}

/**
 * How a 200 stream that did not end well fails, as DSH's `error` finish does (lib/runtime/host-model.js): with the reason the provider put in the
 * stream (replyErrorFailure), or, for a stream that just stopped with neither a finish reason nor `[DONE]`, as a dropped connection: the text so
 * far is part of an answer, not an answer. Null when the stream ended well.
 */
function streamEndFailure(streamed, context) {
  const reported = replyErrorFailure(streamed.error, context);
  if (reported || streamed.ended) return reported;
  return Object.assign(
    new Error(say(context.language, '模型服务的回复中途断开了，没有正常结束', 'The model service stopped its reply before finishing it')),
    { code: 'TRANSPORT', modelFailure: true },
  );
}

function parseJsonBody(rawBody, { apiKey, language }) {
  try {
    return JSON.parse(rawBody);
  } catch {
    const safeBody = clipDetail(redactSecret(rawBody, apiKey));
    throw Object.assign(new Error(say(language, `模型服务的回复不是 JSON：${safeBody || '空白'}`,
      `The model service's reply is not JSON: ${safeBody || '(empty)'}`)), { modelFailure: true });
  }
}

/**
 * Read a 200 reply: { text, usage, alreadyEmitted, failure }. `failure` is how a reply the provider did send still failed (an error in its stream, a
 * stream that stopped, no text); it is returned, not thrown, so that what the provider billed for it is recorded first.
 */
async function decodeOpenAiResponse(response, { apiKey, language, hasVisual, sentDetail, onOutput, onReasoning }) {
  if (!response.ok) {
    const rawErr = await response.text().catch(() => '');
    throw buildHttpStatusError(response.status, rawErr, { apiKey, language, headers: response.headers, hasVisual, sentDetail });
  }
  if (isSseResponse(response)) {
    const streamed = await readOpenAiSseStream(response, { onOutput, onReasoning });
    const failure = streamEndFailure(streamed, { apiKey, language }) ?? emptyTextFailure(streamed.text, streamed.finishReason, language);
    return { text: streamed.text, usage: streamed.usage, alreadyEmitted: true, failure };
  }
  const data = parseJsonBody(await response.text(), { apiKey, language });
  const { text, finishReason, reasoning } = extractJsonCompletion(data);
  if (reasoning) onReasoning?.(reasoning.length);
  const failure = replyErrorFailure(data?.error, { apiKey, language }) ?? emptyTextFailure(text, finishReason, language);
  return { text, usage: data?.usage, alreadyEmitted: false, failure };
}

function readEndpointConfig(config) {
  if (!config || typeof config !== 'object') return null;
  const baseUrl = String(config.baseUrl ?? '').trim();
  const model = String(config.model ?? '').trim();
  const apiKey = String(config.apiKey ?? '').trim();
  if (!baseUrl || !model || !apiKey) return null;
  const reasoningEffort = normalizeReasoningEffort(config.reasoningEffort);
  return { baseUrl, model, apiKey, reasoningEffort };
}

function resolveTimeoutMs(execution, defaultTimeoutMs) {
  const requested = execution?.timeoutMs;
  if (requested === undefined || requested === null) return defaultTimeoutMs;
  return Number.isFinite(requested) && requested >= 0 ? requested : defaultTimeoutMs;
}

function buildRequestSignal(effectiveTimeoutMs, callerSignal) {
  const deadline = effectiveTimeoutMs > 0 ? AbortSignal.timeout(effectiveTimeoutMs) : null;
  if (deadline && callerSignal) return { deadline, signal: AbortSignal.any([deadline, callerSignal]) };
  return { deadline, signal: deadline || callerSignal || undefined };
}

/** One request: its reply, after recording what the provider billed for it (`recordUsage`), answered or not, as DSH does for every attempt. */
async function sendAndDecode({ request, endpoint, conversationId, body, signal, timeoutCtx, callbacks, hasVisual, sentDetail, recordUsage }) {
  try {
    const response = await request(body, signal, conversationId);
    const decoded = await decodeOpenAiResponse(response, { apiKey: endpoint.apiKey, hasVisual, sentDetail, ...callbacks });
    recordUsage(decoded.usage);
    if (signal?.aborted) throw abortReason(signal);
    if (decoded.failure) throw decoded.failure;
    return decoded;
  } catch (error) {
    if (!signal?.aborted && error?.modelFailure) throw error;
    throw normalizeTransportError(error, { ...timeoutCtx, apiKey: endpoint.apiKey, language: callbacks.language });
  }
}

// Levels and vision options a provider refused: keyed by normalized `(baseUrl, model)`.
const refusedEfforts = new Map();
const refusedDetail = new Set();
const visionSupportCache = new Map();
const endpointKey = (endpoint) => `${normalizeBaseUrl(endpoint.baseUrl)}\0${endpoint.model}`;
const refusedKey = (endpoint, level) => `${endpointKey(endpoint)}\0${level}`;

/** Session-cached vision support (`'yes' | 'no' | undefined`) observed for `(baseUrl, model)`. */
export function cachedOpenAiVisionSupport(baseUrl, model) {
  return visionSupportCache.get(`${normalizeBaseUrl(baseUrl)}\0${String(model ?? '').trim()}`);
}

function buildCachedVisionUnsupportedError(language) {
  return Object.assign(
    new Error(say(language, '当前模型不支持图片输入', 'This model does not support image input')),
    { modelFailure: true, status: 400, code: 'VISION_UNSUPPORTED' },
  );
}

/**
 * The optional fields to send after `error`, or null to give up. A 400 that lists the reasoning levels the provider takes changes the level to the
 * nearest of them (lib/effort-rejection.js; the desktop knows no model's levels, so the provider's own list is the levels on offer), or drops it when
 * none fits, as DSH does; a 400 that says a field we sent is not supported (rejectedOptionalFields) drops that field. Each field is changed at most
 * once in a call, so a call makes at most three requests.
 */
function fieldsAfterRefusal(error, fields, changed) {
  const level = fields.reasoning_effort;
  if (level && error?.acceptedEfforts && !changed.has('reasoning_effort')) {
    const next = replacementEffort(level, error.acceptedEfforts, error.acceptedEfforts) || '';
    if (next !== level) {
      changed.add('reasoning_effort');
      return withEffort(fields, next);
    }
  }
  const rejected = (error?.rejectedOptionalFields || []).filter((key) => Object.hasOwn(fields, key) && !changed.has(key));
  if (!rejected.length) return null;
  for (const key of rejected) changed.add(key);
  return Object.fromEntries(Object.entries(fields).filter(([key]) => !rejected.includes(key)));
}

function initialFallbackState(endpoint, initialFields, hasVisual) {
  const wanted = initialFields.reasoning_effort;
  const remembered = wanted ? refusedEfforts.get(refusedKey(endpoint, wanted)) : undefined;
  return {
    fields: remembered === undefined ? initialFields : withEffort(initialFields, remembered),
    omitDetail: hasVisual && refusedDetail.has(endpointKey(endpoint)),
    changed: new Set(),
  };
}

function nextFallbackState(error, state, endpoint, sentDetail) {
  if (sentDetail && !state.changed.has('detail') && error?.rejectedOptionalFields?.includes('detail')) {
    state.changed.add('detail');
    refusedDetail.add(endpointKey(endpoint));
    return { ...state, omitDetail: true };
  }
  const next = fieldsAfterRefusal(error, state.fields, state.changed);
  if (!next) return null;
  if (state.fields.reasoning_effort && next.reasoning_effort !== state.fields.reasoning_effort) {
    refusedEfforts.set(refusedKey(endpoint, state.fields.reasoning_effort), next.reasoning_effort ?? '');
  }
  return { ...state, fields: next };
}

/**
 * One call: the request, asked again for each 400 that refuses an optional field we sent (fieldsAfterRefusal or `image_url.detail`).
 * Refused effort levels and `detail` rejections are remembered per `(baseUrl, model)` so later calls skip the extra round trip.
 */
async function executeWithOptionalFieldFallback({ executeAttempt, endpoint, initialFields, signal, hasVisual }) {
  const key = endpointKey(endpoint);
  let state = initialFallbackState(endpoint, initialFields, hasVisual);
  for (;;) {
    const tracker = { sentDetail: false, sentImage: false };
    try {
      const result = await executeAttempt(state.fields, state.omitDetail, tracker);
      if (tracker.sentImage) visionSupportCache.set(key, 'yes');
      return result;
    } catch (error) {
      if (signal?.aborted) throw error;
      const next = nextFallbackState(error, state, endpoint, tracker.sentDetail);
      if (next) { state = next; continue; }
      if (tracker.sentImage && error?.code === 'VISION_UNSUPPORTED') visionSupportCache.set(key, 'no');
      throw error;
    }
  }
}

/**
 * Create a StudyHub `complete(system, prompt, execution)` over an OpenAI-compatible `/chat/completions` endpoint.
 */
export function createOpenAiCompleteAdapter(config, { fetch: injectedFetch, report = defaultReport, timeoutMs = GENERATION_TIMEOUT_MS, language = 'zh' } = {}) {
  const endpoint = readEndpointConfig(config);
  if (!endpoint) return undefined;
  const request = createChatRequest(endpoint, injectedFetch || longStreamFetch);

  return async function openaiComplete(system, prompt, execution = {}) {
    const effectiveTimeoutMs = resolveTimeoutMs(execution, timeoutMs), callerSignal = execution?.signal;
    const { deadline, signal } = buildRequestSignal(effectiveTimeoutMs, callerSignal);
    const stream = execution?.stream !== false, hasVisual = hasVisualPayload(execution);
    const fields = optionalChatFields(stream, resolveEffort(endpoint, execution));
    const onOutput = execution?.onOutput || execution?.onChunk;
    const timeoutCtx = { callerSignal, deadline, timeoutMs: effectiveTimeoutMs };
    const callbacks = { language, onOutput, onReasoning: execution?.onReasoning };
    const recordUsage = (raw) => {
      const usage = mapOpenAiUsage(raw);
      try { if (usage && report) report(usage, execution); } catch { /* recording must never break the call */ }
    };
    const executeAttempt = (requestFields, omitDetail, tracker) => {
      const built = buildOpenAiChatPayload({
        model: endpoint.model, system, prompt, messages: execution?.messages, maxTokens: execution?.maxTokens, stream,
        fields: requestFields, images: execution?.images, contentParts: execution?.contentParts, imageDetail: execution?.imageDetail, omitDetail, encodeBytes: encodeBase64,
      });
      tracker.sentDetail = built.sentDetail;
      tracker.sentImage = built.sentImage;
      if (built.sentImage && visionSupportCache.get(endpointKey(endpoint)) === 'no') throw buildCachedVisionUnsupportedError(language);
      return sendAndDecode({ request, endpoint, conversationId: execution?.conversationId, body: built.body, signal, timeoutCtx, callbacks, hasVisual: built.sentImage, sentDetail: built.sentDetail, recordUsage });
    };
    const result = await executeWithOptionalFieldFallback({ executeAttempt, endpoint, initialFields: fields, signal, hasVisual });
    if (!result.alreadyEmitted && onOutput) onOutput(result.text);
    if (callerSignal?.aborted) throw abortReason(callerSignal);
    return result.text;
  };
}
