import { ALL_CLI_PROVIDERS, PROVIDER_DISPLAY_NAMES, SUPPORTED_CLI_PROVIDERS } from '../domain/contracts.js';

const DEFAULT_CACHE_TTL_MS = 30_000;
const AUTH_ERROR_RE = /\b(unauth|unauthorized|not logged in|login required|sign in|authenticate|credentials?|token expired|auth)\b/i;

const REASON_MESSAGES = Object.freeze({
  ready: {
    zh: (p) => (p.version ? `已就绪 (v${p.version})` : '已就绪'),
    en: (p) => (p.version ? `Ready (v${p.version})` : 'Ready'),
  },
  unauthenticated: {
    zh: (p) => `检测到 ${p.cli || 'CLI'}，但尚未登录账号`,
    en: (p) => `Detected ${p.cli || 'CLI'}, but it is not signed in yet`,
  },
  'not-installed': {
    zh: () => '未检测到本机安装',
    en: () => 'Not installed locally',
  },
  'coming-soon-not-installed': {
    zh: () => '尚未安装（按服务条款暂不支持复用消费者订阅登录）',
    en: () => 'Not installed (consumer subscription OAuth is not supported per ToS)',
  },
  'coming-soon-detected': {
    zh: (p) => (p.version
      ? `已检测到 v${p.version}（按服务条款暂不支持复用消费者订阅登录）`
      : '已检测到本机 CLI（按服务条款暂不支持复用消费者订阅登录）'),
    en: (p) => (p.version
      ? `Detected v${p.version} (consumer subscription OAuth is not supported per ToS)`
      : 'Detected locally (consumer subscription OAuth is not supported per ToS)'),
  },
  'broken-shim': {
    zh: () => '启动脚本损坏或目标文件缺失',
    en: () => 'Broken launch shim or missing target',
  },
  'probe-timeout': {
    zh: () => '版本检测超时',
    en: () => 'Version probe timed out',
  },
  'spawn-error': {
    zh: (p) => `无法启动程序 (${p.code || 'unknown'})`,
    en: (p) => `Failed to launch (${p.code || 'unknown'})`,
  },
  'exit-error': {
    zh: (p) => `版本检测失败（退出码 ${p.code || 'unknown'}）`,
    en: (p) => `Version probe failed (exit code ${p.code || 'unknown'})`,
  },
  'version-unparsed': {
    zh: () => '未能解析 CLI 版本号',
    en: () => 'Could not parse CLI version',
  },
});

function isAuthErrorText(text) {
  return AUTH_ERROR_RE.test(String(text ?? ''));
}

/**
 * Format a structured `ProbeResult` reason into `'zh'` or `'en'`.
 */
export function localizeProbeResult(provider, language = 'zh') {
  const lang = language === 'en' ? 'en' : 'zh';
  const entry = REASON_MESSAGES[provider.reasonCode];
  if (!entry) return { ...provider };
  const params = provider.reasonParams || {};
  let text = entry[lang](params);
  if (!provider.supported && !provider.reasonCode.startsWith('coming-soon-')) {
    text = lang === 'en' ? `${text} (coming soon)` : `${text}（即将支持）`;
  }
  return { ...provider, reason: text };
}

/**
 * Localize an array of `ProbeResult` objects for the requested UI language.
 */
export function localizeProviders(providers, language = 'zh') {
  return (Array.isArray(providers) ? providers : []).map((item) => localizeProbeResult(item, language));
}

function makeProbeResult({ id, supported, authMethod, status, executablePath, version, reasonCode, reasonParams = {}, models }) {
  return localizeProbeResult({
    id, name: PROVIDER_DISPLAY_NAMES[id], supported, status, executablePath, version, reasonCode, reasonParams, reason: '',
    ...(authMethod !== undefined ? { authMethod } : {}),
    ...(models !== undefined ? { models } : {}),
  }, 'zh');
}

function buildNotInstalled(id, supported) {
  return makeProbeResult({
    id, supported, status: supported ? 'not-installed' : 'coming-soon', executablePath: null, version: null,
    reasonCode: supported ? 'not-installed' : 'coming-soon-not-installed',
  });
}

function buildBrokenShim(id, supported, failure) {
  return makeProbeResult({
    id, supported, status: supported ? 'broken-shim' : 'coming-soon', executablePath: failure.candidate, version: null,
    reasonCode: failure.reasonCode || 'broken-shim', reasonParams: failure.reasonParams || {},
  });
}

async function probeSupportedAgy({ candidates, probeVersion, listAgyModels }) {
  let firstBroken = null;
  for (const candidate of candidates) {
    const ver = await probeVersion('agy', candidate);
    if (!ver.ok) {
      firstBroken ||= { candidate, reasonCode: ver.reasonCode || 'broken-shim', reasonParams: ver.reasonParams || {} };
      continue;
    }
    const modelsResult = await listAgyModels(candidate);
    if (modelsResult.unauthenticated || (!modelsResult.ok && isAuthErrorText(modelsResult.reason))) {
      return makeProbeResult({
        id: 'agy', supported: true, status: 'unauthenticated', executablePath: candidate, version: ver.version,
        reasonCode: 'unauthenticated', reasonParams: { cli: 'agy CLI' }, models: [],
      });
    }
    return makeProbeResult({
      id: 'agy', supported: true, status: 'ready', executablePath: candidate, version: ver.version,
      reasonCode: 'ready', reasonParams: ver.version ? { version: ver.version } : {},
      models: Array.isArray(modelsResult.models) ? modelsResult.models : [],
    });
  }
  return firstBroken ? buildBrokenShim('agy', true, firstBroken) : buildNotInstalled('agy', true);
}

/** The models a ready codex lists. Listing them is a convenience (the page offers them in a dropdown): a codex that cannot is still ready. */
async function codexModels(listCodexModels, candidate) {
  try {
    const listed = await listCodexModels(candidate);
    return listed?.ok && Array.isArray(listed.models) ? listed.models : [];
  } catch {
    return [];
  }
}

async function probeSupportedCodex({ candidates, probeVersion, checkCodexAuth, listCodexModels }) {
  let firstBroken = null;
  for (const candidate of candidates) {
    const ver = await probeVersion('codex', candidate);
    if (!ver.ok) {
      firstBroken ||= { candidate, reasonCode: ver.reasonCode || 'broken-shim', reasonParams: ver.reasonParams || {} };
      continue;
    }
    const auth = await checkCodexAuth(candidate);
    if (!auth?.authenticated) {
      return makeProbeResult({
        id: 'codex', supported: true, status: 'unauthenticated', executablePath: candidate, version: ver.version,
        reasonCode: 'unauthenticated', reasonParams: { cli: 'Codex CLI' },
      });
    }
    return makeProbeResult({
      id: 'codex', supported: true, authMethod: auth.authMethod, status: 'ready', executablePath: candidate, version: ver.version,
      reasonCode: 'ready', reasonParams: ver.version ? { version: ver.version } : {},
      models: await codexModels(listCodexModels, candidate),
    });
  }
  return firstBroken ? buildBrokenShim('codex', true, firstBroken) : buildNotInstalled('codex', true);
}

async function probeComingSoonProvider({ id, candidates, probeVersion }) {
  let firstBroken = null;
  for (const candidate of candidates) {
    const ver = await probeVersion(id, candidate);
    if (ver.ok) {
      return makeProbeResult({
        id, supported: false, status: 'coming-soon', executablePath: candidate, version: ver.version,
        reasonCode: 'coming-soon-detected', reasonParams: ver.version ? { version: ver.version } : {},
      });
    }
    firstBroken ||= { candidate, reasonCode: ver.reasonCode || 'broken-shim', reasonParams: ver.reasonParams || {} };
  }
  return firstBroken ? buildBrokenShim(id, false, firstBroken) : buildNotInstalled(id, false);
}

async function probeSingleProvider({ id, customPath, listCandidates, probeVersion, listAgyModels, checkCodexAuth, listCodexModels }) {
  const supported = SUPPORTED_CLI_PROVIDERS.includes(id);
  const candidates = await listCandidates(id, { customPath });
  if (!candidates.length) return buildNotInstalled(id, supported);
  if (id === 'agy') return probeSupportedAgy({ candidates, probeVersion, listAgyModels });
  if (id === 'codex') return probeSupportedCodex({ candidates, probeVersion, checkCodexAuth, listCodexModels });
  return probeComingSoonProvider({ id, candidates, probeVersion });
}

function readCustomPathFor(getCustomPath, id) {
  if (typeof getCustomPath !== 'function') return '';
  if (getCustomPath.length === 0) return id === 'agy' ? (getCustomPath() || '') : '';
  return getCustomPath(id) || '';
}

function pathsMatchCache(paths, prevPaths, providers) {
  for (const id of SUPPORTED_CLI_PROVIDERS) {
    const nextPath = paths[id] || '';
    const prevPath = prevPaths[id] || '';
    if (nextPath === prevPath) continue;
    if (nextPath && Array.isArray(providers) && providers.some((item) => item.id === id && item.executablePath === nextPath)) {
      continue;
    }
    return false;
  }
  return true;
}

function isFreshEntry(entry, customPath, nowMs, ttlMs) {
  if (!entry || nowMs - entry.at >= ttlMs) return false;
  return entry.customPath === customPath || (Boolean(customPath) && entry.result?.executablePath === customPath);
}

/**
 * Orchestrate local CLI provider discovery with TTL caching.
 * Depends only on injected ports (no direct fs or child_process imports).
 */
export function createProviderDiscovery({
  listCandidates,
  probeVersion,
  listAgyModels,
  checkCodexAuth = async () => ({ ok: false, authenticated: false, detail: '' }),
  listCodexModels = async () => ({ ok: false, models: [], reason: '' }),
  getCustomPath = () => '',
  ttlMs = DEFAULT_CACHE_TTL_MS,
  now = () => Date.now(),
}) {
  let cached = null;
  let cachedAt = 0;
  let cachedPaths = { agy: '', codex: '' };
  let scanSeq = 0;
  let inFlight = null;
  let inFlightKey = '';
  const byId = new Map();
  const inFlightById = new Map();
  const seqById = new Map();

  const readPaths = () => ({ agy: readCustomPathFor(getCustomPath, 'agy'), codex: readCustomPathFor(getCustomPath, 'codex') });
  const isFresh = (paths) => cached !== null && pathsMatchCache(paths, cachedPaths, cached) && now() - cachedAt < ttlMs;
  const probeDeps = { listCandidates, probeVersion, listAgyModels, checkCodexAuth, listCodexModels };

  function getCacheState() {
    if (cached === null) return { providers: [], hasScanned: false, fresh: false, state: 'unscanned', scanning: inFlight !== null, scannedAt: 0 };
    const fresh = isFresh(readPaths());
    return { providers: cached, hasScanned: true, fresh, state: fresh ? 'fresh' : 'stale', scanning: inFlight !== null, scannedAt: cachedAt };
  }

  async function scanProvider(id, { force = false } = {}) {
    if (!ALL_CLI_PROVIDERS.includes(id)) return null;
    const customPath = readCustomPathFor(getCustomPath, id);
    if (!force && isFreshEntry(byId.get(id), customPath, now(), ttlMs)) return byId.get(id).result;
    const pending = inFlightById.get(id);
    if (pending && pending.customPath === customPath) return pending.promise;
    const seq = (seqById.get(id) || 0) + 1;
    seqById.set(id, seq);
    const promise = probeSingleProvider({ id, customPath, ...probeDeps }).then((result) => {
      if (seq === seqById.get(id)) {
        byId.set(id, { result, at: now(), customPath });
        if (cached) cached = cached.map((item) => (item.id === id ? result : item));
      }
      return result;
    });
    inFlightById.set(id, { customPath, promise });
    try { return await promise; } finally {
      if (inFlightById.get(id)?.promise === promise) inFlightById.delete(id);
    }
  }

  async function scan({ force = false } = {}) {
    const paths = readPaths();
    const customKey = `${paths.agy}\0${paths.codex}`;
    if (!force && isFresh(paths)) return cached;
    if (inFlight && inFlightKey === customKey) return inFlight;
    const seq = ++scanSeq;
    const run = Promise.all(ALL_CLI_PROVIDERS.map((id) => scanProvider(id, { force }))).then((providers) => {
      if (seq === scanSeq) { cached = providers; cachedAt = now(); cachedPaths = { ...paths }; }
      return providers;
    });
    inFlight = run;
    inFlightKey = customKey;
    try { return await run; } finally {
      if (inFlight === run) { inFlight = null; inFlightKey = ''; }
    }
  }

  const getCached = () => cached || [...byId.values()].map((entry) => entry.result);
  const findReadyPath = (id) => {
    const direct = byId.get(id)?.result;
    if (direct) return direct.status === 'ready' ? (direct.executablePath || '') : '';
    return (cached || []).find((item) => item.id === id && item.status === 'ready')?.executablePath || '';
  };

  return Object.freeze({
    scan, scanProvider, getCached, getCacheState, findReadyPath,
    findReadyAgyPath: () => findReadyPath('agy'), findReadyCodexPath: () => findReadyPath('codex'),
  });
}
