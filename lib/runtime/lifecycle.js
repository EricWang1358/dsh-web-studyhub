import { dshJobExecutor } from '../jobs/executor.js';
import { StudyRuntime } from '../runtime.js';
import { createBuiltinEnvironment, fullContextIds } from './builtins.js';
import { domainTool, discoveryTool } from './tools.js';
import { createWebGeminiPort, hasWebGeminiToolsRegistry } from './web-gemini.js';
import { rootContext } from '../shared/cordis-root.js';

const scopeKey = Symbol.for('studyhub.runtime.scope.v1');
export const MAX_IDLE_LIBRARIES = 8;
const ACTIVE_JOB_STATUSES = new Set(['queued', 'running', 'pausing', 'paused', 'cancelling']);
const hasActiveLibraryWork = runtime => {
  const work = runtime?.work;
  if (!work) return false;
  for (const job of work.jobs?.values?.() || []) {
    if (ACTIVE_JOB_STATUSES.has(job.status) || ACTIVE_JOB_STATUSES.has(job.contract?.status)) return true;
  }
  if ((work.selectionActive?.size || 0) > 0 || (work.prepPending?.size || 0) > 0 || (work.noteJobs?.size || 0) > 0) return true;
  if (runtime.liveSessions?.activeSession?.(runtime.storage?.root)) return true;
  return false;
};

function createScope(root) {
  const workOwner = Symbol('study-runtime-scope');
  const state = { root, references: 0, contributions: new Map(), libraries: new Map(), toolDisposers: new Map(), toolContext: null, hostHooks: [], maxIdleLibraries: MAX_IDLE_LIBRARIES };
  state.requests = new Set();
  const requestOwners = new WeakMap();
  const trackedRuntimes = new WeakMap();
  const removeRequest = entry => { state.requests.delete(entry); entry.group?.delete(entry); };
  const finalizedRequests = new FinalizationRegistry(removeRequest);
  const disposeRequests = (entries, id) => {
    const pending = [];
    for (const entry of [...entries]) {
      const runtime = entry.weak.deref();
      if (id) pending.push(runtime?.disposeContext(id));
      else { pending.push(runtime?.dispose()); finalizedRequests.unregister(entry); removeRequest(entry); }
    }
    return Promise.all(pending);
  };
  state.disposeRequests = () => disposeRequests(state.requests);
  state.disposeRequestContext = id => disposeRequests(state.requests, id);
  const trackRequestRuntime = (runtime, owner) => {
    if (trackedRuntimes.has(runtime)) return;
    let group;
    if (owner && typeof owner.effect === 'function') {
      group = requestOwners.get(owner);
      if (!group) {
        group = new Set();
        requestOwners.set(owner, group);
        owner.effect(() => () => disposeRequests(group));
      }
    }
    const entry = { weak: new WeakRef(runtime), group };
    group?.add(entry);
    state.requests.add(entry);
    trackedRuntimes.set(runtime, entry);
    finalizedRequests.register(runtime, entry, entry);
  };
  const configureHost = hooks => {
    const entry = { ...hooks };
    state.hostHooks.push(entry);
    return () => { const index = state.hostHooks.indexOf(entry); if (index >= 0) state.hostHooks.splice(index, 1); };
  };
  const hostMethod = name => state.hostHooks.findLast(hooks => typeof hooks[name] === 'function')?.[name];
  const defaultWorkspace = async execution => {
    const cwd = execution?.agent?.session?.header?.cwd;
    if (!cwd) return undefined;
    const { binding } = await import('../host.js');
    return (await binding(cwd)).root;
  };
  const defaultServices = async execution => {
    const agent = execution?.agent;
    const signal = execution?.signal;
    const jobExecutor = dshJobExecutor(root, agent);
    const sessionQuery = (() => { try { return root.get?.('sessionQuery') || undefined; } catch { return undefined; } })();
    const webGemini = createWebGeminiPort(root);
    const hasTools = hasWebGeminiToolsRegistry(root);
    if (!agent?.session || !root.llm) {
      return { signal, workOwner, sessionQuery, jobExecutor, webGemini,
        ...(hasTools ? { jobModelHost: { ctx: agent?.ctx || root, route: () => undefined, sessionId: agent?.id, complete: undefined, webGemini } } : {}) };
    }
    const { binding, sessionModel } = await import('../host.js');
    const { withEffortPreference } = await import('../reasoning-effort.js');
    const saved = await binding(agent.session.header.cwd), fixed = saved.route;
    const route = () => fixed || withEffortPreference(sessionModel(root, agent.session), saved.reasoningEffort);
    if (!route()) {
      return { signal, workOwner, sessionQuery, jobExecutor, webGemini,
        ...(hasTools ? { jobModelHost: { ctx: agent.ctx || root, route, sessionId: agent.id, complete: undefined, webGemini } } : {}) };
    }
    const { hasModelSdk, hostTokenMeter, modelCompletion, sessionNotifier } = await import('./host-model.js');
    if (!hasModelSdk()) {
      return { signal, workOwner, sessionQuery, jobExecutor, webGemini, notify: sessionNotifier(agent), tokenMeter: hostTokenMeter(root),
        ...(hasTools ? { jobModelHost: { ctx: agent.ctx || root, route, sessionId: agent.id, complete: undefined, webGemini } } : {}) };
    }
    const complete = modelCompletion(root, route, agent.id);
    return { complete, jobModelHost: { ctx: agent.ctx || root, route, sessionId: agent.id, complete, webGemini },
      completeLight: modelCompletion(root, route, agent.id, { light: true }),
      webGemini,
      sessionId: agent.id, signal, workOwner, jobExecutor, notify: sessionNotifier(agent),
      tokenMeter: hostTokenMeter(root), sessionQuery };
  };
  const disposeLibraryEntry = async (path, entry) => {
    if (state.libraries.get(path) === entry) state.libraries.delete(path);
    await entry.runtime.dispose();
  };
  const evictIdleLibraries = (maxIdle = state.maxIdleLibraries, excludePath = null) => {
    const cap = Number.isInteger(maxIdle) && maxIdle >= 0 ? maxIdle : MAX_IDLE_LIBRARIES;
    const idle = [];
    for (const [candidatePath, candidate] of state.libraries) {
      if (candidatePath === excludePath) continue;
      if (candidate.owners.size === 0 && !hasActiveLibraryWork(candidate.runtime)) idle.push([candidatePath, candidate]);
    }
    const pending = [];
    // When `excludePath` was just opened without an explicit owner, it counts as 1 idle library itself.
    const effectiveCap = excludePath && state.libraries.get(excludePath)?.owners.size === 0 ? Math.max(0, cap - 1) : cap;
    const overflow = idle.length - effectiveCap;
    for (let i = 0; i < overflow; i++) {
      const [evictPath, evictEntry] = idle[i];
      pending.push(disposeLibraryEntry(evictPath, evictEntry));
    }
    return Promise.all(pending);
  };
  const library = path => {
    let entry = state.libraries.get(path);
    if (!entry) {
      const runtime = new StudyRuntime(path, { workOwner });
      const environment = createBuiltinEnvironment(path, runtime);
      const disposers = new Map();
      for (const id of state.contributions.keys()) disposers.set(id, environment.install(id));
      entry = { runtime, environment, disposers, owners: new Set(), releasers: new Map() };
      state.libraries.set(path, entry);
      void evictIdleLibraries(state.maxIdleLibraries, path).catch(() => {});
    } else {
      state.libraries.delete(path);
      state.libraries.set(path, entry);
    }
    return entry;
  };
  const releaseLibrary = async (path, owner) => {
    const entry = state.libraries.get(path);
    if (!entry) return false;
    if (owner !== undefined) {
      if (!entry.owners.delete(owner)) return false;
      entry.releasers.delete(owner);
      entry.runtime.storage?.releaseCache?.(owner);
      await entry.runtime.cancelOwner(owner);
      if (entry.owners.size > 0 || hasActiveLibraryWork(entry.runtime)) return false;
      await disposeLibraryEntry(path, entry);
      return true;
    }
    if (entry.owners.size > 0 || hasActiveLibraryWork(entry.runtime)) return false;
    await disposeLibraryEntry(path, entry);
    return true;
  };
  const acquireLibrary = (path, owner = Symbol('library-owner')) => {
    const entry = library(path);
    entry.owners.add(owner);
    entry.runtime.storage?.retainCache?.(owner);
    let released = false;
    const release = () => {
      if (released) return Promise.resolve(false);
      released = true;
      return releaseLibrary(path, owner);
    };
    entry.releasers.set(owner, release);
    if (owner && typeof owner.effect === 'function') owner.effect(() => () => release());
    return Object.freeze({
      runtime: entry.runtime,
      forLibrary: () => api.forLibrary(path),
      release,
    });
  };
  const diagnostics = () => {
    let ownedLibraries = 0, idleLibraries = 0;
    for (const entry of state.libraries.values()) {
      if (entry.owners.size > 0 || hasActiveLibraryWork(entry.runtime)) ownedLibraries++;
      else idleLibraries++;
    }
    return {
      activeLibraries: state.libraries.size,
      ownedLibraries,
      idleLibraries,
      maxIdleLibraries: state.maxIdleLibraries,
      trackedRequests: state.requests.size,
      storeCache: StudyRuntime.storeCacheDiagnostics(),
    };
  };
  const api = Object.freeze({ version: 1,
    runtimeForLibrary: path => library(path).runtime,
    acquireLibrary,
    releaseLibrary,
    evictIdleLibraries: limit => evictIdleLibraries(limit),
    diagnostics,
    contextIds: () => [...state.contributions.keys()],
    forLibrary: path => {
      const { runtime } = library(path);
      return Object.freeze({ call: (action, args, services) => runtime.call(action, args, services),
        invoke: (domain, operation, args, services) => runtime.invoke(domain, operation, args, services),
        describe: () => runtime.describe(), capabilities: services => runtime.capabilities(services),
        register: definition => runtime.register(definition, { lenientSchemas: true }), registerJob: (ctx, api, definition) => runtime.registerJob(ctx, api, definition) });
    },
    configureHost,
    trackRequestRuntime,
    resolveWorkspace: execution => (hostMethod('resolveWorkspace') || defaultWorkspace)(execution),
    requestServices: execution => (hostMethod('requestServices') || defaultServices)(execution),
  });
  state.api = api;
  state.provideDispose = typeof root.provide === 'function' ? root.provide('studyRuntime', api) : (() => {
    root.studyRuntime = api;
    return () => { delete root.studyRuntime; };
  })();
  state.syncTools = () => {
    if (!state.toolContext?.tools) return;
    for (const id of ['runtime', ...state.contributions.keys()]) {
      if (state.toolDisposers.has(id)) continue;
      const definition = id === 'runtime' ? discoveryTool(api) : domainTool(id, api);
      if (definition) state.toolDisposers.set(id, state.toolContext.tools.register(definition) || (() => {}));
    }
  };
  if (typeof root.inject === 'function') state.toolInjection = root.inject(['tools'], context => {
    state.toolContext = context;
    state.syncTools();
    context.effect?.(() => () => { state.toolContext = null; state.toolDisposers.clear(); });
  });
  else if (root.tools) { state.toolContext = root; state.syncTools(); }
  return state;
}

function stateFor(ctx) {
  const root = rootContext(ctx);
  if (!root[scopeKey]) Object.defineProperty(root, scopeKey, { value: createScope(root), writable: true, configurable: true });
  return root[scopeKey];
}

/** Shared Symbol identity survives independently installed copies of this package. */
export function acquireContexts(ctx, ids = [], options = {}) {
  ids = [...new Set(ids)];
  for (const id of ids) if (!fullContextIds.includes(id)) throw new Error(`Unknown context ${id}`);
  const state = stateFor(ctx);
  if (Number.isInteger(options.maxIdleLibraries) && options.maxIdleLibraries >= 0) {
    state.maxIdleLibraries = options.maxIdleLibraries;
  }
  state.references++;
  const owner = Symbol('context owner');
  const acquired = new Set();
  let releaseHost;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const pending = [];
    releaseHost?.();
    for (const id of acquired) {
      const contribution = state.contributions.get(id);
      contribution?.owners.delete(owner);
      if (!contribution?.owners.size) {
        state.contributions.delete(id);
        state.toolDisposers.get(id)?.(); state.toolDisposers.delete(id);
        for (const target of state.libraries.values()) { pending.push(target.disposers.get(id)?.()); target.disposers.delete(id); }
        pending.push(state.disposeRequestContext(id));
      }
    }
    if (--state.references) return Promise.all(pending);
    for (const dispose of state.toolDisposers.values()) dispose();
    state.toolDisposers.clear();
    for (const target of state.libraries.values()) pending.push(target.runtime.dispose());
    state.libraries.clear();
    pending.push(state.disposeRequests());
    state.toolInjection?.dispose?.();
    delete state.root[scopeKey];
    pending.push(state.provideDispose?.());
    return Promise.all(pending);
  };
  try {
    for (const id of ids) {
      let contribution = state.contributions.get(id);
      const installing = !contribution;
      if (installing) {
        contribution = { owners: new Set() };
        state.contributions.set(id, contribution);
      }
      contribution.owners.add(owner);
      acquired.add(id);
      if (installing) for (const target of state.libraries.values())
        target.disposers.set(id, target.environment.install(id));
    }
    releaseHost = options.modelServices ? state.api.configureHost({ requestServices: options.modelServices }) : undefined;
    state.syncTools();
    ctx.effect?.(() => release);
    return { api: state.api, release };
  } catch (error) { release(); throw error; }
}

export function installedContexts(ctx) { return rootContext(ctx)[scopeKey]?.api.contextIds() || null; }
