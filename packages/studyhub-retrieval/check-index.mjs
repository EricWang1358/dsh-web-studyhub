/* Run by heal.js in a process of its own (so LanceDB never loads into DSH itself):
   node check-index.mjs <LanceDB module URL> <database folder> <table>
   Prints one JSON line: { verdict: 'ok' | 'no-text-field' | 'cannot-open' | 'absent' | 'unknown', detail? }. */
import { formatRetrievalError } from './error-text.js';

const [moduleUrl, dbPath, table] = process.argv.slice(2);
const MAX_DETAIL_LENGTH = 300;
const GUARD_KEY = Symbol.for('studyhub.retrieval.checkIndex.errorGuards');
const formatError = (cause) => formatRetrievalError(cause, MAX_DETAIL_LENGTH);
let emitted = false;
let handlingFatal = false;

function emitVerdict(result, exitCode = 0) {
  if (emitted) return;
  emitted = true;
  const answer = typeof result?.verdict === 'string' && result.verdict ? result.verdict : 'unknown';
  const rawDetail = result?.detail;
  const detail = typeof rawDetail === 'string'
    ? rawDetail.slice(0, MAX_DETAIL_LENGTH)
    : rawDetail != null
      ? formatError(rawDetail)
      : '';
  const line = `${JSON.stringify({ verdict: answer, ...(detail ? { detail } : {}) })}\n`;
  let exited = false;
  const finish = () => {
    if (exited) return;
    exited = true;
    process.exit(exitCode);
  };
  const timer = setTimeout(finish, 150);
  try {
    process.stdout.write(line, () => {
      clearTimeout(timer);
      finish();
    });
  } catch {
    clearTimeout(timer);
    finish();
  }
}

function handleFatal(error) {
  if (handlingFatal) return;
  handlingFatal = true;
  emitVerdict({ verdict: 'unknown', detail: formatError(error) }, 1);
}

if (!process[GUARD_KEY]) {
  process[GUARD_KEY] = true;
  process.on('uncaughtException', handleFatal);
  process.on('unhandledRejection', handleFatal);
}

async function verdict() {
  if (!moduleUrl || !dbPath || !table) {
    return { verdict: 'unknown', detail: 'Missing required arguments: <moduleUrl> <dbPath> <table>', exitCode: 1 };
  }
  let connect;
  try {
    const mod = await import(moduleUrl);
    connect = mod?.connect ?? mod?.default?.connect;
  } catch (error) {
    return { verdict: 'unknown', detail: formatError(error) };
  }
  if (typeof connect !== 'function') return { verdict: 'unknown', detail: 'LanceDB has no connect()' };
  let db;
  try {
    db = await connect(dbPath);
    const names = await db.tableNames();
    if (!Array.isArray(names)) return { verdict: 'unknown', detail: 'LanceDB tableNames() did not return an array' };
    if (!names.includes(table)) return { verdict: 'absent' };
    try {
      const opened = await db.openTable(table);
      try {
        const schema = await opened.schema();
        const fields = Array.isArray(schema?.fields) ? schema.fields.map(field => field.name) : [];
        return { verdict: fields.includes('text') ? 'ok' : 'no-text-field', detail: fields.join(',') };
      } finally {
        try { await opened?.close?.(); } catch { /* ignore close error so computed verdict is preserved */ }
      }
    } catch (error) {
      return { verdict: 'cannot-open', detail: formatError(error) };
    }
  } catch (error) {
    return { verdict: 'unknown', detail: formatError(error) };
  } finally {
    try { await db?.close?.(); } catch { /* ignore close error so computed verdict is preserved */ }
  }
}

try {
  const result = await verdict();
  emitVerdict(result, result.exitCode ?? 0);
} catch (error) {
  emitVerdict({ verdict: 'unknown', detail: formatError(error) }, 1);
}
