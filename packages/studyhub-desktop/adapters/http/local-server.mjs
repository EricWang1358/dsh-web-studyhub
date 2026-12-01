import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { MAX_OFFICE_BYTES } from '../../../../lib/office/limits.js';
import { serveSseEvents } from './sse-events.mjs';

// Matches lib/documents.js without pulling 70 document-parser modules before listen().
export const MAX_REQUEST_BYTES = Math.ceil(MAX_OFFICE_BYTES / 3) * 4 + 1024 * 1024;
export const MAX_RESTORE_REQUEST_BYTES = 64 * 1024 * 1024;

const TAURI_ORIGINS = new Set([
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
});

function sha256(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

function tokensMatch(expectedDigest, candidate) {
  if (typeof candidate !== 'string' || !candidate) return false;
  return timingSafeEqual(expectedDigest, sha256(candidate));
}

function isAllowedHost(hostHeader, boundPort) {
  if (typeof hostHeader !== 'string' || !hostHeader) return false;
  const lower = hostHeader.trim().toLowerCase();
  const allowed = new Set([
    `127.0.0.1:${boundPort}`,
    `localhost:${boundPort}`,
    `[::1]:${boundPort}`,
  ]);
  return allowed.has(lower);
}

function isAllowedOrigin(originHeader, boundPort) {
  if (!originHeader) return true;
  if (typeof originHeader !== 'string') return false;
  const origin = originHeader.trim();
  if (TAURI_ORIGINS.has(origin)) return true;
  return origin === `http://127.0.0.1:${boundPort}` || origin === `http://localhost:${boundPort}`;
}

function applyCorsHeaders(res, origin) {
  if (!origin) return;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Study-Token');
  res.setHeader('Vary', 'Origin');
}

function sendJson(res, status, payload, originOrOpts = '') {
  if (res.headersSent || res.destroyed || res.writableEnded) return;
  const origin = typeof originOrOpts === 'string' ? originOrOpts : (originOrOpts?.origin || '');
  const extraHeaders = typeof originOrOpts === 'object' && originOrOpts?.headers ? originOrOpts.headers : {};
  applyCorsHeaders(res, origin);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readBoundedBody(req, hardLimit) {
  return new Promise((resolveBody, rejectBody) => {
    const contentLength = Number(req.headers['content-length']);
    if (Number.isFinite(contentLength) && contentLength > hardLimit) {
      rejectBody(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
      return;
    }
    const chunks = [];
    let total = 0;
    let done = false;

    req.on('data', (chunk) => {
      if (done) return;
      total += chunk.length;
      if (total > hardLimit) {
        done = true;
        rejectBody(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!done) {
        done = true;
        resolveBody({ raw: Buffer.concat(chunks).toString('utf8'), bytes: total });
      }
    });
    req.on('error', (error) => {
      if (!done) {
        done = true;
        rejectBody(error);
      }
    });
  });
}

async function serveStaticFile({ res, pathname, uiRoot, token, injectDevToken }) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  let decoded;
  try {
    decoded = decodeURIComponent(safePath);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Bad path' });
    return;
  }
  const resolved = resolve(uiRoot, `.${decoded}`);
  const rootPrefix = uiRoot.endsWith(sep) ? uiRoot : `${uiRoot}${sep}`;
  if (resolved !== uiRoot && !resolved.startsWith(rootPrefix)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden' });
    return;
  }
  try {
    const info = await stat(resolved);
    if (!info.isFile()) {
      sendJson(res, 404, { ok: false, error: 'Not found' });
      return;
    }
    const ext = extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    if (ext === '.html' && injectDevToken) {
      const html = await readFile(resolved, 'utf8');
      const script = `<script>window.STUDY_TOKEN=${JSON.stringify(token)};</script>`;
      const injected = html.includes('</head>') ? html.replace('</head>', `  ${script}\n</head>`) : `${script}\n${html}`;
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      res.end(injected);
      return;
    }
    const data = await readFile(resolved);
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    res.end(data);
  } catch {
    sendJson(res, 404, { ok: false, error: 'Not found' });
  }
}

function validateApiPayload(payload, bytes, maxRequestBytes) {
  if (bytes > maxRequestBytes && payload?.action !== 'restore') {
    return { ok: false, status: 413, error: 'Request body too large', code: 'payload-too-large' };
  }
  const validAction = payload && typeof payload === 'object' && typeof payload.action === 'string' && payload.action;
  if (!validAction) {
    return { ok: false, status: 400, error: 'Missing action', code: 'invalid-request' };
  }
  const args = payload.args && typeof payload.args === 'object' ? payload.args : {};
  return { ok: true, action: payload.action, args };
}

async function parseApiRequestBody(req, { maxRequestBytes, maxRestoreBytes }) {
  let bodyInfo;
  try {
    bodyInfo = await readBoundedBody(req, maxRestoreBytes);
  } catch (error) {
    const tooLarge = error?.statusCode === 413;
    return {
      ok: false,
      status: tooLarge ? 413 : 400,
      error: error?.message || 'Invalid body',
      code: tooLarge ? 'payload-too-large' : 'bad-request',
    };
  }
  let payload;
  try {
    payload = JSON.parse(bodyInfo.raw);
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON', code: 'invalid-json' };
  }
  return validateApiPayload(payload, bodyInfo.bytes, maxRequestBytes);
}

async function handleApiCall({ req, res, origin, expectedDigest, onCall, maxRequestBytes, maxRestoreBytes }) {
  if (!tokensMatch(expectedDigest, req.headers['x-study-token'])) {
    sendJson(res, 403, { ok: false, error: 'Forbidden', code: 'forbidden' }, origin);
    return;
  }
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    sendJson(res, 415, { ok: false, error: 'Expected application/json', code: 'unsupported-media-type' }, origin);
    return;
  }
  const parsed = await parseApiRequestBody(req, { maxRequestBytes, maxRestoreBytes });
  if (!parsed.ok) {
    const opts = parsed.status === 413 ? { origin, headers: { Connection: 'close' } } : origin;
    if (parsed.status === 413) req.resume();
    sendJson(res, parsed.status, { ok: false, error: parsed.error, code: parsed.code }, opts);
    return;
  }
  const result = await onCall(parsed.action, parsed.args);
  sendJson(res, 200, result, origin);
}

async function handleApiEvents({ req, res, origin, expectedDigest, onSubscribeEvents, waitUntilReady, activeStreams }) {
  if (!tokensMatch(expectedDigest, req.headers['x-study-token'])) {
    sendJson(res, 403, { ok: false, error: 'Forbidden', code: 'forbidden' }, origin);
    return;
  }
  if (typeof waitUntilReady === 'function') {
    await waitUntilReady();
    if (req.destroyed || res.destroyed || res.writableEnded) return;
  }
  if (typeof onSubscribeEvents !== 'function') {
    sendJson(res, 404, { ok: false, error: 'Events unavailable', code: 'not-found' }, origin);
    return;
  }
  serveSseEvents({ req, res, origin, applyCorsHeaders, onSubscribeEvents, activeStreams });
}

function validateHostAndOrigin(req, res, boundPort) {
  if (!isAllowedHost(req.headers.host, boundPort)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden host', code: 'forbidden-host' });
    return null;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!isAllowedOrigin(origin, boundPort)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden origin', code: 'forbidden-origin' });
    return null;
  }
  return origin;
}

const PREFLIGHT_PATHS = new Set(['/api/call', '/api/events']);

async function routeIncomingRequest(ctx) {
  const { req, res, boundPort, expectedDigest, onCall, onSubscribeEvents, waitUntilReady, activeStreams, uiRoot, token, injectDevToken, maxRequestBytes, maxRestoreBytes } = ctx;
  const origin = validateHostAndOrigin(req, res, boundPort);
  if (origin === null) return;

  const { pathname } = new URL(req.url || '/', `http://127.0.0.1:${boundPort}`);
  const routeKey = `${req.method} ${pathname}`;
  if (req.method === 'OPTIONS' && PREFLIGHT_PATHS.has(pathname)) {
    applyCorsHeaders(res, origin);
    res.writeHead(204);
    res.end();
    return;
  }
  if (routeKey === 'GET /health') { sendJson(res, 200, { ok: true }, origin); return; }
  if (routeKey === 'GET /api/events') { await handleApiEvents({ req, res, origin, expectedDigest, onSubscribeEvents, waitUntilReady, activeStreams }); return; }
  if (routeKey === 'POST /api/call') { await handleApiCall({ req, res, origin, expectedDigest, onCall, maxRequestBytes, maxRestoreBytes }); return; }
  if (req.method === 'GET' && uiRoot) { await serveStaticFile({ res, pathname, uiRoot, token, injectDevToken }); return; }
  sendJson(res, 404, { ok: false, error: 'Not found', code: 'not-found' }, origin);
}

function sendRouteError(res, error, origin) {
  if (res.headersSent || res.destroyed || res.writableEnded) return;
  const unavailable = error?.statusCode === 503;
  sendJson(
    res,
    unavailable ? 503 : 500,
    { ok: false, error: unavailable ? (error?.message || 'Service unavailable') : 'Internal server error', code: unavailable ? (error?.code || 'service-unavailable') : 'internal-error' },
    origin,
  );
}

const DEFAULT_SERVER_OPTIONS = Object.freeze({
  onSubscribeEvents: null,
  waitUntilReady: null,
  port: 0,
  serveUiDir: '',
  injectDevToken: false,
  maxRequestBytes: MAX_REQUEST_BYTES,
  maxRestoreBytes: MAX_RESTORE_REQUEST_BYTES,
});

/**
 * Start a loopback-only HTTP RPC server (`127.0.0.1:0` by default) with strict Host,
 * Origin, constant-time `X-Study-Token`, and body-size enforcement.
 */
export async function startLocalServer(rawOptions) {
  const {
    token, onCall, onSubscribeEvents, waitUntilReady, port,
    serveUiDir, injectDevToken, maxRequestBytes, maxRestoreBytes,
  } = { ...DEFAULT_SERVER_OPTIONS, ...rawOptions };
  if (typeof token !== 'string' || token.length < 16) {
    throw new Error('Local server requires a strong token');
  }
  const expectedDigest = sha256(token);
  const uiRoot = serveUiDir ? resolve(serveUiDir) : '';
  const activeStreams = new Set();
  let boundPort = port;

  const server = createServer((req, res) => {
    const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const safeOrigin = isAllowedOrigin(rawOrigin, boundPort) ? rawOrigin : '';
    void routeIncomingRequest({
      req, res, boundPort, expectedDigest, onCall, onSubscribeEvents, waitUntilReady, activeStreams, uiRoot, token, injectDevToken, maxRequestBytes, maxRestoreBytes,
    }).catch((error) => sendRouteError(res, error, safeOrigin));
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  boundPort = typeof addr === 'object' && addr ? addr.port : port;

  return {
    port: boundPort,
    baseUrl: `http://127.0.0.1:${boundPort}`,
    close: () => {
      for (const closeStream of [...activeStreams]) closeStream();
      const closing = new Promise((resolveClose) => server.close(() => resolveClose()));
      server.closeIdleConnections?.();
      server.closeAllConnections?.();
      return closing;
    },
  };
}
