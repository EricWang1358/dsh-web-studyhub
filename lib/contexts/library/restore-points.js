import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson, retryDenied } from '../../atomic-json.js';
import { canonicalPathKey } from '../../store-lock.js';
import { canHaveFileCode } from '../../runtime/atomic-file.js';
import { parseStoredJson } from '../../util.js';
import { isManifest, isStoredRecord } from '../../runtime/store-manifest.js';

export const DAILY_RESTORE_POINTS = 7;
export const WEEKLY_RESTORE_POINTS = 4;
export const RESTORE_POINT_RETENTION = Object.freeze({
  daily: DAILY_RESTORE_POINTS,
  weekly: WEEKLY_RESTORE_POINTS,
});
export const RESTORE_POINTS_DIR = 'restore-points';
export const RESTORE_POINT_FORMAT = 'study-restore-point/v1';

/** @typedef {import('../../runtime/store-manifest.js').StoredRecord} StoredRecord */
/** @typedef {{daily?: number, weekly?: number}} Retention */
/** @typedef {{id: string, date: string, tier: 'daily' | 'weekly'}} KeptPoint */
/** @typedef {{revision: number, courses: number, sources: number, decks: number, cards: number, attempts: number}} RestoreSummary */
/** @typedef {{id: string, date: string, fileBytes: number, createdAt: string | null, updatedAt: string | null, manifest: LibraryManifest}} PointFile */
/** @typedef {{status: 'ignored'} | {status: 'missing', id: string} | {status: 'unreadable' | 'corrupt', id: string, error: unknown}
 *    | {status: 'ok', point: PointFile & {rawSummary: unknown}}} PointRead */
/** @typedef {{status: 'missing' | 'unreadable' | 'corrupt' | 'ok', points: (PointFile & {summary: RestoreSummary})[],
 *    unreadable: {id: string | null, error: unknown}[], corrupt: {id: string, error: unknown}[]}} PointScan */
/** @typedef {{
 *   readDir?: (path: string) => PromiseLike<string[]>,
 *   read?: (path: string, encoding: 'utf8') => PromiseLike<string>,
 *   statFile?: (path: string) => PromiseLike<{size: number}>
 * }} PointFs */

/** @type {ReadonlySet<string>} */
const EMPTY_SET = Object.freeze(new Set());
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;

/** @type {Map<string, Set<string>>} */
const lastProtectedByRoot = new Map();
/** @type {Map<string, Set<string>>} */
const pendingReleasedByRoot = new Map();

/** @param {unknown} error */
const isMissingFile = error => canHaveFileCode(error) && error.code === 'ENOENT';

/** @param {unknown} value @returns {value is number} */
const integer = value => typeof value === 'number' && Number.isSafeInteger(value);

/** @param {number | string | Date} [value] */
export function localDayKey(value = Date.now()) {
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** @param {unknown} day */
export function dayIndex(day) {
  if (typeof day !== 'string') return null;
  const match = DAY_RE.exec(day);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const utc = Date.UTC(year, month - 1, date);
  const check = new Date(utc);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return null;
  return Math.floor(utc / 86_400_000);
}

/** @param {unknown} id @returns {id is string} */
export const validRestorePointId = (id) => dayIndex(id) !== null;

/** Monday-anchored calendar week index (1970-01-01 was Thursday = offset +3). @param {string} day */
const weekBucket = (day) => {
  const idx = dayIndex(day);
  return idx === null ? null : Math.floor((idx + 3) / 7);
};

/**
 * Partition `YYYY-MM-DD` restore point dates into up to `daily` newest daily points
 * plus up to `weekly` older weekly points (newest point per calendar week), returning
 * `{ kept: [{ id, date, tier }], pruned: string[] }`.
 * @param {readonly unknown[] | null | undefined} days @param {Retention | null} [retention]
 * @returns {{kept: KeptPoint[], pruned: string[]}}
 */
export function selectRetainedRestorePoints(days, retention = RESTORE_POINT_RETENTION) {
  const dailyCap = typeof retention?.daily === 'number' && Number.isInteger(retention.daily) && retention.daily >= 0 ? retention.daily : DAILY_RESTORE_POINTS;
  const weeklyCap = typeof retention?.weekly === 'number' && Number.isInteger(retention.weekly) && retention.weekly >= 0 ? retention.weekly : WEEKLY_RESTORE_POINTS;
  const unique = [...new Set((days || []).filter(validRestorePointId))].sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  /** @type {KeptPoint[]} */
  const daily = unique.slice(0, dailyCap).map((id) => ({ id, date: id, tier: 'daily' }));
  const older = unique.slice(dailyCap);
  /** @type {KeptPoint[]} */
  const weekly = [];
  const pruned = [];
  const seenWeeks = new Set();
  for (const id of older) {
    const bucket = weekBucket(id);
    if (bucket !== null && !seenWeeks.has(bucket) && seenWeeks.size < weeklyCap) {
      seenWeeks.add(bucket);
      weekly.push({ id, date: id, tier: 'weekly' });
    } else {
      pruned.push(id);
    }
  }
  return { kept: [...daily, ...weekly], pruned };
}

/** @param {unknown} manifest */
export function shardNamesOfManifest(manifest) {
  if (!isStoredRecord(manifest) || !isStoredRecord(manifest.shards)) return [];
  /** @type {unknown[]} */
  const entries = Object.values(manifest.shards).flatMap((value) => (Array.isArray(value) ? value : [value]));
  return entries.filter(/** @returns {entry is string} */ (entry) => typeof entry === 'string' && entry.length > 0);
}

/** @param {StoredRecord | null | undefined} state @param {LibraryManifest | null} [manifest] @returns {RestoreSummary} */
export function summarizeRestoreState(state, manifest = null) {
  /** @type {readonly unknown[] | null} */
  const decks = Array.isArray(state?.decks) ? state.decks : null;
  /** @param {string} field */
  const shardCount = (field) => {
    const shards = manifest?.shards?.[field];
    return Array.isArray(shards) ? shards.length : 0;
  };
  return {
    revision: integer(state?.revision) ? state.revision : (integer(manifest?.revision) ? manifest.revision : 0),
    courses: Array.isArray(state?.courses) ? state.courses.length : shardCount('courses'),
    sources: Array.isArray(state?.sources) ? state.sources.length : shardCount('sources'),
    decks: decks ? decks.length : shardCount('decks'),
    cards: decks ? decks.reduce(/** @param {number} sum @param {unknown} deck */ (sum, deck) => sum + (isStoredRecord(deck) && Array.isArray(deck.cards) ? deck.cards.length : 0), 0) : 0,
    attempts: Array.isArray(state?.attempts) ? state.attempts.length : 0,
  };
}

/** @typedef {import('../../runtime/store-manifest.js').LibraryManifest} LibraryManifest */
/** @typedef {Record<string, unknown> & {manifest: LibraryManifest}} RestorePointPayload */

/** @param {unknown} parsed @returns {parsed is RestorePointPayload} */
const isValidRestorePointPayload = parsed =>
  isStoredRecord(parsed) && parsed.format === RESTORE_POINT_FORMAT
  && isManifest(parsed.manifest) && !Array.isArray(parsed.manifest.shards);

/** @param {string} dir @param {string} fileName @param {PointFs} [fs] @returns {Promise<PointRead>} */
async function readPointFile(dir, fileName, { read = readFile, statFile = stat } = {}) {
  const match = FILE_RE.exec(fileName);
  if (!match) return { status: 'ignored' };
  const id = match[1];
  if (!validRestorePointId(id)) return { status: 'ignored' };
  const fullPath = join(dir, fileName);
  let raw;
  let info;
  try {
    [raw, info] = await retryDenied(() => Promise.all([read(fullPath, 'utf8'), statFile(fullPath)]));
  } catch (error) {
    if (isMissingFile(error)) return { status: 'missing', id };
    return { status: 'unreadable', id, error };
  }
  let parsed;
  try {
    parsed = parseStoredJson(raw);
  } catch (error) {
    return { status: 'corrupt', id, error };
  }
  if (!isValidRestorePointPayload(parsed)) {
    return { status: 'corrupt', id, error: new Error('Invalid restore point format') };
  }
  return {
    status: 'ok',
    point: {
      id,
      date: id,
      fileBytes: info.size,
      createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      rawSummary: parsed.summary && typeof parsed.summary === 'object' ? parsed.summary : null,
      manifest: parsed.manifest,
    },
  };
}

/** @param {unknown} stored @param {LibraryManifest} manifest @returns {RestoreSummary} */
function normalizeStoredSummary(stored, manifest) {
  const fallback = summarizeRestoreState(null, manifest);
  if (!isStoredRecord(stored)) return fallback;
  /** @param {unknown} val @param {number} alt */
  const int = (val, alt) => (integer(val) && val >= 0 ? val : alt);
  return {
    revision: int(stored.revision, fallback.revision),
    courses: int(stored.courses, fallback.courses),
    sources: int(stored.sources, fallback.sources),
    decks: int(stored.decks, fallback.decks),
    cards: int(stored.cards, fallback.cards),
    attempts: int(stored.attempts, fallback.attempts),
  };
}

/** @param {string} root @param {PointFs} [fs] @returns {Promise<PointScan>} */
async function loadAllPoints(root, { readDir = readdir, read = readFile, statFile = stat } = {}) {
  const dir = join(root, RESTORE_POINTS_DIR);
  let names;
  try {
    names = await retryDenied(() => readDir(dir));
  } catch (error) {
    if (isMissingFile(error)) return { status: 'missing', points: [], unreadable: [], corrupt: [] };
    return { status: 'unreadable', points: [], unreadable: [{ id: null, error }], corrupt: [] };
  }
  const results = await Promise.all(names.map((name) => readPointFile(dir, name, { read, statFile })));
  const points = [];
  const unreadable = [];
  const corrupt = [];
  for (const res of results) {
    if (res.status === 'ok') {
      points.push({
        ...res.point,
        summary: normalizeStoredSummary(res.point.rawSummary, res.point.manifest),
      });
    } else if (res.status === 'unreadable') {
      unreadable.push({ id: res.id, error: res.error });
    } else if (res.status === 'corrupt') {
      corrupt.push({ id: res.id, error: res.error });
    }
  }
  return {
    status: unreadable.length > 0 ? 'unreadable' : corrupt.length > 0 ? 'corrupt' : 'ok',
    points,
    unreadable,
    corrupt,
  };
}

/**
 * Record or refresh a daily sharded-manifest restore point for `day` (`YYYY-MM-DD`)
 * inside `<root>/restore-points/` and prune automatic restore points to `7 daily + 4 weekly`.
 * Must be called while holding `withStoreLock(root, ...)`, BEFORE `Store.collect` runs.
 * @param {string} root
 * @param {{day?: unknown, manifest?: LibraryManifest | null, state?: StoredRecord | null,
 *    now?: number | (() => number), retention?: Retention | null}} [options]
 */
export async function recordDailyRestorePoint(root, { day, manifest, state = null, now = Date.now, retention = RESTORE_POINT_RETENTION } = {}) {
  if (!root || !validRestorePointId(day) || manifest?.format !== 'study-sharded' || !manifest.shards) {
    return { written: false, pruned: [] };
  }
  const dir = join(root, RESTORE_POINTS_DIR);
  await mkdir(dir, { recursive: true });
  const loaded = await loadAllPoints(root);
  if (
    (loaded.status === 'unreadable' && loaded.unreadable.some((item) => item.id === null || item.id === day))
    || loaded.corrupt.some((item) => item.id === day)
  ) {
    return { written: false, pruned: [] };
  }
  const existingPoints = loaded.points;
  const byId = new Map(existingPoints.map((point) => [point.id, point]));
  const current = byId.get(day);
  const nextRevision = integer(manifest.revision) ? manifest.revision : 0;
  const nowIso = new Date(typeof now === 'function' ? now() : now).toISOString();

  let written = false;
  if (!current || nextRevision > (current.summary?.revision ?? -1)) {
    const payload = {
      format: RESTORE_POINT_FORMAT,
      id: day,
      date: day,
      createdAt: current?.createdAt || nowIso,
      updatedAt: nowIso,
      summary: summarizeRestoreState(state, manifest),
      manifest,
    };
    const target = join(dir, `${day}.json`);
    await atomicJson(target, payload, { space: 2, trailingNewline: true, sync: true });
    written = true;
    byId.set(day, {
      id: day,
      date: day,
      fileBytes: 0,
      createdAt: payload.createdAt,
      updatedAt: payload.updatedAt,
      summary: payload.summary,
      manifest,
    });
  }

  const rootKey = canonicalPathKey(root);
  const { kept, pruned } = selectRetainedRestorePoints([...byId.keys()], retention);
  if (pruned.length) {
    let released = pendingReleasedByRoot.get(rootKey);
    if (!released) pendingReleasedByRoot.set(rootKey, (released = new Set()));
    for (const id of pruned) {
      const point = byId.get(id);
      if (point) for (const shard of shardNamesOfManifest(point.manifest)) released.add(shard);
    }
    await Promise.all(pruned.map((id) => rm(join(dir, `${id}.json`), { force: true }).catch(() => {})));
  }
  return { written, kept: kept.map((item) => item.id), pruned };
}

/**
 * Read active restore points under `<root>/restore-points/` (inside `withStoreLock`)
 * and return `{ protectedShards, releasedShards, skipCollect }` for `Store.collect`.
 * Fails closed (`skipCollect: true`) without clearing tracked protection state when
 * the directory or any restore-point file is unreadable or corrupt.
 * @param {string} root @param {PointFs} [fsOps]
 */
export async function protectedRestorePointShards(root, fsOps) {
  const rootKey = canonicalPathKey(root);
  const loaded = await loadAllPoints(root, fsOps);
  if (loaded.status === 'unreadable' || loaded.status === 'corrupt') {
    return { protectedShards: EMPTY_SET, releasedShards: EMPTY_SET, skipCollect: true };
  }

  const pending = pendingReleasedByRoot.get(rootKey);
  pendingReleasedByRoot.delete(rootKey);
  const previous = lastProtectedByRoot.get(rootKey);
  const points = loaded.points;

  if (points.length === 0) {
    lastProtectedByRoot.delete(rootKey);
    if (!pending?.size && !previous?.size) return { protectedShards: EMPTY_SET, releasedShards: EMPTY_SET, skipCollect: false };
    return { protectedShards: EMPTY_SET, releasedShards: new Set([...(pending || []), ...(previous || [])]), skipCollect: false };
  }

  /** @type {Set<string>} */
  const protectedShards = new Set();
  for (const point of points) {
    for (const shard of shardNamesOfManifest(point.manifest)) protectedShards.add(shard);
  }
  /** @type {Set<string>} */
  const releasedShards = new Set();
  if (pending) {
    for (const shard of pending) if (!protectedShards.has(shard)) releasedShards.add(shard);
  }
  if (previous) {
    for (const shard of previous) if (!protectedShards.has(shard)) releasedShards.add(shard);
  }
  lastProtectedByRoot.set(rootKey, protectedShards);
  return { protectedShards, releasedShards, skipCollect: false };
}

/** @param {string} root @param {unknown} id */
export async function readRestorePointManifest(root, id) {
  if (!validRestorePointId(id)) {
    throw Object.assign(new Error('无效的恢复点日期'), { code: 'invalid-restore-point' });
  }
  const fullPath = join(root, RESTORE_POINTS_DIR, `${id}.json`);
  let raw;
  try {
    raw = await retryDenied(() => readFile(fullPath, 'utf8'));
  } catch (error) {
    if (isMissingFile(error)) {
      throw Object.assign(new Error('这个恢复点已经不在了，请刷新后重新选择'), { code: 'restore-point-missing' });
    }
    throw error;
  }
  let parsed;
  try {
    parsed = parseStoredJson(raw);
  } catch {
    throw Object.assign(new Error('恢复点文件已损坏，当前学习库保持不变'), { code: 'restore-point-corrupt' });
  }
  if (!isValidRestorePointPayload(parsed)) {
    throw Object.assign(new Error('恢复点格式无效，当前学习库保持不变'), { code: 'restore-point-corrupt' });
  }
  return {
    id,
    date: id,
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : null,
    updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    summary: normalizeStoredSummary(parsed.summary, parsed.manifest),
    manifest: parsed.manifest,
  };
}

/** @param {string} root @param {{liveManifest?: unknown, retention?: Retention | null}} [options] */
export async function listRestorePoints(root, { liveManifest = null, retention = RESTORE_POINT_RETENTION } = {}) {
  if (!root) return { retention, totalExtraBytes: 0, points: [] };
  const loaded = await loadAllPoints(root);
  if (loaded.points.length === 0) return { retention, totalExtraBytes: 0, points: [] };

  let currentManifest = liveManifest;
  if (!currentManifest) {
    try {
      const parsed = parseStoredJson(await readFile(join(root, 'study-workspace.json'), 'utf8'));
      if (isManifest(parsed)) currentManifest = parsed;
    } catch {
      currentManifest = null;
    }
  }
  const liveShards = new Set(shardNamesOfManifest(currentManifest));
  const byId = new Map(loaded.points.map((point) => [point.id, point]));
  const { kept } = selectRetainedRestorePoints([...byId.keys()], retention);

  const shardRoot = join(root, 'shards');
  /** @type {Set<string>} */
  const uniqueExtraShards = new Set();
  /** @type {Map<string, Set<string>>} */
  const pointExtraShards = new Map();
  for (const { id } of kept) {
    const point = byId.get(id);
    if (!point) continue;
    const extra = new Set();
    for (const shard of shardNamesOfManifest(point.manifest)) {
      if (!liveShards.has(shard)) {
        extra.add(shard);
        uniqueExtraShards.add(shard);
      }
    }
    pointExtraShards.set(id, extra);
  }

  /** @type {Map<string, number>} */
  const shardSizes = new Map();
  await Promise.all([...uniqueExtraShards].map(async (shard) => {
    const info = await stat(join(shardRoot, shard)).catch(() => null);
    shardSizes.set(shard, info?.isFile() ? info.size : 0);
  }));

  let manifestBytesTotal = 0;
  const points = kept.flatMap(({ id, tier }) => {
    const point = byId.get(id);
    if (!point) return [];
    const extra = pointExtraShards.get(id) || EMPTY_SET;
    let shardBytes = 0;
    for (const shard of extra) shardBytes += shardSizes.get(shard) || 0;
    manifestBytesTotal += point.fileBytes || 0;
    return [{
      id: point.id,
      date: point.date,
      tier,
      createdAt: point.createdAt,
      updatedAt: point.updatedAt,
      summary: point.summary,
      extraBytes: (point.fileBytes || 0) + shardBytes,
    }];
  });

  let uniqueExtraShardBytes = 0;
  for (const bytes of shardSizes.values()) uniqueExtraShardBytes += bytes;

  return {
    retention,
    totalExtraBytes: manifestBytesTotal + uniqueExtraShardBytes,
    points,
  };
}
