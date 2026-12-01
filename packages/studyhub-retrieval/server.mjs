import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createBatchRAGServer } from './batch-server.js';

const MAX_ERROR_LENGTH = 400;
const GUARD_KEY = Symbol.for('studyhub.retrieval.server.errorGuards');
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

function formatError(error, maxLength = MAX_ERROR_LENGTH) {
  if (error === null || error === undefined) return 'Unknown error';
  const parts = [];
  const seen = new Set();
  let current = error;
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

function exitWithError(prefix, error) {
  if (handlingFatal) return;
  handlingFatal = true;
  let exited = false;
  const finish = () => {
    if (exited) return;
    exited = true;
    process.exit(1);
  };
  const timer = setTimeout(finish, 150);
  timer.unref?.();
  try {
    process.stderr.write(`${prefix}: ${formatError(error)}\n`, finish);
  } catch {
    finish();
  }
}

function installProcessGuards() {
  if (process[GUARD_KEY]) return;
  process[GUARD_KEY] = true;
  process.on('uncaughtException', (error) => exitWithError('StudyHub search server uncaught error', error));
  process.on('unhandledRejection', (reason) => exitWithError('StudyHub search server unhandled rejection', reason));
}

installProcessGuards();

try {
  const entry = process.argv[2] || createRequire(import.meta.url).resolve('mcp-local-rag');
  const require = createRequire(entry), dist = dirname(entry);
  const [{ RAGServer }, { resolveServerConfig }, { parseIngestDataInput }, sdk] = await Promise.all([
    import(pathToFileURL(join(dist, 'server/index.js')).href),
    import(pathToFileURL(join(dist, 'server-main.js')).href),
    import(pathToFileURL(join(dist, 'server/tool-input.js')).href),
    import(pathToFileURL(require.resolve('@modelcontextprotocol/sdk/types.js')).href),
  ]);
  const Server = createBatchRAGServer(RAGServer, {
    parseIngestDataInput,
    invalidInput: message => new sdk.McpError(sdk.ErrorCode.InvalidParams, message),
  });
  const config = await resolveServerConfig(process.env, process.cwd());
  if (config.configWarnings?.length) {
    process.stderr.write(`Configuration warnings: ${sanitizeErrorText(config.configWarnings.join(' | '))}\n`);
  }
  const server = new Server(config);
  await server.initialize();
  await server.run();
} catch (error) {
  exitWithError('Failed to start StudyHub search server', error);
}
