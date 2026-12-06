import {
  RETRIEVAL_COMPANION_PROVIDER_ID,
  RETRIEVAL_TOOL_PREFIX,
  RETRIEVAL_WRITE_TOOLS,
  buildDesktopExtensionState,
  formatRetrievalError,
  sanitizeDesktopRetrievalStatus,
} from '../domain/retrieval-policy.js';
import {
  canCoalesceStart,
  ensureCandidateRunning,
  isHeld,
  isRunning,
  isStale,
  resetStartFailure,
  resolveSelectedCandidate,
  stopActiveClient,
  stopped,
} from './retrieval-lifecycle.js';

const WRITE_TOOL_SET = new Set(RETRIEVAL_WRITE_TOOLS);
const TOOL_CALL_TIMEOUT_MS = 15 * 60 * 1000;

function runtimeError(code, detail = '') {
  return Object.assign(new Error(formatRetrievalError(code, 'zh', detail)), { code });
}

function parseCallArguments(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object') return rawArgs;
  if (typeof rawArgs === 'string' && rawArgs.trim()) return JSON.parse(rawArgs);
  return {};
}

async function invokeRetrievalTool(state, ports, { name, rawArgs, signal }) {
  if (typeof name !== 'string' || !name.startsWith(RETRIEVAL_TOOL_PREFIX)) {
    const msg = `Unknown retrieval tool: ${String(name)}`;
    return { isError: true, error: { message: msg }, content: [{ type: 'text', text: msg }] };
  }
  if (!isRunning(state)) {
    const msg = formatRetrievalError('retrieval-start-failed', 'zh');
    return { isError: true, error: { message: msg }, content: [{ type: 'text', text: msg }] };
  }
  const rawName = name.slice(RETRIEVAL_TOOL_PREFIX.length);
  const args = parseCallArguments(rawArgs);
  const isWrite = WRITE_TOOL_SET.has(rawName);
  const runCall = async () => {
    const active = state.client;
    if (!active?.isRunning()) throw runtimeError('retrieval-start-failed');
    try {
      return await active.callTool(rawName, args, { signal, timeoutMs: TOOL_CALL_TIMEOUT_MS });
    } catch (error) {
      const abortedOrTimedOut = Boolean(signal?.aborted || error?.code === 'ABORT_ERR' || error?.code === 'retrieval-call-timeout');
      if (isWrite && abortedOrTimedOut) await stopActiveClient(state);
      throw error;
    }
  };
  const mcpResult = isWrite && typeof ports.withIndexLock === 'function'
    ? await ports.withIndexLock(runCall, { signal })
    : await runCall();
  return {
    isError: Boolean(mcpResult?.isError),
    value: mcpResult,
    content: Array.isArray(mcpResult?.content) ? mcpResult.content : [],
    ...(mcpResult?.structuredContent !== undefined ? { structuredContent: mcpResult.structuredContent } : {}),
  };
}

function createToolsService(state, ports) {
  return {
    schemas: () => (isRunning(state) ? [...state.tools] : []),
    async execute(input = {}) {
      if (typeof input.name === 'string' && input.name) {
        return invokeRetrievalTool(state, ports, { name: input.name, rawArgs: input.arguments, signal: input.signal });
      }
      if (Array.isArray(input.calls)) {
        const results = [];
        for (const item of input.calls) {
          const result = await invokeRetrievalTool(state, ports, {
            name: item.name,
            rawArgs: item.arguments,
            signal: input.signal,
          });
          results.push({ callId: item.id, result });
        }
        return { results, additionalContexts: [], concluded: false };
      }
      throw runtimeError('retrieval-start-failed', 'missing tool name');
    },
  };
}

async function resetCompanionSettingIfRemoved(ports) {
  if (typeof ports.readSettings !== 'function' || typeof ports.saveSettings !== 'function') return;
  const settings = await ports.readSettings().catch(() => null);
  if (settings?.provider === RETRIEVAL_COMPANION_PROVIDER_ID) {
    await ports.saveSettings({ ...settings, provider: 'builtin' }).catch(() => {});
  }
}

function runSerialized(state, kind, work) {
  if (state.installPromise) {
    if (state.mutationKind === kind) return state.installPromise;
    return Promise.reject(runtimeError('extension-busy'));
  }
  state.mutationKind = kind;
  state.installPromise = Promise.resolve().then(work).finally(() => {
    state.installPromise = null;
    state.mutationKind = '';
  });
  return state.installPromise;
}

function enrichDesktopStatus(state, ports, canInstallPlatform, rawStatus) {
  const running = isRunning(state);
  const extension = buildDesktopExtensionState({
    candidate: state.candidate,
    currentVersion: ports.getCurrentVersion(),
    sinceVersion: ports.getSinceVersion?.(),
    canInstall: canInstallPlatform,
    error: !running && state.lastStartError ? 'retrieval-start-failed' : null,
    errorDetail: !running && state.lastStartError ? state.lastStartError : null,
  });
  const notStarted = Boolean(extension.installed && !running && state.lastStartError);
  return sanitizeDesktopRetrievalStatus(rawStatus, extension, { notStarted });
}

async function performInstall(state, ports, ensureReady, signal) {
  let stoppedForSwap = false;
  let installed;
  state.repairing = false;
  try {
    installed = await ports.installer.install({
      version: ports.getCurrentVersion(),
      signal,
      beforeSwap: async () => {
        stoppedForSwap = true;
        state.swapping = true;
        await stopActiveClient(state);
      },
    });
  } catch (error) {
    state.swapping = false;
    if (stoppedForSwap) await ensureReady({ allowStart: true, forceRediscover: true }).catch(() => {});
    if (signal?.aborted && error?.code !== 'extension-install-cancelled') throw runtimeError('extension-install-cancelled');
    throw error;
  } finally {
    state.swapping = false;
  }
  if (!stoppedForSwap) await stopActiveClient(state);
  resetStartFailure(state);
  await ensureReady({ allowStart: true, forceRediscover: true });
  return { status: 'installed', restartRequired: false, application: 'applied', version: installed.version, source: 'desktop' };
}

async function performUninstall(state, ports) {
  const current = await resolveSelectedCandidate(state, ports, true);
  if (!current || current.source !== 'desktop') throw runtimeError('extension-uninstall-refused');
  state.repairing = false;
  state.uninstalling = true;
  try {
    await stopActiveClient(state);
    await ports.installer.uninstall({ targetPath: current.dir });
    resetStartFailure(state);
    const remaining = await resolveSelectedCandidate(state, ports, true);
    if (!remaining) await resetCompanionSettingIfRemoved(ports);
  } finally {
    state.uninstalling = false;
  }
  return { status: 'removed', application: 'applied' };
}

function createInitialState() {
  return {
    candidate: null, client: null, clientEpoch: -1, runningKey: '', tools: [],
    startPromise: null, startEpoch: -1, startAllow: false, startForce: false,
    closePromise: null, closeEpoch: -1, epoch: 0,
    swapping: false, uninstalling: false, repairing: false,
    installPromise: null, installAbort: null, mutationKind: '', lastStartError: null, failedKey: '', disposed: false,
  };
}

async function ensureReadyLoop(state, ports, { allowStart = true, forceRediscover = false } = {}) {
  while (true) {
    if (isHeld(state)) return stopped(state.disposed ? null : state.candidate);
    if (canCoalesceStart(state, allowStart, forceRediscover)) return state.startPromise;
    if (state.startPromise) {
      await state.startPromise.catch(() => {});
      continue;
    }
    const epoch = state.epoch;
    state.startEpoch = epoch;
    state.startAllow = Boolean(allowStart);
    state.startForce = Boolean(forceRediscover);
    const pending = ensureCandidateRunning(state, ports, { allowStart, forceRediscover, epoch }).finally(() => {
      if (state.startPromise === pending) {
        state.startPromise = null;
        state.startEpoch = -1;
        state.startAllow = false;
        state.startForce = false;
      }
    });
    state.startPromise = pending;
    return pending;
  }
}

/**
 * Pure application coordinator for StudyHub Desktop Retrieval (B+D hybrid).
 * All filesystem, network, locking, and process IO is injected through `ports`.
 */
export function createRetrievalRuntime(ports) {
  const canInstallPlatform = ports.canInstallPlatform !== false;
  const state = createInitialState();
  const ensureReady = (options) => ensureReadyLoop(state, ports, options);

  async function ensureReadyIfConfigured() {
    if (isHeld(state) || isRunning(state)) return { running: isRunning(state) };
    const epoch = state.epoch;
    const settings = await ports.readSettings().catch(() => ({ provider: 'builtin' }));
    if (isHeld(state) || isStale(state, epoch)) return { running: isRunning(state) };
    if (!settings?.provider || settings.provider === 'builtin') return { running: false };
    return ensureReady({ allowStart: true });
  }

  async function restart() {
    state.repairing = false;
    resetStartFailure(state);
    const targetEpoch = await stopActiveClient(state);
    if (isHeld(state) || isStale(state, targetEpoch)) return stopped(state.candidate);
    return ensureReady({ allowStart: true, forceRediscover: true });
  }

  return Object.freeze({
    ensureReady,
    ensureReadyIfConfigured,
    asDshToolsService: () => createToolsService(state, ports),
    enrichStatus: (rawStatus) => enrichDesktopStatus(state, ports, canInstallPlatform, rawStatus),
    install: () => {
      if (!canInstallPlatform) return Promise.reject(runtimeError('extension-unsupported-platform'));
      return runSerialized(state, 'install', () => {
        const controller = new AbortController();
        state.installAbort = controller;
        return performInstall(state, ports, ensureReady, controller.signal).finally(() => {
          if (state.installAbort === controller) state.installAbort = null;
        });
      });
    },
    cancelInstall: () => {
      if (state.mutationKind !== 'install' || !state.installAbort) return { cancelled: false };
      state.installAbort.abort();
      return { cancelled: true };
    },
    uninstall: () => runSerialized(state, 'uninstall', () => performUninstall(state, ports)),
    restart,
    beforeRepair: async () => { state.repairing = true; await stopActiveClient(state); },
    afterRepair: () => {
      state.repairing = false;
      resetStartFailure(state);
      return ensureReady({ allowStart: true, forceRediscover: true });
    },
    stop: () => stopActiveClient(state),
    dispose: async () => {
      state.disposed = true;
      state.repairing = false;
      state.installAbort?.abort();
      await stopActiveClient(state);
    },
    isRunning: () => isRunning(state),
    getCandidate: () => state.candidate,
  });
}
