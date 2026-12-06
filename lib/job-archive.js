import { lstat, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { atomicUpdateJson, inspectJsonFile, parseJsonObject, retryDenied } from './atomic-json.js';
import { canonicalPathKey } from './store-lock.js';
import { archivedContract, jobContract } from './job-contract.js';
import { isOwnRow } from './job-status.js';
import { STORED_VERSIONS, assertKnownVersion } from './stored-version.js';
import { codedError } from './util.js';

/* 任务 归档 (2.6.1). A finished job can be put away without being lost: its record leaves the console's default list and is kept, read-only, in ONE small file
   next to the library (`job-archive.json`, written atomically, queued per library, the same way as lib/coach-daily.js). What is kept is the job's CONTRACT as the
   console draws it (title, kind, status, times, result refs, progress, a bounded list of calls and of log lines, the kind's detail), with every action switched off
   ("archived") and nothing that could be large or secret: no output previews, no raw buffers, no settings, no library path. Each record is at most
   ARCHIVE.maxRecordChars characters, the file keeps the newest ARCHIVE.maxRecords records of the last ARCHIVE.maxDays days, and the oldest fall off.

   Archiving never touches a file: an audio batch's folder stays where it is (the record remembers it as `files`), so unarchiving brings the job back exactly as a
   restart would, and only deleting the record (or letting it fall off the end) lets that folder go (the caller does that; this module only hands the record back). */

export const ARCHIVE = Object.freeze({ file: 'job-archive.json', maxRecords: 200, maxDays: 90, maxRecordChars: 12000, maxBatch: 100 });

const DAY = 86400000;
const FOLDER = /^[\w-]{8,64}$/;
const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const size = (value) => JSON.stringify(value).length;
const time = (text) => { const value = Date.parse(text); return Number.isFinite(value) ? value : null; };

const cut = (value, length) => (typeof value === 'string' && value.length > length ? value.slice(0, length) : value);
const trimLists = (detail, count) => Object.fromEntries(Object.entries(detail || {}).map(([key, value]) => [key, Array.isArray(value) ? value.slice(0, count) : value]));
// What bounds a record, gentlest first. Each step works on a fresh copy of the contract; the first that fits wins.
const STEPS = [
  (c) => ({ ...c, calls: c.calls.slice(-60), events: c.events.slice(-60) }),
  (c) => ({ ...c, calls: c.calls.slice(-30), events: c.events.slice(-30), detail: trimLists(c.detail, 40) }),
  (c) => ({ ...c, calls: c.calls.slice(-12), events: c.events.slice(-12), detail: trimLists(c.detail, 20) }),
  (c) => ({ ...c, calls: [], events: c.events.slice(-6), detail: trimLists(c.detail, 8) }),
  (c) => ({ ...c, calls: [], events: [], detail: trimLists(c.detail, 3) }),
  (c) => ({ ...c, calls: [], events: [], detail: {} }),
];

function bounded(record) {
  const { contract } = record.job;
  const clean = { ...contract, calls: contract.calls.map(({ outputPreview: _preview, ...call }) => call),
    ...(contract.error ? { error: { ...contract.error, message: cut(contract.error.message, 400) } } : {}),
    stage: contract.stage?.text ? { ...contract.stage, text: cut(contract.stage.text, 400) } : contract.stage };
  for (const step of STEPS) {
    const next = { ...record, job: { ...record.job, contract: step(clean) } };
    if (size(next) <= ARCHIVE.maxRecordChars) return next;
  }
  return { ...record, job: { ...record.job, contract: STEPS.at(-1)(clean) } };
}

/* What a question-run card and 打开结果 read from a job besides its contract (the home's question-run card: its deck name, its draft, what it was made from and how many), kept
   with the record so 取消归档 / 撤销 brings the card back as it was. Small values only: strings up to 300 characters, finite numbers, booleans, and up to 200
   source ids. A record written before these were kept simply has none (it restores as before). */
const KEPT_FIELDS = ['draftId', 'deckTitle', 'targetTitle', 'mergeTargetId', 'kind', 'count', 'requestedTotal', 'savedCount', 'accepted', 'rejected', 'continued', 'origin', 'filename', 'title'];
const QUESTION_RUNS = new Set(['generation', 'supplement']);
export function keptJobFields(job) {
  const out = {};
  for (const key of KEPT_FIELDS) {
    const value = job?.[key];
    if ((typeof value === 'string' && value.length <= 300) || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean') out[key] = value;
  }
  if (Array.isArray(job?.sourceIds)) { const ids = job.sourceIds.filter((id) => typeof id === 'string' && id.length <= 200).slice(0, 60); if (ids.length) out.sourceIds = ids; }
  return Object.keys(out).length ? out : null;
}

/**
 * The record of one finished job (the job as it is in memory, not a snapshot): { id, ids, archivedAt, files?, legacy?, auto?, job: { id, archived, contract, fields? } }.
 * `id` is what survives a retry (the contract's jobId); `ids` are all the names the job answers to; `files` is the folder of an audio batch or single import.
 * A day of 为你定制 is not archived (null): its file already keeps only the last fourteen days.
 */
export function archiveRecordOf(job, { at = new Date().toISOString(), auto = false } = {}) {
  const contract = jobContract(job);
  if (contract.kind === 'coach-daily' || !isOwnRow(job)) return null;
  const files = [job.batchId, job.singleId, job.restoredArchive?.files].find((value) => typeof value === 'string' && FOLDER.test(value));
  const ids = [...new Set([contract.jobId, job.id, job.batchId, job.singleId, ...(job.restoredArchive?.ids || [])].filter((value) => typeof value === 'string' && value))];
  // Only a question run (and a top-up of one) keeps its card fields: the other kinds come back from their folder or their contract as they always did.
  const mark = { at, ...(auto ? { auto: true } : {}) }, fields = QUESTION_RUNS.has(contract.kind) ? keptJobFields(job) : null;
  return bounded({ id: contract.jobId, ids, archivedAt: at, ...(auto ? { auto: true } : {}), ...(files ? { files } : {}), ...(job.legacy === true ? { legacy: true } : {}),
    job: { id: job.id, ...(job.type ? { type: job.type } : {}), status: contract.status, startedAt: contract.startedAt, ...(contract.finishedAt ? { finishedAt: contract.finishedAt } : {}), archived: mark, contract: archivedContract(contract, at), ...(fields ? { fields } : {}) } });
}

/** A record read from the file, or null when it is not one (a damaged record never takes the others with it). */
function cleanRecord(raw) {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id || time(raw.archivedAt) === null) return null;
  const job = raw.job;
  if (!isObject(job) || typeof job.id !== 'string' || !isObject(job.contract) || !isObject(job.contract.actions)) return null;
  const ids = [...new Set([raw.id, job.id, ...(Array.isArray(raw.ids) ? raw.ids : [])].filter((value) => typeof value === 'string' && value))];
  const at = new Date(raw.archivedAt).toISOString();
  return { id: raw.id, ids, archivedAt: at, ...(raw.auto === true ? { auto: true } : {}), ...(typeof raw.files === 'string' && FOLDER.test(raw.files) ? { files: raw.files } : {}),
    ...(raw.legacy === true ? { legacy: true } : {}), job: { ...job, archived: { at, ...(raw.auto === true ? { auto: true } : {}) } } };
}
const clean = (value) => (Array.isArray(value?.records) ? value.records.map(cleanRecord).filter(Boolean) : []);
const ARCHIVE_VERSION = STORED_VERSIONS.jobArchive[0];
const RETRYABLE_READ_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const errText = (error) => (error instanceof Error ? error.message : String(error));
const unreadableError = (file, cause) => codedError(
  'json-unreadable',
  `${basename(file)} 暂时读不了，为免丢失没有覆盖它，稍后再试（${cause?.code ?? errText(cause)}） / Existing ${basename(file)} could not be read (${cause?.code ?? errText(cause)}); refusing to overwrite it`,
  cause,
);

function parseArchiveDocument(raw) {
  const data = parseJsonObject(raw);
  assertKnownVersion('jobArchive', data);
  if (!Array.isArray(data.records)) throw new Error('Expected records array');
  return data;
}

// On Windows, reading beneath a regular file yields ENOENT instead of ENOTDIR.
// Check ancestors only on ENOENT (zero extra syscall on hot path) so non-directory parents fail closed on every OS.
async function assertArchiveParentDir(file) {
  let current = dirname(file);
  for (;;) {
    try {
      const info = await retryDenied(() => stat(current));
      if (!info.isDirectory()) throw codedError('ENOTDIR', `Expected directory at ${current}`);
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      const link = await retryDenied(() => lstat(current)).catch((linkError) => {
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

/** The archive of one library root. Prefer {@link jobArchive}, which shares one instance per root. */
export function createJobArchive(root, { now = Date.now, maxRecords = ARCHIVE.maxRecords, maxDays = ARCHIVE.maxDays } = {}) {
  const path = join(root, ARCHIVE.file);
  let queue = Promise.resolve(), cache = null, revision = 0;
  const inspectArchive = async () => {
    const found = await retryDenied(async () => {
      const result = await inspectJsonFile(path, { parse: parseArchiveDocument, supported: ARCHIVE_VERSION });
      if (result.status === 'unreadable' && RETRYABLE_READ_CODES.has(result.error?.code)) throw result.error;
      return result;
    }).catch((error) => ({ status: 'unreadable', error }));
    if (found.status === 'missing') {
      try { await assertArchiveParentDir(path); } catch (error) { return { status: 'unreadable', error }; }
    }
    return found;
  };
  /** Read records for display/query: corrupt, unreadable or newer-version files read as empty without poisoning `cache`. */
  const load = async () => {
    if (cache !== null) return cache;
    const seen = revision;
    const found = await inspectArchive();
    if (found.status !== 'ok' && found.status !== 'missing') return [];
    const records = found.status === 'ok' ? clean(found.value) : [];
    if (revision === seen) cache = records;
    return records;
  };
  const turn = (work) => { const run = queue.then(work); queue = run.catch(() => {}); return run; };
  const alive = (record) => time(record.archivedAt) >= now() - maxDays * DAY;
  /** Newest archived first. The records that are too old are not part of it even before they are handed back by trim(). */
  const ordered = (records) => records.filter(alive).map((record, index) => ({ record, index })).sort((a, b) => time(b.record.archivedAt) - time(a.record.archivedAt) || b.index - a.index).map(({ record }) => record);
  /** Apply both limits to `records`: { kept, evicted }. */
  const fit = (records) => {
    const kept = ordered(records).slice(0, maxRecords), keptSet = new Set(kept);
    return { kept, evicted: records.filter((record) => !keptSet.has(record)).sort((a, b) => time(a.archivedAt) - time(b.archivedAt)) };
  };
  const mutateArchive = async (mutator) => {
    try {
      return await atomicUpdateJson(path, async (prev) => {
        if (prev === undefined) {
          try { await assertArchiveParentDir(path); } catch (error) { throw unreadableError(path, error); }
        }
        return mutator(prev);
      }, { parse: parseArchiveDocument, supported: ARCHIVE_VERSION, trailingNewline: false, sync: true, ensureDir: true });
    } catch (error) {
      if (cache !== null) { cache = null; revision += 1; }
      if (error?.code === 'json-unsupported-version') assertKnownVersion('jobArchive', { version: error.version });
      throw error;
    }
  };
  const change = (edit) => turn(async () => {
    const seen = revision;
    let reply = null, evicted = [], nextCache = [];
    const { updated } = await mutateArchive((prev) => {
      const records = prev ? clean(prev) : [];
      const result = edit(records);
      reply = result.reply;
      // Nothing to change (an id the archive does not hold): nothing is written.
      if (result.records === records) {
        nextCache = records;
        return undefined;
      }
      const fitted = fit(result.records);
      evicted = fitted.evicted;
      // Kept oldest first: a later record is the newer one when two were archived in the same millisecond.
      const stored = [...fitted.kept].reverse();
      nextCache = stored;
      return { version: ARCHIVE_VERSION, records: stored };
    });
    if (updated) {
      if (revision === seen) cache = nextCache;
      revision += 1;
    } else if (revision === seen) {
      if (cache !== null && !isDeepStrictEqual(cache, nextCache)) revision += 1;
      cache = nextCache;
    }
    return { ...reply, evicted };
  });
  const matches = (record, id) => record.id === id || record.ids.includes(id);
  return {
    root,
    /** Changes whenever the archive changed (the snapshot's fingerprint reads it). */
    revision: () => revision,
    /** Read the file again (it was changed from outside). */
    reload() { cache = null; revision += 1; },
    /** The records, newest archived first (copies). */
    async list() { return structuredClone(ordered(await load())); },
    /** The archived jobs as the snapshot carries them, newest archived first: the lean job with its contract. */
    async jobs() { return (await this.list()).map((record) => record.job); },
    async has(id) { return ordered(await load()).some((record) => matches(record, id)); },
    async find(id) { const found = ordered(await load()).find((record) => matches(record, id)); return found ? structuredClone(found) : null; },
    /** Put records away. A record for a job that is already archived replaces the earlier one. `evicted` are the records that fell off the end because of it. */
    add: (records) => change((all) => {
      const incoming = records.filter(Boolean);
      if (!incoming.length) return { records: all, reply: { added: [] } };
      const names = new Set(incoming.flatMap((record) => record.ids));
      return { records: [...all.filter((record) => !record.ids.some((id) => names.has(id))), ...incoming.map((record) => structuredClone(record))], reply: { added: incoming.map((record) => record.id) } };
    }),
    /** Take records out by any of their ids. */
    remove: (ids) => change((all) => {
      const wanted = new Set(ids), removed = all.filter((record) => record.ids.some((id) => wanted.has(id)));
      return { records: removed.length ? all.filter((record) => !removed.includes(record)) : all, reply: { removed: structuredClone(removed) } };
    }),
    /** Let the oldest fall off now (both limits): the records handed back are the ones that did. Writes only when something did. */
    trim: () => change((all) => {
      const { evicted } = fit(all);
      return { records: evicted.length ? all.slice() : all, reply: {} };
    }),
  };
}

const archives = new Map();
/** One archive per library root, so every runtime of a library queues behind the same writer. */
export function jobArchive(root) {
  const key = canonicalPathKey(root);
  let archive = archives.get(key);
  if (!archive) archives.set(key, archive = createJobArchive(root));
  return archive;
}
