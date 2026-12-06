/* Handing a file to the backend: base64 of a piece, and the upload protocol every importer shares.
   `call` is the panel's host call. The backend keeps the file until the import starts or the upload is cancelled. */

import { classifyTransportFailure } from './transport-error.js';
import { isTransientStudyError } from './transport.js';

const MB = 1024 * 1024;
const DEFAULT_PIECE = 2 * MB;
const DEFAULT_RETRY_DELAYS_MS = Object.freeze([250, 750]);

const isAbortFailure = (error, signal) =>
  Boolean(signal?.aborted) || error?.name === 'AbortError' || error?.code === 'ABORT_ERR';

const isTransientUploadError = (error, signal) =>
  !isAbortFailure(error, signal) && Boolean(classifyTransportFailure(error) || isTransientStudyError(error));

function abortReasonOf(signal) {
  try {
    signal?.throwIfAborted();
  } catch (reason) {
    return reason;
  }
  return signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function sleepWithAbort(ms, signal) {
  if (signal?.aborted) return Promise.reject(abortReasonOf(signal));
  if (!(ms > 0)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(abortReasonOf(signal));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Base64 of a Blob or Blob slice, without FileReader (works in the browser and in Node tests). */
export async function toBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

/**
 * Upload `file` through `${namespace}.upload.start | chunk | finish`, retrying transient transport failures with
 * bounded abortable backoff and cancelling (`.cancel`) when anything fails permanently or the signal aborts. A piece
 * is at most `maxChunkBytes` (2 MB unless asked) and never more than the host's own `chunkBytes`.
 * `onStart(started)` fires once the host has an upload id (so a caller can cancel it later); `onProgress(fraction 0..1,
 * bytesSent)` after each piece. Resolves the upload id.
 */
export async function uploadInChunks(
  call,
  namespace,
  file,
  { onProgress, onStart, signal, maxChunkBytes = DEFAULT_PIECE, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS, sleep = sleepWithAbort } = {},
) {
  const delays = Array.isArray(retryDelaysMs) ? retryDelaysMs : DEFAULT_RETRY_DELAYS_MS;
  async function sendWithRetry(action, args) {
    for (let attempt = 0; ; attempt += 1) {
      signal?.throwIfAborted();
      try {
        return await call(action, args);
      } catch (error) {
        if (attempt >= delays.length || !isTransientUploadError(error, signal)) throw error;
        await sleep(delays[attempt], signal);
      }
    }
  }

  signal?.throwIfAborted();
  const started = await sendWithRetry(`${namespace}.upload.start`, { name: file.name, size: file.size });
  onStart?.(started);
  const piece = Math.max(1, Math.min(started.chunkBytes || maxChunkBytes, maxChunkBytes));
  try {
    for (let offset = 0; offset < file.size; offset += piece) {
      signal?.throwIfAborted();
      const data = await toBase64(file.slice(offset, offset + piece));
      await sendWithRetry(`${namespace}.upload.chunk`, { uploadId: started.uploadId, offset, data });
      const sent = Math.min(file.size, offset + piece);
      onProgress?.(sent / file.size, sent);
    }
    signal?.throwIfAborted();
    await sendWithRetry(`${namespace}.upload.finish`, { uploadId: started.uploadId });
  } catch (error) {
    await Promise.resolve(call(`${namespace}.upload.cancel`, { uploadId: started.uploadId })).catch(() => {});
    throw error;
  }
  return started.uploadId;
}
