import { abortReason } from '../../../../lib/http.js';
import { isValidBaseUrl } from '../../domain/config-policy.js';
import { openCodeChatRoute } from '../../domain/opencode-policy.js';
import { resolveChatCompletionsUrl } from './openai-stream.mjs';

const CATALOG_TIMEOUT_MS = 15_000;
const CATALOG_LIMIT_BYTES = 4 * 1024 * 1024;
const CONTROL = /[\p{Cc}\p{Cf}]/u;

class CatalogError extends Error {
  constructor(code, language, zh, en) {
    super(language === 'en' ? en : zh);
    this.code = code;
  }
}

/** OpenCode Console omits the chat protocol segment on both of its model catalogs. */
export function openAiModelsUrl(baseUrl) {
  if (!isValidBaseUrl(baseUrl)) return null;
  const url = new URL(resolveChatCompletionsUrl(baseUrl));
  const path = url.pathname.replace(/\/chat\/completions$/, '');
  const openCode = openCodeChatRoute(url.href);
  url.pathname = openCode
    ? '/inference' + (openCode === 'go' ? '/go' : '') + '/v1/models'
    : path.endsWith('/models') ? path : path + '/models';
  url.hash = '';
  return url.toString();
}

function httpCatalogError(status, language) {
  if (status === 401 || status === 403) {
    return new CatalogError('model-list-permission', language,
      '无法读取模型列表（HTTP ' + status + '）。请检查 API Key 和模型列表读取权限。',
      'Cannot read the model list (HTTP ' + status + '). Check the API key and model-list permission.');
  }
  if (status === 404 || status === 405 || status === 501) {
    return new CatalogError('model-list-unavailable', language,
      '此地址没有提供模型列表（HTTP ' + status + '）。请检查 Base URL，或手动填写 Model ID。',
      'No model list at this address (HTTP ' + status + '). Check the Base URL or enter the Model ID manually.');
  }
  return new CatalogError('model-list-http', language,
    '模型列表请求失败（HTTP ' + status + '）。',
    'Model list request failed (HTTP ' + status + ').');
}

async function readCatalog(response, language) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > CATALOG_LIMIT_BYTES) {
      throw new CatalogError('model-list-too-large', language, '模型列表回复过大。', 'The model list response is too large.');
    }
    chunks.push(chunk);
  }
  let payload;
  try { payload = JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')); } catch { /* handled below */ }
  if (!Array.isArray(payload?.data) || payload.error) {
    throw new CatalogError('model-list-invalid', language,
      '该接口返回的内容不是 OpenAI 兼容的模型列表。',
      'The endpoint did not return an OpenAI-compatible model list.');
  }
  return payload.data;
}

function safeLabel(value, apiKey) {
  if (typeof value !== 'string') return '';
  const text = value.trim();
  return text.length <= 512 && !CONTROL.test(text) && (!apiKey || !text.includes(apiKey)) ? text : '';
}

// OpenCode Console's free chat tier is reserved for its own client.
function isFreeTextModel(item) {
  const text = item?.cost?.text;
  return text?.input?.price === 0 && text?.output?.price === 0;
}

function openCodeTextModel(item, route) {
  if (!route) return true;
  if (item?.type && item.type !== 'chat') return false;
  return route !== 'console' || !isFreeTextModel(item);
}

function catalogModels(items, apiKey, openCode) {
  const models = new Map();
  for (const item of items) {
    if (!openCodeTextModel(item, openCode)) continue;
    const id = safeLabel(item?.id, apiKey);
    if (!id || models.has(id)) continue;
    models.set(id, { id, name: safeLabel(item.name, apiKey) || id });
  }
  return [...models.values()];
}

async function fetchCatalog(url, { fetchModels, apiKey, signal, language }) {
  const response = await fetchModels(url, {
    method: 'GET',
    redirect: 'error',
    signal,
    headers: { accept: 'application/json', ...(apiKey ? { authorization: 'Bearer ' + apiKey } : {}) },
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw httpCatalogError(response.status, language);
  }
  return readCatalog(response, language);
}

/** List models without running an inference request. Disallow redirects when sending draft credentials. */
export async function listOpenAiModels({ baseUrl, apiKey = '' }, { fetch: fetchModels = globalThis.fetch, language = 'zh', signal } = {}) {
  const url = openAiModelsUrl(baseUrl);
  if (!url) {
    throw new CatalogError('model-url-invalid', language,
      '请先填写有效的 Base URL。', 'Enter a valid Base URL first.');
  }
  const timeout = AbortSignal.timeout(CATALOG_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const items = await fetchCatalog(url, { fetchModels, apiKey, signal: requestSignal, language });
    return catalogModels(items, apiKey, openCodeChatRoute(resolveChatCompletionsUrl(baseUrl)));
  } catch (error) {
    if (signal?.aborted) throw abortReason(signal);
    if (timeout.aborted) {
      throw new CatalogError('model-list-timeout', language, '拉取模型列表超时。', 'Fetching the model list timed out.');
    }
    if (error instanceof CatalogError) throw error;
    throw new CatalogError('model-list-transport', language,
      '无法连接模型列表接口。请检查 Base URL 和网络。',
      'Cannot reach the model list endpoint. Check the Base URL and network.');
  }
}
