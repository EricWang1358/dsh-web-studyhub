export const CORE_RUNTIME_MODULE_PATHS = Object.freeze([
  '../application/desktop-host.js',
  '../application/provider-discovery.js',
  '../adapters/runtime/job-executor.mjs',
  '../adapters/storage/config-store.mjs',
  '../adapters/storage/library-watcher.mjs',
]);

export const LAZY_ADAPTER_SPECIFIERS = Object.freeze({
  agyAdapter: '../adapters/cli/agy-adapter.mjs',
  agySpare: '../adapters/cli/agy-spare.mjs',
  codexAdapter: '../adapters/cli/codex-adapter.mjs',
  candidatePaths: '../adapters/cli/candidate-paths.mjs',
  processRunner: '../adapters/cli/process-runner.mjs',
  openaiAdapter: '../adapters/http/openai-adapter.mjs',
  openExternal: '../adapters/os/open-external.mjs',
  openTerminal: '../adapters/os/open-terminal.mjs',
  retrievalRuntime: '../application/retrieval-runtime.js',
  retrievalPorts: '../adapters/retrieval/runtime-ports.mjs',
});

const defaultImportModule = (spec) => import(spec);

/** Single-flight dynamic module cache that clears failed entries so transient errors can retry. */
export function createLazyModuleLoader(importModule = defaultImportModule) {
  const cache = new Map();
  return function loadModule(spec) {
    const existing = cache.get(spec);
    if (existing) return existing;
    const pending = Promise.resolve().then(() => importModule(spec)).catch((error) => {
      if (cache.get(spec) === pending) cache.delete(spec);
      throw error;
    });
    cache.set(spec, pending);
    return pending;
  };
}

function createLazyValue(loader) {
  let pending = null;
  return () => {
    if (!pending) {
      pending = Promise.resolve().then(loader).catch((error) => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };
}

function resolveExport(mods, exportName, spec, loadModule) {
  if (typeof mods?.[exportName] === 'function') return Promise.resolve(mods[exportName]);
  return loadModule(spec).then((mod) => mod[exportName]);
}

function hasOpenAiEndpointConfig(config) {
  if (!config || typeof config !== 'object') return false;
  return Boolean(
    String(config.baseUrl ?? '').trim()
    && String(config.model ?? '').trim()
    && String(config.apiKey ?? '').trim(),
  );
}

/** Lazy `agy-spare.mjs` controller: stays unloaded until `mode === 'agy'` needs pre-warming or a call claims a spare. */
export function createLazyAgyWarm({ mods, loadModule, getRunner, getConfig, findExecutablePath, injectedComplete }) {
  if (injectedComplete) return null;
  let instance = null;
  let pending = null;
  let disposed = false;
  let disposePromise = null;

  const ensure = () => {
    if (disposed) return Promise.resolve(null);
    if (instance) return Promise.resolve(instance);
    if (!pending) {
      pending = Promise.all([
        resolveExport(mods, 'createAgyWarm', LAZY_ADAPTER_SPECIFIERS.agySpare, loadModule),
        getRunner(),
      ]).then(async ([createAgyWarm, runner]) => {
        const warm = createAgyWarm({ runner, getConfig, findExecutablePath });
        if (disposed) {
          await warm?.dispose?.();
          return null;
        }
        instance = warm;
        // Seed `seen` config flags for `after-use`/`off` (no spare spawned) so later config saves drop stale spares.
        if (getConfig()?.agy?.prewarm !== 'always') warm?.sync?.();
        return warm;
      }).catch((error) => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };

  return Object.freeze({
    ensure,
    sync() {
      if (disposed) return;
      if (instance) {
        instance.sync();
        return;
      }
      const config = getConfig();
      if (config?.mode !== 'agy' || config?.agy?.prewarm !== 'always') return;
      void ensure().then((warm) => { if (!disposed) warm?.sync?.(); }).catch(() => {});
    },
    dispose() {
      disposed = true;
      disposePromise ||= (async () => {
        const inflight = pending;
        pending = null;
        const settled = instance || (inflight ? await inflight.catch(() => null) : null);
        instance = null;
        await settled?.dispose?.();
      })();
      return disposePromise;
    },
  });
}

function makeDisposedError() {
  return Object.assign(new Error('Retrieval runtime disposed'), { code: 'retrieval-disposed' });
}

/** Lazy `retrieval-runtime.js` + `runtime-ports.mjs` proxy preserving sync reads, async actions, and disposal races. */
export function createLazyRetrievalRuntime({ mods, loadModule, getRunner, env, dshHome }) {
  let instance = null;
  let toolsService = null;
  let pending = null;
  let disposed = false;
  let disposePromise = null;

  const ensure = () => {
    if (disposed) return Promise.resolve(null);
    if (instance) return Promise.resolve(instance);
    if (!pending) {
      pending = Promise.all([
        resolveExport(mods, 'createRetrievalRuntime', LAZY_ADAPTER_SPECIFIERS.retrievalRuntime, loadModule),
        resolveExport(mods, 'createRetrievalRuntimePorts', LAZY_ADAPTER_SPECIFIERS.retrievalPorts, loadModule),
        getRunner(),
      ]).then(async ([createRetrievalRuntime, createRetrievalRuntimePorts, runner]) => {
        const runtime = createRetrievalRuntime(createRetrievalRuntimePorts({ env, dshHome, runner }));
        if (disposed) {
          await runtime?.dispose?.();
          return null;
        }
        instance = runtime;
        toolsService = runtime?.asDshToolsService?.() ?? null;
        return runtime;
      }).catch((error) => {
        pending = null;
        throw error;
      });
    }
    return pending;
  };

  const requireRuntime = async () => {
    const runtime = await ensure();
    if (!runtime) throw makeDisposedError();
    return runtime;
  };

  return Object.freeze({
    ensureReady: async (opts) => (await ensure())?.ensureReady(opts) ?? { running: false, candidate: null, notStarted: false },
    ensureReadyIfConfigured: async () => (await ensure())?.ensureReadyIfConfigured() ?? { running: false },
    asDshToolsService: () => ({
      schemas: () => (toolsService ? toolsService.schemas() : []),
      execute: async (input) => {
        const runtime = await requireRuntime();
        return (toolsService || runtime.asDshToolsService()).execute(input);
      },
    }),
    enrichStatus: (rawStatus) => (instance
      ? instance.enrichStatus(rawStatus)
      : ensure().then((runtime) => (runtime ? runtime.enrichStatus(rawStatus) : rawStatus))),
    install: async () => (await requireRuntime()).install(),
    cancelInstall: () => (instance ? instance.cancelInstall() : { cancelled: false }),
    uninstall: async () => (await requireRuntime()).uninstall(),
    restart: async () => (await requireRuntime()).restart(),
    beforeRepair: async () => {
      const runtime = await ensure();
      if (runtime) await runtime.beforeRepair();
    },
    afterRepair: async () => (await ensure())?.afterRepair() ?? { running: false, candidate: null, notStarted: false },
    stop: async () => { if (instance) await instance.stop(); },
    dispose: () => {
      disposed = true;
      disposePromise ||= (async () => {
        const inflight = pending;
        pending = null;
        const settled = instance || (inflight ? await inflight.catch(() => null) : null);
        instance = null;
        toolsService = null;
        await settled?.dispose?.();
      })();
      return disposePromise;
    },
    isRunning: () => Boolean(instance?.isRunning()),
    getCandidate: () => (instance ? instance.getCandidate() : null),
  });
}

function createDiscoveryPorts({ mods, loadModule, getRunner, env, getCustomPath }) {
  const runProbe = async (exportName, spec, executablePath, options) => {
    const [probe, runner] = await Promise.all([resolveExport(mods, exportName, spec, loadModule), getRunner()]);
    return options !== undefined ? probe(runner, executablePath, options) : probe(runner, executablePath);
  };
  return {
    listCandidates: async (id, opts) => {
      const list = await resolveExport(mods, 'listCandidatePaths', LAZY_ADAPTER_SPECIFIERS.candidatePaths, loadModule);
      return list(id, { ...opts, env });
    },
    probeVersion: (_id, executablePath) => runProbe('probeCliVersion', LAZY_ADAPTER_SPECIFIERS.agyAdapter, executablePath),
    listAgyModels: (executablePath, options) => runProbe('probeAgyModels', LAZY_ADAPTER_SPECIFIERS.agyAdapter, executablePath, options),
    checkCodexAuth: (executablePath, options) => runProbe('probeCodexAuth', LAZY_ADAPTER_SPECIFIERS.codexAdapter, executablePath, options),
    listCodexModels: (executablePath, options) => runProbe('probeCodexModels', LAZY_ADAPTER_SPECIFIERS.codexAdapter, executablePath, options),
    getCustomPath,
    abortableProbes: true,
  };
}

function createActionAdapters({ mods, loadModule, getRunner, agyWarm, env }) {
  return {
    openaiComplete: (config, callOpts) => {
      if (!hasOpenAiEndpointConfig(config)) return undefined;
      const getAdapter = createLazyValue(async () => {
        const create = await resolveExport(mods, 'createOpenAiCompleteAdapter', LAZY_ADAPTER_SPECIFIERS.openaiAdapter, loadModule);
        return create(config, callOpts);
      });
      return async function lazyOpenAiComplete(system, prompt, execution) {
        const complete = await getAdapter();
        return complete ? complete(system, prompt, execution) : undefined;
      };
    },
    openaiModels: async (config, callOpts) => {
      const list = await resolveExport(mods, 'listOpenAiModels', LAZY_ADAPTER_SPECIFIERS.openaiAdapter, loadModule);
      return list(config, callOpts);
    },
    agyComplete: (config, callOpts) => {
      if (!String(config?.executablePath || '').trim()) return undefined;
      const getAdapter = createLazyValue(async () => {
        const [create, runner, warm] = await Promise.all([
          resolveExport(mods, 'createAgyCompleteAdapter', LAZY_ADAPTER_SPECIFIERS.agyAdapter, loadModule),
          getRunner(),
          callOpts?.fresh || !agyWarm ? null : agyWarm.ensure(),
        ]);
        return create(config, { ...callOpts, runner, warm });
      });
      return Object.assign(async function lazyAgyComplete(system, prompt, execution) {
        const complete = await getAdapter();
        return complete ? complete(system, prompt, execution) : undefined;
      }, { supportsImages: false });
    },
    codexComplete: (config, callOpts) => {
      if (!String(config?.executablePath || '').trim()) return undefined;
      const getAdapter = createLazyValue(async () => {
        const [create, runner] = await Promise.all([
          resolveExport(mods, 'createCodexCompleteAdapter', LAZY_ADAPTER_SPECIFIERS.codexAdapter, loadModule),
          getRunner(),
        ]);
        return create(config, { ...callOpts, runner });
      });
      return Object.assign(async function lazyCodexComplete(system, prompt, execution) {
        const complete = await getAdapter();
        return complete ? complete(system, prompt, execution) : undefined;
      }, { streamsOutput: false, supportsImages: false });
    },
    openExternal: async (url) => {
      const openUrl = await resolveExport(mods, 'openExternalUrl', LAZY_ADAPTER_SPECIFIERS.openExternal, loadModule);
      return openUrl(url);
    },
    openCliTerminal: async (request) => {
      const openTerm = await resolveExport(mods, 'openCliTerminal', LAZY_ADAPTER_SPECIFIERS.openTerminal, loadModule);
      return openTerm(request, { env });
    },
  };
}

/** Build all lazy sidecar adapter ports, honoring any DI overrides supplied in `mods` or `options`. */
export function createSidecarAdapterPorts({
  mods,
  env,
  dshHome,
  injectedComplete,
  getConfig,
  getCustomPath,
  findReadyAgyPath,
  retrievalRuntime,
  importModule = defaultImportModule,
}) {
  const loadModule = createLazyModuleLoader(importModule);
  const getRunner = createLazyValue(async () => {
    const createProcessRunner = await resolveExport(mods, 'createProcessRunner', LAZY_ADAPTER_SPECIFIERS.processRunner, loadModule);
    return createProcessRunner();
  });
  const agyWarm = createLazyAgyWarm({
    mods, loadModule, getRunner, getConfig, findExecutablePath: findReadyAgyPath, injectedComplete,
  });
  const resolvedRetrieval = retrievalRuntime || createLazyRetrievalRuntime({ mods, loadModule, getRunner, env, dshHome });
  const discoveryPorts = createDiscoveryPorts({ mods, loadModule, getRunner, env, getCustomPath });
  const actionAdapters = createActionAdapters({ mods, loadModule, getRunner, agyWarm, env });
  return Object.freeze({ agyWarm, retrievalRuntime: resolvedRetrieval, discoveryPorts, actionAdapters });
}
