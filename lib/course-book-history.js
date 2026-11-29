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
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FILE_TEXT_MAX } from './course-book-edit.js';
import { STRUCTURE_FILE, structureVersionOf } from './course-book-own-titles.js';
import { REBUILD_FILE } from './course-book-moves.js';
import { replaceSidecarFiles, sidecarDirectory } from './atomic-json.js';

export const HISTORY_KEPT = 20;
export const HISTORY_CHARS = 2 * FILE_TEXT_MAX;
export const STRUCTURE_KEPT = 10, STRUCTURE_CHARS = FILE_TEXT_MAX;
const pathOf = (root, course) => join(root, 'book-history', `${createHash('sha256').update(JSON.stringify(['course-book-history', course])).digest('hex').slice(0, 32)}.json`);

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
  try { const data = JSON.parse(await readFile(pathOf(root, course), 'utf8')); return Array.isArray(data.entries) ? data.entries : []; } catch { return []; }
}

async function writeHistory(root, course, entries) {
  const path = pathOf(root, course), temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  await mkdir(join(root, 'book-history'), { recursive: true });
  await writeFile(temporary, `${JSON.stringify({ course, entries })}\n`, 'utf8');
  await rename(temporary, path);
}

const rebuildPathOf = (root, course) => pathOf(root, course).replace(/\.json$/, '.rebuild.json');
/** The state kept before the course's latest rebuild (parsed), or null. */
export async function readRebuild(root, course) {
  if (!root) return null;
  try { return JSON.parse(await readFile(rebuildPathOf(root, course), 'utf8')); } catch { return null; }
}
/** Is a state kept? Looked at without reading it: it is a whole book. */
export const hasRebuild = (root, course) => (root ? stat(rebuildPathOf(root, course)).then(found => found.isFile(), () => false) : Promise.resolve(false));
/** Keeps the state before a rebuild. A failure here loses the undo (hasRebuild says so, the undo is refused), never a version and never the book, which was written first. */
async function keepRebuild(root, course, text) {
  const path = rebuildPathOf(root, course), temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await mkdir(join(root, 'book-history'), { recursive: true });
    await writeFile(temporary, `${text}\n`, 'utf8');
    await rename(temporary, path);
  } catch { await rm(temporary, { force: true }).catch(() => {}); }
}
/** Lets the kept state go (the rebuild was undone). */
export async function dropRebuild(root, course) {
  if (root) await rm(rebuildPathOf(root, course), { force: true });
}

/** Keeps the texts some writes replaced (`items`: [{ file, version, text, redo?, by? }], all of one moment `at`); nothing to keep, nothing written. */
export async function pushHistory(root, course, items) {
  const given = (items || []).filter(item => item && typeof item.text === 'string'), list = given.filter(item => item.file !== REBUILD_FILE);
  const rebuild = given.find(item => item.file === REBUILD_FILE);
  if (!root || !list.length) { if (root && rebuild) await keepRebuild(root, course, rebuild.text); return readHistory(root, course); }
  const at = new Date().toISOString(), entries = capHistory([...(await readHistory(root, course)), ...list.map(item => ({
    file: item.file, version: item.version, text: item.text, at,
    ...(item.by ? { by: item.by } : {}), ...(item.redo ? { redo: true } : {}),
  }))]);
  await writeHistory(root, course, entries);
  if (rebuild) await keepRebuild(root, course, rebuild.text);
  return entries;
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
  const entries = await readHistory(root, course), gone = [entry, ...also];
  const left = entries.filter(item => !gone.some(drop => item.file === drop.file && item.version === drop.version && item.at === drop.at && !item.redo === !drop.redo));
  if (left.length === entries.length) return entries;
  await writeHistory(root, course, left);
  return left;
}

/* The history travels with a portable backup (`export` / `restore` of lib/contexts/library/operations.js list what they carry, like the skeleton
   diagrams): `portableBookHistory: { format, files: [{ name, entries }] }`. A restore checks every file first, then writes them. */
export const HISTORY_BACKUP = 'study-book-history/v1';
const NAME = /^[0-9a-f]{32}\.json$/;
const SIDECAR_NAME = /^[0-9a-f]{32}(?:\.rebuild)?\.json$/;
const HISTORY_FOLDERS = ['book-history'];

/** Every course's history file under the library, for a backup ([] when there is none). */
export async function exportHistoryFiles(root) {
  if (!root) return [];
  const directory = await sidecarDirectory(root, HISTORY_FOLDERS);
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => { if (error?.code === 'ENOENT') return []; throw error; });
  const files = [];
  for (const name of entries.filter(item => item.isFile() && NAME.test(item.name)).map(item => item.name).sort()) {
    try { const data = JSON.parse(await readFile(join(directory, name), 'utf8')); if (Array.isArray(data.entries)) files.push({ name, course: data.course ?? null, entries: data.entries }); } catch { /* an unreadable file is left out */ }
  }
  return files;
}

/** The files of a backup's history section, checked; a section that is not readable is refused before anything is written. */
export function verifyHistoryBackup(section) {
  if (section?.format !== HISTORY_BACKUP || !Array.isArray(section.files)) throw new Error('Portable backup has an unreadable review book history section');
  const names = new Set();
  for (const file of section.files) {
    if (typeof file?.name !== 'string' || !NAME.test(file.name) || names.has(file.name)
      || !Array.isArray(file.entries) || file.entries.some(entry => typeof entry?.text !== 'string' || typeof entry?.file !== 'string'))
      throw new Error('Portable backup has an unreadable review book history file');
    names.add(file.name);
  }
  return section.files.map(file => ({ name: file.name, course: file.course ?? null, entries: capHistory(file.entries) }));
}

/** Restores exactly the checked history. Rebuild undo is local to the book that was just replaced. Answers how many files left the folder
    (`options.removedTo`, see replaceSidecarFiles). */
export async function restoreHistoryFiles(root, files = [], options) {
  if (!root) return 0;
  const replacements = files.map(({ name, course, entries }) => ({ name, text: `${JSON.stringify({ course, entries })}\n` }));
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
