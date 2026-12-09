import { isOfficeFormat } from '../../lib/contracts/materials/document-file.js';
import { formatTransportFailure } from '../transport-error.js';

const MISSING_BYTES_ERROR = '原文件暂时加载失败，可能是网络不稳定或连接中断。请重试。';
const NO_ORIGINAL_ERROR = '这份资料没有原文件。';

/**
 * What to do with a retained original: show a PDF, read text formats as text,
 * offer Word / PowerPoint files as a download (they are zip files, never text),
 * or nothing when only extracted text was kept.
 */
export function originalHandling(value) {
  if (!value?.originalAvailable) return 'none';
  if (value.format === 'pdf') return 'pdf';
  return isOfficeFormat(value.format) || value.format === 'tex' ? 'download' : 'text';
}

/** Pick the best stored text for `source` from the loaded document descriptor. */
export function storedSourceText(value, source) {
  return value?.sources?.find(item => item.id === source?.id)?.text
    || value?.sources?.[0]?.text
    || source?.text
    || '';
}

/** Decode standard base64 into bytes using `atob` and an indexed loop (no per-byte callback). */
export function decodeBase64ViaAtob(base64) {
  if (typeof base64 !== 'string') throw new TypeError('Expected base64 string');
  const bin = atob(base64);
  const len = bin.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** Decode standard base64 into bytes, preferring native `Uint8Array.fromBase64` when available. */
export function decodeBase64Bytes(base64) {
  if (typeof base64 !== 'string') throw new TypeError('Expected base64 string');
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(base64);
  return decodeBase64ViaAtob(base64);
}

function missingOriginalDocument(value, bytes) {
  const reason = bytes?.reason;
  const tooLarge = reason === 'too-large';
  const status = tooLarge ? 'ok'
    : reason === 'none' ? 'none'
      : reason === 'missing' || reason === 'unreadable' ? reason
        : 'changed';
  return {
    ...value,
    originalAvailable: false,
    original: {
      ...value.original,
      status,
      reason,
      ...(tooLarge ? { tooLargeForReader: true } : {}),
      ...(bytes?.path ? { path: bytes.path } : {}),
    },
  };
}

const cancelledResult = () => ({ cancelled: true, document: null, content: '', fileUrl: '', links: [], error: '', retryable: false });

function fetchBacklinks(call, documentId) {
  try {
    return Promise.resolve(call('materials.links.list', { documentId }))
      .then(backlink => (Array.isArray(backlink?.links) ? backlink.links : []), () => []);
  } catch {
    return Promise.resolve([]);
  }
}

/**
 * Load a material for DocumentViewer with weak-network isolation:
 * - non-critical `materials.links.list` failure never rejects unhandled or clobbers body state;
 * - body readiness (`onBody`) fires as soon as document + bytes settle, without waiting on slow backlinks;
 * - `materials.document.bytes` failure degrades gracefully to `value.sources` stored text;
 * - cancellation guards ObjectURL creation with single-owner cleanup when `onObjectUrl` is provided.
 */
export async function loadReaderDocument({
  call, source, syncedTarget = null, isCancelled = () => false, formatError = formatTransportFailure,
  createPagedUrl = null, createObjectUrl = blob => URL.createObjectURL(blob),
  revokeObjectUrl = url => URL.revokeObjectURL(url), decodeText = data => new TextDecoder().decode(data),
  onDocument = null, onObjectUrl = null, onBody = null, onLinks = null,
}) {
  const getArgs = syncedTarget
    ? { documentId: syncedTarget.documentId, revision: syncedTarget.revision }
    : { sourceId: source.id, ...(source.selection?.revision ? { revision: source.selection.revision } : {}) };

  let value;
  try {
    value = await call('materials.document.get', getArgs);
  } catch (err) {
    if (isCancelled()) return cancelledResult();
    const body = { document: null, content: source?.text || '', fileUrl: '', error: formatError(err) || MISSING_BYTES_ERROR, retryable: true };
    onBody?.(body);
    return { cancelled: false, ...body, links: [] };
  }
  if (isCancelled()) return cancelledResult();
  onDocument?.(value);

  // Attach rejection handler synchronously and forward non-cancelled backlinks independently of body readiness.
  const linksPromise = fetchBacklinks(call, value.documentId || value.id)
    .then(links => { if (!isCancelled()) onLinks?.(links); return links; });

  const fallbackText = storedSourceText(value, source);
  const original = originalHandling(value);
  if (original === 'download' || original === 'none') {
    const body = { document: value, content: fallbackText, fileUrl: '', error: '', retryable: false };
    onBody?.(body);
    const links = await linksPromise;
    if (isCancelled()) return cancelledResult();
    return { cancelled: false, ...body, links };
  }

  let document = value, content = '', fileUrl = '', createdObjectUrl = '', ownershipTransferred = false, error = '', retryable = false;
  try {
    const bytes = await call('materials.document.bytes', { documentId: value.documentId || value.id, revision: value.revision });
    if (isCancelled()) { await linksPromise; return cancelledResult(); }
    if (bytes?.status === 'paged') {
      fileUrl = createPagedUrl ? createPagedUrl(bytes.paged) : '';
    } else if (!bytes || typeof bytes.dataBase64 !== 'string' || !bytes.dataBase64) {
      content = fallbackText;
      if (bytes?.reason) {
        document = missingOriginalDocument(value, bytes);
        onDocument?.(document);
      } else {
        error = formatError(new Error(MISSING_BYTES_ERROR)) || MISSING_BYTES_ERROR;
        retryable = true;
      }
    } else {
      const data = decodeBase64Bytes(bytes.dataBase64);
      if (value.format === 'pdf') {
        if (isCancelled()) { await linksPromise; return cancelledResult(); }
        createdObjectUrl = createObjectUrl(new Blob([data], { type: bytes.mime }));
        if (isCancelled()) {
          if (createdObjectUrl) revokeObjectUrl(createdObjectUrl);
          await linksPromise;
          return cancelledResult();
        }
        if (onObjectUrl) { onObjectUrl(createdObjectUrl); ownershipTransferred = true; }
        fileUrl = createdObjectUrl;
      } else {
        content = decodeText(data);
      }
    }
  } catch (err) {
    if (isCancelled()) { await linksPromise; return cancelledResult(); }
    document = value;
    content = fallbackText;
    error = formatError(err) || MISSING_BYTES_ERROR;
    retryable = true;
  }

  if (isCancelled()) {
    if (!ownershipTransferred && createdObjectUrl) revokeObjectUrl(createdObjectUrl);
    await linksPromise;
    return cancelledResult();
  }
  const body = { document, content, fileUrl, error, retryable };
  onBody?.(body);

  const links = await linksPromise;
  if (isCancelled()) {
    if (!ownershipTransferred && createdObjectUrl) revokeObjectUrl(createdObjectUrl);
    return cancelledResult();
  }
  return { cancelled: false, ...body, links };
}

/** Fetch and decode original bytes for download, guarding missing `dataBase64` payloads. */
export async function downloadOriginalBytes({ call, document, formatError = formatTransportFailure }) {
  let bytes;
  try {
    bytes = await call('materials.document.bytes', { documentId: document.documentId || document.id, revision: document.revision });
  } catch (err) {
    throw Object.assign(new Error(formatError(err) || MISSING_BYTES_ERROR), { cause: err });
  }
  if (!bytes || typeof bytes.dataBase64 !== 'string' || !bytes.dataBase64) {
    const key = bytes?.reason === 'missing' || bytes?.reason === 'none' ? NO_ORIGINAL_ERROR : MISSING_BYTES_ERROR;
    const err = new Error(formatError(new Error(key)) || key);
    if (typeof bytes?.reason === 'string' && bytes.reason) err.reason = bytes.reason;
    throw err;
  }
  try {
    return { data: decodeBase64Bytes(bytes.dataBase64), mime: bytes.mime || 'application/octet-stream' };
  } catch (err) {
    throw Object.assign(new Error(formatError(err) || MISSING_BYTES_ERROR), { cause: err });
  }
}
