import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import {
  atomicUpdateJson,
  inspectJsonFile,
  newerVersion,
  parseJsonObject,
  retryDenied,
  serializeJsonFile,
  sidecarDirectory,
} from '../atomic-json.js';
import { isPlainObject } from '../shared/primitives.js';
import { codedError } from '../util.js';

export const MAX_COMPANION_BYTES = 15 * 1024 * 1024;
export const COMPANION_FOLDER = 'companions';
export const STATE_FOLDERS = [COMPANION_FOLDER, 'state'];

const SAFE_ID = /^[A-Za-z0-9_-]{1,96}$/;
export const WINDOWS_RESERVED_STEM = /^(?:con|prn|aux|nul|com[1-9\u00b9\u00b2\u00b3]|lpt[1-9\u00b9\u00b2\u00b3])$/i;
const RETRYABLE_READ_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const sameRootPath = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

export const isSafeCompanionId = id => SAFE_ID.test(String(id)) && !WINDOWS_RESERVED_STEM.test(String(id));

export const rootsFileOf = root => join(root, COMPANION_FOLDER, 'trusted-roots.json');
export const stateFileOf = (root, id) => {
  if (!isSafeCompanionId(id)) throw new Error('Invalid companion id');
  return join(root, ...STATE_FOLDERS, `${id}.json`);
};

const emptyCompanionState = () => ({ memory: {}, checkResults: {}, doubts: [] });
const errText = error => (error instanceof Error ? error.message : String(error));

const unreadableError = (file, cause) => {
  const detail = cause?.code ?? errText(cause);
  return codedError(
    'json-unreadable',
    `${basename(file)} 暂时读不了，为免丢失没有覆盖它，稍后再试（${detail}） / Existing ${basename(file)} could not be read (${detail}); refusing to overwrite it`,
    cause,
  );
};

const corruptError = (file, cause) => {
  const detail = errText(cause);
  return codedError(
    'json-corrupt',
    `${basename(file)} 内容已损坏，为免丢失没有覆盖它（${detail}） / Existing ${basename(file)} is not valid JSON (${detail}); refusing to overwrite it`,
    cause,
  );
};

// On Windows, reading or statting beneath a regular file yields ENOENT instead of ENOTDIR.
// Check ancestors only when missing so non-directory parents fail closed on every OS.
async function assertAncestorDirectories(startDir) {
  let current = resolve(startDir);
  for (;;) {
    try {
      const info = await retryDenied(() => stat(current));
      if (!info.isDirectory()) throw codedError('ENOTDIR', `Expected directory at ${current}`);
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const link = await retryDenied(() => lstat(current)).catch(linkError => {
        if (linkError?.code === 'ENOENT') return null;
        throw linkError;
      });
      if (link) throw codedError('ENOTDIR', `Expected directory at ${current}`);
      const parent = dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }
}

async function assertSidecarSubdirs(root, folders, file) {
  try {
    await assertAncestorDirectories(root);
    let dir = resolve(root);
    for (const folder of folders) {
      dir = join(dir, folder);
      let info;
      try {
        info = await retryDenied(() => lstat(dir));
      } catch (error) {
        if (error?.code === 'ENOENT') break;
        throw error;
      }
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw codedError(info.isSymbolicLink() ? 'ELOOP' : 'ENOTDIR', `Expected real directory at ${dir}`);
      }
    }
  } catch (error) {
    throw unreadableError(file, error);
  }
}

async function assertRegularSidecarInfo(file, maxBytes = MAX_COMPANION_BYTES) {
  let info;
  try {
    info = await retryDenied(() => lstat(file));
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw unreadableError(file, error);
  }
  if (info.isSymbolicLink()) {
    throw unreadableError(file, codedError('ELOOP', `Refusing symlink sidecar file ${basename(file)}`));
  }
  if (!info.isFile()) {
    throw unreadableError(file, codedError(info.isDirectory() ? 'EISDIR' : 'EINVAL', `Expected regular file at ${file}`));
  }
  if (info.size > maxBytes) {
    throw unreadableError(file, codedError('EFBIG', `${basename(file)} exceeds ${maxBytes} bytes`));
  }
  return info;
}

async function readExistingSidecarJson(file, { parse, supported = 1, maxBytes = MAX_COMPANION_BYTES }) {
  const info = await assertRegularSidecarInfo(file, maxBytes);
  if (!info) return null;
  const found = await retryDenied(async () => {
    const result = await inspectJsonFile(file, { parse, supported });
    if (result.status === 'unreadable' && RETRYABLE_READ_CODES.has(result.error?.code)) throw result.error;
    return result;
  }).catch(error => ({ status: 'unreadable', error }));
  if (found.status === 'missing') return null;
  if (found.status === 'unsupported-version') throw found.error;
  if (found.status === 'corrupt') throw corruptError(file, found.error);
  if (found.status === 'unreadable') throw unreadableError(file, found.error);
  return { value: found.value };
}

async function readSidecarJson(root, folders, file, { parse, supported = 1, fallback }) {
  await assertSidecarSubdirs(root, folders, file);
  const found = await readExistingSidecarJson(file, { parse, supported });
  return found ? found.value : fallback();
}

async function updateSidecarJson(root, folders, file, mutator, { parse, supported = 1, space, trailingNewline }) {
  return serializeJsonFile(file, async () => {
    await assertSidecarSubdirs(root, folders, file);
    await assertRegularSidecarInfo(file);
    return atomicUpdateJson(file, mutator, {
      parse,
      supported,
      space,
      trailingNewline,
      sync: true,
      ensureDir: true,
      queue: false,
    });
  });
}

function parseTrustedRoots(raw) {
  const data = parseJsonObject(raw);
  if (!Array.isArray(data.roots)) throw new Error('Expected trusted roots array');
  return data.roots.filter(p => typeof p === 'string' && p.trim());
}

async function cleanTrustedRoots(roots) {
  const cleaned = [];
  for (const candidate of Array.isArray(roots) ? roots : []) {
    if (typeof candidate !== 'string' || !candidate.trim()) continue;
    const real = await realpath(candidate.trim()).catch(() => null);
    if (real && !cleaned.some(entry => sameRootPath(entry, real))) cleaned.push(real);
  }
  return cleaned.slice(0, 24);
}

/** Read learner-authorized external companion directories (Settings / Panel only). */
export async function readTrustedCompanionRoots(root) {
  if (!root) return [];
  return readSidecarJson(root, [COMPANION_FOLDER], rootsFileOf(root), {
    parse: parseTrustedRoots,
    supported: 1,
    fallback: () => [],
  });
}

/** Replace learner-authorized external companion directories while failing closed on corrupt, unreadable, or newer-version files. */
export async function saveTrustedCompanionRoots(root, roots) {
  const cleaned = await cleanTrustedRoots(roots);
  const { value } = await updateSidecarJson(
    root,
    [COMPANION_FOLDER],
    rootsFileOf(root),
    () => ({ version: 1, roots: cleaned }),
    { parse: parseTrustedRoots, supported: 1, space: 2, trailingNewline: true },
  );
  return value.roots;
}

/** Atomically append a single authorized external companion directory without clobbering concurrent additions. */
export async function rememberTrustedCompanionRoot(root, dir) {
  if (!root || typeof dir !== 'string' || !dir.trim()) return [];
  const real = await realpath(dir.trim()).catch(() => null);
  if (!real) return readTrustedCompanionRoots(root);
  const { value } = await updateSidecarJson(
    root,
    [COMPANION_FOLDER],
    rootsFileOf(root),
    async prev => {
      const existing = Array.isArray(prev) ? await cleanTrustedRoots(prev) : [];
      if (existing.some(entry => sameRootPath(entry, real))) return undefined;
      return { version: 1, roots: [...existing, real].slice(-24) };
    },
    { parse: parseTrustedRoots, supported: 1, space: 2, trailingNewline: true },
  );
  return Array.isArray(value?.roots) ? value.roots : (Array.isArray(value) ? value : []);
}

function parseCompanionState(raw) {
  const data = parseJsonObject(raw);
  if (data.memory !== undefined && !isPlainObject(data.memory)) {
    throw new Error('Expected companion state memory object');
  }
  if (data.checkResults !== undefined && !isPlainObject(data.checkResults)) {
    throw new Error('Expected companion state checkResults object');
  }
  if (data.doubts !== undefined && !Array.isArray(data.doubts)) {
    throw new Error('Expected companion state doubts array');
  }
  return data;
}

/** Validate serialized companion state JSON text for backup verification (rejects newer versions and malformed shapes). */
export function validateCompanionStateText(text) {
  if (newerVersion(text, 1) !== undefined) {
    throw new Error('Unsupported companion state version');
  }
  return parseCompanionState(text);
}

/** Read one companion's saved state sidecar, returning an empty default on missing file and failing closed on corrupt/unreadable/newer-version files. */
export async function readCompanionState(root, companionId) {
  return readSidecarJson(root, STATE_FOLDERS, stateFileOf(root, companionId), {
    parse: parseCompanionState,
    supported: 1,
    fallback: emptyCompanionState,
  });
}

/** Atomically merge and persist a patch into a companion's state sidecar under per-file serialization. */
export async function writeCompanionState(root, companionId, patch) {
  const file = stateFileOf(root, companionId);
  const safePatch = isPlainObject(patch) ? patch : {};
  const { value } = await updateSidecarJson(
    root,
    STATE_FOLDERS,
    file,
    prev => {
      const base = prev ?? emptyCompanionState();
      return {
        ...(base.version !== undefined ? { version: base.version } : {}),
        memory: isPlainObject(safePatch.memory) ? safePatch.memory : (base.memory ?? {}),
        checkResults: isPlainObject(safePatch.checkResults)
          ? { ...(base.checkResults ?? {}), ...safePatch.checkResults }
          : (base.checkResults ?? {}),
        doubts: Array.isArray(safePatch.doubts) ? safePatch.doubts.slice(-200) : (base.doubts ?? []),
        updatedAt: new Date().toISOString(),
      };
    },
    { parse: parseCompanionState, supported: 1, trailingNewline: false },
  );
  return value;
}

export const hasLocalCompanionProgress = record =>
  ['managed', 'linked'].includes(record?.mode) && typeof record.id === 'string' && isSafeCompanionId(record.id);

/** Export every companion's state sidecar for a portable backup. Fails closed unless `skipUnreadable` is opted into. */
export async function exportCompanionStateFiles(root, courses = [], { skipUnreadable = false } = {}) {
  if (!root) return [];
  const states = [], listed = new Set();
  await assertSidecarSubdirs(root, STATE_FOLDERS, join(root, ...STATE_FOLDERS));
  const directory = await sidecarDirectory(root, STATE_FOLDERS);
  for (const course of courses || []) {
    for (const record of course?.companions || []) {
      // The same folder attached to two courses gives both records one id and one progress file: it travels once.
      if (!hasLocalCompanionProgress(record) || listed.has(record.id.toLowerCase())) continue;
      listed.add(record.id.toLowerCase());
      const file = join(directory, `${record.id}.json`);
      try {
        const found = await readExistingSidecarJson(file, { parse: parseCompanionState, supported: 1 });
        if (found) states.push({ courseId: course.id, id: record.id, state: found.value });
      } catch (error) {
        if (skipUnreadable) continue;
        throw error;
      }
    }
  }
  return states;
}
