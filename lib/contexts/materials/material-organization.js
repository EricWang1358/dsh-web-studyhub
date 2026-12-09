/* Folder assignments and ordered pins are independent optional settings keyed by the same material item.
   This read model serves the Materials list and its controls without loading the operations that write settings. */
import { courseScope } from '../../course-tree.js';
import { canonicalSourceItemKey } from './material-item-key.js';

export const FOLDERS_FIELD = 'materialFolders';
export const MAX_FOLDERS = 200;
export const MAX_FOLDER_NAME_CHARS = 80;
export const UNFILED_FOLDER = '';
export const UNASSIGNED_COURSE = '';

/** Trim and collapse internal whitespace of a folder name; non-strings become ''. */
export function normalizeFolderName(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim();
}

/** Read `{ folders, items }` defensively from a library settings object. */
export function readMaterialFolders(settings) {
  const raw = settings?.[FOLDERS_FIELD];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { folders: [], items: {} };
  const folders = [];
  const seen = new Set();
  if (Array.isArray(raw.folders)) {
    for (const entry of raw.folders) {
      const name = normalizeFolderName(entry);
      if (!name || name.length > MAX_FOLDER_NAME_CHARS || seen.has(name) || folders.length >= MAX_FOLDERS) continue;
      seen.add(name);
      folders.push(name);
    }
  }
  const items = {};
  if (raw.items && typeof raw.items === 'object' && !Array.isArray(raw.items)) {
    for (const [rawKey, value] of Object.entries(raw.items)) {
      if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
      const folder = normalizeFolderName(value);
      if (!folder || folder.length > MAX_FOLDER_NAME_CHARS) continue;
      if (!seen.has(folder)) {
        if (folders.length >= MAX_FOLDERS) continue;
        seen.add(folder);
        folders.push(folder);
      }
      const trimmed = rawKey.trim();
      const key = canonicalSourceItemKey(trimmed);
      if (key === trimmed || !(key in items)) items[key] = folder;
    }
  }
  return { folders, items };
}

export const materialFoldersView = settings => readMaterialFolders(settings);

export const folderOfItem = (materialFolders, key) => {
  if (!key || !materialFolders?.items) return UNFILED_FOLDER;
  const canonical = canonicalSourceItemKey(key);
  let value = materialFolders.items[canonical] ?? materialFolders.items[key];
  if (typeof value !== 'string') {
    for (const [storedKey, folder] of Object.entries(materialFolders.items)) {
      if (canonicalSourceItemKey(storedKey) === canonical && typeof folder === 'string') { value = folder; break; }
    }
  }
  return typeof value === 'string' ? value : UNFILED_FOLDER;
};

const titleCompare = (a, b, locale = 'zh-CN') =>
  String(a?.title ?? '').localeCompare(String(b?.title ?? ''), locale, { numeric: true });

/** Sort documents within a group: `'recent'` (newest createdAt first) or `'title'` (natural locale order). */
export function sortMaterials(items, { sort = 'recent', locale = 'zh-CN' } = {}) {
  const list = [...items];
  if (sort === 'title') {
    return list.sort((a, b) => titleCompare(a, b, locale) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }
  return list.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || titleCompare(a, b, locale));
}

const finalizeGroup = (key, rows, options) => ({
  key,
  rows: sortMaterials(rows, options),
  inferred: rows.length > 0 && rows.every(r => r.createdAtInferred),
  chars: rows.reduce((n, r) => n + (Number(r.chars) || 0), 0),
});

/** Group materials by primary course (`courses[0]`, or matching active course scope). Multi-course items appear once; unassigned items go last under `''`. */
export function groupMaterialsByCourse(items, { locale = 'zh-CN', sort = 'recent', scope = '*', known = [] } = {}) {
  const within = typeof scope === 'string' && scope !== '*' && scope !== '' ? courseScope(scope, known) : null;
  const buckets = new Map();
  for (const item of items) {
    const courses = Array.isArray(item.courses) ? item.courses : [];
    const matched = within ? courses.find(within) : null;
    const primary = matched || (courses[0] ? String(courses[0]) : UNASSIGNED_COURSE);
    if (!buckets.has(primary)) buckets.set(primary, []);
    buckets.get(primary).push(item);
  }
  return [...buckets.entries()]
    .sort(([a], [b]) => {
      if (a === UNASSIGNED_COURSE) return 1;
      if (b === UNASSIGNED_COURSE) return -1;
      return a.localeCompare(b, locale, { numeric: true });
    })
    .map(([key, rows]) => finalizeGroup(key, rows, { sort, locale }));
}

/** Group materials by lightweight folder. Empty folders appear when `includeEmpty` is true; unfiled items go last under `''`. */
export function groupMaterialsByFolder(items, materialFolders, { locale = 'zh-CN', sort = 'recent', includeEmpty = false } = {}) {
  const { folders, items: assigned } = readMaterialFolders({ materialFolders });
  const buckets = new Map();
  if (includeEmpty) {
    for (const folder of folders) buckets.set(folder, []);
  }
  for (const item of items) {
    const folder = assigned[canonicalSourceItemKey(item.key)] || assigned[item.key] || UNFILED_FOLDER;
    if (!buckets.has(folder)) buckets.set(folder, []);
    buckets.get(folder).push(item);
  }
  const order = new Map(folders.map((name, idx) => [name, idx]));
  return [...buckets.entries()]
    .sort(([a], [b]) => {
      if (a === UNFILED_FOLDER) return 1;
      if (b === UNFILED_FOLDER) return -1;
      const ai = order.get(a), bi = order.get(b);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return a.localeCompare(b, locale, { numeric: true });
    })
    .map(([key, rows]) => finalizeGroup(key, rows, { sort, locale }));
}

/** Flat single-group view (`mode === 'none'`). */
export function groupMaterialsFlat(items, { locale = 'zh-CN', sort = 'recent' } = {}) {
  if (!items.length) return [];
  return [finalizeGroup('all', items, { sort, locale })];
}

export const PINS_FIELD = 'materialPins';
/** A sanity bound on the stored list, not a goal: nobody pins this many, and the field is read on every snapshot. */
export const MAX_PINS = 200;

/** The pinned keys of a settings object: text only, no repeats, in order; nothing when the field is missing or malformed. */
export function pinnedKeys(settings) {
  const stored = settings?.[PINS_FIELD];
  if (!Array.isArray(stored)) return [];
  const seen = new Set();
  for (const key of stored) {
    if (typeof key === 'string' && key.trim() && seen.size < MAX_PINS) {
      seen.add(canonicalSourceItemKey(key.trim()));
    }
  }
  return [...seen];
}

/**
 * { pinned, rest } of the rows being listed: `pinned` in the learner's order, `rest` the others in their order. A key that matches no listed row
 * (the material is gone, archived, or outside the course shown) is skipped without a trace. With nothing to pin `rest` is `items` itself, so
 * the list is exactly what it was before pinning existed.
 */
export function splitPinned(items, pins) {
  if (!pins?.length) return { pinned: [], rest: items };
  const byKey = new Map();
  for (const item of items) {
    byKey.set(item.key, item);
    const canonical = canonicalSourceItemKey(item.key);
    if (!byKey.has(canonical)) byKey.set(canonical, item);
  }
  const pinned = [], seen = new Set();
  for (const key of pins) {
    const item = byKey.get(key) ?? byKey.get(canonicalSourceItemKey(key));
    if (item && !seen.has(item)) { seen.add(item); pinned.push(item); }
  }
  if (!pinned.length) return { pinned, rest: items };
  return { pinned, rest: items.filter(item => !seen.has(item)) };
}

/**
 * The source.pin.move request for one step of 上移 / 下移 / 置顶到最前, among the pinned rows that are SHOWN (`shown`: their keys in order; a pin
 * hidden by the course filter keeps its place and is never a neighbour). null when there is nothing to do.
 */
export function stepRequest(shown, key, step) {
  const at = shown.indexOf(key);
  if (at < 0) return null;
  if (step === 'front') return at === 0 ? null : { key, front: true };
  if (step === 'up') return at === 0 ? null : { key, before: shown[at - 1] };
  if (step === 'down') return at === shown.length - 1 ? null : { key, after: shown[at + 1] };
  return null;
}

/** The request for dragging `key` onto `target`: it takes the target's place, so it lands after it when it came from above and before it when from below. */
export function dropRequest(shown, key, target) {
  const from = shown.indexOf(key), to = shown.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  return from < to ? { key, after: target } : { key, before: target };
}
