import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { isVisionAssetPath, startLocalServer } from '../packages/studyhub-desktop/adapters/http/local-server.mjs';
import { openCachedImageAsset, openExternalUrl } from '../packages/studyhub-desktop/adapters/os/open-external.mjs';
import { MAX_LOCAL_IMAGE_BYTES } from '../lib/study-image-policy.js';

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const JPEG_BYTES = Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 1, 1, 0, 72]);
const WEBP_BYTES = Buffer.from('52494646180000005745425056503820', 'hex');
const GIF_BYTES = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00', 'latin1');

const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

function sha16OfRoot(root) {
  const canonical = process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

function rawHttpRequest({ port, method = 'GET', path, headers = {} }) {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolveReq({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
      });
    });
    req.on('error', rejectReq);
    req.end();
  });
}

test('local-server /api/vision-asset handles CORS preflight, token auth, magic-byte MIME, and containment guards', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'studyhub-vision-server-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const libraryRoot = join(workDir, 'library');
  const dshHome = join(workDir, 'dsh-home');
  const figureRoot = join(libraryRoot, 'attachments', 'figures');
  const outsideDir = join(workDir, 'outside');
  const cacheDir = join(dshHome, 'study', 'cache', 'vision', sha16OfRoot(libraryRoot));
  await mkdir(figureRoot, { recursive: true });
  await mkdir(outsideDir, { recursive: true });

  const pngHash = sha256Hex(PNG_BYTES);
  const jpgHash = sha256Hex(JPEG_BYTES);
  const webpHash = sha256Hex(WEBP_BYTES);
  const spoofHash = 'a'.repeat(64);
  const mismatchHash = 'b'.repeat(64);
  const escapeHash = 'c'.repeat(64);
  const missingHash = 'd'.repeat(64);
  const emptyHash = '1'.repeat(64);
  const oversizedHash = '2'.repeat(64);

  await writeFile(join(figureRoot, `${pngHash}.png`), PNG_BYTES);
  await writeFile(join(figureRoot, `${jpgHash}.jpg`), JPEG_BYTES);
  await writeFile(join(figureRoot, `${spoofHash}.png`), '<html><script>alert(1)</script></html>');
  await writeFile(join(figureRoot, `${mismatchHash}.png`), JPEG_BYTES);
  await writeFile(join(figureRoot, `${emptyHash}.png`), Buffer.alloc(0));
  await writeFile(join(figureRoot, `${oversizedHash}.png`), Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_LOCAL_IMAGE_BYTES)]));
  await writeFile(join(outsideDir, 'secret.png'), PNG_BYTES);

  const webpSubdir = join(cacheDir, webpHash.slice(0, 2));
  await mkdir(webpSubdir, { recursive: true });
  await writeFile(join(webpSubdir, `${webpHash}.webp`), WEBP_BYTES);

  let symlinkSupported = true;
  try {
    await symlink(join(outsideDir, 'secret.png'), join(figureRoot, `${escapeHash}.png`));
  } catch {
    symlinkSupported = false;
  }

  assert.equal(isVisionAssetPath(`/api/vision-asset/figure/${pngHash}`), true);
  assert.equal(isVisionAssetPath(`/api/vision-asset/cache/${webpHash}`), true);
  assert.equal(isVisionAssetPath(`/api/vision-asset/figure/${pngHash.toUpperCase()}`), false);
  assert.equal(isVisionAssetPath('/api/vision-asset/other/' + pngHash), false);
  assert.equal(isVisionAssetPath('/api/vision-asset/figure/not-hex'), false);

  const token = randomBytes(32).toString('hex');
  const server = await startLocalServer({
    token,
    onCall: async () => ({ ok: true }),
    visionAssetRoots: { libraryRoot, dshHome },
  });
  t.after(() => server.close());

  const host = `127.0.0.1:${server.port}`;

  // 1. CORS preflight OPTIONS -> 204 + CORS headers
  const preflight = await rawHttpRequest({
    port: server.port,
    method: 'OPTIONS',
    path: `/api/vision-asset/figure/${pngHash}`,
    headers: { host, origin: 'tauri://localhost' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers['access-control-allow-origin'], 'tauri://localhost');
  assert.match(String(preflight.headers['access-control-allow-headers']), /X-Study-Token/i);
  assert.match(String(preflight.headers['access-control-allow-methods']), /GET/);

  const cachePreflight = await rawHttpRequest({
    port: server.port,
    method: 'OPTIONS',
    path: `/api/vision-asset/cache/${webpHash}`,
    headers: { host, origin: `http://127.0.0.1:${server.port}` },
  });
  assert.equal(cachePreflight.status, 204);
  assert.equal(cachePreflight.headers['access-control-allow-origin'], `http://127.0.0.1:${server.port}`);

  // 2. Missing / wrong X-Study-Token -> 403
  const missingTok = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${pngHash}`,
    headers: { host, origin: 'tauri://localhost' },
  });
  assert.equal(missingTok.status, 403);

  const wrongTok = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${pngHash}`,
    headers: { host, origin: 'tauri://localhost', 'x-study-token': '0'.repeat(token.length) },
  });
  assert.equal(wrongTok.status, 403);

  // 3. Valid token -> exact bytes and verified Content-Type for figure (.png, .jpg) and cache (.webp)
  const pngRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${pngHash}`,
    headers: { host, origin: 'tauri://localhost', 'x-study-token': token },
  });
  assert.equal(pngRes.status, 200);
  assert.equal(pngRes.headers['content-type'], 'image/png');
  assert.equal(pngRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(pngRes.headers['access-control-allow-origin'], 'tauri://localhost');
  assert.deepEqual(pngRes.body, PNG_BYTES);

  const jpgRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${jpgHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(jpgRes.status, 200);
  assert.equal(jpgRes.headers['content-type'], 'image/jpeg');
  assert.deepEqual(jpgRes.body, JPEG_BYTES);

  const webpRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/cache/${webpHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(webpRes.status, 200);
  assert.equal(webpRes.headers['content-type'], 'image/webp');
  assert.deepEqual(webpRes.body, WEBP_BYTES);

  // 4. Invalid sha256 / kind / traversal -> 400 ASSET_ACCESS_DENIED
  for (const badPath of [
    '/api/vision-asset/figure/not-64-hex',
    `/api/vision-asset/figure/${pngHash.toUpperCase()}`,
    `/api/vision-asset/unknown/${pngHash}`,
    '/api/vision-asset/figure/..%2f..%2fetc%2fpasswd',
    '/api/vision-asset/figure/..',
  ]) {
    const badRes = await rawHttpRequest({
      port: server.port,
      path: badPath,
      headers: { host, 'x-study-token': token },
    });
    assert.equal(badRes.status, 400, `expected 400 for ${badPath}`);
    assert.equal(JSON.parse(badRes.text).code, 'ASSET_ACCESS_DENIED');
  }

  // 5. Spoofed HTML & MIME-extension mismatch -> 415 IMAGE_PAYLOAD_REJECTED
  const spoofRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${spoofHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(spoofRes.status, 415);
  assert.equal(JSON.parse(spoofRes.text).code, 'IMAGE_PAYLOAD_REJECTED');

  const mismatchRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${mismatchHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(mismatchRes.status, 415);
  assert.equal(JSON.parse(mismatchRes.text).code, 'IMAGE_PAYLOAD_REJECTED');

  const emptyRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${emptyHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(emptyRes.status, 415);
  assert.equal(JSON.parse(emptyRes.text).code, 'IMAGE_PAYLOAD_REJECTED');

  const oversizedRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${oversizedHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(oversizedRes.status, 413);
  assert.equal(JSON.parse(oversizedRes.text).code, 'IMAGE_PAYLOAD_REJECTED');

  // 6. Symlink escape outside root -> 403 ASSET_ACCESS_DENIED
  if (symlinkSupported) {
    const escapeRes = await rawHttpRequest({
      port: server.port,
      path: `/api/vision-asset/figure/${escapeHash}`,
      headers: { host, 'x-study-token': token },
    });
    assert.equal(escapeRes.status, 403);
    assert.equal(JSON.parse(escapeRes.text).code, 'ASSET_ACCESS_DENIED');
  }

  // 7. Missing valid hash -> 404
  const missingRes = await rawHttpRequest({
    port: server.port,
    path: `/api/vision-asset/figure/${missingHash}`,
    headers: { host, 'x-study-token': token },
  });
  assert.equal(missingRes.status, 404);
});

test('openCachedImageAsset enforces 5 security gates across Linux, macOS, and Windows', async (t) => {
  const workDir = await mkdtemp(join(tmpdir(), 'studyhub-vision-opener-'));
  t.after(() => rm(workDir, { recursive: true, force: true }));

  const libraryRoot = join(workDir, 'library');
  const dshHome = join(workDir, 'dsh-home');
  const figureRoot = join(libraryRoot, 'attachments', 'figures');
  const outsideDir = join(workDir, 'outside');
  const commaDir = join(workDir, 'bad,dir');
  const cacheDir = join(dshHome, 'study', 'cache', 'vision', sha16OfRoot(libraryRoot));
  await mkdir(figureRoot, { recursive: true });
  await mkdir(outsideDir, { recursive: true });
  await mkdir(commaDir, { recursive: true });
  await mkdir(join(cacheDir, 'assets', '12'), { recursive: true });

  const pngHash = sha256Hex(PNG_BYTES);
  const jpgHash = sha256Hex(JPEG_BYTES);
  const gifHash = sha256Hex(GIF_BYTES);
  const spoofHash = 'e'.repeat(64);
  const mismatchHash = 'f'.repeat(64);
  const escapeHash = '9'.repeat(64);
  const cacheHash = `12${'3'.repeat(62)}`;

  await writeFile(join(figureRoot, `${pngHash}.png`), PNG_BYTES);
  await writeFile(join(figureRoot, `${jpgHash}.jpg`), JPEG_BYTES);
  await writeFile(join(figureRoot, `${gifHash}.gif`), GIF_BYTES);
  await writeFile(join(figureRoot, `${spoofHash}.png`), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await writeFile(join(figureRoot, `${mismatchHash}.png`), JPEG_BYTES);
  await writeFile(join(outsideDir, 'outside.png'), PNG_BYTES);
  await writeFile(join(commaDir, `${pngHash}.png`), PNG_BYTES);
  await writeFile(join(cacheDir, 'assets', '12', `${cacheHash}.png`), PNG_BYTES);

  let symlinkSupported = true;
  try {
    await symlink(join(outsideDir, 'outside.png'), join(figureRoot, `${escapeHash}.png`));
  } catch {
    symlinkSupported = false;
  }

  const calls = [];
  const spyLaunch = (command, args) => calls.push({ command, args });

  // Gate 1: Reject non-64-hex
  for (const badHash of ['', 'abc', pngHash.toUpperCase(), '../secret', null]) {
    const res = await openCachedImageAsset(badHash, { rootDir: figureRoot, launch: spyLaunch });
    assert.equal(res.ok, false);
    assert.equal(res.reason, 'invalid-hash');
  }

  // Gate 2: Reject .svg and non-allowlisted extensions
  const svgExtRes = await openCachedImageAsset(pngHash, { rootDir: figureRoot, ext: '.svg', launch: spyLaunch });
  assert.equal(svgExtRes.ok, false);
  assert.equal(svgExtRes.reason, 'invalid-extension');

  const svgPathRes = await openCachedImageAsset(pngHash, { rootDir: figureRoot, filePath: `${pngHash}.svg`, launch: spyLaunch });
  assert.equal(svgPathRes.ok, false);
  assert.equal(svgPathRes.reason, 'invalid-extension');

  const jpegExtRes = await openCachedImageAsset(jpgHash, { rootDir: figureRoot, ext: '.jpeg', launch: spyLaunch });
  assert.equal(jpegExtRes.ok, false);
  assert.equal(jpegExtRes.reason, 'invalid-extension');

  // Gate 3: Reject .. traversal & symlink escape
  const traversalRes = await openCachedImageAsset(pngHash, {
    rootDir: figureRoot,
    relativePath: `../outside/${pngHash}.png`,
    launch: spyLaunch,
  });
  assert.equal(traversalRes.ok, false);
  assert.equal(traversalRes.reason, 'path-traversal');

  if (symlinkSupported) {
    const symlinkRes = await openCachedImageAsset(escapeHash, { rootDir: figureRoot, launch: spyLaunch });
    assert.equal(symlinkRes.ok, false);
    assert.equal(symlinkRes.reason, 'symlink-escape');
  }

  // Gate 4: Reject spoofed SVG/HTML and extension/magic mismatch
  const spoofRes = await openCachedImageAsset(spoofHash, { rootDir: figureRoot, launch: spyLaunch });
  assert.equal(spoofRes.ok, false);
  assert.equal(spoofRes.reason, 'invalid-magic');

  const mismatchRes = await openCachedImageAsset(mismatchHash, { rootDir: figureRoot, launch: spyLaunch });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.reason, 'invalid-magic');

  // Gate 5 (Linux): headless returns { ok: false, reason: 'headless' } without launching
  const headlessRes = await openCachedImageAsset(pngHash, {
    rootDir: figureRoot,
    platform: 'linux',
    env: {},
    launch: spyLaunch,
  });
  assert.deepEqual(headlessRes, { ok: false, reason: 'headless' });
  assert.equal(calls.length, 0);

  // Gate 5 (Linux): with $DISPLAY or $WAYLAND_DISPLAY -> launches xdg-open with realpath
  const x11Res = await openCachedImageAsset(jpgHash, {
    rootDir: figureRoot,
    platform: 'linux',
    env: { DISPLAY: ':0' },
    launch: spyLaunch,
  });
  assert.equal(x11Res.ok, true);
  assert.equal(x11Res.mimeType, 'image/jpeg');
  assert.deepEqual(calls.at(-1), { command: '/usr/bin/xdg-open', args: [x11Res.path] });

  if (symlinkSupported) {
    // Symlinked ancestor directory (e.g. macOS /var -> /private/var or symlinked $HOME)
    const realBase = join(workDir, 'real-base');
    const aliasBase = join(workDir, 'alias-base');
    const realFigDir = join(realBase, 'figures');
    await mkdir(realFigDir, { recursive: true });
    await writeFile(join(realFigDir, `${pngHash}.png`), PNG_BYTES);
    await symlink(realBase, aliasBase);

    const aliasFigDir = join(aliasBase, 'figures');
    const aliasOk = await openCachedImageAsset(pngHash, {
      rootDir: aliasFigDir,
      filePath: join(aliasFigDir, `${pngHash}.png`),
      platform: 'linux',
      env: { DISPLAY: ':0' },
      launch: spyLaunch,
    });
    assert.equal(aliasOk.ok, true);
    assert.equal(aliasOk.mimeType, 'image/png');

    const aliasTraversal = await openCachedImageAsset(pngHash, {
      rootDir: aliasFigDir,
      relativePath: `../outside/${pngHash}.png`,
      platform: 'linux',
      env: { DISPLAY: ':0' },
      launch: spyLaunch,
    });
    assert.equal(aliasTraversal.ok, false);
    assert.equal(aliasTraversal.reason, 'path-traversal');
  }

  const waylandRes = await openCachedImageAsset(gifHash, {
    rootDir: figureRoot,
    platform: 'linux',
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    launch: spyLaunch,
  });
  assert.equal(waylandRes.ok, true);
  assert.equal(waylandRes.mimeType, 'image/gif');

  // Gate 5 (Windows): uses comma/control-char-free pathToFileURL(realTarget).href
  const winCommaRes = await openCachedImageAsset(pngHash, {
    rootDir: commaDir,
    platform: 'win32',
    launch: spyLaunch,
  });
  assert.equal(winCommaRes.ok, false);
  assert.equal(winCommaRes.reason, 'unsafe-url');

  const winCountBefore = calls.length;
  const winOkRes = await openCachedImageAsset(pngHash, {
    rootDir: figureRoot,
    platform: 'win32',
    launch: spyLaunch,
  });
  assert.equal(winOkRes.ok, true);
  assert.equal(winOkRes.url, pathToFileURL(winOkRes.path).href);
  assert.equal(calls.length, winCountBefore + 1);
  assert.match(calls.at(-1).command, /rundll32\.exe$/i);
  assert.deepEqual(calls.at(-1).args, ['url.dll,FileProtocolHandler', winOkRes.url]);

  // Gate 5 (macOS) + cache layout via libraryRoot & dshHome
  const macRes = await openCachedImageAsset(cacheHash, {
    kind: 'cache',
    libraryRoot,
    dshHome,
    platform: 'darwin',
    launch: spyLaunch,
  });
  assert.equal(macRes.ok, true);
  assert.equal(macRes.mimeType, 'image/png');
  assert.deepEqual(calls.at(-1), { command: '/usr/bin/open', args: [macRes.path] });

  // Existing openExternalUrl keeps http/https validation via injected launcher
  const extRes = openExternalUrl('https://example.com/docs', { platform: 'linux', launch: spyLaunch });
  assert.equal(extRes.ok, true);
  assert.equal(extRes.url, 'https://example.com/docs');
  assert.throws(() => openExternalUrl('file:///etc/passwd', { platform: 'linux', launch: spyLaunch }), { code: 'link-refused' });
});
