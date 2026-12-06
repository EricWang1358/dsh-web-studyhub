// @ts-check
/** Direct API levels offered in Desktop and TUI settings. Empty follows the model default. */
export const OPENAI_EFFORT_OPTIONS = Object.freeze([
  { value: '', tier: 'modelDefault' },
  { value: 'low', tier: 'low' },
  { value: 'medium', tier: 'medium' },
  { value: 'high', tier: 'high' },
  { value: 'xhigh', tier: 'extraHigh' },
  { value: 'max', tier: 'highest' },
]);

const OPENAI_REASONING = /^(?:o[134]|gpt-5)(?:$|[-.:])/i;
const OTHER_REASONING = /^(?:deepseek-reasoner|(?:deepseek[-_])?r1|qwq|glm-z1|gemini-2\.5)(?:$|[-.:_])/i;

const KNOWN_MULTIMODAL_MODELS = [
  /^(?:chatgpt-)?gpt-4o(?:$|[-.:_])/i,
  /^gpt-4\.(?:1|5)(?:$|[-.:_])/i,
  /^gpt-4-(?:vision|turbo)(?:$|[-.:_])/i,
  /^gpt-5(?:$|[-.:_])/i,
  /^o(?:1(?!-(?:mini|preview)(?:$|[-.:_]))|3(?!-mini(?:$|[-.:_]))|4)(?:$|[-.:_])/i,
  /^gemini-(?!embedding)/i,
  /^claude-(?:3|4|(?:sonnet|opus|haiku)-4)(?:$|[-.:_])/i,
  /^qwen[\d.]*[-_]?(?:vl|omni)(?:$|[-.:_])/i,
  /^qwen.*[-_]vl(?:$|[-.:_])/i,
  /^qvq(?:$|[-.:_])/i,
  /^glm-4(?:\.\d+)?v(?:$|[-.:_])/i,
  /^doubao-.*vision(?:$|[-.:_])/i,
  /^(?:kimi-vl|moonshot-v1-.*vision)(?:$|[-.:_])/i,
  /^llama-3\.2-.*vision/i,
  /^llama-4(?:$|[-.:_])/i,
  /^(?:pixtral|gemma-3|internvl|minicpm-v|deepseek-vl)(?:$|[-.:_])/i,
];

export const MAX_CALL_IMAGE_BYTES = 12 * 1024 * 1024;
const OPAQUE_ENDPOINT_MODEL = /^ep-/i;
const VALID_IMAGE_DETAILS = new Set(['low', 'high', 'auto']);
const IMAGE_MIME_RE = /^image\/[a-z0-9.+-]+$/i;
const DATA_IMAGE_URI_RE = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/i;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

const DETAIL_REJECTION_PATTERNS = [
  /image_url(?:\.|\[['"]|[\s:]+)['"]?detail\b/i,
  /"param"\s*:\s*"(?:[^"]*\.)?detail"/i,
  /(?:unsupported|unknown|unrecognized|unexpected|invalid)\s+(?:parameter|field|argument|option|property|key)[^.\n]{0,30}\bdetail(?!["']?\s*:)\b/i,
  /\b(?:parameter|field|argument|option|property)\s+['"`]?detail['"`]?\s+(?:is\s+)?(?:not\s+(?:supported|allowed|permitted)|unsupported|unknown|unrecognized|unexpected|invalid)/i,
  /['"`]detail['"`]\s+(?:is\s+)?(?:not\s+(?:supported|allowed|permitted)|unsupported|unknown|unrecognized|unexpected)/i,
  /\bdetail\b\s+(?:is\s+)?(?:not\s+(?:supported|allowed|permitted)|unsupported|unknown|unrecognized|unexpected)/i,
  /extra inputs?(?:\s+are)?\s+not\s+permitted[^.\n"]{0,60}(?:image_url\.|['`])?detail(?!["']?\s*:)\b/i,
  /不支持\s*['"`]?(?:image_url\.)?detail['"`]?/i,
  /(?:image_url\.)?detail\s*参数[^\n]{0,16}不支持/i,
];

const IMAGE_PAYLOAD_REJECTED_PATTERNS = [
  /\b(?:payload|request\s+entity|image|file|body|content)\b[^.\n]{0,40}\b(?:too\s+large|exceeds?(?:\s+the)?\s+(?:max(?:imum)?|size|limit)|over\s+(?:the\s+)?limit)\b/i,
  /\b(?:max(?:imum)?\s+image\s+size|image\s+size\s+(?:limit|exceeded)|request\s+too\s+large)\b/i,
  /\b(?:image|photo|picture)\b[^.\n]{0,40}\b(?:dimensions?|resolution|pixels?|width|height|aspect\s+ratio)\b/i,
  /\b(?:dimensions?|resolution|pixels?|width|height|aspect\s+ratio)\b[^.\n]{0,40}\b(?:too\s+(?:large|big|small)|exceeds?|invalid|limit|out\s+of\s+range|unsupported)\b/i,
  /\b(?:invalid|corrupt(?:ed)?|malformed|broken|unreadable|undecodable)\s+(?:image|base64|data\s*uri|image_url)\b/i,
  /\b(?:could\s+not|cannot|failed\s+to|unable\s+to)\s+(?:decode|parse|load|read|process|download|fetch)\s+(?:the\s+)?image\b/i,
  /\bunsupported\s+image\s+(?:format|type|mime|encoding)\b/i,
  /图片(?:体积|大小|尺寸)?(?:过大|超过|超限|超出)|分辨率|像素(?:过高|过低|超限|超出)|图片(?:格式不支持|损坏|无法解析|解码失败)/,
];

const VISION_UNSUPPORTED_PATTERNS = [
  /\b(?:does\s+not|doesn't|not|cannot|can't|unable\s+to)\s+(?:support|accept|handle|process|read|take)\b[^.\n]{0,40}\b(?:images?|vision|multimodal|image_url|visual)\b/i,
  /\b(?:image_url|images?|vision|multimodal)\b[^.\n]{0,40}\b(?:is\s+not|are\s+not|not)\s+(?:supported|allowed|accepted|enabled)\b/i,
  /\b(?:unsupported|unknown|invalid)\s+(?:content\s+type|part\s+type|input\s+modality|modality)\b[^.\n]{0,40}\b(?:image_url|image)\b/i,
  /\btext[- ]only\s+model\b|\bmodel\s+is\s+text[- ]only\b|\bonly\s+supports?\s+text\b/i,
  /\bexpected\s+(?:a\s+)?string\b[^.\n]{0,40}\bcontent\b|\bcontent\b[^.\n]{0,40}\bmust\s+be\s+(?:a\s+)?string\b/i,
  /invalid\s+type:\s*sequence,\s*expected\s+a\s+string/i,
  /不支持(?:图片|图像|视觉|多模态|image_url)|仅支持(?:纯)?文本/,
];

/** @param {unknown} model */
const modelName = (model) => String(model ?? '').trim().split('/').at(-1) ?? '';

/** @param {unknown} model */
export const isOpenAiReasoningModel = (model) => OPENAI_REASONING.test(modelName(model));

/** @param {unknown} model */
export const skipsConnectionTokenCap = (model) =>
  isOpenAiReasoningModel(model) || OTHER_REASONING.test(modelName(model));

/**
 * Whether an execution carries visual input (`images` or `contentParts`), aligned with `gateway-model.js`.
 * @param {{ images?: unknown, contentParts?: unknown } | null | undefined} execution
 * @returns {boolean}
 */
export function hasVisualPayload(execution) {
  return (Array.isArray(execution?.images) && execution.images.length > 0)
    || (Array.isArray(execution?.contentParts) && execution.contentParts.length > 0);
}

/** @param {unknown} baseUrl */
function isOpaqueProxyEndpoint(baseUrl) {
  const clean = String(baseUrl ?? '').trim();
  if (!clean) return false;
  try {
    const { hostname, pathname } = new URL(clean);
    const host = hostname.toLowerCase();
    const path = pathname.toLowerCase();
    if (/(?:^|\.)(?:openai\.azure\.com|cognitiveservices\.azure\.com)$/.test(host)) return true;
    if (path.includes('/openai/deployments/')) return true;
    return /(?:^|[.-])litellm(?:[.-]|$)/.test(host) || /(?:^|\/)litellm(?:\/|$)/.test(path);
  } catch {
    return false;
  }
}

/**
 * Three-tier pure desktop vision support resolution:
 * (1) explicit `visionSupport` ('yes' | 'no'); (2) known multimodal model family table;
 * (3) opaque proxy/unknown endpoints (`ep-*`, Azure, LiteLLM) or unrecognized models -> `'unknown'`.
 * @param {{ model?: unknown, baseUrl?: unknown, visionSupport?: unknown }} [options]
 * @returns {'yes' | 'no' | 'unknown'}
 */
export function resolveDesktopVisionSupport({ model, baseUrl, visionSupport } = {}) {
  const explicit = String(visionSupport ?? '').trim().toLowerCase();
  if (explicit === 'yes' || explicit === 'no') return explicit;
  const name = modelName(model);
  if (!name || OPAQUE_ENDPOINT_MODEL.test(name) || isOpaqueProxyEndpoint(baseUrl)) return 'unknown';
  return KNOWN_MULTIMODAL_MODELS.some((pattern) => pattern.test(name)) ? 'yes' : 'unknown';
}

/** @param {unknown} value */
const trimStr = (value) => String(value ?? '').trim();

/** @param {'yes' | 'no' | 'unknown'} support */
const modalitiesForSupport = (support) => (support === 'yes' ? ['text', 'image'] : support === 'no' ? ['text'] : undefined);

/** @param {string} name */
const isCliProvider = (name) => name === 'agy' || name === 'codex';

/**
 * Pure desktop `llm.resolveModelInfo(provider, model)` payload matching `lib/host-capabilities.js`.
 * @param {{ mode?: string, openai?: { model?: string, baseUrl?: string, visionSupport?: string } } | null | undefined} config
 * @param {unknown} [provider]
 * @param {unknown} [model]
 * @returns {{ provider: string, id: string, inputModalities: string[] | undefined, visionSupport: 'yes' | 'no' | 'unknown' }}
 */
export function resolveDesktopModelInfo(config, provider, model) {
  const mode = config?.mode || 'openai';
  const rawProvider = trimStr(provider);
  const effectiveProvider = rawProvider.toLowerCase() || mode;
  if (isCliProvider(effectiveProvider)) {
    return { provider: effectiveProvider, id: trimStr(model) || 'default', inputModalities: ['text'], visionSupport: 'no' };
  }
  const openai = config?.openai || {};
  const resolvedModel = trimStr(model) || trimStr(openai.model);
  const support = resolveDesktopVisionSupport({ model: resolvedModel, baseUrl: openai.baseUrl, visionSupport: openai.visionSupport });
  return { provider: rawProvider || mode, id: resolvedModel, inputModalities: modalitiesForSupport(support), visionSupport: support };
}

/**
 * Parse an HTTP `Retry-After` header (non-negative seconds or HTTP-Date) into milliseconds (`>= 0`), or `undefined`.
 * @param {unknown} headerValue
 * @param {number} [nowMs]
 * @returns {number | undefined}
 */
export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (typeof headerValue !== 'string' && typeof headerValue !== 'number') return undefined;
  const trimmed = String(headerValue).trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? Math.max(0, Math.round(seconds * 1000)) : undefined;
  }
  if (!/[A-Za-z]/.test(trimmed)) return undefined;
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return undefined;
  return Math.max(0, Math.round(timestamp - nowMs));
}

/**
 * The optional fields of a chat request: `stream_options` (usage at the end of a stream) and the reasoning level. A provider may refuse either; the
 * adapter then drops or changes it (adapters/http/openai-adapter.mjs).
 * @param {boolean} stream
 * @param {string} effort
 * @returns {Record<string, unknown>}
 */
export const optionalChatFields = (stream, effort) => ({
  ...(stream ? { stream_options: { include_usage: true } } : {}),
  ...(effort ? { reasoning_effort: effort } : {}),
});

/**
 * The optional fields a 400's text says the provider does not take: `stream_options`, `reasoning_effort`, or `detail` (`image_url.detail`).
 * @param {string} detail
 * @returns {string[]}
 */
export function rejectedOptionalFields(detail) {
  const text = String(detail ?? '');
  /** @type {string[]} */
  const rejected = [];
  if (/\bstream_options\b/i.test(text)) rejected.push('stream_options');
  if (/\breasoning_effort\b/i.test(text)
    && /unsupported|not support|unknown|unrecognized|not (?:allowed|permitted)|unexpected|extra inputs|不支持/i.test(text)) {
    rejected.push('reasoning_effort');
  }
  if (DETAIL_REJECTION_PATTERNS.some((pattern) => pattern.test(text))) rejected.push('detail');
  return rejected;
}

/**
 * Classify a visual-request HTTP error into `IMAGE_PAYLOAD_REJECTED` (413 / size / dimension / decode error)
 * or `VISION_UNSUPPORTED` (400/422 model does not accept images), or `undefined`.
 * @param {number} status
 * @param {string} rawText
 * @param {{ sentDetail?: boolean }} [options]
 * @returns {'IMAGE_PAYLOAD_REJECTED' | 'VISION_UNSUPPORTED' | undefined}
 */
export function classifyVisionHttpError(status, rawText, { sentDetail = true } = {}) {
  if (status === 413) return 'IMAGE_PAYLOAD_REJECTED';
  if (status !== 400 && status !== 422) return undefined;
  const text = String(rawText ?? '');
  if (IMAGE_PAYLOAD_REJECTED_PATTERNS.some((pattern) => pattern.test(text))) return 'IMAGE_PAYLOAD_REJECTED';
  if (sentDetail && rejectedOptionalFields(text).includes('detail')) return undefined;
  if (VISION_UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(text))) return 'VISION_UNSUPPORTED';
  return undefined;
}

/**
 * `fields` with its reasoning level set to `level`, or without one when `level` is ''.
 * @param {Record<string, unknown>} fields
 * @param {string} level
 * @returns {Record<string, unknown>}
 */
export function withEffort(fields, level) {
  const { reasoning_effort: _replaced, ...rest } = fields;
  return level ? { ...rest, reasoning_effort: level } : rest;
}

/** @param {Uint8Array} bytes */
function defaultEncodeBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** @param {unknown} raw */
function normalizeDetail(raw) {
  const clean = String(raw ?? '').trim().toLowerCase();
  return VALID_IMAGE_DETAILS.has(clean) ? clean : '';
}

/** @param {string} message */
function imagePayloadError(message) {
  return Object.assign(new Error(message), { code: 'IMAGE_PAYLOAD_REJECTED', modelFailure: true });
}

/** @param {string} encoded */
function decodedBase64Bytes(encoded) {
  if (!encoded || encoded.length % 4 !== 0 || !BASE64_RE.test(encoded)) throw imagePayloadError('Invalid base64 image payload');
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const bytes = (encoded.length / 4) * 3 - padding;
  if (bytes <= 0) throw imagePayloadError('Empty image payload');
  return bytes;
}

/** @param {{ totalBytes: number }} budget @param {number} bytes */
function addDecodedBytes(budget, bytes) {
  budget.totalBytes += bytes;
  if (budget.totalBytes > MAX_CALL_IMAGE_BYTES) throw imagePayloadError(`Total decoded image payload exceeds ${MAX_CALL_IMAGE_BYTES} bytes`);
}

/** @param {string} rawUrl @param {{ totalBytes: number }} budget */
function validateImageUrl(rawUrl, budget) {
  if (/^data:/i.test(rawUrl)) {
    const match = DATA_IMAGE_URI_RE.exec(rawUrl);
    if (!match) throw imagePayloadError('Unsupported or malformed image data URI');
    addDecodedBytes(budget, decodedBase64Bytes(match[2]));
    return rawUrl;
  }
  let parsed;
  try { parsed = new URL(rawUrl); } catch { throw imagePayloadError('Invalid image URL'); }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw imagePayloadError(`Unsupported image URL scheme: ${parsed.protocol}`);
  return rawUrl;
}

/** @param {Record<string, unknown>} item */
function explicitImageUrl(item) {
  if (typeof item.url === 'string' && item.url.trim()) return item.url.trim();
  if (typeof item.image_url === 'string' && item.image_url.trim()) return item.image_url.trim();
  const nested = /** @type {{ url?: unknown } | undefined} */ (item.image_url);
  return typeof nested?.url === 'string' ? nested.url.trim() : '';
}

/**
 * @param {Record<string, unknown>} item
 * @param {(bytes: Uint8Array) => string} encodeBytes
 * @param {{ totalBytes: number }} budget
 * @returns {string}
 */
function resolveImageUrl(item, encodeBytes, budget) {
  const direct = explicitImageUrl(item);
  if (direct) return validateImageUrl(direct, budget);
  const mime = trimStr(item.mimeType) || 'image/png';
  if (!IMAGE_MIME_RE.test(mime)) throw imagePayloadError(`Unsupported image MIME type: ${mime}`);
  if (item.bytes instanceof Uint8Array) {
    if (item.bytes.byteLength === 0) throw imagePayloadError('Empty image bytes');
    addDecodedBytes(budget, item.bytes.byteLength);
    return `data:${mime};base64,${encodeBytes(item.bytes)}`;
  }
  const rawData = typeof item.data === 'string' ? item.data.trim() : '';
  if (!rawData) throw imagePayloadError('Missing image data or URL');
  if (/^data:/i.test(rawData)) return validateImageUrl(rawData, budget);
  addDecodedBytes(budget, decodedBase64Bytes(rawData));
  return `data:${mime};base64,${rawData}`;
}

/**
 * @param {unknown} rawItem
 * @param {{ imageDetail?: unknown, omitDetail?: boolean, encodeBytes: (bytes: Uint8Array) => string, budget: { totalBytes: number } }} options
 * @returns {{ part: { type: 'image_url', image_url: { url: string, detail?: string } }, hasDetail: boolean }}
 */
function toImageUrlPart(rawItem, { imageDetail, omitDetail, encodeBytes, budget }) {
  if (!rawItem || typeof rawItem !== 'object') throw imagePayloadError('Invalid image payload entry');
  const item = /** @type {Record<string, unknown>} */ (rawItem);
  const url = resolveImageUrl(item, encodeBytes, budget);
  const nested = /** @type {{ detail?: unknown } | undefined} */ (item.image_url);
  const detail = omitDetail ? '' : normalizeDetail(item.detail ?? nested?.detail ?? imageDetail);
  return { part: { type: 'image_url', image_url: detail ? { url, detail } : { url } }, hasDetail: Boolean(detail) };
}

/**
 * @param {unknown} image
 * @param {{ parts: Array<Record<string, unknown>>, hasText: boolean, sentImage: boolean, sentDetail: boolean }} acc
 * @param {{ imageDetail?: unknown, omitDetail?: boolean, encodeBytes: (bytes: Uint8Array) => string, budget: { totalBytes: number } }} opts
 */
function appendImageItem(image, acc, opts) {
  const built = toImageUrlPart(image, opts);
  acc.parts.push(built.part);
  acc.sentImage = true;
  acc.sentDetail = acc.sentDetail || built.hasDetail;
}

/**
 * @param {unknown} raw
 * @param {{ parts: Array<Record<string, unknown>>, hasText: boolean, sentImage: boolean, sentDetail: boolean }} acc
 * @param {{ imageDetail?: unknown, omitDetail?: boolean, encodeBytes: (bytes: Uint8Array) => string, budget: { totalBytes: number } }} opts
 */
function appendContentPart(raw, acc, opts) {
  if (!raw || typeof raw !== 'object') return;
  const item = /** @type {Record<string, unknown>} */ (raw);
  if (item.type === 'text') {
    acc.parts.push({ type: 'text', text: String(item.text ?? '') });
    acc.hasText = true;
    return;
  }
  if (item.type === 'image' || item.type === 'image_url') appendImageItem(item, acc, opts);
}

/**
 * Build OpenAI multimodal `content` parts from `contentParts` and/or `images`, enforcing image validation and 12 MiB cap.
 * @param {{ prompt?: unknown, images?: unknown[], contentParts?: unknown[], imageDetail?: unknown, omitDetail?: boolean, encodeBytes?: (bytes: Uint8Array) => string }} input
 * @returns {{ parts: Array<Record<string, unknown>>, sentDetail: boolean, sentImage: boolean }}
 */
export function buildMultimodalContentParts({ prompt, images, contentParts, imageDetail, omitDetail = false, encodeBytes = defaultEncodeBase64 }) {
  /** @type {{ parts: Array<Record<string, unknown>>, hasText: boolean, sentImage: boolean, sentDetail: boolean }} */
  const acc = { parts: [], hasText: false, sentImage: false, sentDetail: false };
  const opts = { imageDetail, omitDetail, encodeBytes, budget: { totalBytes: 0 } };
  if (Array.isArray(contentParts) && contentParts.length > 0) {
    for (const raw of contentParts) appendContentPart(raw, acc, opts);
    if (!acc.hasText && typeof prompt === 'string' && prompt.length > 0) acc.parts.unshift({ type: 'text', text: prompt });
  } else {
    acc.parts.push({ type: 'text', text: String(prompt ?? '') });
  }
  for (const image of Array.isArray(images) ? images : []) appendImageItem(image, acc, opts);
  return { parts: acc.parts, sentDetail: acc.sentDetail, sentImage: acc.sentImage };
}

/**
 * @param {unknown} system
 * @param {unknown} prompt
 * @param {unknown[] | undefined} messages
 * @returns {Array<{ role: string, content: unknown }>}
 */
function normalizeBaseMessages(system, prompt, messages) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return [{ role: 'system', content: String(system ?? '') }, { role: 'user', content: String(prompt ?? '') }];
  }
  const validRoles = new Set(['user', 'assistant', 'system']);
  const history = messages
    .filter((m) => Boolean(m && typeof m === 'object' && validRoles.has(/** @type {{ role?: string }} */ (m).role ?? '')))
    .map((m) => ({ role: /** @type {{ role: string }} */ (m).role, content: String(/** @type {{ content?: unknown }} */ (m).content ?? '') }));
  return [{ role: 'system', content: String(system ?? '') }, ...history];
}

/**
 * Build OpenAI `/chat/completions` JSON request body. Plain-text requests produce 0-byte diff vs string-only messages.
 * @param {{ model: string, system?: unknown, prompt?: unknown, messages?: unknown[], maxTokens?: number, stream: boolean, fields?: Record<string, unknown>, images?: unknown[], contentParts?: unknown[], imageDetail?: unknown, omitDetail?: boolean, encodeBytes?: (bytes: Uint8Array) => string }} input
 * @returns {{ body: string, sentDetail: boolean, sentImage: boolean }}
 */
export function buildOpenAiChatPayload({
  model, system, prompt, messages, maxTokens, stream, fields, images, contentParts, imageDetail, omitDetail = false, encodeBytes,
}) {
  const normalizedMessages = normalizeBaseMessages(system, prompt, messages);
  let sentDetail = false, sentImage = false;
  if (hasVisualPayload({ images, contentParts })) {
    const built = buildMultimodalContentParts({ prompt, images, contentParts, imageDetail, omitDetail, encodeBytes });
    if (built.parts.length > 0) {
      sentDetail = built.sentDetail;
      sentImage = built.sentImage;
      const content = built.sentImage ? built.parts : built.parts.map((part) => String(part.text ?? '')).join('');
      const last = normalizedMessages.at(-1);
      if (last?.role === 'user') last.content = content;
      else normalizedMessages.push({ role: 'user', content });
    }
  }
  /** @type {Record<string, unknown>} */
  const payload = { model, stream, messages: normalizedMessages, ...fields };
  if (Number.isSafeInteger(maxTokens) && /** @type {number} */ (maxTokens) > 0) {
    payload[isOpenAiReasoningModel(model) ? 'max_completion_tokens' : 'max_tokens'] = maxTokens;
  }
  return { body: JSON.stringify(payload), sentDetail, sentImage };
}
