import { randomUUID } from 'node:crypto';
import { access, mkdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { hostFetch } from '../../../../lib/http.js';
import {
  DOWNLOAD_IDLE_TIMEOUT_MS,
  MAX_RETRY_AFTER_MS,
  RETRY_DELAYS_MS,
  defaultDownloadSleep,
} from '../../../../lib/shared/http-download.js';
import { releaseDownloadPrefix } from '../../../../lib/update-check.js';
import { parseSha256SumsLine, retrievalReleaseUrls } from '../../domain/retrieval-policy.js';
import { resolveDesktopRetrievalDir, resolveDshHome, validateRetrievalDir } from './discovery.mjs';
import {
  DOWNLOAD_TIMEOUT_MS,
  cancelledError,
  downloadAssetToFile,
  fetchSmallBytes,
  hashFileSha256,
  installerError,
  throwIfCancelled,
} from './download-stream.mjs';
import { extractZipArchive } from './zip-extract.mjs';

export const MAX_RETRIEVAL_ZIP_BYTES = 450 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES = 1024 * 1024;
const SWAP_RETRIES = 6;

const exists = (targetPath) => access(targetPath).then(() => true, () => false);

function normalizeForCompare(pathValue, platform) {
  const abs = resolve(pathValue);
  return platform === 'win32' ? abs.toLowerCase() : abs;
}

function isInsideDir(childPath, parentPath, platform) {
  const rel = relative(normalizeForCompare(parentPath, platform), normalizeForCompare(childPath, platform));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function renameWithRetry(fromPath, toPath) {
  let lastError = null;
  for (let attempt = 0; attempt < SWAP_RETRIES; attempt += 1) {
    try { await rename(fromPath, toPath); return; } catch (error) {
      lastError = error;
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(error?.code) || attempt + 1 >= SWAP_RETRIES) throw error;
      await defaultDownloadSleep(100 * (attempt + 1));
    }
  }
  throw lastError;
}

async function swapDirectoryAtomic(stageDir, targetDir) {
  const backupDir = join(dirname(targetDir), `.retrieval-backup-${randomUUID()}`);
  const hadExisting = await exists(targetDir);
  if (hadExisting) await renameWithRetry(targetDir, backupDir);
  try { await renameWithRetry(stageDir, targetDir); } catch (error) {
    if (hadExisting) await renameWithRetry(backupDir, targetDir).catch(() => {});
    throw installerError('extension-install', error?.message || 'atomic swap failed');
  }
  if (hadExisting) await rm(backupDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
}

function resolvePrefix(env, explicitPrefix) {
  if (typeof explicitPrefix === 'string' && explicitPrefix.trim()) return explicitPrefix.trim();
  const envPrefix = typeof env.STUDYHUB_DESKTOP_RETRIEVAL_DOWNLOAD_PREFIX === 'string'
    ? env.STUDYHUB_DESKTOP_RETRIEVAL_DOWNLOAD_PREFIX.trim() : '';
  return envPrefix || releaseDownloadPrefix();
}

async function downloadVerifiedBundleToFile({ release, netOptions, maxZipBytes, tempDir, signal }) {
  const sumsBytes = await fetchSmallBytes({ url: release.sha256Url, limit: MAX_CHECKSUMS_BYTES, ...netOptions, signal });
  const expectedSha = parseSha256SumsLine(sumsBytes.toString('utf8'), release.name);
  if (!expectedSha) throw installerError('extension-checksum', `missing ${release.name}`);
  await mkdir(tempDir, { recursive: true });
  const zipPath = join(tempDir, `studyhub-retrieval-${randomUUID()}.zip`);
  try {
    const bytes = await downloadAssetToFile({ url: release.assetUrl, destPath: zipPath, limit: maxZipBytes, ...netOptions, signal });
    const actualSha = await hashFileSha256(zipPath, signal);
    if (actualSha !== expectedSha) throw installerError('extension-checksum', 'sha256 mismatch');
    return { zipPath, sha256: actualSha, bytes };
  } catch (error) {
    await rm(zipPath, { force: true }).catch(() => {});
    throw error;
  }
}

async function stageValidateAndSwap({ zipPath, targetDir, validateDir, beforeSwap, platform, extractZip = extractZipArchive, signal }) {
  throwIfCancelled(signal);
  await mkdir(dirname(targetDir), { recursive: true });
  const stageDir = join(dirname(targetDir), `.retrieval-stage-${randomUUID()}`);
  try {
    await extractZip(zipPath, stageDir, { platform, signal });
    throwIfCancelled(signal);
    const checked = await validateDir(stageDir, { source: 'desktop', profile: 'desktop' });
    if (!checked.valid) throw installerError('extension-install', checked.reason || 'invalid bundle');
    throwIfCancelled(signal);
    if (typeof beforeSwap === 'function') await beforeSwap();
    await swapDirectoryAtomic(stageDir, targetDir);
    return checked;
  } catch (error) {
    if (signal?.aborted) throw cancelledError();
    throw error;
  } finally {
    await rm(stageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

const INSTALLER_DEFAULTS = Object.freeze({
  httpFetch: hostFetch, downloadPrefix: '', timeoutMs: DOWNLOAD_TIMEOUT_MS,
  retryDelaysMs: RETRY_DELAYS_MS, maxRetryAfterMs: MAX_RETRY_AFTER_MS, now: Date.now,
  maxZipBytes: MAX_RETRIEVAL_ZIP_BYTES, tempDir: tmpdir(), validateDir: validateRetrievalDir, extractZip: extractZipArchive,
});

function normalizeInstallerOptions(raw = {}) {
  const defined = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined));
  const merged = { ...INSTALLER_DEFAULTS, env: process.env, platform: process.platform, ...defined };
  const { env, platform, home } = merged;
  return {
    ...merged,
    idleTimeoutMs: merged.idleTimeoutMs ?? Math.min(merged.timeoutMs, DOWNLOAD_IDLE_TIMEOUT_MS),
    targetDir: resolve(merged.desktopDir || resolveDesktopRetrievalDir({ env, platform, home })),
    dshProfilesDir: resolve(merged.dshHome || resolveDshHome({ env, home }), 'profiles'),
  };
}

/** Create the standalone Desktop Retrieval (B) installer & uninstaller. */
export function createRetrievalInstaller(rawOptions = {}) {
  const {
    env, platform, targetDir, dshProfilesDir, httpFetch, downloadPrefix, attempts, sleep,
    timeoutMs, idleTimeoutMs, retryDelaysMs, maxRetryAfterMs, now, maxZipBytes, tempDir, validateDir, extractZip,
  } = normalizeInstallerOptions(rawOptions);
  function assertSafeManagedTarget(candidatePath = targetDir) {
    if (normalizeForCompare(candidatePath, platform) !== normalizeForCompare(targetDir, platform) || isInsideDir(targetDir, dshProfilesDir, platform)) {
      throw installerError('extension-uninstall-refused');
    }
  }
  async function install({ version, beforeSwap, signal } = {}) {
    assertSafeManagedTarget(targetDir);
    throwIfCancelled(signal);
    const release = retrievalReleaseUrls(version, resolvePrefix(env, downloadPrefix));
    const { zipPath, sha256, bytes } = await downloadVerifiedBundleToFile({
      release,
      netOptions: { httpFetch, attempts, sleep, timeoutMs, idleTimeoutMs, retryDelaysMs, maxRetryAfterMs, now },
      maxZipBytes,
      tempDir,
      signal,
    });
    try {
      const checked = await stageValidateAndSwap({ zipPath, targetDir, validateDir, beforeSwap, platform, extractZip, signal });
      return { version: checked.version, dir: targetDir, sha256, bytes };
    } finally { await rm(zipPath, { force: true }).catch(() => {}); }
  }
  async function uninstall({ targetPath = targetDir } = {}) {
    assertSafeManagedTarget(targetPath);
    await rm(targetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return { removed: true, dir: targetDir };
  }
  return Object.freeze({ targetDir, install, uninstall });
}
