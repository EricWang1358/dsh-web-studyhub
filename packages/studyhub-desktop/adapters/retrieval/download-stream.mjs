import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readFile, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { hostFetch } from '../../../../lib/http.js';
import {
  DOWNLOAD_ATTEMPTS,
  DOWNLOAD_IDLE_TIMEOUT_MS,
  MAX_RETRY_AFTER_MS,
  RETRYABLE_HTTP,
  RETRY_DELAYS_MS,
  attemptSignal,
  cancelResponseBody,
  defaultDownloadSleep,
  headerOf,
  isComplete416Range,
  isTimeoutError,
  parse206ContentRange,
  parseRetryAfterMs,
  raceChunkRead,
  readStreamChunks,
  readableBodyStream,
  resolveRetryDelayMs,
  sleepCancelable,
  strongEtagOf,
} from '../../../../lib/shared/http-download.js';
import { downloadReleaseBytes } from '../../../../lib/update-install.js';
import { formatRetrievalError } from '../../domain/retrieval-policy.js';

export const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const NET_DEFAULTS = Object.freeze({
  httpFetch: hostFetch,
  attempts: DOWNLOAD_ATTEMPTS,
  sleep: defaultDownloadSleep,
  timeoutMs: DOWNLOAD_TIMEOUT_MS,
  retryDelaysMs: RETRY_DELAYS_MS,
  maxRetryAfterMs: MAX_RETRY_AFTER_MS,
  now: Date.now,
});

function normalizeNetOptions(raw) {
  const defined = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined));
  const merged = { ...NET_DEFAULTS, ...defined };
  return { ...merged, idleTimeoutMs: merged.idleTimeoutMs ?? Math.min(merged.timeoutMs, DOWNLOAD_IDLE_TIMEOUT_MS) };
}

export const installerError = (code, detail = '') => Object.assign(new Error(formatRetrievalError(code, 'zh', detail)), { code });
export const cancelledError = () => installerError('extension-install-cancelled');
export const throwIfCancelled = (signal) => { if (signal?.aborted) throw cancelledError(); };

function downloadDetailOf(error) {
  if (error?.detail === 'http') return `HTTP ${error.status}`;
  if (error?.detail === 'timeout') return 'timeout';
  return error?.detail === 'too-large' ? 'file too large' : 'network';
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

export async function fetchSmallBytes(rawOptions) {
  const { url, limit, httpFetch, attempts, sleep, timeoutMs, idleTimeoutMs, retryDelaysMs, maxRetryAfterMs, now, signal } = normalizeNetOptions(rawOptions);
  throwIfCancelled(signal);
  if (url.startsWith('file://')) return fetchLocalBytes(url, limit);
  try {
    return await downloadReleaseBytes(httpFetch, url, limit, {
      userAgent: 'StudyHub-desktop-retrieval', timeoutMs, idleTimeoutMs, retryDelaysMs, maxRetryAfterMs, now, attempts, sleep,
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error?.detail === 'aborted' || signal?.aborted) throw cancelledError();
    throw installerError('extension-download', downloadDetailOf(error));
  }
}

export async function hashFileSha256(filePath, signal) {
  throwIfCancelled(signal);
  const hash = createHash('sha256');
  try {
    await (signal ? pipeline(createReadStream(filePath), hash, { signal }) : pipeline(createReadStream(filePath), hash));
  } catch (error) {
    if (signal?.aborted) throw cancelledError();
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
    const opts = signal ? { signal } : undefined;
    await (opts ? pipeline(createReadStream(srcPath), createWriteStream(destPath), opts) : pipeline(createReadStream(srcPath), createWriteStream(destPath)));
    return info.size;
  } catch (error) {
    if (signal?.aborted) throw cancelledError();
    if (error?.code === 'extension-download') throw error;
    throw installerError('extension-download', error?.message || 'local asset read failed');
  }
}

async function writeAllToHandle(handle, chunk, state) {
  let offset = 0;
  while (offset < chunk.length) {
    const { bytesWritten } = await handle.write(chunk, offset, chunk.length - offset, state.size);
    if (!Number.isFinite(bytesWritten) || bytesWritten <= 0) throw new Error('short write: zero bytes written');
    offset += bytesWritten;
    state.size += bytesWritten;
  }
}

async function writeStreamToHandle({ response, handle, state, limit, idleTimeoutMs, signal }) {
  if (signal?.aborted) {
    await cancelResponseBody(response);
    throw cancelledError();
  }
  const stream = readableBodyStream(response);
  const onChunk = async (chunk) => {
    if (state.size + chunk.length > limit) throw installerError('extension-download', 'file too large');
    await writeAllToHandle(handle, chunk, state);
  };
  if (stream) {
    await readStreamChunks(stream, { idleTimeoutMs, signal, onChunk, makeAbortError: cancelledError });
    return;
  }
  if (typeof response.arrayBuffer !== 'function') {
    await cancelResponseBody(response);
    throw installerError('extension-download', 'network');
  }
  try {
    const chunk = Buffer.from(await raceChunkRead(response.arrayBuffer(), { idleTimeoutMs, signal, makeAbortError: cancelledError }));
    throwIfCancelled(signal);
    await onChunk(chunk);
  } catch (error) {
    await cancelResponseBody(response);
    throw error;
  }
}

async function resetPartialDownload(state, destPath) {
  state.size = 0;
  state.etag = null;
  await rm(destPath, { force: true }).catch(() => {});
}

async function prepareResponseStream(response, state, limit, destPath) {
  const resumed = response.status === 206 && state.size > 0;
  let declaredRangeTotal = null;
  if (resumed) {
    const rangeInfo = parse206ContentRange(headerOf(response, 'content-range'), state.size);
    if (!rangeInfo) {
      await cancelResponseBody(response);
      await resetPartialDownload(state, destPath);
      return { retry: true, resumed: false };
    }
    declaredRangeTotal = rangeInfo.total;
  } else {
    state.size = 0;
    state.etag = strongEtagOf(response);
  }
  const declared = Number(headerOf(response, 'content-length')) || 0;
  if (state.size + declared > limit || (declaredRangeTotal !== null && declaredRangeTotal > limit)) {
    await cancelResponseBody(response);
    throw installerError('extension-download', 'file too large');
  }
  return { retry: false, resumed };
}

async function handleNonOkResponse(response, { state, destPath, now, maxRetryAfterMs }) {
  if (response.status === 416 && state.size > 0) {
    const complete = isComplete416Range(headerOf(response, 'content-range'), state.size);
    await cancelResponseBody(response);
    if (complete) return { done: true };
    await resetPartialDownload(state, destPath);
    return { done: false, retryable: true, detail: 'network' };
  }
  const retryAfterMs = (response.status === 429 || response.status === 503)
    ? parseRetryAfterMs(headerOf(response, 'retry-after'), now(), maxRetryAfterMs)
    : null;
  await cancelResponseBody(response);
  return { done: false, retryable: RETRYABLE_HTTP.has(response.status), detail: `HTTP ${response.status}`, retryAfterMs };
}

async function openTargetHandle(destPath, response, prep, state) {
  try {
    return await open(destPath, prep.resumed ? 'r+' : 'w');
  } catch (error) {
    await cancelResponseBody(response);
    if (prep.resumed && error?.code === 'ENOENT') await resetPartialDownload(state, destPath);
    throw error;
  }
}

async function streamAttemptToFile({
  url, destPath, limit, httpFetch, timeoutMs, idleTimeoutMs, maxRetryAfterMs, now, state, signal,
}) {
  throwIfCancelled(signal);
  const headers = { 'User-Agent': 'StudyHub-desktop-retrieval' };
  if (state.size > 0) {
    headers.Range = `bytes=${state.size}-`;
    if (state.etag) headers['If-Range'] = state.etag;
  }
  const response = await httpFetch(url, { signal: attemptSignal(timeoutMs, signal), headers });
  if (signal?.aborted) {
    await cancelResponseBody(response);
    throw cancelledError();
  }
  if (!response.ok) return handleNonOkResponse(response, { state, destPath, now, maxRetryAfterMs });
  const prep = await prepareResponseStream(response, state, limit, destPath);
  if (prep.retry) return { done: false, retryable: true, detail: 'network' };

  const handle = await openTargetHandle(destPath, response, prep, state);
  try { await writeStreamToHandle({ response, handle, state, limit, idleTimeoutMs, signal }); }
  finally { await handle.close().catch(() => {}); }
  return { done: true };
}

async function runSingleDownloadAttempt(ctx) {
  try {
    const outcome = await streamAttemptToFile(ctx);
    if (outcome.done || outcome.retryable) return outcome;
    throw installerError('extension-download', outcome.detail);
  } catch (error) {
    if (error?.code === 'extension-install-cancelled' || ctx.signal?.aborted) throw cancelledError();
    if (error?.code === 'extension-download') throw error;
    return { done: false, retryable: true, detail: isTimeoutError(error) ? 'timeout' : 'network' };
  }
}

function baseDelayAt(retryDelaysMs, index) {
  return retryDelaysMs[index] ?? retryDelaysMs.at(-1) ?? 0;
}

function computeNextDelay(retryDelaysMs, attempt, retryAfterMs, maxRetryAfterMs) {
  if (retryAfterMs === undefined || retryAfterMs === null) return null;
  return resolveRetryDelayMs(baseDelayAt(retryDelaysMs, attempt), retryAfterMs, maxRetryAfterMs);
}

export async function downloadAssetToFile(rawOptions) {
  const {
    url, destPath, limit, httpFetch, attempts, sleep, timeoutMs, idleTimeoutMs, retryDelaysMs, maxRetryAfterMs, now, signal,
  } = normalizeNetOptions(rawOptions);
  throwIfCancelled(signal);
  if (url.startsWith('file://')) return copyLocalZipToFile(url, destPath, limit, signal);
  const totalAttempts = Math.max(1, attempts || DOWNLOAD_ATTEMPTS);
  const state = { size: 0, etag: null };
  let lastDetail = 'network';
  let nextRetryDelayMs = null;
  for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
    throwIfCancelled(signal);
    if (attempt > 0) {
      const waitMs = nextRetryDelayMs === null ? baseDelayAt(retryDelaysMs, attempt - 1) : nextRetryDelayMs;
      await sleepCancelable(sleep, waitMs, signal, cancelledError);
    }
    const outcome = await runSingleDownloadAttempt({
      url, destPath, limit, httpFetch, timeoutMs, idleTimeoutMs, maxRetryAfterMs, now, state, signal,
    });
    if (outcome.done) return state.size;
    lastDetail = outcome.detail;
    nextRetryDelayMs = computeNextDelay(retryDelaysMs, attempt, outcome.retryAfterMs, maxRetryAfterMs);
  }
  throw installerError('extension-download', lastDetail);
}
