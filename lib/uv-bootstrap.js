import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { hostFetch } from './http.js';
import { readZip } from './office/zip.js';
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
  parse206ContentRange,
  parseRetryAfterMs,
  raceChunkRead,
  readStreamChunks,
  readableBodyStream,
  resolveRetryDelayMs,
  sleepCancelable,
  strongEtagOf,
} from './shared/http-download.js';
import { InstallError } from './tool-install.js';

/* Getting `uv` without GitHub and without Python: PyPI publishes uv as a wheel per platform, and the wheel holds the uv binary itself
   (uv-<version>.data/scripts/uv[.exe]). The wheel comes from the chosen index's PEP 503 page (Tsinghua for the mainland, pypi.org overseas),
   is checked against the sha256 that page gives, and is unzipped with the repository's own reader. A download that was cut off continues
   with an HTTP Range request from what is already on disk. Every network call goes through `fetch` (a seam: tests use a local server). */

const MB = 1_048_576;
export const UV_ZIP_LIMITS = Object.freeze({ maxEntryBytes: 160 * MB, maxReadBytes: 160 * MB });

/** The wheel tag of this platform's uv build. */
export function wheelTagFor(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return arch === 'arm64' ? 'win_arm64' : arch === 'ia32' ? 'win32' : 'win_amd64';
  if (platform === 'darwin') return arch === 'arm64' ? 'macosx_11_0_arm64' : 'macosx_10_12_x86_64';
  return arch === 'arm64' ? 'manylinux_2_17_aarch64.manylinux2014_aarch64' : 'manylinux_2_17_x86_64.manylinux2014_x86_64';
}

const ANCHOR = /<a\s[^>]*href\s*=\s*"([^"]+)"[^>]*>([^<]+)<\/a>/gi;
const decode = text => text.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');
const callerAbortError = (signal, fallback) => signal?.reason ?? fallback ?? new DOMException('The operation was aborted', 'AbortError');
const timeoutError = message => Object.assign(new Error(message), { name: 'TimeoutError' });

function retryDelayForResponse(response, attempt, retryDelaysMs, now, maxRetryAfterMs) {
  const retryAfterMs = parseRetryAfterMs(headerOf(response, 'retry-after'), now(), maxRetryAfterMs);
  if (retryAfterMs === null) return null;
  const baseDelay = retryDelaysMs[attempt] ?? retryDelaysMs.at(-1) ?? 0;
  return resolveRetryDelayMs(baseDelay, retryAfterMs, maxRetryAfterMs);
}

async function waitBeforeRetry(attempt, nextRetryDelayMs, retryDelaysMs, sleep, signal) {
  const baseDelay = retryDelaysMs[attempt - 1] ?? retryDelaysMs.at(-1) ?? 0;
  const delay = nextRetryDelayMs == null ? baseDelay : nextRetryDelayMs;
  await sleepCancelable(sleep, delay, signal, () => callerAbortError(signal));
}

async function fetchWithHeaderTimeout(transport, url, init, timeoutMs, callerSignal) {
  const headerController = new AbortController();
  let timer = null;
  if (typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => headerController.abort(timeoutError('response headers timed out')), timeoutMs);
  }
  const fetchSignal = callerSignal ? AbortSignal.any([headerController.signal, callerSignal]) : headerController.signal;
  try {
    const response = await transport(url, { ...init, signal: fetchSignal });
    return { response, abortRequest: () => headerController.abort(timeoutError('download aborted')) };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function readIndexHtml(response, timeoutMs, reqSignal, callerSignal) {
  const stream = readableBodyStream(response);
  if (stream) {
    const chunks = [];
    await readStreamChunks(stream, {
      idleTimeoutMs: timeoutMs,
      signal: reqSignal,
      onChunk: chunk => { chunks.push(chunk); },
      makeAbortError: () => (callerSignal?.aborted ? callerAbortError(callerSignal) : timeoutError('index response timed out')),
    });
    return Buffer.concat(chunks).toString('utf8');
  }
  return raceChunkRead(response.text(), {
    idleTimeoutMs: timeoutMs,
    signal: reqSignal,
    makeAbortError: () => (callerSignal?.aborted ? callerAbortError(callerSignal) : timeoutError('index response timed out')),
  });
}
function selectWheelFromHtml(html, indexUrl, filename) {
  for (const match of html.matchAll(ANCHOR)) {
    if (match[2].trim() !== filename) continue;
    const href = decode(match[1]), url = new URL(href, indexUrl), sha256 = /(?:^|&)sha256=([0-9a-f]{64})/i.exec(url.hash.slice(1))?.[1]?.toLowerCase();
    if (!sha256) throw new InstallError('checksum', `the index gives no sha256 for ${filename}`);
    url.hash = '';
    return { url: url.href, sha256, filename };
  }
  throw new InstallError('network', `${filename} is not on ${indexUrl}`);
}

/** The wheel `uv-<version>-py3-none-<tag>.whl` on a PEP 503 page: resolves { url, sha256, filename }. A page without it, or without its sha256, is refused. */
export async function findWheel(indexUrl, version, tag, {
  httpFetch,
  fetch: rawFetch,
  signal,
  attempts = DOWNLOAD_ATTEMPTS,
  timeoutMs = DOWNLOAD_IDLE_TIMEOUT_MS,
  retryDelaysMs = RETRY_DELAYS_MS,
  maxRetryAfterMs = MAX_RETRY_AFTER_MS,
  sleep = defaultDownloadSleep,
  now = Date.now,
} = {}) {
  const transport = httpFetch ?? rawFetch ?? hostFetch;
  const filename = `uv-${version}-py3-none-${tag}.whl`;
  const totalAttempts = Math.max(1, attempts);
  let nextRetryDelayMs = null;
  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    if (signal?.aborted) throw callerAbortError(signal);
    if (attempt > 0) {
      await waitBeforeRetry(attempt, nextRetryDelayMs, retryDelaysMs, sleep, signal);
      nextRetryDelayMs = null;
    }
    const reqSignal = attemptSignal(timeoutMs, signal);
    let response;
    try {
      response = await transport(indexUrl, { signal: reqSignal, headers: { accept: 'text/html' } });
    } catch (error) {
      if (signal?.aborted) throw callerAbortError(signal, error);
      if (attempt + 1 < totalAttempts) continue;
      throw new InstallError('network', `fetch failed: ${error?.message || error}`);
    }
    if (signal?.aborted) {
      await cancelResponseBody(response);
      throw callerAbortError(signal);
    }
    if (!response.ok) {
      const retryable = RETRYABLE_HTTP.has(response.status) && attempt + 1 < totalAttempts;
      nextRetryDelayMs = retryable ? retryDelayForResponse(response, attempt, retryDelaysMs, now, maxRetryAfterMs) : null;
      await cancelResponseBody(response);
      if (retryable) continue;
      throw new InstallError('network', `the index answered ${response.status}`);
    }
    let html;
    try {
      html = await readIndexHtml(response, timeoutMs, reqSignal, signal);
    } catch (error) {
      await cancelResponseBody(response);
      if (signal?.aborted) throw callerAbortError(signal, error);
      if (attempt + 1 < totalAttempts) continue;
      throw new InstallError('network', `fetch failed: ${error?.message || error}`);
    }
    return selectWheelFromHtml(html, indexUrl, filename);
  }
}

/** The digest of a file: sha256 in hex by default, or another algorithm and encoding (an npm integrity is sha512 in base64). */
export async function digestOf(file, algorithm = 'sha256', encoding = 'hex') {
  const hash = createHash(algorithm);
  for await (const part of createReadStream(file)) hash.update(part);
  return hash.digest(encoding);
}
const sha256Of = file => digestOf(file);
/** Does the file match an npm-style integrity ("sha512-<base64>")? Only sha512 is accepted: it is what the registry publishes. */
const matchesIntegrity = async (file, integrity) => {
  const match = /^sha512-([A-Za-z0-9+/]+={0,2})$/.exec(String(integrity).trim());
  return !!match && (await digestOf(file, 'sha512', 'base64')) === match[1];
};
const sizeOf = file => stat(file).then(info => info.size, () => 0);
/** The error codes of a full disk (or a full quota). */
const NO_SPACE = Object.freeze(['ENOSPC', 'EDQUOT']);
const OVER_LIMIT = Symbol('over-limit');

async function writePartToHandle(handle, part) {
  let offset = 0;
  while (offset < part.length) {
    const { bytesWritten } = await handle.write(part, offset, part.length - offset);
    if (!Number.isFinite(bytesWritten) || bytesWritten <= 0) throw new Error('short write: zero bytes written');
    offset += bytesWritten;
  }
}

async function consumeDownloadBody(response, file, { resumed, have, total, maxBytes, idleTimeoutMs, signal, onProgress, tooLarge, abortRequest }) {
  const stream = readableBodyStream(response);
  if (!stream && typeof response.arrayBuffer !== 'function') {
    await cancelResponseBody(response);
    throw new InstallError('network', 'the download had no readable body');
  }
  let handle;
  try {
    handle = await open(file, resumed ? 'a' : 'w');
  } catch (error) {
    await cancelResponseBody(response);
    if (NO_SPACE.includes(error?.code)) throw new InstallError('no-space', `the disk is full: ${error?.message || error}`);
    throw error;
  }
  let done = resumed ? have : 0, over = false, streamError = null;
  const onChunk = async (part) => {
    if (maxBytes && done + part.length > maxBytes) { over = true; throw Object.assign(new Error('too large'), { [OVER_LIMIT]: true }); }
    await writePartToHandle(handle, part);
    done += part.length;
    onProgress?.({ done, total });
  };
  try {
    if (stream) {
      await readStreamChunks(stream, { idleTimeoutMs, signal, onChunk, makeAbortError: () => callerAbortError(signal) });
    } else {
      try {
        const chunk = Buffer.from(await raceChunkRead(response.arrayBuffer(), { idleTimeoutMs, signal, makeAbortError: () => callerAbortError(signal) }));
        if (signal?.aborted) throw callerAbortError(signal);
        await onChunk(chunk);
      } catch (error) {
        abortRequest?.();
        await cancelResponseBody(response);
        throw error;
      }
    }
  } catch (error) {
    if (error?.[OVER_LIMIT]) over = true;
    else if (signal?.aborted) streamError = callerAbortError(signal, error);
    else if (NO_SPACE.includes(error?.code)) streamError = new InstallError('no-space', `the disk is full: ${error?.message || error}`);
    else streamError = new InstallError('network', `the download was cut off: ${error?.message || error}`);
  } finally {
    await handle.close().catch(() => {});
  }
  if (over) throw await tooLarge();
  if (streamError) throw streamError;
}

/**
 * Download `url` into `file`, continuing a partial file with a Range request when the server allows it, then check its sha256 or its npm
 * `integrity` (sha512) (a mismatch deletes the file and throws InstallError 'checksum'). `maxBytes` (a pinned size) caps the file: more is
 * stopped, deleted and is 'checksum' too. A full disk while writing is 'no-space', not a network failure. `onProgress({ done, total })` while it
 * comes. Resolves { bytes, resumedFrom }.
 */
export async function downloadResumable(url, file, {
  sha256,
  integrity,
  maxBytes,
  signal,
  onProgress,
  httpFetch,
  fetch: rawFetch,
  attempts = 1,
  timeoutMs = DOWNLOAD_IDLE_TIMEOUT_MS,
  idleTimeoutMs = DOWNLOAD_IDLE_TIMEOUT_MS,
  retryDelaysMs = RETRY_DELAYS_MS,
  maxRetryAfterMs = MAX_RETRY_AFTER_MS,
  sleep = defaultDownloadSleep,
  now = Date.now,
} = {}) {
  if (signal?.aborted) throw callerAbortError(signal);
  const transport = httpFetch ?? rawFetch ?? hostFetch;
  await mkdir(path.dirname(file), { recursive: true });
  const totalAttempts = Math.max(1, attempts);
  const tooLarge = async () => { await rm(file, { force: true }).catch(() => {}); return new InstallError('checksum', 'the download is larger than its pinned size'); };
  let etag = null, nextRetryDelayMs = null, recoveredStale416 = false, resumedFrom = 0;

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    if (signal?.aborted) throw callerAbortError(signal);
    if (attempt > 0 && nextRetryDelayMs !== 'immediate') {
      await waitBeforeRetry(attempt, nextRetryDelayMs, retryDelaysMs, sleep, signal);
    }
    nextRetryDelayMs = null;
    const have = await sizeOf(file);
    const headers = have > 0 ? { range: `bytes=${have}-`, ...(etag ? { 'if-range': etag } : {}) } : {};
    let response, abortRequest;
    try {
      ({ response, abortRequest } = await fetchWithHeaderTimeout(transport, url, { headers }, timeoutMs, signal));
    } catch (error) {
      if (signal?.aborted) throw callerAbortError(signal, error);
      if (attempt + 1 < totalAttempts) continue;
      throw new InstallError('network', `fetch failed: ${error?.message || error}`);
    }
    if (signal?.aborted) {
      await cancelResponseBody(response);
      throw callerAbortError(signal);
    }
    if (response.status === 416 && have > 0) {
      const complete = isComplete416Range(headerOf(response, 'content-range'), have, { allowMissing: Boolean(sha256 || integrity) });
      await cancelResponseBody(response);
      if (complete) {
        if (maxBytes && have > maxBytes) throw await tooLarge();
        resumedFrom = 0;
        break;
      }
      etag = null;
      await rm(file, { force: true }).catch(() => {});
      if (!recoveredStale416) {
        recoveredStale416 = true;
        attempt -= 1;
        nextRetryDelayMs = 'immediate';
        continue;
      }
      if (attempt + 1 < totalAttempts) continue;
      throw new InstallError('network', 'the download answered 416');
    }
    if (!response.ok) {
      const retryable = RETRYABLE_HTTP.has(response.status) && attempt + 1 < totalAttempts;
      nextRetryDelayMs = retryable ? retryDelayForResponse(response, attempt, retryDelaysMs, now, maxRetryAfterMs) : null;
      await cancelResponseBody(response);
      if (retryable) continue;
      throw new InstallError('network', `the download answered ${response.status}`);
    }
    const resumed = response.status === 206 && have > 0;
    const contentRange = headerOf(response, 'content-range');
    let rangeTotal = null;
    if (response.status === 206 && contentRange !== null) {
      const rangeInfo = parse206ContentRange(contentRange, have);
      if (!rangeInfo) {
        await cancelResponseBody(response);
        etag = null;
        await rm(file, { force: true }).catch(() => {});
        if (attempt + 1 < totalAttempts) continue;
        throw new InstallError('network', 'unexpected Content-Range');
      }
      rangeTotal = rangeInfo.total;
    }
    const tag = strongEtagOf(response);
    if (tag) etag = tag;
    else if (response.status === 200) etag = null;
    const length = Number(headerOf(response, 'content-length')) || 0;
    const total = rangeTotal ?? (resumed ? (length > 0 ? have + length : 0) : length);
    if (maxBytes && (total > maxBytes || (resumed && (have > maxBytes || (length > 0 && have + length > maxBytes))))) {
      await cancelResponseBody(response);
      throw await tooLarge();
    }
    try {
      await consumeDownloadBody(response, file, { resumed, have, total, maxBytes, idleTimeoutMs, signal, onProgress, tooLarge, abortRequest });
      resumedFrom = resumed ? have : 0;
      break;
    } catch (error) {
      if (!signal?.aborted && error instanceof InstallError && error.code === 'network' && attempt + 1 < totalAttempts) continue;
      throw error;
    }
  }
  if ((sha256 && (await sha256Of(file)) !== sha256.toLowerCase()) || (integrity && !(await matchesIntegrity(file, integrity)))) {
    await rm(file, { force: true });
    throw new InstallError('checksum', `the downloaded file does not match its ${sha256 ? 'sha256' : 'sha512 integrity'}`);
  }
  return { bytes: await sizeOf(file), resumedFrom };
}

/** Take the uv program out of a wheel into `destDir` (uv.exe on Windows). Resolves the program's path. */
export async function extractUv(wheel, destDir, platform = process.platform) {
  const zip = readZip(await readFile(wheel), UV_ZIP_LIMITS);
  const name = platform === 'win32' ? 'uv.exe' : 'uv';
  const entry = zip.names().find(item => new RegExp(`^uv-[^/]+\\.data/scripts/${name.replace('.', '\\.')}$`).test(item));
  if (!entry) throw new InstallError('checksum', `the wheel has no ${name}`);
  await mkdir(destDir, { recursive: true });
  const target = path.join(destDir, name);
  await writeFile(target, zip.read(entry));
  if (platform !== 'win32') await chmod(target, 0o755);
  return target;
}
