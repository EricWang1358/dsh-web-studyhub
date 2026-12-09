import { constants } from 'node:fs';
import { createHmac, randomBytes } from 'node:crypto';
import { open, readdir, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicWriteFile, sidecarDirectory } from '../atomic-json.js';
import { withStoreLock } from '../store-lock.js';
import { logError, redactDiagnosticSecrets } from './diagnostic-log.js';
import { SPAN_FIELDS, SPAN_STAGES, SPAN_STATUSES, TRACE_USAGE_FIELDS } from './pipeline-tracer.js';

const TRACE_FILE = /^traces-\d{4}-(?:0[1-9]|1[0-2])\.jsonl$/;
const DAY_MS = 86_400_000;
const MAX_WRITE_BATCH = 100;
const TEXT_FIELDS = new Set(['traceId', 'spanId', 'courseKey', 'jobId', 'attemptId', 'parentId', 'model']);
const BOOLEAN_FIELDS = new Set(['recovered', 'costCoverageIncomplete', 'jsonReplyObserved']);
const OPAQUE_ID = /^[a-z0-9][a-z0-9._:-]{0,255}$/i;
const COURSE_KEY = /^[a-f0-9]{32}$/i;
const MODEL_ID = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)?(?::[a-z0-9][a-z0-9._-]*)?$/i;
const FILE_PREFIX = /^(?:[a-z]:|file:)/i;
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

function safeTraceText(field, value) {
  if (typeof value !== 'string' || value.length > 256 || FILE_PREFIX.test(value) || value !== redactDiagnosticSecrets(value)) return null;
  const pattern = field === 'courseKey' ? COURSE_KEY : field === 'model' ? MODEL_ID : OPAQUE_ID;
  return pattern.test(value) ? value : null;
}

const traceDirectory = root => sidecarDirectory(root, ['telemetry']);

async function withTraceLock(root, operation) {
  const directory = await traceDirectory(root);
  return withStoreLock(directory, async () => operation(await traceDirectory(root)), {
    createDirectoryOnMissing: true, preferNativeRealpath: true,
  });
}

function regularArchive(info) {
  if (!info.isFile() || info.nlink !== 1) throw new Error('Trace archive must be a regular file without aliases');
  return info;
}

async function openArchive(path, flags = constants.O_RDONLY) {
  try { regularArchive(await lstat(path)); }
  catch (error) {
    if (error.code !== 'ENOENT' || !(flags & constants.O_CREAT)) throw error;
  }
  const file = await open(path, flags | NO_FOLLOW, 0o600);
  try {
    const { size } = regularArchive(await file.stat());
    return { file, size };
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function readArchive(path) {
  const { file } = await openArchive(path);
  try { return await file.readFile('utf8'); }
  finally { await file.close(); }
}

function cleanUsage(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const clean = {};
  for (const field of TRACE_USAGE_FIELDS) {
    const value = usage[field];
    if (Number.isSafeInteger(value) && value >= 0) clean[field] = value;
  }
  return Object.keys(clean).length ? clean : null;
}

export function sanitizeTraceSpan(span) {
  if (!span || !SPAN_STAGES.includes(span.stage) || !SPAN_STATUSES.includes(span.status)) return null;
  const clean = {};
  for (const field of SPAN_FIELDS) {
    if (!Object.hasOwn(span, field)) continue;
    const value = span[field];
    if (TEXT_FIELDS.has(field)) {
      const text = safeTraceText(field, value);
      if (text !== null) clean[field] = text;
    } else if (field === 'stage' || field === 'status') {
      clean[field] = value;
    } else if (BOOLEAN_FIELDS.has(field)) {
      if (typeof value === 'boolean') clean[field] = value;
    } else if (field === 'usage') {
      const usage = cleanUsage(value);
      if (usage) clean[field] = usage;
    } else if (Number.isFinite(value)) {
      clean[field] = value;
    }
  }
  return clean.traceId && clean.jobId && clean.attemptId ? clean : null;
}

// An interrupted append can leave a partial line. Separate it from the next span.
async function fileTail(file, size) {
  if (size === 0) return { size, prefix: '' };
  const last = Buffer.alloc(1);
  const { bytesRead } = await file.read(last, 0, 1, size - 1);
  return { size, prefix: bytesRead && last[0] !== 10 ? '\n' : '' };
}

async function archiveTail(path) {
  let file;
  try {
    const opened = await openArchive(path);
    file = opened.file;
    return await fileTail(file, opened.size);
  } catch (error) {
    if (error.code === 'ENOENT') return { size: 0, prefix: '' };
    throw error;
  } finally {
    await file?.close();
  }
}

// Only inspect bytes this append could have written. Earlier identical lines do not count.
async function readAppendedTail(path, offset, length) {
  let file;
  try {
    ({ file } = await openArchive(path));
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const { bytesRead } = await file.read(buffer, read, length - read, offset + read);
      if (!bytesRead) break;
      read += bytesRead;
    }
    return buffer.toString('utf8', 0, read);
  } catch (error) {
    if (error.code === 'ENOENT' && offset === 0) return '';
    throw error;
  } finally {
    await file?.close();
  }
}

function parseTraceLine(line) {
  try {
    return sanitizeTraceSpan(JSON.parse(line));
  } catch {
    return null;
  }
}

export function createPipelineTraceStore({
  root,
  now = Date.now,
  logger,
  retainDays = 30,
  append,
} = {}) {
  if (!root) throw new Error('Pipeline trace store requires a root directory');
  if (!Number.isSafeInteger(retainDays) || retainDays < 1) throw new Error('retainDays must be positive');
  const telemetryRoot = join(root, 'telemetry');
  let lastPruneDay = null;
  let lastWriteMs = null;

  // Use a dedicated lock so cleanup and append cannot race across two hosts for the same library.
  const enqueue = operation => withTraceLock(root, operation);
  const reportFailure = (action, error) => logError({ module: 'pipeline-trace', action, error, logger }).record.errorMessage;
  let courseSalt;
  const loadSalt = () => (courseSalt ??= enqueue(async directory => {
    const path = join(directory, 'course-key');
    try {
      const saved = (await readArchive(path)).trim();
      if (!/^[a-f0-9]{64}$/.test(saved)) throw new Error('Invalid pipeline course key');
      return Buffer.from(saved, 'hex');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const created = randomBytes(32);
    await atomicWriteFile(path, created.toString('hex'), { mode: 0o600 });
    return created;
  }).catch(error => {
    courseSalt = undefined;
    reportFailure('course-key', error);
    return null;
  }));

  async function pruneExpired(currentMs) {
    const removed = [];
    const failed = [];
    let entries;
    try {
      entries = await readdir(telemetryRoot, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') failed.push(reportFailure('prune', error));
      return { removed, failed };
    }
    const cutoff = currentMs - retainDays * DAY_MS;
    const cutoffMonth = new Date(cutoff).toISOString().slice(0, 7);
    for (const entry of entries) {
      if (!entry.isFile() || !TRACE_FILE.test(entry.name)) continue;
      const path = join(telemetryRoot, entry.name);
      try {
        const lines = (await readArchive(path)).split('\n').filter(line => line.trim());
        const archiveMonth = entry.name.slice(7, 14);
        // Undated or damaged lines can only be dated by their archive's month.
        const retained = lines.filter(line => {
          const span = parseTraceLine(line);
          return span?.endMs === undefined ? archiveMonth >= cutoffMonth : span.endMs >= cutoff;
        });
        if (!retained.length) {
          await unlink(path);
          removed.push(path);
        } else if (retained.length !== lines.length) {
          await atomicWriteFile(path, retained.join('\n') + '\n', { mode: 0o600 });
        }
      } catch (error) {
        if (error.code !== 'ENOENT') failed.push(reportFailure('prune', error));
      }
    }
    return { removed, failed };
  }

  const writeQueue = [];
  let writeScheduled = false;
  const pending = new Set();

  function scheduleWrite() {
    if (writeScheduled) return;
    writeScheduled = true;
    queueMicrotask(() => { void flushWriteQueue(); });
  }

  async function flushWriteQueue() {
    const batch = writeQueue.splice(0, MAX_WRITE_BATCH);
    await writeBatch(batch);
    writeScheduled = false;
    if (writeQueue.length) scheduleWrite();
  }

  async function appendChecked(path, prepare) {
    const options = { encoding: 'utf8' };
    if (append !== undefined) return append(path, prepare(await archiveTail(path)), options);
    // Read the tail and append through the same validated descriptor while holding the trace lock.
    let opened;
    try {
      opened = await openArchive(path, constants.O_APPEND | constants.O_CREAT | constants.O_RDWR);
    } catch (error) {
      // A readable archive remains eligible for the per-span retry if opening it for writing failed.
      prepare(await archiveTail(path));
      throw error;
    }
    const { file, size } = opened;
    try { await file.appendFile(prepare(await fileTail(file, size)), options); }
    finally { await file.close(); }
  }

  async function appendBatch(path, items) {
    let prepared;
    try {
      await appendChecked(path, ({ size, prefix }) => {
        const payload = prefix + items.map(item => item.line).join('\n') + '\n';
        prepared = { size, prefix, payload };
        return payload;
      });
      for (const item of items) item.result = { ok: true, path };
    } catch (error) {
      if (!prepared) throw error;
      reportFailure('append', error);
      const { size, prefix, payload } = prepared;
      const tail = await readAppendedTail(path, size, Buffer.byteLength(payload));
      const lines = tail.slice(prefix.length).split('\n');
      let committed = 0;
      while (committed < items.length && lines[committed] === items[committed].line) committed += 1;
      for (const item of items.slice(0, committed)) item.result = { ok: true, path };
      for (const item of items.slice(committed)) {
        try {
          await appendChecked(path, ({ prefix }) => prefix + item.line + '\n');
          item.result = { ok: true, path };
        } catch (error) {
          item.result = { ok: false, reason: 'write-failed', error: reportFailure('append', error) };
        }
      }
    }
  }

  async function writeBatch(batch) {
    try {
      await enqueue(async () => {
        const currentMs = now();
        const files = new Map();
        for (const item of batch) {
          const { clean } = item;
          clean.endMs ??= currentMs;
          const end = new Date(clean.endMs);
          const year = end.getUTCFullYear();
          if (!(year >= 0 && year <= 9999)) {
            item.result = { ok: false, reason: 'invalid-span' };
            continue;
          }
          if (clean.endMs < currentMs - retainDays * DAY_MS) {
            item.result = { ok: false, reason: 'expired-span' };
            continue;
          }
          const path = join(telemetryRoot, 'traces-' + end.toISOString().slice(0, 7) + '.jsonl');
          if (!files.has(path)) files.set(path, []);
          item.line = JSON.stringify(clean);
          files.get(path).push(item);
        }

        for (const [path, items] of files) {
          try {
            await appendBatch(path, items);
          } catch (error) {
            const message = reportFailure('append', error);
            for (const item of items) item.result = { ok: false, reason: 'write-failed', error: message };
          }
        }

        if (batch.some(item => item.result?.ok)) {
          const day = Math.floor(currentMs / DAY_MS);
          if (day !== lastPruneDay) {
            try {
              const { failed } = await pruneExpired(currentMs);
              if (!failed.length) lastPruneDay = day;
            } catch (error) {
              reportFailure('prune', error);
            }
          }
        }
      });
    } catch (error) {
      const message = reportFailure('append', error);
      for (const item of batch) item.result ??= { ok: false, reason: 'write-failed', error: message };
    }
    for (const item of batch) {
      const durationMs = performance.now() - item.started;
      if (item.result?.ok) lastWriteMs = durationMs;
      item.resolve({ ...(item.result ?? { ok: false, reason: 'write-failed' }), durationMs });
    }
  }

  return {
    root: telemetryRoot,
    get lastWriteMs() { return lastWriteMs; },
    async courseKey(course) {
      if (typeof course !== 'string' || !course.trim()) return undefined;
      const key = await loadSalt();
      return key ? createHmac('sha256', key).update(course).digest('hex').slice(0, 32) : undefined;
    },
    recordSpan(span) {
      const clean = sanitizeTraceSpan(span);
      if (!clean) return Promise.resolve({ ok: false, reason: 'invalid-span', durationMs: 0 });
      const write = new Promise(resolve => {
        writeQueue.push({ clean, resolve, started: performance.now() });
        scheduleWrite();
      });
      pending.add(write);
      const done = () => pending.delete(write);
      void write.then(done, done);
      return write;
    },
    async flush() { while (pending.size) await Promise.allSettled([...pending]); },
    prune: () => enqueue(() => pruneExpired(now())),
  };
}

export async function readTraceFile(path) {
  let text;
  try {
    text = await readArchive(path);
  } catch (error) {
    if (error.code === 'ENOENT') return { spans: [], damagedLines: 0 };
    throw error;
  }
  const spans = [];
  let damagedLines = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const span = parseTraceLine(line);
    if (span) spans.push(span);
    else damagedLines += 1;
  }
  return { spans, damagedLines };
}

export async function readPipelineTraces(root) {
  const directory = await traceDirectory(root);
  try { await lstat(directory); }
  catch (error) {
    if (error.code === 'ENOENT') return { archives: [], spans: [], damagedLines: 0 };
    throw error;
  }
  return withTraceLock(root, async lockedDirectory => {
    const entries = await readdir(lockedDirectory, { withFileTypes: true });
    const archives = entries.filter(entry => entry.isFile() && TRACE_FILE.test(entry.name))
      .map(entry => entry.name).sort();
    const spans = [];
    let damagedLines = 0;
    for (const file of archives) {
      const result = await readTraceFile(join(lockedDirectory, file));
      for (const span of result.spans) spans.push(span);
      damagedLines += result.damagedLines;
    }
    return { archives, spans, damagedLines };
  });
}
