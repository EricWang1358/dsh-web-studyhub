import { createHash } from "node:crypto";
import { runGenerationAgent } from "../generation-agent.js";
import { stageRequest } from "../prompt-order.js";
import { correctionEffort, runCorrectionAgent } from "../live-correction-agent.js";
import { reasoningFor } from "../model-effort.js";
import { assertHostModelRoute, hostOffersModel, parentOfChild } from "../host-capabilities.js";
import { GENERATION_TIMEOUT_MS, LIGHT_TIMEOUT_MS, sendsOutputCap } from "../generation-limits.js";
import { hedgeFirstChunk, isRateLimitError, streamFailure, withModelRetry } from "../model-retry.js";
import { createSessionNotifier } from "../session-notice.js";
import { effortRoute, modelEfforts, routeOnModel } from "../reasoning-effort.js";
import { acceptedEfforts, replacementEffort } from "../effort-rejection.js";
import { stageEffortRoute } from "../stage-effort.js";
import { usageFromTokenUsage } from "../token-usage.js";
import { reportUsage } from "../usage-scope.js";

let llmSdk = {};
try { llmSdk = await import("@deepseek-ai/dsh-llm"); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
const { BlockAssembler, createUserMessage, ReasoningEffortId } = llmSdk;

const LIGHT_HEDGE_MS = 35000;
const INTERACTIVE_LIGHT_HEDGE_MS = 15000;
const MAX_CACHE_SESSION_ID_CHARS = 64;
export const MAX_CALL_IMAGE_BYTES = 12 * 1024 * 1024;
const VALID_IMAGE_DETAILS = new Set(["low", "high", "auto"]);

const hasVisualPayload = (execution) => Boolean(
  (Array.isArray(execution?.images) && execution.images.length > 0)
  || (Array.isArray(execution?.contentParts) && execution.contentParts.length > 0),
);

function imagePayloadRejected(message, extra = {}) {
  return Object.assign(new Error(message), { code: "IMAGE_PAYLOAD_REJECTED", modelFailure: true, ...extra });
}

function normalizeImageDetail(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  return VALID_IMAGE_DETAILS.has(trimmed) ? trimmed : undefined;
}

function measureBase64Payload(raw) {
  if (typeof raw !== "string") throw imagePayloadRejected("Invalid base64 image payload");
  const cleaned = raw.replace(/\s+/g, "");
  if (!cleaned.length || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
    throw imagePayloadRejected("Malformed base64 image payload");
  }
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  const decodedBytes = (cleaned.length / 4) * 3 - padding;
  if (decodedBytes <= 0) throw imagePayloadRejected("Empty base64 image payload");
  return { data: cleaned, decodedBytes };
}

function parseDataUrlImage(raw, fallbackMimeType) {
  const trimmed = raw.trim();
  const comma = trimmed.indexOf(",");
  if (comma === -1) throw imagePayloadRejected("Malformed image data URL: missing comma separator");
  const header = trimmed.slice(5, comma);
  const payload = trimmed.slice(comma + 1);
  if (!/;base64$/i.test(header)) throw imagePayloadRejected("Malformed image data URL: expected base64 encoding");
  const mimeFromHeader = header.slice(0, -";base64".length).split(";")[0].trim().toLowerCase();
  if (mimeFromHeader && !mimeFromHeader.startsWith("image/")) {
    throw imagePayloadRejected(`Unsupported image data URL MIME type: ${mimeFromHeader}`);
  }
  const { data, decodedBytes } = measureBase64Payload(payload);
  return { mimeType: mimeFromHeader || fallbackMimeType || "image/png", data, decodedBytes };
}

function normalizeImageUrlPart(rawUrl, { fallbackMimeType, name, detail }) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw imagePayloadRejected("Malformed image_url part: missing url");
  }
  const trimmed = rawUrl.trim();
  if (/^data:/i.test(trimmed)) {
    const { mimeType, data, decodedBytes } = parseDataUrlImage(trimmed, fallbackMimeType);
    return { kind: "inline", mimeType, data, decodedBytes, name, detail };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return { kind: "remote", url: trimmed, decodedBytes: 0, detail };
  }
  throw imagePayloadRejected("Unsupported image_url scheme: expected data: or http(s): URL");
}

function normalizeImageEntry(image, defaultDetail) {
  if (!image || typeof image !== "object") return null;
  const detail = normalizeImageDetail(image.detail) ?? normalizeImageDetail(defaultDetail);
  const name = typeof image.name === "string" && image.name ? image.name : undefined;
  const fallbackMimeType = typeof image.mimeType === "string" && image.mimeType ? image.mimeType : "image/png";
  if (image.attachment) {
    const knownBytes = Number.isFinite(image.attachment.bytes) && image.attachment.bytes > 0
      ? image.attachment.bytes
      : (Number.isFinite(image.attachment.size) && image.attachment.size > 0 ? image.attachment.size : 0);
    return { kind: "attachment", attachment: image.attachment, decodedBytes: knownBytes, detail };
  }
  const bytes = Buffer.isBuffer(image.bytes)
    ? image.bytes
    : image.bytes instanceof Uint8Array
      ? Buffer.from(image.bytes.buffer, image.bytes.byteOffset, image.bytes.byteLength)
      : null;
  if (bytes?.length) {
    return { kind: "bytes", bytes, mimeType: fallbackMimeType, decodedBytes: bytes.byteLength, name, detail };
  }
  if (typeof image.data === "string") {
    const parsed = /^data:/i.test(image.data.trim())
      ? parseDataUrlImage(image.data, fallbackMimeType)
      : { mimeType: fallbackMimeType, ...measureBase64Payload(image.data) };
    return { kind: "inline", mimeType: parsed.mimeType, data: parsed.data, decodedBytes: parsed.decodedBytes, name, detail };
  }
  if (typeof image.url === "string") {
    return normalizeImageUrlPart(image.url, { fallbackMimeType, name, detail });
  }
  return null;
}

async function materializeImageEntry(entry, attachments) {
  const detailField = entry.detail ? { detail: entry.detail } : {};
  if (entry.kind === "attachment") {
    return { type: "image", attachment: entry.attachment, ...detailField };
  }
  if (entry.kind === "remote") {
    return { type: "image_url", image_url: { url: entry.url, ...detailField } };
  }
  if (entry.kind === "bytes") {
    if (attachments) {
      const store = attachments.storeImage || attachments.putImage || attachments.saveImage || attachments.importImage;
      if (typeof store === "function") {
        const ref = await store.call(attachments, {
          bytes: entry.bytes,
          mediaType: entry.mimeType,
          mimeType: entry.mimeType,
          ...(entry.name ? { name: entry.name } : {}),
        });
        if (ref) return { type: "image", attachment: ref, ...detailField };
      }
    }
    return {
      type: "image",
      mimeType: entry.mimeType,
      data: entry.bytes.toString("base64"),
      ...(entry.name ? { name: entry.name } : {}),
      ...detailField,
    };
  }
  return {
    type: "image",
    mimeType: entry.mimeType,
    data: entry.data,
    ...(entry.name ? { name: entry.name } : {}),
    ...detailField,
  };
}

function boundSyntheticId(prefix, raw) {
  const full = `${prefix}${raw}`;
  if (full.length <= MAX_CACHE_SESSION_ID_CHARS) return full;
  const hash = createHash("sha256").update(raw).digest("hex").slice(0, 8);
  const keep = Math.max(0, MAX_CACHE_SESSION_ID_CHARS - prefix.length - 1 - hash.length);
  return `${prefix}${raw.slice(0, keep)}-${hash}`;
}

/**
 * Stable, synthetic `sessionId` (<= 64 chars) for `ctx.llm.stream`:
 * maps to OpenAI/Codex `prompt_cache_key` (64-char clamp) and DeepSeek
 * `x-deepseek-harness-session-id` without ever matching a live parent chat ID
 * in `ctx.sessions` (avoiding Anthropic `threadState` clobbering, per-call
 * parent session disk flushes, and parent `dsh_session_log` attachment).
 */
export function directCacheSessionId(jobId, fallbackSessionId) {
  const normalize = (value, defaultPrefix) => {
    const raw = typeof value === "string" ? value.trim() : "";
    if (!raw) return undefined;
    if (raw.startsWith("study-job:")) return boundSyntheticId("study-job:", raw.slice("study-job:".length));
    if (raw.startsWith("study-direct:")) return boundSyntheticId("study-direct:", raw.slice("study-direct:".length));
    return boundSyntheticId(defaultPrefix, raw);
  };
  return normalize(jobId, "study-job:") ?? normalize(fallbackSessionId, "study-direct:");
}

export const PLUGIN_SOURCE_NAME = "daily-flashcard";
export const hasModelSdk = () => Boolean(BlockAssembler);

/** DSH's token estimator (`ctx.tokenMeter`) when the host has it; estimates fall back to its mirrored rule. */
export function hostTokenMeter(ctx) {
  try { return ctx?.get?.("tokenMeter") || undefined; } catch { return undefined; }
}

/* Passive panel context waits for the next step; terminal generation receipts
   start a reporting turn in the session that initiated the task. */
export const sessionNotifier = (agent) => createSessionNotifier(agent, createUserMessage, PLUGIN_SOURCE_NAME);

const MAX_REFUSED_EFFORTS = 256;
// Levels a provider refused (2.6.1): provider/model/level -> the level it takes instead ('' = send none). See lib/effort-rejection.js.
const refusedEfforts = new Map();

function readRefusedEffort(key) {
  if (!refusedEfforts.has(key)) return undefined;
  const value = refusedEfforts.get(key);
  refusedEfforts.delete(key);
  refusedEfforts.set(key, value);
  return value;
}

function rememberRefusedEntry(key, value) {
  if (refusedEfforts.has(key)) refusedEfforts.delete(key);
  else if (refusedEfforts.size >= MAX_REFUSED_EFFORTS) {
    const oldest = refusedEfforts.keys().next().value;
    if (oldest !== undefined) refusedEfforts.delete(oldest);
  }
  refusedEfforts.set(key, value);
}

export function pickLightEffort(efforts = []) {
  const find = (re) => efforts.find((e) => re.test(String(e.id)) || re.test(String(e.name)));
  const off = find(/^(off|none|disabled?|no[-_ ]?think(ing)?|minimal|non[-_ ]?thinking)$/i);
  if (off) return { id: String(off.id), off: true };
  const low = find(/low/i);
  if (low) return { id: String(low.id), off: false };
  // Some routes only offer e.g. high/max; efforts are listed in the adapter's
  // order (lowest first in DSH catalogs), so take the first rather than the default.
  return efforts.length ? { id: String(efforts[0].id), off: false } : null;
}

async function lightEffort(ctx, provider, model, signal) {
  const efforts = await modelEfforts(ctx, provider, model, signal);
  return pickLightEffort(efforts);
}

const refusedKey = (route, id) => `${route.provider}\0${route.model}\0${id}`;

/** True when `error` is a provider's "invalid reasoning_effort" answer for a level we sent and a replacement is now remembered (retry is worth it). */
async function rememberRefusedEffort(ctx, error, signal) {
  const sent = error?.effortSent, accepted = sent && acceptedEfforts(error?.message);
  const key = sent ? refusedKey(sent, sent.id) : "";
  if (!accepted || signal?.aborted || refusedEfforts.has(key)) return false;
  let offered = [];
  try { offered = (await modelEfforts(ctx, sent.provider, sent.model, signal)).map((item) => item.id); } catch { /* none: send no level */ }
  if (signal?.aborted) return false;
  rememberRefusedEntry(key, replacementEffort(sent.id, accepted, offered) ?? "");
  return true;
}

/** Build multimodal user message content blocks: interleaved `contentParts` when provided, or text prompt plus optional `images`, enforcing `MAX_CALL_IMAGE_BYTES`. */
export async function buildUserContent(ctx, prompt, images, contentParts, defaultDetail) {
  const hasParts = Array.isArray(contentParts) && contentParts.length > 0;
  const hasImages = Array.isArray(images) && images.length > 0;
  if (!hasParts && !hasImages) return [{ type: "text", text: prompt }];

  const planned = [];
  let totalImageBytes = 0;
  const addImage = (entry) => {
    if (!entry) return;
    totalImageBytes += entry.decodedBytes;
    if (totalImageBytes > MAX_CALL_IMAGE_BYTES) {
      throw imagePayloadRejected(
        `Image payload exceeds the ${MAX_CALL_IMAGE_BYTES}-byte per-call limit (${totalImageBytes} bytes)`,
        { bytes: totalImageBytes, maxBytes: MAX_CALL_IMAGE_BYTES },
      );
    }
    planned.push({ kind: "image", entry });
  };

  if (hasParts) {
    let hasTextPart = false;
    for (const part of contentParts) {
      if (!part || typeof part !== "object") continue;
      if (part.type === "text") {
        if (part.text !== undefined && part.text !== null) {
          hasTextPart = true;
          planned.push({ kind: "text", text: typeof part.text === "string" ? part.text : String(part.text) });
        }
        continue;
      }
      if (part.type === "image_url") {
        const rawUrl = typeof part.image_url === "string" ? part.image_url : part.image_url?.url;
        const partDetail = normalizeImageDetail(typeof part.image_url === "object" ? part.image_url?.detail : undefined)
          ?? normalizeImageDetail(part.detail)
          ?? normalizeImageDetail(defaultDetail);
        const fallbackMimeType = typeof part.mimeType === "string" && part.mimeType ? part.mimeType : "image/png";
        const name = typeof part.name === "string" && part.name ? part.name : undefined;
        addImage(normalizeImageUrlPart(rawUrl, { fallbackMimeType, name, detail: partDetail }));
        continue;
      }
      if (part.type === "image") {
        addImage(normalizeImageEntry(part, defaultDetail));
      }
    }
    if (!planned.length) return [{ type: "text", text: prompt }];
    if (!hasTextPart && typeof prompt === "string" && prompt.length > 0) {
      planned.unshift({ kind: "text", text: prompt });
    }
  } else {
    planned.push({ kind: "text", text: prompt });
    for (const image of images) {
      addImage(normalizeImageEntry(image, defaultDetail));
    }
  }

  const attachments = (() => { try { return ctx?.get?.("attachments") || ctx?.attachments || null; } catch { return null; } })();
  const content = [];
  for (const item of planned) {
    if (item.kind === "text") content.push({ type: "text", text: item.text });
    else content.push(await materializeImageEntry(item.entry, attachments));
  }
  return content;
}

/**
 * @param route - returns the provider/model to call, resolved per request.
 * @param options.light - 陪学 calls: lowest reasoning effort and, when thinking
 *   is fully off, a capped output so a chatty reply cannot burn tokens.
 * @param options.lightTimeoutMs / options.hedgeMs - per-attempt budget and the
 *   no-first-chunk delay before a light call races a second request.
 */
export function modelCompletion(ctx, route, sessionId, { light = false, lightTimeoutMs = LIGHT_TIMEOUT_MS, hedgeMs = LIGHT_HEDGE_MS } = {}) {
  if (!BlockAssembler || !ctx.llm) throw new Error("Model capability unavailable: DSH model SDK is absent");
  /* One streamed call. ctx.llm.stream never throws for provider problems: a
     rate limit, transport error or our own timeout abort all arrive as an
     `error`/`aborted` finish chunk. Read it, so a 90s timeout is reported as a
     timeout (and not retried as if the model had merely answered empty). */
  const complete = async (...args) => {
    try { return await completeOnce(...args); }
    catch (error) {
      // The provider refused the level DSH sent: ask again once with the nearest level it names as accepted.
      if (!(await rememberRefusedEffort(ctx, error, args[3]))) throw error;
      return completeOnce(...args);
    }
  };
  const completeOnce = async (system, prompt, timeoutMs = 180000, externalSignal, maxTokens, task = "light", onChunk, correctionReasoning, selectedRoute, sink, cacheSessionId, directMaxTokens = false, images = undefined, contentParts = undefined, imageDetail = undefined) => {
    const started = performance.now();
    const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
    const signal = timeout ? (externalSignal ? AbortSignal.any([timeout, externalSignal]) : timeout) : (externalSignal ?? new AbortController().signal),
      chosen = selectedRoute || route();
    signal.throwIfAborted();
    if (!chosen) throw new Error("No model is available for generation");
    const userContent = await buildUserContent(ctx, prompt, images, contentParts, imageDetail);
    // The learner's generation level (Settings) applies to question work only:
    // 陪学 forces the lowest level and corrections / audio carry their own.
    const selected = light || correctionReasoning ? chosen : await effortRoute(ctx, chosen, signal);
    const effort = light && !correctionReasoning ? await lightEffort(ctx, selected.provider, selected.model, signal) : null;
    signal.throwIfAborted();
    let reasoningEffort = effort?.id ?? selected.reasoningEffort;
    if (correctionReasoning) {
      // A correction never inherits the parent chat's high reasoning setting.
      reasoningEffort = await correctionEffort(ctx, selected, correctionReasoning, signal);
      signal.throwIfAborted();
    }
    const refusal = reasoningEffort === undefined ? undefined : readRefusedEffort(refusedKey(selected, reasoningEffort));
    if (refusal !== undefined) reasoningEffort = refusal || undefined;
    const call = await ctx.llm.resolveCallConfig(
      {
        provider: selected.provider,
        model: selected.model,
        ...(reasoningEffort === undefined
          ? {}
          : { reasoningEffort: ReasoningEffortId(reasoningEffort) }),
        ...(sendsOutputCap({ maxTokens, thinkingOff: Boolean(effort?.off && refusal === undefined), correction: Boolean(correctionReasoning), task, direct: directMaxTokens }) ? { maxTokens } : {}),
      },
      signal,
    );
    const assembler = new BlockAssembler();
    const configured = performance.now();
    let firstChunk = null,
      firstText = null,
      outcome = "failed";
    try {
      for await (const chunk of ctx.llm.stream({
        ...call,
        system,
        messages: [
          createUserMessage({ content: userContent }),
        ],
        sessionId: directCacheSessionId(cacheSessionId, sessionId),
        signal,
      })) {
        if (firstChunk === null) {
          firstChunk = performance.now();
          onChunk?.();
        }
        if (firstText === null && chunk.type === "text-delta") firstText = performance.now();
        assembler.push(chunk);
        // What the model writes on the way, for the console's 实时输出 (lib/job-output.js): the answer's text, and only the size of its reasoning.
        if (sink) { if (chunk.type === "text-delta") sink.text?.(chunk.text); else if (chunk.type === "reasoning-delta") sink.reasoning?.(chunk.text.length); }
      }
      const finish = assembler.finish, timedOut = Boolean(timeout?.aborted);
      if (finish?.kind === "error" || finish?.kind === "aborted" || signal.aborted) {
        if (externalSignal?.aborted && !timedOut) outcome = "cancelled";
        throw Object.assign(streamFailure(finish, { timedOut, timeoutMs }), { modelFailure: true });
      }
      const text = assembler
        .blocks()
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      // Cut at the output cap before any answer (a model that thinks first): the same request is cut the same way, so it is not retried.
      if (!text.trim() && finish?.kind === "max-tokens")
        throw Object.assign(new Error("Model returned no text: it reached its output limit before answering"), { modelFailure: true, code: "MAX_TOKENS" });
      if (!text.trim()) throw Object.assign(new Error("Model returned no text"), { modelFailure: true });
      outcome = "ok";
      return text;
    } catch (error) {
      const timedOut = Boolean(timeout?.aborted);
      if (error && typeof error === "object" && !error.modelFailure && (timedOut || externalSignal?.aborted)) {
        if (externalSignal?.aborted && !timedOut) outcome = "cancelled";
        throw Object.assign(streamFailure(null, { timedOut, timeoutMs }), { modelFailure: true, cause: error });
      }
      if (error && typeof error === "object" && reasoningEffort !== undefined) Object.assign(error, { effortSent: { provider: selected.provider, model: selected.model, id: String(reasoningEffort) } });
      throw error;
    } finally {
      const ended = performance.now();
      // What the provider billed for this attempt, answered or not (WP27); a sink can never break the call.
      reportUsage(usageFromTokenUsage(assembler.usage), { calls: 1, task });
      if (light && outcome !== "cancelled" && ended - started >= 2000)
        console.warn(`[study-model] ${task} ${outcome}: config ${Math.round(configured - started)}ms, first chunk ${firstChunk === null ? "none" : Math.round(firstChunk - configured) + "ms"}, first text ${firstText === null ? "none" : Math.round(firstText - configured) + "ms"}, generation ${firstText === null ? 0 : Math.round(ended - firstText)}ms, total ${Math.round(ended - started)}ms`);
    }
  };
  const lightRouteOf = (options) => {
    const wanted = options?.lightRoute ?? options?.route;
    return wanted && hostOffersModel(ctx, wanted) !== false ? { provider: wanted.provider, model: wanted.model } : undefined;
  };
  // Direct calls bypass DSH's `agent/request-error` (`dsh-llm-retry`), so non-429 transient failures
  // (empty reply, server/5xx, transport, overloaded, stalled) retry here while 429 stays owned by batch backoff.
  const retryTransientDirect = (fn, signal, delays) => withModelRetry(fn, {
    ...(delays ? { delays } : {}),
    signal,
    skip: (error) => !!signal?.aborted || isRateLimitError(error),
  });
  const correct = (system, prompt, options) => complete(system, prompt, options.timeoutMs ?? lightTimeoutMs, options.signal, options.maxTokens, options.task, undefined, options.reasoningEffort || "low", lightRouteOf(options), undefined, options.cacheSessionId ?? options.jobId);
  const attachChild = (fn) => Object.assign(fn, { spawnCorrection: (system, prompt, options = {}) => {
    const selected = route();
    return runCorrectionAgent(ctx, selected, sessionId, system, prompt, options,
      () => complete(system, prompt, lightTimeoutMs, options.signal, options.maxOutputTokens || 4096, "live.correct.background", undefined, options.reasoningEffort || "low", selected, undefined, options.cacheSessionId ?? options.jobId));
  } });
  if (light)
    // A request that has not produced a single chunk after `hedgeMs` (default 35s; 15s when `hedge: true`)
    // may be stuck in the provider's queue; batch callers pass `hedge: false` to skip duplicate racing.
    // A caller that names a reasoning level (为你定制's batches, lib/coach-daily.js) gets that level instead of the lowest one the light path uses by default.
    return attachChild((system, prompt, options = {}) => {
      if (options.task?.startsWith("live.correct") || options.reasoningEffort) return correct(system, prompt, options);
      const cacheSessionId = options.cacheSessionId ?? options.jobId;
      const callLight = (signal, onChunk) => complete(system, prompt, options.timeoutMs ?? lightTimeoutMs, signal, options.maxTokens, options.task, onChunk, undefined, lightRouteOf(options), undefined, cacheSessionId, false, options.images, options.contentParts, options.imageDetail);
      if (options.hedge === false) return callLight(options.signal, undefined);
      const effectiveHedgeMs = options.hedge === true ? Math.min(hedgeMs, INTERACTIVE_LIGHT_HEDGE_MS) : hedgeMs;
      // A stop from the caller (a Job's signal) ends every attempt of the race, not only the one that has not started.
      return hedgeFirstChunk(
        (signal, onChunk) => callLight(options.signal ? AbortSignal.any([signal, options.signal]) : signal, onChunk),
        { hedgeMs: effectiveHedgeMs, signal: options.signal },
      );
    });
  const audio = async (system, prompt, execution) => {
    const lightChoice = execution.lightRoute && hostOffersModel(ctx, execution.lightRoute) !== false ? execution.lightRoute : null;
    const selected = lightChoice ? { provider: lightChoice.provider, model: lightChoice.model } : route();
    // The preference is a relative strength; the nearest level this model offers is used, and the task says which and why.
    const choice = await reasoningFor(ctx, selected, execution.reasoningEffort, execution.signal);
    execution.onEvent?.({ reasoningEffort: choice.id ?? "default", reasoningName: choice.name, reasoningApplied: choice.applied,
      ...(choice.reason ? { reasoningReason: choice.reason } : {}) });
    const cacheSessionId = execution.cacheSessionId ?? execution.jobId;
    const task = execution.task || "audio.text";
    const resolvedRoute = selected ? { provider: selected.provider, model: selected.model, ...(choice.id === undefined ? {} : { reasoningEffort: choice.id }) } : selected;
    const timeoutMs = execution.timeoutMs === 0 ? 0 : (execution.timeoutMs ?? GENERATION_TIMEOUT_MS);
    const directOnce = () => complete(system, prompt, timeoutMs, execution.signal, execution.maxTokens, task, undefined, undefined, resolvedRoute, { text: execution.onOutput, reasoning: execution.onReasoning }, cacheSessionId, true);
    if (execution.executionMode === "subagent") {
      // The task keeps which session the sub-agent runs under, so the panel can ask DSH to list it before opening it.
      const watched = execution.onEvent ? { ...execution, onEvent: (event) => execution.onEvent(event?.childId ? { ...event, parentId: parentOfChild(event.childId) } : event) } : execution;
      return runGenerationAgent(ctx, resolvedRoute, sessionId, system, prompt, watched, directOnce);
    }
    execution.signal?.throwIfAborted();
    if (!selected) throw new Error("No model is available for generation");
    assertHostModelRoute(ctx, selected);
    const label = execution.jobId ? `Study ${execution.jobId.slice(0, 8)} · ${execution.stage || task}` : (execution.stage || task);
    execution.onEvent?.({ status: "running", runtime: "direct", label });
    try {
      const result = await retryTransientDirect(directOnce, execution.signal, execution.retryDelays);
      execution.onEvent?.({ status: "complete", runtime: "direct", label });
      return result;
    } catch (error) {
      execution.onEvent?.({ status: "failed", runtime: "direct", label });
      throw error;
    }
  };
  /** A question-generation phase: direct by default (preserving stable prefix + synthetic job-scoped sessionId), with explicit subagent mode still supported. */
  const generation = async (stageSystem, stagePrompt, execution) => {
    // What the stages of a part share (their sources) leads the request, the stage's own system text behind it (lib/prompt-order.js stageRequest): the provider caches that start.
    const hasVisual = hasVisualPayload(execution);
    const { system, prompt } = hasVisual ? { system: stageSystem, prompt: stagePrompt } : stageRequest(stageSystem, stagePrompt);
    // The model the learner chose for this run (lib/job-model.js), else the host's; the session's level, then the stage's own (planning/review/writing/repair) when the learner set one for it (#218).
    const lightChoice = execution.lightRoute && hostOffersModel(ctx, execution.lightRoute) !== false ? execution.lightRoute : null;
    const base = lightChoice
      ? { provider: lightChoice.provider, model: lightChoice.model }
      : await routeOnModel(ctx, route(), execution.model, execution.signal);
    const staged = await stageEffortRoute(ctx, await effortRoute(ctx, base, execution.signal), execution.stage, execution.stageEffort, execution.signal);
    const selected = staged.route;
    if (selected?.reasoningEffort !== undefined || staged.choice) execution.onEvent?.({ reasoningEffort: String(selected?.reasoningEffort ?? "default"),
      ...(staged.choice ? { reasoning: staged.choice.preference, reasoningName: staged.choice.name, reasoningApplied: staged.choice.applied,
        ...(staged.choice.reason ? { reasoningReason: staged.choice.reason } : {}) } : {}) });
    const cacheSessionId = execution.cacheSessionId ?? execution.jobId;
    const directOnce = () => complete(system, prompt, execution.timeoutMs === 0 ? 0 : (execution.timeoutMs ?? GENERATION_TIMEOUT_MS), execution.signal, execution.maxTokens, execution.task, undefined, undefined, selected, { text: execution.onOutput, reasoning: execution.onReasoning }, cacheSessionId, false, execution.images, execution.contentParts, execution.imageDetail);
    if (execution.executionMode === "subagent" && !hasVisual) {
      return runGenerationAgent(ctx, selected, sessionId, system, prompt, execution, directOnce);
    }
    execution.signal?.throwIfAborted();
    if (!selected) throw new Error("No model is available for generation");
    assertHostModelRoute(ctx, selected);
    const label = `Study ${execution.jobId.slice(0, 8)} · ${execution.stage}`;
    execution.onEvent?.({ status: "running", runtime: "direct", label });
    try {
      const result = await retryTransientDirect(directOnce, execution.signal, execution.retryDelays);
      execution.onEvent?.({ status: "complete", runtime: "direct", label });
      return result;
    } catch (error) {
      execution.onEvent?.({ status: "failed", runtime: "direct", label });
      throw error;
    }
  };
  return attachChild((system, prompt, execution) => execution?.task === "gateway" || execution?.task === "assist"
    ? (() => {
        const isGateway = execution.task === "gateway";
        const timeoutMs = execution.timeoutMs ?? (isGateway ? 0 : 8 * 60 * 1000);
        const task = isGateway ? (execution.feature || "gateway") : "assist";
        const run = () => complete(system, prompt, timeoutMs, execution.signal, execution.maxTokens, task, undefined, undefined, execution.route, { text: execution.onOutput, reasoning: execution.onReasoning }, execution.cacheSessionId ?? execution.jobId, true, execution.images, execution.contentParts, execution.imageDetail);
        return execution.retryTransient ? retryTransientDirect(run, execution.signal, execution.retryDelays) : run();
      })()
    : execution?.resultOwner === "plugin" && execution.reasoningEffort ? audio(system, prompt, execution)
    : execution?.task?.startsWith("live.correct") ? correct(system, prompt, execution)
    // Only a question-generation phase carries a job id (its worker is labelled with it). A request with just a signal, such as the
    // answer about a selected passage, is one plain call: sending it to the generation worker failed on `execution.jobId.slice`.
    : execution?.jobId ? generation(system, prompt, execution)
    : complete(system, prompt, execution?.timeoutMs, execution?.signal, execution?.maxTokens, undefined, undefined, undefined, execution?.route, undefined, execution?.cacheSessionId ?? execution?.jobId, false, execution?.images, execution?.contentParts, execution?.imageDetail));
}
