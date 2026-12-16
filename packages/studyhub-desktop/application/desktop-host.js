import { createHostHandler, jsonSafe, modelStatus } from '../../../lib/host.js';
import { registerHostConcurrencyCap } from '../../../lib/generation-settings.js';
import { DESKTOP_CAPABILITIES } from '../domain/contracts.js';
import { summarizeBootTimings } from '../domain/boot-timing.js';
import {
  OPENAI_PRESETS, activeReasoningEffortOf, applyConfigPatch, concurrencyHookForMode,
  modelViaOf, redactDesktopConfig, resolveEffectiveModel,
} from '../domain/config-policy.js';
import { libraryPlaceOf, workspaceFolderOf } from '../domain/library-place.js';
import { resolveDesktopModelInfo } from '../domain/openai-model-policy.js';
import { cliLaunchRequest } from '../domain/terminal-command.js';
import { createDesktopCompletePort } from './complete-port.js';
import { formatCallError, formatForwardAnswer, unwrapForwardError } from './desktop-errors.js';
import { localizeProviders } from './provider-discovery.js';
import { createRetrievalActionHandlers, prepareRetrievalForAction } from './retrieval-actions.js';
import { createDesktopLibrarySync } from './library-sync.js';

export const DESKTOP_SESSION_ID = 'desktop';

function createDesktopContext({ session, getConfig, getRoute, getEffective, jobsService, toolsService, disposers }) {
  const desktopAgent = Object.freeze({ id: DESKTOP_SESSION_ID });
  const agents = new Map([[DESKTOP_SESSION_ID, desktopAgent]]);
  const sessions = new Map([[DESKTOP_SESSION_ID, session]]);
  const listProviders = () => { const route = getRoute(); return route ? [{ id: route.provider, name: route.provider }] : []; };
  const listConfigurableProviders = () => {
    const effective = getEffective();
    return effective.reason === 'no-credential' && effective.provider ? [{ provider: effective.provider, settingsNs: 'desktop', settingsPath: [] }] : [];
  };
  const resolveModelInfo = (provider, model) => resolveDesktopModelInfo(getConfig(), provider, model);

  return {
    sessions,
    get(name) {
      if (name === 'agents') return agents;
      if (name === 'jobs') return jobsService;
      if (name === 'tools' && toolsService) return toolsService;
      if (name === 'agentDefaultModel') return { currentSelection: getRoute };
      if (name === 'llm') return { listProviders, listConfigurableProviders, resolveModelInfo };
      if (name === 'settings') {
        return { describe: () => [{ ns: 'desktop', value: { apiKeyEnv: 'DESKTOP_MODEL_CREDENTIAL' } }] };
      }
      if (name === 'credentials') {
        return { describe: async () => ({ configured: getEffective().ready }) };
      }
      return undefined;
    },
    effect(setup) {
      const dispose = setup();
      if (typeof dispose === 'function') disposers.push(dispose);
    },
  };
}

function buildEffectiveView(config, localizedProviders, language = 'zh') {
  const eff = resolveEffectiveModel(config, localizedProviders, language);
  return { ready: eff.ready, label: eff.label, reason: eff.reason, maxConcurrency: eff.maxConcurrency, defaultConcurrency: eff.defaultConcurrency };
}

function readProviderCache(providerDiscovery) {
  if (typeof providerDiscovery.getCacheState === 'function') return providerDiscovery.getCacheState();
  const providers = providerDiscovery.getCached();
  return { providers, hasScanned: providers.length > 0, fresh: false, state: providers.length > 0 ? 'stale' : 'unscanned' };
}

function buildConfigResponse({ config, providers, providersState, configPath, configProblem = null, keyDropped, language = 'zh', studyCliPath = '', studyNodePath = '' }) {
  const localized = localizeProviders(providers, language);
  return {
    ...redactDesktopConfig(config), providers: localized, ...(providersState ? { providersState } : {}),
    effective: buildEffectiveView(config, localized, language), configPath, configProblem, presets: OPENAI_PRESETS,
    ...(studyCliPath ? { studyCliPath } : {}), ...(studyNodePath ? { studyNodePath } : {}), ...(keyDropped !== undefined ? { keyDropped } : {}),
  };
}

async function scanSingleProvider(providerDiscovery, id, configuredPath = '') {
  const known = providerDiscovery.getCached();
  if (known.some((item) => item.id === id && item.status === 'ready' && (!configuredPath || item.executablePath === configuredPath))) return known;
  if (typeof providerDiscovery.scanProvider === 'function') {
    const found = await providerDiscovery.scanProvider(id, { force: false, includeModels: false }).catch(() => null);
    if (found) return [found];
  }
  if (known.some((item) => item.id === id)) return known;
  return providerDiscovery.scan({ force: false }).catch(() => []);
}

async function resolveBindingProviders(state, providerDiscovery) {
  const mode = state.config.mode;
  if (mode !== 'codex' && mode !== 'agy') return [];
  const configuredPath = state.config[mode]?.executablePath || '';
  if (mode === 'agy' && configuredPath && !providerDiscovery.getCached().some((item) => item.id === 'agy')) return [];
  return scanSingleProvider(providerDiscovery, mode, configuredPath);
}

async function buildBindingView({ ctx, state, getRoute, systemDrive, providerDiscovery, studyCliPath = '', studyNodePath = '' }) {
  // Warm the single configured CLI first so getRoute() and modelStatus() reflect real discovery without scanning unrelated CLIs.
  const providers = await resolveBindingProviders(state, providerDiscovery);
  const route = getRoute() || null;
  const status = await modelStatus(ctx, route);
  const libraryPlace = libraryPlaceOf({ confirmed: state.config.libraryPlaceConfirmed, rootSource: state.library.rootSource, root: state.library.root, systemDrive });
  return {
    root: state.library.root, pickedRoot: state.library.pickedRoot, rootSource: state.library.rootSource,
    workspaceRoot: state.library.root, defaultRoot: state.library.defaultRoot,
    libraryProblem: state.library.problem, configProblem: state.configProblem || null, libraryPlace,
    modelVia: modelViaOf(state.config, providers), provider: '', model: '', modelSource: 'config',
    reasoningEffort: state.config.reasoningEffort || '', route, modelStatus: status,
    ...(studyCliPath ? { studyCliPath } : {}), ...(studyNodePath ? { studyNodePath } : {}),
    host: { ...DESKTOP_CAPABILITIES },
  };
}

const langOf = (args) => (args?.uiLanguage === 'en' ? 'en' : 'zh');
const DISABLED_WEB_GEMINI = Object.freeze({ enabled: false, toolName: '', waitSeconds: 600, minWaitSeconds: 30, maxWaitSeconds: 1800, effectiveTool: null, missing: null, available: false, hasToolRegistry: false, tools: [], active: false });

function createConfigHandlers({ configStore, providerDiscovery, completePort, getState, reloadState, studyCliPath = '', studyNodePath = '', getBootTimings = null }) {
  const configReply = async (args, keyDropped, { allowScan = true } = {}) => {
    const cache = allowScan ? null : readProviderCache(providerDiscovery);
    const providers = allowScan ? await providerDiscovery.scan({ force: false }) : cache.providers;
    return buildConfigResponse({
      config: getState().config, providers, providersState: allowScan ? 'fresh' : cache.state,
      configPath: configStore.configPath, configProblem: getState().configProblem || null,
      keyDropped, language: langOf(args), studyCliPath, studyNodePath,
    });
  };
  const bootReply = (args) => ({
    effective: buildEffectiveView(getState().config, providerDiscovery.getCached(), langOf(args)),
    ...(studyCliPath ? { studyCliPath } : {}),
    ...(studyNodePath ? { studyNodePath } : {}),
    ...(typeof getBootTimings === 'function' ? { bootTimings: summarizeBootTimings(getBootTimings()) } : {}),
  });
  return {
    'desktop.boot': (args) => bootReply(args),
    'desktop.config.get': (args) => configReply(args, undefined, { allowScan: args?.scan !== false }),
    'desktop.providers.scan': async (args) => {
      const language = langOf(args);
      const providers = localizeProviders(await providerDiscovery.scan({ force: args?.force === true }), language);
      const providersState = readProviderCache(providerDiscovery).state;
      return { providers, effective: buildEffectiveView(getState().config, providers, language), providersState };
    },
    'desktop.config.save': async (args) => {
      const { config: nextConfig, keyDropped } = applyConfigPatch(getState().config, args || {});
      await configStore.save(nextConfig);
      await reloadState();
      const cache = readProviderCache(providerDiscovery);
      const cliWithoutPath = (nextConfig.mode === 'agy' || nextConfig.mode === 'codex') && !nextConfig[nextConfig.mode]?.executablePath;
      return configReply(args, keyDropped, { allowScan: args?.scan !== false && !cache.hasScanned && cliWithoutPath });
    },
    'desktop.config.recover': async (args) => {
      const rec = typeof configStore.recover === 'function' ? await configStore.recover() : { backupPath: '' };
      if (typeof configStore.recover !== 'function') await configStore.save({}, { force: true });
      await reloadState();
      return { recovered: rec?.recovered !== false, backupPath: rec?.backupPath || '', config: await configReply(args, undefined, { allowScan: args?.scan === true }) };
    },
    'desktop.openai.models': (args) => completePort.listModels(args?.openai, langOf(args), args?.signal),
    'desktop.config.test': async (args) => {
      const cached = providerDiscovery.getCached();
      const mode = args?.mode || getState()?.config?.mode;
      const unfound = (mode === 'agy' || mode === 'codex') && !cached.some((item) => item.id === mode && item.status === 'ready');
      if (!cached.length || unfound) await providerDiscovery.scan({ force: false });
      const { uiLanguage: _lang, ...draft } = args || {};
      return completePort.testConnection(Object.keys(draft).length ? draft : null, langOf(args));
    },
  };
}

function createDesktopActionHandlers(deps) {
  const { configStore, providerDiscovery, openExternal, openCliTerminal, getState, reloadState, getRoute, ctx, forward, systemDrive, studyCliPath, studyNodePath, notifyLibraryChanged } = deps;
  const bindingView = () => buildBindingView({ ctx, state: getState(), getRoute, systemDrive, providerDiscovery, studyCliPath, studyNodePath });
  return {
    ...createConfigHandlers(deps),
    'app.open': async (args) => { await openExternal(args?.url); return { ok: true }; },
    'desktop.cli.open': async (args) => {
      const request = cliLaunchRequest(await providerDiscovery.scan({ force: false }), args?.provider, workspaceFolderOf(getState().library));
      await openCliTerminal(request);
      return { ok: true, provider: args.provider, cwd: request.cwd };
    },
    'binding.get': bindingView,
    'binding.set': async (args) => {
      try {
        const shouldSaveRoot = typeof args?.root === 'string'
          && !(args.root === '' && getState().library.rootSource !== 'custom' && typeof args?.reasoningEffort === 'string');
        if (shouldSaveRoot) { await configStore.saveLibraryRoot(args.root); await reloadState(); }
        if (typeof args?.reasoningEffort === 'string') {
          await configStore.save({ ...getState().config, reasoningEffort: args.reasoningEffort.trim() });
        }
      } finally { await reloadState(); }
      return bindingView();
    },
    'desktop.library.confirm': async () => { await configStore.confirmLibraryPlace(); await reloadState(); return bindingView(); },
    'webGemini.status': () => ({ ...DISABLED_WEB_GEMINI }),
    'webGemini.set': () => ({ ...DISABLED_WEB_GEMINI }),
    'webGemini.test': () => ({ ok: false, toolName: '', reason: 'missing', latencyMs: 0, message: 'Desktop edition does not use DSH ask-gemini-mcp.' }),
    'update.check': async (args) => {
      const answer = await forward('update.check', args);
      if (!answer.ok) throw unwrapForwardError(answer, '检查更新失败');
      const { desktopUpdateView } = await import('./update-view.js');
      return desktopUpdateView(answer.value);
    },
    'update.install': () => ({ status: 'failed', code: 'UPDATE_NO_INSTALLER' }),
    'library.notifyChanged': async (args) => notifyLibraryChanged(args),
    'ui.refresh': async (args) => notifyLibraryChanged(args),
  };
}

function buildEffectiveResolver({ getConfig, providerDiscovery, injectedComplete }) {
  return () => (injectedComplete
    ? { ready: true, label: 'Desktop · Stub Model', reason: 'ok', provider: 'desktop-stub', model: 'stub', maxConcurrency: null, defaultConcurrency: null }
    : resolveEffectiveModel(getConfig(), providerDiscovery.getCached()));
}

async function terminalUnavailable() {
  throw Object.assign(new Error('当前系统暂不支持自动打开命令行'), { code: 'terminal-unsupported' });
}

function createCallDispatcher(desktopHandlers, forward, retrievalRuntime, noteLanguage) {
  return async function call(action, args = {}) {
    const language = args?.uiLanguage === 'en' ? 'en' : 'zh';
    // Both interfaces send the language in English mode. Keep the legacy Chinese default for desktop requests
    // and leave the current model language alone for other callers that omit it.
    if (args?.uiLanguage !== undefined || String(action).startsWith('desktop.')) noteLanguage(language);
    try {
      if (typeof action !== 'string' || !action) {
        throw Object.assign(new Error('An action is required'), { code: 'invalid-action' });
      }
      if (Object.hasOwn(desktopHandlers, action)) {
        return { ok: true, value: jsonSafe(await desktopHandlers[action](args)) };
      }
      await prepareRetrievalForAction(retrievalRuntime, action);
      return formatForwardAnswer(await forward(action, args));
    } catch (error) {
      return formatCallError(error, language);
    }
  };
}

function buildRouteResolver(getEffective, getConfig) {
  return () => {
    const effective = getEffective();
    if (effective.reason === 'no-route' || !effective.provider || !effective.model) return undefined;
    const effort = activeReasoningEffortOf(getConfig());
    return { provider: effective.provider, model: effective.model, ...(effort ? { reasoningEffort: effort } : {}) };
  };
}

// The first library lookup can fail before the RPC dispatcher exists.
async function loadInitialState(configStore, language) {
  try {
    return await configStore.load();
  } catch (error) {
    if (language !== 'en' || !(error instanceof Error)) throw error;
    const { error: message } = formatCallError(error, language);
    if (message === error.message) throw error;
    throw Object.assign(new Error(message, { cause: error }), { code: error.code, details: error.details });
  }
}

const DEFAULT_HOST_OPTIONS = Object.freeze({
  openaiModels: null, codexComplete: null, openCliTerminal: terminalUnavailable, injectedComplete: null,
  retrievalRuntime: null, libraryEvents: null, systemDrive: '', studyCliPath: '', studyNodePath: '', getBootTimings: null,
});

/**
 * Create the StudyHub Desktop application host.
 * Wires `lib/host.js` (`createHostHandler`), `registerHostConcurrencyCap`,
 * `inProcessExecutor`, provider discovery, and desktop-specific RPC actions.
 */
export async function createDesktopHost(rawOptions) {
  const {
    configStore, providerDiscovery, openaiComplete, openaiModels, agyComplete, codexComplete, jobExecutor,
    openExternal, openCliTerminal, ensureDir, injectedComplete, retrievalRuntime, libraryEvents,
    systemDrive, studyCliPath, studyNodePath, language, getBootTimings,
  } = { ...DEFAULT_HOST_OPTIONS, ...rawOptions };
  let state = await loadInitialState(configStore, language);
  await ensureDir(state.library.root);

  const disposers = [];
  if (retrievalRuntime) disposers.push(() => retrievalRuntime.dispose());
  // The session's folder is the learner's workspace (relative paths start there); which library is open comes from `handlerConfig.libraryRoot` alone.
  const session = { header: { cwd: workspaceFolderOf(state.library) } };
  const handlerConfig = {
    libraryRoot: state.library.root,
    reasoningEffort: activeReasoningEffortOf(state.config),
    ignoreBindingFile: true,
    disableWebGemini: true,
  };
  registerHostConcurrencyCap(() => concurrencyHookForMode(state.config.mode));

  const getEffective = buildEffectiveResolver({ getConfig: () => state.config, providerDiscovery, injectedComplete });
  const getRoute = buildRouteResolver(getEffective, () => state.config);
  const completePort = createDesktopCompletePort({
    getConfig: () => state.config,
    getAgyExecutablePath: () => providerDiscovery.findReadyAgyPath(),
    getCodexExecutablePath: () => providerDiscovery.findReadyCodexPath?.() || '',
    openaiComplete, openaiModels, agyComplete, codexComplete, injectedComplete,
  });
  const toolsService = retrievalRuntime ? retrievalRuntime.asDshToolsService() : null;
  const ctx = createDesktopContext({ session, getConfig: () => state.config, getRoute, getEffective, jobsService: jobExecutor.asDshJobsService(), toolsService, disposers });
  let interfaceLanguage = 'zh';
  const setInterfaceLanguage = (next) => { interfaceLanguage = next === 'en' ? 'en' : 'zh'; };
  setInterfaceLanguage(language);
  const makeComplete = (route, sessionId, options) => completePort.makeComplete(route, sessionId, { ...options, language: interfaceLanguage });
  const handle = createHostHandler(ctx, handlerConfig, makeComplete, { owner: ctx, libraryEvents, capabilities: DESKTOP_CAPABILITIES });
  const forward = (action, args) => handle('call', { sessionId: DESKTOP_SESSION_ID, action, args });
  const librarySync = createDesktopLibrarySync({ libraryEvents, getRoot: () => state.library.root, forward });
  disposers.push(() => librarySync.dispose());
  const reloadState = async () => {
    state = await configStore.load();
    await ensureDir(state.library.root);
    session.header = { cwd: workspaceFolderOf(state.library) };
    handlerConfig.libraryRoot = state.library.root;
    handlerConfig.reasoningEffort = activeReasoningEffortOf(state.config);
    librarySync.syncWatcher();
  };
  const desktopHandlers = {
    ...createDesktopActionHandlers({
      configStore, providerDiscovery, completePort, openExternal, openCliTerminal,
      getState: () => state, reloadState, getRoute, ctx, forward, systemDrive, studyCliPath, studyNodePath, getBootTimings,
      notifyLibraryChanged: (args) => librarySync.notifyChanged(args),
    }),
    ...createRetrievalActionHandlers({ retrievalRuntime, forward }),
  };
  const call = createCallDispatcher(desktopHandlers, forward, retrievalRuntime, setInterfaceLanguage);
  let disposing = null;
  const dispose = () => (disposing ||= (async () => {
    registerHostConcurrencyCap(null);
    for (const fn of [...disposers].reverse()) await fn();
  })());
  return Object.freeze({
    call, subscribeEvents: librarySync.subscribeEvents, dispose, setInterfaceLanguage,
    get config() { return state.config; },
    get library() { return state.library; },
  });
}
