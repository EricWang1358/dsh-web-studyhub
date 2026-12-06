/* Streaming single-entry ZIP extractor for >40 MiB OOXML (.pptx / .docx) files.
   Reads only the tail EOCD window (<= 65,557 bytes), the Central Directory, and the
   requested entry's byte range via FileHandle.read — never loading the full archive
   into memory. Enforces the exact bomb limits and error codes of lib/office/zip.js. */

import { open } from 'node:fs/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { OfficeFileError } from '../../office/zip.js';

const KB = 1024;
const MB = 1024 * 1024;
const CHUNK_BYTES = 64 * KB;
const MAX_EOCD_WINDOW = 22 + 0xffff;
const MAX_CENTRAL_DIRECTORY_BYTES = 32 * MB;
const MAX_ZIP32_OFFSET = 0xffffffff;

/** Bomb and reader limits aligned 1:1 with `lib/office/zip.js:13-20`. */
export const ZIP_STREAM_LIMITS = Object.freeze({
  maxEntries: 10_000,
  maxTotalBytes: 1024 * MB,
  maxEntryBytes: 64 * MB,
  maxReadBytes: 256 * MB,
  maxRatio: 500,
});
const RATIO_FLOOR = 512 * KB;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_END = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** @param {string} detail */
const damaged = (detail) => new OfficeFileError('corrupt', `Office file is damaged or not a valid ZIP package (${detail})`);
const locked = () => new OfficeFileError('encrypted', 'Office file is password-protected or in an old format');
const zip64Error = () => new OfficeFileError('zip64', 'Office file uses ZIP64, which is not supported');
const bombError = () => new OfficeFileError('bomb', 'Office file is too large when unpacked');

/**
 * Validate that a ZIP entry name has no traversal segments, NUL bytes, leading root slash, or drive prefix.
 * @param {string} name
 * @returns {boolean}
 */
export function isSafeZipEntryName(name) {
  if (typeof name !== 'string' || !name || name.includes('\0')) return false;
  if (name.startsWith('/') || name.startsWith('\\')) return false;
  if (/^[A-Za-z]:/.test(name)) return false;
  const segments = name.split(/[\\/]/);
  return !segments.includes('..');
}

/**
 * Read exactly `length` bytes from `handle` starting at `position`.
 * @param {import('node:fs/promises').FileHandle} handle
 * @param {number} position
 * @param {number} length
 * @returns {Promise<Buffer>}
 */
async function readExact(handle, position, length) {
  const buffer = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) throw damaged('unexpected end of file');
    filled += bytesRead;
  }
  return buffer;
}

/**
 * Locate the End of Central Directory (EOCD) record inside `tail`.
 * @param {Buffer} tail
 * @returns {number}
 */
function findEndInTail(tail) {
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (tail.readUInt32LE(index) === SIG_END && index + 22 + tail.readUInt16LE(index + 20) === tail.length) {
      return index;
    }
  }
  return -1;
}

/**
 * Stream-inflate a compressed entry directly from `[dataStart, dataStart + compressed)` in `CHUNK_BYTES` slices.
 * Aborts immediately if output exceeds declared `uncompressed`, `entryCap`, `remainingReadCap`, or `maxRatio`.
 * @param {import('node:fs/promises').FileHandle} handle
 * @param {{ dataStart: number, compressed: number, uncompressed: number, entryCap: number, remainingReadCap: number, maxRatio: number }} params
 * @returns {Promise<Buffer>}
 */
function inflateEntryStream(handle, { dataStart, compressed, uncompressed, entryCap, remainingReadCap, maxRatio }) {
  const hardCap = Math.min(uncompressed, entryCap, remainingReadCap);
  const inflate = createInflateRaw({ maxOutputLength: Math.max(1, hardCap) });
  /** @type {Buffer[]} */
  const chunks = [];
  let produced = 0;
  let aborted = false;

  return new Promise((resolve, reject) => {
    const fail = (error) => {
      if (aborted) return;
      aborted = true;
      inflate.destroy();
      reject(error);
    };

    inflate.on('data', (chunk) => {
      if (aborted) return;
      produced += chunk.length;
      if (produced > entryCap || produced > remainingReadCap || (produced > RATIO_FLOOR && produced / Math.max(1, compressed) > maxRatio)) {
        fail(bombError());
        return;
      }
      if (produced > uncompressed) {
        fail(damaged('a file could not be unpacked'));
        return;
      }
      chunks.push(chunk);
    });

    inflate.on('error', (error) => {
      if (error instanceof OfficeFileError) fail(error);
      else fail(damaged('a file could not be unpacked'));
    });

    inflate.on('end', () => {
      if (!aborted) resolve(Buffer.concat(chunks, produced));
    });

    void (async () => {
      try {
        let offset = 0;
        const sliceBuf = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, Math.max(1, compressed)));
        while (offset < compressed && !aborted) {
          const want = Math.min(sliceBuf.length, compressed - offset);
          const { bytesRead } = await handle.read(sliceBuf, 0, want, dataStart + offset);
          if (bytesRead === 0) {
            fail(damaged('unexpected end of file'));
            return;
          }
          offset += bytesRead;
          const piece = Buffer.from(sliceBuf.subarray(0, bytesRead));
          if (!inflate.write(piece) && !aborted) {
            await new Promise((res) => { inflate.once('drain', res); });
          }
        }
        if (!aborted) inflate.end();
      } catch (error) {
        fail(error);
      }
    })();
  });
}

/**
 * Open a ZIP/OOXML file for bounded, single-entry streaming extraction without loading the whole archive into memory.
 * Accepts either a filesystem path or `{ handle, ownHandle?: boolean }` (e.g. from `openDocumentSource`).
 * @param {string | { handle: import('node:fs/promises').FileHandle, ownHandle?: boolean }} source
 * @param {Partial<typeof ZIP_STREAM_LIMITS> & { maxCentralDirectoryBytes?: number }} [options]
 */
export async function openZipStream(source, options = {}) {
  const limits = { ...ZIP_STREAM_LIMITS, ...options };
  const maxCdBytes = options.maxCentralDirectoryBytes ?? MAX_CENTRAL_DIRECTORY_BYTES;

  /** @type {import('node:fs/promises').FileHandle} */
  let handle;
  let ownHandle = false;
  if (typeof source === 'string') {
    handle = await open(source, 'r');
    ownHandle = true;
  } else if (source && typeof source === 'object' && source.handle && typeof source.handle.read === 'function') {
    handle = source.handle;
    ownHandle = source.ownHandle === true;
  } else {
    throw new TypeError('openZipStream requires a file path or { handle }');
  }

  let closed = false;
  const closeHandle = async () => {
    if (closed) return;
    closed = true;
    if (ownHandle) await handle.close().catch(() => {});
  };

  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new OfficeFileError('not-zip', 'Office file is damaged or not a valid ZIP package');
    const fileSize = info.size;
    if (fileSize >= MAX_ZIP32_OFFSET) throw zip64Error();

    const headLen = Math.min(fileSize, OLE_MAGIC.length);
    const head = headLen > 0 ? await readExact(handle, 0, headLen) : Buffer.alloc(0);
    if (head.length >= OLE_MAGIC.length && head.subarray(0, OLE_MAGIC.length).equals(OLE_MAGIC)) {
      throw new OfficeFileError('ole', 'Office file is password-protected or in an old format');
    }
    if (fileSize < 22) {
      if (head.length >= 4 && head.readUInt32LE(0) === SIG_LOCAL) throw damaged('the end of the archive is missing');
      throw new OfficeFileError('not-zip', 'Office file is damaged or not a valid ZIP package');
    }

    const tailSize = Math.min(fileSize, MAX_EOCD_WINDOW);
    const tailStart = fileSize - tailSize;
    const tail = await readExact(handle, tailStart, tailSize);
    const eocdRel = findEndInTail(tail);
    if (eocdRel < 0) {
      if (head.length >= 4 && head.readUInt32LE(0) === SIG_LOCAL) throw damaged('the end of the archive is missing');
      throw new OfficeFileError('not-zip', 'Office file is damaged or not a valid ZIP package');
    }

    const eocdOffset = tailStart + eocdRel;
    if (eocdOffset >= 20) {
      let locatorSig;
      if (eocdRel >= 20) {
        locatorSig = tail.readUInt32LE(eocdRel - 20);
      } else {
        const locatorBuf = await readExact(handle, eocdOffset - 20, 4);
        locatorSig = locatorBuf.readUInt32LE(0);
      }
      if (locatorSig === SIG_ZIP64_LOCATOR) throw zip64Error();
    }

    const diskNumber = tail.readUInt16LE(eocdRel + 4);
    const cdStartDisk = tail.readUInt16LE(eocdRel + 6);
    const diskEntries = tail.readUInt16LE(eocdRel + 8);
    const totalEntries = tail.readUInt16LE(eocdRel + 10);
    const cdSize = tail.readUInt32LE(eocdRel + 12);
    const cdOffset = tail.readUInt32LE(eocdRel + 16);

    if (diskEntries === 0xffff || totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      throw zip64Error();
    }
    if (diskNumber !== 0 || cdStartDisk !== 0 || diskEntries !== totalEntries) {
      throw damaged('multi-part archives are not supported');
    }
    if (totalEntries > limits.maxEntries) {
      throw new OfficeFileError('too-many-entries', 'Office file is too large when unpacked (too many files)');
    }
    if (cdOffset + cdSize > eocdOffset) {
      throw damaged('the file index is out of range');
    }
    if (cdSize > maxCdBytes) {
      throw bombError();
    }

    const cdBuf = cdSize > 0 ? await readExact(handle, cdOffset, cdSize) : Buffer.alloc(0);
    /** @type {Map<string, { method: number, crc: number, compressed: number, uncompressed: number, localOffset: number }>} */
    const entries = new Map();
    let position = 0;
    let declaredTotal = 0;

    for (let index = 0; index < totalEntries; index += 1) {
      if (position + 46 > cdSize || cdBuf.readUInt32LE(position) !== SIG_CENTRAL) throw damaged('bad file index');
      const flags = cdBuf.readUInt16LE(position + 8);
      const method = cdBuf.readUInt16LE(position + 10);
      const crc = cdBuf.readUInt32LE(position + 16);
      const compressed = cdBuf.readUInt32LE(position + 20);
      const uncompressed = cdBuf.readUInt32LE(position + 24);
      const nameLength = cdBuf.readUInt16LE(position + 28);
      const extraLength = cdBuf.readUInt16LE(position + 30);
      const commentLength = cdBuf.readUInt16LE(position + 32);
      const localOffset = cdBuf.readUInt32LE(position + 42);

      if (position + 46 + nameLength > cdSize) throw damaged('bad file name');
      const nextPosition = position + 46 + nameLength + extraLength + commentLength;
      if (nextPosition > cdSize) throw damaged('bad file index');

      const name = cdBuf.toString((flags & 0x800) ? 'utf8' : 'latin1', position + 46, position + 46 + nameLength);
      position = nextPosition;

      if (flags & 0x41) throw locked();
      if (compressed === 0xffffffff || uncompressed === 0xffffffff || localOffset === 0xffffffff) throw zip64Error();
      if (!isSafeZipEntryName(name)) throw damaged(`unsafe entry path: ${name}`);
      if (localOffset + 30 > cdOffset) throw damaged('bad file header');

      declaredTotal += uncompressed;
      if (declaredTotal > limits.maxTotalBytes) throw bombError();
      if (!entries.has(name)) {
        entries.set(name, { method, crc, compressed, uncompressed, localOffset });
      }
    }

    let readBytes = 0;

    /**
     * Extract a single entry by name using bounded streaming reads.
     * @param {string} name
     * @param {{ maxBytes?: number }} [readOptions]
     * @returns {Promise<Buffer | null>}
     */
    async function read(name, { maxBytes } = {}) {
      if (closed) throw new Error('ZIP stream reader is closed');
      const entry = entries.get(name);
      if (!entry) return null;

      const { method, crc, compressed, uncompressed, localOffset } = entry;
      if (method !== 0 && method !== 8) {
        throw new OfficeFileError('unsupported-method', `Office file is damaged or not a valid ZIP package (compression method ${method})`);
      }

      const entryCap = maxBytes !== undefined ? Math.min(maxBytes, limits.maxEntryBytes) : limits.maxEntryBytes;
      const remainingReadCap = limits.maxReadBytes - readBytes;
      if (
        uncompressed > entryCap
        || (uncompressed > RATIO_FLOOR && uncompressed / Math.max(1, compressed) > limits.maxRatio)
        || uncompressed > remainingReadCap
      ) {
        throw bombError();
      }

      const localHeader = await readExact(handle, localOffset, 30);
      if (localHeader.readUInt32LE(0) !== SIG_LOCAL) throw damaged('bad file header');
      const localNameLen = localHeader.readUInt16LE(26);
      const localExtraLen = localHeader.readUInt16LE(28);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compressed > cdOffset) throw damaged('file data runs past the archive');

      /** @type {Buffer} */
      let output;
      if (method === 0) {
        if (compressed !== uncompressed) throw damaged('stored size mismatch');
        output = uncompressed > 0 ? await readExact(handle, dataStart, uncompressed) : Buffer.alloc(0);
      } else {
        output = await inflateEntryStream(handle, {
          dataStart,
          compressed,
          uncompressed,
          entryCap,
          remainingReadCap,
          maxRatio: limits.maxRatio,
        });
      }

      if (output.length !== uncompressed || crc32(output) !== crc) {
        throw damaged('a file does not match its checksum');
      }
      readBytes += output.length;
      return output;
    }

    /** @param {string} name */
    async function text(name) {
      const data = await read(name);
      return data === null ? null : data.toString('utf8').replace(/^\ufeff/, '');
    }

    /** @param {string} name */
    function statEntry(name) {
      const entry = entries.get(name);
      return entry ? { ...entry } : null;
    }

    return {
      fileSize,
      names: () => [...entries.keys()],
      has: (name) => entries.has(name),
      stat: statEntry,
      read,
      text,
      close: closeHandle,
      [Symbol.asyncDispose]: closeHandle,
    };
  } catch (error) {
    await closeHandle();
    throw error;
  }
}
