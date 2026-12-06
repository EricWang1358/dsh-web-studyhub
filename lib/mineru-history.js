import { lstat, readFile, readdir, rm, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { atomicWrite } from './mineru-job.js';
import { plainReason, REASON_LIMIT } from './plain-reason.js';
import { parseJsonObject, retryDenied, serializeJsonFile } from './shared/atomic-json.js';

export { plainReason };

/* The conversion history: one small durable record per MinerU conversion (cloud or local), written when the conversion starts and
   updated as it progresses, so "what was converted, when, how, how long it took and where the result went" survives the job card
   being dismissed and the app being restarted.

   It is a job-like record, so it lives where the library keeps its other job records (<library>/conversion-history/<job id>.json,
   like <library>/audio-batches/), never in the DSH home's study/tmp (which is cleaned) and never in the library's exported state.
   A record names the file, the counts, the route, the times, the status and the reason; it never holds document text, the token,
   a temporary path or a folder. The one path it may hold is the learner's OWN file, when they gave a path (not an upload): `sourcePath`
   with its `sourceHash`, so the original of a converted book can be attached by reference (lib/contexts/materials/original-conversion.js);
   the list the panel reads leaves both out. Deleting a record never deletes the imported document.

   Fail-closed persistence: corrupt, unreadable, and newer-version (`version > 1`) records are never overwritten or deleted.
   Retention: the latest 50 records and everything younger than 90 days, whichever is more, pruned whenever one is written. */

export const HISTORY = Object.freeze({ keepLatest: 50, keepMs: 90 * 24 * 60 * 60_000, maxReason: REASON_LIMIT, folder: 'conversion-history' });
export const STATUSES = Object.freeze(['running', 'complete', 'failed', 'cancelled', 'interrupted', 'held']);
export const RECORD_VERSION = 1;
// `held`: converted, and waiting for the learner before the import (导入前先让我改); the next attempt of the same id opens the record again.
const FINISHED = ['complete', 'failed', 'cancelled', 'held'];
const ID = /^[\w-]{8,64}$/;
const FILE_NAME = /^([\w-]{8,64})\.json$/;

export const historyDir = root => join(root, HISTORY.folder);
const fileOf = (root, id) => join(historyDir(root), `${checkId(id)}.json`);
function checkId(id) {
  if (!ID.test(String(id))) throw new Error('无效的转换任务');
  return String(id);
}

/* ---------- structured fail-closed errors ---------- */

const errText = error => (error instanceof Error ? error.message : String(error));
const unreadableError = (file, cause) => {
  const detail = cause?.code ?? errText(cause);
  return Object.assign(
    new Error(`${basename(file)} 暂时读不了，为免丢失没有修改它（${detail}） / Existing ${basename(file)} could not be read (${detail}); refusing to modify it`),
    { code: 'mineru-history-unreadable', path: file, cause },
  );
};
const corruptError = (file, cause) => {
  const detail = errText(cause);
  return Object.assign(
    new Error(`${basename(file)} 内容已损坏，为免丢失没有修改它（${detail}） / Corrupt conversion history record ${basename(file)} (${detail}); refusing to modify it`),
    { code: 'mineru-history-corrupt', path: file, cause },
  );
};
const unsupportedVersionError = (file, version) => Object.assign(
  new Error(`${basename(file)} 由更新的版本写入（${String(version)}，当前版本读 ${RECORD_VERSION}），为免丢失没有修改它；请升级后再用 / Existing ${basename(file)} was written by a newer version (${String(version)}; this one reads ${RECORD_VERSION}); refusing to modify it`),
  { code: 'mineru-history-unsupported-version', path: file, version },
);

/* ---------- plain text only ---------- */

const whole = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const short = (value, length) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, length) : undefined);
const WINDOW_STATES = ['done', 'failed', 'planned', 'running', 'cancelled'];
const stamp = value => { const time = typeof value === 'number' ? value : Date.parse(value); return Number.isFinite(time) ? new Date(time).toISOString() : undefined; };
const nameOf = value => String(value ?? '').split(/[\\/]/).pop().slice(0, 240);
const clean = object => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

/** What ran the conversion, as plain facts: never a folder or a path (they are in the live card only), never a token. */
function environmentOf(env) {
  if (!env || typeof env !== 'object') return undefined;
  const windows = env.windows && typeof env.windows === 'object'
    ? clean({ kind: ['fixed', 'adaptive'].includes(env.windows.kind) ? env.windows.kind : undefined, pages: whole(env.windows.pages), firstPages: whole(env.windows.firstPages),
      targetSeconds: whole(env.windows.targetSeconds), minPages: whole(env.windows.minPages), maxPages: whole(env.windows.maxPages) }) : undefined;
  return clean({ kind: env.kind === 'local' ? 'local' : 'cloud', mineruVersion: short(env.mineruVersion, 40), tier: short(env.tier, 20), model: short(env.model, 120), device: short(env.device, 40),
    endpoint: short(env.endpoint, 160), modelVersion: short(env.modelVersion, 20), language: short(env.language, 10), maxPages: whole(env.maxPages), maxBytes: whole(env.maxBytes), bookBytes: whole(env.bookBytes),
    windows: windows && Object.keys(windows).length ? windows : undefined });
}
/** How the book was cut: a fixed window size, chunks of at most so many pages and bytes, or (later) an adaptive plan with its own numbers. */
function planOf(plan) {
  if (!plan || typeof plan !== 'object' || !['fixed', 'adaptive', 'chunks'].includes(plan.kind)) return undefined;
  return clean({ kind: plan.kind, windowPages: whole(plan.windowPages), firstPages: whole(plan.firstPages), targetSeconds: whole(plan.targetSeconds), minPages: whole(plan.minPages), maxPages: whole(plan.maxPages),
    maxBytes: whole(plan.maxBytes), rampPages: Array.isArray(plan.rampPages) ? plan.rampPages.slice(0, 10).filter(item => whole(item) !== undefined) : undefined,
    secondsPerPage: Number.isFinite(plan.secondsPerPage) && plan.secondsPerPage >= 0 ? Math.round(plan.secondsPerPage * 100) / 100 : undefined });
}
/** Every piece of the book: its pages and its state, and how long it took when that was measured. Boundaries are data, whatever planned them. */
function windowsOf(windows) {
  if (!Array.isArray(windows)) return undefined;
  const kept = [];
  for (const item of windows.slice(0, 400)) {
    const start = whole(item?.start), end = whole(item?.end);
    if (!start || !end || end < start) continue;
    kept.push(clean({ start, end, pages: whole(item.pages), seconds: Number.isFinite(item.seconds) && item.seconds >= 0 ? Math.round(item.seconds * 10) / 10 : undefined,
      state: WINDOW_STATES.includes(item.state) ? item.state : undefined }));
  }
  return kept;
}

function failureOf(failure) {
  if (!failure || typeof failure !== 'object') return undefined;
  return clean({ stage: /^[a-z-]{1,20}$/.test(failure.stage) ? failure.stage : undefined, piece: whole(failure.piece) || undefined,
    reason: plainReason(failure.reason), code: /^[\w.-]{1,40}$/.test(failure.code) ? failure.code : undefined });
}

/** Only these fields are ever written, whatever a caller passes in. */
function shape(record) {
  return clean({ version: RECORD_VERSION, id: record.id, filename: nameOf(record.filename), bytes: whole(record.bytes), pages: whole(record.pages), pieces: whole(record.pieces),
    converter: record.converter === 'marker' ? 'marker' : 'mineru', route: record.route === 'local' ? 'local' : 'cloud', tier: record.route === 'local' && /^[\w-]{1,20}$/.test(record.tier) ? record.tier : undefined,
    status: record.status, phase: /^[a-z-]{1,20}$/.test(record.phase) ? record.phase : undefined, piece: whole(record.piece) || undefined,
    pagesDone: whole(record.pagesDone), attempts: whole(record.attempts), elapsedMs: whole(record.elapsedMs),
    startedAt: stamp(record.startedAt), attemptStartedAt: stamp(record.attemptStartedAt), updatedAt: stamp(record.updatedAt), finishedAt: stamp(record.finishedAt),
    failure: failureOf(record.failure), documentId: typeof record.documentId === 'string' ? record.documentId.slice(0, 200) : undefined,
    title: typeof record.title === 'string' ? record.title.slice(0, 240) : undefined, importedPages: whole(record.importedPages), skippedPages: whole(record.skippedPages),
    sourcePath: typeof record.sourcePath === 'string' && isAbsolute(record.sourcePath) ? record.sourcePath.slice(0, 1024) : undefined,
    sourceHash: /^[a-f0-9]{64}$/.test(record.sourceHash || '') ? record.sourceHash : undefined,
    env: environmentOf(record.env), plan: planOf(record.plan), windows: windowsOf(record.windows) });
}

/* ---------- reading, inspecting, and serialized atomic writing ---------- */

const retryOptsOf = ({ wait, tries } = {}) => ({ ...(wait ? { wait } : {}), ...(tries !== undefined ? { tries } : {}) });
const serialRoot = (root, work) => serializeJsonFile(historyDir(root), work);
const serialRecord = (root, id, work) => serialRoot(root, () => serializeJsonFile(fileOf(root, id), work));

// On Windows, reading beneath a regular file yields ENOENT instead of ENOTDIR.
// Check ancestors only on ENOENT (zero extra syscalls on the hot path) so non-directory parents fail closed on every OS.
async function assertHistoryParentDir(file, { fsOps, wait, tries } = {}) {
  const statFn = fsOps?.stat ?? stat;
  const lstatFn = fsOps?.lstat ?? lstat;
  const retryOpts = retryOptsOf({ wait, tries });
  let current = dirname(file);
  for (;;) {
    try {
      const info = await retryDenied(() => statFn(current), retryOpts);
      if (!info.isDirectory()) throw Object.assign(new Error(`Expected directory at ${current}`), { code: 'ENOTDIR' });
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const link = await retryDenied(() => lstatFn(current), retryOpts).catch(linkError => {
        if (linkError?.code === 'ENOENT') return null;
        throw linkError;
      });
      if (link && !link.isDirectory()) throw Object.assign(new Error(`Expected directory at ${current}`), { code: 'ENOTDIR' });
      const parent = dirname(current);
      if (parent === current) return;
      current = parent;
    }
  }
}

/**
 * Inspect a single conversion history record without mutating it.
 * Distinguishes `missing`, `ok`, `unsupported-version` (`version > 1`), `corrupt`, and `unreadable`.
 */
export async function inspectRecord(root, id, { fsOps, wait, tries } = {}) {
  const checkedId = checkId(id);
  const file = fileOf(root, checkedId);
  const readFileFn = fsOps?.readFile ?? readFile;
  const retryOpts = retryOptsOf({ wait, tries });
  let raw;
  try {
    raw = await retryDenied(() => readFileFn(file, 'utf8'), retryOpts);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      try {
        await assertHistoryParentDir(file, { fsOps, wait, tries });
        return { status: 'missing', file };
      } catch (dirError) {
        return { status: 'unreadable', file, error: unreadableError(file, dirError) };
      }
    }
    return { status: 'unreadable', file, error: unreadableError(file, error) };
  }
  let parsed;
  try {
    parsed = parseJsonObject(raw);
  } catch (error) {
    return { status: 'corrupt', file, error: corruptError(file, error) };
  }
  if (typeof parsed.version === 'number' && Number.isFinite(parsed.version) && parsed.version > RECORD_VERSION) {
    return { status: 'unsupported-version', file, version: parsed.version, error: unsupportedVersionError(file, parsed.version) };
  }
  if (parsed.id !== checkedId || parsed.version !== RECORD_VERSION || !STATUSES.includes(parsed.status)) {
    return { status: 'corrupt', file, error: corruptError(file, new Error('Invalid conversion history record shape')) };
  }
  return { status: 'ok', file, record: { ...parsed, converter: parsed.converter === 'marker' ? 'marker' : 'mineru' } };
}

/** Read one conversion history record: returns `null` only on `ENOENT`, and fails closed on corrupt, unreadable, or newer-version files. */
export async function readRecord(root, id, options) {
  const inspected = await inspectRecord(root, id, options);
  if (inspected.status === 'missing') return null;
  if (inspected.status === 'ok') return inspected.record;
  throw inspected.error;
}

async function writeRecord(root, record, options) {
  const { wait, tries } = options || {};
  await atomicWrite(fileOf(root, record.id), JSON.stringify(shape(record)), { sync: true, ensureDir: true, ...retryOptsOf({ wait, tries }) });
}
const startedOf = record => Date.parse(record.startedAt) || 0;
const newestFirst = (a, b) => startedOf(b) - startedOf(a) || (a.id < b.id ? 1 : -1);

async function readHistoryNames(root, { fsOps, wait, tries } = {}) {
  const dir = historyDir(root);
  const readdirFn = fsOps?.readdir ?? readdir;
  const retryOpts = retryOptsOf({ wait, tries });
  try {
    return await retryDenied(() => readdirFn(dir), retryOpts);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      try {
        await assertHistoryParentDir(join(dir, 'probe.json'), { fsOps, wait, tries });
        return [];
      } catch (dirError) {
        throw unreadableError(dir, dirError);
      }
    }
    throw unreadableError(dir, error);
  }
}

/** Every record ID currently present in the history folder (healthy, corrupt, unreadable, or newer-version), without reading file contents. */
export async function listRecordIds(root, options) {
  const ids = [];
  for (const name of await readHistoryNames(root, options)) {
    const match = FILE_NAME.exec(name);
    if (match) ids.push(match[1]);
  }
  return ids;
}

async function readRecordsByIds(root, ids, options) {
  const found = [];
  for (const id of ids) {
    const inspected = await inspectRecord(root, id, options);
    if (inspected.status === 'ok') found.push(inspected.record);
  }
  return found.sort(newestFirst);
}

async function readAll(root, options) {
  return readRecordsByIds(root, await listRecordIds(root, options), options);
}

/** Every healthy v1 record of the library, newest first. Damaged, foreign, unreadable, or newer-version files are skipped without touching them. */
export const listRecords = (root, options) => readAll(root, options);

async function pruneNow(root, { now = Date.now, keep = [], fsOps, wait, tries } = {}) {
  const io = { fsOps, wait, tries };
  const ids = await listRecordIds(root, io);
  if (ids.length <= HISTORY.keepLatest) return { removed: 0 };
  const time = now(), protectedIds = new Set(keep);
  const rmFn = fsOps?.rm ?? rm;
  const retryOpts = retryOptsOf({ wait, tries });
  let removed = 0;
  for (const [index, record] of (await readRecordsByIds(root, ids, io)).entries()) {
    if (index < HISTORY.keepLatest || protectedIds.has(record.id) || time - startedOf(record) < HISTORY.keepMs) continue;
    await retryDenied(() => rmFn(fileOf(root, record.id), { force: true }), retryOpts);
    removed++;
  }
  return { removed };
}
/** Drop what retention no longer keeps (`keep`: ids that must stay, e.g. conversions that are running). Also done on every write. */
export const pruneRecords = (root, options) => serialRoot(root, () => pruneNow(root, options));

/* ---------- the life of a record ---------- */

/**
 * A conversion starts (or, for the same job id, starts another attempt after a failure, a restart or "接着做": the record stays,
 * its start time stays, the working time adds up). Fails closed if the existing file is corrupt, unreadable, or a newer version.
 */
export async function openRecord(root, input, { now = Date.now, fsOps, wait, tries } = {}) {
  const id = checkId(input?.id);
  const io = { fsOps, wait, tries };
  return serialRoot(root, async () => {
    const saved = await serializeJsonFile(fileOf(root, id), async () => {
      const previous = await readRecord(root, id, io);
      const at = stamp(now());
      const base = previous ? { ...previous, attempts: (previous.attempts || 1) + 1 } : { startedAt: stamp(input.startedAt) ?? at, attempts: 1, elapsedMs: 0, pagesDone: 0 };
      const record = { ...base, id, status: 'running', phase: input.phase || 'split', attemptStartedAt: at, updatedAt: at,
        filename: input.filename ?? base.filename, bytes: input.bytes ?? base.bytes, pages: input.pages ?? base.pages, pieces: input.pieces ?? base.pieces,
        converter: input.converter ?? base.converter ?? 'mineru', route: input.route ?? base.route, tier: input.tier ?? base.tier, title: input.title ?? base.title, pagesDone: input.pagesDone ?? base.pagesDone,
        env: input.env ?? base.env, plan: input.plan ?? base.plan, windows: input.windows ?? base.windows, sourcePath: input.sourcePath ?? base.sourcePath, sourceHash: input.sourceHash ?? base.sourceHash,
        finishedAt: undefined, failure: undefined, piece: undefined };
      await writeRecord(root, record, io);
      return shape(record);
    });
    await pruneNow(root, { now, keep: [id], ...io });
    return saved;
  });
}

/** Progress of a running conversion: the phase, the piece it is on, the pages done, and (once the book is saved) the document it became. A missing record is not invented; corrupt/unreadable/newer-version records fail closed. */
export async function updateRecord(root, id, patch = {}, { now = Date.now, fsOps, wait, tries } = {}) {
  const checkedId = checkId(id);
  const io = { fsOps, wait, tries };
  return serialRecord(root, checkedId, async () => {
    const record = await readRecord(root, checkedId, io);
    if (!record) return null;
    const next = { ...record, ...clean({ phase: patch.phase, piece: patch.piece, pagesDone: patch.pagesDone, pieces: patch.pieces, windows: patch.windows, documentId: patch.documentId }), updatedAt: stamp(now()) };
    await writeRecord(root, next, io);
    return shape(next);
  });
}

/**
 * The end of an attempt: `status` is complete, failed or cancelled. `complete` is only for a document that really was imported (the caller
 * passes documentId, title and the counts); a failure carries { stage, piece, reason }. The time of this attempt is added to the working time.
 * `interrupted` (the app was shut down under it) records no end and adds no time: nobody measured it. Fails closed on corrupt/unreadable/newer-version files.
 */
export async function closeRecord(root, id, outcome = {}, { now = Date.now, fsOps, wait, tries } = {}) {
  if (![...FINISHED, 'interrupted'].includes(outcome.status)) throw new Error(`status 只能是 ${FINISHED.join('、')}`);
  const checkedId = checkId(id);
  const io = { fsOps, wait, tries };
  return serialRoot(root, async () => {
    const saved = await serializeJsonFile(fileOf(root, checkedId), async () => {
      const record = await readRecord(root, checkedId, io);
      if (!record) return null;
      if (outcome.status === 'interrupted') {
        const next = { ...record, status: 'interrupted', updatedAt: stamp(now()), pagesDone: outcome.pagesDone ?? record.pagesDone, failure: outcome.failure };
        await writeRecord(root, next, io);
        return shape(next);
      }
      const time = now(), began = Date.parse(record.attemptStartedAt);
      const next = { ...record, status: outcome.status, finishedAt: stamp(time), updatedAt: stamp(time),
        elapsedMs: (record.elapsedMs || 0) + (Number.isFinite(began) ? Math.max(0, time - began) : 0),
        pagesDone: outcome.pagesDone ?? record.pagesDone, failure: outcome.status === 'failed' ? outcome.failure : undefined,
        pieces: outcome.pieces ?? record.pieces, windows: outcome.windows ?? record.windows, plan: outcome.plan ?? record.plan };
      if (outcome.status === 'complete') Object.assign(next, { documentId: outcome.documentId, title: outcome.title ?? record.title, importedPages: outcome.importedPages, skippedPages: outcome.skippedPages });
      await writeRecord(root, next, io);
      return shape(next);
    });
    if (saved && outcome.status !== 'interrupted') await pruneNow(root, { now, keep: [checkedId], ...io });
    return saved;
  });
}

/**
 * Records still "running" whose conversion is not alive (`activeIds` are the live ones): the app was closed or crashed. They become
 * interrupted, with no end time and no duration, because nobody knows when they stopped. Resolves the records that changed.
 */
export function interruptRecords(root, activeIds = [], { now = Date.now, fsOps, wait, tries } = {}) {
  const io = { fsOps, wait, tries };
  return serialRoot(root, async () => {
    const live = new Set(activeIds), changed = [];
    for (const record of await readAll(root, io)) {
      if (record.status !== 'running' || live.has(record.id)) continue;
      const next = { ...record, status: 'interrupted', updatedAt: stamp(now()) };
      await writeRecord(root, next, io);
      changed.push(shape(next));
    }
    return changed;
  });
}

/** Delete one healthy v1 record (and nothing else: the imported document stays). Fails closed on corrupt, unreadable, or newer-version files. */
export async function removeRecord(root, id, { fsOps, wait, tries } = {}) {
  const checkedId = checkId(id);
  const io = { fsOps, wait, tries };
  const rmFn = fsOps?.rm ?? rm;
  const retryOpts = retryOptsOf({ wait, tries });
  return serialRecord(root, checkedId, async () => {
    const record = await readRecord(root, checkedId, io);
    if (!record) return false;
    await retryDenied(() => rmFn(fileOf(root, checkedId), { force: true }), retryOpts);
    return true;
  });
}

/** Delete every healthy v1 record except those of conversions in `keep` (running ones). Corrupt, unreadable, and newer-version files are left untouched. */
export function clearRecords(root, { keep = [], fsOps, wait, tries } = {}) {
  const io = { fsOps, wait, tries };
  const rmFn = fsOps?.rm ?? rm;
  const retryOpts = retryOptsOf({ wait, tries });
  return serialRoot(root, async () => {
    const staying = new Set(keep);
    let removed = 0;
    for (const record of await readAll(root, io)) {
      if (staying.has(record.id)) continue;
      await retryDenied(() => rmFn(fileOf(root, record.id), { force: true }), retryOpts);
      removed++;
    }
    return { removed };
  });
}
