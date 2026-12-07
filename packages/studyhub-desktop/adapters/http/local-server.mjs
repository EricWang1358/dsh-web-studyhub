import { createHash, timingSafeEqual } from 'node:crypto';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { MAX_OFFICE_BYTES } from '../../../../lib/office/limits.js';
import { logError } from '../../../../lib/runtime/diagnostic-log.js';
import { resolveDshHome } from '../../../../lib/runtime/dsh-home.js';
import { detectRasterImageMime, MAX_LOCAL_IMAGE_BYTES } from '../../../../lib/study-image-policy.js';
import { redactErrorForLog } from '../../domain/redact.js';
import { serveSseEvents } from './sse-events.mjs';

// Matches lib/documents.js without pulling 70 document-parser modules before listen().
export const MAX_REQUEST_BYTES = Math.ceil(MAX_OFFICE_BYTES / 3) * 4 + 1024 * 1024;
export const MAX_RESTORE_REQUEST_BYTES = 64 * 1024 * 1024;

const TAURI_ORIGINS = new Set(['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']);

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
});
const VISION_ASSET_PATH_RE = /^\/api\/vision-asset\/(cache|figure)\/([a-f0-9]{64})$/;
const VISION_IMAGE_MIME = Object.freeze({ '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' });

/** Match dynamic Desktop vision asset routes (`/api/vision-asset/:kind/:sha256`). */
export function isVisionAssetPath(pathname) { return VISION_ASSET_PATH_RE.test(String(pathname || '')); }

function sha256(value) { return createHash('sha256').update(String(value), 'utf8').digest(); }

function tokensMatch(expectedDigest, candidate) {
  return typeof candidate === 'string' && Boolean(candidate) && timingSafeEqual(expectedDigest, sha256(candidate));
}

function isAllowedHost(hostHeader, boundPort) {
  if (typeof hostHeader !== 'string' || !hostHeader) return false;
  return new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`]).has(hostHeader.trim().toLowerCase());
}

function isAllowedOrigin(originHeader, boundPort) {
  if (!originHeader) return true;
  if (typeof originHeader !== 'string') return false;
  const origin = originHeader.trim();
  return TAURI_ORIGINS.has(origin) || origin === `http://127.0.0.1:${boundPort}` || origin === `http://localhost:${boundPort}`;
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
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(JSON.stringify(payload));
}

function isInsideRoot(targetPath, rootPath) {
  const normTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const normRoot = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath;
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
  return normTarget.startsWith(prefix);
}

function resolveVisionRootDir(kind, visionAssetRoots) {
  const cfg = typeof visionAssetRoots === 'function' ? visionAssetRoots() : visionAssetRoots;
  if (!cfg || typeof cfg !== 'object') return '';
  if (kind === 'figure') {
    if (cfg.figure) return resolve(String(cfg.figure));
    return cfg.libraryRoot ? join(resolve(String(cfg.libraryRoot)), 'attachments', 'figures') : '';
  }
  if (cfg.cache) return resolve(String(cfg.cache));
  if (!cfg.libraryRoot) return '';
  const canonical = process.platform === 'win32' ? resolve(String(cfg.libraryRoot)).toLowerCase() : resolve(String(cfg.libraryRoot));
  const sha16 = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  const homeDir = cfg.dshHome ? resolve(String(cfg.dshHome)) : resolveDshHome({ env: cfg.env });
  return join(homeDir, 'study', 'cache', 'vision', sha16);
}

function visionAssetCandidates(realRoot, kind, hash) {
  const exts = Object.keys(VISION_IMAGE_MIME);
  const prefix = hash.slice(0, 2);
  if (kind === 'figure') return exts.map((ext) => ({ ext, path: join(realRoot, `${hash}${ext}`) }));
  const dirs = [join(realRoot, 'assets', prefix), join(realRoot, prefix), realRoot];
  return dirs.flatMap((dir) => exts.map((ext) => ({ ext, path: join(dir, `${hash}${ext}`) })));
}

async function readVerifiedVisionAsset(realTarget, expectedExt, size) {
  if (size === 0) return { status: 415, error: 'Unsupported or invalid raster image', code: 'IMAGE_PAYLOAD_REJECTED' };
  if (size > MAX_LOCAL_IMAGE_BYTES) return { status: 413, error: 'Image asset exceeds maximum size', code: 'IMAGE_PAYLOAD_REJECTED' };
  const data = await readFile(realTarget);
  const mime = detectRasterImageMime(data);
  if (!mime || mime !== VISION_IMAGE_MIME[expectedExt]) {
    return { status: 415, error: 'Unsupported or invalid raster image', code: 'IMAGE_PAYLOAD_REJECTED' };
  }
  return { status: 200, data, mime };
}

async function resolveVisionAssetFile(rootDir, kind, hash) {
  let realRoot;
  try { realRoot = await realpath(rootDir); } catch { return { status: 404, error: 'Not found', code: 'not-found' }; }
  for (const candidate of visionAssetCandidates(realRoot, kind, hash)) {
    const exists = await lstat(candidate.path).then(() => true, () => false);
    if (!exists) continue;
    let realTarget;
    try { realTarget = await realpath(candidate.path); } catch { continue; }
    if (!isInsideRoot(realTarget, realRoot)) {
      return { status: 403, error: 'Forbidden', code: 'ASSET_ACCESS_DENIED' };
    }
    const info = await stat(realTarget).catch(() => null);
    if (!info?.isFile()) continue;
    return readVerifiedVisionAsset(realTarget, candidate.ext, info.size);
  }
  return { status: 404, error: 'Not found', code: 'not-found' };
}

async function handleVisionAsset({ req, res, origin, expectedDigest, pathname, visionAssetRoots }) {
  if (!tokensMatch(expectedDigest, req.headers['x-study-token'])) {
    sendJson(res, 403, { ok: false, error: 'Forbidden', code: 'forbidden' }, origin);
    return;
  }
  const match = VISION_ASSET_PATH_RE.exec(pathname);
  if (!match) {
    sendJson(res, 400, { ok: false, error: 'Invalid vision asset path', code: 'ASSET_ACCESS_DENIED' }, origin);
    return;
  }
  const rootDir = resolveVisionRootDir(match[1], visionAssetRoots);
  if (!rootDir) { sendJson(res, 404, { ok: false, error: 'Not found', code: 'not-found' }, origin); return; }
  const found = await resolveVisionAssetFile(rootDir, match[1], match[2]);
  if (found.status !== 200) {
    sendJson(res, found.status, { ok: false, error: found.error, code: found.code }, origin);
    return;
  }
  applyCorsHeaders(res, origin);
  res.writeHead(200, {
    'Content-Type': found.mime,
    'Content-Length': found.data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(found.data);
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
      if (total > hardLimit) { done = true; rejectBody(Object.assign(new Error('Request body too large'), { statusCode: 413 })); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolveBody({ raw: Buffer.concat(chunks).toString('utf8'), bytes: total }); } });
    req.on('error', (error) => { if (!done) { done = true; rejectBody(error); } });
  });
}

async function serveStaticFile({ res, pathname, uiRoot, token, injectDevToken }) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  let decoded;
  try { decoded = decodeURIComponent(safePath); } catch { sendJson(res, 400, { ok: false, error: 'Bad path' }); return; }
  const resolved = resolve(uiRoot, `.${decoded}`);
  const rootPrefix = uiRoot.endsWith(sep) ? uiRoot : `${uiRoot}${sep}`;
  if (resolved !== uiRoot && !resolved.startsWith(rootPrefix)) { sendJson(res, 403, { ok: false, error: 'Forbidden' }); return; }
  try {
    const info = await stat(resolved);
    if (!info.isFile()) { sendJson(res, 404, { ok: false, error: 'Not found' }); return; }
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
  } catch { sendJson(res, 404, { ok: false, error: 'Not found' }); }
}

function validateApiPayload(payload, bytes, maxRequestBytes) {
  if (bytes > maxRequestBytes && payload?.action !== 'restore') return { ok: false, status: 413, error: 'Request body too large', code: 'payload-too-large' };
  const validAction = payload && typeof payload === 'object' && typeof payload.action === 'string' && payload.action;
  if (!validAction) return { ok: false, status: 400, error: 'Missing action', code: 'invalid-request' };
  return { ok: true, action: payload.action, args: payload.args && typeof payload.args === 'object' ? payload.args : {} };
}

async function parseApiRequestBody(req, { maxRequestBytes, maxRestoreBytes }) {
  let bodyInfo;
  try { bodyInfo = await readBoundedBody(req, maxRestoreBytes); } catch (error) {
    const tooLarge = error?.statusCode === 413;
    return { ok: false, status: tooLarge ? 413 : 400, error: error?.message || 'Invalid body', code: tooLarge ? 'payload-too-large' : 'bad-request' };
  }
  let payload;
  try { payload = JSON.parse(bodyInfo.raw); } catch { return { ok: false, status: 400, error: 'Invalid JSON', code: 'invalid-json' }; }
  return validateApiPayload(payload, bodyInfo.bytes, maxRequestBytes);
}

async function handleApiCall({ req, res, origin, expectedDigest, onCall, maxRequestBytes, maxRestoreBytes }) {
  if (!tokensMatch(expectedDigest, req.headers['x-study-token'])) { sendJson(res, 403, { ok: false, error: 'Forbidden', code: 'forbidden' }, origin); return; }
  const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') { sendJson(res, 415, { ok: false, error: 'Expected application/json', code: 'unsupported-media-type' }, origin); return; }
  const parsed = await parseApiRequestBody(req, { maxRequestBytes, maxRestoreBytes });
  if (!parsed.ok) {
    const opts = parsed.status === 413 ? { origin, headers: { Connection: 'close' } } : origin;
    if (parsed.status === 413) req.resume();
    sendJson(res, parsed.status, { ok: false, error: parsed.error, code: parsed.code }, opts);
    return;
  }
  sendJson(res, 200, await onCall(parsed.action, parsed.args), origin);
}

async function handleApiEvents({ req, res, origin, expectedDigest, onSubscribeEvents, waitUntilReady, activeStreams }) {
  if (!tokensMatch(expectedDigest, req.headers['x-study-token'])) { sendJson(res, 403, { ok: false, error: 'Forbidden', code: 'forbidden' }, origin); return; }
  if (typeof waitUntilReady === 'function') {
    await waitUntilReady();
    if (req.destroyed || res.destroyed || res.writableEnded) return;
  }
  if (typeof onSubscribeEvents !== 'function') { sendJson(res, 404, { ok: false, error: 'Events unavailable', code: 'not-found' }, origin); return; }
  serveSseEvents({ req, res, origin, applyCorsHeaders, onSubscribeEvents, activeStreams });
}

function validateHostAndOrigin(req, res, boundPort) {
  if (!isAllowedHost(req.headers.host, boundPort)) { sendJson(res, 403, { ok: false, error: 'Forbidden host', code: 'forbidden-host' }); return null; }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (!isAllowedOrigin(origin, boundPort)) { sendJson(res, 403, { ok: false, error: 'Forbidden origin', code: 'forbidden-origin' }); return null; }
  return origin;
}

const PREFLIGHT_PATHS = new Set(['/api/call', '/api/events']);
const EXACT_ROUTES = {
  'GET /health': ({ res, origin }) => sendJson(res, 200, { ok: true }, origin),
  'GET /api/events': (ctx) => handleApiEvents(ctx),
  'POST /api/call': (ctx) => handleApiCall(ctx),
};

async function routeIncomingRequest(ctx) {
  const { req, res, boundPort, expectedDigest, uiRoot, token, injectDevToken, visionAssetRoots } = ctx;
  const origin = validateHostAndOrigin(req, res, boundPort);
  if (origin === null) return;
  const { pathname } = new URL(req.url || '/', `http://127.0.0.1:${boundPort}`);
  const routeKey = `${req.method} ${pathname}`;
  if (req.method === 'OPTIONS' && (PREFLIGHT_PATHS.has(pathname) || isVisionAssetPath(pathname))) {
    applyCorsHeaders(res, origin);
    res.writeHead(204);
    res.end();
    return;
  }
  if (Object.hasOwn(EXACT_ROUTES, routeKey)) { await EXACT_ROUTES[routeKey]({ ...ctx, origin }); return; }
  if (req.method === 'GET' && pathname.startsWith('/api/vision-asset/')) { await handleVisionAsset({ req, res, origin, expectedDigest, pathname, visionAssetRoots }); return; }
  if (req.method === 'GET' && uiRoot) { await serveStaticFile({ res, pathname, uiRoot, token, injectDevToken }); return; }
  sendJson(res, 404, { ok: false, error: 'Not found', code: 'not-found' }, origin);
}

function safeRouteAction(req) {
  const method = typeof req?.method === 'string' && req.method ? req.method : 'UNKNOWN';
  try { return `${method}:${new URL(req?.url || '/', 'http://127.0.0.1').pathname || '/'}`; } catch { return `${method}:/`; }
}

function logUnexpectedRouteError({ req, res, error, logger }) {
  const redacted = redactErrorForLog(error);
  const code = typeof redacted?.code === 'string' && redacted.code ? redacted.code : 'internal-error';
  logError({ module: 'desktop/local-server', action: safeRouteAction(req), code, message: 'Unexpected local server route error', error: redacted, meta: { status: 500, headersSent: Boolean(res.headersSent) }, logger: typeof logger === 'function' ? logger : undefined });
}

function routeErrorResponse(error) {
  try { if (error?.statusCode === 503) return { status: 503, body: { ok: false, error: error?.message || 'Service unavailable', code: error?.code || 'service-unavailable' } }; } catch { /* fall through */ }
  return { status: 500, body: { ok: false, error: 'Internal server error', code: 'internal-error' } };
}

function sendRouteError({ req, res, error, origin, logger }) {
  const reply = routeErrorResponse(error);
  if (reply.status === 500) logUnexpectedRouteError({ req, res, error, logger });
  if (res.headersSent || res.destroyed || res.writableEnded) return;
  sendJson(res, reply.status, reply.body, origin);
}

const DEFAULT_SERVER_OPTIONS = Object.freeze({
  onSubscribeEvents: null, waitUntilReady: null, port: 0, serveUiDir: '', injectDevToken: false,
  maxRequestBytes: MAX_REQUEST_BYTES, maxRestoreBytes: MAX_RESTORE_REQUEST_BYTES, visionAssetRoots: null, logger: null,
});

/**
 * Start a loopback-only HTTP RPC server (`127.0.0.1:0` by default) with strict Host,
 * Origin, constant-time `X-Study-Token`, and body-size enforcement.
 */
export async function startLocalServer(rawOptions) {
  const opts = { ...DEFAULT_SERVER_OPTIONS, ...rawOptions };
  if (typeof opts.token !== 'string' || opts.token.length < 16) throw new Error('Local server requires a strong token');
  const expectedDigest = sha256(opts.token);
  const uiRoot = opts.serveUiDir ? resolve(opts.serveUiDir) : '';
  const activeStreams = new Set();
  let boundPort = opts.port;

  const server = createServer((req, res) => {
    const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const safeOrigin = isAllowedOrigin(rawOrigin, boundPort) ? rawOrigin : '';
    void routeIncomingRequest({ ...opts, req, res, boundPort, expectedDigest, activeStreams, uiRoot })
      .catch((error) => sendRouteError({ req, res, error, origin: safeOrigin, logger: opts.logger }));
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(opts.port, '127.0.0.1', () => { server.removeListener('error', rejectListen); resolveListen(); });
  });
  const addr = server.address();
  boundPort = typeof addr === 'object' && addr ? addr.port : opts.port;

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
