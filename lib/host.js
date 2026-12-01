import { dshJobExecutor } from './jobs/executor.js';
import { resolveExamPrepSettings } from './exam-prep-settings.js';
import { createProviderResources } from './jobs/resources.js';
import { parseStoredJson } from "./util.js";
import { readFile, access } from "node:fs/promises";
import { join, isAbsolute } from "node:path";
import { atomicJson } from "./atomic-json.js";
import { StudyService } from "./service.js";
import { collectCommits } from "./runtime/commit-log.js";
import { logError } from "./runtime/diagnostic-log.js";
import { boardAction } from "./board.js";
import { MAX_REQUEST_BYTES } from "./documents.js";
import { resolveAudioImportPaths, scanAudioFiles } from "./audio-files.js";
import { stageFocusImages } from "./focus-image-stage.js";
import { currentDirectory } from "./working-directory.js";
import { scopeDiagramArgs } from "./skeleton-diagrams.js";
import { scopeCompanionArgs } from "./companion/companions.js";
import { createAssistService } from "./assist.js";
import { createPanelBridge } from "./panel-bridge.js";
import { createLibraryEventBus, LIBRARY_CHANGED_EVENT, readLibraryMeta, writeRefreshSignal } from "./runtime/library-watch.js";
import { installedContexts } from './runtime/lifecycle.js';
import { localizeAppMessage, localizeAppResponse } from './application-messages.js';
import { flagSampleSources, sampleAction, sampleStatusOf } from './sample-library.js';
import { hostService } from './host-service.js';
import { disposeIdleCoordinators } from './host-capabilities.js';
import { cleanEffortPreference, withEffortPreference, withEffortState, effortRoute, modelEfforts, describesModels } from './reasoning-effort.js';
import { modelKey } from './job-model.js';
import { libraryUsage, changesLibrary } from './library-usage.js';
import { ledgerSink, usageLedger } from './model-usage.js';
import { withUsageSink } from './usage-scope.js';
import { retrievalPort } from './retrieval-host.js';
import { createWebGeminiPort, hasWebGeminiToolsRegistry } from './runtime/web-gemini.js';
import { classifyRetrievalStatus, ensureExtensionPackage, extensionState, installExtension, uninstallExtension } from './retrieval-extension.js';
import { currentVersion } from './update-check.js';
import { hostFetch } from './http.js';
import { INDEX_TOOLS } from './retrieval-index.js';
import { readRetrievalSettings, saveRetrievalSettings } from './retrieval-settings.js';
import { installUpdate, pluginInstallSupport } from './update-install.js';
import {
  listNotebooks,
  publishNotebook,
  unpublishNotebook,
  searchNotebooks,
} from "./notebooks.js";

const BINDING_FILE = ".dsh-study-binding.json";
const SLOW_REQUEST_MS = 1000;
const MAX_RESTORE_REQUEST_BYTES = 64 * 1024 * 1024;
/* High-frequency local quiz/reader mutations whose callers already update local view state without an immediate full snapshot reload.
   Acknowledging the commits the action itself made prevents fs.watch from echoing our own write back over SSE as a redundant full-snapshot storm;
   a write by anyone else (CLI, agent, another request, a background job) is never acknowledged, so it still pushes, at the latest when the action ends. */
const QUIET_LOCAL_MUTATIONS = new Set([
  "review.reveal",
  "review.answer",
  "review.move",
  "review.draft.save",
  "review.highlights",
  "materials.reading.save",
  "materials.marks.save",
  "materials.marks.delete",
  "materials.annotation.save",
  "materials.annotation.delete",
]);
const hostServices = new WeakMap();

/** A workbench's transports and tools share one owner, distinct from sibling hosts. */
export function servicesForHost(owner, resourceConfig, runtimePilot = {}) {
  let services = hostServices.get(owner);
  if (services) return services;
  const assist = createAssistService(), bridge = createPanelBridge(), libraryEvents = createLibraryEventBus(), workOwner = Symbol('study host work');
  const runtimes = new Map(), sharedRuntimes = new Set();
  const audioGate = { limit: 1, active: new Set(), waiting: [] };
  const providerResources = createProviderResources({ ...resourceConfig, owner: workOwner, scopeId: 'audio.v1' });
  services = { assist, bridge, libraryEvents, workOwner, runtimes, sharedRuntimes, audioGate, providerResources, runtimePilot };
  hostServices.set(owner, services);
  owner.effect?.(() => async () => {
    const coordinators = disposeIdleCoordinators(owner);
    assist.dispose(); bridge.clear(); libraryEvents.dispose();
    const stopping = [providerResources.dispose(), coordinators, ...[...sharedRuntimes].map(runtime => runtime.cancelOwner(workOwner))];
    for (const runtime of runtimes.values()) stopping.push(runtime.dispose());
    sharedRuntimes.clear(); runtimes.clear(); hostServices.delete(owner);
    await Promise.allSettled(stopping);
  });
  return services;
}

/** The session workspace itself when it already holds a library, else a folder inside it. */
export async function workspaceLibrary(cwd) {
  try {
    await access(join(cwd, "study-workspace.json"));
    return cwd;
  } catch {
    return join(cwd, ".dsh-study");
  }
}
function selection(value) {
  if (!value?.provider || !value?.model) return undefined;
  return {
    provider: String(value.provider),
    model: String(value.model),
    ...(value.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: String(value.reasoningEffort) }),
  };
}
/** What 「跟随当前会话」 follows: the conversation's own model and level (null when the session sets none), or undefined when it has no model. */
export function sessionFollow(route) {
  const picked = selection(route);
  return picked ? { provider: picked.provider, model: picked.model, reasoningEffort: picked.reasoningEffort || null } : undefined;
}
function defaultModel(ctx) {
  try { return selection(ctx?.get?.('agentDefaultModel')?.currentSelection?.()); }
  catch { return undefined; }
}
function logModel(session) {
  if (typeof session?.eventAt === "function" && Number(session.seq) > 0) {
    const used = [];
    for (let seq = Number(session.seq) - 1; seq >= 0; seq--) {
      const event = session.eventAt(seq);
      if (event?.type === 'request/header') {
        const route = selection(event.data?.header?.config);
        if (route) used.push(route);
      }
      if (event?.type === 'model/selection') {
        const pending = selection(event.data);
        // Official modelSelection semantics: another request may still be
        // using the old route. Only a matching use consumes the pending one.
        return pending && !used.some(route => JSON.stringify(route) === JSON.stringify(pending)) ? pending : used[0];
      }
    }
    if (used.length) return used[0];
  }
  return selection(session?.requestHeader?.()?.config);
}
/** Read the same next-model projection as the composer, without replaying it. */
export function sessionModel(ctx, session) {
  if (session) {
    const projected = ctx.get?.('sessionProjections')?.snapshot?.(session, ['modelSelection'])?.values?.modelSelection;
    if (projected !== undefined) return selection(projected.next) || defaultModel(ctx);
  }
  return logModel(session) || defaultModel(ctx);
}
const storedModelCache = new WeakMap();
/** Cold panels keep the saved session's selection without activating its Agent. */
export async function sessionModelFor(ctx, sessionId, session = ctx.sessions?.get(sessionId)) {
  if (session) return sessionModel(ctx, session);
  const query = ctx.get?.('sessionQuery');
  if (!query?.observeSession) return defaultModel(ctx);
  const persistence = ctx.get?.('sessionPersistence');
  const stored = await persistence?.stat?.(sessionId);
  let cache = storedModelCache.get(ctx);
  if (!cache) storedModelCache.set(ctx, cache = new Map());
  const before = cache.get(sessionId);
  if (stored?.revision !== undefined && before?.revision === stored.revision && before.query === query && before.persistence === persistence)
    return before.value || defaultModel(ctx);
  // An observation is not a Session, so snapshot(observation) is invalid.
  // The official reader reuses prepared sessions and their projection cache.
  const observed = await query.observeSession(sessionId, { projectionMode: 'all' });
  try {
    const projected = observed.projections?.values?.modelSelection;
    const events = projected === undefined ? observed.events : undefined;
    const value = projected === undefined
      ? logModel({ seq: events?.length || 0, eventAt: index => events[index] })
      : selection(projected.next);
    const revision = observed.revision ?? stored?.revision;
    if (revision !== undefined) cache.set(sessionId, { revision, query, persistence, value });
    return value || defaultModel(ctx);
  } finally { observed[Symbol.dispose]?.(); }
}
/* ── Model readiness (plan contract C3) ─────────────────────────────────
   A selected route is ready when this DSH host can serve it as it stands:
   the provider has a registered adapter (ctx.llm.listProviders) and the
   credential its provider profile names is stored. That is the join DSH 0.2's
   own Models page makes (dsh-client-ui-settings-models `providerUsable`):
   configurable-provider directory (ctx.llm.listConfigurableProviders) ->
   the profile's `apiKeyEnv` in the redacted settings forms
   (ctx.settings.describe) -> ctx.credentials.describe(ref). No secret value
   is read and no model is called. A host that cannot answer reports
   `unknown` and stays permissive, as before this check existed. */
const SETTINGS_TTL_MS = 2000, ACCOUNT_LOOKUP_MS = 3000;
const CREDENTIAL_REF = /^[A-Za-z_][A-Za-z0-9_]*$/;
const describedSettings = new WeakMap();
/** Settings forms serialize every plugin schema; one read serves a polling burst. */
function settingsSections(settings) {
  const cached = describedSettings.get(settings);
  if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) return cached.sections;
  const sections = settings.describe({ redactSecrets: true });
  describedSettings.set(settings, { at: Date.now(), sections });
  return sections;
}
/**
 * Whether a model takes images (#488, the picture of a page): true or false when the host declares it (ctx.llm.resolveModelInfo, what its own attachment check reads: a model
 * with no declared image input refuses the whole message), undefined when it cannot say. Asks no model.
 */
export async function modelTakesImages(ctx, { provider, model } = {}) {
  const llm = hostService(ctx, 'llm');
  if (!provider || !model || typeof llm?.resolveModelInfo !== 'function') return undefined;
  try {
    const inputs = (await within(Promise.resolve(llm.resolveModelInfo(provider, model)), CATALOG_LOOKUP_MS))?.inputModalities;
    return Array.isArray(inputs) ? inputs.includes('image') : undefined;
  } catch { return undefined; }
}
/** `work`, or undefined once `ms` pass; the timer never outlives the race. */
function within(work, ms) {
  let timer;
  return Promise.race([work, new Promise(done => { timer = setTimeout(done, ms); })]).finally(() => clearTimeout(timer));
}
const CATALOG_TTL_MS = 60000, CATALOG_LOOKUP_MS = 1500;
const catalogs = new WeakMap();
/** The name DSH's model picker shows (e.g. DeepSeek-V41-Flash), else the route's model id. */
async function catalogName(llm, provider, model) {
  let byProvider = catalogs.get(llm);
  if (!byProvider) catalogs.set(llm, byProvider = new Map());
  let entry = byProvider.get(provider);
  if (!entry || Date.now() - entry.at > CATALOG_TTL_MS) {
    // A slow or failing catalog is remembered too, so polling never waits on it twice.
    entry = { at: Date.now(), models: within(Promise.resolve().then(() => llm.listModels?.(provider)), CATALOG_LOOKUP_MS).catch(() => undefined) };
    byProvider.set(provider, entry);
  }
  const models = await entry.models;
  const found = Array.isArray(models) ? models.find(item => item?.id === model) : undefined;
  return typeof found?.name === 'string' && found.name.trim() ? found.name : model;
}
/** true / false, or undefined when this host cannot tell. */
async function credentialReady(ctx, llm, provider) {
  // The account route signs in instead of storing a key; its catalog is empty while signed out.
  if (provider === 'deepseek-account') {
    const models = await within(Promise.resolve(llm.listModels?.(provider)), ACCOUNT_LOOKUP_MS);
    return Array.isArray(models) ? models.length > 0 : undefined;
  }
  const entry = llm.listConfigurableProviders?.().find(item => item.provider === provider);
  if (!entry) return true; // A live route without a settings address owes no key.
  const settings = hostService(ctx, 'settings');
  if (typeof settings?.describe !== 'function') return undefined;
  let profile = settingsSections(settings).find(section => section.ns === entry.settingsNs)?.value;
  for (const key of entry.settingsPath || []) profile = profile?.[key];
  const ref = profile?.apiKeyEnv;
  // A profile naming no reference authenticates through the provider's own path.
  if (typeof ref !== 'string' || !CREDENTIAL_REF.test(ref)) return true;
  const credentials = hostService(ctx, 'credentials');
  if (typeof credentials?.describe !== 'function') return undefined;
  return (await credentials.describe(ref))?.configured === true;
}
/**
 * Whether the resolved model route can run study model work right now.
 * @returns {Promise<{ready: boolean, reason: 'ok'|'no-route'|'no-credential'|'unknown', label: string, provider: string, model: string}>}
 */
/** What a host without a model registry (the preview, older hosts) can say about a route. */
export function unverifiedModelStatus(route) {
  const provider = route?.provider ? String(route.provider) : '', model = route?.model ? String(route.model) : '';
  if (!provider || !model) return { ready: false, reason: 'no-route', label: '', provider: '', model: '' };
  return { ready: true, reason: 'unknown', label: `${provider} · ${model}`, provider, model };
}
export async function modelStatus(ctx, route) {
  const unverified = unverifiedModelStatus(route);
  if (unverified.reason === 'no-route') return unverified;
  const { provider, model } = unverified;
  const status = (reason, name = provider, shown = model) =>
    ({ ready: reason === 'ok' || reason === 'unknown', reason, label: `${name} · ${shown}`, provider, model });
  const llm = hostService(ctx, 'llm');
  if (typeof llm?.listProviders !== 'function') return unverified;
  let registered;
  try { registered = llm.listProviders().find(item => item.id === provider); }
  catch { return status('unknown'); }
  if (!registered) return status('no-route');
  const name = registered.name || provider, shown = await catalogName(llm, provider, model);
  try {
    const ready = await credentialReady(ctx, llm, provider);
    return status(ready === undefined ? 'unknown' : ready ? 'ok' : 'no-credential', name, shown);
  } catch { return status('unknown', name, shown); }
}
/** The model status with the conversation's route on it as `session` (left off when the conversation has no model). */
export function withSession(status, route) {
  const session = sessionFollow(route);
  return session ? { ...status, session } : status;
}
/** A snapshot is model-ready only when its service can call models and the route is ready. */
export function withModelStatus(snapshot, status) {
  const capable = !!snapshot.modelReady;
  const model = capable || !status.ready ? status : { ...status, ready: false, reason: 'unknown' };
  snapshot.model = model;
  snapshot.modelReady = model.ready;
  return snapshot;
}
export async function binding(cwd, config = {}, followed) {
  let saved = {};
  if (config.ignoreBindingFile !== true) {
    try {
      saved = parseStoredJson(await readFile(join(cwd, BINDING_FILE), "utf8"));
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  const workspaceRoot = await workspaceLibrary(cwd),
    // The saved reasoningEffort is the learner's preference, not a route's own level.
    savedRoute = selection({ provider: saved.provider, model: saved.model }),
    custom = savedRoute || selection(config),
    reasoningEffort = cleanEffortPreference(saved.reasoningEffort ?? config.reasoningEffort);
  return {
    root: saved.root || config.libraryRoot || workspaceRoot,
    rootSource: saved.root ? "custom" : config.libraryRoot ? "config" : "workspace",
    workspaceRoot,
    provider: custom?.provider || "",
    model: custom?.model || "",
    modelSource: savedRoute ? "custom" : custom ? "config" : "session",
    // Generation preference for the model's reasoning level ('' = follow the session / model default).
    reasoningEffort,
    route: withEffortPreference(custom || followed || null, reasoningEffort),
  };
}
/* Plan contract C3 `host`: the DSH plugin can hand a prompt to the session's
   composer; background agent tasks and a landing shell are not wired yet. */
export const PLUGIN_HOST = Object.freeze({ edition: 'plugin', chat: true, agentTasks: false, landing: false });
async function sessionBinding(ctx, config, cwd, sessionId, session, capabilities = PLUGIN_HOST) {
  const value = await binding(cwd, config);
  if (!value.route) value.route = withEffortPreference(await sessionModelFor(ctx, sessionId, session) || null, value.reasoningEffort);
  // `model` stays the custom model id that Settings saves back through binding.set.
  value.modelStatus = await modelStatus(ctx, value.route);
  await withEffortState(ctx, value);
  value.host = { ...capabilities };
  return value;
}
/** Empty root follows the workspace; empty provider/model follows the session model. */
export async function saveBinding(cwd, args = {}) {
  const root = typeof args.root === "string" ? args.root.trim() : "";
  if (root && !isAbsolute(root))
    throw new Error("Choose an absolute library directory");
  const provider = String(args.provider || "").trim(),
    model = String(args.model || "").trim();
  if (!provider !== !model)
    throw new Error("Choose both a provider and a model, or follow the session model");
  // An omitted level keeps the saved one, so callers that only move root or model never wipe it.
  const given = args.reasoningEffort;
  if (given !== undefined && given !== null && typeof given !== "string" && typeof given !== "number")
    throw new Error("Reasoning effort must be a level id, or empty to follow the session");
  let reasoningEffort = cleanEffortPreference(given);
  if (given === undefined) {
    try { reasoningEffort = cleanEffortPreference(parseStoredJson(await readFile(join(cwd, BINDING_FILE), "utf8")).reasoningEffort); }
    catch (e) { if (e.code !== "ENOENT") throw e; }
  }
  const value = { root, provider, model, reasoningEffort };
  await atomicJson(join(cwd, BINDING_FILE), value, { space: 2, trailingNewline: true, ensureDir: true, sync: true });
  return value;
}
/**
 * Tool outputs must be lossless JSON: no undefined, NaN, -0 or class
 * instances. A JSON round-trip drops undefined fields and normalizes the rest.
 */
export const jsonSafe = (value) =>
  value === undefined ? null : JSON.parse(JSON.stringify(value));
// A session's cwd is fixed in its immutable header, so one lookup per session
// is enough. Keyed per host context so separate hosts never share entries.
const workspaceCache = new WeakMap();
export async function workspaceFor(ctx, sessionId) {
  if (typeof sessionId !== "string" || !sessionId || sessionId.length > 200)
    throw new Error("A session id is required");
  const session = ctx.sessions.get(sessionId);
  if (session?.header?.cwd) return session.header.cwd;
  let cache = workspaceCache.get(ctx);
  if (!cache) workspaceCache.set(ctx, (cache = new Map()));
  if (!cache.has(sessionId)) {
    const lookup = resolveStoredWorkspace(ctx, sessionId);
    cache.set(sessionId, lookup);
    // Failures are not remembered; a session created later can still resolve.
    lookup.then((cwd) => cwd || cache.delete(sessionId), () => cache.delete(sessionId));
  }
  const cwd = await cache.get(sessionId);
  if (cwd) return cwd;
  throw new Error("Session workspace is unavailable");
}
/**
 * A session that is not live: read only its stored header. observeSession
 * would read and replay the whole event log just to learn the cwd, which is
 * what made opening the study tab on a long conversation take seconds.
 */
async function resolveStoredWorkspace(ctx, sessionId) {
  const persistence = ctx.get?.("sessionPersistence");
  if (persistence?.stat) {
    const stored = await persistence.stat(sessionId).catch(() => undefined);
    if (stored?.header?.cwd) return stored.header.cwd;
  }
  const query = ctx.get?.("sessionQuery");
  if (query?.observeSession) {
    const observed = await query.observeSession(sessionId, {
      projectionMode: "none",
    });
    try {
      if (observed?.header?.cwd) return observed.header.cwd;
    } finally {
      observed?.[Symbol.dispose]?.();
    }
  }
  return "";
}
/** Bind a workspace to a StudyService whose model route is resolved at call time. */
export async function serviceFor(ctx, config, cwd, session, makeComplete, id, notify, owner = ctx) {
  const b = await binding(cwd, config);
  const fixed = b.route;
  const followed = fixed ? undefined : await sessionModelFor(ctx, id, session);
  const route = () => {
    const live = ctx.sessions?.get(id) || session;
    return withEffortPreference(fixed || (live ? sessionModel(ctx, live) : followed), b.reasoningEffort);
  };
  const available = makeComplete && route();
  let core;
  try { core = ctx.get?.('studyRuntime'); } catch { /* Legacy hosts have no capability contribution yet. */ }
  const installed = core?.contextIds?.();
  const contexts = config.modular ? installed || [] : config.contexts || installed;
  const owned = servicesForHost(owner);
  const sameContexts = !contexts || JSON.stringify([...contexts].sort()) === JSON.stringify([...(installed || [])].sort());
  let runtime = sameContexts ? core?.runtimeForLibrary?.(b.root) : undefined;
  if (runtime) owned.sharedRuntimes.add(runtime);
  const key = JSON.stringify([b.root, contexts ? [...contexts].sort() : null]);
  runtime ||= owned.runtimes.get(key);
  const complete = available ? makeComplete(route, id) : undefined;
  const webGemini = config.disableWebGemini ? undefined : createWebGeminiPort(ctx);
  const service = new StudyService(b.root, {
    runtime,
    workOwner: owned.workOwner,
    jobExecutor: dshJobExecutor(owner, (() => { try { return ctx.get?.('agents')?.get(id); } catch { return undefined; } })()),
    audioGate: owned.audioGate,
    runtimePilot: owned.runtimePilot,
    providerResources: owned.providerResources,
    complete,
    jobModelHost: (complete || (!config.disableWebGemini && hasWebGeminiToolsRegistry(ctx))) ? { ctx, route, sessionId: id, complete, webGemini } : undefined,
    webGemini,
    completeLight: available ? makeComplete(route, id, { light: true }) : undefined,
    tokenMeter: (() => { try { return ctx.get?.('tokenMeter') || undefined; } catch { return undefined; } })(),
    sessionQuery: (() => { try { return ctx.get?.('sessionQuery') || undefined; } catch { return undefined; } })(),
    // Previews and tests only: a smaller round of a coverage run and a shorter time per round ({ roundLimit, roundTimeoutMs, fillRounds }, lib/coverage-run.js). A host has none.
    coverage: (() => { try { return ctx.get?.('studyCoverage') || undefined; } catch { return undefined; } })(),
    coach: true,
    notify,
    // Retrieval providers for large textbooks: DSH's MCP tools and the studyRetrieval service (WP28).
    retrieval: retrievalPort(ctx),
    ...(Array.isArray(contexts) ? { contexts } : {}),
  });
  if (!runtime) {
    owned.runtimes.set(key, service.runtime);
    if (owned.runtimes.size > 8) {
      for (const [oldKey, oldRuntime] of owned.runtimes) {
        if (owned.runtimes.size <= 8) break;
        if (oldKey === key) continue;
        const busy = [...(oldRuntime.work?.jobs?.values?.() || [])].some(j => ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(j.status));
        if (!busy) { owned.runtimes.delete(oldKey); void oldRuntime.dispose().catch(() => {}); }
      }
    }
  } else if (owned.runtimes.has(key)) {
    owned.runtimes.delete(key);
    owned.runtimes.set(key, runtime);
  }
  if (!owned.sharedRuntimes.has(service.runtime)) core?.trackRequestRuntime?.(service.runtime, owner);
  return service;
}
/** One-click upgrade: only the release the cached check found, never an address from the panel.
 *  Expected refusals answer { status: 'failed', code } so the panel can explain them in its language. */
async function installPluginUpdate(ctx, service, args = {}) {
  const support = pluginInstallSupport(ctx);
  const view = await service.call("update.check", {});
  if (typeof args.version !== "string" || args.version !== view.latest) return { status: "failed", code: "UPDATE_STALE" };
  if (!support.available) return { status: "failed", code: "UPDATE_NO_INSTALLER" };
  if (view.upgradeAvailable === false) return { status: "failed", code: "UPDATE_UNAVAILABLE" };
  const active = [...(service.runtime.work?.jobs?.values() || [])].filter((job) => ["running", "queued", "cancelling"].includes(job.status));
  try {
    // A search extension whose installer file went missing would make this install fail too; put the file back first.
    await ensureExtensionPackage({ manager: ctx.get?.("pluginManager"), httpFetch: hostFetch });
    return await installUpdate({ view, // The package is binary: the platform fetch, not the text-only long-request helper.
      manager: ctx.get?.("pluginManager"), httpFetch: hostFetch, desktop: support.desktop,
      activeJobs: active.length, confirmJobs: args.confirmJobs === true,
      cancelJobs: () => service.call("job.cancel", { all: true }).catch(() => {}) });
  } catch (error) {
    if (!String(error?.code || "").startsWith("UPDATE_")) throw error;
    console.warn(`[study-workspace] update.install ${error.code}: ${error.message}`);
    return { status: "failed", code: error.code, ...(error.kind ? { kind: error.kind } : {}),
      ...(error.detail ? { detail: error.detail } : {}),
      ...(Number.isInteger(error.status) ? { httpStatus: error.status } : {}),
      ...(error.savedBytes > 0 ? { savedBytes: error.savedBytes } : {}) };
  }
}
export function createHostHandler(ctx, config = {}, makeComplete, { owner = ctx, assist, bridge, libraryEvents = null, capabilities = PLUGIN_HOST } = {}) {
  const owned = servicesForHost(owner);
  if (assist && assist !== owned.assist) owner.effect?.(() => () => assist.dispose());
  assist ||= owned.assist;
  bridge ||= owned.bridge;
  const activeLibraryEvents = libraryEvents || owned.libraryEvents;
  return async function handle(_endpoint, request) {
    try {
      if (_endpoint !== "call") throw new Error("Unknown endpoint");
      const started = Date.now();
      const cwd = await workspaceFor(ctx, request?.sessionId),
        session = ctx.sessions.get(request.sessionId),
        action = request.action,
        args = request.args || {};
      const resolved = Date.now();
      // Slow panel requests name the phase, so a slow load can be traced from the host log.
      const traced = async (value) => {
        const total = Date.now() - started;
        if (total > SLOW_REQUEST_MS)
          console.warn(`[study-workspace] ${action} took ${total}ms (session workspace ${resolved - started}ms, action ${total - (resolved - started)}ms)`);
        return value;
      };
      if (action === "panel.intent.next")
        return traced({ ok: true, value: { intent: bridge.takePanelIntent(request.sessionId) } });
      if (action === "panel.visible")
        return traced({ ok: true, value: { current: bridge.setPanelVisible(request.sessionId,
          args.placement, args.run || null, Date.now(), args.sequence, args) } });
      if (action === "chat.model.images")
        return traced({ ok: true, value: { takes: await modelTakesImages(ctx, args) ?? null } });
      if (action === "panel.ack")
        return traced({ ok: true, value: bridge.ackPanelIntent(request.sessionId, args) });
      if (action.startsWith("board."))
        return traced({ ok: true, value: await boardAction(action, args, cwd, async () => (await binding(cwd, config)).root) });
      // Audio in the session workspace, for the picker in the add-source form (like @ in the composer).
      if (action === "audio.files")
        return traced({ ok: true, value: await scanAudioFiles(await currentDirectory(ctx, request.sessionId, cwd), args) });
      if (action === "focus.images.stage")
        return traced({ ok: true, value: await stageFocusImages(await currentDirectory(ctx, request.sessionId, cwd), args) });
      if (action.startsWith("notebook.")) {
        const root = (await binding(cwd, config)).root;
        if (action === "notebook.publish") await publishNotebook(cwd, root);
        else if (action === "notebook.unpublish") await unpublishNotebook(root);
        else if (action === "notebook.search")
          return { ok: true, value: await searchNotebooks(args?.query) };
        else if (action !== "notebook.list")
          throw new Error(`Unknown action: ${action}`);
        return traced({ ok: true, value: await listNotebooks(root) });
      }
      // Disk use of the bound library, counted in the background and cached per library (WP16).
      if (action === "library.usage")
        return traced({ ok: true, value: await libraryUsage.usage((await binding(cwd, config)).root, { force: args.force === true }) });
      // Lightweight manifest stat/revision check (single stat when unchanged; never reads shards).
      if (action === "library.revision") {
        const root = (await binding(cwd, config)).root;
        const meta = await readLibraryMeta(root, { includeRevision: true });
        return traced({ ok: true, value: { root: meta.root, revision: meta.revision, stamp: meta.stamp } });
      }
      // Explicit UI refresh trigger for external agents / CLI / tools; broadcasts immediately in-process and signals disk watchers.
      if (action === "library.notifyChanged" || action === "ui.refresh") {
        const root = (await binding(cwd, config)).root;
        const source = typeof args?.source === "string" && args.source.trim() ? args.source.trim() : "host";
        const reason = typeof args?.reason === "string" && args.reason.trim() ? args.reason.trim() : "explicit";
        const meta = await readLibraryMeta(root, { includeRevision: true });
        owned.libraryEvents.publish(root, {
          revision: meta.revision,
          stamp: meta.stamp,
          reason,
          ...(Array.isArray(args?.changedAreas) ? { changedAreas: args.changedAreas } : {}),
        });
        if (args?.broadcastDisk === true) {
          await writeRefreshSignal(root, { source, reason }).catch(() => {});
        }
        return traced({ ok: true, value: { ok: true, notified: true, root: meta.root, revision: meta.revision, stamp: meta.stamp } });
      }
      // Event-driven long-poll wait backed by fs.watch (zero polling while idle). Intentionally bypasses SLOW_REQUEST_MS warning.
      if (action === "library.events.wait") {
        const root = (await binding(cwd, config)).root;
        const value = await owned.libraryEvents.waitForChange(root, {
          sinceStamp: typeof args?.sinceStamp === "string" ? args.sinceStamp : null,
          sinceRevision: Number.isSafeInteger(args?.sinceRevision) ? args.sinceRevision : null,
          timeoutMs: args?.timeoutMs,
        });
        return { ok: true, value };
      }
      if (action === "binding.get")
        return traced({
          ok: true,
          value: await sessionBinding(ctx, config, cwd, request.sessionId, session, capabilities),
        });
      if (action === "binding.set") {
        await saveBinding(cwd, args);
        return {
          ok: true,
          value: await sessionBinding(ctx, config, cwd, request.sessionId, session, capabilities),
        };
      }
      // The levels one model offers, as the host reports them (lowest first), for the 即时控制 of a run that chose that model (lib/job-model.js);
      // null when this host cannot describe models. No model is called and nothing is saved.
      if (action === "model.efforts") {
        if (!modelKey(args)) throw new Error("model.efforts needs a provider and a model");
        return traced({ ok: true, value: { options: describesModels(ctx) ? await modelEfforts(ctx, args.provider, args.model) : null } });
      }
      if (action === "webGemini.status")
        return traced({ ok: true, value: await createWebGeminiPort(ctx).status() });
      if (action === "webGemini.set")
        return traced({ ok: true, value: await createWebGeminiPort(ctx).set(args) });
      if (action === "webGemini.test")
        return traced({ ok: true, value: await createWebGeminiPort(ctx).test(args) });
      const service = await serviceFor(
        ctx,
        config,
        cwd,
        session,
        makeComplete,
        request.sessionId,
        undefined,
        owner,
      );
      /* The host selects a native child or a direct background model call;
         both return bounded output for the service to validate and save. */
      if (action === "assist.start") {
        // The learner's generation level also applies to "improve this question".
        const assistRoute = async () => {
          const bound = await binding(cwd, config);
          return bound.route || withEffortPreference(await sessionModelFor(ctx, request.sessionId, session), bound.reasoningEffort);
        };
        const { deck, card } = await service.call("card.locate", args);
        let assessment = null;
        // Grading may target a submitted exam paper, whose questions are no longer on screen.
        if (args.runId && args.mode !== "grade") {
          const run = await service.call("review.get", { runId: args.runId });
          if (run.card?.id !== card.id || run.deckId !== deck.id)
            throw new Error("当前题已切换，请重新打开帮助面板");
          if (run.feedback) assessment = {
            selected: run.feedback.selected || [], correct: run.feedback.correct,
            grade: run.feedback.grade,
            ...(run.feedback.answers ? { answers: run.feedback.answers } : {}),
          };
        }
        const resolvedRoute = await effortRoute(ctx, await assistRoute(), undefined);
        return traced({
          ok: true,
          value: await withUsageSink(
            { key: 'ledger', sink: ledgerSink(usageLedger(service.store.root)) },
            () => assist.startAssist(ctx, {
              service,
              root: service.store.root,
              sessionId: request.sessionId,
              mode: args.mode,
              ref: { deckId: deck.id, cardId: card.id },
              // Rubric grading (WP12) commits into the run the answer was written in.
              ...(typeof args.runId === "string" ? { runId: args.runId } : {}),
              text: args.mode === "grade" ? String(args.text ?? "") : String(args.text ?? "").trim(),
              helpChoices: args.helpChoices,
              ...(args.derive && typeof args.derive === "object" ? { derive: { relation: args.derive.relation, followupId: args.derive.followupId } } : {}),
              ...(args.terms !== undefined ? { terms: args.terms } : {}),
              language: args.uiLanguage,
              assessment,
              card,
              deckTitle: deck.title,
              route: resolvedRoute,
            }),
            { feature: args.mode === 'grade' ? 'case' : 'coach' },
          ),
        });
      }
      // WP15: the release check is shared core; installing goes through DSH's plugin manager.
      if (action === "update.check")
        return traced({ ok: true, value: { ...await service.call("update.check", args), install: pluginInstallSupport(ctx) } });
      if (action === "update.install")
        return traced({ ok: true, value: await installPluginUpdate(ctx, service, args) });
      // Plan C6: the sample course is built and removed through this library's own operations.
      if (action.startsWith("sample."))
        return traced({ ok: true, value: await sampleAction({ call: (name, input) => service.call(name, input), store: service.store,
          has: (name) => service.runtime.hasAction(name) }, action, { language: args.language || args.uiLanguage }) });
      // WP28b: the search extension is a companion bundle installed (and removed) through DSH's plugin manager.
      if (action === "retrieval.extension.install" || action === "retrieval.extension.uninstall") {
        const manager = ctx.get?.("pluginManager");
        try {
          if (action === "retrieval.extension.install")
            return traced({ ok: true, value: await installExtension({ manager, version: currentVersion(), httpFetch: hostFetch, approvedBuilds: args.approvedBuilds }) });
          const value = await uninstallExtension({ manager });
          // A removed extension is no longer the provider that was chosen.
          const settings = await readRetrievalSettings();
          if (settings.provider === `mcp:${INDEX_TOOLS.query}`) await saveRetrievalSettings({ ...settings, provider: "builtin" });
          return traced({ ok: true, value });
        } catch (error) {
          if (/^EXTENSION_/.test(error?.code || "")) error.code = error.code.toLowerCase().replaceAll("_", "-");
          throw error;
        }
      }
      // A path from the conversation may be quoted, @-mentioned or relative to the workspace.
      if (config.modular && !service.runtime.hasAction(action)) throw new Error(`Capability unavailable: ${action}`);
      const contexts = action === 'snapshot' ? (config.modular
        ? installedContexts(ctx) || [] : service.runtime.describe().map(context => context.id)).sort() : null;
      // A key stored in DSH's Models page must refresh an otherwise unchanged snapshot.
      // The conversation's route, apart from the saved one: it is what 「跟随当前会话」 follows, and a change of it refreshes the snapshot.
      const followed = action === 'snapshot' ? await sessionModelFor(ctx, request.sessionId, session) : undefined;
      const model = action === 'snapshot' ? withSession(await modelStatus(ctx, (await binding(cwd, config)).route || followed), followed) : null;
      const quietCandidate = QUIET_LOCAL_MUTATIONS.has(action);
      const releaseQuiet = quietCandidate ? activeLibraryEvents?.beginQuietWrite?.(service.store.root) : null;
      let value, commits = [];
      try {
        const call = async () => Promise.resolve(service.call(action, action === 'snapshot'
          ? { ...args, hostState: JSON.stringify([assist.assistView(service.store.root).tasks, contexts, model]) }
          : action === "audio.import" ? resolveAudioImportPaths(await currentDirectory(ctx, request.sessionId, cwd), args)
            // Only an attach or companion file/build action reads a path, so only those look up the folder (a cold session costs a header stat).
            : action === "skeleton.diagram.attach" ? scopeDiagramArgs(action, args, await currentDirectory(ctx, request.sessionId, cwd), cwd)
            : (action.startsWith("companion.") || action === "generation.companion.build") ? scopeCompanionArgs(action, args, await currentDirectory(ctx, request.sessionId, cwd), cwd, { fromPanel: true }) : args))
          // Whatever it did to the files, the cached disk-use answer no longer holds.
          .finally(() => { if (changesLibrary(action)) libraryUsage.invalidate(service.store.root); });
        if (quietCandidate) ({ value, commits } = await collectCommits(call));
        else value = await call();
        // The search extension's install state rides along with the retrieval status (WP28b), and tells an extension whose server did not start from a provider that is gone.
        if (action === "retrieval.status" && value && typeof value === "object") classifyRetrievalStatus(value, await extensionState(ctx, currentVersion()));
        // The panel polls the snapshot; assist tasks ride along with it. A partial answer (only the clock moved, lib/snapshot-time.js) leaves them as the panel holds them:
        // assist tasks, contexts and the model are in the fingerprint, and features and the sample read the library, which did not change.
        if (action === "snapshot" && value && typeof value === "object" && !value.unchanged && !value.partial) {
          value.assist = localizeAppResponse({ assist: assist.assistView(service.store.root).tasks }, action, args.uiLanguage).assist;
          value.contexts = contexts;
          // Whether a page exists at all; the page reads it from `features`, never from the config. 备考补习 is on unless the learner turned it off in Settings; the host's switch forces it on.
          const examBlueprintByHost = servicesForHost(owner).runtimePilot?.examBlueprint === true;
          value.features = { examBlueprint: examBlueprintByHost || resolveExamPrepSettings(value.settings?.examPrep).enabled, examBlueprintByHost };
          withModelStatus(value, model);
          const library = await service.store.read();
          value.sample = sampleStatusOf(library);
          if (Array.isArray(value.sources)) value.sources = flagSampleSources(value.sources, library);
        }
        if (quietCandidate && !(action === "review.answer" && value?.complete === true))
          activeLibraryEvents?.acknowledgeWrite?.(service.store.root, commits);
      } finally {
        releaseQuiet?.();
      }
      return traced({ ok: true, value });
    } catch (e) {
      const code = /^[a-z][a-z-]*$/.test(e?.code || "") ? e.code : "STUDY_ERROR";
      logError({
        module: "host",
        requestId: request?.requestId || request?.rpcId || request?.args?.requestId,
        action: typeof request?.action === "string" ? request.action : undefined,
        code,
        message: "request failed",
        error: e,
      });
      return {
        ok: false,
        // Domain failures that carry a stable lowercase code (e.g. not-found) keep it, so the UI never string-matches.
        error: { code, message: localizeAppMessage(e?.message, request?.args?.uiLanguage || 'zh'), details: Number.isFinite(e?.limit) ? { limit: e.limit } : {} },
      };
    }
  };
}
export function installTransport(ctx, config, makeComplete) {
  ctx.inject(["connection", "sessions"], (c) => {
    const connection = c.get("connection"),
      handle = createHostHandler(c, config, makeComplete, { owner: ctx }),
      owned = servicesForHost(ctx);
    if (connection?.fetch?.register) {
      c.effect(
        () =>
          connection.fetch.register({
            path: "/api/study-workspace/call",
            methods: ["POST", "GET"],
            requestBody: "buffered",
            async fetch(request) {
              if (request.method === "GET") {
                const url = new URL(request.url, "http://localhost");
                if (url.searchParams.get("stream") !== "events")
                  return new Response("Method Not Allowed", { status: 405 });
                const sessionId = url.searchParams.get("sessionId") || "";
                let root;
                try {
                  const cwd = await workspaceFor(c, sessionId);
                  root = (await binding(cwd, config)).root;
                } catch {
                  return new Response("Session workspace is unavailable", { status: 400 });
                }
                const encoder = new TextEncoder();
                let cleanup = () => {};
                const stream = new ReadableStream({
                  start(controller) {
                    let closed = false;
                    const write = (chunk) => {
                      if (closed) return;
                      try { controller.enqueue(encoder.encode(chunk)); }
                      catch { close(); }
                    };
                    const unsubscribe = owned.libraryEvents.subscribe(root, (event) => {
                      write(`event: ${event.type || LIBRARY_CHANGED_EVENT}\ndata: ${JSON.stringify(event)}\n\n`);
                    });
                    let heartbeat = null;
                    const scheduleHeartbeat = () => {
                      if (closed) return;
                      heartbeat = setTimeout(() => {
                        write(": keepalive\n\n");
                        scheduleHeartbeat();
                      }, 25000);
                      heartbeat.unref?.();
                    };
                    const close = () => {
                      if (closed) return;
                      closed = true;
                      if (heartbeat !== null) clearTimeout(heartbeat);
                      heartbeat = null;
                      unsubscribe();
                      request.signal?.removeEventListener?.("abort", close);
                      try { controller.close(); } catch { /* already closed */ }
                    };
                    cleanup = close;
                    request.signal?.addEventListener?.("abort", close, { once: true });
                    write(`event: ready\ndata: ${JSON.stringify({ ok: true, root })}\n\n`);
                    scheduleHeartbeat();
                  },
                  cancel() { cleanup(); },
                });
                return new Response(stream, {
                  status: 200,
                  headers: {
                    "Content-Type": "text/event-stream; charset=utf-8",
                    "Cache-Control": "no-store",
                    "X-Accel-Buffering": "no",
                  },
                });
              }
              if (
                request.headers.get("content-type")?.split(";")[0].trim() !==
                "application/json"
              )
                return new Response("Expected JSON", { status: 415 });
              if (
                Number(request.headers.get("content-length")) >
                MAX_RESTORE_REQUEST_BYTES
              )
                return new Response("Too large", { status: 413 });
              let body;
              try {
                const raw = await request.text();
                if (raw.length > MAX_RESTORE_REQUEST_BYTES)
                  return new Response("Too large", { status: 413 });
                body = JSON.parse(raw);
                if (raw.length > MAX_REQUEST_BYTES && body?.payload?.action !== "restore")
                  return new Response("Too large", { status: 413 });
              } catch {
                return new Response("Invalid JSON", { status: 400 });
              }
              if (
                body?.type !== "client-request" ||
                typeof body.rpcId !== "string" ||
                body.method !== "study-workspace/call"
              )
                return new Response("Invalid envelope", { status: 400 });
              const payload = body.payload && typeof body.payload === "object"
                ? { ...body.payload, requestId: body.payload.requestId || body.rpcId }
                : body.payload;
              return Response.json({
                type: "server-response",
                rpcId: body.rpcId,
                result: await handle("call", payload),
              });
            },
          }),
        "study authenticated transport",
      );
    } else if (connection?.rpc?.handle)
      c.effect(
        () => connection.rpc.handle("/study-workspace", handle),
        "study legacy transport",
      );
  });
}
