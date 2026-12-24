/* Lazy loaders and facades for action-only host dependencies.
   Keeps cold boot (`lib/host.js` import, initial `snapshot`, `binding.get`) free of
   action-specific modules while preserving exact runtime behavior on first use. */

import { hostToolSchemas } from '../host-service.js';

const RETRIEVAL_SERVICE = 'studyRetrieval';
const emptyTasks = () => [];

/** Memoize a dynamic import promise and clear the cache if loading rejects. */
export function cachedLoader(load) {
  let pending = null;
  return () => (pending ||= Promise.resolve().then(load).catch((error) => {
    pending = null;
    throw error;
  }));
}

const loadAssist = cachedLoader(() => import('../assist.js').then(({ createAssistService }) => ({ createAssistService })));
export const loadBoard = cachedLoader(() => import('../board.js').then(({ boardAction }) => ({ boardAction })));
export const loadAudioFiles = cachedLoader(() => import('../audio-files.js').then(({ resolveAudioImportPaths, scanAudioFiles }) => ({ resolveAudioImportPaths, scanAudioFiles })));
export const loadFocusImageStage = cachedLoader(() => import('../focus-image-stage.js').then(({ stageFocusImages }) => ({ stageFocusImages })));
export const loadSkeletonDiagrams = cachedLoader(() => import('../skeleton-diagrams.js').then(({ scopeDiagramArgs }) => ({ scopeDiagramArgs })));
export const loadCompanions = cachedLoader(() => import('../companion/companions.js').then(({ scopeCompanionArgs }) => ({ scopeCompanionArgs })));
const loadRetrievalHost = cachedLoader(() => import('../retrieval-host.js').then(({ retrievalPort }) => ({ retrievalPort })));
const loadRetrievalExtension = cachedLoader(() => import('../retrieval-extension.js').then(({ classifyRetrievalStatus, ensureExtensionPackage, extensionState, installExtension, uninstallExtension }) => ({ classifyRetrievalStatus, ensureExtensionPackage, extensionState, installExtension, uninstallExtension })));
const loadUpdateCheck = cachedLoader(() => import('../update-check.js'));
const loadHttp = cachedLoader(() => import('../http.js').then(({ hostFetch }) => ({ hostFetch })));
const loadRetrievalIndex = cachedLoader(() => import('../retrieval-index.js').then(({ INDEX_TOOLS }) => ({ INDEX_TOOLS })));
const loadRetrievalSettings = cachedLoader(() => import('../retrieval-settings.js').then(({ readRetrievalSettings, saveRetrievalSettings }) => ({ readRetrievalSettings, saveRetrievalSettings })));
export const loadUpdateInstall = cachedLoader(() => import('../update-install.js').then(({ installUpdate, pluginInstallSupport }) => ({ installUpdate, pluginInstallSupport })));
const loadNotebooks = cachedLoader(() => import('../notebooks.js').then(({ listNotebooks, publishNotebook, unpublishNotebook, searchNotebooks }) => ({ listNotebooks, publishNotebook, unpublishNotebook, searchNotebooks })));

/** Lazy facade over `createAssistService()`, returning an injected `assist` untouched. */
export function createLazyAssist(injectedAssist) {
  if (injectedAssist) return injectedAssist;
  let instance = null;
  let creating = null;
  let disposeGeneration = 0;

  const ensureInstance = () => {
    if (instance) return Promise.resolve(instance);
    return (creating ||= loadAssist()
      .then(({ createAssistService }) => { instance = createAssistService(); return instance; })
      .catch((error) => { creating = null; throw error; }));
  };

  return Object.freeze({
    assistView: (root) => (instance ? instance.assistView(root) : { tasks: emptyTasks() }),
    clearAssist: (root) => (instance ? instance.clearAssist(root) : false),
    dispose() {
      disposeGeneration += 1;
      if (instance) instance.dispose();
      else if (creating) void creating.then((inst) => inst.dispose(), () => {});
    },
    async startAssist(ctx, request) {
      const generation = disposeGeneration;
      const real = await ensureInstance();
      if (generation !== disposeGeneration) throw new Error('后台助教已结束');
      return real.startAssist(ctx, request);
    },
  });
}

/** Lazy wrapper over `retrievalPort(ctx, { agent })`, keeping `tools()` and `service()` synchronous. */
export function createLazyRetrievalPort(ctx, { agent, load = loadRetrievalHost } = {}) {
  const read = (name) => { try { return ctx?.get?.(name); } catch { return undefined; } };
  const registry = () => { try { return read('tools') || ctx?.tools; } catch { return undefined; } };
  let realPort = null;
  return {
    tools() { return hostToolSchemas(registry(), agent); },
    service() { try { return read(RETRIEVAL_SERVICE) ?? ctx?.[RETRIEVAL_SERVICE]; } catch { return undefined; } },
    async call(name, args, options) {
      if (!realPort) {
        const { retrievalPort } = await load();
        realPort ||= retrievalPort(ctx, { agent });
      }
      return realPort.call(name, args, options);
    },
  };
}

/** Execute `notebook.*` host actions after dynamically loading `lib/notebooks.js`. */
export async function runNotebookAction(action, cwd, root, args) {
  const notebooks = await loadNotebooks();
  if (action === 'notebook.publish') await notebooks.publishNotebook(cwd, root);
  else if (action === 'notebook.unpublish') await notebooks.unpublishNotebook(root);
  else if (action === 'notebook.search') return { immediate: true, value: await notebooks.searchNotebooks(args?.query) };
  else if (action !== 'notebook.list') throw new Error(`Unknown action: ${action}`);
  return { immediate: false, value: await notebooks.listNotebooks(root) };
}

/** Read-only check from DSH's Plugins panel before a workspace is selected. */
export async function checkPluginRelease(args) {
  const { checkForUpdate } = await loadUpdateCheck();
  const view = await checkForUpdate({ force: args?.force === true });
  return { ...view, install: { available: false } };
}

/** One-click plugin upgrade (WP15), loading update/extension helpers on demand. */
export async function installPluginUpdate(ctx, service, args = {}) {
  const [{ installUpdate, pluginInstallSupport }, { ensureExtensionPackage }, { hostFetch }] = await Promise.all([
    loadUpdateInstall(), loadRetrievalExtension(), loadHttp(),
  ]);
  const support = pluginInstallSupport(ctx);
  const view = await service.call('update.check', {});
  if (typeof args.version !== 'string' || args.version !== view.latest) return { status: 'failed', code: 'UPDATE_STALE' };
  if (!support.available) return { status: 'failed', code: 'UPDATE_NO_INSTALLER' };
  if (view.upgradeAvailable === false) return { status: 'failed', code: 'UPDATE_UNAVAILABLE' };
  const active = [...(service.runtime.work?.jobs?.values() || [])].filter((job) => ['running', 'queued', 'cancelling'].includes(job.status));
  try {
    await ensureExtensionPackage({ manager: ctx.get?.('pluginManager'), httpFetch: hostFetch });
    return await installUpdate({
      view, manager: ctx.get?.('pluginManager'), httpFetch: hostFetch, desktop: support.desktop,
      activeJobs: active.length, confirmJobs: args.confirmJobs === true,
      cancelJobs: () => service.call('job.cancel', { all: true }).catch(() => {}),
    });
  } catch (error) {
    if (!String(error?.code || '').startsWith('UPDATE_')) throw error;
    console.warn(`[study-workspace] update.install ${error.code}: ${error.message}`);
    return {
      status: 'failed', code: error.code,
      ...(error.kind ? { kind: error.kind } : {}),
      ...(error.detail ? { detail: error.detail } : {}),
      ...(Number.isInteger(error.status) ? { httpStatus: error.status } : {}),
      ...(error.savedBytes > 0 ? { savedBytes: error.savedBytes } : {}),
    };
  }
}

/** Install or uninstall the DSH search extension bundle (WP28b) on demand. */
export async function runRetrievalExtensionAction(ctx, action, args = {}) {
  const manager = ctx.get?.('pluginManager');
  try {
    if (action === 'retrieval.extension.install') {
      const [{ installExtension }, { currentVersion }, { hostFetch }] = await Promise.all([
        loadRetrievalExtension(), loadUpdateCheck(), loadHttp(),
      ]);
      return await installExtension({ manager, version: currentVersion(), httpFetch: hostFetch, approvedBuilds: args.approvedBuilds });
    }
    const [{ uninstallExtension }, { readRetrievalSettings, saveRetrievalSettings }, { INDEX_TOOLS }] = await Promise.all([
      loadRetrievalExtension(), loadRetrievalSettings(), loadRetrievalIndex(),
    ]);
    const value = await uninstallExtension({ manager });
    const settings = await readRetrievalSettings();
    if (settings.provider === `mcp:${INDEX_TOOLS.query}`) await saveRetrievalSettings({ ...settings, provider: 'builtin' });
    return value;
  } catch (error) {
    if (/^EXTENSION_/.test(error?.code || '')) error.code = error.code.toLowerCase().replaceAll('_', '-');
    throw error;
  }
}

/** Attach search extension install state to a `retrieval.status` response (WP28b). */
export async function enrichRetrievalStatus(ctx, value) {
  const [{ classifyRetrievalStatus, extensionState }, { currentVersion }] = await Promise.all([
    loadRetrievalExtension(), loadUpdateCheck(),
  ]);
  classifyRetrievalStatus(value, await extensionState(ctx, currentVersion()));
}
