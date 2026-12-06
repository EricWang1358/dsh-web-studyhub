/* The version history of the 复习全书 (docs/plans/review-book.md I7): OUTSIDE the library's sources, one small JSON file per course under the library
   folder (`book-history/<hash of the course>.json`), so the versions never weigh on a read of the library. Each entry is the text a write replaced:
   { file, version, text, at, redo? }. At most HISTORY_KEPT entries, fewer when their texts pass HISTORY_CHARS (two files of the largest size a file
   may have). The structure's entries (`book.structure`, lib/course-book-structure.js) have their own allowance, so the files' writes never push the
   last structure changes out (and a large one never pushes the files' versions out): the newest STRUCTURE_KEPT, fewer past STRUCTURE_CHARS, the newest
   one always. A structure entry holds the text of the files it removed only; the files it rewrote have their own entries of the same write (`at`).
   `redo: true` marks the text a 回退到上一版 replaced (course.book.revert): a revert never destroys a text, `redo` takes it back; such an entry is not a
   version to step back to (lastOf, historyCounts leave it out). Written whole through a temporary file and a
   rename (a failed write leaves the previous history). The book's own write comes first: a history that could not be written loses a version, never the book.
   The writes of one course are ordered by the course's writer queue in this process; two app processes writing the same course's history at the same
   moment are not ordered (the last rename wins and a version can be lost; the book itself stays whole under the store's own lock). Accepted.
   The book as it was before a rebuilt outline moved its text (REBUILD_FILE, #461, lib/course-book-rebuild.js) is no version of a file: a whole book, the latest rebuild's only, in its
   own file `book-history/<hash of the course>.rebuild.json` (so no write of a file carries it). pushHistory takes it like any other item, since every open of the book that writes
   hands what it replaced to pushHistory. It is left out of the portable backup: an undo is for right after a rebuild (without it the undo is refused, lib/course-book-rebuild.js). A renamed or merged course leaves it
   behind like the course's history file: those run inside the store's transaction, with no step after it to clean up in, and the old name's file can never be used for the new one. */
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { FILE_TEXT_MAX } from './course-book-edit.js';
import { STRUCTURE_FILE, structureVersionOf } from './course-book-own-titles.js';
import { REBUILD_FILE } from './course-book-moves.js';
import { atomicUpdateJson, atomicWriteFile, parseJsonObject, replaceSidecarFiles, retryDenied, sidecarDirectory } from './atomic-json.js';
import { isPlainObject } from './shared/primitives.js';

export const HISTORY_KEPT = 20;
export const HISTORY_CHARS = 2 * FILE_TEXT_MAX;
export const STRUCTURE_KEPT = 10, STRUCTURE_CHARS = FILE_TEXT_MAX;
const pathOf = (root, course) => join(root, 'book-history', `${createHash('sha256').update(JSON.stringify(['course-book-history', course])).digest('hex').slice(0, 32)}.json`);
const isValidCourse = course => course === undefined || course === null || typeof course === 'string';
const isValidHistoryEntry = entry => isPlainObject(entry) && typeof entry.file === 'string' && typeof entry.text === 'string';
const errText = error => (error instanceof Error ? error.message : String(error));
const unreadableError = (file, cause) => {
  const detail = cause?.code ?? errText(cause);
  return Object.assign(
    new Error(`${file} 暂时读不了（${detail}） / Could not read ${file} (${detail})`),
    { code: 'json-unreadable', path: file, cause },
  );
};
const corruptError = (file, cause) => {
  const detail = errText(cause);
  return Object.assign(
    new Error(`${file} 内容已损坏（${detail}） / Corrupt review book history file ${file} (${detail})`),
    { code: 'json-corrupt', path: file, cause },
  );
};
function parseHistoryDocument(raw) {
  const data = parseJsonObject(raw);
  if (!isValidCourse(data.course)) throw new Error('Expected string or null course');
  if (!Array.isArray(data.entries)) throw new Error('Expected entries array');
  if (data.entries.some(entry => !isValidHistoryEntry(entry))) throw new Error('Expected valid history entries');
  return { course: data.course ?? null, entries: data.entries };
}
function parseRebuildDocument(raw) {
  const data = parseJsonObject(raw);
  if (data.doc !== undefined && !isPlainObject(data.doc)) throw new Error('Expected rebuild doc object');
  return data;
}
// On Windows, reading or statting beneath a regular file yields ENOENT (ERROR_PATH_NOT_FOUND) instead of ENOTDIR.
// Check the parent only on ENOENT (zero extra syscall on hot path) so non-directory parents fail closed on every OS.
async function assertHistoryParentDir(file) {
  const parent = dirname(file);
  let info;
  try {
    info = await retryDenied(() => lstat(parent));
  } catch (error) {
    if (error?.code === 'ENOENT') return;
    throw unreadableError(file, error);
  }
  if (!info.isDirectory()) {
    throw unreadableError(file, Object.assign(new Error(`Expected directory at ${parent}`), { code: 'ENOTDIR' }));
  }
}
async function readSidecarJson(file, parse) {
  let raw;
  try {
    raw = await retryDenied(() => readFile(file, 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') {
      await assertHistoryParentDir(file);
      return null;
    }
    throw unreadableError(file, error);
  }
  try {
    return parse(raw);
  } catch (error) {
    throw corruptError(file, error);
  }
}

const newest = (list, count, chars) => {
  const kept = list.slice(-count);
  while (kept.length > 1 && kept.reduce((sum, entry) => sum + String(entry.text ?? '').length, 0) > chars) kept.shift();
  return kept;
};
/** The entries kept, in their order: of the files' entries the newest HISTORY_KEPT, of the structure's the newest STRUCTURE_KEPT; in each, the oldest
    dropped while the texts are larger than HISTORY_CHARS (the newest one is always kept). */
export function capHistory(entries) {
  const keep = new Set([...newest(entries.filter(entry => entry.file !== STRUCTURE_FILE), HISTORY_KEPT, HISTORY_CHARS), ...newest(entries.filter(entry => entry.file === STRUCTURE_FILE), STRUCTURE_KEPT, STRUCTURE_CHARS)]);
  return entries.filter(entry => keep.has(entry));
}

export async function readHistory(root, course) {
  if (!root) return [];
  const data = await readSidecarJson(pathOf(root, course), parseHistoryDocument);
  return data ? data.entries : [];
}

const rebuildPathOf = (root, course) => pathOf(root, course).replace(/\.json$/, '.rebuild.json');
/** The state kept before the course's latest rebuild (parsed), or null when missing. Fails closed on read errors or corrupt content. */
export async function readRebuild(root, course) {
  if (!root) return null;
  return readSidecarJson(rebuildPathOf(root, course), parseRebuildDocument);
}
/** Is a state kept? Looked at without reading it: it is a whole book. Returns false on ENOENT or non-file; fails closed on other I/O errors. */
export async function hasRebuild(root, course) {
  if (!root) return false;
  const file = rebuildPathOf(root, course);
  try {
    return (await retryDenied(() => stat(file))).isFile();
  } catch (error) {
    if (error?.code === 'ENOENT') {
      await assertHistoryParentDir(file);
      return false;
    }
    throw unreadableError(file, error);
  }
}
/** Keeps the state before a rebuild. A failure here loses the undo (hasRebuild says so, the undo is refused), never a version and never the book, which was written first. */
async function keepRebuild(root, course, text) {
  try {
    await atomicWriteFile(rebuildPathOf(root, course), `${text}\n`, { encoding: 'utf8', sync: true, ensureDir: true });
  } catch { /* best-effort: losing rebuild snapshot never fails the book write or version history; atomicWriteFile cleans up .tmp */ }
}
/** Lets the kept state go (the rebuild was undone). */
export async function dropRebuild(root, course) {
  if (root) await retryDenied(() => rm(rebuildPathOf(root, course), { force: true }));
}

/** Keeps the texts some writes replaced (`items`: [{ file, version, text, redo?, by? }], all of one moment `at`); nothing to keep, nothing written. */
export async function pushHistory(root, course, items) {
  if (!root) return [];
  const given = (items || []).filter(isValidHistoryEntry);
  const list = given.filter(item => item.file !== REBUILD_FILE);
  const rebuild = given.find(item => item.file === REBUILD_FILE);
  if (rebuild) await keepRebuild(root, course, rebuild.text);
  if (!list.length) return readHistory(root, course);
  const at = new Date().toISOString();
  const added = list.map(item => ({
    file: item.file, version: item.version, text: item.text, at,
    ...(item.by ? { by: item.by } : {}), ...(item.redo ? { redo: true } : {}),
  }));
  const file = pathOf(root, course);
  const { value } = await atomicUpdateJson(
    file,
    async prev => {
      if (!prev) await assertHistoryParentDir(file);
      return { course, entries: capHistory([...(prev ? prev.entries : []), ...added]) };
    },
    { parse: parseHistoryDocument, trailingNewline: true, sync: true, ensureDir: true },
  );
  return value.entries;
}

/** The newest version of a file to step back to (a `redo` entry is not one), or null. */
export const lastOf = (entries, file) => [...entries].reverse().find(entry => entry.file === file && !entry.redo) ?? null;
/** The newest text a 回退到上一版 of the file replaced, or null. */
export const lastRedo = (entries, file) => [...entries].reverse().find(entry => entry.file === file && entry.redo) ?? null;
/** One chosen historical entry of `file` by `(version, at, redo)` from the history panel (#489), or null. */
export const entryAt = (entries, file, { version, at, redo = false } = {}) => [...entries].reverse()
  .find(entry => entry.file === file && entry.version === version && entry.at === at && !entry.redo === !redo) ?? null;

/** Drops one entry (the version taken back), and `also` ([{ file, version, at }]: the entries of the same write an undo of the structure took back). */
export async function dropHistory(root, course, entry, also = []) {
  if (!root) return [];
  const gone = [entry, ...(also || [])].filter(Boolean);
  if (!gone.length) return readHistory(root, course);
  const file = pathOf(root, course);
  let result = [];
  await atomicUpdateJson(
    file,
    async prev => {
      if (!prev) await assertHistoryParentDir(file);
      const entries = prev ? prev.entries : [];
      const left = entries.filter(item => !gone.some(drop => item.file === drop.file && item.version === drop.version && item.at === drop.at && !item.redo === !drop.redo));
      result = left;
      if (left.length === entries.length) return undefined;
      return { course: prev?.course ?? course, entries: left };
    },
    { parse: parseHistoryDocument, trailingNewline: true, sync: true, ensureDir: true },
  );
  return result;
}

/* The history travels with a portable backup (`export` / `restore` of lib/contexts/library/operations.js list what they carry, like the skeleton
   diagrams): `portableBookHistory: { format, files: [{ name, entries }] }`. A restore checks every file first, then writes them. */
export const HISTORY_BACKUP = 'study-book-history/v1';
const NAME = /^[0-9a-f]{32}\.json$/;
const SIDECAR_NAME = /^[0-9a-f]{32}(?:\.rebuild)?\.json$/;
const HISTORY_FOLDERS = ['book-history'];

function validateHistoryBackupFiles(files, errorMessage) {
  if (!Array.isArray(files)) throw new Error(errorMessage);
  const names = new Set();
  const validated = [];
  for (const file of files) {
    if (!isPlainObject(file) || typeof file.name !== 'string' || !NAME.test(file.name) || names.has(file.name)
      || !isValidCourse(file.course) || !Array.isArray(file.entries) || file.entries.some(entry => !isValidHistoryEntry(entry))) {
      throw new Error(errorMessage);
    }
    names.add(file.name);
    validated.push({ name: file.name, course: file.course ?? null, entries: capHistory(file.entries) });
  }
  return validated;
}

/** Every course's history file under the library, for a backup ([] when there is none). Fails closed on unreadable or corrupt files unless `skipUnreadable` is opted into. */
export async function exportHistoryFiles(root, { skipUnreadable = false } = {}) {
  if (!root) return [];
  const directory = await sidecarDirectory(root, HISTORY_FOLDERS);
  let entries;
  try {
    entries = await retryDenied(() => readdir(directory, { withFileTypes: true }));
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw unreadableError(directory, error);
  }
  const files = [];
  const matched = entries.filter(item => NAME.test(item.name)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const item of matched) {
    const file = join(directory, item.name);
    if (!item.isFile()) {
      if (skipUnreadable) continue;
      const code = item.isDirectory() ? 'EISDIR' : 'EINVAL';
      throw unreadableError(file, Object.assign(new Error(`Expected regular history file (${code})`), { code }));
    }
    try {
      const data = await readSidecarJson(file, parseHistoryDocument);
      if (data) files.push({ name: item.name, course: data.course, entries: data.entries });
    } catch (error) {
      if (skipUnreadable) continue;
      throw error;
    }
  }
  return files;
}

/** The files of a backup's history section, checked; a section that is not readable is refused before anything is written. */
export function verifyHistoryBackup(section) {
  if (!isPlainObject(section) || section.format !== HISTORY_BACKUP || !Array.isArray(section.files))
    throw new Error('Portable backup has an unreadable review book history section');
  return validateHistoryBackupFiles(section.files, 'Portable backup has an unreadable review book history file');
}

/** Restores exactly the checked history. Rebuild undo is local to the book that was just replaced. Answers how many files left the folder
    (`options.removedTo`, see replaceSidecarFiles). */
export async function restoreHistoryFiles(root, files = [], options) {
  if (!root) return 0;
  const validated = validateHistoryBackupFiles(files, 'Portable backup has an unreadable review book history file');
  const replacements = validated.map(({ name, course, entries }) => ({ name, text: `${JSON.stringify({ course, entries })}\n` }));
  return replaceSidecarFiles(root, HISTORY_FOLDERS, replacements, name => SIDECAR_NAME.test(name), options);
}

/** How many earlier versions each file has: { [file]: n }. */
export const historyCounts = entries => entries.reduce((counts, entry) => (entry.redo ? counts : { ...counts, [entry.file]: (counts[entry.file] || 0) + 1 }), {});

const flatTree = (nodes, parent = '', out = []) => {
  for (const node of nodes || []) {
    out.push({ hid: node.hid, title: node.title, parent });
    flatTree(node.children, node.hid, out);
  }
  return out;
};

/** Infers what a legacy structure snapshot (saved before `snap.summary` existed) changed when transitioning from `snap` to `afterNodes`. */
function inferStructureSummary(snap, afterNodes) {
  if (snap?.summary && typeof snap.summary === 'object') return snap.summary;
  if (snap?.placed) return { kind: 'place', hid: '', title: '', targetTitle: '' };
  const beforeList = flatTree(snap?.nodes), afterList = flatTree(afterNodes);
  if (!afterList.length) return { kind: 'change', hid: '', title: '' };
  const afterByHid = new Map(afterList.map(item => [item.hid, item]));
  const deleted = beforeList.filter(item => !afterByHid.has(item.hid));
  if (deleted.length) return { kind: 'delete', hid: deleted[0].hid, title: deleted[0].title, removedPoints: deleted.length };
  const renamed = beforeList.find(item => afterByHid.get(item.hid)?.title !== item.title);
  if (renamed) return { kind: 'rename', hid: renamed.hid, fromTitle: renamed.title, title: afterByHid.get(renamed.hid)?.title ?? '' };
  const moved = beforeList.find((item, index) => afterList[index]?.hid !== item.hid || afterByHid.get(item.hid)?.parent !== item.parent);
  if (moved) return { kind: 'move', hid: moved.hid, title: moved.title, parentTitle: '' };
  return { kind: 'change', hid: '', title: '' };
}

/** Read-only view of a course's book history for the UI history panel (#489): file versions (with timestamp, character count, source, and text for diffing)
    and structure changes (newest first, marking whether the latest is undoable or superseded by an outline rebuild). */
export function bookHistoryView(entries = [], doc = null, { file = null } = {}) {
  const files = entries.reduce((counts, entry) => (entry.file === STRUCTURE_FILE ? counts : { ...counts, [entry.file]: (counts[entry.file] || 0) + 1 }), {});
  const versions = typeof file === 'string' && file
    ? [...entries].filter(entry => entry.file === file).reverse().map(entry => ({
        version: entry.version,
        at: entry.at ?? null,
        chars: String(entry.text ?? '').length,
        by: entry.by ?? (entry.file.endsWith('.gen.md') ? 'program' : 'learner'),
        redo: !!entry.redo,
        text: entry.text,
      }))
    : [];
  const structEntries = entries.filter(entry => entry.file === STRUCTURE_FILE).map(entry => {
    let snap = null;
    try { snap = JSON.parse(String(entry.text)); } catch { snap = null; }
    return { entry, snap };
  }).filter(item => item.snap && Array.isArray(item.snap.nodes));
  const structure = structEntries.map(({ entry, snap }, index) => {
    const nextNodes = index < structEntries.length - 1
      ? structEntries[index + 1].snap.nodes
      : ((snap.outlineId ?? null) === (doc?.outlineId ?? null) ? doc?.manifest?.nodes : null);
    const summary = inferStructureSummary(snap, nextNodes);
    const active = Boolean(doc && (snap.outlineId ?? null) === (doc.outlineId ?? null));
    const latest = index === structEntries.length - 1;
    const undoable = Boolean(latest && active && entry.version === structureVersionOf(doc) - 1);
    return {
      version: entry.version,
      at: entry.at ?? null,
      kind: summary.kind || 'change',
      hid: summary.hid || '',
      title: summary.title || '',
      ...(summary.fromTitle ? { fromTitle: summary.fromTitle } : {}),
      ...(summary.parentTitle ? { parentTitle: summary.parentTitle } : {}),
      ...(summary.targetTitle ? { targetTitle: summary.targetTitle } : {}),
      ...(Number.isInteger(summary.removedPoints) ? { removedPoints: summary.removedPoints } : {}),
      active,
      undoable,
    };
  }).reverse();
  return { files, versions, structure };
}
