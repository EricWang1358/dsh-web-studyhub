import { redactSecret } from '../domain/redact.js';
import { RETRIEVAL_TOOL_PREFIX } from '../domain/retrieval-policy.js';

export const candidateIdentity = (candidate) => (candidate?.valid ? `${candidate.dir}|${candidate.version}` : '');
export const isRunning = (state) => Boolean(state.client && state.client.isRunning());
export const isStale = (state, epoch) => state.disposed || state.epoch !== epoch;
export const isHeld = (state) => state.disposed || state.swapping || state.uninstalling || state.repairing;
export const stopped = (candidate = null) => ({ running: false, candidate, notStarted: false });
export const resetStartFailure = (state) => { state.lastStartError = null; state.failedKey = ''; };

export function canCoalesceStart(state, allowStart, forceRediscover) {
  return Boolean(
    state.startPromise
    && state.startEpoch === state.epoch
    && (!allowStart || state.startAllow)
    && (!forceRediscover || state.startForce)
  );
}

function mapMcpToolsToDsh(rawTools) {
  return (Array.isArray(rawTools) ? rawTools : []).map((tool) => ({
    name: `${RETRIEVAL_TOOL_PREFIX}${tool.name}`,
    description: tool.description || '',
    parameters: tool.inputSchema || { type: 'object', properties: {} },
  }));
}

function clearClientState(state) {
  state.client = null;
  state.clientEpoch = -1;
  state.runningKey = '';
  state.tools = [];
}

function formatExitDetail(outcome) {
  return outcome?.stderr ? redactSecret(outcome.stderr).slice(-200) : `code=${outcome?.code ?? 'null'}`;
}

async function trackClose(state, client, epoch) {
  const closing = Promise.resolve().then(() => client.close()).catch(() => {});
  const combined = state.closePromise ? Promise.all([state.closePromise, closing]).then(() => {}) : closing;
  state.closePromise = combined;
  state.closeEpoch = Math.max(state.closeEpoch, epoch);
  try {
    await combined;
  } finally {
    if (state.closePromise === combined) {
      state.closePromise = null;
      state.closeEpoch = -1;
    }
  }
}

async function closeActiveClient(state, maxEpoch = Infinity) {
  if (state.client && state.clientEpoch <= maxEpoch) {
    const { client, clientEpoch } = state;
    clearClientState(state);
    await trackClose(state, client, clientEpoch);
  } else if (state.closePromise && state.closeEpoch <= maxEpoch) {
    await state.closePromise.catch(() => {});
  }
}

export async function stopActiveClient(state) {
  const epoch = ++state.epoch;
  while (state.startPromise && state.startEpoch < epoch) {
    await state.startPromise.catch(() => {});
  }
  await closeActiveClient(state, epoch - 1);
  return epoch;
}

function recordExitFailure(state, outcome, epoch, expectedClient) {
  if (isStale(state, epoch) || !expectedClient || state.client !== expectedClient) return;
  clearClientState(state);
  state.lastStartError = formatExitDetail(outcome);
  state.failedKey = candidateIdentity(state.candidate);
}

async function prepareCandidateStart(state, ports, selected, epoch) {
  const settings = await ports.readSettings().catch(() => ({ provider: 'builtin' }));
  if (isStale(state, epoch)) return null;
  const hfEndpoint = typeof settings?.hfEndpoint === 'string' ? settings.hfEndpoint : '';
  await ports.ensureRetrievalDirs?.();
  if (isStale(state, epoch)) return null;
  await ports.runHeal?.(selected).catch(() => ({}));
  return isStale(state, epoch) ? null : { hfEndpoint };
}

async function finalizeStartedClient(state, nextClient, meta) {
  const { selected, key, hfEndpoint, epoch, earlyExit, onPromote } = meta;
  if (isStale(state, epoch)) {
    await trackClose(state, nextClient, epoch);
    return stopped(selected);
  }
  if (earlyExit || !nextClient.isRunning()) {
    await trackClose(state, nextClient, epoch);
    if (isStale(state, epoch)) return stopped(selected);
    state.lastStartError = earlyExit ? formatExitDetail(earlyExit) : 'code=null';
    state.failedKey = key;
    return { running: false, candidate: selected, notStarted: true, error: state.lastStartError };
  }
  onPromote(nextClient);
  state.client = nextClient;
  state.clientEpoch = epoch;
  state.runningKey = `${key}|${hfEndpoint}`;
  state.tools = mapMcpToolsToDsh(nextClient.listTools());
  resetStartFailure(state);
  return { running: true, candidate: selected, notStarted: false };
}

async function startCandidateClient(state, ports, selected, epoch) {
  const key = candidateIdentity(selected);
  try {
    const prepared = await prepareCandidateStart(state, ports, selected, epoch);
    if (!prepared) return stopped(selected);
    let promoted = null;
    let earlyExit = null;
    const nextClient = await ports.startClient(selected, {
      hfEndpoint: prepared.hfEndpoint,
      onExit: (outcome) => {
        if (!promoted) { earlyExit = outcome; return; }
        recordExitFailure(state, outcome, epoch, promoted);
      },
    });
    return await finalizeStartedClient(state, nextClient, {
      selected, key, hfEndpoint: prepared.hfEndpoint, epoch, earlyExit, onPromote: (client) => { promoted = client; },
    });
  } catch (error) {
    if (isStale(state, epoch)) return stopped(selected);
    await closeActiveClient(state, epoch);
    if (isStale(state, epoch)) return stopped(selected);
    state.lastStartError = redactSecret(error?.message || error).slice(0, 300);
    state.failedKey = key;
    return { running: false, candidate: selected, notStarted: true, error: state.lastStartError };
  }
}

export async function resolveSelectedCandidate(state, ports, forceRediscover, epoch = null) {
  if (!forceRediscover && isRunning(state) && state.candidate) return state.candidate;
  const found = await ports.discover();
  if (epoch !== null && isStale(state, epoch)) return null;
  state.candidate = found?.selected?.valid ? found.selected : null;
  return state.candidate;
}

async function awaitReadyCandidate(state, ports, forceRediscover, epoch) {
  if (state.closePromise) await state.closePromise.catch(() => {});
  if (isStale(state, epoch)) return { done: stopped(state.candidate) };
  const selected = await resolveSelectedCandidate(state, ports, forceRediscover, epoch);
  if (isStale(state, epoch)) return { done: stopped(state.candidate) };
  if (!selected) {
    await closeActiveClient(state, epoch);
    if (!isStale(state, epoch)) resetStartFailure(state);
    return { done: stopped(null) };
  }
  return { selected };
}

export async function ensureCandidateRunning(state, ports, { allowStart, forceRediscover, epoch }) {
  const resolved = await awaitReadyCandidate(state, ports, forceRediscover, epoch);
  if (resolved.done) return resolved.done;
  const { selected } = resolved;
  const key = candidateIdentity(selected);
  if (isRunning(state) && state.runningKey.startsWith(`${key}|`)) {
    return { running: true, candidate: selected, notStarted: false };
  }
  if (state.client) await closeActiveClient(state, epoch);
  if (isStale(state, epoch)) return stopped(selected);
  const failedBefore = Boolean(state.lastStartError && state.failedKey === key);
  if (!allowStart || (!forceRediscover && failedBefore)) {
    return {
      running: false,
      candidate: selected,
      notStarted: failedBefore,
      ...(failedBefore ? { error: state.lastStartError } : {}),
    };
  }
  return startCandidateClient(state, ports, selected, epoch);
}
