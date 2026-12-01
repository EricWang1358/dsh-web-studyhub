import { mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXTENSION_BUILD } from '../../../../lib/retrieval-extension.js';
import { withIndexLock } from '../../../../lib/retrieval-index.js';
import { readRetrievalSettings, saveRetrievalSettings } from '../../../../lib/retrieval-settings.js';
import { currentVersion } from '../../../../lib/update-check.js';
import { discoverRetrieval, resolveDshHome } from './discovery.mjs';
import { createRetrievalInstaller } from './installer.mjs';
import { createMcpStdioClient } from './mcp-stdio-client.mjs';

function buildChildEnv(baseEnv, retrievalDir, hfEndpoint) {
  const childEnv = {
    ...baseEnv,
    DB_PATH: join(retrievalDir, 'lancedb'),
    CACHE_DIR: join(retrievalDir, 'models'),
    BASE_DIR: join(retrievalDir, 'documents'),
  };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  if (hfEndpoint) {
    childEnv.HF_ENDPOINT = hfEndpoint;
  } else {
    delete childEnv.HF_ENDPOINT;
  }
  return childEnv;
}

function lancedbUrlOf(ragEntry) {
  return pathToFileURL(createRequire(ragEntry).resolve('@lancedb/lancedb')).href;
}

function resolveCanInstallFlag({ canInstallPlatform, platform, arch, downloadPrefix, env }) {
  if (typeof canInstallPlatform === 'boolean') return canInstallPlatform;
  if (platform === 'win32' && arch === 'x64') return true;
  if (downloadPrefix) return true;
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
  const installer = createRetrievalInstaller({
    env,
    platform,
    home,
    dshHome: resolvedDshHome,
    ...(httpFetch ? { httpFetch } : {}),
    ...(downloadPrefix ? { downloadPrefix } : {}),
    ...(extractZip ? { extractZip } : {}),
  });
  const resolvedCanInstall = resolveCanInstallFlag({
    canInstallPlatform, platform, arch, downloadPrefix, env,
  });

  async function startClient(candidate, { hfEndpoint = '', onExit } = {}) {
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
    discover: () => discoverRetrieval({ env, platform, home, dshHome: resolvedDshHome }),
    ensureRetrievalDirs: () => mkdir(join(retrievalDir, 'documents'), { recursive: true }),
    readSettings: () => readRetrievalSettings(),
    saveSettings: (patch) => saveRetrievalSettings(patch),
    // The index's one lock: a write that is part of a build already holds it and goes straight in; any other write takes it here.
    withIndexLock: (work, { signal } = {}) => withIndexLock(work, { retrievalDir, signal }),
    runHeal: (candidate) => runCandidateHeal(candidate, resolvedDshHome),
    startClient,
    getCurrentVersion: () => currentVersion(),
    getSinceVersion: () => EXTENSION_BUILD.since,
  });
}
