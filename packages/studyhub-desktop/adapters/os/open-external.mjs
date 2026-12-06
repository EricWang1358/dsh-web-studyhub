import { createHash } from 'node:crypto';
import { lstat, open, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve, sep, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveDshHome } from '../../../../lib/runtime/dsh-home.js';
import { detectRasterImageMime } from '../../../../lib/study-image-policy.js';
import { openableExternalUrl } from '../../domain/shim-parser.js';
import { spawnDetached } from '../cli/process-runner.mjs';

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const UNSAFE_WIN_CHAR_RE = /[,\x00-\x1f\x7f]/;
const ALLOWED_IMAGE_MIME = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
});

function systemProgram(...parts) {
  return win32.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', ...parts);
}

function openerCommand(platform) {
  if (platform === 'win32') {
    return { command: systemProgram('rundll32.exe'), prefixArgs: ['url.dll,FileProtocolHandler'] };
  }
  if (platform === 'darwin') {
    return { command: '/usr/bin/open', prefixArgs: [] };
  }
  return { command: '/usr/bin/xdg-open', prefixArgs: [] };
}

/**
 * Open a strictly validated `http:`/`https:` URL in the OS default browser without shell interpolation.
 */
export function openExternalUrl(value, { platform = process.platform, launch = spawnDetached } = {}) {
  const safeUrl = openableExternalUrl(value);
  if (!safeUrl) {
    throw Object.assign(new Error('仅允许打开有效的 http:// 或 https:// 链接'), { code: 'link-refused' });
  }
  const { command, prefixArgs } = openerCommand(platform);
  launch(command, [...prefixArgs, safeUrl]);
  return { ok: true, url: safeUrl };
}

function isInsideRoot(targetPath, rootPath) {
  const normTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const normRoot = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath;
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
  return normTarget.startsWith(prefix);
}

function resolveAssetRootDir(options) {
  if (options.rootDir) return resolve(String(options.rootDir));
  const kind = options.kind === 'cache' ? 'cache' : 'figure';
  if (kind === 'figure') {
    if (options.figureRoot) return resolve(String(options.figureRoot));
    return options.libraryRoot ? join(resolve(String(options.libraryRoot)), 'attachments', 'figures') : '';
  }
  if (options.cacheRoot) return resolve(String(options.cacheRoot));
  if (!options.libraryRoot) return '';
  const canonical = process.platform === 'win32'
    ? resolve(String(options.libraryRoot)).toLowerCase()
    : resolve(String(options.libraryRoot));
  const sha16 = createHash('sha256').update(canonical).digest('hex').slice(0, 16);
  const homeDir = options.dshHome
    ? resolve(String(options.dshHome))
    : resolveDshHome({ env: options.env, home: options.home });
  return join(homeDir, 'study', 'cache', 'vision', sha16);
}

function validateAssetExtension(options) {
  const rawPath = options.filePath ?? options.relativePath;
  if (rawPath !== undefined) {
    if (typeof rawPath !== 'string' || !rawPath || rawPath.includes('\0')) {
      return { ok: false, reason: 'invalid-path', code: 'ASSET_ACCESS_DENIED' };
    }
    const pathExt = extname(rawPath).toLowerCase();
    if (!Object.hasOwn(ALLOWED_IMAGE_MIME, pathExt)) {
      return { ok: false, reason: 'invalid-extension', code: 'ASSET_ACCESS_DENIED' };
    }
  }
  if (options.ext !== undefined) {
    const optExt = String(options.ext).toLowerCase();
    if (!Object.hasOwn(ALLOWED_IMAGE_MIME, optExt)) {
      return { ok: false, reason: 'invalid-extension', code: 'ASSET_ACCESS_DENIED' };
    }
    if (rawPath !== undefined && extname(rawPath).toLowerCase() !== optExt) {
      return { ok: false, reason: 'invalid-extension', code: 'ASSET_ACCESS_DENIED' };
    }
  }
  return { ok: true };
}

function explicitAssetCandidate(roots, assetHash, rawPath) {
  if (rawPath.split(/[\\/]/).includes('..')) {
    return { ok: false, reason: 'path-traversal', code: 'ASSET_ACCESS_DENIED' };
  }
  const resolved = isAbsolute(rawPath) ? resolve(rawPath) : resolve(roots.resolvedRoot, rawPath);
  if (!isInsideRoot(resolved, roots.resolvedRoot) && !isInsideRoot(resolved, roots.realRoot)) {
    return { ok: false, reason: 'path-traversal', code: 'ASSET_ACCESS_DENIED' };
  }
  const ext = extname(resolved).toLowerCase();
  if (basename(resolved, ext) !== assetHash) {
    return { ok: false, reason: 'invalid-hash', code: 'ASSET_ACCESS_DENIED' };
  }
  return { ok: true, candidates: [{ ext, path: resolved }] };
}

function candidateAssetPaths(roots, assetHash, options) {
  const rawPath = options.filePath ?? options.relativePath;
  if (rawPath !== undefined) return explicitAssetCandidate(roots, assetHash, rawPath);
  const exts = options.ext !== undefined ? [String(options.ext).toLowerCase()] : Object.keys(ALLOWED_IMAGE_MIME);
  const prefix = assetHash.slice(0, 2);
  const dirs = options.kind === 'cache' ? [join(roots.realRoot, 'assets', prefix), join(roots.realRoot, prefix), roots.realRoot] : [roots.realRoot];
  return { ok: true, candidates: dirs.flatMap((dir) => exts.map((ext) => ({ ext, path: join(dir, `${assetHash}${ext}`) }))) };
}

async function readVerifiedImageMime(filePath, expectedExt) {
  let fh;
  try {
    fh = await open(filePath, 'r');
    const buf = Buffer.allocUnsafe(64);
    const { bytesRead } = await fh.read(buf, 0, 64, 0);
    if (bytesRead < 8) return null;
    const detected = detectRasterImageMime(buf.subarray(0, bytesRead));
    return detected && detected === ALLOWED_IMAGE_MIME[expectedExt] ? detected : null;
  } finally {
    await fh?.close();
  }
}

async function resolveAndVerifyAsset(realRoot, candidates) {
  for (const candidate of candidates) {
    const exists = await lstat(candidate.path).then(() => true, () => false);
    if (!exists) continue;
    let realTarget;
    try { realTarget = await realpath(candidate.path); } catch { continue; }
    if (!isInsideRoot(realTarget, realRoot)) {
      return { ok: false, reason: 'symlink-escape', code: 'ASSET_ACCESS_DENIED' };
    }
    const info = await stat(realTarget).catch(() => null);
    if (!info?.isFile()) continue;
    const mimeType = await readVerifiedImageMime(realTarget, candidate.ext);
    if (!mimeType) {
      return { ok: false, reason: 'invalid-magic', code: 'ASSET_ACCESS_DENIED' };
    }
    return { ok: true, realTarget, mimeType };
  }
  return { ok: false, reason: 'not-found' };
}

function isHeadlessLinux(platform, env) {
  if (platform !== 'linux') return false;
  return !String(env?.DISPLAY || '').trim() && !String(env?.WAYLAND_DISPLAY || '').trim();
}

function safeWinFileUrl(realTarget) {
  const fileUrl = pathToFileURL(realTarget).href;
  const safe = fileUrl.startsWith('file://') && !UNSAFE_WIN_CHAR_RE.test(realTarget) && !UNSAFE_WIN_CHAR_RE.test(fileUrl);
  return safe ? fileUrl : '';
}

function launchVerifiedAsset(realTarget, mimeType, options) {
  const { platform = process.platform, env = process.env, launch = spawnDetached } = options;
  if (isHeadlessLinux(platform, env)) return { ok: false, reason: 'headless' };
  const { command, prefixArgs } = openerCommand(platform);
  if (platform === 'win32') {
    const fileUrl = safeWinFileUrl(realTarget);
    if (!fileUrl) return { ok: false, reason: 'unsafe-url', code: 'ASSET_ACCESS_DENIED' };
    launch(command, [...prefixArgs, fileUrl]);
    return { ok: true, path: realTarget, url: fileUrl, mimeType };
  }
  launch(command, [...prefixArgs, realTarget]);
  return { ok: true, path: realTarget, mimeType };
}

/**
 * Open a cached or attached raster image asset in the OS default viewer behind 5 security gates:
 * (1) 64-char lowercase sha256 hash; (2) `{.png,.jpg,.webp,.gif}` extension allowlist;
 * (3) `realpath` containment inside cache/figure root; (4) magic-byte verification;
 * (5) comma/control-char-free `file://` URL on Windows and display check on Linux.
 */
export async function openCachedImageAsset(assetHash, options = {}) {
  if (typeof assetHash !== 'string' || !SHA256_HEX_RE.test(assetHash)) {
    return { ok: false, reason: 'invalid-hash', code: 'ASSET_ACCESS_DENIED' };
  }
  const extCheck = validateAssetExtension(options);
  if (!extCheck.ok) return extCheck;

  const rootDir = resolveAssetRootDir(options);
  if (!rootDir) return { ok: false, reason: 'missing-root', code: 'ASSET_ACCESS_DENIED' };
  const resolvedRoot = resolve(rootDir);
  let realRoot;
  try { realRoot = await realpath(resolvedRoot); } catch { return { ok: false, reason: 'not-found' }; }

  const built = candidateAssetPaths({ resolvedRoot, realRoot }, assetHash, options);
  if (!built.ok) return built;

  const verified = await resolveAndVerifyAsset(realRoot, built.candidates);
  if (!verified.ok) return verified;

  return launchVerifiedAsset(verified.realTarget, verified.mimeType, options);
}
