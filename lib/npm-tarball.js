import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { InstallError } from './tool-install.js';

/* An npm package tarball (.tgz) unpacked without npm: the local live engine (lib/live-local-install.js) fetches two pinned tarballs whose sha512
   integrity it already checked, and unpacks them here. Only regular files are written; the leading `package/` folder is dropped; a name that is
   absolute, holds control characters or climbs out of the target ('..') is refused, as are links, corrupt headers, truncated streams, colliding paths
   and anything over the size limits. */

export const TARBALL_LIMITS = Object.freeze({ maxUnpackedBytes: 200 * 1_048_576, maxEntries: 2000 });

const CORRUPT_HEADER = 'the package archive has a corrupt header';

const field = (block, start, length) => block.subarray(start, start + length).toString('utf8').replace(/\0[\s\S]*$/, '');

function octal(block, start, length, { required = false } = {}) {
  const text = field(block, start, length).replace(/^ +| +$/g, '');
  if (!text) {
    if (required) throw new InstallError('checksum', CORRUPT_HEADER);
    return 0;
  }
  if (!/^[0-7]+$/.test(text)) throw new InstallError('checksum', CORRUPT_HEADER);
  const value = parseInt(text, 8);
  if (!Number.isSafeInteger(value) || value < 0) throw new InstallError('checksum', CORRUPT_HEADER);
  return value;
}

function verifyHeaderChecksum(header) {
  const expected = octal(header, 148, 8, { required: true });
  let unsigned = 0, signed = 0;
  for (let i = 0; i < 512; i++) {
    const byte = i >= 148 && i < 156 ? 0x20 : header[i];
    unsigned += byte;
    signed += byte >= 0x80 ? byte - 0x100 : byte;
  }
  if (expected !== unsigned && expected !== signed) throw new InstallError('checksum', CORRUPT_HEADER);
}

/** The `path=` record of a PAX extended header, or null if none is present. */
function paxPath(data) {
  let offset = 0, found = null;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space <= offset) throw new InstallError('checksum', CORRUPT_HEADER);
    const lenText = data.subarray(offset, space).toString('ascii');
    if (!/^[1-9]\d*$/.test(lenText)) throw new InstallError('checksum', CORRUPT_HEADER);
    const len = Number(lenText);
    if (!Number.isSafeInteger(len) || len <= space - offset + 1 || offset + len > data.length || data[offset + len - 1] !== 0x0a) {
      throw new InstallError('checksum', CORRUPT_HEADER);
    }
    const record = data.subarray(space + 1, offset + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq <= 0) throw new InstallError('checksum', CORRUPT_HEADER);
    if (record.slice(0, eq) === 'path') found = record.slice(eq + 1);
    offset += len;
  }
  return found;
}

function hasControlChar(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** The entries of an uncompressed tar: [{ name, type, mode, data }] (type '0' a file, '5' a folder, anything else is reported as it is). */
export function readTar(tar, limits = TARBALL_LIMITS) {
  if (!tar.length) throw new InstallError('checksum', 'the package archive is cut short');
  const entries = [];
  let at = 0, longName = '', pendingExtended = false, sawEof = false, total = 0;
  while (at + 512 <= tar.length) {
    const header = tar.subarray(at, at + 512);
    if (header.every(byte => byte === 0)) {
      if (pendingExtended) throw new InstallError('checksum', 'the package archive is cut short');
      sawEof = true;
      break;
    }
    verifyHeaderChecksum(header);
    // A GNU base-256 size (the high bit of the field) is never in an npm tarball: refused rather than misread.
    if (header[124] & 0x80) throw new InstallError('checksum', 'the package archive uses a size encoding npm does not');
    const size = octal(header, 124, 12), mode = octal(header, 100, 8);
    const type = String.fromCharCode(header[156] || 48);
    const prefix = field(header, 345, 155), base = field(header, 0, 100);
    const data = tar.subarray(at + 512, at + 512 + size);
    if (data.length !== size) throw new InstallError('checksum', 'the package archive is cut short');
    const padded = Math.ceil(size / 512) * 512;
    if (at + 512 + padded > tar.length) throw new InstallError('checksum', 'the package archive is cut short');
    at += 512 + padded;
    total += size;
    if (total > limits.maxUnpackedBytes) throw new InstallError('checksum', 'the package archive is larger than expected');
    if (type === 'x' || type === 'L') {
      const nextName = type === 'x' ? paxPath(data) : data.toString('utf8').replace(/\0+$/, '');
      if (nextName) longName = nextName;
      pendingExtended = true;
      continue;
    }
    if (type === 'g') continue;
    const name = longName || (prefix ? `${prefix}/${base}` : base);
    longName = '';
    pendingExtended = false;
    if (entries.length >= limits.maxEntries) throw new InstallError('checksum', 'the package archive is larger than expected');
    entries.push({ name, type: type === '\0' ? '0' : type, mode, data });
  }
  if (!sawEof || pendingExtended) throw new InstallError('checksum', 'the package archive is cut short');
  return entries;
}

/**
 * Where an entry goes inside `root`, or null for the bare package folder. Refused (InstallError 'checksum'): an absolute name, a drive letter or any ':',
 * a UNC or other leading slash or backslash, a NUL or control character, a '..' segment anywhere in the name, and anything that would resolve outside `root`.
 */
function targetOf(root, name) {
  const outside = () => new InstallError('checksum', `the package archive names a file outside its folder (${String(name).slice(0, 200)})`);
  const plain = String(name).replace(/\\/g, '/');
  if (hasControlChar(plain) || plain.startsWith('/') || plain.includes(':')) throw outside();
  const allSegments = plain.split('/');
  if (allSegments.includes('..')) throw outside();
  const segments = allSegments.slice(1);
  if (segments[0] === '' && segments.length > 1) throw outside();
  const relative = segments.filter(segment => segment && segment !== '.').join('/');
  if (!relative) return null;
  const target = path.resolve(root, relative);
  if (path.isAbsolute(relative) || !target.startsWith(`${root}${path.sep}`)) throw outside();
  return { target, relative };
}

/** Unpack the .tgz at `file` into `destDir` (made if missing). Resolves the files written, relative to `destDir`. */
export async function extractPackage(file, destDir, limits = TARBALL_LIMITS) {
  let tar;
  try { tar = gunzipSync(await readFile(file), { maxOutputLength: limits.maxUnpackedBytes + 4 * 1_048_576 }); }
  catch (error) { throw new InstallError('checksum', `the package archive cannot be unpacked: ${error.message}`); }
  const root = path.resolve(destDir), written = [];
  // Every entry is checked before the first file is written: a refused archive leaves nothing behind.
  const files = [], dirKeys = new Set();
  const markAncestors = relative => {
    const parts = relative.split('/');
    for (let i = 1; i < parts.length; i++) dirKeys.add(parts.slice(0, i).join('/').toLowerCase());
  };
  for (const entry of readTar(tar, limits)) {
    if (entry.type === '5') {
      const resolved = targetOf(root, entry.name);
      if (resolved) {
        dirKeys.add(resolved.relative.toLowerCase());
        markAncestors(resolved.relative);
      }
      continue;
    }
    if (entry.type !== '0') throw new InstallError('checksum', `the package archive holds a link or a device (${entry.name})`);
    const resolved = targetOf(root, entry.name);
    if (resolved) {
      markAncestors(resolved.relative);
      files.push({ target: resolved.target, relative: resolved.relative, entry });
    }
  }
  for (const { relative } of files) {
    if (dirKeys.has(relative.toLowerCase())) {
      throw new InstallError('checksum', `the package archive has conflicting file and folder paths (${relative})`);
    }
  }
  await mkdir(root, { recursive: true });
  for (const { target, entry } of files) {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, entry.data);
    if (process.platform !== 'win32' && entry.mode & 0o111) await chmod(target, 0o755);
    written.push(path.relative(root, target).split(path.sep).join('/'));
  }
  return written;
}
