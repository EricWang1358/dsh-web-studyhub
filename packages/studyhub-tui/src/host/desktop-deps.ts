/**
 * Typed, runtime-resolved facade over the StudyHub Desktop JavaScript modules reused by the TUI host.
 *
 * Why dynamic imports: a static `import` of upstream JS from TypeScript makes `tsc` (allowJs) follow and
 * type-check `lib/` (`// @ts-check` files) which is outside this package's contract. Resolving the
 * desktop package at runtime also keeps the path correct both from `src/host/*.ts` (tsx dev / tests)
 * and from the esbuild bundle in `dist/cli.mjs`. Zero upstream changes: every module is reused as is.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export type DesktopMode = 'openai' | 'agy' | 'codex';

export interface RawDesktopConfig {
  mode: DesktopMode;
  openai: { providerId: string; baseUrl: string; model: string; apiKey: string };
  agy: { executablePath: string; model: string; effort: string };
  codex: { executablePath: string; model: string; effort: string };
  libraryRoot: string;
  libraryPlaceConfirmed: boolean;
  reasoningEffort: string;
}

export interface LibraryState {
  root: string;
  pickedRoot: string;
  rootSource: string;
  defaultRoot: string;
  problem: { message: string; [k: string]: unknown } | null;
}

export interface DesktopConfigStore {
  dshHome: string;
  configPath: string;
  defaultRoot: string;
  load(): Promise<{ config: RawDesktopConfig; library: LibraryState; configProblem?: unknown }>;
  save(next: RawDesktopConfig, opts?: { force?: boolean }): Promise<RawDesktopConfig>;
  recover?(): Promise<unknown>;
  saveLibraryRoot(root: string): Promise<string>;
  confirmLibraryPlace(): Promise<void>;
}

export interface ProbeResult {
  id: string;
  name?: string;
  supported?: boolean;
  status: string;
  executablePath: string | null;
  version: string | null;
  reasonCode?: string;
  reason?: string;
  models?: Array<{ id: string; name?: string }>;
  authMethod?: string;
  [k: string]: unknown;
}

export interface ProviderDiscovery {
  scan(opts?: { force?: boolean }): Promise<ProbeResult[]>;
  scanProvider?(id: string, opts?: { force?: boolean }): Promise<ProbeResult | null>;
  getCached(): ProbeResult[];
  findReadyPath(id: string): string;
  findReadyAgyPath(): string;
  findReadyCodexPath(): string;
}

export interface RunRequest {
  command: string;
  args?: string[];
  cwd?: string;
  stdinText?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onStdoutLine?: (line: string) => void;
  [k: string]: unknown;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  aborted?: boolean;
  errorCode?: string;
  errorMessage?: string;
  [k: string]: unknown;
}

export interface ProcessRunner {
  run(request: RunRequest): Promise<RunResult>;
  [k: string]: unknown;
}

export interface CompleteExecution {
  signal?: AbortSignal;
  onOutput?: (delta: string) => void;
  onChunk?: (delta: string) => void;
  onReasoning?: (chars: number) => void;
  messages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  task?: string;
  stream?: boolean;
  timeoutMs?: number;
  maxTokens?: number;
  [k: string]: unknown;
}

export type CompleteFn = (system: string, prompt: string, execution?: CompleteExecution) => Promise<string>;

export interface RawCallAnswer {
  ok: boolean;
  value?: unknown;
  error?: unknown;
  code?: string;
  details?: unknown;
}

export interface JobExecutor {
  asDshJobsService(): unknown;
  [k: string]: unknown;
}

export interface LibraryEventsPort {
  subscribe(root: string, listener: (event: Record<string, unknown>) => void): () => void;
  dispose(): void;
  activeWatcherCount(): number;
  [k: string]: unknown;
}

export interface DesktopHost {
  call(action: string, args?: Record<string, unknown>): Promise<RawCallAnswer>;
  subscribeEvents(listener: (event: Record<string, unknown>) => void): () => void;
  dispose(): Promise<void>;
  setInterfaceLanguage(language: 'zh' | 'en'): void;
  readonly config: RawDesktopConfig;
  readonly library: LibraryState;
}

type OpenAiModelLister = (
  config: { baseUrl: string; apiKey?: string },
  options: { language: 'zh' | 'en'; signal?: AbortSignal; fetch?: typeof fetch },
) => Promise<Array<{ id: string; name: string }>>;

export interface CreateDesktopHostDeps {
  configStore: DesktopConfigStore;
  providerDiscovery: ProviderDiscovery;
  openaiComplete: (config: unknown, opts?: unknown) => CompleteFn | undefined;
  openaiModels?: OpenAiModelLister;
  agyComplete: (config: unknown, opts?: unknown) => CompleteFn | undefined;
  codexComplete?: ((config: unknown, opts?: unknown) => CompleteFn | undefined) | null;
  jobExecutor: JobExecutor;
  openExternal: (url: unknown) => unknown;
  openCliTerminal?: (request: unknown) => Promise<unknown>;
  ensureDir: (dir: string) => Promise<unknown>;
  injectedComplete?: CompleteFn | null;
  retrievalRuntime?: unknown;
  libraryEvents?: LibraryEventsPort | null;
  systemDrive?: string;
  language?: 'zh' | 'en';
}

export interface EffectiveModelState {
  ready: boolean;
  label: string;
  reason: string;
  provider: string;
  model: string;
  maxConcurrency: number | null;
  defaultConcurrency: number | null;
}

export interface ProviderDiscoveryPorts {
  listCandidates: (id: string, opts: { customPath?: string }) => Promise<string[]>;
  probeVersion: (id: string, executablePath: string) => Promise<unknown>;
  listAgyModels: (executablePath: string) => Promise<unknown>;
  checkCodexAuth?: (executablePath: string) => Promise<unknown>;
  listCodexModels?: (executablePath: string) => Promise<unknown>;
  getCustomPath?: (id: string) => string;
  ttlMs?: number;
}

export interface RetrievalRuntime {
  dispose(): Promise<void>;
  isRunning?(): boolean;
  [k: string]: unknown;
}

export interface RetrievalRuntimePortsOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  home?: string;
  dshHome?: string;
  runner?: ProcessRunner;
  [k: string]: unknown;
}

export interface LazyRetrievalRuntimeOptions {
  env?: Record<string, string | undefined>; platform?: NodeJS.Platform; home?: string; dshHome?: string;
  getRunner: () => Promise<ProcessRunner>;
}

export interface CliCompleteAdapterOptions {
  runner?: ProcessRunner;
  getRunner?: () => Promise<ProcessRunner>;
  timeoutMs?: number;
  language?: 'zh' | 'en';
}

export interface DesktopDeps {
  desktopRoot: string;
  createDesktopHost(deps: CreateDesktopHostDeps): Promise<DesktopHost>;
  createRetrievalRuntime?: (ports: unknown) => RetrievalRuntime;
  createRetrievalRuntimePorts?: (opts?: RetrievalRuntimePortsOptions) => unknown;
  createLazyRetrievalRuntime?: (opts: LazyRetrievalRuntimeOptions) => RetrievalRuntime;
  createProviderDiscovery(ports: ProviderDiscoveryPorts): ProviderDiscovery;
  localizeProviders(providers: ProbeResult[], language?: string): ProbeResult[];
  createAgyCompleteAdapter(config: unknown, opts: CliCompleteAdapterOptions): CompleteFn | undefined;
  createCodexCompleteAdapter(config: unknown, opts: CliCompleteAdapterOptions): CompleteFn | undefined;
  createOpenAiCompleteAdapter(config: unknown, opts?: { fetch?: typeof fetch; timeoutMs?: number; language?: 'zh' | 'en' }): CompleteFn | undefined;
  listOpenAiModels?: OpenAiModelLister;
  probeAgyModels(runner: ProcessRunner, executablePath: string): Promise<unknown>;
  probeCliVersion(runner: ProcessRunner, executablePath: string): Promise<unknown>;
  probeCodexAuth(runner: ProcessRunner, executablePath: string): Promise<unknown>;
  probeCodexModels(runner: ProcessRunner, executablePath: string): Promise<unknown>;
  listCandidatePaths(id: string, opts: { customPath?: string; env?: Record<string, string | undefined> }): Promise<string[]>;
  createProcessRunner(): ProcessRunner;
  loadProcessRunner?: () => Promise<ProcessRunner>;
  spawnDetached(command: string, args: string[]): void;
  spawnDetachedAsync?: (command: string, args: string[]) => Promise<void>;
  createInProcessJobExecutor(opts?: { log?: (...args: unknown[]) => void }): JobExecutor;
  createConfigStore(opts?: { env?: Record<string, string | undefined>; home?: string; documentsDir?: string }): DesktopConfigStore;
  createDesktopLibraryEvents(opts?: Record<string, unknown>): LibraryEventsPort;
  OPENAI_PRESETS: ReadonlyArray<{ id: string; name: string; baseUrl: string; defaultModel: string }>;
  redactDesktopConfig(config: RawDesktopConfig): {
    mode: DesktopMode;
    openai: { providerId: string; baseUrl: string; model: string; hasKey: boolean; keyLast4: string };
    agy: RawDesktopConfig['agy'];
    codex: RawDesktopConfig['codex'];
    reasoningEffort: string;
  };
  resolveEffectiveModel(config: RawDesktopConfig, providers?: ProbeResult[], language?: 'zh' | 'en'): EffectiveModelState;
  normalizeDesktopConfig(raw: unknown): RawDesktopConfig;
  openableExternalUrl?: (value: unknown) => string | null;
  loadOpenableExternalUrl?: () => Promise<(value: unknown) => string | null>;
}

const MARKER = join('application', 'desktop-host.js');

/**
 * Locate `packages/studyhub-desktop`: `STUDYHUB_DESKTOP_ROOT`, else walk up from this module
 * (works from `src/host/` and from `dist/`).
 */
export function resolveDesktopRoot(env: Record<string, string | undefined> = process.env): string {
  const override = typeof env.STUDYHUB_DESKTOP_ROOT === 'string' ? env.STUDYHUB_DESKTOP_ROOT.trim() : '';
  if (override && existsSync(join(override, MARKER))) return resolve(override);
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    for (const candidate of [join(dir, 'studyhub-desktop'), join(dir, 'packages', 'studyhub-desktop')]) {
      if (existsSync(join(candidate, MARKER))) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw Object.assign(new Error('Cannot locate packages/studyhub-desktop (set STUDYHUB_DESKTOP_ROOT)'), { code: 'desktop-missing' });
}

type Module = Record<string, unknown>;
type ModuleLoader = (rel: string) => Promise<Module>;

const LAZY_MODULES = Object.freeze({
  agyAdapter: 'adapters/cli/agy-adapter.mjs',
  codexAdapter: 'adapters/cli/codex-adapter.mjs',
  candidatePaths: 'adapters/cli/candidate-paths.mjs',
  processRunner: 'adapters/cli/process-runner.mjs',
  openaiAdapter: 'adapters/http/openai-adapter.mjs',
  shimParser: 'domain/shim-parser.js',
  retrievalRuntime: 'application/retrieval-runtime.js',
  retrievalPorts: 'adapters/retrieval/runtime-ports.mjs',
});

/** Single-flight dynamic module cache that clears failed entries so transient errors can retry. */
function createLazyModuleLoader(root: string): ModuleLoader {
  const cache = new Map<string, Promise<Module>>();
  return (rel: string) => {
    const existing = cache.get(rel);
    if (existing) return existing;
    const pending = (import(pathToFileURL(join(root, rel)).href) as Promise<Module>).catch((error) => {
      if (cache.get(rel) === pending) cache.delete(rel);
      throw error;
    });
    cache.set(rel, pending);
    return pending;
  };
}

function createLazyValue<T>(loader: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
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

function requireExport<T>(mod: Module, name: string, rel: string): T {
  const value = mod[name];
  if (value === undefined) {
    throw Object.assign(new Error(`studyhub-desktop export missing: ${name} (${rel})`), { code: 'desktop-missing' });
  }
  return value as T;
}

function hasOpenAiEndpointConfig(config: unknown): boolean {
  if (!config || typeof config !== 'object') return false;
  const r = config as Record<string, unknown>;
  return Boolean(String(r.baseUrl ?? '').trim() && String(r.model ?? '').trim() && String(r.apiKey ?? '').trim());
}

function hasCliExecutablePath(config: unknown): boolean {
  return Boolean(config && typeof config === 'object' && String((config as Record<string, unknown>).executablePath ?? '').trim());
}

interface RawRetrievalRuntime extends RetrievalRuntime {
  ensureReady(opts?: unknown): Promise<unknown>;
  ensureReadyIfConfigured(): Promise<unknown>;
  asDshToolsService(): { schemas(): unknown[]; execute(input: unknown): Promise<unknown> };
  enrichStatus(rawStatus: unknown): unknown;
  install(): Promise<unknown>;
  cancelInstall(): unknown;
  uninstall(): Promise<unknown>;
  restart(): Promise<unknown>;
  beforeRepair(): Promise<void>;
  afterRepair(): Promise<unknown>;
  stop(): Promise<void>;
  getCandidate(): unknown;
}

/** Lazy `retrieval-runtime.js` + `runtime-ports.mjs` proxy preserving sync reads, async actions, and disposal races. */
function buildLazyRetrievalRuntime(loadModule: ModuleLoader, opts: LazyRetrievalRuntimeOptions): RetrievalRuntime {
  let instance: RawRetrievalRuntime | null = null;
  let toolsService: { schemas(): unknown[]; execute(input: unknown): Promise<unknown> } | null = null;
  let pending: Promise<RawRetrievalRuntime | null> | null = null;
  let disposed = false;
  let disposePromise: Promise<void> | null = null;

  const ensure = (): Promise<RawRetrievalRuntime | null> => {
    if (disposed) return Promise.resolve(null);
    if (instance) return Promise.resolve(instance);
    return (pending ||= Promise.all([
      loadModule(LAZY_MODULES.retrievalRuntime),
      loadModule(LAZY_MODULES.retrievalPorts),
      opts.getRunner(),
    ]).then(async ([runtimeMod, portsMod, runner]) => {
      const createRuntime = requireExport<(ports: unknown) => RawRetrievalRuntime>(runtimeMod, 'createRetrievalRuntime', LAZY_MODULES.retrievalRuntime);
      const createPorts = requireExport<(p: RetrievalRuntimePortsOptions) => unknown>(portsMod, 'createRetrievalRuntimePorts', LAZY_MODULES.retrievalPorts);
      const runtime = createRuntime(createPorts({ env: opts.env, platform: opts.platform, ...(opts.home ? { home: opts.home } : {}), dshHome: opts.dshHome, runner }));
      if (disposed) { await runtime?.dispose?.(); return null; }
      instance = runtime;
      toolsService = runtime?.asDshToolsService?.() ?? null;
      return runtime;
    }).catch((error) => { pending = null; throw error; }));
  };

  const requireRuntime = async (): Promise<RawRetrievalRuntime> => {
    const runtime = await ensure();
    if (!runtime) throw Object.assign(new Error('Retrieval runtime disposed'), { code: 'retrieval-disposed' });
    return runtime;
  };

  return Object.freeze({
    ensureReady: async (readyOpts?: unknown) => (await ensure())?.ensureReady(readyOpts) ?? { running: false, candidate: null, notStarted: false },
    ensureReadyIfConfigured: async () => (await ensure())?.ensureReadyIfConfigured() ?? { running: false },
    asDshToolsService: () => ({
      schemas: () => (toolsService ? toolsService.schemas() : []),
      execute: async (input: unknown) => (toolsService || (await requireRuntime()).asDshToolsService()).execute(input),
    }),
    enrichStatus: (rawStatus: unknown) => (instance ? instance.enrichStatus(rawStatus) : ensure().then((r) => (r ? r.enrichStatus(rawStatus) : rawStatus))),
    install: async () => (await requireRuntime()).install(),
    cancelInstall: () => (instance ? instance.cancelInstall() : { cancelled: false }),
    uninstall: async () => (await requireRuntime()).uninstall(),
    restart: async () => (await requireRuntime()).restart(),
    beforeRepair: async () => { const runtime = await ensure(); if (runtime) await runtime.beforeRepair(); },
    afterRepair: async () => (await ensure())?.afterRepair() ?? { running: false, candidate: null, notStarted: false },
    stop: async () => { if (instance) await instance.stop(); },
    dispose: () => {
      disposed = true;
      return (disposePromise ||= (async () => {
        const inflight = pending;
        pending = null;
        const settled = instance || (inflight ? await inflight.catch(() => null) : null);
        instance = null;
        toolsService = null;
        await settled?.dispose?.();
      })());
    },
    isRunning: () => Boolean(instance?.isRunning?.()),
    getCandidate: () => (instance ? instance.getCandidate() : null),
  });
}

let cached: Promise<DesktopDeps> | null = null;

/** Load (once) the core desktop modules needed at boot; action-only adapters load on first use. */
export function loadDesktopDeps(): Promise<DesktopDeps> {
  cached ||= (async () => {
    const root = resolveDesktopRoot();
    const loadModule = createLazyModuleLoader(root);
    const [hostMod, discoveryMod, jobsMod, storeMod, watcherMod, policyMod] =
      await Promise.all([
        loadModule('application/desktop-host.js'),
        loadModule('application/provider-discovery.js'),
        loadModule('adapters/runtime/job-executor.mjs'),
        loadModule('adapters/storage/config-store.mjs'),
        loadModule('adapters/storage/library-watcher.mjs'),
        loadModule('domain/config-policy.js'),
      ]);

    const lazyCall = <Args extends unknown[], R>(rel: string, name: string) =>
      async (...args: Args): Promise<R> =>
        requireExport<(...a: Args) => Promise<R> | R>(await loadModule(rel), name, rel)(...args);

    const loadProcessRunner = lazyCall<[], ProcessRunner>(LAZY_MODULES.processRunner, 'createProcessRunner');
    const spawnDetachedAsync = lazyCall<[string, string[]], void>(LAZY_MODULES.processRunner, 'spawnDetached');

    const createLazyCliAdapter = (rel: string, name: string, declarations: Record<string, boolean>) =>
      (config: unknown, opts: CliCompleteAdapterOptions): CompleteFn | undefined => {
        if (!hasCliExecutablePath(config)) return undefined;
        const getAdapter = createLazyValue(async () => {
          const [mod, resolvedRunner] = await Promise.all([loadModule(rel), opts.getRunner ? opts.getRunner() : Promise.resolve(opts.runner)]);
          const create = requireExport<(cfg: unknown, o: Record<string, unknown>) => CompleteFn | undefined>(mod, name, rel);
          const { getRunner: _ignored, ...rest } = opts;
          return create(config, { ...rest, runner: resolvedRunner });
        });
        return Object.assign(
          async function lazyCliComplete(system: string, prompt: string, execution?: CompleteExecution) {
            const complete = await getAdapter();
            return complete ? complete(system, prompt, execution) : '';
          },
          declarations,
        );
      };

    const deps = {
      desktopRoot: root,
      createDesktopHost: hostMod.createDesktopHost,
      createLazyRetrievalRuntime: (opts: LazyRetrievalRuntimeOptions) => buildLazyRetrievalRuntime(loadModule, opts),
      createProviderDiscovery: discoveryMod.createProviderDiscovery,
      localizeProviders: discoveryMod.localizeProviders,
      createAgyCompleteAdapter: createLazyCliAdapter(LAZY_MODULES.agyAdapter, 'createAgyCompleteAdapter', { supportsImages: false }),
      probeAgyModels: lazyCall<[ProcessRunner, string], unknown>(LAZY_MODULES.agyAdapter, 'probeAgyModels'),
      probeCliVersion: lazyCall<[ProcessRunner, string], unknown>(LAZY_MODULES.agyAdapter, 'probeCliVersion'),
      createCodexCompleteAdapter: createLazyCliAdapter(LAZY_MODULES.codexAdapter, 'createCodexCompleteAdapter', { streamsOutput: false, supportsImages: false }),
      probeCodexAuth: lazyCall<[ProcessRunner, string], unknown>(LAZY_MODULES.codexAdapter, 'probeCodexAuth'),
      probeCodexModels: lazyCall<[ProcessRunner, string], unknown>(LAZY_MODULES.codexAdapter, 'probeCodexModels'),
      listCandidatePaths: lazyCall<[string, { customPath?: string; env?: Record<string, string | undefined> }], string[]>(LAZY_MODULES.candidatePaths, 'listCandidatePaths'),
      loadProcessRunner,
      createProcessRunner: (): ProcessRunner => {
        const get = createLazyValue(loadProcessRunner);
        return { run: async (request) => (await get()).run(request) };
      },
      spawnDetachedAsync,
      spawnDetached: (command: string, args: string[]) => { void spawnDetachedAsync(command, args).catch(() => {}); },
      createOpenAiCompleteAdapter: (config: unknown, opts?: { fetch?: typeof fetch; timeoutMs?: number; language?: 'zh' | 'en' }): CompleteFn | undefined => {
        if (!hasOpenAiEndpointConfig(config)) return undefined;
        const getAdapter = createLazyValue(async () =>
          requireExport<(cfg: unknown, o?: unknown) => CompleteFn | undefined>(await loadModule(LAZY_MODULES.openaiAdapter), 'createOpenAiCompleteAdapter', LAZY_MODULES.openaiAdapter)(config, opts),
        );
        return async function lazyOpenAiComplete(system: string, prompt: string, execution?: CompleteExecution) {
          const complete = await getAdapter();
          return complete ? complete(system, prompt, execution) : '';
        };
      },
      listOpenAiModels: lazyCall<Parameters<OpenAiModelLister>, ReturnType<OpenAiModelLister>>(LAZY_MODULES.openaiAdapter, 'listOpenAiModels'),
      createInProcessJobExecutor: jobsMod.createInProcessJobExecutor,
      createConfigStore: storeMod.createConfigStore,
      createDesktopLibraryEvents: watcherMod.createDesktopLibraryEvents,
      OPENAI_PRESETS: policyMod.OPENAI_PRESETS,
      redactDesktopConfig: policyMod.redactDesktopConfig,
      resolveEffectiveModel: policyMod.resolveEffectiveModel,
      normalizeDesktopConfig: policyMod.normalizeDesktopConfig,
      loadOpenableExternalUrl: async () =>
        requireExport<(value: unknown) => string | null>(await loadModule(LAZY_MODULES.shimParser), 'openableExternalUrl', LAZY_MODULES.shimParser),
    } as unknown as DesktopDeps;
    for (const [key, value] of Object.entries(deps)) {
      if (value === undefined) throw Object.assign(new Error(`studyhub-desktop export missing: ${key}`), { code: 'desktop-missing' });
    }
    return Object.freeze(deps);
  })();
  cached.catch(() => { cached = null; });
  return cached;
}
