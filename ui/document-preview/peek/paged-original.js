/* The reader's seam for the bytes of an original. The reader holds a FILE URL for the original it shows: a blob of the whole file for a normal one, or (for a referenced
   original too big to send whole) a marker that stands for a PAGED original. Whatever draws a page (the 原始 PDF view, 看原页, the picture for 发给主会话) asks
   `originalBytes(fileUrl)`: the whole file's bytes, or a page source `{ kind: 'pages', total, bytes?, fetchRange?(begin, end), fetchPage(n) }` that createPeekRenderer
   streams via pdf.js PDFDataRangeTransport (`materials.document.range`, 64 KB chunks + 32-chunk LRU) with backward-compatible fallback to `materials.document.pages`.
   Nothing of the file beyond the requested chunks/pages ever reaches the browser. */

import { ui } from '../../i18n.js';

const PREFIX = 'studyhub-pages:';
const KEPT = 6;
export const DEFAULT_RANGE_CHUNK_BYTES = 65536;
export const DEFAULT_ORIGINAL_FETCH_TIMEOUT_MS = 30_000;
const PERMANENT_REASONS = new Set(['encrypted', 'page-too-big', 'file-too-large']);
const sources = new Map(), failures = new Map();

/** Why a page or byte range could not be had, in the learner's words (the host's reason: lib/contexts/materials/original-pages.js, or a file that went away). */
const WHY = {
  encrypted: () => ui('这份原文件设了加密保护，这里没法单独取出它的页面。'),
  'page-too-big': () => ui('这一页太大，没法在这里显示。'),
  'file-too-large': () => ui('这份原文件超过 2 GB，没法在这里打开它的页面。'),
};
const whyNot = reason => (WHY[reason] || (() => ui('这份原文件现在打不开：它可能被移走或改动了。')))();

const bytesOf = base64 => Uint8Array.from(atob(base64), char => char.charCodeAt(0));

/** The file URL of a paged original (`paged` is what materials.document.bytes said: { documentId, revision, totalPages, bytes?, rangeSupported?, rangeChunkSize? }); `call` is the reader's host call. */
export function pagedFileUrl(call, paged) {
  const url = `${PREFIX}${paged.documentId}:${paged.revision}`;
  sources.delete(url); failures.delete(url);
  const canRange = paged.rangeSupported !== false && Number.isSafeInteger(paged.bytes) && paged.bytes > 0;
  const rangeChunkSize = Number.isSafeInteger(paged.rangeChunkSize) && paged.rangeChunkSize > 0 ? paged.rangeChunkSize : DEFAULT_RANGE_CHUNK_BYTES;
  const recordFailure = reason => {
    const normalized = typeof reason === 'string' && reason ? reason : 'unavailable';
    const message = whyNot(normalized);
    failures.set(url, { reason: normalized, permanent: PERMANENT_REASONS.has(normalized) });
    return message;
  };
  const entry = {
    kind: 'pages',
    total: paged.totalPages || 0,
    numPages: 0,
    recordFailure,
    ...(canRange ? {
      bytes: paged.bytes,
      rangeChunkSize,
      async fetchRange(begin, end) {
        const answer = await call('materials.document.range', {
          documentId: paged.documentId,
          revision: paged.revision,
          begin,
          end,
          expectedBytes: paged.bytes,
        });
        if (answer?.status !== 'ok') {
          const message = recordFailure(answer?.reason);
          throw Object.assign(new Error(message), { reason: answer?.reason });
        }
        failures.delete(url);
        return bytesOf(answer.dataBase64);
      },
    } : {}),
    async fetchPage(number) {
      const answer = await call('materials.document.pages', { documentId: paged.documentId, revision: paged.revision, from: number, to: number });
      if (answer?.status !== 'ok') { const message = recordFailure(answer?.reason); throw Object.assign(new Error(message), { reason: answer?.reason }); }
      failures.delete(url);
      // The file's own page count (the text may be from another edition): the renderer reports it, so the reader checks it as it does for a whole file.
      if (Number.isInteger(answer.numPages)) entry.numPages = answer.numPages;
      return bytesOf(answer.dataBase64);
    },
  };
  sources.set(url, entry);
  while (sources.size > KEPT) {
    const oldest = sources.keys().next().value;
    sources.delete(oldest);
    failures.delete(oldest);
  }
  return url;
}

/** Structured host refusal for this paged original ({ reason, message, permanent }), or null when none was recorded. */
export function pagedFailureInfo(fileUrl) {
  const entry = failures.get(fileUrl);
  if (!entry) return null;
  return { reason: entry.reason, message: whyNot(entry.reason), permanent: entry.permanent };
}

/** What the last refused page of this paged original said (plain words), or '' when the last one was had. */
export const pagedFailure = fileUrl => pagedFailureInfo(fileUrl)?.message || '';

/** Clear any recorded host refusal for this paged original (e.g. before the learner explicitly retries). */
export const clearPagedFailure = fileUrl => { failures.delete(fileUrl); };

/** Whether this file URL stands for a paged original. */
export const isPagedUrl = url => typeof url === 'string' && url.startsWith(PREFIX);

const abortReasonOf = signal => signal?.reason ?? Object.assign(new Error('Aborted'), { name: 'AbortError' });
const createTimeoutError = timeoutMs => Object.assign(
  new Error(`Fetching original timed out after ${timeoutMs}ms`),
  { name: 'TimeoutError', code: 'io-timeout' },
);
const cancelBody = response => {
  try {
    const result = response?.body?.cancel?.();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch { /* body already locked or closed */ }
};

function raceWithSignal(promise, signal, { onAbort, onLateResolve } = {}) {
  const tracked = Promise.resolve(promise);
  if (signal.aborted) {
    tracked.then(value => onLateResolve?.(value), () => {});
    onAbort?.();
    return Promise.reject(abortReasonOf(signal));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onSignalAbort = () => {
      if (settled) return;
      settled = true;
      onAbort?.();
      reject(abortReasonOf(signal));
    };
    signal.addEventListener('abort', onSignalAbort, { once: true });
    tracked.then(
      value => {
        signal.removeEventListener('abort', onSignalAbort);
        if (settled) { onLateResolve?.(value); return; }
        settled = true;
        resolve(value);
      },
      error => {
        signal.removeEventListener('abort', onSignalAbort);
        if (settled) return;
        settled = true;
        reject(signal.aborted ? abortReasonOf(signal) : error);
      },
    );
  });
}

/** The original behind a file URL: its bytes (a Uint8Array), or the page source of a paged original; null when there is none. */
export async function originalBytes(fileUrl, { signal, timeoutMs = DEFAULT_ORIGINAL_FETCH_TIMEOUT_MS, fetch: fetchImpl } = {}) {
  if (isPagedUrl(fileUrl)) return sources.get(fileUrl) ?? null;
  if (!fileUrl) return null;
  if (signal?.aborted) throw abortReasonOf(signal);

  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(abortReasonOf(signal));
  if (signal) signal.addEventListener('abort', onCallerAbort, { once: true });

  let timer = null;
  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => controller.abort(createTimeoutError(timeoutMs)), timeoutMs);
  }

  try {
    const fetchPromise = fetchImpl
      ? fetchImpl(fileUrl, { signal: controller.signal })
      : globalThis.fetch(fileUrl, { signal: controller.signal });
    const response = await raceWithSignal(fetchPromise, controller.signal, { onLateResolve: cancelBody });
    if (!response || response.ok === false) {
      cancelBody(response);
      const status = typeof response?.status === 'number' ? response.status : 0;
      throw Object.assign(
        new Error(status ? `Failed to fetch original (HTTP ${status})` : 'Failed to fetch original'),
        { status },
      );
    }
    if (controller.signal.aborted) {
      cancelBody(response);
      throw abortReasonOf(controller.signal);
    }
    const buffer = await raceWithSignal(
      response.arrayBuffer(),
      controller.signal,
      { onAbort: () => cancelBody(response) },
    );
    return new Uint8Array(buffer);
  } finally {
    if (timer !== null) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onCallerAbort);
  }
}
