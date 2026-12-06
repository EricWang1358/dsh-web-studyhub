import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { abortReason } from '../../../../lib/http.js';
import { providerLevel } from '../../../../lib/model-effort.js';

const VALID_EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

export function normalizeReasoningEffort(value) {
  const clean = String(value ?? '').trim().toLowerCase();
  if (VALID_EFFORTS.has(clean)) return clean;
  return providerLevel(clean) ?? '';
}

/**
 * Resolve `/chat/completions` URL from a base URL, preserving query strings (e.g. Azure `?api-version=...`).
 */
export function resolveChatCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || '').trim();
  if (!clean) return '/chat/completions';
  try {
    const parsed = new URL(clean);
    const trimmedPath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = /\/chat\/completions$/.test(trimmedPath) ? trimmedPath : `${trimmedPath}/chat/completions`;
    return parsed.toString();
  } catch {
    const fallback = clean.replace(/\/+$/, '');
    return /\/chat\/completions$/.test(fallback) ? fallback : `${fallback}/chat/completions`;
  }
}

function createAbortableBody(res, signal, cleanup) {
  const rawBody = Readable.toWeb(res);
  let reader = null;
  let cancelled = false;
  const finishReader = () => {
    try { reader?.releaseLock(); } catch { /* ignore */ }
    reader = null;
  };
  const failAborted = (controller) => {
    finishReader();
    controller.error(abortReason(signal));
  };
  return new ReadableStream({
    async pull(controller) {
      if (signal?.aborted) { failAborted(controller); return; }
      reader ??= rawBody.getReader();
      try {
        const { value, done } = await reader.read();
        if (cancelled) { finishReader(); return; }
        if (signal?.aborted) { failAborted(controller); return; }
        if (done) { finishReader(); controller.close(); return; }
        controller.enqueue(value);
      } catch (error) {
        finishReader();
        if (!cancelled) controller.error(signal?.aborted ? abortReason(signal) : error);
      }
    },
    async cancel(reason) {
      cancelled = true;
      cleanup();
      const active = reader;
      reader = null;
      if (active) {
        await active.cancel(reason).catch(() => {});
        try { active.releaseLock(); } catch { /* ignore */ }
        return;
      }
      await rawBody.cancel(reason).catch(() => {});
    },
  }, { highWaterMark: 0 });
}

function buildStreamResponse(res, signal, cleanup) {
  const webBody = createAbortableBody(res, signal, cleanup);
  const headerMap = {
    get: (name) => {
      const val = res.headers[String(name).toLowerCase()];
      return Array.isArray(val) ? val.join(', ') : val ?? null;
    },
  };
  return {
    status: res.statusCode ?? 0,
    ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300,
    headers: headerMap,
    body: webBody,
    async text() {
      if (signal?.aborted) {
        void webBody.cancel(abortReason(signal)).catch(() => {});
        throw abortReason(signal);
      }
      const chunks = [];
      for await (const chunk of webBody) chunks.push(Buffer.from(chunk));
      if (signal?.aborted) throw abortReason(signal);
      return Buffer.concat(chunks).toString('utf8');
    },
  };
}

/**
 * Node http/https streaming fetch without undici's 300s headersTimeout/bodyTimeout ceiling.
 * Returns a standard-shaped `{ ok, status, headers, body, text }` response.
 */
export function longStreamFetch(input, init = {}) {
  const { method = 'POST', headers = {}, body = '', signal } = init;
  return new Promise((resolveReq, rejectReq) => {
    let url;
    try {
      url = new URL(String(input));
    } catch (error) {
      rejectReq(new TypeError('Invalid URL', { cause: error }));
      return;
    }
    if (signal?.aborted) {
      rejectReq(abortReason(signal));
      return;
    }
    const transport = url.protocol === 'https:' ? https : http;
    const payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ''), 'utf8');
    let settled = false;
    let cleaned = false;
    let req;
    let activeRes = null;

    const cleanup = () => {
      const res = activeRes;
      activeRes = null;
      if (cleaned) return;
      cleaned = true;
      signal?.removeEventListener?.('abort', onAbort);
      res?.off?.('close', cleanup);
      res?.off?.('end', cleanup);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectReq(error);
    };
    const onAbort = () => {
      const reason = abortReason(signal);
      const destroyErr = reason || new DOMException('The operation was aborted', 'AbortError');
      const res = activeRes;
      cleanup();
      res?.destroy(destroyErr);
      req?.destroy(destroyErr);
      fail(reason);
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    req = transport.request(url, {
      method,
      headers: { ...headers, 'content-length': String(payload.length) },
    }, (res) => {
      if (settled) {
        res.destroy();
        return;
      }
      settled = true;
      activeRes = res;
      res.once('close', cleanup);
      res.once('end', cleanup);
      res.once('error', cleanup);
      resolveReq(buildStreamResponse(res, signal, cleanup));
    });
    req.on('error', fail);
    req.end(payload);
  });
}

function extractTextParts(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
    .join('');
}

function extractDeltaReasoning(delta) {
  const raw = delta?.reasoning_content ?? delta?.reasoning ?? '';
  return typeof raw === 'string' ? raw : '';
}

function applyDeltaContent(delta, state, callbacks) {
  const reasoning = extractDeltaReasoning(delta);
  if (reasoning) {
    state.reasoningChars += reasoning.length;
    callbacks.onReasoning?.(reasoning.length);
  }
  const piece = extractTextParts(delta.content);
  if (piece) {
    state.parts.push(piece);
    callbacks.onOutput?.(piece);
  }
}

function applySseChunk(parsed, state, callbacks) {
  if (parsed?.usage && typeof parsed.usage === 'object') {
    state.usage = parsed.usage;
  }
  const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : null;
  if (!choice) return;
  if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
    state.finishReason = choice.finish_reason;
  }
  const delta = choice.delta || choice.message;
  if (delta && typeof delta === 'object') {
    applyDeltaContent(delta, state, callbacks);
  }
}

/** The HTTP status a reply's own error names (`status`, or a numeric `code`), else undefined. */
export function replyErrorStatus(raw) {
  const given = Number(raw?.status ?? raw?.code);
  return Number.isInteger(given) && given >= 400 && given < 600 ? given : undefined;
}

// What some gateways put in the `error` they send with every reply, when nothing went wrong.
const NOTHING_WRONG = new Set(['', '0', '200', 'ok', 'success']);
const saysSomething = (value) => typeof value === 'string' && !NOTHING_WRONG.has(value.trim().toLowerCase());

/** Whether a reply's `error` says something went wrong: words, an error code or type, or a 4xx / 5xx status, alone or in a list. */
export function namesAProblem(raw) {
  if (typeof raw === 'string') return raw.trim() !== '';
  if (Array.isArray(raw)) return raw.some(namesAProblem);
  return saysSomething(raw?.message) || saysSomething(raw?.code) || /error/i.test(String(raw?.type ?? '')) || replyErrorStatus(raw) !== undefined;
}

function consumeSseLine(rawLine, state, callbacks) {
  const line = rawLine.trim();
  if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
  const payload = line.slice(5).trim();
  if (payload === '[DONE]') state.done = true;
  if (!payload || payload === '[DONE]') return;
  let parsed;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return;
  }
  // A provider that fails after the 200 header can only say so in the stream: `data: {"error": …}`. The first one that names a problem is the cause;
  // a later empty one (some gateways put `{}` on every chunk) or a later "stream closed" does not replace it.
  if (namesAProblem(parsed?.error)) state.error ??= parsed.error;
  applySseChunk(parsed, state, callbacks);
}

async function drainSseReader(reader, state, callbacks) {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.write(Buffer.from(value));
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) consumeSseLine(line, state, callbacks);
    }
    buffer += decoder.end();
    if (buffer) consumeSseLine(buffer, state, callbacks);
  } finally {
    try { reader.releaseLock?.(); } catch { /* ignore */ }
  }
}

/**
 * Consume an SSE `text/event-stream` response body incrementally with safe UTF-8 decoding.
 * `error` is what the provider reported inside the stream (null when nothing); `ended` says the stream said it was finished, with a
 * finish reason or `[DONE]` (either one: providers send one, the other or both). A stream that just stops has `ended: false`.
 */
export async function readOpenAiSseStream(response, callbacks = {}) {
  const state = { parts: [], usage: null, finishReason: '', reasoningChars: 0, error: null, done: false };
  const reader = response.body?.getReader?.();
  if (!reader) {
    const raw = await response.text();
    for (const line of raw.split(/\r?\n/)) consumeSseLine(line, state, callbacks);
  } else {
    await drainSseReader(reader, state, callbacks);
  }
  return {
    text: state.parts.join(''), usage: state.usage, finishReason: state.finishReason,
    error: state.error, ended: state.done || Boolean(state.finishReason),
  };
}

/**
 * Extract completion text & finish reason from a non-streaming JSON chat completion payload.
 */
export function extractJsonCompletion(data) {
  const choice = Array.isArray(data?.choices) ? data.choices[0] : null;
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : '';
  const text = extractTextParts(choice?.message?.content);
  // The same two names as a streamed delta (extractDeltaReasoning): `reasoning_content` (DeepSeek), `reasoning` (OpenRouter and others).
  const reasoning = extractDeltaReasoning(choice?.message);
  return { text, finishReason, reasoning };
}
