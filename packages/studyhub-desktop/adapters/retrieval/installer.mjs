import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { hostFetch } from '../../../../lib/http.js';
import { releaseDownloadPrefix } from '../../../../lib/update-check.js';
import { downloadReleaseBytes } from '../../../../lib/update-install.js';
import { formatRetrievalError, parseSha256SumsLine, retrievalReleaseUrls } from '../../domain/retrieval-policy.js';
import { resolveDesktopRetrievalDir, resolveDshHome, validateRetrievalDir } from './discovery.mjs';
import { extractZipArchive } from './zip-extract.mjs';

export const MAX_RETRIEVAL_ZIP_BYTES = 450 * 1024 * 1024;
const MAX_CHECKSUMS_BYTES = 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const DOWNLOAD_ATTEMPTS = 4;
const RETRY_DELAYS_MS = [200, 600, 1500];
const RETRYABLE_HTTP = new Set([408, 429, 500, 502, 503, 504]);
const SWAP_RETRIES = 6;
const defaultSleep = (ms) => new Promise((done) => setTimeout(done, ms));

const installerError = (code, detail = '') => Object.assign(new Error(formatRetrievalError(code, 'zh', detail)), { code });
const throwIfCancelled = (signal) => { if (signal?.aborted) throw installerError('extension-install-cancelled'); };
const attemptSignal = (timeoutMs, signal) => (signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs));
const exists = (targetPath) => access(targetPath).then(() => true, () => false);
const headerOf = (response, name) => (typeof response?.headers?.get === 'function' ? response.headers.get(name) : null);
const cancelBody = (response) => (typeof response?.body?.cancel === 'function' ? response.body.cancel().catch(() => {}) : Promise.resolve());

function sleepCancelable(pause, ms, signal) {
  if (!signal) return pause(ms);
  if (signal.aborted) return Promise.reject(installerError('extension-install-cancelled'));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(installerError('extension-install-cancelled'));
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(pause(ms)).then(
      () => { signal.removeEventListener('abort', onAbort); resolve(); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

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
      await defaultSleep(100 * (attempt + 1));
    }
  }
  throw lastError;
}

function downloadDetailOf(error) {
  if (error?.detail === 'http') return `HTTP ${error.status}`;
  if (error?.detail === 'timeout') return 'timeout';
  return error?.detail === 'too-large' ? 'file too large' : 'network';
}

function isTimeoutError(error) {
  if (!error) return false;
  if ([error.name, error.cause?.name].some((n) => n === 'TimeoutError' || n === 'AbortError')) return true;
  return /timeout|timed out|UND_ERR_CONNECT_TIMEOUT|ETIMEDOUT/i.test(`${error.message || ''} ${error.cause?.message || ''}`);
}

async function fetchLocalBytes(url, limit) {
  try {
    const bytes = await readFile(fileURLToPath(url));
    if (bytes.length > limit) throw installerError('extension-download', 'download exceeds limit');
    return bytes;
  } catch (error) {
    if (error?.code === 'extension-download') throw error;
    throw installerError('extension-download', error?.message || 'local asset read failed');
  }
}

async function fetchSmallBytes({ url, limit, httpFetch, attempts, sleep, timeoutMs, signal }) {
  throwIfCancelled(signal);
  if (url.startsWith('file://')) return fetchLocalBytes(url, limit);
  try {
    return await downloadReleaseBytes(httpFetch, url, limit, {
      userAgent: 'StudyHub-desktop-retrieval', timeoutMs,
      ...(attempts ? { attempts } : {}), ...(sleep ? { sleep } : {}), ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error?.detail === 'aborted' || signal?.aborted) throw installerError('extension-install-cancelled');
    throw installerError('extension-download', downloadDetailOf(error));
  }
}

async function hashFileSha256(filePath, signal) {
  throwIfCancelled(signal);
  const hash = createHash('sha256');
  try {
    await (signal ? pipeline(createReadStream(filePath), hash, { signal }) : pipeline(createReadStream(filePath), hash));
  } catch (error) {
    if (signal?.aborted) throw installerError('extension-install-cancelled');
    throw error;
  }
  return hash.digest('hex');
}

async function copyLocalZipToFile(url, destPath, limit, signal) {
  throwIfCancelled(signal);
  try {
    const srcPath = fileURLToPath(url);
    const info = await stat(srcPath);
    if (info.size > limit) throw installerError('extension-download', 'file too large');
    await (signal ? pipeline(createReadStream(srcPath), createWriteStream(destPath), { signal }) : pipeline(createReadStream(srcPath), createWriteStream(destPath)));
    return info.size;
  } catch (error) {
    if (signal?.aborted) throw installerError('extension-install-cancelled');
    if (error?.code === 'extension-download') throw error;
    throw installerError('extension-download', error?.message || 'local asset read failed');
  }
}

async function appendChunkChecked({ chunk, handle, state, limit, response }) {
  if (state.size + chunk.length > limit) {
    await cancelBody(response);
    throw installerError('extension-download', 'file too large');
  }
  await handle.write(chunk, 0, chunk.length, state.size);
  state.size += chunk.length;
}

async function writeStreamToHandle({ response, handle, state, limit, signal }) {
  throwIfCancelled(signal);
  const bodyStream = response.body?.[Symbol.asyncIterator] ? response.body : null;
  if (!bodyStream) {
    if (typeof response.arrayBuffer !== 'function') throw installerError('extension-download', 'network');
    const chunk = Buffer.from(await response.arrayBuffer());
    throwIfCancelled(signal);
    await appendChunkChecked({ chunk, handle, state, limit, response });
    return;
  }
  for await (const part of bodyStream) {
    if (signal?.aborted) { await cancelBody(response); throw installerError('extension-install-cancelled'); }
    const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
    await appendChunkChecked({ chunk, handle, state, limit, response });
  }
}

function strongEtagOf(response) {
  const tag = headerOf(response, 'etag');
  return tag && !tag.startsWith('W/') ? tag : null;
}

async function prepareResponseStream(response, state, limit) {
  const resumed = response.status === 206 && state.size > 0;
  if (resumed) {
    const range = headerOf(response, 'content-range');
    if (range && !range.startsWith(`bytes ${state.size}-`)) {
      state.size = 0; state.etag = null; await cancelBody(response);
      return { retry: true, resumed: false };
    }
  } else {
    state.size = 0; state.etag = strongEtagOf(response);
  }
  if (state.size + (Number(headerOf(response, 'content-length')) || 0) > limit) {
    await cancelBody(response);
    throw installerError('extension-download', 'file too large');
  }
  return { retry: false, resumed };
}

async function streamAttemptToFile({ url, destPath, limit, httpFetch, timeoutMs, state, signal }) {
  throwIfCancelled(signal);
  const headers = { 'User-Agent': 'StudyHub-desktop-retrieval' };
  if (state.size > 0) {
    headers.Range = `bytes=${state.size}-`;
    if (state.etag) headers['If-Range'] = state.etag;
  }
  const response = await httpFetch(url, { signal: attemptSignal(timeoutMs, signal), headers });
  if (response.status === 416 && state.size > 0) return { done: true };
  if (!response.ok) return { done: false, retryable: RETRYABLE_HTTP.has(response.status), detail: `HTTP ${response.status}` };
  const prep = await prepareResponseStream(response, state, limit);
  if (prep.retry) return { done: false, retryable: true, detail: 'network' };

  const handle = await open(destPath, prep.resumed ? 'r+' : 'w');
  try { await writeStreamToHandle({ response, handle, state, limit, signal }); }
  finally { await handle.close().catch(() => {}); }
  return { done: true };
}

async function runSingleDownloadAttempt(ctx) {
  try {
    const outcome = await streamAttemptToFile(ctx);
    if (outcome.done || outcome.retryable) return outcome;
    throw installerError('extension-download', outcome.detail);
  } catch (error) {
    if (error?.code === 'extension-install-cancelled' || ctx.signal?.aborted) throw installerError('extension-install-cancelled');
    if (error?.code === 'extension-download') throw error;
    return { done: false, retryable: true, detail: isTimeoutError(error) ? 'timeout' : 'network' };
  }
}

async function downloadAssetToFile({ url, destPath, limit, httpFetch, attempts, sleep, timeoutMs, signal }) {
  throwIfCancelled(signal);
  if (url.startsWith('file://')) return copyLocalZipToFile(url, destPath, limit, signal);
  const totalAttempts = Math.max(1, attempts || DOWNLOAD_ATTEMPTS);
  const pause = sleep || defaultSleep;
  const state = { size: 0, etag: null };
  let lastDetail = 'network';
  for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
    throwIfCancelled(signal);
    if (attempt > 0) await sleepCancelable(pause, RETRY_DELAYS_MS[attempt - 1] ?? RETRY_DELAYS_MS.at(-1), signal);
    const outcome = await runSingleDownloadAttempt({ url, destPath, limit, httpFetch, timeoutMs, state, signal });
    if (outcome.done) return state.size;
    lastDetail = outcome.detail;
  }
  throw installerError('extension-download', lastDetail);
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
    if (signal?.aborted) throw installerError('extension-install-cancelled');
    throw error;
  } finally {
    await rm(stageDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
  }
}

const INSTALLER_DEFAULTS = Object.freeze({
  httpFetch: hostFetch, downloadPrefix: '', timeoutMs: DOWNLOAD_TIMEOUT_MS,
  maxZipBytes: MAX_RETRIEVAL_ZIP_BYTES, tempDir: tmpdir(), validateDir: validateRetrievalDir, extractZip: extractZipArchive,
});

function normalizeInstallerOptions(raw = {}) {
  const defined = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined));
  const merged = { ...INSTALLER_DEFAULTS, env: process.env, platform: process.platform, ...defined };
  const { env, platform, home } = merged;
  return {
    ...merged,
    targetDir: resolve(merged.desktopDir || resolveDesktopRetrievalDir({ env, platform, home })),
    dshProfilesDir: resolve(merged.dshHome || resolveDshHome({ env, home }), 'profiles'),
  };
}

/** Create the standalone Desktop Retrieval (B) installer & uninstaller. */
export function createRetrievalInstaller(rawOptions = {}) {
  const { env, platform, targetDir, dshProfilesDir, httpFetch, downloadPrefix, attempts, sleep, timeoutMs, maxZipBytes, tempDir, validateDir, extractZip } = normalizeInstallerOptions(rawOptions);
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
      release, netOptions: { httpFetch, attempts, sleep, timeoutMs }, maxZipBytes, tempDir, signal,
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
