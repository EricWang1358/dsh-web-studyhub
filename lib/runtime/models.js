import { validLanguage, languageSystem } from '../language.js';
import { withModelRetry } from '../model-retry.js';
import { modelDeclarations } from '../generation-limits.js';
import { localizeAppMessage } from '../application-messages.js';
import { omitLocalImagePayloads } from '../study-image-markdown.js';
import { stripFootnoteHtml } from '../footnote-html.js';

let defaultFetchPromise;
const loadDefaultFetch = () => (defaultFetchPromise ??= import('../gemini.js').then(
  m => m.defaultFetch,
  error => { defaultFetchPromise = null; throw error; },
));
const lazyDefaultFetch = async (url, init) => (await loadDefaultFetch())(url, init);

/** The host model a Job's gateway calls: the session route prepared like every other model call (UI language, local image and
 * footnote cleaning, localized stage) and its light lane (hedged, one transient retry). Never usage-recorded: the gateway books it. */
export function preparedModelHost(options = {}) {
  const host = options.jobModelHost;
  if (!host?.complete) return host && options.model !== undefined ? Object.freeze({ ...host, configuredModel: options.model }) : host;
  const { complete, light } = modelServices({ language: options.language, complete: options.complete ?? host.complete, completeLight: options.completeLight, light: options.light });
  return Object.freeze({ ...host, ...(options.model !== undefined ? { configuredModel: options.model } : {}), complete, light });
}

export function modelServices(options = {}) {
  const language = validLanguage(options.language) ? options.language : undefined;
  const execution = request => language === 'en' && request && typeof request === 'object'
    ? { ...request, ...(request.stage ? { stage: localizeAppMessage(request.stage, language) } : {}) } : request;
  const hasVisualPayload = request => Boolean(
    (Array.isArray(request?.images) && request.images.length > 0)
    || (Array.isArray(request?.contentParts) && request.contentParts.length > 0),
  );
  const prepared = (system, prompt, request) => {
    // A converted PDF's footnote HTML (lib/footnote-html.js) reaches the model as the footnote's words, never as tags.
    const clean = typeof prompt === 'string' ? stripFootnoteHtml(prompt) : prompt, text = omitLocalImagePayloads(clean);
    const note = text === clean || hasVisualPayload(request) ? '' : '\nLocal image bytes are omitted. Use only the surrounding text; do not infer or claim to see image contents.';
    return [languageSystem(system, language), typeof text === 'string' ? text + note : text];
  };
  const localized = model => model && Object.assign((system, prompt, ...args) => model(...prepared(system, prompt, args[0]), ...args.map(execution)), modelDeclarations(model),
    model.spawnCorrection ? { spawnCorrection: (system, prompt, request) => model.spawnCorrection(...prepared(system, prompt, request), execution(request)) } : {});
  const complete = localized(options.complete);
  const route = options.completeLight || (options.complete && Object.assign((system, prompt, request) => options.complete(system, prompt, request), modelDeclarations(options.complete),
    options.complete.spawnCorrection ? { spawnCorrection: options.complete.spawnCorrection } : {}));
  const light = localized(options.light || route);
  const httpFetch = options.httpFetch || options.fetch || lazyDefaultFetch;
  return { complete, light: light && Object.assign((system, prompt, request) => withModelRetry(() => light(system, prompt, request), { signal: request?.signal }), modelDeclarations(light),
    light.spawnCorrection ? { spawnCorrection: light.spawnCorrection } : {}),
  language, coach: !!options.coach, notify: typeof options.notify === 'function' ? options.notify : null,
  httpFetch, fetch: httpFetch, WebSocket: options.WebSocket || globalThis.WebSocket, audioSettings: options.audioSettings,
  tokenMeter: options.tokenMeter,
  webGemini: options.webGemini,
  // DSH's session query (`observeSession`): lets the jobs context read a finished sub-agent's final reply on demand (lib/session-reply.js).
  sessionQuery: options.sessionQuery,
  // Host port for retrieval providers (WP28): { tools(), call(), service() }; undefined where the host has none.
  retrieval: options.retrieval,
  // PDF conversion seam (tests and previews): { local, install, sleep, now, limits } standing in for the local MinerU, its installer, the clock and the windows.
  mineru: options.mineru,
  marker: options.marker,
  // The live class's local engine seam (tests and previews): { install, engine, timing } standing in for its installer and the installed engine.
  liveLocal: options.liveLocal,
  // The live class's system-audio loopback seam (tests and previews): { install, helper, spawn, startupTimeoutMs }.
  liveLoopback: options.liveLoopback,
  // Experimental Jev decision layer seam (tests and previews): { baseUrl, fetch, sleep, random, timeoutMs, maxRetries }.
  jev: options.jev,
  // Coverage runs (tests and previews): { roundLimit, roundTimeoutMs, fillRounds } standing in for the 30 questions of a round, the minutes one round may take and the retry rounds of a run (lib/coverage-run.js).
  coverage: options.coverage };
}
