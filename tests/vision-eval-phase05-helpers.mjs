// @ts-check
/* Pure binary image header & pixel buffer synthesizers for Phase 0.5 tests. */

/**
 * Build a minimal PNG header (signature + IHDR chunk) with arbitrary `(width, height)`.
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function makePngHeader(width, height) {
  const buf = new Uint8Array(24);
  buf.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

/**
 * Build a minimal GIF89a header with Logical Screen Descriptor `(width, height)`.
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function makeGifHeader(width, height) {
  const buf = new Uint8Array(10);
  buf.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0);
  const view = new DataView(buf.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return buf;
}

/**
 * Build a minimal WebP VP8 (lossy) header.
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function makeWebpVp8(width, height) {
  const buf = new Uint8Array(30);
  buf.set([0x52, 0x49, 0x46, 0x46, 22, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20], 0);
  buf[23] = 0x9d;
  buf[24] = 0x01;
  buf[25] = 0x2a;
  const view = new DataView(buf.buffer);
  view.setUint16(26, width & 0x3fff, true);
  view.setUint16(28, height & 0x3fff, true);
  return buf;
}

/**
 * Build a minimal WebP VP8L (lossless) header.
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function makeWebpVp8l(width, height) {
  const buf = new Uint8Array(25);
  buf.set([0x52, 0x49, 0x46, 0x46, 17, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c], 0);
  buf[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  new DataView(buf.buffer).setUint32(21, bits >>> 0, true);
  return buf;
}

/**
 * Build a minimal WebP VP8X (extended) header.
 * @param {number} width
 * @param {number} height
 * @returns {Uint8Array}
 */
export function makeWebpVp8x(width, height) {
  const buf = new Uint8Array(30);
  buf.set([0x52, 0x49, 0x46, 0x46, 22, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x58], 0);
  const w = width - 1;
  const h = height - 1;
  buf[24] = w & 0xff;
  buf[25] = (w >> 8) & 0xff;
  buf[26] = (w >> 16) & 0xff;
  buf[27] = h & 0xff;
  buf[28] = (h >> 8) & 0xff;
  buf[29] = (h >> 16) & 0xff;
  return buf;
}

/**
 * Build a valid JPEG header containing an APP1/EXIF segment of `exifSegmentLength` bytes,
 * standalone zero-length markers (RST0 0xFFD0, TEM 0xFF01), `fillBytes` extra 0xFF fill bytes,
 * and a SOF0/1/2 frame header with `(width, height)`.
 * @param {{
 *   width: number,
 *   height: number,
 *   exifSegmentLength?: number,
 *   sofMarker?: 0xc0 | 0xc1 | 0xc2,
 *   fillBytes?: number,
 *   includeZeroLenMarkers?: boolean,
 * }} opts
 * @returns {Uint8Array}
 */
export function makeJpegWithExif({
  width,
  height,
  exifSegmentLength = 32768,
  sofMarker = 0xc2,
  fillBytes = 3,
  includeZeroLenMarkers = true,
}) {
  const zeroLenBytes = includeZeroLenMarkers ? 4 : 0; // 0xFFD0 (RST0) + 0xFF01 (TEM)
  const totalLen = 2 + (2 + exifSegmentLength) + zeroLenBytes + (1 + fillBytes + 1 + 11);
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);
  let pos = 0;

  // SOI
  buf[pos++] = 0xff;
  buf[pos++] = 0xd8;

  // APP1 (EXIF)
  buf[pos++] = 0xff;
  buf[pos++] = 0xe1;
  view.setUint16(pos, exifSegmentLength, false);
  pos += exifSegmentLength;

  if (includeZeroLenMarkers) {
    buf[pos++] = 0xff;
    buf[pos++] = 0xd0; // RST0 (zero-length)
    buf[pos++] = 0xff;
    buf[pos++] = 0x01; // TEM (zero-length)
  }

  // Consecutive 0xFF fill bytes + SOF marker
  buf[pos++] = 0xff;
  for (let i = 0; i < fillBytes; i += 1) buf[pos++] = 0xff;
  buf[pos++] = sofMarker;
  view.setUint16(pos, 11, false); // segLen
  buf[pos + 2] = 8; // precision
  view.setUint16(pos + 3, height, false);
  view.setUint16(pos + 5, width, false);
  return buf;
}

/**
 * Create a 32x32 RGBA pixel buffer with vertical 2px alternating high-contrast stripes
 * (high Sobel edge density, deterministic 2-bucket entropy).
 * @returns {Uint8Array}
 */
export function makeStripeRgba32() {
  const rgba = new Uint8Array(32 * 32 * 4);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 32; x += 1) {
      const v = ((x >> 1) % 2 === 0) ? 255 : 0;
      const off = (y * 32 + x) * 4;
      rgba[off] = v;
      rgba[off + 1] = v;
      rgba[off + 2] = v;
      rgba[off + 3] = 255;
    }
  }
  return rgba;
}

/**
 * Create a flat solid-color 32x32 RGBA buffer (0 entropy, 0 edge density).
 * @param {number} [gray=128]
 * @returns {Uint8Array}
 */
export function makeUniformRgba32(gray = 128) {
  const rgba = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < 1024; i += 1) {
    const off = i * 4;
    rgba[off] = gray;
    rgba[off + 1] = gray;
    rgba[off + 2] = gray;
    rgba[off + 3] = 255;
  }
  return rgba;
}

/**
 * Create a 9x8 grayscale buffer with deterministic horizontal gradient modulated by `seed`.
 * @param {number} [seed=0]
 * @returns {Uint8Array}
 */
export function makePattern9x8(seed = 0) {
  const pixels = new Uint8Array(9 * 8);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 9; x += 1) {
      pixels[y * 9 + x] = ((x * 29 + y * 13 + seed * 7) & 255);
    }
  }
  return pixels;
}
