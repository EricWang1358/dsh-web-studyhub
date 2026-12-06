import { readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveDshHome } from '../../../../lib/runtime/dsh-home.js';

const PACKAGE_JSON_URL = new URL('../../../../package.json', import.meta.url);
const RETRIEVAL_EXTENSION_URL = new URL('../../../../lib/retrieval-extension.js', import.meta.url);
const EXTENSION_SINCE_RE = /export\s+const\s+EXTENSION_BUILD\b[^;]*?\bsince\s*:\s*['"]([^'"]+)['"]/;

function cachedLoader(load) {
  let pending = null;
  return () => (pending ||= Promise.resolve().then(load).catch((error) => {
    pending = null;
    throw error;
  }));
}

const loadDiscovery = cachedLoader(() => import('./discovery.mjs').then(({ discoverRetrieval }) => ({ discoverRetrieval })));
const loadInstaller = cachedLoader(() => import('./installer.mjs').then(({ createRetrievalInstaller }) => ({ createRetrievalInstaller })));
const loadMcpStdioClient = cachedLoader(() => import('./mcp-stdio-client.mjs').then(({ createMcpStdioClient }) => ({ createMcpStdioClient })));
const loadRetrievalIndex = cachedLoader(() => import('../../../../lib/retrieval-index.js').then(({ withIndexLock }) => ({ withIndexLock })));
const loadRetrievalSettings = cachedLoader(() => import('../../../../lib/retrieval-settings.js').then(({ readRetrievalSettings, saveRetrievalSettings }) => ({ readRetrievalSettings, saveRetrievalSettings })));

let cachedCurrentVersion = null;
let cachedSinceVersion = null;

function readCurrentVersion() {
  if (cachedCurrentVersion === null) {
    cachedCurrentVersion = JSON.parse(readFileSync(PACKAGE_JSON_URL, 'utf8')).version;
  }
  return cachedCurrentVersion;
}

function readSinceVersion() {
  if (cachedSinceVersion === null) {
    const match = EXTENSION_SINCE_RE.exec(readFileSync(RETRIEVAL_EXTENSION_URL, 'utf8'));
    if (!match) throw new Error('Unable to read EXTENSION_BUILD.since from lib/retrieval-extension.js');
    cachedSinceVersion = match[1];
  }
  return cachedSinceVersion;
}

function buildChildEnv(baseEnv, retrievalDir, hfEndpoint) {
  const childEnv = {
    ...baseEnv,
    DB_PATH: join(retrievalDir, 'lancedb'),
    CACHE_DIR: join(retrievalDir, 'models'),
    BASE_DIR: join(retrievalDir, 'documents'),
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  if (hfEndpoint) childEnv.HF_ENDPOINT = hfEndpoint;
  else delete childEnv.HF_ENDPOINT;
  return childEnv;
}

function lancedbUrlOf(ragEntry) {
  return pathToFileURL(createRequire(ragEntry).resolve('@lancedb/lancedb')).href;
}

function resolveCanInstallFlag({ canInstallPlatform, platform, arch, downloadPrefix, env }) {
  if (typeof canInstallPlatform === 'boolean') return canInstallPlatform;
  if ((platform === 'win32' && arch === 'x64') || downloadPrefix) return true;
  const envPrefix = typeof env.STUDYHUB_DESKTOP_RETRIEVAL_DOWNLOAD_PREFIX === 'string'
    ? env.STUDYHUB_DESKTOP_RETRIEVAL_DOWNLOAD_PREFIX.trim()
    : '';
  return Boolean(envPrefix);
}

async function runCandidateHeal(candidate, resolvedDshHome) {
  if (!candidate?.healPath) return {};
  try {
    const mod = await import(pathToFileURL(candidate.healPath).href);
    if (typeof mod?.healIndex !== 'function') return {};
    return await mod.healIndex({
      home: resolvedDshHome,
      execPath: process.execPath,
      electron: false,
      lancedb: () => lancedbUrlOf(candidate.ragEntry),
      warn: (message) => process.stderr.write(`[studyhub-desktop:retrieval] ${message}\n`),
    });
  } catch {
    return {};
  }
}

function createLazyInstaller(options) {
  let instancePromise = null;
  const getInstaller = () => (instancePromise ||= loadInstaller()
    .then(({ createRetrievalInstaller }) => createRetrievalInstaller(options))
    .catch((error) => { instancePromise = null; throw error; }));
  return Object.freeze({
    install: async (args) => (await getInstaller()).install(args),
    uninstall: async (args) => (await getInstaller()).uninstall(args),
  });
}

/** How long the whole start of the search server may take (initialize and its tool list). It opens its database first, and on a busy computer
    that is slow: the installed server took 29.1 s on a PC at 87 % CPU, and the 30 s given then failed it (2026-11-29). With a tool call's 90 s
    after it, a page that waits on the start still gets its answer within its own 200 s (ui/desktop/ipc.js). */
export const RETRIEVAL_START_TIMEOUT_MS = 100_000;

/**
 * Create the concrete Node IO ports for `application/retrieval-runtime.js`.
 */
export function createRetrievalRuntimePorts({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  home,
  dshHome,
  runner,
  httpFetch,
  downloadPrefix = '',
  canInstallPlatform,
  startTimeoutMs = RETRIEVAL_START_TIMEOUT_MS,
  extractZip,
} = {}) {
  const resolvedDshHome = dshHome || resolveDshHome({ env, home });
  const retrievalDir = join(resolvedDshHome, 'study', 'retrieval');
  const installer = createLazyInstaller({
    env, platform, home, dshHome: resolvedDshHome,
    ...(httpFetch ? { httpFetch } : {}),
    ...(downloadPrefix ? { downloadPrefix } : {}),
    ...(extractZip ? { extractZip } : {}),
  });
  const resolvedCanInstall = resolveCanInstallFlag({ canInstallPlatform, platform, arch, downloadPrefix, env });

  async function startClient(candidate, { hfEndpoint = '', onExit } = {}) {
    const { createMcpStdioClient } = await loadMcpStdioClient();
    const client = createMcpStdioClient({
      command: process.execPath,
      args: [candidate.serverPath, candidate.ragEntry],
      cwd: candidate.dir,
      env: buildChildEnv(env, retrievalDir, hfEndpoint),
      initTimeoutMs: startTimeoutMs,
      ...(runner?.spawnPersistent ? { spawnPersistent: runner.spawnPersistent } : {}),
      onExit,
    });
    await client.start();
    return client;
  }

  return Object.freeze({
    canInstallPlatform: resolvedCanInstall,
    installer,
    discover: async () => (await loadDiscovery()).discoverRetrieval({ env, platform, home, dshHome: resolvedDshHome }),
    ensureRetrievalDirs: () => mkdir(join(retrievalDir, 'documents'), { recursive: true }),
    readSettings: async () => (await loadRetrievalSettings()).readRetrievalSettings(),
    saveSettings: async (patch) => (await loadRetrievalSettings()).saveRetrievalSettings(patch),
    // The index's one lock: a write that is part of a build already holds it and goes straight in; any other write takes it here.
    withIndexLock: async (work, { signal } = {}) => (await loadRetrievalIndex()).withIndexLock(work, { retrievalDir, signal }),
    runHeal: (candidate) => runCandidateHeal(candidate, resolvedDshHome),
    startClient,
    getCurrentVersion: readCurrentVersion,
    getSinceVersion: readSinceVersion,
  });
}
