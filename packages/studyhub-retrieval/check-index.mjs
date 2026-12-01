/* Run by heal.js in a process of its own (so LanceDB never loads into DSH itself):
   node check-index.mjs <LanceDB module URL> <database folder> <table>
   Prints one JSON line: { verdict: 'ok' | 'no-text-field' | 'cannot-open' | 'absent' | 'unknown', detail? }. */
const [moduleUrl, dbPath, table] = process.argv.slice(2);
const MAX_DETAIL_LENGTH = 300;
const GUARD_KEY = Symbol.for('studyhub.retrieval.checkIndex.errorGuards');
let emitted = false;
let handlingFatal = false;

function safeProp(obj, key) {
  try {
    return obj?.[key];
  } catch {
    return undefined;
  }
}

function safeToString(value) {
  if (value === null || value === undefined) return '';
  const kind = typeof value;
  if (kind === 'string') return value;
  if (kind === 'number' || kind === 'boolean' || kind === 'bigint' || kind === 'symbol') {
    try { return String(value); } catch { return ''; }
  }
  if (kind === 'function') return '[function]';
  try {
    const fn = value.toString;
    if (typeof fn === 'function' && fn !== Object.prototype.toString) {
      const text = fn.call(value);
      if (typeof text === 'string' && text) return text;
    }
  } catch { /* ignore throwing toString */ }
  try {
    const json = JSON.stringify(value);
    if (json && json !== '{}') return json;
  } catch { /* ignore circular or throwing JSON */ }
  try {
    return Object.prototype.toString.call(value);
  } catch {
    return 'Unknown error';
  }
}

function sanitizeErrorText(raw) {
  let text = String(raw || '');
  text = text.replace(/\r?\nRequire stack:\r?\n(?:\s*-\s+[^\r\n]*(?:\r?\n|$))*/gi, ' ');
  text = text.replace(/Require stack:\s*(?:\r?\n\s*-\s+[^\r\n]*)*/gi, '');
  text = text.replace(/\r?\n\s+at\s+[^\r\n]+/g, '');
  text = text
    .replace(/\bBearer\s+[^\s'",;)]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9._-]{3,}/g, '[REDACTED]')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|secret|password|passwd|token)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s&,;]+)/gi, '$1$2[REDACTED]')
    .replace(/([a-zA-Z0-9._~%+-]+):([^\s/@:]+)@([^\s/@:]+)/g, '[REDACTED]@$3');
  return text.replace(/\s+/g, ' ').trim();
}

function formatError(cause, maxLength = MAX_DETAIL_LENGTH) {
  if (cause === null || cause === undefined) return 'Unknown error';
  const parts = [];
  const seen = new Set();
  let current = cause;
  while (current !== null && current !== undefined && parts.length < 4) {
    if (typeof current === 'object') {
      if (seen.has(current)) break;
      seen.add(current);
    }
    let raw = '';
    if (typeof current === 'object') {
      const msg = safeProp(current, 'message');
      const code = safeProp(current, 'code');
      const name = safeProp(current, 'name');
      if (typeof msg === 'string' && msg.trim()) raw = msg;
      else if (msg !== undefined && msg !== null && typeof msg !== 'string') raw = safeToString(msg);
      else {
        const fallback = safeToString(current);
        if (fallback && fallback !== '[object Object]') raw = fallback;
        else if (typeof name === 'string' && name.trim()) raw = name;
        else raw = 'Unknown error';
      }
      if (typeof code === 'string' && code.trim() && !raw.includes(code)) raw = `${code}: ${raw}`;
    } else {
      raw = safeToString(current);
    }
    const clean = sanitizeErrorText(raw);
    if (clean) parts.push(clean);
    current = typeof current === 'object' ? safeProp(current, 'cause') : undefined;
  }
  const combined = parts.join(' <- ') || 'Unknown error';
  return combined.length > maxLength ? `${combined.slice(0, maxLength - 3)}...` : combined;
}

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
  timer.unref?.();
  try {
    process.stdout.write(line, finish);
  } catch {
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
