// @ts-check
/* Pure JS bounded jump-scan binary image header parser (Phase 0.5).
   Zero native deps, zero full-frame decode, zero Node built-ins.
   Supports PNG (IHDR), GIF (LSD), WebP (VP8 / VP8L / VP8X), and JPEG strict segment stepper
   handling 0xFF fill bytes, zero-length markers (SOI/RSTn/TEM), and APP1/EXIF/APP2/ICC jumps
   up to MAX_HEADER_SCAN_BYTES (64 KiB). Always fails open with width: null, height: null. */

import { detectRasterImageMime } from '../study-image-policy.js';
import { TUNED_VISION_DEFAULTS } from './tuned-defaults.js';

export const MAX_HEADER_SCAN_BYTES = TUNED_VISION_DEFAULTS.maxHeaderScanBytes;
export const INITIAL_HEADER_SLICE_BYTES = 4096;

/**
 * @typedef {{
 *   width: number | null,
 *   height: number | null,
 *   mimeType: string | null,
 *   scanLimitExceeded: boolean,
 *   corrupted: boolean,
 * }} HeaderScanResult
 */

/**
 * Normalize an ArrayBuffer or ArrayBufferView into a Uint8Array without copying.
 * @param {unknown} input
 * @returns {Uint8Array | null}
 */
function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return null;
}

/**
 * Compare ASCII text starting at `offset` in `bytes`.
 * @param {Uint8Array} bytes
 * @param {number} offset
 * @param {string} text
 * @returns {boolean}
 */
function matchAscii(bytes, offset, text) {
  if (offset + text.length > bytes.byteLength) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Build a fail-open header scan result.
 * @param {string | null} mimeType
 * @param {boolean} scanLimitExceeded
 * @param {boolean} corrupted
 * @returns {HeaderScanResult}
 */
function failOpen(mimeType, scanLimitExceeded, corrupted) {
  return { width: null, height: null, mimeType, scanLimitExceeded, corrupted };
}

/**
 * Parse PNG IHDR width/height at fixed offset 16..23.
 * @param {Uint8Array} bytes
 * @param {DataView} view
 * @returns {HeaderScanResult}
 */
function parsePngHeader(bytes, view) {
  if (bytes.byteLength < 24 || !matchAscii(bytes, 12, 'IHDR')) {
    return failOpen('image/png', false, true);
  }
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  if (width === 0 || height === 0) {
    return failOpen('image/png', false, true);
  }
  return { width, height, mimeType: 'image/png', scanLimitExceeded: false, corrupted: false };
}

/**
 * Parse GIF Logical Screen Descriptor (LSD) width/height at fixed offset 6..9.
 * @param {Uint8Array} bytes
 * @param {DataView} view
 * @returns {HeaderScanResult}
 */
function parseGifHeader(bytes, view) {
  if (bytes.byteLength < 10) {
    return failOpen('image/gif', false, true);
  }
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  if (width === 0 || height === 0) {
    return failOpen('image/gif', false, true);
  }
  return { width, height, mimeType: 'image/gif', scanLimitExceeded: false, corrupted: false };
}

/**
 * Parse WebP RIFF/WEBP chunk headers: VP8 (lossy), VP8L (lossless), VP8X (extended).
 * @param {Uint8Array} bytes
 * @param {DataView} view
 * @returns {HeaderScanResult}
 */
function parseWebpHeader(bytes, view) {
  if (bytes.byteLength < 16) {
    return failOpen('image/webp', false, true);
  }
  if (matchAscii(bytes, 12, 'VP8 ')) {
    if (bytes.byteLength < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return failOpen('image/webp', false, true);
    }
    const width = view.getUint16(26, true) & 0x3fff;
    const height = view.getUint16(28, true) & 0x3fff;
    if (width === 0 || height === 0) return failOpen('image/webp', false, true);
    return { width, height, mimeType: 'image/webp', scanLimitExceeded: false, corrupted: false };
  }
  if (matchAscii(bytes, 12, 'VP8L')) {
    if (bytes.byteLength < 25 || bytes[20] !== 0x2f) {
      return failOpen('image/webp', false, true);
    }
    const bits = view.getUint32(21, true);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    return { width, height, mimeType: 'image/webp', scanLimitExceeded: false, corrupted: false };
  }
  if (matchAscii(bytes, 12, 'VP8X')) {
    if (bytes.byteLength < 30) {
      return failOpen('image/webp', false, true);
    }
    const width = (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)) + 1;
    const height = (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)) + 1;
    return { width, height, mimeType: 'image/webp', scanLimitExceeded: false, corrupted: false };
  }
  return failOpen('image/webp', false, true);
}

/**
 * Check whether a JPEG marker byte represents a zero-length standalone marker (no 2-byte segLen).
 * Covers SOI (0xD8), RST0-RST7 (0xD0..0xD7), and TEM (0x01).
 * @param {number} marker
 * @returns {boolean}
 */
function isJpegZeroLengthMarker(marker) {
  return marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7);
}

/**
 * Strict JPEG segment stepper (02-algo-eval-tuning.md §1.2):
 * - Verifies SOI (0xFFD8) at pos=0 and starts at pos=2.
 * - Skips consecutive 0xFF fill bytes.
 * - Zero-length markers (0xFFD8, 0xFFD0..0xFFD7, 0xFF01) advance pos += 2 without reading segLen.
 * - Stops immediately on SOS (0xFFDA), EOI (0xFFD9), stuffed 0x00, or segLen < 2.
 * - Reads height/width on SOF0/SOF1/SOF2 (0xFFC0/0xFFC1/0xFFC2).
 * - Jumps APP1/EXIF, APP2/ICC, APP13, and other segments via `pos += 2 + segLen` up to `maxScanBytes`.
 * @param {Uint8Array} bytes
 * @param {DataView} view
 * @param {number} maxScanBytes
 * @returns {HeaderScanResult}
 */
function parseJpegHeader(bytes, view, maxScanBytes) {
  if (bytes.byteLength < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return failOpen('image/jpeg', false, true);
  }
  const limit = Math.min(bytes.byteLength, maxScanBytes);
  const hitCap = bytes.byteLength >= maxScanBytes;
  let pos = 2;

  while (pos < limit) {
    if (bytes[pos] !== 0xff) {
      return failOpen('image/jpeg', false, true);
    }
    // Skip consecutive 0xFF fill bytes before the marker byte.
    while (pos + 1 < limit && bytes[pos + 1] === 0xff) {
      pos += 1;
    }
    if (pos + 1 >= limit) {
      return failOpen('image/jpeg', hitCap, !hitCap);
    }
    const marker = bytes[pos + 1];
    if (marker === 0x00) {
      return failOpen('image/jpeg', false, true);
    }
    if (isJpegZeroLengthMarker(marker)) {
      pos += 2;
      continue;
    }
    // Stop on SOS (0xFFDA) or EOI (0xFFD9) before SOF was encountered.
    if (marker === 0xda || marker === 0xd9) {
      return failOpen('image/jpeg', false, true);
    }
    if (pos + 4 > limit) {
      return failOpen('image/jpeg', hitCap, !hitCap);
    }
    const segLen = view.getUint16(pos + 2, false);
    if (segLen < 2) {
      return failOpen('image/jpeg', false, true);
    }

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) {
        return failOpen('image/jpeg', false, true);
      }
      if (pos + 9 > limit) {
        return failOpen('image/jpeg', hitCap, !hitCap);
      }
      const height = view.getUint16(pos + 5, false);
      const width = view.getUint16(pos + 7, false);
      if (width === 0 || height === 0) {
        return failOpen('image/jpeg', false, true);
      }
      return { width, height, mimeType: 'image/jpeg', scanLimitExceeded: false, corrupted: false };
    }

    const nextPos = pos + 2 + segLen;
    if (nextPos > maxScanBytes) {
      return failOpen('image/jpeg', true, false);
    }
    if (nextPos > bytes.byteLength) {
      return failOpen('image/jpeg', false, true);
    }
    pos = nextPos;
  }

  return failOpen('image/jpeg', hitCap || pos >= maxScanBytes, !(hitCap || pos >= maxScanBytes));
}

/**
 * Parse binary image dimensions using bounded jump-scan (<= `maxScanBytes`, default 64 KiB).
 * Fail-open invariant: corrupted, truncated, unknown, or >64 KiB headers return `width: null, height: null`.
 * @param {Uint8Array | ArrayBuffer | ArrayBufferView} input
 * @param {{ maxScanBytes?: number }} [options]
 * @returns {HeaderScanResult}
 */
export function scanImageHeader(input, { maxScanBytes = MAX_HEADER_SCAN_BYTES } = {}) {
  const bytes = toUint8Array(input);
  if (!bytes || bytes.byteLength < 2) {
    return failOpen(null, false, true);
  }
  const bound = Number.isFinite(maxScanBytes) && maxScanBytes > 0
    ? Math.trunc(maxScanBytes)
    : MAX_HEADER_SCAN_BYTES;

  const mimeType = detectRasterImageMime(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (mimeType === 'image/png') return parsePngHeader(bytes, view);
  if (mimeType === 'image/gif') return parseGifHeader(bytes, view);
  if (mimeType === 'image/webp') return parseWebpHeader(bytes, view);
  if (mimeType === 'image/jpeg' || (bytes[0] === 0xff && bytes[1] === 0xd8)) {
    return parseJpegHeader(bytes, view, bound);
  }
  return failOpen(mimeType, false, true);
}

/**
 * Incremental bounded header scan for streaming sources (reads initial 4 KiB, then grows up to 64 KiB
 * only when a JPEG segment extends past the initial slice).
 * @param {(length: number) => Promise<Uint8Array | ArrayBuffer | ArrayBufferView>} readPrefix
 * @param {{ initialBytes?: number, maxScanBytes?: number }} [options]
 * @returns {Promise<HeaderScanResult>}
 */
export async function scanImageHeaderIncremental(readPrefix, {
  initialBytes = INITIAL_HEADER_SLICE_BYTES,
  maxScanBytes = MAX_HEADER_SCAN_BYTES,
} = {}) {
  if (typeof readPrefix !== 'function') {
    throw new TypeError('readPrefix must be a function');
  }
  const bound = Number.isFinite(maxScanBytes) && maxScanBytes > 0
    ? Math.trunc(maxScanBytes)
    : MAX_HEADER_SCAN_BYTES;
  const firstSize = Math.min(bound, Math.max(64, Math.trunc(initialBytes)));

  const firstRaw = await readPrefix(firstSize);
  const firstBytes = toUint8Array(firstRaw);
  if (!firstBytes || firstBytes.byteLength < 2) {
    return failOpen(null, false, true);
  }
  const firstResult = scanImageHeader(firstBytes, { maxScanBytes: firstSize });
  if (firstResult.width !== null && firstResult.height !== null) {
    return firstResult;
  }
  // Only re-read up to maxScanBytes when a JPEG was truncated at the initial slice boundary.
  if (firstResult.mimeType === 'image/jpeg' && firstBytes.byteLength >= firstSize && firstSize < bound) {
    const fullRaw = await readPrefix(bound);
    const fullBytes = toUint8Array(fullRaw);
    if (!fullBytes || fullBytes.byteLength < 2) {
      return failOpen('image/jpeg', false, true);
    }
    return scanImageHeader(fullBytes, { maxScanBytes: bound });
  }
  return firstResult;
}
